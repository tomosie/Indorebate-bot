// Webhook bot CS Indorebate (bot Telegram terpisah, token CS_BOT_TOKEN).
// Alur: pesan pengguna -> model AI (basis pengetahuan) -> balasan.
// Eskalasi berupa TIKET: model menulis <<TIKET|kategori|broker|nomor akun|email|masalah>> hanya jika
// keempat data lengkap. Bot memvalidasi data itu, memberi nomor tiket, dan mengirimnya ke admin.
// Admin membalas lewat email pengguna.
import { kv } from "@vercel/kv";
import { tgCs, adminChatId, notifyAdmin } from "./_lib/cs-notify.js";
import { converse } from "./_lib/cs-chat.js";
import { normLang } from "./_lib/cs-core.js";

export const config = { maxDuration: 30 };


const GREETING =
  "Halo! Saya Putri, asisten virtual CS Indorebate. Tanyakan seputar rebate, validasi akun, pindah mitra, atau tools gratis. " +
  "Hello! I'm Putri, Indorebate's virtual support assistant. Feel free to ask in English too.\n\n" +
  "Jangan pernah mengirim password trading atau kode OTP di chat ini.";
const GREETING_ID =
  "Halo! Saya Putri, asisten virtual CS Indorebate. Tanyakan seputar rebate, validasi akun, pindah mitra, atau tools gratis.\n\n" +
  "Jangan pernah mengirim password trading atau kode OTP di chat ini.";
const GREETING_MS =
  "Helo! Saya Putri, pembantu maya CS Indorebate. Tanya tentang rebat, pengesahan akaun, tukar rakan kongsi atau alat percuma.\n\n" +
  "Jangan sekali-kali menghantar kata laluan trading atau kod OTP dalam sembang ini.";
const GREETING_EN =
  "Hello! I'm Putri, Indorebate's virtual support assistant. Ask me about rebates, account validation, switching partners, or the free tools.\n\n" +
  "Never send your trading password or OTP codes in this chat.";

const LANG_KEY = (chatId) => `cs:lang:${chatId}`;
const LANG_TTL = 60 * 60 * 24 * 30; // pilihan bahasa diingat 30 hari
const LANG_PROMPT = "Silakan pilih bahasa / Sila pilih bahasa / Please choose your language:";
const LANG_KB = {
  inline_keyboard: [[
    { text: "🇮🇩 Bahasa Indonesia", callback_data: "lang:id" },
    { text: "🇲🇾 Bahasa Melayu", callback_data: "lang:ms" },
    { text: "🇬🇧 English", callback_data: "lang:en" },
  ]],
};

const greetingFor = (l) => (l === "en" ? GREETING_EN : l === "ms" ? GREETING_MS : GREETING_ID);

