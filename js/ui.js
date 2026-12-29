// Helper tampilan: toast, dialog, QR SVG, avatar, chip status, bunyi.

import { esc, initials, dayDiff, parseDateKey, fmtDate, fmtDateTime, fmtDateTimeShort, fmtRemMs, waPhone, rupiah } from './util.js';
import { findPlan } from './store.js';
import { membershipState } from './attendance.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

let toastTimer = null;
export function toast(msg, ms = 3200) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

/** Buka dialog modal. `html` isi form; `onSubmit(formData, close)` dipanggil saat submit valid. */
export function openDialog(html, onSubmit) {
  const dlg = $('#dlg');
  if (dlg.open) dlg.close();
  dlg.innerHTML = `<form method="dialog" novalidate>${html}</form>`;
  const form = $('form', dlg);
  form.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) {
      e.preventDefault();
      dlg.close();
    }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    try {
      await onSubmit?.(new FormData(form), () => dlg.close(), form);
    } catch (err) {
      toast(err.message || String(err), 5000);
    }
  });
  dlg.showModal();
  const first = $('input:not([type=hidden]), select, textarea', form);
  first?.focus();
  return dlg;
}

export function confirmDialog({ title, body, confirmLabel = 'Ya, lanjutkan', danger = false }) {
  return new Promise((resolve) => {
    const dlg = openDialog(
      `<h2>${esc(title)}</h2><p>${body}</p>
       <div class="dialog-actions">
         <button class="btn" type="button" data-close>Batal</button>
         <button class="btn ${danger ? 'danger' : 'primary'}" type="submit">${esc(confirmLabel)}</button>
       </div>`,
      (_fd, close) => {
        resolve(true);
        close();
      }
    );
    dlg.addEventListener('close', () => resolve(false), { once: true });
  });
}

/** SVG QR (modul hitam di atas putih, margin 4 modul). */
export function qrSvg(text) {
  if (typeof globalThis.qrcode !== 'function') return '<p class="muted">Pustaka QR belum termuat.</p>';
  const qr = globalThis.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const m = 4;
  let path = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) path += `M${c + m} ${r + m}h1v1h-1z`;
    }
  }
  const size = n + m * 2;
  return `<svg viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="Kode QR member"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

export const qrPayload = (member) => `GYMQR:${member.token}`;

let qrLibPromise = null;
/** Muat pustaka pembuat QR hanya saat membuka kartu/kirim WA member. */
export function loadQrLib() {
  if (typeof globalThis.qrcode === 'function') return Promise.resolve(globalThis.qrcode);
  qrLibPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'vendor/qrcode.js?v=19';
    s.onload = () => resolve(globalThis.qrcode);
    s.onerror = () => { qrLibPromise = null; reject(new Error('Pustaka QR gagal dimuat.')); };
    document.head.appendChild(s);
  });
  return qrLibPromise;
}

/** Bangun canvas kartu PNG QR siap kirim, salin, atau unduh. */
export function qrCardCanvas(member, opts = {}) {
  if (typeof globalThis.qrcode !== 'function') throw new Error('Pustaka QR belum termuat.');
  const cfg = typeof opts === 'string' ? { gymName: opts } : (opts || {});
  const gymName = cfg.gymName || 'Gym';
  const subtitle = String(cfg.subtitle || '').trim();
  const qr = globalThis.qrcode(0, 'M');
  qr.addData(qrPayload(member));
  qr.make();
  const n = qr.getModuleCount();
  const m = 4;
  const scale = Math.max(8, Math.floor(380 / (n + m * 2)));
  const qrSize = (n + m * 2) * scale;
  const pad = 28;
  const footer = subtitle ? 100 : 74;
  const c = document.createElement('canvas');
  c.width = qrSize + pad * 2;
  c.height = qrSize + pad * 2 + footer;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#000000';
  for (let r = 0; r < n; r++) {
    for (let col = 0; col < n; col++) {
      if (qr.isDark(r, col)) ctx.fillRect(pad + (col + m) * scale, pad + (r + m) * scale, scale, scale);
    }
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = '#1f1b16';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(member.name, c.width / 2, qrSize + pad + 24, c.width - 32);
  ctx.fillStyle = '#5f584e';
  ctx.font = '600 16px sans-serif';
  ctx.fillText(`${member.code} · ${gymName}`, c.width / 2, qrSize + pad + 52, c.width - 32);
  if (subtitle) {
    ctx.fillStyle = '#756b5e';
    ctx.font = '600 14px sans-serif';
    ctx.fillText(subtitle, c.width / 2, qrSize + pad + 78, c.width - 32);
  }
  return c;
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Gagal membuat file gambar PNG.'));
      }, 'image/png');
      return;
    }
    try {
      const bin = atob(canvas.toDataURL('image/png').split(',')[1]);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      resolve(new Blob([arr], { type: 'image/png' }));
    } catch (err) {
      reject(err);
    }
  });
}

function triggerCanvasDownload(canvas, fileName) {
  const a = document.createElement('a');
  a.href = canvas.toDataURL('image/png');
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function loadOptionalImage(src, timeoutMs = 1500) {
  if (!src || typeof Image !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    img.onload = () => { clearTimeout(timer); finish(img); };
    img.onerror = () => { clearTimeout(timer); finish(null); };
    img.src = src;
  });
}

function drawQrModules(ctx, payload, x, y, boxSize, label = '', borderColor = '#d9d0c3', borderWidth = 1) {
  const qr = globalThis.qrcode(0, 'M');
  qr.addData(payload);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 3;
  const labelSpace = label ? 26 : 0;
  const avail = boxSize - labelSpace - 16;
  const scale = Math.max(3, Math.floor(avail / (n + quiet * 2)));
  const qrDraw = n * scale;
  drawRoundRect(ctx, x, y, boxSize, boxSize, 10, '#ffffff', borderColor, borderWidth);
  const ox = Math.round(x + (boxSize - qrDraw) / 2);
  const oy = Math.round(y + (boxSize - labelSpace - qrDraw) / 2);
  ctx.fillStyle = '#000000';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) ctx.fillRect(ox + c * scale, oy + r * scale, scale, scale);
    }
  }
  if (label) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#241e16';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(label, x + boxSize / 2, y + boxSize - 14, boxSize - 16);
  }
}

function drawWrappedLines(ctx, text, x, y, maxW, lineH) {
  const words = String(text || '').split(/\s+/);
  let line = '';
  let curY = y;
  for (const w of words) {
    const cand = line ? `${line} ${w}` : w;
    if (ctx.measureText(cand).width > maxW && line) {
      ctx.fillText(line, x, curY);
      line = w;
      curY += lineH;
    } else {
      line = cand;
    }
  }
  if (line) {
    ctx.fillText(line, x, curY);
    curY += lineH;
  }
  return curY;
}

function drawMemberAvatarOnCanvas(ctx, photoImg, member, x, y, size, borderColor = '#d9d0c3') {
  if (photoImg && photoImg.width > 0 && photoImg.height > 0) {
    ctx.save();
    drawRoundRect(ctx, x, y, size, size, 12, '#1f1b16', borderColor, 2);
    ctx.clip();
    const scale = Math.max(size / photoImg.width, size / photoImg.height);
    const dw = photoImg.width * scale;
    const dh = photoImg.height * scale;
    ctx.drawImage(photoImg, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
    ctx.restore();
    drawRoundRect(ctx, x, y, size, size, 12, null, borderColor, 2);
    return;
  }
  drawRoundRect(ctx, x, y, size, size, 12, '#1f190b', borderColor, 2);
  ctx.fillStyle = '#ffcc00';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(size * 0.36)}px sans-serif`;
  ctx.fillText(initials(member?.name), x + size / 2, y + size / 2 + 1);
}

