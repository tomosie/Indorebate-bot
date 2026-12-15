// Fungsi murni untuk bot CS (tanpa dependensi), supaya mudah diuji.

export const MAX_USER_CHARS = 1000;
export const MAX_HISTORY = 20; // jumlah pesan terakhir yang dikirim ke model
export const CATEGORIES = ["akun", "pembayaran", "keluhan", "teknis", "kerjasama", "lainnya"];

const TICKET = /<<\s*TIKET\s*\|([^>]*?)>>/i;
const EMAIL_RE = /^[^\s@|<>]+@[^\s@|<>]+\.[^\s@|<>]{2,}$/;
const NO_ACCOUNT = /^(belum\s+ada|belum\s+punya|tidak\s+ada|none|no\s+account|n\/a)$/i;

// Ambil penanda tiket dari jawaban model, validasi datanya, dan buang penandanya dari teks untuk pengguna.
// Tiket HANYA dianggap sah jika broker, nomor akun, email, dan penjelasan masalah lengkap.
export function extractTicket(raw) {
  const t0 = String(raw || "").replace(/<think>[\s\S]*?<\/think>/gi, "");
  const m = t0.match(TICKET);
  const reply = t0
    .replace(/<<\s*(?:TIKET|ESKALASI)[^>]*>>/gi, "")
    .replace(/<<\s*(?:TIKET|ESKALASI)[^\n]*$/gim, "")
    .trim();
  const attempted = !!m || /<<\s*ESKALASI/i.test(t0);
  if (!m) return { reply, ticket: null, attempted, missing: attempted ? ["problem", "broker", "account", "email"] : [] };
  const parts = m[1].split("|").map((x) => x.trim());
  const cat = (parts[0] || "").toLowerCase();
  const broker = parts[1] || "";
  const account = parts[2] || "";
  const email = parts[3] || "";
  const problem = parts.slice(4).join(" ").trim();
  const missing = [];
  if (problem.length < 10) missing.push("problem");
  if (broker.length < 2) missing.push("broker");
  if (!(account.length >= 3 || NO_ACCOUNT.test(account))) missing.push("account");
  if (!EMAIL_RE.test(email)) missing.push("email");
  if (missing.length) return { reply, ticket: null, attempted: true, missing };
  return {
    reply,
    attempted: true,
    missing: [],
    ticket: {
      category: CATEGORIES.includes(cat) ? cat : "lainnya",
      broker: broker.slice(0, 60),
      account: account.slice(0, 60),
      email: email.slice(0, 120),
      problem: problem.slice(0, 500),
    },
  };
}

// Pertanyaan per data (satu per satu), dipakai jika model gagal menyertakan data lengkap.
const ASK = {
  id: {
    broker: "Broker apa yang Anda gunakan?",
    account: 'Berapa nomor akun trading Anda? (tulis "belum ada" jika belum punya)',
    email: "Email aktif mana yang bisa dipakai admin untuk membalas?",
    problem: "Terakhir, boleh jelaskan masalah atau keperluan Anda dengan sedikit lebih rinci?",
  },
  ms: {
    broker: "Broker apa yang anda gunakan?",
    account: 'Apakah nombor akaun trading anda? (tulis "belum ada" jika belum mempunyainya)',
    email: "E-mel aktif yang mana boleh digunakan admin untuk membalas?",
    problem: "Akhir sekali, boleh jelaskan masalah atau keperluan anda dengan lebih terperinci?",
  },
  en: {
    broker: "Which broker do you use?",
    account: 'What is your trading account number? (write "none" if you don\'t have one yet)',
    email: "Which active email should our admin reply to?",
    problem: "Lastly, could you describe your issue or request in a bit more detail?",
  },
};
const ORDER = ["broker", "account", "email", "problem"];
const INTRO = {
  id: "Untuk membuat tiket ke admin, saya perlu beberapa data, satu per satu.",
  ms: "Untuk membuat tiket kepada admin, saya perlukan beberapa maklumat, satu demi satu.",
  en: "To open a ticket for our admin, I need a few details, one at a time.",
};
// Minta SATU data berikutnya yang masih kurang (urutan: broker, akun, email, masalah).
// lang: "id" | "ms" | "en" | undefined (undefined = dua bahasa, untuk pengguna yang belum memilih bahasa).
export function missingMessage(missing, lang) {
  const set = new Set(missing && missing.length ? missing : ORDER);
  const next = ORDER.find((k) => set.has(k)) || "broker";
  if (lang === "id" || lang === "en" || lang === "ms") return `${INTRO[lang]}\n\n${ASK[lang][next]}`;
  return `${INTRO.id} / ${INTRO.en}\n\n${ASK.id[next]} / ${ASK.en[next]}`;
}

