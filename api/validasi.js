import { createHash } from 'node:crypto';
import { kv } from '@vercel/kv';
import { queueValidasi } from './_lib/validasi-queue.js';
import { sendReply, sendAdminNotice } from './_lib/mailer.js';

// api/validasi.js
// Endpoint pengganti Formspree untuk form validasi akun di indorebate.com/validasi.html
//
// ENV VARS yang dipakai (mengikuti penamaan yang sudah ada di project indorebate-bot):
//   BOT_TOKEN            -> token bot Telegram yang sudah ada (Jul 1), dipakai ulang
//   VALIDASI_CHAT_ID     -> chat_id channel "Validasi Indorebate" (-1003933395442)
//   RESEND_API_KEY       -> sudah ada di project ini
//   RESEND_FROM_EMAIL    -> sudah ada di project ini, isinya "Indorebate Validasi <noreply@indorebate.com>"
//   ADMIN_EMAIL          -> penerima notifikasi admin (dikirim lewat Gmail, bukan Resend)
//   TURNSTILE_SECRET_KEY -> BARU. Secret key dari https://dash.cloudflare.com/?to=/:account/turnstile
//                           (pasangan dari site key yang dipasang di validasi.html). JANGAN taruh
//                           di client, hanya sebagai env var Vercel.
//
// ALLOWED_ORIGIN di-hardcode langsung di kode (bukan env var) karena nilainya tidak akan berubah.

// Vercel (paket Hobby) secara default MEMATIKAN serverless function setelah
// 10 detik walau kode di dalamnya belum selesai. Handler ini sendiri
// (verifikasi Turnstile + kirim Telegram + 2 email + simpan Google Sheet)
// dalam kondisi normal makan waktu ~5-15 detik, dan bisa lebih lama lagi
// kalau kena cold start. Kalau function dimatikan Vercel di tengah jalan,
// browser user tidak akan pernah menerima respons -> terlihat seperti form
// "macet"/error padahal sebenarnya prosesnya sedang berjalan (dan mungkin
// tetap selesai di background, tapi user tidak pernah tahu hasilnya).
// Baris ini menaikkan batas waktu function menjadi 30 detik (masih di
// bawah batas maksimum 60 detik yang diizinkan di paket Hobby tanpa perlu
// upgrade plan) supaya function benar-benar sempat mengirim respons balik
// sebelum di-timeout paksa oleh platform.
export const config = {
  maxDuration: 30,
};

const ALLOWED_ORIGIN = 'https://indorebate.com';

const ALLOWED_BROKERS = [
  'Headway', 'Exness', 'HFM', 'Tickmill', 'JustMarkets', 'RoboForex', 'XM Global', 'TMGM',
];

// Timeout (ms) untuk setiap panggilan keluar. Tanpa ini, kalau salah satu
// layanan pihak ketiga (Cloudflare, Telegram, Resend, Google Sheet) lambat
// atau hang, seluruh request bisa menggantung sampai batas waktu Vercel,
// dan di sisi user form terlihat "macet" di tombol MENGIRIM... Fungsi
// fetchWithTimeout ini yang memastikan kita selalu gagal-cepat dengan jelas
// alih-alih menggantung tanpa batas.
async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// --- Anti-spam: verifikasi token Cloudflare Turnstile dari client ---
// Fail closed: kalau secret belum diset, atau Cloudflare tidak merespons
// dalam waktu wajar, atau token tidak valid -> tolak submission. Lebih
// aman menolak request asli yang jarang terjadi (bisa retry) daripada
// diam-diam membuka celah spam kalau verifikasi gagal karena alasan lain.
async function verifyTurnstile(token, remoteIp) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    throw new Error('TURNSTILE_SECRET_KEY belum diset di environment variables.');
  }
  if (!token || typeof token !== 'string') {
    return { success: false, reason: 'missing-token' };
  }

  const body = new URLSearchParams();
  body.append('secret', secret);
  body.append('response', token);
  if (remoteIp) body.append('remoteip', remoteIp);

  let res;
  try {
    res = await fetchWithTimeout(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      { method: 'POST', body },
      6000
    );
  } catch (err) {
    // Timeout / network error ke Cloudflare -> anggap gagal verifikasi,
    // tapi jangan sampai request user menggantung menunggunya.
    return { success: false, reason: 'verify-request-failed' };
  }

  let data;
  try {
    data = await res.json();
  } catch (err) {
    return { success: false, reason: 'verify-bad-response' };
  }

  return { success: !!data.success, reason: data['error-codes'] || null };
}

