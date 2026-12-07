// Notifikasi admin CS (Telegram) dipakai bersama oleh bot Telegram dan chat web.
import { esc } from "./telegram.js";

const API = "https://api.telegram.org";
export async function tgCs(method, body) {
  const token = process.env.CS_BOT_TOKEN;
  if (!token) throw new Error("CS_BOT_TOKEN belum diset");
  const r = await fetch(`${API}/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const data = await r.json().catch(() => ({}));
  if (!data.ok) throw new Error(`Telegram ${method}: ${data.description || r.status}`);
  return data.result;
}

// Abaikan spasi dan tanda kutip yang tidak sengaja ikut terketik di Vercel.
export const adminChatId = () => String(process.env.CS_ADMIN_CHAT_ID || "").trim().replace(/^["']+|["']+$/g, "").trim();

const clip = (s, n) => (String(s).length > n ? String(s).slice(0, n) + "…" : String(s));

export async function notifyAdmin({ from, ticket, id, history, replyTo, system, numbers = [] }) {
  const chatId = adminChatId();
  if (!chatId) { console.error("CS_ADMIN_CHAT_ID belum diset, eskalasi tidak terkirim"); return { ok: false, error: "CS_ADMIN_CHAT_ID belum diset" }; }
  const who = [from.first_name, from.last_name].filter(Boolean).join(" ") || "Tanpa nama";
  const whoLine = from.web
    ? `Dari: 🌐 Chat web (sesi <code>${esc(from.id)}</code>)${from.page ? "\nHalaman: " + esc(from.page) : ""}`
    : `Dari: ${esc(who)}${from.username ? " (@" + esc(from.username) + ")" : ""} <code>${from.id}</code>`;
  const tail = history
    .slice(-4)
    .map((m) => `${m.role === "user" ? "👤" : "🤖"} ${esc(clip(m.content, 300))}`)
    .join("\n");
  let text;
  if (system) {
    text = `⚠️ <b>CS: ${esc(system)}</b>\n${whoLine}\n\n<b>Percakapan terakhir</b>\n${tail}`;
  } else {
    const head = replyTo ? "📎 <b>Update tiket</b>" : "🎫 <b>Tiket CS</b>";
    // <code> = ketuk untuk menyalin di Telegram. Tidak boleh bersarang di dalam <b>.
    text = `${head} (${esc(ticket.category)})\n` +
      `No. tiket: <code>${esc(id)}</code>\n${whoLine}\n` +
      `Broker: ${esc(ticket.broker)}\n` +
      `No. akun: <code>${esc(ticket.account)}</code>\n` +
      `Email: <code>${esc(ticket.email)}</code> (balas lewat email)\n` +
      (numbers.length ? `Nomor lain yang disebut pengguna (untuk dicek):\n${numbers.map((n) => `<code>${esc(n)}</code>`).join("\n")}\n` : "") +
      `Masalah: ${esc(ticket.problem)}\n\n<b>Percakapan terakhir</b>\n${tail}`;
  }
  text = clip(text, 3900);
  const body = { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true };
  if (replyTo) { body.reply_to_message_id = replyTo; body.allow_sending_without_reply = true; }
  if (!from.web && from.username) body.reply_markup = { inline_keyboard: [[{ text: "Buka chat pengguna", url: `https://t.me/${from.username}` }]] };
  try {
    const sent = await tgCs("sendMessage", body);
    return { ok: true, mid: sent?.message_id };
  } catch (e) {
    console.error("Notif admin gagal:", e.message);
    return { ok: false, error: e.message };
  }
}