async function handleLangChoice(cq) {
  const chatId = cq.message?.chat?.id;
  const lang = normLang(String(cq.data || "").split(":")[1]);
  if (!chatId || cq.message?.chat?.type !== "private" || !lang) {
    await tgCs("answerCallbackQuery", { callback_query_id: cq.id }).catch(() => {});
    return;
  }
  await kv.set(LANG_KEY(chatId), lang, { ex: LANG_TTL });
  await tgCs("answerCallbackQuery", { callback_query_id: cq.id, text: lang === "en" ? "English" : lang === "ms" ? "Bahasa Melayu" : "Bahasa Indonesia" }).catch(() => {});
  // Hapus tombol pada pesan pilihan, lalu sapa dalam bahasa yang dipilih.
  await tgCs("editMessageReplyMarkup", { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
  await tgCs("sendMessage", { chat_id: chatId, text: greetingFor(lang), disable_web_page_preview: true });
}

async function handleMessage(msg) {
  if (msg.chat?.type !== "private") return;
  const chatId = msg.chat.id;
  const uid = msg.from.id;
  const reply = (text) => tgCs("sendMessage", { chat_id: chatId, text: String(text).slice(0, 4000), disable_web_page_preview: true });

  if (typeof msg.text !== "string") {
    await reply("Maaf, saya hanya bisa membaca pesan teks. / Maaf, saya hanya boleh membaca mesej teks. / Sorry, I can only read text messages.");
    return;
  }
  const raw = msg.text.trim();
  const histKey = `cs:hist:${chatId}`;

  const start = raw.match(/^\/start(?:@\w+)?(?:\s+(\S+))?$/);
  if (start) {
    // Tautan dari situs memakai ?start=web_id, ?start=web_ms atau ?start=web_en (bahasa sudah dipilih di situs)
    const fromWeb = start[1] === "web_en" ? "en" : start[1] === "web_id" ? "id" : start[1] === "web_ms" ? "ms" : null;
    if (fromWeb) {
      await kv.set(LANG_KEY(chatId), fromWeb, { ex: LANG_TTL });
      await reply(greetingFor(fromWeb));
    } else {
      await tgCs("sendMessage", { chat_id: chatId, text: `${GREETING}\n\n${LANG_PROMPT}`, reply_markup: LANG_KB, disable_web_page_preview: true });
    }
    return;
  }
  if (/^\/(lang|bahasa|language)(?:@\w+)?$/i.test(raw)) {
    await tgCs("sendMessage", { chat_id: chatId, text: LANG_PROMPT, reply_markup: LANG_KB });
    return;
  }
  if (raw === "/id") { await reply(`ID chat ini: ${chatId}\nID pengguna: ${uid}`); return; }
  if (raw === "/tesadmin") {
    // Hanya admin: kirim notifikasi uji dan laporkan hasilnya.
    const adminId = adminChatId();
    if (!adminId) { await reply("CS_ADMIN_CHAT_ID belum diset di Vercel."); return; }
    if (adminId !== String(chatId) && adminId !== String(uid)) { await reply(`Perintah ini hanya untuk admin. ID chat Anda: ${chatId}, ID pengguna: ${uid}. Angka ini berbeda dengan CS_ADMIN_CHAT_ID di Vercel. Samakan, lalu Redeploy.`); return; }
    const r = await notifyAdmin({ from: msg.from, id: "CS-TEST", ticket: { category: "lainnya", broker: "-", account: "-", email: "-", problem: "Tes notifikasi admin" }, history: [{ role: "user", content: "tes" }] });
    await reply(r.ok ? "Notifikasi uji terkirim ke chat admin." : `Gagal mengirim ke chat admin: ${r.error}`);
    return;
  }
  if (raw === "/reset") { await kv.del(histKey); await reply("Percakapan direset. Silakan mulai bertanya lagi."); return; }

  // Batas pesan, riwayat, model AI, tiket, dan notifikasi admin ada di _lib/cs-chat.js (dipakai bersama chat web).
  const res = await converse({
    id: chatId,
    rlId: uid,
    raw,
    lang: normLang(await kv.get(LANG_KEY(chatId))),
    from: msg.from,
    deliver: reply,
    onThinking: () => tgCs("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {}),
  });
  // Batas terlampaui: beri tahu sekali saja, selanjutnya diam.
  if (res.kind === "limit" && res.firstLimit) await reply(res.reply);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(200).send("ok");
  const secret = process.env.CS_WEBHOOK_SECRET;
  if (!secret || req.headers["x-telegram-bot-api-secret-token"] !== secret) {
    return res.status(401).json({ ok: false });
  }
  const cq = req.body?.callback_query;
  if (cq?.data && String(cq.data).startsWith("lang:") && cq.from && !cq.from.is_bot) {
    try {
      await handleLangChoice(cq);
    } catch (e) {
      console.error("cs-bot lang error:", e);
    }
    return res.status(200).json({ ok: true });
  }
  const msg = req.body?.message;
  if (msg?.from && !msg.from.is_bot) {
    try {
      await handleMessage(msg);
    } catch (e) {
      console.error("cs-bot error:", e);
    }
  }
  return res.status(200).json({ ok: true });
}
