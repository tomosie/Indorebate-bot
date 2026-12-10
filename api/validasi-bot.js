// Webhook bot validasi (bot BARU, token VALIDASI_BOT_TOKEN).
// Alur tombol: Sukses -> konfirmasi -> kirim | Gagal -> konfirmasi -> kirim (satu jenis balasan gagal).
import { kv } from "@vercel/kv";
import { tg, esc } from "./_lib/telegram.js";
import { buildEmail, buildCorrectionEmail } from "./_lib/templates.js";
import { sendReply } from "./_lib/mailer.js";
import { pendingText, startKeyboard } from "./_lib/validasi-queue.js";

export const config = { maxDuration: 30 };

const answer = (id, text, alert = false) =>
  tg("answerCallbackQuery", { callback_query_id: id, text: String(text || "").slice(0, 190), show_alert: alert }).catch(() => {});

function wibTime(d = new Date()) {
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(d) + " WIB";
}

function edit(cq, text, keyboard) {
  return tg("editMessageText", {
    chat_id: cq.message.chat.id,
    message_id: cq.message.message_id,
    text,
    parse_mode: "HTML",
    reply_markup: keyboard || { inline_keyboard: [] },
  });
}

const labelOf = (x) => (x === "sukses" ? "SUKSES" : "GAGAL");

// Pesan hasil akhir (dipakai setelah kirim dan setelah ralat). Memuat riwayat ralat.
function doneText(r) {
  const head = r.result === "sukses" ? "✅ SELESAI: SUKSES" : "❌ SELESAI: GAGAL (bukan di bawah IB saya)";
  const hist = (r.history || []).map((h, i) => `${i + 1}. ${labelOf(h.from)} → ${labelOf(h.to)} oleh ${esc(h.by)}, ${wibTime(new Date(h.at))}`);
  return `${head}

Broker: <b>${esc(r.broker)}</b>
Akun: <code>${esc(r.account)}</code>
Email terkirim ke: ${esc(r.email)}
Oleh ${esc(r.by)}, ${wibTime(new Date(r.at))}
ID: <code>${esc(r.id)}</code>${hist.length ? `\n\n✏️ <b>Riwayat ralat:</b>\n${hist.join("\n")}` : ""}`;
}

function doneKeyboard(r) {
  const to = r.result === "sukses" ? "GAGAL" : "SUKSES";
  return { inline_keyboard: [[{ text: `✏️ Ralat jadi ${to}`, callback_data: `v:${r.id}:r` }]] };
}

function confirmRalat(r, to) {
  const extra = to === "gagal" ? "\nPengguna akan diminta mengabaikan password EA yang sudah dikirim." : "";
  return `⚠️ <b>Konfirmasi RALAT</b>

Akun <code>${esc(r.account)}</code> (<b>${esc(r.broker)}</b>)
Hasil saat ini: <b>${labelOf(r.result)}</b>
Diubah jadi: <b>${labelOf(to)}</b>

Email koreksi akan dikirim ke ${esc(r.email)}.${extra}`;
}

// Tampilkan progres + hentikan animasi loading di tombol SEGERA. Jika proses terpotong (batas waktu fungsi),
// pesan tidak menggantung di layar konfirmasi dan ada tombol untuk memeriksa status.
function progress(cq, text, id) {
  return Promise.all([
    answer(cq.id, "Memproses…"),
    edit(cq, text, { inline_keyboard: [[{ text: "🔄 Periksa status", callback_data: `v:${id}:chk` }]] })
      .catch((e) => console.error("Edit progres gagal:", e.message)),
  ]);
}

function confirmSuccess(r) {
  return `⚠️ <b>Konfirmasi SUKSES</b>

Akun <code>${esc(r.account)}</code> (<b>${esc(r.broker)}</b>) <b>ADA di bawah IB saya</b>.
Kirim email <b>SUKSES</b> ke ${esc(r.email)}?`;
}

function confirmFail(r) {
  return `⚠️ <b>Konfirmasi GAGAL</b>

Akun <code>${esc(r.account)}</code> (<b>${esc(r.broker)}</b>) <b>TIDAK di bawah IB saya</b>.
Kirim email <b>GAGAL</b> ke ${esc(r.email)}?`;
}

async function logSheet(payload) {
  const url = process.env.GOOGLE_SHEET_WEBHOOK_URL;
  if (!url) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "hasil", ...payload }),
      signal: AbortSignal.timeout(4000),
    });
  } catch (e) {
    console.error("Sheet log gagal:", e.message);
  }
}

