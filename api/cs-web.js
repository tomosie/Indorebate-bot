// Endpoint chat CS untuk situs (widget cs-widget.js). Memakai otak yang sama dengan bot Telegram (_lib/cs-chat.js).
// POST /api/cs-web  { sid, message, lang?, page? }  -> { ok, reply, ticket?, limited? }
//                   { sid, action: "reset" } -> { ok }
// Proteksi: CORS hanya untuk domain situs, batas per sesi (di converse), batas per IP, dan batas global harian.
import { kv } from "@vercel/kv";
import { converse, fallbackFor } from "./_lib/cs-chat.js";
import { normLang } from "./_lib/cs-core.js";

export const config = { maxDuration: 30 };

const ORIGINS = new Set(
  ["https://indorebate.com", "https://www.indorebate.com", ...String(process.env.CS_WEB_ORIGINS || "").split(",")]
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean),
);
const IP_LIMIT = Number(process.env.CS_WEB_IP_LIMIT) || 40; // pesan per IP per jam
const DAILY_LIMIT = Number(process.env.CS_WEB_DAILY_LIMIT) || 1500; // total pesan web per hari (rem biaya AI)
const MAX_BODY_CHARS = 2000;
const BUSY_BY = {
  id: "Layanan chat sedang padat. Silakan coba lagi nanti, atau tulis ke support@indorebate.com.",
  ms: "Perkhidmatan sembang sedang sibuk. Sila cuba lagi nanti, atau tulis kepada support@indorebate.com.",
  en: "Chat is busy right now. Please try again later, or email support@indorebate.com.",
};
const BUSY_BOTH = BUSY_BY.id + " / " + BUSY_BY.en;

function cors(req, res) {
  const origin = String(req.headers.origin || "").replace(/\/+$/, "");
  if (!ORIGINS.has(origin)) return false;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "86400");
  res.setHeader("Cache-Control", "no-store");
  return true;
}

const clientIp = (req) =>
  String(req.headers["x-forwarded-for"] || req.headers["x-real-ip"] || "unknown").split(",")[0].trim().slice(0, 64);

export default async function handler(req, res) {
  if (!cors(req, res)) return res.status(403).json({ ok: false, error: "forbidden" });
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
  const sid = body?.sid;
  if (typeof sid !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(sid)) return res.status(400).json({ ok: false, error: "sid" });

  const key = `web:${sid}`;
  if (body.action === "reset") {
    await kv.del(`cs:hist:${key}`);
    return res.status(200).json({ ok: true });
  }

  const lang = normLang(body.lang); // "id" | "ms" | "en" (pilihan pengguna di widget)
  const busy = BUSY_BY[lang] || BUSY_BOTH;
  const message = body.message;
  if (typeof message !== "string" || !message.trim()) return res.status(400).json({ ok: false, error: "message" });
  if (message.length > MAX_BODY_CHARS) return res.status(413).json({ ok: false, error: "too_long" });

  try {
    // Batas per IP (per jam) dan batas global harian
    const hour = Math.floor(Date.now() / 3600000);
    const ipKey = `cs:rlip:${clientIp(req)}:${hour}`;
    const ipN = await kv.incr(ipKey);
    if (ipN === 1) await kv.expire(ipKey, 3700);
    if (ipN > IP_LIMIT) return res.status(200).json({ ok: true, reply: busy, limited: true });

    const dayKey = `cs:webday:${new Date().toISOString().slice(0, 10)}`;
    const dayN = await kv.incr(dayKey);
    if (dayN === 1) await kv.expire(dayKey, 172800);
    if (dayN > DAILY_LIMIT) return res.status(200).json({ ok: true, reply: busy, limited: true });

    const page = typeof body.page === "string" ? body.page.replace(/[^\w\-./]/g, "").slice(0, 80) : "";
    let delivered = null;
    const result = await converse({
      id: key,
      rlId: key,
      raw: message,
      lang,
      from: { web: true, id: sid.slice(0, 8), page },
      deliver: async (t) => { delivered = t; },
    });

    if (result.kind === "empty") return res.status(400).json({ ok: false, error: "message" });
    if (result.kind === "limit") return res.status(200).json({ ok: true, reply: result.reply, limited: true });
    return res.status(200).json({ ok: true, reply: delivered || result.reply || fallbackFor(lang), ticket: result.ticket || null });
  } catch (e) {
    console.error("cs-web error:", e);
    return res.status(200).json({ ok: true, reply: fallbackFor(lang), error: true });
  }
}