function drawRoundRect(ctx, x, y, w, h, r, fillStyle, strokeStyle, lineWidth = 1) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
  if (fillStyle) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }
  if (strokeStyle) {
    const prevWidth = ctx.lineWidth;
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = strokeStyle;
    ctx.stroke();
    ctx.lineWidth = prevWidth;
  }
}

/** Konversi canvas kartu QR menjadi Blob PNG. */
export function qrCardBlob(member, opts = {}) {
  return canvasToPngBlob(qrCardCanvas(member, opts));
}

/** Unduh gambar PNG QR siap kirim/simpan di HP member. */
export function downloadQrPng(member, opts = {}) {
  triggerCanvasDownload(qrCardCanvas(member, opts), `QR-${member.code}.png`);
}

export function avatar(member, cls = '') {
  if (member?.photo) return `<img class="avatar ${cls}" src="${member.photo}" alt="Foto ${esc(member.name)}" width="84" height="84">`;
  return `<div class="avatar ${cls}" aria-hidden="true">${esc(initials(member?.name))}</div>`;
}

const STATUS_TEXT = { frozen: 'Cuti', blacklist: 'Blacklist', inactive: 'Nonaktif' };

/** Chip status keanggotaan (teks + warna). */
export function statusChip(member, now = new Date()) {
  if (member.status === 'blacklist') return `<span class="chip bad">Blacklist</span>`;
  if (member.status === 'frozen') return `<span class="chip warn">${STATUS_TEXT.frozen}</span>`;
  if (member.status === 'inactive') return `<span class="chip">${STATUS_TEXT.inactive}</span>`;
  const st = membershipState(member, now);
  if (!st.ok) {
    if (st.code === 'expired' && st.msLeft != null && st.msLeft > -86400000) {
      return `<span class="chip bad">Lewat ${fmtRemMs(-st.msLeft)}</span>`;
    }
    const t = { nopackage: 'Tanpa paket', notstarted: 'Belum mulai', expired: 'Paket berakhir' }[st.code];
    return `<span class="chip bad">${t}</span>`;
  }
  if (st.msLeft != null && st.msLeft < 86400000) {
    return `<span class="chip warn">Sisa ${fmtRemMs(st.msLeft)}</span>`;
  }
  if (st.daysLeft <= 7) {
    return `<span class="chip warn">${st.daysLeft === 0 ? 'Berakhir hari ini' : `Berakhir ${st.daysLeft} hari lagi`}</span>`;
  }
  return `<span class="chip ok">Aktif</span>`;
}

export function planLabel(member) {
  return findPlan(member.planId)?.name ?? '—';
}

export function expiryText(member, now = new Date()) {
  if (member.endAt) {
    const dt = new Date(member.endAt);
    if (!isNaN(dt.getTime())) {
      const ms = dt.getTime() - now.getTime();
      const when = fmtDateTimeShort(dt);
      if (ms < 0) return `${when} (lewat ${fmtRemMs(-ms)})`;
      return `${when} (sisa ${fmtRemMs(ms)})`;
    }
  }
  if (!member.end) return '—';
  const left = dayDiff(now, parseDateKey(member.end));
  const when = fmtDate(parseDateKey(member.end));
  if (left < 0) return `${when} (lewat ${-left} hari)`;
  if (left === 0) return `${when} (hari ini)`;
  return `${when} (${left} hari lagi)`;
}

function memberBoundaryLabel(isoAt, dateOnly) {
  if (isoAt) {
    const dt = new Date(isoAt);
    if (!isNaN(dt.getTime())) return fmtDateTimeShort(dt);
  }
  return dateOnly ? fmtDate(parseDateKey(dateOnly)) : '—';
}

/** Ringkasan singkat masa berlaku untuk dicetak di baris bawah gambar QR. */
export function waCardSubtitle(member) {
  const plan = planLabel(member);
  if (member.status === 'frozen') return `${plan} · Status: Cuti`;
  if (member.status === 'inactive') return `${plan} · Status: Nonaktif`;
  if (member.status === 'blacklist') return `${plan} · Status: Diblokir`;
  const endStr = memberBoundaryLabel(member.endAt, member.end);
  return endStr !== '—' ? `${plan} · s.d. ${endStr}` : plan;
}

/** Tentukan apakah member perlu pengingat perpanjangan via WA (habis atau <= 3 hari lagi). */
export function needsWaReminder(member, now = new Date(), withinDays = 3) {
  if (!member || member.status !== 'active') return { need: false, kind: null };
  const st = membershipState(member, now);
  if (!st.ok && st.code === 'expired') return { need: true, kind: 'expired' };
  if (st.ok) {
    const soon = st.msLeft != null ? st.msLeft <= withinDays * 86400000 : st.daysLeft <= withinDays;
    if (soon) return { need: true, kind: 'soon' };
  }
  return { need: false, kind: null };
}

