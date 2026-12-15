// Template email balasan validasi (HTML + teks cadangan dari satu model data).
// Password aktivasi EA TIDAK ditulis di kode: diambil dari env EA_PW_MULT dan EA_PW_ADD.

const IB_LINKS = {
  Headway: "https://indorebate.com/id/pindah-ib-headway.html",
  Exness: "https://indorebate.com/id/pindah-ib-exness.html",
  HFM: "https://indorebate.com/id/pindah-ib-hfm.html",
  Tickmill: "https://indorebate.com/id/pindah-ib-tickmill.html",
  Justmarkets: "https://indorebate.com/id/pindah-ib-justmarkets.html",
  Roboforex: "https://indorebate.com/id/pindah-ib-roboforex.html",
  XM: "https://indorebate.com/id/pindah-ib-xm.html",
  TMGM: "https://indorebate.com/id/pindah-ib-tmgm.html",
};

const IB_LINKS_EN = {
  Headway: "https://indorebate.com/switch-partner-headway.html",
  Exness: "https://indorebate.com/switch-partner-exness.html",
  HFM: "https://indorebate.com/switch-partner-hfm.html",
  Tickmill: "https://indorebate.com/switch-partner-tickmill.html",
  Justmarkets: "https://indorebate.com/switch-partner-justmarkets.html",
  Roboforex: "https://indorebate.com/switch-partner-roboforex.html",
  XM: "https://indorebate.com/switch-partner-xm.html",
  TMGM: "https://indorebate.com/switch-partner-tmgm.html",
};

const IB_LINKS_MS = {
  Headway: "https://indorebate.com/ms/tukar-rakan-kongsi-headway.html",
  Exness: "https://indorebate.com/ms/tukar-rakan-kongsi-exness.html",
  HFM: "https://indorebate.com/ms/tukar-rakan-kongsi-hfm.html",
  Tickmill: "https://indorebate.com/ms/tukar-rakan-kongsi-tickmill.html",
  Justmarkets: "https://indorebate.com/ms/tukar-rakan-kongsi-justmarkets.html",
  Roboforex: "https://indorebate.com/ms/tukar-rakan-kongsi-roboforex.html",
  XM: "https://indorebate.com/ms/tukar-rakan-kongsi-xm.html",
  TMGM: "https://indorebate.com/ms/tukar-rakan-kongsi-tmgm.html",
};

// Catatan penting: arahkan ke Syarat & Ketentuan di halaman rebate masing-masing broker.
// Anchor: #syarat-ketentuan di id/rebate-<broker>.html (ID), #terms-conditions di rebate-<broker>.html (EN, domain utama).
const TERMS_PAGE = {
  Headway: "headway", Exness: "exness", HFM: "hfm", Tickmill: "tickmill",
  Justmarkets: "justmarkets", Roboforex: "roboforex", XM: "xm", TMGM: "tmgm",
};
const DISPLAY_NAME = { Justmarkets: "JustMarkets", Roboforex: "RoboForex" };

export function canonicalBroker(raw) {
  const s = String(raw || "").toLowerCase().replace(/[^a-z]/g, "");
  if (s.startsWith("xm")) return "XM";
  const map = [
    ["headway", "Headway"], ["exness", "Exness"], ["hfm", "HFM"], ["tickmill", "Tickmill"],
    ["justmarkets", "Justmarkets"], ["roboforex", "Roboforex"], ["tmgm", "TMGM"],
  ];
  for (const [k, v] of map) if (s.includes(k)) return v;
  return null;
}

function eaPassword(acc) {
  const mult = Number(process.env.EA_PW_MULT);
  const add = Number(process.env.EA_PW_ADD);
  if (!process.env.EA_PW_MULT || !process.env.EA_PW_ADD || !Number.isFinite(mult) || !Number.isFinite(add)) {
    throw new Error("EA_PW_MULT / EA_PW_ADD belum diset di Vercel");
  }
  const digits = String(acc).replace(/\D/g, "");
  if (!digits) throw new Error("Nomor akun tidak valid");
  return String(parseInt(digits, 10) * mult + add);
}

