// Inti percakapan CS yang dipakai bersama oleh bot Telegram dan chat web.
// converse(): batas pesan -> riwayat -> model AI -> validasi tiket -> balasan -> notifikasi admin.
import { kv } from "@vercel/kv";
import { askModel } from "./cs-ai.js";
import { buildSystemPrompt } from "./cs-kb.js";
import { extractTicket, claimsForwarding, missingMessage, ticketId, extractNumbers, sanitizeUser, trimHistory, normLang } from "./cs-core.js";
import { notifyAdmin } from "./cs-notify.js";

export const HIST_TTL = 60 * 60 * 24; // riwayat chat hilang otomatis setelah 24 jam
export const HOURLY_LIMIT = 20; // maksimal pesan per pengguna per jam
export const FALLBACK =
  "Mohon maaf, saya sedang mengalami gangguan. Silakan coba lagi beberapa saat lagi, atau tulis ke support@indorebate.com " +
  "(sertakan broker, nomor akun, dan masalah Anda). / Sorry, I'm having trouble right now. Please try again shortly, or email support@indorebate.com " +
  "(include your broker, account number, and issue).";
export const FALLBACK_BY = {
  id: "Mohon maaf, saya sedang mengalami gangguan. Silakan coba lagi beberapa saat lagi, atau tulis ke support@indorebate.com (sertakan broker, nomor akun, dan masalah Anda).",
  ms: "Maaf, saya sedang mengalami gangguan. Sila cuba lagi sebentar lagi, atau tulis kepada support@indorebate.com (sertakan broker, nombor akaun dan masalah anda).",
  en: "Sorry, I'm having trouble right now. Please try again shortly, or email support@indorebate.com (include your broker, account number, and issue).",
};
export const LIMIT_BY = {
  id: "Anda sudah mengirim banyak pesan dalam satu jam terakhir. Silakan coba lagi nanti, atau tulis ke support@indorebate.com.",
  ms: "Anda telah menghantar banyak mesej dalam sejam yang lalu. Sila cuba lagi nanti, atau tulis kepada support@indorebate.com.",
  en: "You have sent many messages in the last hour. Please try again later, or email support@indorebate.com.",
};
export const fallbackFor = (lang) => FALLBACK_BY[lang] || FALLBACK;
export const limitFor = (lang) => LIMIT_BY[lang] || LIMIT_MSG;

// Bahasa yang dipilih pengguna dikunci lewat instruksi tambahan di akhir prompt.
const LANG_NOTE = {
  id: "\n\nBAHASA: Pengguna memilih Bahasa Indonesia. Balas SELALU dalam Bahasa Indonesia, apa pun bahasa pesan pengguna, sampai pengguna secara jelas meminta ganti bahasa. Ini berlaku juga untuk pertanyaan data tiket dan balasan tiket.",
  ms: "\n\nBAHASA: Pengguna memilih Bahasa Melayu (Malaysia). Balas SENTIASA dalam Bahasa Melayu, apa pun bahasa mesej pengguna, sehingga pengguna dengan jelas meminta tukar bahasa. Ini juga terpakai untuk soalan data tiket dan balasan tiket. Arahan di atas ditulis dalam Bahasa Indonesia, tetapi balasan anda mesti dalam Bahasa Melayu Malaysia (gunakan \"anda\", \"akaun\", \"rakan kongsi\", \"rebat\", \"e-mel\", \"pengesahan\"), bukan Bahasa Indonesia. Gunakan pautan halaman Melayu (/ms/...). Dalam penanda tiket (<<TIKET|...>>) tulis ringkasan masalah dalam Bahasa Indonesia supaya admin dapat membacanya.",
  en: "\n\nLANGUAGE: The user chose English. ALWAYS reply in English, whatever language the user's message is in, until the user clearly asks to switch language. This also applies to ticket data questions and ticket replies. The instructions above are written in Indonesian, but your replies must be in English; use the English page links. In the ticket marker (<<TIKET|...>>) write the problem summary in Indonesian so the admin can read it.",
};

export const LIMIT_MSG = "Anda sudah mengirim banyak pesan dalam satu jam terakhir. Silakan coba lagi nanti, atau tulis ke support@indorebate.com. / You have sent many messages in the last hour. Please try again later, or email support@indorebate.com.";