/** Susun pesan WhatsApp kartu member + status/pengingat masa aktif (presisi 24 jam bila tersedia). */
export function buildMemberWaMessage(member, gymName = 'Vano Gym', now = new Date(), mode = 'auto') {
  const gym = gymName || 'Vano Gym';
  const plan = planLabel(member);
  const planPhrase = plan && plan !== '—' ? `paket *${plan}*` : 'keanggotaan';
  const st = membershipState(member, now);
  const endStr = memberBoundaryLabel(member.endAt, member.end);
  const startStr = memberBoundaryLabel(member.startAt, member.start);

  if (mode === 'card') {
    const validText = startStr !== '—' && endStr !== '—' ? `${startStr} s.d. ${endStr}` : endStr !== '—' ? `s.d. ${endStr}` : 'Sesuai status aktif';
    return `Halo *${member.name}*,\n\nBerikut kartu member resmi *${gym}* Anda (kode *${member.code}*).\n• Paket: *${plan}*\n• Masa aktif: *${validText}*\n\nSimpan gambar kartu member terlampir di HP Anda untuk scan masuk & keluar gym. Terima kasih!`;
  }

  if (mode === 'reminder') {
    let remLine = `Status ${planPhrase} Anda aktif s.d. *${endStr}*. Jangan lupa perpanjang tepat waktu agar latihan tetap lancar.`;
    if (member.status === 'frozen') remLine = 'Status keanggotaan Anda saat ini *Cuti*. Hubungi kasir saat siap aktif kembali.';
    else if (member.status === 'inactive') remLine = 'Status keanggotaan Anda saat ini *Nonaktif*. Yuk aktifkan kembali di resepsionis!';
    else if (member.status === 'blacklist') remLine = 'Keanggotaan Anda sedang dibatasi. Silakan hubungi pengelola gym.';
    else if (!st.ok && st.code === 'expired') {
      remLine = `Masa aktif ${planPhrase} Anda telah berakhir pada *${endStr}*. Yuk perpanjang lagi di kasir agar QR tetap bisa digunakan check-in!`;
    } else if (!st.ok) {
      remLine = 'Anda belum memiliki paket aktif. Silakan pilih paket di meja kasir.';
    } else if (st.msLeft != null && st.msLeft < 86400000) {
      remLine = `Masa aktif ${planPhrase} Anda akan berakhir dalam *${fmtRemMs(st.msLeft)}* (${endStr}). Yuk segera perpanjang di kasir!`;
    } else if (st.daysLeft <= 7) {
      remLine = `Masa aktif ${planPhrase} Anda berakhir *${st.daysLeft === 0 ? `hari ini (${endStr})` : `dalam ${st.daysLeft} hari (${endStr})`}*. Yuk segera perpanjang di kasir!`;
    }
    return `Halo *${member.name}*,\n\nPengingat Member *${gym}*:\n• Kode Member: *${member.code}*\n• ${remLine}\n\nTerlampir kartu QR Anda — simpan di HP untuk scan masuk & keluar gym. Terima kasih!`;
  }

  let statusLine = `Status: *Aktif* (${plan !== '—' ? `${plan}, ` : ''}s.d. ${endStr}).`;
  if (member.status === 'frozen') statusLine = 'Status keanggotaan: *Cuti*.';
  else if (member.status === 'inactive') statusLine = 'Status keanggotaan: *Nonaktif*.';
  else if (member.status === 'blacklist') statusLine = 'Status keanggotaan: *Diblokir*.';
  else if (!st.ok) {
    if (st.code === 'expired') {
      statusLine = `Pengingat: masa aktif ${planPhrase} Anda telah berakhir pada *${endStr}*. Yuk perpanjang lagi di resepsionis!`;
    } else if (st.code === 'notstarted') {
      statusLine = `Masa aktif ${planPhrase} Anda mulai berlaku pada *${startStr}*.`;
    } else {
      statusLine = 'Status: *Belum memiliki paket aktif*.';
    }
  } else if (st.msLeft != null && st.msLeft < 86400000) {
    statusLine = `Pengingat: ${planPhrase} Anda berakhir dalam *${fmtRemMs(st.msLeft)}* (${endStr}).`;
  } else if (st.daysLeft <= 7) {
    statusLine = `Pengingat: ${planPhrase} Anda berakhir *${st.daysLeft === 0 ? `hari ini (${endStr})` : `dalam ${st.daysLeft} hari (${endStr})`}*.`;
  }
  return `Halo *${member.name}*,\n\nInformasi kartu member *${gym}*:\n• Kode Member: *${member.code}*\n• ${statusLine}\n\nSimpan gambar kartu QR terlampir di HP Anda untuk scan masuk dan keluar gym. Terima kasih!`;
}

/** Bangun link wa.me resmi dengan nomor & teks ter-encode. */
export function buildMemberWaUrl(phone, text) {
  const num = waPhone(phone);
  if (!num) return '';
  return `https://wa.me/${num}?text=${encodeURIComponent(String(text || ''))}`;
}

let audioCtx = null;
export function beep(kind) {
  try {
    audioCtx ??= new (globalThis.AudioContext || globalThis.webkitAudioContext)();
    const tones = { in: [[880, 0.12]], out: [[520, 0.12], [390, 0.12]], denied: [[220, 0.18], [220, 0.18]], ignored: [[440, 0.08]] }[kind] ?? [];
    let t = audioCtx.currentTime;
    for (const [f, d] of tones) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(audioCtx.destination);
      o.start(t);
      o.stop(t + d + 0.02);
      t += d + 0.05;
    }
    if (kind === 'denied') navigator.vibrate?.([120, 60, 120]);
    else if (kind === 'in' || kind === 'out') navigator.vibrate?.(80);
  } catch {
    /* bunyi opsional */
  }
}

/** Resize foto ke JPEG kecil agar muat di penyimpanan. */
export async function resizePhoto(file, max = 240) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}