// ---------- Utilitas ----------
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const rich = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>"); // **tebal** -> <b>
const plain = (s) => String(s).replace(/\*\*(.+?)\*\*/g, "$1");

const SITE = "https://indorebate.com";
const SUPPORT_EMAIL = "support@indorebate.com";
const CS_LINK = (l) => `https://t.me/cs_indorebate_bot?start=web_${l}`;
const termsUrl = (slug, l) => l === "en"
  ? `${SITE}/rebate-${slug}.html#terms-conditions`
  : `${SITE}/${l === "ms" ? "ms" : "id"}/rebate-${slug}.html#syarat-ketentuan`;
const toolsUrl = (l) => (l === "en" ? `${SITE}/free-tools.html` : l === "ms" ? `${SITE}/ms/alat-percuma.html` : `${SITE}/id/tools-gratis.html`);
const normL = (x) => (x === "en" || x === "ms" ? x : "id");

// ---------- Teks per bahasa ----------
const COPY = {
  id: {
    okBadge: "Validasi berhasil",
    okSub: (b, a) => `Akun ${b} ${a} sudah terdaftar di bawah Indorebate.`,
    tmgmSub: (b, a) => `Akun ${b} ${a} kini menjadi wallet penampung rebate Anda.`,
    rBroker: "Broker", rAcc: "No. akun", rPay: "Jadwal rebate",
    howT: "Agar rebate masuk",
    steps: (b, a) => [
      `Trading di akun ini (**${b} ${a}**), bukan akun lama.`,
      "Rebate bukan bonus deposit. Rebate dihitung dari order yang dibuka dan ditutup, jadi deposit saja tidak menghasilkan rebate.",
    ],
    tmgmT: "Penting",
    tmgmSteps: (a) => [
      `Buat akun trading tambahan untuk keperluan trading. Akun **${a}** hanya berfungsi sebagai wallet penampung rebate.`,
      "Akun trading baru yang dibuat dengan email yang sama otomatis aktif rebate.",
      "Jika tidak yakin rebate sudah aktif, lakukan validasi di indorebate.com.",
    ],
    termsBtn: (n) => `Baca Syarat & Ketentuan ${n}`,
    toolsT: "Free Tools untuk Anda",
    pwL: (a) => `Password aktivasi EA (khusus akun ${a})`,
    toolsLink: "Lihat EA & Indikator gratis",
    tmgmTools: "Jika Anda sudah membuat akun untuk trading, hubungi Customer Service untuk memperoleh password aktivasi EA & Indikator gratis.",
    csLink: "Hubungi Customer Service",
    fine: "Perhitungan rebate dimulai sejak akun aktif; trade sebelumnya tidak dihitung. Setiap membuat akun trading baru, lakukan validasi lagi di indorebate.com.",
    foot: "Ada pertanyaan? Hubungi",
    foot2: "Indorebate bukan broker dan tidak menyimpan dana klien.",
    noBadge: "Validasi gagal",
    noSub: (b, a) => `Akun ${b} ${a} belum berada di bawah jaringan Indorebate, jadi rebate belum bisa diaktifkan.`,
    noT: "Langkah selanjutnya",
    noTxt: (b) => `Pindahkan akun Anda ke jaringan Indorebate lewat panduan pindah mitra ${b}. Setelah itu, validasi ulang akun Anda.`,
    noBtn: "Buka panduan pindah mitra",
    noTools: "Free EA & Indikator khusus member Indorebate",
    corrT: "Koreksi hasil validasi",
    corrOk: "Mohon maaf, email kami sebelumnya keliru. Hasil yang benar: validasi **BERHASIL**. Silakan ikuti petunjuk di bawah ini.",
    corrNo: "Mohon maaf, email kami sebelumnya keliru. Hasil yang benar: validasi **GAGAL**. Abaikan seluruh isi email sebelumnya, termasuk password aktivasi EA (jika ada).",
  },
  ms: {
    okBadge: "Pengesahan berjaya",
    okSub: (b, a) => `Akaun ${b} ${a} telah didaftarkan di bawah Indorebate.`,
    tmgmSub: (b, a) => `Akaun ${b} ${a} kini menjadi wallet penerima rebat anda.`,
    rBroker: "Broker", rAcc: "No. akaun", rPay: "Jadual rebat",
    howT: "Supaya rebat masuk",
    steps: (b, a) => [
      `Trading pada akaun ini (**${b} ${a}**), bukan akaun lama.`,
      "Rebat bukan bonus deposit. Rebat dikira daripada order yang dibuka dan ditutup, jadi deposit sahaja tidak menghasilkan rebat.",
    ],
    tmgmT: "Penting",
    tmgmSteps: (a) => [
      `Buka akaun trading tambahan untuk tujuan trading. Akaun **${a}** hanya berfungsi sebagai wallet penerima rebat.`,
      "Akaun trading baharu yang dibuka dengan e-mel yang sama akan aktif rebat secara automatik.",
      "Jika tidak pasti rebat sudah aktif, lakukan pengesahan di indorebate.com.",
    ],
    termsBtn: (n) => `Baca Terma & Syarat ${n}`,
    toolsT: "Alat Percuma untuk anda",
    pwL: (a) => `Kata laluan pengaktifan EA (khusus akaun ${a})`,
    toolsLink: "Lihat EA & Penunjuk percuma",
    tmgmTools: "Jika anda sudah membuka akaun untuk trading, hubungi Khidmat Pelanggan untuk mendapatkan kata laluan pengaktifan EA & Penunjuk percuma.",
    csLink: "Hubungi Khidmat Pelanggan",
    fine: "Pengiraan rebat bermula sejak akaun aktif; trade sebelumnya tidak dikira. Setiap kali membuka akaun trading baharu, lakukan pengesahan semula di indorebate.com.",
    foot: "Ada pertanyaan? Hubungi",
    foot2: "Indorebate bukan broker dan tidak menyimpan dana klien.",
    noBadge: "Pengesahan gagal",
    noSub: (b, a) => `Akaun ${b} ${a} belum berada di bawah rangkaian Indorebate, jadi rebat belum boleh diaktifkan.`,
    noT: "Langkah seterusnya",
    noTxt: (b) => `Pindahkan akaun anda ke rangkaian Indorebate melalui panduan tukar rakan kongsi ${b}. Selepas itu, sahkan semula akaun anda.`,
    noBtn: "Buka panduan tukar rakan kongsi",
    noTools: "EA & Penunjuk percuma khusus untuk ahli Indorebate",
    corrT: "Pembetulan hasil pengesahan",
    corrOk: "Kami memohon maaf, e-mel kami sebelum ini tersilap. Hasil yang betul: pengesahan **BERJAYA**. Sila ikuti arahan di bawah.",
    corrNo: "Kami memohon maaf, e-mel kami sebelum ini tersilap. Hasil yang betul: pengesahan **GAGAL**. Abaikan seluruh kandungan e-mel sebelum ini, termasuk kata laluan pengaktifan EA (jika ada).",
  },
  en: {
    okBadge: "Validation successful",
    okSub: (b, a) => `Your ${b} account ${a} is now registered under Indorebate.`,
    tmgmSub: (b, a) => `Your ${b} account ${a} is now your rebate receiving wallet.`,
    rBroker: "Broker", rAcc: "Account no.", rPay: "Rebate schedule",
    howT: "To receive your rebate",
    steps: (b, a) => [
      `Trade on this account (**${b} ${a}**), not your old one.`,
      "A rebate is not a deposit bonus. It is calculated from orders you open and close, so depositing alone earns no rebate.",
    ],
    tmgmT: "Important",
    tmgmSteps: (a) => [
      `Create an additional trading account for trading. Account **${a}** only serves as your rebate receiving wallet.`,
      "Any new trading account created with the same email will automatically have rebate active.",
      "If you are unsure whether rebate is active, validate again at indorebate.com.",
    ],
    termsBtn: (n) => `Read ${n} Terms & Conditions`,
    toolsT: "Free Tools for you",
    pwL: (a) => `EA activation password (for account ${a} only)`,
    toolsLink: "View free EA & Indicators",
    tmgmTools: "If you have created an account for trading, please contact Customer Service to obtain the free EA & Indicator activation password.",
    csLink: "Contact Customer Service",
    fine: "Rebates are calculated from the time your account is activated; earlier trades are not counted. Validate again whenever you open a new trading account at indorebate.com.",
    foot: "Questions? Contact",
    foot2: "Indorebate is not a broker and does not hold client funds.",
    noBadge: "Validation failed",
    noSub: (b, a) => `Your ${b} account ${a} is not under the Indorebate network yet, so rebate cannot be activated.`,
    noT: "Next step",
    noTxt: (b) => `Move your account to the Indorebate network using the ${b} partner switch guide, then validate again.`,
    noBtn: "Open the partner switch guide",
    noTools: "Free EA & Indicators exclusively for Indorebate members",
    corrT: "Validation result correction",
    corrOk: "We apologize, our previous email was incorrect. The correct result: validation is **SUCCESSFUL**. Please follow the instructions below.",
    corrNo: "We apologize, our previous email was incorrect. The correct result: validation **FAILED**. Please disregard everything in the previous email, including the EA activation password (if any).",
  },
};

