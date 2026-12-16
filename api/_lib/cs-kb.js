// Memilih bagian basis pengetahuan (KB) yang relevan untuk satu pertanyaan, agar prompt kecil.
// Data berasal dari cs-prompt.js (dihasilkan oleh scripts/build-cs-prompt.mjs).
//
// Aturan:
//  - Bagian yang tidak dikenal (bagian baru di KB) SELALU dikirim: aman secara default.
//  - CORE selalu dikirim. TOPIK dikirim bila kata kuncinya muncul di percakapan terakhir.
//  - Bagian 6 (data per broker) hanya memuat broker yang disebut; bila tidak ada broker
//    yang disebut tetapi topiknya butuh data broker, dikirim ringkasan satu baris per broker.
//  - Bagian 10 (padanan halaman Inggris) hanya untuk lang "en", bagian 11 (Melayu) hanya untuk "ms".
//  - Bila tidak ada topik yang cocok pada pesan yang cukup panjang, dikirim paket umum (WIDE).
import { SYSTEM_HEAD, SYSTEM_TAIL, KB_PREAMBLE, KB_SECTIONS, SYSTEM_PROMPT } from "./cs-prompt.js";

const CORE = new Set(["1", "2", "5", "8", "9"]);
const WIDE = ["2b", "3", "4", "7"]; // paket umum bila pertanyaan tidak jelas topiknya
const TOPIC = {
  "2b": /rebate|rebat|bayar|dibayar|dibayarkan|masuk|cair|jadwal|nominal|berapa|hitung|kalkulator|calculator|payout|paid|receiv|credited|h\+1|jam |belum|dikreditkan|kredit|kira/i,
  "3": /daftar|mendaftar|pendaftaran|akun baru|akaun baharu|akaun baru|buka akun|buka akaun|register|sign ?up|open (an )?account|new account|link|pautan|referral|baru/i,
  "3b": /daftar|mendaftar|pendaftaran|akun baru|akaun baharu|akaun baru|buka akun|buka akaun|register|sign ?up|open (an )?account|new account|link|pautan|referral/i,
  "4": /akun lama|akaun lama|sudah (punya|ada)|sedia ada|existing|already have|pindah|tukar|transfer|ganti|change partner|partner|mitra|rakan kongsi|\bib\b|lama/i,
  "7": /tool|\bea\b|expert|indikator|indicator|penunjuk|gratis|percuma|free|password|kata laluan|merah putih|grid|signal|dashboard/i,
};
const BROKER_NEED = /deposit|min\.? |minimum|cent|jenis|type|kode|kod |code|partner id|id mitra|syarat|terma|terms|regulasi|lisensi|license|akun|akaun|account|daftar|register|pindah|tukar|transfer|rebate|rebat|bayar|link|pautan/i;
const BROKERS = [
  ["headway", /headway/i], ["exness", /exness/i], ["hfm", /\bhfm\b|hotforex/i], ["tickmill", /tickmill/i],
  ["justmarkets", /just ?markets|justforex/i], ["roboforex", /robo ?forex|\brobo\b/i],
  ["xm", /\bxm\b|xm global/i], ["tmgm", /tmgm/i],
];

const sec = (id) => KB_SECTIONS.find((s) => s.id === id);

function splitBrokers(text) {
  const [intro, ...rest] = text.split(/^(?=### )/m);
  const items = rest.map((r) => {
    const title = r.split("\n", 1)[0].replace(/^###\s*/, "").trim();
    const key = (BROKERS.find(([, rx]) => rx.test(title)) || [title.toLowerCase()])[0];
    const firstBullet = r.split("\n").find((l) => l.startsWith("- ")) || "";
    return { key, title, text: r.trim(), summary: `### ${title}\n${firstBullet}` };
  });
  return { intro: intro.trim(), items };
}
const BROKER_SEC = (() => { try { return sec("6") ? splitBrokers(sec("6").text) : null; } catch { return null; } })();

/**
 * @param {{ recent: string[], page?: string, lang?: "id"|"ms"|"en" }} p  recent = pesan pengguna terakhir (lama -> baru)
 * @returns {{ text: string, ids: string[] }}
 */
export function selectKb({ recent, page = "", lang }) {
  const corpus = (recent || []).slice(-4).join(" \n ");
  const hay = corpus + " " + page;
  const want = new Set();
  let matched = false;
  for (const [id, rx] of Object.entries(TOPIC)) if (rx.test(corpus)) { want.add(id); matched = true; }
  if (want.has("3")) want.add("3b");
  const brokers = BROKERS.filter(([, rx]) => rx.test(hay)).map(([k]) => k);
  const needBroker = brokers.length > 0 || BROKER_NEED.test(corpus);
  if (!matched && !brokers.length && corpus.replace(/\s+/g, " ").trim().length > 12) WIDE.forEach((id) => want.add(id));
  // Broker disebut tanpa topik yang jelas (mis. jawaban "HFM" saat pengumpulan data tiket): jadwal dan pindah mitra relevan.
  if (brokers.length && !matched) { want.add("2b"); want.add("4"); }

  const out = [];
  const ids = [];
  for (const s of KB_SECTIONS) {
    if (s.id === "6" && BROKER_SEC) {
      if (!needBroker && !want.size) continue;
      const pick = brokers.length ? BROKER_SEC.items.filter((i) => brokers.includes(i.key)) : [];
      const body = brokers.length ? pick.map((i) => i.text) : BROKER_SEC.items.map((i) => i.summary);
      out.push(s.text.split("\n", 1)[0] + "\n\n" + BROKER_SEC.intro.split("\n").slice(1).join("\n").trim() + "\n\n" + body.join("\n\n"));
      ids.push(brokers.length ? "6:" + pick.map((i) => i.key).join("+") : "6:ringkas");
      continue;
    }
    if (s.id === "10") { if (lang === "en" || !lang) { out.push(s.text); ids.push(s.id); } continue; }
    if (s.id === "11") { if (lang === "ms" || !lang) { out.push(s.text); ids.push(s.id); } continue; }
    if (CORE.has(s.id) || !(s.id in TOPIC) && s.id !== "6") { out.push(s.text); ids.push(s.id); continue; }
    if (want.has(s.id)) { out.push(s.text); ids.push(s.id); }
  }
  return { text: [KB_PREAMBLE, ...out].filter(Boolean).join("\n\n"), ids };
}

/** Prompt sistem untuk satu giliran. Bila apa pun gagal, kembali ke prompt lengkap. */
export function buildSystemPrompt({ messages, page, lang }) {
  try {
    const recent = (messages || []).filter((m) => m.role === "user").map((m) => String(m.content || ""));
    const { text, ids } = selectKb({ recent, page, lang });
    return { prompt: SYSTEM_HEAD + text + SYSTEM_TAIL, ids };
  } catch (e) {
    console.error("cs-kb gagal, pakai prompt lengkap:", e.message);
    return { prompt: SYSTEM_PROMPT, ids: ["penuh"] };
  }
}