function formatReceiptCode(id, dateLike, prefix = 'INV') {
  const clean = String(id ?? '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const tail = clean.slice(-6) || String(new Date(dateLike || Date.now()).getTime()).slice(-6);
  return `${prefix}-${tail.padStart(4, '0')}`;
}

/** Nomor referensi transaksi singkat dan konsisten untuk struk pembayaran member. */
export function receiptRefCode(pay) {
  return formatReceiptCode(pay?.id, pay?.paidAt, 'INV');
}

/** Nomor referensi transaksi singkat dan konsisten untuk struk pesanan kasir. */
export function saleReceiptRefCode(sale) {
  return formatReceiptCode(sale?.id, sale?.soldAt, 'KSR');
}

function normalizeSaleReceiptData(sale) {
  const rawItems = Array.isArray(sale?.items) ? sale.items : [];
  const items = rawItems.map((it) => {
    const qty = Math.max(1, Number(it?.qty) || 0);
    const unitPrice = Math.max(0, Number(it?.unitPrice) || 0);
    const subtotal = it?.subtotal != null ? Math.max(0, Number(it.subtotal) || 0) : qty * unitPrice;
    return {
      itemName: String(it?.itemName || 'Item'),
      qty,
      unitPrice,
      subtotal,
    };
  });
  const totalQty = items.reduce((s, x) => s + x.qty, 0);
  const computedTotal = items.reduce((s, x) => s + x.subtotal, 0);
  const totalAmount = sale?.totalAmount != null ? Math.max(0, Number(sale.totalAmount) || 0) : computedTotal;
  return { items, totalQty, totalAmount };
}

/** Susun teks WhatsApp bukti pembayaran resmi siap kirim ke member. */
export function buildReceiptWaMessage(pay, member, { settings = {}, kindLabel = 'Pembayaran' } = {}) {
  const t = new Date(pay.paidAt);
  const gym = settings.gymName || 'Vano Gym';
  const ref = receiptRefCode(pay);
  const activePeriod = member && (member.endAt || member.end)
    ? `${memberBoundaryLabel(member.startAt, member.start)} s.d. ${memberBoundaryLabel(member.endAt, member.end)}`
    : '';
  const lines = [
    `Halo *${member?.name ?? 'Member'}*,`,
    '',
    `Berikut bukti pembayaran resmi *${gym}* *(LUNAS)*:`,
    `• No. Struk: *${ref}*`,
    `• Tanggal: ${fmtDateTime(t)}`,
    `• ID Member: ${member?.code ?? '—'}`,
    `• Paket: *${pay.planName || '—'}* (${kindLabel})`,
  ];
  if (activePeriod) lines.push(`• Masa Aktif: ${activePeriod}`);
  lines.push(`• Total Bayar: *${rupiah(pay.amount)}* (${pay.method || 'Tunai'})`);
  lines.push(`• Kasir: ${pay.staff || '—'}`);
  if (pay.note) lines.push(`• Catatan: ${pay.note}`);
  lines.push('', 'Simpan bukti pembayaran ini & gambar struk terlampir. Scan kartu QR Anda saat masuk dan keluar gym. Terima kasih!');
  return lines.join('\n');
}

/** Susun teks WhatsApp struk pesanan kasir siap kirim ke pembeli. */
export function buildSaleReceiptWaMessage(sale, { settings = {} } = {}) {
  const t = new Date(sale.soldAt);
  const gym = settings.gymName || 'Vano Gym';
  const ref = saleReceiptRefCode(sale);
  const { items, totalQty, totalAmount } = normalizeSaleReceiptData(sale);
  const lines = [
    sale.note ? `Halo *${sale.note}*,` : 'Halo,',
    '',
    `Berikut struk pembayaran kasir *${gym}* *(LUNAS)*:`,
    `• No. Struk: *${ref}*`,
    `• Tanggal: ${fmtDateTime(t)}`,
    '• Pesanan:',
    ...(items.length
      ? items.map((it) => `  - ${it.itemName} ×${it.qty} (${rupiah(it.subtotal)})`)
      : ['  - Pesanan kasir']),
    `• Total (${totalQty} item): *${rupiah(totalAmount)}* (${sale.method || 'Tunai'})`,
    `• Kasir: ${sale.staff || '—'}`,
    '',
    'Simpan struk pembayaran ini & gambar struk terlampir. Terima kasih telah berkunjung!',
  ];
  return lines.join('\n');
}

function drawReceiptCardFromSections({ settings = {}, subtitle, rowsTop, rowsDetail, detailLabelMaxW = 130, totalAmount, footerText }) {
  const gymName = settings.gymName || 'Vano Gym';
  const hours = settings.openTime && settings.closeTime ? `${settings.openTime} – ${settings.closeTime} WIB` : '';

  const W = 540;
  const padX = 28;
  const headerH = hours ? 104 : 88;
  const rowH = 30;
  const H = headerH + 20 + rowsTop.length * rowH + 22 + rowsDetail.length * rowH + 18 + 68 + 62;

  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');

  // Latar kartu putih bersih + bingkai tipis
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#d9d0c3';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, W - 2, H - 2);

  // Header gelap + garis aksen oranye
  ctx.fillStyle = '#171411';
  ctx.fillRect(0, 0, W, headerH);
  ctx.fillStyle = '#d9480f';
  ctx.fillRect(0, headerH - 4, W, 4);

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 24px sans-serif';
  ctx.fillText(gymName, padX, 34, W - padX * 2 - 110);

  ctx.fillStyle = '#dfd5c7';
  ctx.font = '600 13px sans-serif';
  ctx.fillText(subtitle, padX, 60, W - padX * 2 - 110);
  if (hours) {
    ctx.fillStyle = '#b9ad9e';
    ctx.font = '500 12px sans-serif';
    ctx.fillText(`Jam buka: ${hours}`, padX, 82, W - padX * 2);
  }

  // Lencana LUNAS hijau di kanan header
  drawRoundRect(ctx, W - padX - 88, 22, 88, 30, 15, '#16a34a', null);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('LUNAS', W - padX - 44, 37);

  let y = headerH + 26;
  const drawRows = (rows, leftMaxW = 130) => {
    const rightMaxW = W - padX * 2 - leftMaxW - 10;
    for (const [k, v] of rows) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#6f665a';
      ctx.font = '500 15px sans-serif';
      ctx.fillText(String(k), padX, y, leftMaxW);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#1b1713';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(String(v), W - padX, y, rightMaxW);
      y += rowH;
    }
  };

  drawRows(rowsTop, 130);
  ctx.strokeStyle = '#ddd4c8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, y - 8);
  ctx.lineTo(W - padX, y - 8);
  ctx.stroke();
  y += 14;

  drawRows(rowsDetail, detailLabelMaxW);
  y += 8;

  // Kotak Total Bayar
  drawRoundRect(ctx, padX, y, W - padX * 2, 58, 10, '#f7f3ec', '#dfd5c6');
  ctx.textAlign = 'left';
  ctx.fillStyle = '#5f564c';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('TOTAL BAYAR', padX + 16, y + 29);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#171411';
  ctx.font = 'bold 23px sans-serif';
  ctx.fillText(rupiah(totalAmount), W - padX - 16, y + 29, 260);
  y += 84;

  ctx.textAlign = 'center';
  ctx.fillStyle = '#6f665a';
  ctx.font = '500 12.5px sans-serif';
  ctx.fillText(footerText, W / 2, y, W - padX * 2);

  return c;
}

/** Bangun canvas gambar PNG struk pembayaran siap kirim ke WhatsApp atau diunduh. */
export function receiptCardCanvas(pay, member, { settings = {}, kindLabel = 'Pembayaran' } = {}) {
  const t = new Date(pay.paidAt);
  const ref = receiptRefCode(pay);
  const activePeriod = member && (member.endAt || member.end)
    ? `${memberBoundaryLabel(member.startAt, member.start)} s.d. ${memberBoundaryLabel(member.endAt, member.end)}`
    : '';

  const rowsTop = [
    ['No. Struk', ref],
    ['Tanggal', fmtDateTime(t)],
    ['Kasir', pay.staff || '—'],
  ];
  const rowsDetail = [
    ['Member', member?.name || '—'],
    ['Kode ID', member?.code || '—'],
    ['Paket', pay.planName || '—'],
    ['Jenis', kindLabel],
  ];
  if (activePeriod) rowsDetail.push(['Masa Aktif', activePeriod]);
  rowsDetail.push(['Metode', pay.method || 'Tunai']);
  if (pay.note) rowsDetail.push(['Catatan', pay.note]);

  return drawReceiptCardFromSections({
    settings,
    subtitle: 'BUKTI PEMBAYARAN RESMI',
    rowsTop,
    rowsDetail,
    totalAmount: pay.amount,
    footerText: 'Simpan struk ini sebagai bukti sah. Scan kartu QR saat masuk & keluar.',
  });
}