// Jadwal bayar: [ringkas untuk tabel, lengkap untuk langkah 3]
const PAY = {
  id: {
    default: ["H+1 setelah order ditutup, otomatis ke saldo akun trading", "Rebate dibayar otomatis H+1 setelah order ditutup, langsung ke saldo akun trading."],
    HFM: ["H+1, setelah rebate terkumpul min. $1", "Rebate dibayar otomatis H+1 setelah order ditutup, setelah rebate terkumpul minimal **$1**. Jika belum mencapai $1, rebate terakumulasi dan dibayar saat sudah tercapai."],
    Tickmill: ["Seminggu sekali, tiap Senin, ke saldo akun trading", "Rebate dibayar otomatis seminggu sekali setiap hari Senin ke saldo akun trading."],
    XM: ["Tiap 24 jam setelah order ditutup, ke myWallet", "Rebate dibayar otomatis tiap 24 jam setelah order ditutup, langsung ke myWallet."],
    TMGM: ["H+1 setelah order ditutup, otomatis ke saldo wallet", ""],
  },
  ms: {
    default: ["H+1 selepas order ditutup, automatik ke baki akaun trading", "Rebat dibayar secara automatik H+1 selepas order ditutup, terus ke baki akaun trading."],
    HFM: ["H+1, selepas rebat terkumpul min. $1", "Rebat dibayar secara automatik H+1 selepas order ditutup, selepas rebat terkumpul sekurang-kurangnya **$1**. Jika belum mencapai $1, rebat terkumpul dan dibayar apabila sudah tercapai."],
    Tickmill: ["Seminggu sekali, setiap Isnin, ke baki akaun trading", "Rebat dibayar secara automatik seminggu sekali setiap hari Isnin ke baki akaun trading."],
    XM: ["Setiap 24 jam selepas order ditutup, ke myWallet", "Rebat dibayar secara automatik setiap 24 jam selepas order ditutup, terus ke myWallet."],
    TMGM: ["H+1 selepas order ditutup, automatik ke baki wallet", ""],
  },
  en: {
    default: ["H+1 after order closure, automatically to trading account balance", "Rebates are paid automatically on an H+1 basis after order closure, directly into your trading account balance."],
    HFM: ["H+1, once rebate reaches $1 minimum", "Rebates are paid automatically on an H+1 basis after order closure, once your accumulated rebate reaches at least **$1**. If it has not reached $1, it accumulates and is paid once it does."],
    Tickmill: ["Weekly, every Monday, to trading account balance", "Rebates are paid automatically once a week, every Monday, into your trading account balance."],
    XM: ["Every 24 hours after order closure, to myWallet", "Rebates are paid automatically every 24 hours after order closure, directly to myWallet."],
    TMGM: ["H+1 after order closure, automatically to wallet balance", ""],
  },
};