/**
 * @param {object} p
 * @param {string} p.id        kunci percakapan (chatId Telegram, atau "web:<sid>")
 * @param {string} p.rlId      kunci batas pesan (uid Telegram, atau "web:<sid>")
 * @param {string} p.raw       pesan mentah pengguna
 * @param {object} p.from      identitas untuk notifikasi admin
 * @param {(text:string)=>Promise<void>} p.deliver  mengirim balasan ke pengguna (dipanggil sebelum notifikasi admin)
 * @param {()=>void} [p.onThinking]  dipanggil sebelum model dipanggil (mis. indikator mengetik)
 * @returns {Promise<{kind:"empty"|"limit"|"fallback"|"ok", reply?:string, ticket?:string|null, firstLimit?:boolean}>}
 */
export async function converse({ id, rlId, raw, from, deliver, onThinking, lang: langIn }) {
  const lang = normLang(langIn);
  const histKey = `cs:hist:${id}`;

  const rlKey = `cs:rl:${rlId}:${Math.floor(Date.now() / 3600000)}`;
  const n = await kv.incr(rlKey);
  if (n === 1) await kv.expire(rlKey, 3700);
  if (n > HOURLY_LIMIT) return { kind: "limit", reply: limitFor(lang), firstLimit: n === HOURLY_LIMIT + 1 };

  const text = sanitizeUser(raw);
  if (!text) return { kind: "empty" };

  const hist = trimHistory(await kv.get(histKey));
  const messages = [...hist, { role: "user", content: text }];
  if (onThinking) onThinking();

  let out;
  try {
    const { prompt, ids } = buildSystemPrompt({ messages, page: from?.page, lang });
    console.log("CS prompt:", prompt.length, "karakter; KB:", ids.join(","));
    out = extractTicket(await askModel(lang ? prompt + LANG_NOTE[lang] : prompt, messages));
  } catch (e) {
    console.error("CS gagal menjawab:", e.message);
    await deliver(fallbackFor(lang));
    await notifyAdmin({ from, system: "semua model gagal menjawab: " + String(e.message).slice(0, 300), history: messages });
    return { kind: "fallback", reply: fallbackFor(lang) };
  }

  let replyText = out.reply || fallbackFor(lang);
  let ticketToSend = null;
  if (out.ticket) {
    ticketToSend = out.ticket;
  } else if (out.attempted || claimsForwarding(replyText)) {
    // Model mencoba membuat tiket (atau mengklaim sudah meneruskan) tanpa data lengkap: tidak ada tiket.
    replyText = missingMessage(out.attempted ? out.missing : [], lang);
  }

  // Satu tiket per percakapan: kiriman berikutnya dalam 30 menit menjadi balasan di bawah tiket pertama.
  let tid = null, prev = null;
  const escKey = `cs:esc:${id}`;
  if (ticketToSend) {
    prev = await kv.get(escKey);
    if (prev?.id) tid = prev.id;
    else {
      const day = ticketId(0).slice(3, 9);
      const seq = await kv.incr(`cs:tseq:${day}`);
      if (seq === 1) await kv.expire(`cs:tseq:${day}`, 172800);
      tid = ticketId(seq);
    }
    replyText += lang === "en" ? `\n\nTicket no.: ${tid}` : lang === "ms" ? `\n\nNombor tiket: ${tid}` : lang === "id" ? `\n\nNomor tiket: ${tid}` : `\n\nNomor tiket / Ticket no.: ${tid}`;
  }
  await deliver(replyText);
  const newHist = trimHistory([...messages, { role: "assistant", content: replyText }]);
  await kv.set(histKey, newHist, { ex: HIST_TTL });
  if (ticketToSend) {
    const numbers = extractNumbers(newHist.filter((m) => m.role === "user").map((m) => m.content), [ticketToSend.account]);
    const r = await notifyAdmin({ from, ticket: ticketToSend, id: tid, history: newHist, replyTo: prev?.mid, numbers });
    if (r.ok) await kv.set(escKey, { id: tid, mid: prev?.mid ?? r.mid }, { ex: 1800 });
  }
  return { kind: "ok", reply: replyText, ticket: tid };
}