/** Bangun canvas gambar PNG struk pesanan kasir siap kirim ke WhatsApp atau diunduh. */
export function saleReceiptCardCanvas(sale, { settings = {} } = {}) {
  const t = new Date(sale.soldAt);
  const ref = saleReceiptRefCode(sale);
  const { items, totalQty, totalAmount } = normalizeSaleReceiptData(sale);
  const rowsTop = [
    ['No. Struk', ref],
    ['Tanggal', fmtDateTime(t)],
    ['Kasir', sale.staff || '—'],
    ['Metode', sale.method || 'Tunai'],
  ];
  if (sale.note) rowsTop.push(['Pembeli / Cat.', sale.note]);
  const rowsDetail = items.length
    ? items.map((it) => [`${it.itemName} ×${it.qty}`, rupiah(it.subtotal)])
    : [['Pesanan kasir', rupiah(totalAmount)]];
  rowsDetail.push(['Total Item', `${totalQty} item`]);

  return drawReceiptCardFromSections({
    settings,
    subtitle: 'STRUK PEMBAYARAN KASIR',
    rowsTop,
    rowsDetail,
    detailLabelMaxW: 320,
    totalAmount,
    footerText: 'Simpan struk ini sebagai bukti pembayaran sah. Terima kasih!',
  });
}

/** Konversi canvas struk pembayaran menjadi Blob PNG. */
export function receiptCardBlob(pay, member, opts = {}) {
  return canvasToPngBlob(receiptCardCanvas(pay, member, opts));
}

/** Unduh gambar PNG struk pembayaran siap kirim lewat WhatsApp. */
export function downloadReceiptPng(pay, member, opts = {}) {
  triggerCanvasDownload(receiptCardCanvas(pay, member, opts), `Struk-${receiptRefCode(pay)}.png`);
}

/** Konversi canvas struk pesanan kasir menjadi Blob PNG. */
export function saleReceiptCardBlob(sale, opts = {}) {
  return canvasToPngBlob(saleReceiptCardCanvas(sale, opts));
}

/** Unduh gambar PNG struk pesanan kasir siap kirim lewat WhatsApp. */
export function downloadSaleReceiptPng(sale, opts = {}) {
  triggerCanvasDownload(saleReceiptCardCanvas(sale, opts), `Struk-${saleReceiptRefCode(sale)}.png`);
}

/** Bangun HTML struk pembayaran profesional (mode termal 80mm atau kuitansi A4, selalu kontras terang). */
export function buildReceiptPrintHtml(pay, member, { settings = {}, kindLabel = 'Pembayaran', layout = 'thermal' } = {}) {
  const t = new Date(pay.paidAt);
  const gymName = settings.gymName || 'Vano Gym';
  const hours = settings.openTime && settings.closeTime ? `${settings.openTime} – ${settings.closeTime} WIB` : '';
  const ref = receiptRefCode(pay);
  const memberName = member?.name || '—';
  const memberCode = member?.code || '—';
  const activePeriod = member && (member.endAt || member.end)
    ? `${memberBoundaryLabel(member.startAt, member.start)} s.d. ${memberBoundaryLabel(member.endAt, member.end)}`
    : '';
  const isA4 = layout === 'a4';
  const modeBadge = pay.method || 'Tunai';

  if (isA4) {
    return `
      <div class="pro-receipt pro-receipt-a4">
        <div class="pr-top">
          <div class="pr-brand">
            <img src="img/icon-180.png?v=13" alt="" width="40" height="40">
            <div>
              <strong>${esc(gymName)}</strong>
              <span>Kuitansi Pembayaran Resmi${hours ? ` · Buka ${esc(hours)}` : ''}</span>
            </div>
          </div>
          <div class="pr-status">
            <span class="pr-badge-lunas">LUNAS</span>
            <small>${esc(ref)}</small>
          </div>
        </div>
        <div class="pr-meta-grid">
          <div><span>No. Transaksi</span><b>${esc(ref)}</b></div>
          <div><span>Tanggal &amp; Jam</span><b>${esc(fmtDateTime(t))}</b></div>
          <div><span>Nama Member</span><b>${esc(memberName)} (${esc(memberCode)})</b></div>
          <div><span>Petugas Kasir</span><b>${esc(pay.staff || '—')}</b></div>
        </div>
        <table class="pr-table">
          <thead><tr><th>Keterangan</th><th>Metode</th><th class="r">Subtotal</th></tr></thead>
          <tbody>
            <tr>
              <td>
                <b>${esc(pay.planName || 'Keanggotaan')}</b> · ${esc(kindLabel)}
                ${activePeriod ? `<div class="pr-sub">Masa aktif: ${esc(activePeriod)}</div>` : ''}
                ${pay.note ? `<div class="pr-sub">Catatan: ${esc(pay.note)}</div>` : ''}
              </td>
              <td>${esc(modeBadge)}</td>
              <td class="r"><b>${esc(rupiah(pay.amount))}</b></td>
            </tr>
          </tbody>
        </table>
        <div class="pr-total-box">
          <span>TOTAL PEMBAYARAN</span>
          <strong>${esc(rupiah(pay.amount))}</strong>
        </div>
        <div class="pr-signs">
          <div><span>Member / Pembayar</span><div class="pr-sign-line">${esc(memberName)}</div></div>
          <div><span>Kasir / Admin</span><div class="pr-sign-line">${esc(pay.staff || 'Petugas')}</div></div>
        </div>
        <p class="pr-foot">Bukti pembayaran sah diterbitkan oleh sistem ${esc(gymName)}. Tunjukkan kartu QR member saat masuk dan keluar gym.</p>
      </div>`;
  }

  return `
    <div class="pro-receipt pro-receipt-thermal">
      <div class="pr-center">
        <img src="img/icon-180.png?v=13" alt="" width="34" height="34">
        <strong>${esc(gymName)}</strong>
        <span class="pr-subtitle">BUKTI PEMBAYARAN RESMI</span>
        ${hours ? `<small>Jam buka: ${esc(hours)}</small>` : ''}
      </div>
      <div class="pr-divider"></div>
      <div class="pr-kv">
        <span>No. Struk</span><b>${esc(ref)}</b>
        <span>Tanggal</span><b>${esc(fmtDateTime(t))}</b>
        <span>Kasir</span><b>${esc(pay.staff || '—')}</b>
        <span>Status</span><b><span class="pr-badge-lunas sm">LUNAS</span></b>
      </div>
      <div class="pr-divider"></div>
      <div class="pr-kv">
        <span>Member</span><b>${esc(memberName)}</b>
        <span>Kode ID</span><b>${esc(memberCode)}</b>
        <span>Paket</span><b>${esc(pay.planName || '—')}</b>
        <span>Jenis</span><b>${esc(kindLabel)}</b>
        ${activePeriod ? `<span>Masa Aktif</span><b>${esc(activePeriod)}</b>` : ''}
        <span>Metode</span><b>${esc(modeBadge)}</b>
        ${pay.note ? `<span>Catatan</span><b>${esc(pay.note)}</b>` : ''}
      </div>
      <div class="pr-total-box">
        <span>TOTAL BAYAR</span>
        <strong>${esc(rupiah(pay.amount))}</strong>
      </div>
      <p class="pr-foot">Simpan struk ini sebagai bukti sah. Scan kartu QR Anda saat masuk &amp; keluar gym. Terima kasih!</p>
    </div>`;
}