// ---------- Model data (dipakai HTML dan teks) ----------
function successModel(brokerName, acc, l) {
  const t = COPY[l];
  const shown = DISPLAY_NAME[brokerName] || brokerName;
  const slug = TERMS_PAGE[brokerName];
  const pay = (PAY[l][brokerName] || PAY[l].default);
  const isTMGM = brokerName === "TMGM";
  const m = {
    ok: true, lang: l,
    badge: t.okBadge,
    intro: isTMGM ? t.tmgmSub(shown, acc) : t.okSub(shown, acc),
    rows: [[t.rBroker, shown], [t.rAcc, acc], [t.rPay, pay[0]]],
    boxTitle: isTMGM ? t.tmgmT : t.howT,
    steps: isTMGM ? t.tmgmSteps(acc) : [...t.steps(shown, acc), pay[1]],
    button: slug ? { label: t.termsBtn(shown), url: termsUrl(slug, l) } : null,
    tools: { title: t.toolsT, links: [{ label: t.toolsLink, url: toolsUrl(l) }] },
    fine: t.fine,
  };
  if (isTMGM) {
    m.tools.text = t.tmgmTools;
    m.tools.links.unshift({ label: t.csLink, url: CS_LINK(l) });
  } else {
    m.tools.pwLabel = t.pwL(acc);
    m.tools.pw = eaPassword(acc);
  }
  return m;
}