async function sendTelegramMessage(text) {
  const token = process.env.BOT_TOKEN;
  const chatId = process.env.VALIDASI_CHAT_ID;
  if (!token || !chatId) throw new Error('Telegram env vars belum diset (BOT_TOKEN / VALIDASI_CHAT_ID)');

  const res = await fetchWithTimeout(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  }, 8000);
  const data = await res.json();
  if (!data.ok) throw new Error('Telegram API error: ' + JSON.stringify(data));
  return data;
}

// Ringkas penyebab error untuk ditampilkan di kartu cadangan: tanpa token,
// tanpa HTML, maksimal 220 karakter.
function describeError(err) {
  const raw = String((err && (err.message || err)) || 'error tidak diketahui');
  const cause = err && err.cause && (err.cause.code || err.cause.message);
  const msg = (cause ? raw + ' (' + cause + ')' : raw)
    .replace(/bot\d+:[\w-]+/g, 'bot***')
    .replace(/\s+/g, ' ')
    .trim();
  return msg.length > 220 ? msg.slice(0, 217) + '...' : msg;
}

// Satu percobaan queueValidasi dengan batas waktu, supaya total (2 percobaan +
// notifikasi lama) tetap di bawah maxDuration 30 detik.
function queueWithTimeout(data, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout ' + ms / 1000 + ' dtk')), ms);
  });
  return Promise.race([queueValidasi(data), timeout]).finally(() => clearTimeout(timer));
}

// Kirim request ke antrian bot baru (pesan Telegram dengan tombol Sukses/Gagal).
// Gagal -> coba ulang SEKALI setelah jeda singkat. Masih gagal -> jatuh ke
// notifikasi lama beserta penyebab error, supaya submission tidak hilang.
// Pesan lama tidak punya tombol: proses manual.
// Catatan: bila percobaan pertama sebenarnya terkirim tetapi responsnya hilang,
// retry bisa menghasilkan dua kartu untuk request yang sama (aman, tinggal abaikan satu).
async function notifyTelegram(telegramText, data) {
  let firstErr;
  try {
    await queueWithTimeout(data, 9000);
    return;
  } catch (err) {
    firstErr = err;
    console.error('queueValidasi gagal (percobaan 1), mencoba ulang:', err);
  }
  await new Promise((r) => setTimeout(r, 400));
  try {
    await queueWithTimeout(data, 9000);
    return;
  } catch (err) {
    console.error('queueValidasi gagal (percobaan 2), pakai notifikasi lama:', err);
    const reason = describeError(err);
    const first = describeError(firstErr);
    await sendTelegramMessage(
      telegramText +
        '\n\n⚠️ Tombol hasil tidak tersedia, balas manual.' +
        '\nPenyebab: <code>' + escapeHtml(reason) + '</code>' +
        (first !== reason ? '\nPercobaan 1: <code>' + escapeHtml(first) + '</code>' : '')
    );
  }
}

async function sendEmail({ to, subject, html, replyTo }) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!apiKey || !from) throw new Error('Resend env vars belum diset');

  const payload = { from, to, subject, html };
  if (replyTo) payload.reply_to = replyTo;

  const res = await fetchWithTimeout('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  }, 8000);
  const data = await res.json();
  if (!res.ok) throw new Error('Resend API error: ' + JSON.stringify(data));
  return data;
}