/** Bangun HTML struk pesanan kasir profesional (mode termal 80mm atau kuitansi A4, selalu kontras terang). */
export function buildSaleReceiptPrintHtml(sale, { settings = {}, layout = 'thermal' } = {}) {
  const t = new Date(sale.soldAt);
  const gymName = settings.gymName || 'Vano Gym';
  const hours = settings.openTime && settings.closeTime ? `${settings.openTime} – ${settings.closeTime} WIB` : '';
  const ref = saleReceiptRefCode(sale);
  const modeBadge = sale.method || 'Tunai';
  const { items, totalQty, totalAmount } = normalizeSaleReceiptData(sale);
  const isA4 = layout === 'a4';

  if (isA4) {
    const a4Rows = items.length
      ? items.map((it) => `<tr><td><b>${esc(it.itemName)}</b></td><td class="r">${it.qty}</td><td class="r">${esc(rupiah(it.unitPrice))}</td><td class="r"><b>${esc(rupiah(it.subtotal))}</b></td></tr>`).join('')
      : `<tr><td><b>Pesanan kasir</b></td><td class="r">${totalQty || 1}</td><td class="r">${esc(rupiah(totalAmount))}</td><td class="r"><b>${esc(rupiah(totalAmount))}</b></td></tr>`;
    return `
      <div class="pro-receipt pro-receipt-a4">
        <div class="pr-top">
          <div class="pr-brand">
            <img src="img/icon-180.png?v=13" alt="" width="40" height="40">
            <div>
              <strong>${esc(gymName)}</strong>
              <span>Kuitansi Pembayaran Kasir${hours ? ` · Buka ${esc(hours)}` : ''}</span>
            </div>
          </div>
          <div class="pr-status">
            <span class="pr-badge-lunas">LUNAS</span>
            <small>${esc(ref)}</small>
          </div>
        </div>
        <div class="pr-meta-grid">
          <div><span>No. Transaksi</span><b>${esc(ref)}</b></div>
          <div><span>Tanggal &amp; Jam</span><b>${esc(fmtDateTime(t))}</b></div>
          <div><span>Metode Bayar</span><b>${esc(modeBadge)}</b></div>
          <div><span>Petugas Kasir</span><b>${esc(sale.staff || '—')}</b></div>
          ${sale.note ? `<div style="grid-column:1 / -1"><span>Pembeli / Catatan</span><b>${esc(sale.note)}</b></div>` : ''}
        </div>
        <table class="pr-table">
          <thead><tr><th>Item / Pesanan</th><th class="r">Qty</th><th class="r">Harga</th><th class="r">Subtotal</th></tr></thead>
          <tbody>${a4Rows}</tbody>
        </table>
        <div class="pr-total-box">
          <span>TOTAL BAYAR (${totalQty} ITEM)</span>
          <strong>${esc(rupiah(totalAmount))}</strong>
        </div>
        <div class="pr-signs">
          <div><span>Pembeli / Pengunjung</span><div class="pr-sign-line">${esc(sale.note || 'Tamu Kasir')}</div></div>
          <div><span>Kasir / Admin</span><div class="pr-sign-line">${esc(sale.staff || 'Petugas')}</div></div>
        </div>
        <p class="pr-foot">Bukti pembayaran sah diterbitkan oleh kasir ${esc(gymName)}. Terima kasih telah berkunjung.</p>
      </div>`;
  }

  const thItems = items.length
    ? items.map((it) => `
      <div class="pr-item">
        <div><b>${esc(it.itemName)}</b><small>${it.qty} × ${esc(rupiah(it.unitPrice))}</small></div>
        <strong>${esc(rupiah(it.subtotal))}</strong>
      </div>`).join('')
    : `<div class="pr-item"><div><b>Pesanan kasir</b></div><strong>${esc(rupiah(totalAmount))}</strong></div>`;

  return `
    <div class="pro-receipt pro-receipt-thermal">
      <div class="pr-center">
        <img src="img/icon-180.png?v=13" alt="" width="34" height="34">
        <strong>${esc(gymName)}</strong>
        <span class="pr-subtitle">STRUK PEMBAYARAN KASIR</span>
        ${hours ? `<small>Jam buka: ${esc(hours)}</small>` : ''}
      </div>
      <div class="pr-divider"></div>
      <div class="pr-kv">
        <span>No. Struk</span><b>${esc(ref)}</b>
        <span>Tanggal</span><b>${esc(fmtDateTime(t))}</b>
        <span>Kasir</span><b>${esc(sale.staff || '—')}</b>
        <span>Metode</span><b>${esc(modeBadge)}</b>
        <span>Status</span><b><span class="pr-badge-lunas sm">LUNAS</span></b>
        ${sale.note ? `<span>Pembeli</span><b>${esc(sale.note)}</b>` : ''}
      </div>
      <div class="pr-divider"></div>
      <div class="pr-items">${thItems}</div>
      <div class="pr-divider"></div>
      <div class="pr-kv">
        <span>Total Item</span><b>${totalQty} item</b>
      </div>
      <div class="pr-total-box">
        <span>TOTAL BAYAR</span>
        <strong>${esc(rupiah(totalAmount))}</strong>
      </div>
      <p class="pr-foot">Simpan struk ini sebagai bukti pembayaran sah. Terima kasih telah berkunjung ke ${esc(gymName)}!</p>
    </div>`;
}

const CARD_BG_SRC = 'img/card-bg.jpg?v=30';
const CARD_BLACK_PLATE = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'%3E%3Crect width='100' height='100' fill='%23000000'/%3E%3C/svg%3E";