function failModel(brokerName, acc, l) {
  const t = COPY[l];
  const shown = DISPLAY_NAME[brokerName] || brokerName;
  const link = l === "en"
    ? (IB_LINKS_EN[brokerName] || `${SITE}/switch-partner-${brokerName.toLowerCase()}.html`)
    : l === "ms"
      ? (IB_LINKS_MS[brokerName] || `${SITE}/ms/tukar-rakan-kongsi-${brokerName.toLowerCase()}.html`)
      : (IB_LINKS[brokerName] || `${SITE}/id/pindah-ib-${brokerName.toLowerCase()}.html`);
  return {
    ok: false, lang: l,
    badge: t.noBadge,
    intro: t.noSub(shown, acc),
    rows: [],
    boxTitle: t.noT,
    boxText: t.noTxt(shown),
    button: { label: t.noBtn, url: link },
    tools: { simple: true, title: t.noTools, links: [{ label: "indorebate.com", url: toolsUrl(l) }] },
  };
}

// ---------- Render teks (cadangan untuk klien tanpa HTML) ----------
function renderText(m) {
  const t = COPY[m.lang];
  const out = [];
  if (m.banner) out.push(`⚠️ ${m.banner.title}`, plain(m.banner.text), "", "----------------------------------------", "");
  out.push(m.badge, "", m.intro, "");
  if (m.rows.length) { for (const [k, v] of m.rows) out.push(`${k} : ${v}`); out.push(""); }
  out.push(`${m.boxTitle}:`);
  if (m.steps) m.steps.forEach((s, i) => out.push(`${i + 1}. ${plain(s)}`));
  else out.push(m.boxText);
  out.push("");
  if (m.button) out.push(`${m.button.label}:`, m.button.url, "");
  out.push("----------------------------------------");
  out.push(`🎁 ${m.tools.title}`);
  if (m.tools.text) out.push(m.tools.text);
  if (m.tools.pw) out.push(`${m.tools.pwLabel} : ${m.tools.pw}`);
  for (const lk of m.tools.links) out.push(m.tools.simple ? lk.url : `${lk.label}: ${lk.url}`);
  if (m.fine) out.push("", m.fine);
  out.push("", "--", `${t.foot} ${SUPPORT_EMAIL}`, t.foot2);
  return out.join("\n");
}