export const normLang = (l) => (l === "id" || l === "en" || l === "ms" ? l : undefined);

// Nomor tiket: CS-YYMMDD-NNNN (tanggal WIB).
export function ticketId(seq, date = new Date()) {
  const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "2-digit", month: "2-digit", day: "2-digit" })
    .format(date).replace(/-/g, "");
  return `CS-${d}-${String(seq).padStart(4, "0")}`;
}

// Cegah pengguna menyisipkan penanda eskalasi lewat pesannya sendiri.
export function sanitizeUser(text) {
  return String(text || "")
    .replace(/<</g, "\u2039\u2039")
    .replace(/>>/g, "\u203A\u203A")
    .trim()
    .slice(0, MAX_USER_CHARS);
}

export const MAX_HISTORY_CHARS = 6000; // batas total karakter riwayat (menjaga ukuran permintaan ke model)
export function trimHistory(h) {
  const arr = (Array.isArray(h) ? h : []).slice(-MAX_HISTORY);
  const out = [];
  let total = 0;
  for (let i = arr.length - 1; i >= 0; i--) {
    const n = String(arr[i]?.content || "").length;
    if (out.length && total + n > MAX_HISTORY_CHARS) break;
    total += n;
    out.unshift(arr[i]);
  }
  while (out.length && out[0].role !== "user") out.shift(); // riwayat harus diawali pesan pengguna
  return out;
}

// Model kadang menyatakan "sudah saya teruskan ke admin" tanpa penanda tiket yang sah.
// Klaim seperti itu palsu, jadi bot menggantinya dengan permintaan data.
const PROMISE =
  /(teruskan|diteruskan|meneruskan|saya\s+forward|forward(ed)?\s+(this|it|your)|pass(ed)?\s+(this|it|your)[^.\n]{0,25}\s+(on\s+)?to\s+(the\s+)?admin|tiket\s+(anda\s+)?(sudah|telah)\s+(dibuat|dikirim)|ticket\s+(has\s+been|was)\s+(created|opened|sent))[^.\n]{0,60}(admin|tiket|ticket)?|admin[^.\n]{0,60}(menindaklanjuti|akan\s+(membalas|menghubungi|mengecek|memeriksa)|will\s+(get\s+back|reply|follow|check|contact))/i;

export function claimsForwarding(reply) {
  const r = String(reply || "").trim();
  if (r.slice(-3).includes("?")) return false; // bot sedang meminta data, bukan mengklaim
  return PROMISE.test(r);
}

// Angka (5 digit atau lebih) yang disebut pengguna selama percakapan, mis. nomor partner atau nomor akun lain
// yang perlu dicek admin. Email dibuang dulu agar angka di dalam email tidak ikut. Maksimal 6, tanpa duplikat.
export function extractNumbers(userTexts, exclude = []) {
  const skip = new Set((exclude || []).map((x) => String(x).replace(/\D/g, "")).filter(Boolean));
  const out = [];
  for (const t of userTexts || []) {
    const clean = String(t || "").replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, " ");
    for (const m of clean.match(/(?<![\w.])\d{5,}(?![\w])/g) || []) {
      if (skip.has(m) || out.includes(m)) continue;
      out.push(m);
      if (out.length >= 6) return out;
    }
  }
  return out;
}