/** Bangun HTML kartu member profesional (CR80 ukuran KTP/ATM 2-sisi atau Kartu Besar Potret). */
export function buildMemberCardPrintHtml(member, { settings = {}, layout = 'cr80', includeBack = true } = {}) {
  const gymName = settings.gymName || 'Vano Gym';
  const hours = settings.openTime && settings.closeTime ? `${settings.openTime} – ${settings.closeTime} WIB` : 'Sesuai jam operasional';
  const av = member.photo
    ? `<img class="pic-avatar" src="${esc(member.photo)}" alt="Foto ${esc(member.name)}">`
    : `<div class="pic-avatar pic-initials">${esc(initials(member.name))}</div>`;

  if (layout === 'portrait') {
    return `
      <div class="pro-id-portrait">
        <img class="pic-bg-plate" src="${CARD_BLACK_PLATE}" alt="">
        <div class="pic-portrait-hero">
          <span class="pic-portrait-label">KARTU MEMBER RESMI</span>
          <img class="pic-hero-img" src="${CARD_BG_SRC}" alt="${esc(gymName)}" width="1100" height="500">
          <span class="pic-pill">MEMBER</span>
        </div>
        <div class="pic-accent"></div>
        <div class="pic-portrait-body">
          <div class="pic-member-row pic-info-box">
            ${av}
            <div class="pic-member-meta">
              <b>${esc(member.name)}</b>
              <span class="pic-code-chip">${esc(member.code)}</span>
            </div>
          </div>
          <div class="pic-qr-wrap">${qrSvg(qrPayload(member))}<span>SCAN SAAT MASUK &amp; KELUAR</span></div>
        </div>
        <div class="pic-foot"><span>${esc(gymName)}</span><span>Buka: ${esc(hours)}</span></div>
      </div>`;
  }

  const front = `
    <div class="pro-id-card pro-id-front">
      <img class="pic-bg-plate" src="${CARD_BLACK_PLATE}" alt="">
      <div class="pic-cr-grid">
        <div class="pic-cr-left">
          <div class="pic-hero-art">
            <img src="${CARD_BG_SRC}" alt="${esc(gymName)}" width="1100" height="500">
          </div>
          <div class="pic-info-box">
            <div class="pic-member-row">
              ${av}
              <div class="pic-member-meta">
                <b>${esc(member.name)}</b>
                <span class="pic-code-chip">${esc(member.code)}</span>
              </div>
            </div>
          </div>
        </div>
        <div class="pic-cr-right">
          <span class="pic-pass-badge">OFFICIAL MEMBER PASS</span>
          <div class="pic-qr-wrap sm">${qrSvg(qrPayload(member))}<span>SCAN QR</span></div>
          <div class="pic-qr-foot">
            <span class="pic-pill">QR PASS</span>
            <small>${esc(gymName)}</small>
          </div>
        </div>
      </div>
    </div>`;

  if (!includeBack) return `<div class="pro-id-sheet">${front}</div>`;

  const back = `
    <div class="pro-id-cut">✂ Lipat / potong pada garis ini untuk laminating</div>
    <div class="pro-id-card pro-id-back">
      <img class="pic-bg-plate" src="${CARD_BLACK_PLATE}" alt="">
      <img class="pic-back-watermark" src="${CARD_BG_SRC}" alt="">
      <div class="pic-head sm">
        <div class="pic-brand"><strong>TATA TERTIB &amp; INFO MEMBER</strong><span>${esc(gymName)}</span></div>
      </div>
      <div class="pic-accent"></div>
      <div class="pic-back-body">
        <ul>
          <li>Wajib scan kode QR ini di meja depan saat <b>masuk</b> maupun <b>keluar</b> gym.</li>
          <li>Masa aktif paket dihitung presisi <b>24 jam/hari</b> sesuai waktu daftar atau perpanjangan.</li>
          <li>Kartu bersifat pribadi dan tidak dapat dipindahtangankan ke orang lain.</li>
          <li>Jika kartu hilang, segera hubungi kasir untuk menonaktifkan &amp; mengganti kode QR.</li>
        </ul>
        <div class="pic-back-foot">
          <span>Jam buka: <b>${esc(hours)}</b></span>
          <span>ID: <b>${esc(member.code)}</b></span>
        </div>
      </div>
    </div>`;

  return `<div class="pro-id-sheet">${front}${back}</div>`;
}

function drawFittedName(ctx, name, x, y, maxW, maxFont = 22, minFont = 15) {
  const txt = String(name || '—');
  let size = maxFont;
  while (size > minFont) {
    ctx.font = `bold ${size}px sans-serif`;
    if (ctx.measureText(txt).width <= maxW) break;
    size -= 1;
  }
  ctx.font = `bold ${size}px sans-serif`;
  ctx.fillText(txt, x, y, maxW);
}

