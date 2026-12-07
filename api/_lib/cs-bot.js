// Webhook bot CS Indorebate (bot Telegram terpisah, token CS_BOT_TOKEN).
// Alur: pesan pengguna -> model AI (basis pengetahuan) -> balasan.
// Eskalasi berupa TIKET: model menulis <<TIKET|kategori|broker|nomor akun|email|masalah>> hanya jika
// keempat data lengkap. Bot memvalidasi data itu, memberi nomor tiket, dan mengirimnya ke admin.
// Admin membalas lewat email pengguna.
import { kv } from "@vercel/kv";
import { tgCs, adminChatId, notifyAdmin } from "./_lib/cs-notify.js";
import { converse, LIMIT_MSG } from "./_lib/cs-chat.js";

export const config = { maxDuration: 30 };


const GREETING =
  "Halo! Saya Putri, asisten virtual CS Indorebate. Tanyakan seputar rebate, validasi akun, pindah mitra, atau tools gratis. " +
  "Hello! I'm Putri, Indorebate's virtual support assistant. Feel free to ask in English too.\n\n" +
  "Jangan pernah mengirim password trading atau kode OTP di chat ini.";
const GREETING_ID =
  "Halo! Saya Putri, asisten virtual CS Indorebate. Tanyakan seputar rebate, validasi akun, pindah mitra, atau tools gratis.\n\n" +
  "Jangan pernah mengirim password trading atau kode OTP di chat ini.";
const GREETING_EN =
  "Hello! I'm Putri, Indorebate's virtual support assistant. Ask me about rebates, account validation, switching partners, or the free tools.\n\n" +
  "Never send your trading password or OTP codes in this chat.";

async function handleMessage(msg) {
  if (msg.chat?.type !== "private") return;
  const chatId = msg.chat.id;
  const uid = msg.from.id;
  const reply = (text) => tgCs("sendMessage", { chat_id: chatId, text: String(text).slice(0, 4000), disable_web_page_preview: true });

  if (typeof msg.text !== "string") {
    await reply("Maaf, saya hanya bisa membaca pesan teks. Sorry, I can only read text messages.");
    return;
  }
  const raw = msg.text.trim();
  const histKey = `cs:hist:${chatId}`;

  const start = raw.match(/^\/start(?:@\w+)?(?:\s+(\S+))?$/);
  if (start) {
    // Tombol Chat CS di situs memakai ?start=web_id atau ?start=web_en
    await reply(start[1] === "web_en" ? GREETING_EN : start[1] === "web_id" ? GREETING_ID : GREETING);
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
    from: msg.from,
    deliver: reply,
    onThinking: () => tgCs("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {}),
  });
  // Batas terlampaui: beri tahu sekali saja, selanjutnya diam.
  if (res.kind === "limit" && res.firstLimit) await reply(LIMIT_MSG);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(200).send("ok");
  const secret = process.env.CS_WEBHOOK_SECRET;
  if (!secret || req.headers["x-telegram-bot-api-secret-token"] !== secret) {
    return res.status(401).json({ ok: false });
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