// Email konfirmasi ke user: coba Resend dulu. Kalau gagal (mis. kuota habis atau
// Resend bermasalah), kirim lewat Gmail (akun GMAIL_USER) supaya user tetap
// menerima konfirmasi. Hanya dipakai untuk email ke user, bukan email admin.
function htmlToPlainText(html) {
  return html
    .replace(/<li>/g, '- ')
    .replace(/<\/(p|li|h2|ul)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .split('\n').map((l) => l.trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
}

async function sendUserConfirmation({ to, subject, html }) {
  try {
    return await sendEmail({ to, subject, html });
  } catch (err) {
    console.error('Resend gagal untuk email user, coba kirim lewat Gmail:', err);
  }
  return await Promise.race([
    sendReply({ to, subject, text: htmlToPlainText(html), html }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Gmail tidak merespons dalam 10 detik')), 10000)),
  ]);
}

// Email data request ke admin: dikirim lewat Gmail (bukan Resend), supaya kuota Resend
// hanya terpakai untuk email konfirmasi ke user. Pengirimnya akun ADMIN_SMTP_USER kalau
// diisi, kalau tidak akun GMAIL_USER. Reply-To diarahkan ke email pendaftar.
async function sendAdminEmail({ to, subject, html, replyTo }) {
  if (!to) throw new Error('ADMIN_EMAIL belum diset');
  return await Promise.race([
    sendAdminNotice({ to, subject, text: htmlToPlainText(html), html, replyTo }),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Gmail admin tidak merespons dalam 12 detik')), 12000)),
  ]);
}

// Simpan data pendaftar ke Google Sheets (lewat Apps Script Web App) — arsip
// permanen untuk dipakai lagi nanti (rekap, marketing, dll). Ini TIDAK
// mengubah apa pun yang user lihat: user tetap cukup submit form ini saja,
// tidak diarahkan ke mana pun.
async function saveToGoogleSheet({ full_name, account_number, broker_name, email }) {
  const webhookUrl = process.env.GOOGLE_SHEET_WEBHOOK_URL;

  if (!webhookUrl) {
    console.warn('Google Sheet webhook belum dikonfigurasi, lewati penyimpanan.');
    return;
  }

  const res = await fetchWithTimeout(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      full_name,
      account_number,
      broker_name,
      email,
      tanggal_daftar: new Date().toISOString(),
    }),
  }, 8000);

  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Google Sheet webhook respons tidak valid: ${text}`);
  }
  if (!data.success) {
    throw new Error(`Google Sheet webhook gagal: ${text}`);
  }
}

// Penghalang duplikat: pengiriman dengan broker + nomor akun + email yang sama dalam 30 menit
// diperlakukan sebagai pengiriman ulang. Tidak ada kartu Telegram, email, atau baris Sheet baru.
const DUP_TTL_SECONDS = 30 * 60;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  let dupKey = null; // terisi jika request ini yang "memegang" kunci duplikat

  try {
    const body = req.body || {};
    const full_name = typeof body.full_name === 'string' ? body.full_name.trim() : '';
    const account_number = typeof body.account_number === 'string' ? body.account_number.trim() : '';
    const broker_name = typeof body.broker_name === 'string' ? body.broker_name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const turnstileToken = typeof body.cf_turnstile_response === 'string' ? body.cf_turnstile_response : '';
    // Bahasa halaman asal form ('en' dari halaman Inggris, 'ms' dari /ms/pengesahan.html). Selain itu dianggap Indonesia.
    // Hanya mempengaruhi bahasa email; validasi dan notifikasi Telegram tidak berubah.
    const lang = body.lang === 'en' || body.lang === 'ms' ? body.lang : 'id';
    // Honeypot: field ini tidak pernah terlihat/terisi oleh user asli.
    // Kalau terisi, diam-diam balas "sukses" tanpa memproses apa pun,
    // supaya bot tidak tahu ia terdeteksi dan tidak mencoba variasi lain.
    const honeypot = typeof body.website === 'string' ? body.website.trim() : '';
    if (honeypot) {
      return res.status(200).json({ success: true });
    }

    // --- Validasi ulang di server, jangan percaya input client ---
    if (full_name.length < 2) {
      return res.status(400).json({ success: false, error: lang === 'ms' ? 'Nama tidak sah.' : 'Nama tidak valid.' });
    }
    if (!/^[0-9]+$/.test(account_number)) {
      return res.status(400).json({ success: false, error: lang === 'ms' ? 'Nombor akaun tidak sah.' : 'Nomor akun tidak valid.' });
    }
    if (!ALLOWED_BROKERS.includes(broker_name)) {
      return res.status(400).json({ success: false, error: lang === 'ms' ? 'Broker tidak sah.' : 'Broker tidak valid.' });
    }
    if (!isValidEmail(email)) {
      return res.status(400).json({ success: false, error: lang === 'ms' ? 'E-mel tidak sah.' : 'Email tidak valid.' });
    }

    // --- Anti-spam: captcha wajib valid sebelum lanjut ---
    const remoteIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || undefined;
    let turnstileResult;
    try {
      turnstileResult = await verifyTurnstile(turnstileToken, remoteIp);
    } catch (err) {
      // TURNSTILE_SECRET_KEY belum diset -> ini kesalahan konfigurasi kita,
      // bukan kesalahan user. Log jelas supaya ketahuan saat setup, tapi
      // jangan buat user menunggu tanpa jawaban.
      console.error('Turnstile config error:', err);
      return res.status(500).json({
        success: false,
        error: lang === 'ms' ? 'Pengesahan keselamatan belum dikonfigurasikan. Hubungi admin.' : 'Verifikasi keamanan belum dikonfigurasi. Hubungi admin.',
      });
    }
    if (!turnstileResult.success) {
      console.warn('Turnstile verification failed:', turnstileResult.reason);
      return res.status(400).json({
        success: false,
        error: lang === 'ms' ? 'Pengesahan keselamatan gagal atau telah tamat tempoh. Sila muat semula halaman dan cuba lagi.' : 'Verifikasi keamanan gagal atau kedaluwarsa. Silakan muat ulang halaman dan coba lagi.',
      });
    }

    // --- Penghalang duplikat (gagal-terbuka: kalau KV bermasalah, tetap diproses) ---
    try {
      const key = 'val:dup:' + createHash('sha256')
        .update([broker_name, account_number, email.toLowerCase()].join('|')).digest('hex').slice(0, 32);
      const held = await kv.set(key, Date.now(), { nx: true, ex: DUP_TTL_SECONDS });
      if (held === null) {
        console.log('Validasi duplikat diabaikan:', broker_name, account_number);
        return res.status(200).json({ success: true, duplicate: true });
      }
      dupKey = key;
    } catch (err) {
      console.error('Cek duplikat gagal, lanjut tanpa penghalang:', err.message);
    }

    const now = new Date().toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short',
    });
    // Waktu untuk email versi Inggris (Telegram tetap pakai `now` berbahasa Indonesia).
    const nowEn = new Date().toLocaleString('en-GB', {
      timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short',
    });

    // --- 1. Kirim notifikasi ke Telegram (channel khusus validasi) ---
    const telegramText =
      `🆕 <b>Validasi Akun Baru</b>\n\n` +
      `👤 Nama: ${escapeHtml(full_name)}\n` +
      `🔢 No. Akun: ${escapeHtml(account_number)}\n` +
      `🏦 Broker: ${escapeHtml(broker_name)}\n` +
      `📧 Email: ${escapeHtml(email)}\n` +
      `🕒 ${now} WIB`;

    // --- 2 & 3. Kirim email ke admin (detail lengkap) & ke user (konfirmasi) ---
    // Bahasa email mengikuti halaman asal form (lang = 'en' atau 'id').
    const adminEmailHtml = lang === 'ms'
      ? `
      <h2>Pengesahan Akaun Baharu (borang Melayu)</h2>
      <p><strong>Nama:</strong> ${escapeHtml(full_name)}</p>
      <p><strong>No. Akaun:</strong> ${escapeHtml(account_number)}</p>
      <p><strong>Broker:</strong> ${escapeHtml(broker_name)}</p>
      <p><strong>E-mel:</strong> ${escapeHtml(email)}</p>
      <p><strong>Masa:</strong> ${now} WIB</p>
      <p><strong>Bahasa:</strong> Melayu (klien ini menggunakan versi Melayu laman web; balas dalam Bahasa Melayu)</p>
    `
      : lang === 'en'
      ? `
      <h2>New Account Validation (English form)</h2>
      <p><strong>Name:</strong> ${escapeHtml(full_name)}</p>
      <p><strong>Account No.:</strong> ${escapeHtml(account_number)}</p>
      <p><strong>Broker:</strong> ${escapeHtml(broker_name)}</p>
      <p><strong>Email:</strong> ${escapeHtml(email)}</p>
      <p><strong>Time:</strong> ${nowEn} WIB (Jakarta time)</p>
      <p><strong>Language:</strong> English (this client used the English version of the site)</p>
    `
      : `
      <h2>Validasi Akun Baru</h2>
      <p><strong>Nama:</strong> ${escapeHtml(full_name)}</p>
      <p><strong>No. Akun:</strong> ${escapeHtml(account_number)}</p>
      <p><strong>Broker:</strong> ${escapeHtml(broker_name)}</p>
      <p><strong>Email:</strong> ${escapeHtml(email)}</p>
      <p><strong>Waktu:</strong> ${now} WIB</p>
    `;

    const userEmailHtml = lang === 'ms'
      ? `
      <p>Helo ${escapeHtml(full_name)},</p>
      <p>Terima kasih, permintaan pengesahan akaun trading anda di <strong>Indorebate</strong> telah kami terima dengan butiran berikut:</p>
      <ul>
        <li><strong>No. Akaun:</strong> ${escapeHtml(account_number)}</li>
        <li><strong>Broker:</strong> ${escapeHtml(broker_name)}</li>
      </ul>
      <p>Pasukan kami akan memproses pengesahan ini dalam tempoh 1x24 jam. <strong>Hasil pengesahan (berjaya atau tidak) akan kami maklumkan melalui e-mel berasingan.</strong> Sila semak juga folder Spam jika e-mel belum diterima.</p>
      <p><strong>E-mel ini dihantar secara automatik daripada alamat yang tidak menerima balasan. Sila jangan membalas e-mel ini.</strong></p>
      <p>Jika anda tidak membuat permintaan ini, abaikan e-mel ini.</p>
      <p>— Pasukan Indorebate</p>
    `
      : lang === 'en'
      ? `
      <p>Hello ${escapeHtml(full_name)},</p>
      <p>Thank you, we have received your trading account validation request at <strong>Indorebate</strong> with the following details:</p>
      <ul>
        <li><strong>Account No.:</strong> ${escapeHtml(account_number)}</li>
        <li><strong>Broker:</strong> ${escapeHtml(broker_name)}</li>
      </ul>
      <p>Our team will process this validation within 1x24 hours. <strong>The validation result (successful or not) will be sent to you in a separate email.</strong> Please also check your Spam folder if the result email does not arrive.</p>
      <p><strong>This email was sent automatically from an address that cannot receive replies. Please do not reply to this email.</strong></p>
      <p>If you did not submit this request, please ignore this email.</p>
      <p>— The Indorebate Team</p>
    `
      : `
      <p>Halo ${escapeHtml(full_name)},</p>
      <p>Terima kasih, permintaan validasi akun trading Anda di <strong>Indorebate</strong> sudah kami terima dengan detail berikut:</p>
      <ul>
        <li><strong>No. Akun:</strong> ${escapeHtml(account_number)}</li>
        <li><strong>Broker:</strong> ${escapeHtml(broker_name)}</li>
      </ul>
      <p>Tim kami akan memproses validasi ini dalam waktu 1x24 jam. <strong>Hasil validasi (berhasil atau tidak) akan kami infokan melalui email terpisah.</strong> Mohon cek juga folder Spam jika email hasil belum masuk.</p>
      <p><strong>Email ini dikirim otomatis dari alamat yang tidak menerima balasan. Mohon jangan membalas email ini.</strong></p>
      <p>Jika Anda tidak merasa mengirim permintaan ini, abaikan email ini.</p>
      <p>— Tim Indorebate</p>
    `;

    const adminSubject = lang === 'en'
      ? `New Account Validation (EN) — ${account_number} — ${full_name}`
      : lang === 'ms'
        ? `Pengesahan Akaun Baharu (MS) — ${account_number} — ${full_name}`
        : `Validasi Akun Baru — ${account_number} — ${full_name}`;
    const userSubject = lang === 'en'
      ? 'Your Account Validation Request Has Been Received — Indorebate'
      : lang === 'ms'
        ? 'Permintaan Pengesahan Akaun Anda Telah Diterima — Indorebate'
        : 'Permintaan Validasi Akun Anda Sudah Diterima — Indorebate';

    // Jalankan Telegram + kedua email + simpan Google Sheet secara paralel.
    // Kalau salah satu gagal, jangan gagalkan seluruh request selama kedua email (jalur utama) berhasil.
    const results = await Promise.allSettled([
      notifyTelegram(telegramText, {
        name: full_name,
        account: account_number,
        broker: broker_name,
        email,
        lang,
      }),
      sendAdminEmail({
        to: process.env.ADMIN_EMAIL,
        subject: adminSubject,
        html: adminEmailHtml,
        replyTo: email, // reply dari email admin akan otomatis terarah ke email client
      }),
      sendUserConfirmation({
        to: email,
        subject: userSubject,
        html: userEmailHtml,
      }),
      saveToGoogleSheet({ full_name, account_number, broker_name, email }),
    ]);

    const [telegramResult, adminEmailResult, userEmailResult, sheetResult] = results;

    if (telegramResult.status === 'rejected') {
      console.error('Telegram gagal:', telegramResult.reason);
    }
    if (adminEmailResult.status === 'rejected') {
      console.error('Email admin gagal:', adminEmailResult.reason);
    }
    if (userEmailResult.status === 'rejected') {
      console.error('Email user gagal:', userEmailResult.reason);
    }
    if (sheetResult.status === 'rejected') {
      console.error('Simpan ke Google Sheet gagal:', sheetResult.reason);
    }

    // Telegram (channel "Validasi Indorebate") adalah jalur notifikasi UTAMA
    // sekarang — ini yang paling sering dipantau dan paling jarang bermasalah.
    // Kalau Telegram gagal terkirim, anggap request gagal supaya submission
    // tidak hilang diam-diam dan user tahu untuk coba lagi.
    //
    // Email (lewat Resend) dan Google Sheet dianggap PELENGKAP/best-effort:
    // kuota Resend bisa habis sewaktu-waktu dan itu di luar kendali endpoint
    // ini, jadi kegagalan email TIDAK membatalkan submission selama Telegram
    // berhasil. Begitu juga Google Sheet.
    if (telegramResult.status === 'rejected') {
      // Pengiriman gagal total: lepas kunci supaya pengguna bisa mencoba lagi.
      if (dupKey) await kv.del(dupKey).catch(() => {});
      return res.status(502).json({
        success: false,
        error: lang === 'ms' ? 'Data pengesahan belum berjaya dihantar. Sila cuba lagi sebentar lagi, atau hubungi Khidmat Pelanggan kami (https://t.me/cs_indorebate_bot?start=web_ms).' : 'Data validasi belum berhasil terkirim. Silakan coba lagi dalam beberapa saat, atau hubungi Customer Service kami (https://t.me/cs_indorebate_bot?start=web_id).',
      });
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('Validasi handler error:', err);
    if (dupKey) await kv.del(dupKey).catch(() => {});
    return res.status(500).json({
      success: false,
      error: 'Terjadi kesalahan server. Silakan coba lagi.',
    });
  }
}
