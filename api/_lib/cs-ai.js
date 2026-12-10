// Panggil model lewat endpoint yang kompatibel dengan OpenAI (/chat/completions).
// Bisa diarahkan ke 9Router (combo fallback), Gemini, atau penyedia lain lewat env.
//   CS_AI_BASE_URL, CS_AI_API_KEY, CS_AI_MODEL    -> penyedia utama
//   CS_AI2_BASE_URL, CS_AI2_API_KEY, CS_AI2_MODEL -> cadangan (opsional)

function providers() {
  const list = [];
  for (const p of ["CS_AI", "CS_AI2"]) {
    const base = process.env[`${p}_BASE_URL`];
    const key = process.env[`${p}_API_KEY`];
    const model = process.env[`${p}_MODEL`];
    if (base && key && model) list.push({ base: base.replace(/\/+$/, ""), key, model });
  }
  return list;
}

const BUDGET_MS = 26000; // total waktu untuk semua penyedia (fungsi dibatasi 30 detik)
const FIRST_CAP_MS = 10000; // penyedia utama tidak boleh memakan lebih dari ini
const SKIP_MS = 60000; // 413 (permintaan terlalu besar) bersifat tetap: lewati penyedia itu sebentar
const skipUntil = new Map();

export async function askModel(system, history) {
  const ps = providers();
  if (!ps.length) throw new Error("CS_AI_BASE_URL / CS_AI_API_KEY / CS_AI_MODEL belum diset");
  const errs = [];
  const start = Date.now();
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    const isLast = i === ps.length - 1;
    const remaining = BUDGET_MS - (Date.now() - start);
    if (remaining < 3000) { errs.push(`${p.model}: waktu habis sebelum dicoba`); break; }
    if (!isLast && Date.now() < (skipUntil.get(p.model) || 0)) { errs.push(`${p.model}: dilewati sementara (413)`); continue; }
    const timeout = isLast ? remaining : Math.min(FIRST_CAP_MS, remaining);
    try {
      const r = await fetch(`${p.base}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${p.key}` },
        body: JSON.stringify({
          model: p.model,
          messages: [{ role: "system", content: system }, ...history],
          max_tokens: 600,
          temperature: 0.3,
        }),
        signal: AbortSignal.timeout(timeout),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`${r.status} ${data?.error?.message || ""}`.trim());
      const text = data?.choices?.[0]?.message?.content;
      if (!text || !String(text).trim()) throw new Error("jawaban kosong");
      return String(text).trim();
    } catch (e) {
      if (/^413\b/.test(String(e.message))) skipUntil.set(p.model, Date.now() + SKIP_MS);
      errs.push(`${p.model}: ${String(e.message || e).replace(/\s+/g, " ").slice(0, 140)}`);
      console.error("CS AI gagal:", p.model, e.message);
    }
  }
  // Gabungkan alasan gagal semua penyedia supaya notifikasi admin menunjukkan penyebabnya.
  throw new Error(errs.join(" | "));
}
