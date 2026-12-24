// Utilitas tanggal/waktu (zona waktu perangkat; target WIB), format Indonesia, dan helper umum.

export const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
export const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

export const pad = (n) => String(n).padStart(2, '0');

export const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
export const parseDateKey = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const timeStr = (d, withSeconds = true) =>
  `${pad(d.getHours())}:${pad(d.getMinutes())}${withSeconds ? ':' + pad(d.getSeconds()) : ''}`;
export const fmtDate = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
export const fmtDateLong = (d) => `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
export const fmtDateTime = (d) => `${fmtDate(d)} ${timeStr(d)}`;

export const addDays = (d, n) => {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds());
  return x;
};
export const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Awal minggu (Senin). */
export const startOfWeek = (d) => {
  const s = startOfDay(d);
  const dow = (s.getDay() + 6) % 7; // Senin = 0
  return addDays(s, -dow);
};

/** Minggu ISO 8601: Senin awal minggu, minggu 1 memuat tanggal 4 Januari. */
export function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((t - firstThursday) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return { year: t.getUTCFullYear(), week };
}
export const weekKey = (d) => {
  const { year, week } = isoWeek(d);
  return `${year}-W${pad(week)}`;
};

/** Selisih hari kalender (b - a), keduanya Date. */
export const dayDiff = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / 86400000);

export function fmtDur(ms) {
  if (ms == null || isNaN(ms)) return '—';
  const totalMin = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} m`;
  return `${h} j ${pad(m)} m`;
}

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const uid = () =>
  (globalThis.crypto?.randomUUID?.() ?? 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

const B32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Token acak untuk QR (tidak berurutan, tidak bisa ditebak). */
export function randomToken(len = 20) {
  const bytes = new Uint8Array(len);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += B32[b % B32.length];
  return out;
}

export const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Gabungkan tanggal (Date) dengan jam "HH:mm". */
export const atTime = (d, hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0, 0);
};

export const rupiah = (n) =>
  n == null || n === '' ? '—' : 'Rp ' + Number(n).toLocaleString('id-ID');

export const fmtDateTimeShort = (d) => `${fmtDate(d)} ${timeStr(d, false)}`;

/** Format Date ke ISO lokal lengkap dengan offset zona waktu perangkat (mis. +07:00). */
export function toLocalIso(d) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const abs = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** Gabungkan YYYY-MM-DD dan HH:mm menjadi Date lokal. */
export function parseLocalDateTime(ymd, hhmm = '00:00') {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const [h, min] = String(hhmm || '00:00').split(':').map(Number);
  return new Date(y, m - 1, d, h || 0, min || 0, 0, 0);
}

/** Sisa/lewat waktu yang ramah dibaca dalam hari, jam, atau menit. */
export function fmtRemMs(ms) {
  const abs = Math.max(0, Math.round(Math.abs(ms) / 60000));
  if (abs < 1) return 'kurang dari 1 menit';
  if (abs < 60) return `${abs} menit`;
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  if (hours < 24) return mins ? `${hours} jam ${mins} menit` : `${hours} jam`;
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return remH ? `${days} hari ${remH} jam` : `${days} hari`;
}

/** Format nomor HP Indonesia ke format internasional WhatsApp (628...). */
export function waPhone(phone) {
  let d = String(phone ?? '').replace(/\D+/g, '');
  if (!d) return '';
  if (d.startsWith('0')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  return d.length >= 9 ? d : '';
}

/** Normalisasi nomor HP Indonesia untuk tampilan (tanpa mengubah data). */
export const initials = (name) =>
  String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