async function handleCallback(cq) {
  const parts = String(cq.data || "").split(":");
  if (parts[0] !== "v") return answer(cq.id);
  const [, id, act, a1] = parts;

  // Otorisasi: hanya chat validasi dan hanya user admin yang terdaftar
  if (String(cq.message?.chat?.id) !== String(process.env.VALIDASI_CHAT_ID)) {
    return answer(cq.id, "Chat tidak diizinkan", true);
  }
  const allowed = (process.env.ADMIN_USER_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!allowed.includes(String(cq.from?.id))) {
    return answer(cq.id, "Kamu tidak punya izin", true);
  }

  const r = await kv.get(`vreq:${id}`);
  if (!r) return answer(cq.id, "Request tidak ditemukan / kedaluwarsa", true);
  const ralatActs = ["r", "rb", "ry"];
  if (r.status === "done" && !ralatActs.includes(act)) {
    // Tampilan bisa tertinggal (proses terputus setelah email terkirim): pulihkan ke tampilan SELESAI.
    await edit(cq, doneText(r), doneKeyboard(r)).catch(() => {});
    return answer(cq.id, "Email sudah terkirim ✅", false);
  }
  if (r.status !== "done" && ralatActs.includes(act)) return answer(cq.id, "Request ini belum diproses", true);

  const backRow = [{ text: "↩️ Kembali", callback_data: `v:${id}:b` }];

  // ---- Ralat (setelah email hasil terkirim): boleh berulang, kirim email koreksi ----
  if (act === "rb") {
    await edit(cq, doneText(r), doneKeyboard(r));
    return answer(cq.id);
  }
  if (act === "r") {
    const to = r.result === "sukses" ? "gagal" : "sukses";
    await edit(cq, confirmRalat(r, to), {
      inline_keyboard: [
        [{ text: `✅ Ya, kirim email koreksi (${labelOf(to)})`, callback_data: `v:${id}:ry:${to === "sukses" ? "s" : "g"}` }],
        [{ text: "↩️ Batal", callback_data: `v:${id}:rb` }],
      ],
    });
    return answer(cq.id);
  }
  if (act === "ry") {
    const to = a1 === "s" ? "sukses" : a1 === "g" ? "gagal" : null;
    if (!to) return answer(cq.id, "Data tombol tidak valid", true);
    if (to === r.result) {
      // Tombol lama: hasil sudah berubah, jangan kirim ulang.
      await edit(cq, doneText(r), doneKeyboard(r)).catch(() => {});
      return answer(cq.id, `Hasil sudah ${labelOf(to)}`, true);
    }
    const rlocked = await kv.set(`rlock:${id}`, 1, { nx: true, ex: 120 });
    if (!rlocked) return answer(cq.id, "Sedang diproses...", false);
    await progress(cq, `⏳ <b>Mengirim email koreksi (${labelOf(to)})…</b>\nAkun <code>${esc(r.account)}</code> (<b>${esc(r.broker)}</b>)\nKe: ${esc(r.email)}`, id);

    try {
      const mail = buildCorrectionEmail({ broker: r.broker, account: r.account, status: to, lang: r.lang });
      await Promise.race([
        sendReply({ to: r.email, subject: mail.subject, text: mail.text, html: mail.html }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("Gmail tidak merespons dalam 20 detik")), 20000)),
      ]);
    } catch (e) {
      await kv.del(`rlock:${id}`);
      console.error("Kirim email koreksi gagal:", e);
      const retryKb = {
        inline_keyboard: [
          [{ text: `✅ Ya, kirim email koreksi (${labelOf(to)})`, callback_data: cq.data }],
          [{ text: "↩️ Batal", callback_data: `v:${id}:rb` }],
        ],
      };
      await edit(cq, `${confirmRalat(r, to)}

⚠️ <b>Email koreksi gagal terkirim:</b>
<code>${esc(String(e.message).slice(0, 300))}</code>`, retryKb).catch((er) => console.error("Edit pesan gagal:", er.message));
      return;
    }

    const by = cq.from.username ? "@" + cq.from.username : cq.from.first_name || String(cq.from.id);
    const at = new Date().toISOString();
    const upd = { ...r, result: to, history: [...(r.history || []), { from: r.result, to, by, at }] };
    await kv.set(`vreq:${id}`, upd, { ex: 60 * 60 * 24 * 90 });
    await kv.del(`rlock:${id}`);
    await edit(cq, doneText(upd), doneKeyboard(upd)).catch((e) => console.error("Edit pesan gagal:", e.message));
    await logSheet({
      type: "ralat", id: r.id, broker: r.broker, account: r.account, name: r.name, email: r.email,
      hasil: to, dari: r.result, alasan: "ralat", oleh: by, waktu: at,
    });
    return;
  }

  if (act === "chk") {
    if (await kv.get(`vlock:${id}`)) return answer(cq.id, "Masih diproses. Tunggu sebentar lalu tekan lagi.", false);
    // Tidak terkunci dan belum selesai: proses sebelumnya terputus sebelum email terkirim.
    await edit(cq, pendingText(r), startKeyboard(id)).catch(() => {});
    return answer(cq.id, "Proses sebelumnya terputus, email belum terkirim. Silakan pilih lagi.", true);
  }
  if (act === "b") {
    await edit(cq, pendingText(r), startKeyboard(id));
    return answer(cq.id);
  }
  if (act === "s") {
    await edit(cq, confirmSuccess(r), {
      inline_keyboard: [[{ text: "✅ Ya, kirim email SUKSES", callback_data: `v:${id}:y:s` }], backRow],
    });
    return answer(cq.id);
  }
  if (act === "g") {
    await edit(cq, confirmFail(r), {
      inline_keyboard: [[{ text: "❌ Ya, kirim email GAGAL", callback_data: `v:${id}:y:g` }], backRow],
    });
    return answer(cq.id);
  }
  if (act === "y") {
    const status = a1 === "s" ? "sukses" : a1 === "g" ? "gagal" : null;
    if (!status) return answer(cq.id, "Data tombol tidak valid", true);

    // Kunci supaya tap ganda tidak mengirim email dua kali
    const locked = await kv.set(`vlock:${id}`, 1, { nx: true, ex: 120 });
    if (!locked) return answer(cq.id, "Sedang diproses...", false);
    await progress(cq, `⏳ <b>Mengirim email ${status === "sukses" ? "SUKSES" : "GAGAL"}…</b>\nAkun <code>${esc(r.account)}</code> (<b>${esc(r.broker)}</b>)\nKe: ${esc(r.email)}`, id);

    try {
      const mail = buildEmail({ broker: r.broker, account: r.account, status, lang: r.lang });
      await Promise.race([
        sendReply({ to: r.email, subject: mail.subject, text: mail.text, html: mail.html, inReplyTo: r.messageId || undefined }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("Gmail tidak merespons dalam 20 detik")), 20000)),
      ]);
    } catch (e) {
      await kv.del(`vlock:${id}`);
      console.error("Kirim email gagal:", e);
      const retryKb = {
        inline_keyboard: [
          [{ text: status === "sukses" ? "✅ Ya, kirim email SUKSES" : "❌ Ya, kirim email GAGAL", callback_data: cq.data }],
          backRow,
        ],
      };
      const base = status === "sukses" ? confirmSuccess(r) : confirmFail(r);
      await edit(cq, `${base}

⚠️ <b>Email gagal terkirim:</b>
<code>${esc(String(e.message).slice(0, 300))}</code>`, retryKb).catch((er) => console.error("Edit pesan gagal:", er.message));
      return; // loading sudah dihentikan di awal; kesalahan dan tombol coba lagi ada di pesan
    }

    const by = cq.from.username ? "@" + cq.from.username : cq.from.first_name || String(cq.from.id);
    const doneRec = { ...r, status: "done", result: status, by, at: new Date().toISOString() };
    await kv.set(`vreq:${id}`, doneRec, { ex: 60 * 60 * 24 * 90 });

    await edit(cq, doneText(doneRec), doneKeyboard(doneRec)).catch((e) => console.error("Edit pesan gagal:", e.message));

    await logSheet({
      id: r.id, broker: r.broker, account: r.account, name: r.name, email: r.email,
      hasil: status, alasan: status === "gagal" ? "bukan di bawah IB" : "", oleh: by, waktu: doneRec.at,
    });
    return; // Log Sheet sengaja terakhir: jika terpotong, hanya log yang hilang
  }
  return answer(cq.id);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(200).send("ok");
  const secret = process.env.VALIDASI_WEBHOOK_SECRET;
  if (!secret || req.headers["x-telegram-bot-api-secret-token"] !== secret) {
    return res.status(401).json({ ok: false });
  }
  const cq = req.body?.callback_query;
  if (!cq) return res.status(200).json({ ok: true });
  try {
    await handleCallback(cq);
  } catch (e) {
    console.error("validasi-bot error:", e);
    await answer(cq.id, "Terjadi error, coba lagi", true);
  }
  return res.status(200).json({ ok: true });
}