// ---------- Render HTML (tabel + CSS inline agar aman di Gmail/Outlook) ----------
const NAVY = "#14213d";
function row(k, v, last) {
  const bd = last ? "" : "border-bottom:1px solid #e6eaef;";
  return `<tr><td style="padding:9px 0;color:#5b6675;font-size:13px;width:36%;vertical-align:top;${bd}">${esc(k)}</td><td style="padding:9px 0;font-weight:600;font-size:14px;vertical-align:top;${bd}">${esc(v)}</td></tr>`;
}
function panel(style, inner) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px"><tr><td style="${style}">${inner}</td></tr></table>`;
}
function button(url, label) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px"><tr><td bgcolor="${NAVY}" style="border-radius:8px"><a href="${esc(url)}" style="display:inline-block;padding:12px 20px;font-weight:700;font-size:15px;color:#ffffff;text-decoration:none;border-radius:8px">${esc(label)}</a></td></tr></table>`;
}

function renderHtml(m) {
  const t = COPY[m.lang];
  const col = m.ok ? "#1a7f4b" : "#b42318";
  const bg = m.ok ? "#e8f6ee" : "#fdecea";
  const banner = m.banner
    ? panel("background:#fff4e5;border:1px solid #f5c26b;border-radius:10px;padding:14px 16px;font-size:14px;line-height:1.55;color:#7a4b00",
      `<div style="font-weight:700;margin-bottom:4px">⚠️ ${esc(m.banner.title)}</div>${rich(m.banner.text)}`)
    : "";
  let b = banner + `<div style="display:inline-block;background:${bg};color:${col};font-weight:700;font-size:13px;padding:6px 12px;border-radius:999px;margin-bottom:12px">${m.ok ? "✓" : "✕"} ${esc(m.badge)}</div>`;
  b += `<p style="margin:0 0 18px;font-size:16px;line-height:1.5">${esc(m.intro)}</p>`;
  if (m.rows.length) {
    b += `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;border-top:1px solid #e6eaef">${m.rows.map((r, i) => row(r[0], r[1], i === m.rows.length - 1)).join("")}</table>`;
  }
  const inner = m.steps
    ? `<ol style="margin:0;padding-left:20px">${m.steps.map((s, i) => `<li${i < m.steps.length - 1 ? ' style="margin-bottom:6px"' : ""}>${rich(s)}</li>`).join("")}</ol>`
    : esc(m.boxText);
  b += panel("background:#f7f9fc;border:1px solid #dfe5ee;border-radius:10px;padding:16px 18px;font-size:14px;line-height:1.55",
    `<div style="font-weight:700;font-size:15px;margin-bottom:8px">${esc(m.boxTitle)}</div>${inner}`);
  if (m.button) b += button(m.button.url, m.button.label);

  if (m.tools.simple) {
    b += `<p style="margin:0;font-size:13px;color:#5b6675">🎁 ${esc(m.tools.title)}: <a href="${esc(m.tools.links[0].url)}" style="color:#8a6500">${esc(m.tools.links[0].label)}</a></p>`;
  } else {
    let tl = `<div style="font-weight:700;font-size:15px;margin-bottom:8px">🎁 ${esc(m.tools.title)}</div>`;
    if (m.tools.text) tl += `<div style="font-size:13.5px;margin-bottom:10px">${esc(m.tools.text)}</div>`;
    if (m.tools.pw) {
      tl += `<div style="color:#5b6675;font-size:12.5px;margin-bottom:6px">${esc(m.tools.pwLabel)}</div>`;
      tl += `<div style="font-family:Consolas,Menlo,monospace;font-size:20px;font-weight:700;letter-spacing:1.5px;background:#ffffff;border:1px dashed #c9a227;border-radius:8px;padding:10px 14px;margin-bottom:10px;word-break:break-all">${esc(m.tools.pw)}</div>`;
    }
    tl += m.tools.links.map((lk) => `<div style="margin-top:4px"><a href="${esc(lk.url)}" style="color:#8a6500;font-weight:700;text-decoration:underline">${esc(lk.label)} →</a></div>`).join("");
    b += panel("background:#fff8e6;border:1px solid #f0dca0;border-radius:10px;padding:16px 18px;font-size:14px", tl);
    b += `<p style="margin:0;font-size:12.5px;line-height:1.55;color:#5b6675">${esc(m.fine)}</p>`;
  }

  const foot = `<tr><td style="padding:16px 24px;background:#f4f5f7;font-size:12px;line-height:1.6;color:#5b6675;text-align:center">${esc(t.foot)} <a href="mailto:${SUPPORT_EMAIL}" style="color:#5b6675">${SUPPORT_EMAIL}</a>.<br>${esc(t.foot2)}</td></tr>`;
  return `<!DOCTYPE html><html lang="${m.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head><body style="margin:0;padding:0;background:#f4f5f7"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f5f7"><tr><td align="center" style="padding:16px 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1b2430"><tr><td style="padding:18px 24px;background:${NAVY};color:#ffffff;font-size:18px;font-weight:700;letter-spacing:.3px">Indorebate</td></tr><tr><td style="padding:24px">${b}</td></tr>${foot}</table></td></tr></table></body></html>`;
}