/** Bangun canvas gambar PNG Kartu Member Resmi sesuai layout Cetak Kartu Member (CR80 KTP 2-sisi/depan atau Potret). */
export async function memberCardPassCanvas(member, { settings = {}, layout = 'cr80', includeBack = true } = {}) {
  if (typeof globalThis.qrcode !== 'function') throw new Error('Pustaka QR belum termuat.');
  const gymName = settings.gymName || 'Vano Gym';
  const hours = settings.openTime && settings.closeTime ? `${settings.openTime} – ${settings.closeTime} WIB` : 'Sesuai jam operasional';
  const payload = qrPayload(member);
  const [photoImg, cardBgImg] = await Promise.all([
    loadOptionalImage(member.photo || ''),
    loadOptionalImage(CARD_BG_SRC),
  ]);

  const drawContainedBg = (ctx, x, y, maxW, maxH) => {
    if (cardBgImg && cardBgImg.width > 0 && cardBgImg.height > 0) {
      const s = Math.min(maxW / cardBgImg.width, maxH / cardBgImg.height);
      const dw = cardBgImg.width * s;
      const dh = cardBgImg.height * s;
      ctx.drawImage(cardBgImg, x + (maxW - dw) / 2, y + (maxH - dh) / 2, dw, dh);
      return;
    }
    // Fallback bersih jika gambar latar gagal termuat
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffcc00';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText(gymName.toUpperCase(), x + maxW / 2, y + maxH * 0.45, maxW - 16);
    ctx.fillStyle = '#d7ccbc';
    ctx.font = '600 13px sans-serif';
    ctx.fillText('OFFICIAL GYM MEMBER', x + maxW / 2, y + maxH * 0.72, maxW - 16);
  };

  const c = document.createElement('canvas');

  if (layout === 'portrait') {
    const W = 560;
    const H = 740;
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    // Kartu hitam bersih tanpa list pinggir kuning sesuai desain customer
    drawRoundRect(ctx, 14, 14, W - 28, H - 28, 16, '#000000', null, 0);

    // Area hero latar belakang tanpa tumpang tindih
    drawContainedBg(ctx, 90, 56, 380, 158);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffcc00';
    ctx.font = 'bold 11.5px sans-serif';
    ctx.fillText('KARTU MEMBER RESMI', 34, 42, 145);

    drawRoundRect(ctx, W - 120, 28, 86, 26, 13, '#241b07', '#ffcc00', 1.5);
    ctx.fillStyle = '#ffcc00';
    ctx.textAlign = 'center';
    ctx.font = 'bold 11.5px sans-serif';
    ctx.fillText('MEMBER', W - 77, 41);

    ctx.strokeStyle = '#9a7718';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(34, 224);
    ctx.lineTo(W - 34, 224);
    ctx.stroke();

    // Identitas member (Nama + ID saja, tanpa paket/tanggal)
    drawRoundRect(ctx, 34, 236, W - 68, 96, 12, '#12100d', '#9a7718', 1.5);
    drawMemberAvatarOnCanvas(ctx, photoImg, member, 48, 247, 74, '#ffcc00');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    drawFittedName(ctx, member.name, 138, 270, W - 190, 24, 16);

    drawRoundRect(ctx, 138, 291, 136, 29, 6, '#241b07', '#ffcc00', 1.2);
    ctx.fillStyle = '#ffcc00';
    ctx.font = 'bold 15.5px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(member.code || '—', 206, 305.5, 126);

    // Barcode QR diperbesar agar sangat jelas dan cepat dipindai
    drawQrModules(ctx, payload, (W - 332) / 2, 346, 332, 'SCAN SAAT MASUK & KELUAR', '#ffcc00', 2.5);

    ctx.fillStyle = '#e5dcc9';
    ctx.font = '600 13.5px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(gymName, 34, 702, 220);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffcc00';
    ctx.font = '600 13.5px sans-serif';
    ctx.fillText(`Buka: ${hours}`, W - 34, 702, 260);
    return c;
  }

  // CR80 Kartu Dompet (KTP 85.6 x 54mm -> 760 x 462 px per sisi)
  const W = 760;
  const pad = 18;
  const cardW = W - pad * 2;
  const frontH = 462;
  const gapH = 46;
  const backH = 390;
  const H = pad * 2 + frontH + (includeBack ? gapH + backH : 0);
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // Sisi Depan CR80: latar hitam bersih tanpa list pinggir kuning, tanpa Paket/Berlaku/Terdaftar, barcode QR diperbesar
  drawRoundRect(ctx, pad, pad, cardW, frontH, 16, '#000000', null, 0);

  const leftX = pad + 18;
  const leftW = 368;
  drawContainedBg(ctx, leftX, pad + 20, leftW, 272);

  // Panel identitas member di kiri bawah (hanya Foto + Nama + Kode)
  const boxY = pad + 312;
  const boxH = frontH - 330; // ~132px
  drawRoundRect(ctx, leftX, boxY, leftW, boxH, 12, '#12100d', '#9a7718', 1.5);

  drawMemberAvatarOnCanvas(ctx, photoImg, member, leftX + 14, boxY + 24, 84, '#ffcc00');
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  drawFittedName(ctx, member.name, leftX + 114, boxY + 48, leftW - 130, 24, 16);

  drawRoundRect(ctx, leftX + 114, boxY + 72, 140, 31, 6, '#241b07', '#ffcc00', 1.2);
  ctx.fillStyle = '#ffcc00';
  ctx.font = 'bold 15.5px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(member.code || '—', leftX + 184, boxY + 87.5, 130);

  // Kolom kanan diperlebar agar barcode QR jauh lebih besar & tajam
  const rightX = leftX + leftW + 18;
  const rightW = pad + cardW - 18 - rightX; // ~302px
  drawRoundRect(ctx, rightX, pad + 18, rightW, 28, 14, '#241b07', '#ffcc00', 1.5);
  ctx.fillStyle = '#ffcc00';
  ctx.textAlign = 'center';
  ctx.font = 'bold 11.5px sans-serif';
  ctx.fillText('OFFICIAL MEMBER PASS', rightX + rightW / 2, pad + 32, rightW - 16);

  drawQrModules(ctx, payload, rightX, pad + 56, rightW, 'SCAN QR', '#ffcc00', 2.5);

  const qrFootY = pad + 56 + rightW + 12;
  const qrFootH = pad + frontH - 18 - qrFootY;
  drawRoundRect(ctx, rightX, qrFootY, rightW, qrFootH, 10, '#12100d', '#9a7718', 1.5);
  drawRoundRect(ctx, rightX + 14, qrFootY + (qrFootH - 24) / 2, 86, 24, 12, '#ffcc00', null);
  ctx.fillStyle = '#141008';
  ctx.textAlign = 'center';
  ctx.font = 'bold 11px sans-serif';
  ctx.fillText('QR PASS', rightX + 57, qrFootY + qrFootH / 2);

  ctx.fillStyle = '#e5dcc9';
  ctx.textAlign = 'right';
  ctx.font = '600 13px sans-serif';
  ctx.fillText(gymName, rightX + rightW - 16, qrFootY + qrFootH / 2, rightW - 120);

  if (!includeBack) return c;

  // Garis Lipat / Potong
  const cutY = pad + frontH + gapH / 2;
  ctx.save();
  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = '#bfb4a4';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pad + 12, cutY);
  ctx.lineTo(pad + cardW - 12, cutY);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(W / 2 - 175, cutY - 11, 350, 22);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#6f665a';
  ctx.font = '600 12px sans-serif';
  ctx.fillText('✂ Lipat / potong pada garis ini untuk laminating', W / 2, cutY);

  // Sisi Belakang CR80 (serasi hitam bersih tanpa list pinggir kuning dengan watermark halus)
  const backY = pad + frontH + gapH;
  drawRoundRect(ctx, pad, backY, cardW, backH, 16, '#000000', null, 0);
  if (cardBgImg && cardBgImg.width > 0 && cardBgImg.height > 0) {
    ctx.save();
    ctx.globalAlpha = 0.1;
    drawContainedBg(ctx, pad + 120, backY + 76, cardW - 240, backH - 126);
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // Header sisi belakang
  ctx.fillStyle = '#141008';
  ctx.fillRect(pad + 6, backY + 6, cardW - 12, 62);
  ctx.fillStyle = '#ffcc00';
  ctx.fillRect(pad + 6, backY + 66, cardW - 12, 2.5);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffcc00';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText('TATA TERTIB & INFO MEMBER', pad + 26, backY + 37, cardW - 220);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#e5dcc9';
  ctx.font = '600 13.5px sans-serif';
  ctx.fillText(gymName, pad + cardW - 26, backY + 37, 180);

  const rules = [
    '• Wajib scan kode QR ini di meja depan saat masuk maupun keluar gym.',
    '• Masa aktif paket dihitung presisi 24 jam/hari sesuai waktu daftar atau perpanjangan.',
    '• Kartu bersifat pribadi dan tidak dapat dipindahtangankan ke orang lain.',
    '• Jika kartu hilang, segera hubungi kasir untuk menonaktifkan & mengganti kode QR.',
  ];
  let ry = backY + 102;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f5efe6';
  ctx.font = '500 15.5px sans-serif';
  for (const rule of rules) {
    ry = drawWrappedLines(ctx, rule, pad + 28, ry, cardW - 56, 23);
    ry += 9;
  }

  ctx.strokeStyle = '#6b5312';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad + 28, backY + backH - 48);
  ctx.lineTo(pad + cardW - 28, backY + backH - 48);
  ctx.stroke();
  ctx.fillStyle = '#d7ccbc';
  ctx.font = '600 14px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`Jam buka: ${hours}`, pad + 28, backY + backH - 24, 420);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffcc00';
  ctx.fillText(`ID: ${member.code || '—'}`, pad + cardW - 28, backY + backH - 24, 200);

  return c;
}

/** Konversi Kartu Member Resmi menjadi Blob PNG. */
export async function memberCardPassBlob(member, opts = {}) {
  const c = await memberCardPassCanvas(member, opts);
  return canvasToPngBlob(c);
}

/** Unduh gambar PNG Kartu Member Resmi siap kirim atau laminating. */
export async function downloadMemberCardPng(member, opts = {}) {
  const c = await memberCardPassCanvas(member, opts);
  triggerCanvasDownload(c, `Kartu-${member.code}.png`);
}
