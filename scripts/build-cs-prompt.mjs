// Jalankan setelah mengubah cs/system-prompt.md atau cs/knowledge-base.md:
//   node scripts/build-cs-prompt.mjs
// Hasilnya: api/_lib/cs-prompt.js (dipakai bot saat berjalan). JANGAN diedit manual.
// Basis pengetahuan dipecah per bagian "## ..." (dan per broker "### ..." pada bagian 6).
// Pemilihan bagian per pertanyaan dilakukan saat berjalan oleh api/_lib/cs-kb.js,
// supaya prompt yang dikirim ke model tetap kecil (batas token Groq).
import { readFileSync, writeFileSync } from "node:fs";

const sp = readFileSync("cs/system-prompt.md", "utf8");
const kb = readFileSync("cs/knowledge-base.md", "utf8").trim();
const parts = sp.split(/^---\s*$/m);
if (parts.length < 3) throw new Error("system-prompt.md harus punya blok di antara dua baris '---'");
const prompt = parts[1].trim();
const slot = "(tempel isi knowledge-base.md di sini)";
if (!prompt.includes(slot)) throw new Error("Penanda knowledge-base tidak ditemukan di system-prompt.md");
const [head, tail = ""] = prompt.split(slot);

// Pecah KB: preamble + bagian "## <id>. judul". Bagian tanpa id yang dikenal tetap dikirim selalu (aman).
const chunks = kb.split(/^(?=## )/m);
const preamble = chunks[0].startsWith("## ") ? "" : chunks.shift().trim();
const sections = chunks.map((c) => {
  const title = c.split("\n", 1)[0].replace(/^##\s*/, "").trim();
  const id = (title.match(/^(\d+[a-z]?)\./) || [])[1] || title;
  return { id, title, text: c.trim() };
});
if (!sections.length) throw new Error("knowledge-base.md tidak memiliki bagian '## ...'");

const full = head + kb + tail;
writeFileSync(
  "api/_lib/cs-prompt.js",
  "// DIHASILKAN OTOMATIS oleh scripts/build-cs-prompt.mjs. Jangan diedit manual.\n" +
    "export const SYSTEM_HEAD = " + JSON.stringify(head) + ";\n" +
    "export const SYSTEM_TAIL = " + JSON.stringify(tail) + ";\n" +
    "export const KB_PREAMBLE = " + JSON.stringify(preamble) + ";\n" +
    "export const KB_SECTIONS = " + JSON.stringify(sections) + ";\n" +
    "// Prompt lengkap (semua bagian): dipakai sebagai cadangan bila pemilihan gagal.\n" +
    "export const SYSTEM_PROMPT = " + JSON.stringify(full) + ";\n"
);
console.log("OK. Prompt lengkap:", full.length, "karakter;", sections.length, "bagian KB:", sections.map((s) => s.id).join(", "));