export function buildEmail({ broker, account, status, lang = "id" }) {
  const brokerName = canonicalBroker(broker);
  if (!brokerName) throw new Error("Broker tidak dikenali: " + broker);
  const acc = String(account || "").trim();
  if (!acc) throw new Error("Nomor akun kosong");
  const l = normL(lang);
  // Subjek sengaja tidak diubah (menjaga utas Gmail).
  if (status === "sukses") {
    const m = successModel(brokerName, acc, l);
    return {
      subject: l === "en" ? `Rebate Validation ${brokerName} #${acc}: SUCCESSFUL` : l === "ms" ? `Pengesahan Rebat ${brokerName} #${acc}: BERJAYA` : `Validasi Rebate ${brokerName} #${acc}: SUKSES`,
      text: renderText(m),
      html: renderHtml(m),
    };
  }
  if (status === "gagal") {
    const m = failModel(brokerName, acc, l);
    return {
      subject: l === "en" ? `Rebate Validation ${brokerName} #${acc}: FAILED` : l === "ms" ? `Pengesahan Rebat ${brokerName} #${acc}: GAGAL` : `Validasi Rebate ${brokerName} #${acc}: GAGAL`,
      text: renderText(m),
      html: renderHtml(m),
    };
  }
  throw new Error("Status tidak valid");
}

// Email koreksi (ralat): isi sama dengan email hasil, ditambah banner koreksi.
// Subjek berawalan "Koreksi:" / "Correction:" (utas Gmail terpisah supaya terlihat).
export function buildCorrectionEmail({ broker, account, status, lang = "id" }) {
  const base = buildEmail({ broker, account, status, lang });
  const brokerName = canonicalBroker(broker);
  const acc = String(account || "").trim();
  const l = normL(lang);
  const m = status === "sukses" ? successModel(brokerName, acc, l) : failModel(brokerName, acc, l);
  m.banner = { title: COPY[l].corrT, text: status === "sukses" ? COPY[l].corrOk : COPY[l].corrNo };
  return {
    subject: (l === "en" ? "Correction: " : l === "ms" ? "Pembetulan: " : "Koreksi: ") + base.subject,
    text: renderText(m),
    html: renderHtml(m),
  };
}
