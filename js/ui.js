// Helper tampilan: toast, dialog, QR SVG, avatar, chip status, bunyi.

import { esc, initials, dayDiff, parseDateKey, fmtDate, fmtDateTimeShort, fmtRemMs } from './util.js';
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

/** Unduh gambar PNG QR siap kirim/simpan di HP member. */
export function downloadQrPng(member, gymName = 'Gym') {
  if (typeof globalThis.qrcode !== 'function') throw new Error('Pustaka QR belum termuat.');
  const qr = globalThis.qrcode(0, 'M');
  qr.addData(qrPayload(member));
  qr.make();
  const n = qr.getModuleCount();
  const m = 4;
  const scale = Math.max(8, Math.floor(380 / (n + m * 2)));
  const qrSize = (n + m * 2) * scale;
  const pad = 28;
  const footer = 74;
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
  const a = document.createElement('a');
  a.href = c.toDataURL('image/png');
  a.download = `QR-${member.code}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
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
