// Aplikasi utama: router dan halaman-halaman.

import {
  getDb, save, saveTheme, load, onChange, newMember, findMemberById, findPlan, findProduct, addAudit,
  replaceAll, resetAll, removeDemo, STORAGE_MODE, restoreCachedOnline, initStorage, setupOwner, login, logout,
  syncNow, scanRemote, manualCheckoutRemote, saveMemberRemote, extendMemberRemote,
  deleteMemberRemote, deleteMemberLocal, rotateMemberQrRemote, rotateMemberQrLocal,
  savePaymentRemote, recordPaymentLocal, deletePaymentRemote, deletePaymentLocal,
  saveProductsRemote, saveProductsLocal, createSaleRemote, createSaleLocal, deleteSaleRemote, deleteSaleLocal,
  saveExpenseRemote, recordExpenseLocal, deleteExpenseRemote, deleteExpenseLocal,
  changePasswordRemote, resetStaffPasswordRemote, verifyPasswordRemote,
  saveSettingsRemote, savePlansRemote, createStaffRemote, toggleStaffRemote,
  seedDemoRemote, clearDemoRemote, importBackupRemote, getLocalLegacySnapshot,
} from './store.js';
import {
  esc, DAYS, MONTHS, fmtDate, fmtDateLong, timeStr, fmtDur, dateKey, parseDateKey, addDays, startOfDay, pad,
  dayDiff, fmtDateTime, fmtDateTimeShort, toLocalIso, parseLocalDateTime, fmtRemMs, rupiah, initials, waPhone,
} from './util.js';
import {
  processScan, autoCloseStale, openSessions, manualCheckout, sessionDuration, OUT_LABEL, extendMembership,
  membershipState, REASONS, openSessionOf,
} from './attendance.js';
import {
  $, $$, toast, openDialog, confirmDialog, qrSvg, qrPayload, qrCardCanvas, qrCardBlob, downloadQrPng, loadQrLib,
  avatar, statusChip, planLabel, expiryText, waCardSubtitle, needsWaReminder, buildMemberWaMessage, buildMemberWaUrl,
  receiptRefCode, saleReceiptRefCode, buildReceiptPrintHtml, buildSaleReceiptPrintHtml, buildMemberCardPrintHtml,
  buildReceiptWaMessage, buildSaleReceiptWaMessage,
  receiptCardCanvas, receiptCardBlob, downloadReceiptPng,
  saleReceiptCardCanvas, saleReceiptCardBlob, downloadSaleReceiptPng,
  memberCardPassCanvas, memberCardPassBlob, downloadMemberCardPng,
  beep, resizePhoto,
} from './ui.js?v=29';

let reportModPromise = null;
const loadReport = () => (reportModPromise ??= import('./report.js'));
let demoModPromise = null;
const loadDemo = () => (demoModPromise ??= import('./demo.js'));
let excelModPromise = null;
const loadExcel = () => (excelModPromise ??= import('./excel.js'));
let scanModPromise = null;
let scanModLoaded = null;
const loadScan = () => (scanModPromise ??= import('./scan.js?v=21').then((m) => (scanModLoaded = m)));

let view = $('#view');
let leave = null; // dibersihkan saat pindah halaman
let onSyncView = null; // diperbarui saat sinkron latar berjalan
let routeSeq = 0;

/* ============================== Router & Auth ============================== */

const NAV = [
  { group: 'Harian', items: [
    { id: 'checkin', label: 'Check-in' },
    { id: 'presence', label: 'Sedang di dalam', count: true },
    { id: 'cashier', label: 'Kasir & Minuman' },
  ] },
  { group: 'Member', items: [{ id: 'members', label: 'Daftar member' }] },
  { group: 'Laporan', items: [
    { id: 'reports', label: 'Laporan dan Excel', ownerOnly: true },
    { id: 'history', label: 'Riwayat keluar-masuk' },
  ] },
  { group: 'Sistem', items: [{ id: 'settings', label: 'Pengaturan' }] },
];

const VIEWS = {
  checkin: viewCheckin,
  presence: viewPresence,
  cashier: viewCashier,
  members: viewMembers,
  member: viewMember,
  history: viewHistory,
  reports: viewReports,
  settings: viewSettings,
};
const TITLES = {
  checkin: 'Check-in', presence: 'Sedang di dalam', cashier: 'Kasir & Minuman',
  members: 'Daftar member', member: 'Profil member',
  history: 'Riwayat keluar-masuk', reports: 'Laporan dan Excel', settings: 'Pengaturan',
};

function parseHash() {
  const [, name = 'checkin', arg] = location.hash.split('/');
  return { name: VIEWS[name] ? name : 'checkin', arg };
}

function syncStatusHtml(compact = false) {
  if (!STORAGE_MODE.online) {
    return compact ? 'Mode lokal (browser ini saja)' : '<b>MODE DEMO.</b> Data tersimpan di browser ini saja, belum online.';
  }
  if (STORAGE_MODE.queueCount > 0) {
    return `<span class="sync-warn">Offline · ${STORAGE_MODE.queueCount} scan menunggu sinkron</span>`;
  }
  if (STORAGE_MODE.syncError) {
    return `<span class="sync-bad">Gagal sinkron · ${esc(STORAGE_MODE.syncError)}</span>`;
  }
  const ts = STORAGE_MODE.lastSyncAt ? timeStr(STORAGE_MODE.lastSyncAt) : '';
  return `<span class="sync-ok">Online · Sinkron ${ts}</span>`;
}

function updateChrome() {
  const d = getDb();
  $('#brand-name').textContent = d.settings.gymName;
  const isAuthUser = STORAGE_MODE.online && STORAGE_MODE.user;
  const roleLabel = isAuthUser ? (STORAGE_MODE.user.role === 'owner' ? 'Owner' : 'Staf') : 'Petugas';
  $('#staff-note').textContent = `${roleLabel}: ${isAuthUser ? STORAGE_MODE.user.name : d.settings.staffName}`;
  const themeText = d.settings.theme === 'dark' ? 'Tema terang' : 'Tema gelap';
  $('#theme-btn').textContent = themeText;
  const authTheme = $('#auth-theme');
  if (authTheme) authTheme.textContent = themeText;
  const logoutBtn = $('#logout-btn');
  if (logoutBtn) logoutBtn.hidden = !isAuthUser;
  const note = $('#storage-note');
  if (note) note.innerHTML = syncStatusHtml(false);
  const foot = $('#sync-foot');
  if (foot) {
    foot.hidden = !STORAGE_MODE.online;
    if (STORAGE_MODE.online) foot.innerHTML = syncStatusHtml(true);
  }
  refreshNavCount();
}

function toggleTheme() {
  const d = getDb();
  const next = d.settings.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  const mc = document.querySelector('meta[name="theme-color"]');
  if (mc) mc.content = next === 'dark' ? '#15120e' : '#f5f2ed';
  saveTheme(next);
  if (!STORAGE_MODE.online) save();
  updateChrome();
}

const PAY_METHODS = ['Tunai', 'QRIS', 'Transfer', 'Kartu', 'Gratis'];
const PAY_KIND_LABEL = { new: 'Daftar baru', extend: 'Perpanjang', manual: 'Manual' };
const KIOSK_KEY = 'gymabsensi.kiosk';

function isKiosk() {
  try { return sessionStorage.getItem(KIOSK_KEY) === '1'; } catch { return false; }
}
function setKiosk(on) {
  try {
    if (on) sessionStorage.setItem(KIOSK_KEY, '1');
    else sessionStorage.removeItem(KIOSK_KEY);
  } catch { /* abaikan */ }
  document.body.classList.remove('nav-open');
  document.body.classList.toggle('kiosk-mode', !!on);
}

async function copyPngBlob(blob) {
  if (!blob || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  return true;
}

async function persistMemberPhone(m, rawPhone) {
  const clean = String(rawPhone || '').trim().slice(0, 40);
  if (!clean || clean === (m.phone || '')) return '';
  if (STORAGE_MODE.online) {
    await saveMemberRemote({
      name: m.name,
      phone: clean,
      gender: m.gender || '',
      planId: m.planId || null,
      start: m.start || null,
      end: m.end || null,
      startAt: m.startAt || null,
      endAt: m.endAt || null,
      status: m.status || 'active',
      note: m.note || '',
    }, m.id);
    m.phone = clean;
  } else {
    m.phone = clean;
    addAudit('Ubah No. HP WA', `${m.code} ${m.name}`);
    save();
  }
  return clean;
}

function openWaShareDialog({
  title,
  previewUrl,
  previewAlt,
  previewErr = '',
  previewCaption,
  shareTitle,
  itemLabel = 'foto',
  member = null,
  onPhoneSaved = null,
  templates = [],
  initialTemplateId = '',
  defaultMessage = '',
  fileName,
  buildBlob,
  downloadPng,
}) {
  const initialPhone = member?.phone || '';
  const hadValidPhone = !!waPhone(initialPhone);
  const canEditMember = !STORAGE_MODE.online || STORAGE_MODE.user?.role === 'owner';
  const tplHtml = templates.length
    ? `<div class="seg" role="group" aria-label="Pilih template pesan">${templates.map((tpl) => `<button type="button" data-tpl="${esc(tpl.id)}" aria-pressed="${tpl.id === initialTemplateId}">${esc(tpl.label)}</button>`).join('')}</div>`
    : '';

  const dlg = openDialog(
    `<h2>${esc(title)}</h2>
     <div class="wa-send-grid">
       <div class="wa-preview-box">
         ${previewUrl ? `<img src="${previewUrl}" alt="${esc(previewAlt)}">` : `<div class="empty">${esc(previewErr || 'Gambar belum siap.')}</div>`}
         <span class="muted">${esc(previewCaption)}</span>
       </div>
       <div style="display:grid;gap:10px;min-width:0">
         <label class="field">Nomor WhatsApp member
           <input name="waPhone" id="wa-phone" type="tel" value="${esc(initialPhone)}" placeholder="Contoh: 081234567890" autocomplete="off">
         </label>
         ${member && canEditMember && !hadValidPhone ? `<label class="check-inline" id="wa-save-wrap" hidden><input type="checkbox" id="wa-save-phone" checked><span>Simpan nomor HP ke profil member</span></label>` : ''}
         ${tplHtml}
         <label class="field">Pesan WhatsApp (bisa diedit)
           <textarea name="waMsg" id="wa-msg" rows="6">${esc(defaultMessage)}</textarea>
         </label>
       </div>
     </div>
     <p class="hint" id="wa-how-hint" style="margin:0">
       <b>Gratis tanpa biaya bot WA:</b><br>
       • <b>Di HP (iPhone/Android):</b> Ketuk <b>Bagikan Foto + Pesan (HP)</b> lalu pilih WhatsApp — file ${esc(itemLabel)} &amp; pesan langsung terlampir.<br>
       • <b>Di Laptop/PC:</b> Klik <b>Salin Foto &amp; Buka Chat WA</b> — chat WhatsApp member terbuka dengan teks siap kirim, lalu tinggal <b>Tempel (Ctrl+V / Paste)</b> gambarnya.
     </p>
     <div class="wa-actions">
       <button class="btn" type="button" id="wa-dl">Unduh PNG</button>
       <button class="btn" type="button" id="wa-copy-img">Salin Foto</button>
       <button class="btn" type="button" id="wa-copy-txt">Salin Teks</button>
       <button class="btn primary" type="button" id="wa-share" hidden>Bagikan Foto + Pesan (HP)</button>
       <button class="btn primary" type="button" id="wa-open">Salin Foto &amp; Buka Chat WA</button>
     </div>
     <div id="wa-fallback-wrap" hidden><a class="btn primary" id="wa-fallback-link" href="#" target="_blank" rel="noopener">Buka Chat WhatsApp Sekarang</a></div>
     <div class="dialog-actions"><button class="btn" type="button" data-close>Tutup</button></div>`,
    (_fd, close) => close()
  );

  const phoneEl = $('#wa-phone', dlg);
  const saveWrap = $('#wa-save-wrap', dlg);
  const saveChk = $('#wa-save-phone', dlg);
  const msgEl = $('#wa-msg', dlg);
  const shareBtn = $('#wa-share', dlg);
  const openBtn = $('#wa-open', dlg);
  const fallbackWrap = $('#wa-fallback-wrap', dlg);
  const fallbackLink = $('#wa-fallback-link', dlg);
  const tplBtns = $$('[data-tpl]', dlg);

  let readyBlob = null;
  let readyFile = null;
  if (previewUrl && typeof buildBlob === 'function') {
    buildBlob().then((blob) => {
      readyBlob = blob;
      if (typeof File === 'function') {
        readyFile = new File([blob], fileName, { type: 'image/png' });
        if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
          try {
            if (navigator.canShare({ files: [readyFile] })) {
              shareBtn.hidden = false;
              const isTouchDevice = !!window.matchMedia?.('(pointer: coarse)')?.matches;
              if (isTouchDevice) {
                shareBtn.classList.add('primary');
                openBtn.classList.remove('primary');
              } else {
                shareBtn.classList.remove('primary');
                openBtn.classList.add('primary');
              }
            }
          } catch { /* perangkat tidak mendukung share file */ }
        }
      }
    }).catch(() => {});
  }

  phoneEl?.addEventListener('input', () => {
    if (saveWrap) saveWrap.hidden = !waPhone(phoneEl.value);
  });

  tplBtns.forEach((b) => {
    b.addEventListener('click', () => {
      const tpl = templates.find((x) => x.id === b.dataset.tpl);
      if (!tpl) return;
      tplBtns.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      msgEl.value = tpl.build();
    });
  });

  const maybeSavePhone = () => {
    if (member && saveChk?.checked && waPhone(phoneEl.value)) {
      persistMemberPhone(member, phoneEl.value).then((saved) => {
        if (saved) onPhoneSaved?.(saved);
      }).catch(() => {});
    }
  };

  $('#wa-dl', dlg)?.addEventListener('click', async () => {
    try { await downloadPng(); toast(`Gambar ${fileName} diunduh.`); }
    catch (err) { toast(err.message); }
  });

  $('#wa-copy-img', dlg)?.addEventListener('click', async () => {
    let ok = false;
    try {
      const blob = readyBlob || await buildBlob();
      ok = await copyPngBlob(blob);
    } catch {
      ok = false;
    }
    if (ok) {
      toast(`Gambar ${itemLabel} disalin. Tempel (Ctrl+V / Paste) di chat WhatsApp.`);
      return;
    }
    try {
      await downloadPng();
      toast(`Salin foto dibatasi browser; gambar ${fileName} langsung diunduh.`);
    } catch (err) {
      toast(err.message || `Gagal menyiapkan gambar ${itemLabel}.`);
    }
  });

  $('#wa-copy-txt', dlg)?.addEventListener('click', async () => {
    try {
      await navigator.clipboard?.writeText(msgEl.value);
      toast('Teks pesan disalin.');
    } catch {
      msgEl?.select();
      toast('Pilih dan salin teks secara manual.');
    }
  });

  shareBtn?.addEventListener('click', async () => {
    if (!readyFile) { toast(`Gambar ${itemLabel} belum siap.`); return; }
    try {
      // Panggil navigator.share() langsung di awal handler agar iPhone Safari tidak kehilangan gesture user.
      await navigator.share({ files: [readyFile], title: shareTitle, text: msgEl.value });
      maybeSavePhone();
      toast('Menu bagikan dibuka.');
    } catch (err) {
      if (err?.name === 'AbortError') return;
      toast('Share gambar langsung tidak didukung browser ini. Gunakan Salin Foto & Buka Chat WA.');
    }
  });

  openBtn?.addEventListener('click', async () => {
    const url = buildMemberWaUrl(phoneEl.value, msgEl.value);
    if (!url) {
      toast('Isi Nomor WhatsApp member terlebih dulu (contoh: 0812...).');
      phoneEl?.focus();
      return;
    }
    let copied = false;
    let downloaded = false;
    try {
      // Salin PNG sebelum berpindah tab agar dokumen tetap memiliki fokus untuk Clipboard API.
      const blob = readyBlob || await buildBlob();
      copied = await copyPngBlob(blob);
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        await downloadPng();
        downloaded = true;
      } catch { /* abaikan */ }
    }
    maybeSavePhone();
    const opened = window.open(url, '_blank', 'noopener');
    if (opened) {
      fallbackWrap.hidden = true;
    } else if (fallbackWrap && fallbackLink) {
      fallbackLink.href = url;
      fallbackWrap.hidden = false;
    }
    if (copied) {
      toast(opened ? `Gambar ${itemLabel} disalin & chat WA dibuka — tinggal Tempel (Ctrl+V / Paste) gambarnya!` : `Gambar ${itemLabel} disalin! Ketuk "Buka Chat WhatsApp Sekarang".`);
    } else if (downloaded) {
      toast(opened ? `${fileName} diunduh & chat WA dibuka — lampirkan gambarnya di chat.` : `${fileName} diunduh! Ketuk "Buka Chat WhatsApp Sekarang".`);
    } else {
      toast(opened ? 'Chat WhatsApp dibuka.' : 'Ketuk "Buka Chat WhatsApp Sekarang".');
    }
  });
}

async function openMemberWaDialog(m, initialMode = 'auto', onPhoneSaved = null) {
  await loadQrLib();
  const d = getDb();
  const gymName = d.settings.gymName || 'Vano Gym';
  const cardOpts = { gymName, subtitle: waCardSubtitle(m) };
  let previewUrl = '';
  let cardErr = '';
  try {
    previewUrl = qrCardCanvas(m, cardOpts).toDataURL('image/png');
  } catch (err) {
    cardErr = err.message || 'QR belum siap.';
  }

  openWaShareDialog({
    title: 'Kirim Foto QR & Pengingat WA',
    previewUrl,
    previewAlt: `Kartu QR ${m.code}`,
    previewErr: cardErr,
    previewCaption: 'Foto kartu QR siap kirim',
    shareTitle: `Kartu QR ${m.name}`,
    itemLabel: 'foto QR',
    member: m,
    onPhoneSaved,
    templates: [
      { id: 'auto', label: 'Kartu & Status', build: () => buildMemberWaMessage(m, gymName, new Date(), 'auto') },
      { id: 'reminder', label: 'Pengingat Perpanjang', build: () => buildMemberWaMessage(m, gymName, new Date(), 'reminder') },
    ],
    initialTemplateId: initialMode,
    defaultMessage: buildMemberWaMessage(m, gymName, new Date(), initialMode),
    fileName: `QR-${m.code}.png`,
    buildBlob: () => qrCardBlob(m, cardOpts),
    downloadPng: () => downloadQrPng(m, cardOpts),
  });
}

async function openCardPassWaDialog(m, { layout = 'cr80', includeBack = true } = {}, onPhoneSaved = null) {
  await loadQrLib();
  const d = getDb();
  const gymName = d.settings.gymName || 'Vano Gym';
  const passOpts = { settings: d.settings, layout, includeBack };
  let previewUrl = '';
  let cardErr = '';
  try {
    const canvas = await memberCardPassCanvas(m, passOpts);
    previewUrl = canvas.toDataURL('image/png');
  } catch (err) {
    cardErr = err.message || 'Kartu member belum siap.';
  }

  const modeTag = layout === 'portrait' ? 'Potret' : includeBack ? 'KTP 2 Sisi' : 'KTP Depan';
  openWaShareDialog({
    title: 'Kirim Kartu Member ke WA',
    previewUrl,
    previewAlt: `Kartu Member ${m.code}`,
    previewErr: cardErr,
    previewCaption: `Kartu Member (${modeTag}) siap kirim`,
    shareTitle: `Kartu Member ${m.name}`,
    itemLabel: 'kartu member',
    member: m,
    onPhoneSaved,
    templates: [
      { id: 'card', label: 'Kartu Member', build: () => buildMemberWaMessage(m, gymName, new Date(), 'card') },
      { id: 'reminder', label: 'Pengingat Perpanjang', build: () => buildMemberWaMessage(m, gymName, new Date(), 'reminder') },
    ],
    initialTemplateId: 'card',
    defaultMessage: buildMemberWaMessage(m, gymName, new Date(), 'card'),
    fileName: `Kartu-${m.code}.png`,
    buildBlob: () => memberCardPassBlob(m, passOpts),
    downloadPng: () => downloadMemberCardPng(m, passOpts),
  });
}

function openReceiptWaDialog(pay, member, onPhoneSaved = null) {
  const d = getDb();
  const kindLabel = PAY_KIND_LABEL[pay.kind] ?? pay.kind ?? 'Pembayaran';
  const recOpts = { settings: d.settings, kindLabel };
  const ref = receiptRefCode(pay);
  let previewUrl = '';
  let recErr = '';
  try {
    previewUrl = receiptCardCanvas(pay, member, recOpts).toDataURL('image/png');
  } catch (err) {
    recErr = err.message || 'Gambar struk belum siap.';
  }

  openWaShareDialog({
    title: 'Kirim Struk Pembayaran ke WA',
    previewUrl,
    previewAlt: `Struk ${ref}`,
    previewErr: recErr,
    previewCaption: `Gambar struk ${ref} siap kirim`,
    shareTitle: `Struk ${d.settings.gymName || 'Gym'} (${ref})`,
    itemLabel: 'struk pembayaran',
    member,
    onPhoneSaved,
    defaultMessage: buildReceiptWaMessage(pay, member, recOpts),
    fileName: `Struk-${ref}.png`,
    buildBlob: () => receiptCardBlob(pay, member, recOpts),
    downloadPng: () => downloadReceiptPng(pay, member, recOpts),
  });
}

async function printStageHtml(html) {
  const stage = $('#print-stage');
  if (!stage) return;
  const cleanup = () => {
    document.body.classList.remove('printing-stage');
    stage.innerHTML = '';
  };
  cleanup();
  stage.innerHTML = html;
  const imgs = $$('img', stage);
  if (imgs.length) {
    await Promise.race([
      Promise.all(imgs.map((img) => (
        img.complete
          ? Promise.resolve()
          : new Promise((res) => { img.onload = res; img.onerror = res; })
      ))),
      new Promise((res) => setTimeout(res, 1200)),
    ]);
  }
  document.body.classList.add('printing-stage');
  window.addEventListener('afterprint', cleanup, { once: true });
  try {
    window.print();
  } finally {
    setTimeout(() => {
      if (document.body.classList.contains('printing-stage') && document.hasFocus()) {
        cleanup();
      }
    }, 600);
  }
}

function openCardPrintDialog(member, onPhoneSaved = null) {
  const d = getDb();
  let layout = 'cr80';
  let includeBack = true;

  const renderCard = () => buildMemberCardPrintHtml(member, { settings: d.settings, layout, includeBack });

  const dlg = openDialog(
    `<h2>Cetak Kartu Member</h2>
     <div class="seg" role="group" aria-label="Ukuran kartu" style="display:grid;grid-template-columns:1fr 1fr;width:100%">
       <button type="button" data-card-layout="cr80" aria-pressed="true">Kartu Dompet (KTP)</button>
       <button type="button" data-card-layout="portrait" aria-pressed="false">Kartu Besar (Potret)</button>
     </div>
     <label class="check-inline" id="card-back-wrap"><input type="checkbox" id="card-back-chk" checked><span>Sertakan sisi belakang (Tata tertib &amp; garis lipat laminating)</span></label>
     <div class="print-preview-wrap" id="card-print-preview">${renderCard()}</div>
     <p class="hint" style="margin:0">Tips: di jendela cetak pilih <b>Save as PDF</b> atau printer, lalu aktifkan <b>Background graphics</b> agar tampilan hitam &amp; emas tercetak maksimal (otomatis 1 halaman rapi).</p>
     <div class="dialog-actions">
       <button class="btn" type="button" data-close>Tutup</button>
       <button class="btn" type="button" id="wa-print-card">Kirim ke WA</button>
       <button class="btn primary" type="button" id="do-print-card">Cetak / Simpan PDF</button>
     </div>`,
    (_fd, close) => close()
  );

  const backWrap = $('#card-back-wrap', dlg);
  const backChk = $('#card-back-chk', dlg);
  const prevEl = $('#card-print-preview', dlg);
  const refresh = () => {
    backWrap.hidden = layout !== 'cr80';
    prevEl.innerHTML = renderCard();
  };
  $$('[data-card-layout]', dlg).forEach((b) => {
    b.addEventListener('click', () => {
      layout = b.dataset.cardLayout;
      $$('[data-card-layout]', dlg).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      refresh();
    });
  });
  backChk?.addEventListener('change', () => {
    includeBack = backChk.checked;
    refresh();
  });
  $('#wa-print-card', dlg)?.addEventListener('click', () => {
    dlg.close();
    openCardPassWaDialog(member, { layout, includeBack }, onPhoneSaved).catch((err) => toast(err?.message || String(err), 5000));
  });
  $('#do-print-card', dlg)?.addEventListener('click', () => {
    printStageHtml(renderCard());
  });
}

function openSaleReceiptWaDialog(sale) {
  const d = getDb();
  const opts = { settings: d.settings };
  const ref = saleReceiptRefCode(sale);
  let previewUrl = '';
  let recErr = '';
  try {
    previewUrl = saleReceiptCardCanvas(sale, opts).toDataURL('image/png');
  } catch (err) {
    recErr = err.message || 'Gambar struk belum siap.';
  }

  openWaShareDialog({
    title: 'Kirim Struk Kasir ke WA',
    previewUrl,
    previewAlt: `Struk ${ref}`,
    previewErr: recErr,
    previewCaption: `Gambar struk ${ref} siap kirim`,
    shareTitle: `Struk ${d.settings.gymName || 'Gym'} (${ref})`,
    itemLabel: 'struk kasir',
    member: null,
    defaultMessage: buildSaleReceiptWaMessage(sale, opts),
    fileName: `Struk-${ref}.png`,
    buildBlob: () => saleReceiptCardBlob(sale, opts),
    downloadPng: () => downloadSaleReceiptPng(sale, opts),
  });
}

function openPrintableReceiptModal({ dialogTitle, summaryText, renderHtml, onOpenWa }) {
  let layout = 'thermal';
  const dlg = openDialog(
    `<h2>${esc(dialogTitle)}</h2>
     <div class="seg" role="group" aria-label="Format struk" style="display:grid;grid-template-columns:1fr 1fr;width:100%">
       <button type="button" data-rec-layout="thermal" aria-pressed="true">Struk Kasir (80mm)</button>
       <button type="button" data-rec-layout="a4" aria-pressed="false">Kuitansi Resmi (A4)</button>
     </div>
     <div class="print-preview-wrap" id="rec-print-preview">${renderHtml(layout)}</div>
     <div class="dialog-actions">
       <button class="btn" type="button" data-close>Tutup</button>
       <button class="btn" type="button" id="copy-receipt">Salin struk</button>
       <button class="btn" type="button" id="wa-receipt">Kirim ke WA</button>
       <button class="btn primary" type="button" id="print-receipt">Cetak / Simpan PDF</button>
     </div>`,
    (_fd, close) => close()
  );

  const prevEl = $('#rec-print-preview', dlg);
  $$('[data-rec-layout]', dlg).forEach((b) => {
    b.addEventListener('click', () => {
      layout = b.dataset.recLayout;
      $$('[data-rec-layout]', dlg).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      prevEl.innerHTML = renderHtml(layout);
    });
  });
  $('#copy-receipt', dlg)?.addEventListener('click', async () => {
    try {
      await navigator.clipboard?.writeText(summaryText);
      toast('Teks struk disalin.');
    } catch {
      toast('Gagal menyalin struk.');
    }
  });
  $('#wa-receipt', dlg)?.addEventListener('click', () => {
    dlg.close();
    onOpenWa?.();
  });
  $('#print-receipt', dlg)?.addEventListener('click', () => {
    printStageHtml(renderHtml(layout));
  });
}

function openReceiptDialog(pay, member, onPhoneSaved = null) {
  const d = getDb();
  const kindLabel = PAY_KIND_LABEL[pay.kind] ?? pay.kind ?? 'Pembayaran';
  openPrintableReceiptModal({
    dialogTitle: 'Bukti Pembayaran',
    summaryText: buildReceiptWaMessage(pay, member, { settings: d.settings, kindLabel }),
    renderHtml: (layout) => buildReceiptPrintHtml(pay, member, { settings: d.settings, kindLabel, layout }),
    onOpenWa: () => openReceiptWaDialog(pay, member, onPhoneSaved),
  });
}

function openSaleReceiptDialog(sale) {
  const d = getDb();
  openPrintableReceiptModal({
    dialogTitle: 'Cetak Struk Kasir',
    summaryText: buildSaleReceiptWaMessage(sale, { settings: d.settings }),
    renderHtml: (layout) => buildSaleReceiptPrintHtml(sale, { settings: d.settings, layout }),
    onOpenWa: () => openSaleReceiptWaDialog(sale),
  });
}

function changePasswordHtml() {
  return `
    <form id="f-chpass" style="display:grid;gap:12px;border-top:1px solid var(--line);padding-top:14px">
      <h3>Ubah password akun saya</h3>
      <div class="grid-3">
        <label class="field">Password saat ini<input name="cur" type="password" required autocomplete="current-password"></label>
        <label class="field">Password baru<input name="next" type="password" required minlength="6" placeholder="Minimal 6 karakter" autocomplete="new-password"></label>
        <label class="field">Ulangi password baru<input name="next2" type="password" required minlength="6" autocomplete="new-password"></label>
      </div>
      <div><button class="btn" type="submit">Simpan password baru</button></div>
    </form>`;
}

function bindPasswordChangeForm(form) {
  if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const cur = String(fd.get('cur') || '');
    const next = String(fd.get('next') || '');
    const next2 = String(fd.get('next2') || '');
    if (next.length < 6) { toast('Password baru minimal 6 karakter.'); return; }
    if (next !== next2) { toast('Konfirmasi password baru tidak cocok.'); return; }
    const btn = $('[type=submit]', form);
    btn.disabled = true; btn.textContent = 'Menyimpan...';
    try {
      await changePasswordRemote(cur, next);
      form.reset();
      toast('Password akun berhasil diubah.');
    } catch (err) {
      toast(`Gagal ubah password: ${err.message}`, 5000);
    } finally {
      btn.disabled = false; btn.textContent = 'Simpan password baru';
    }
  });
}

function renderAuthCard(title, sub, bodyHtml) {
  const d = getDb();
  const gymName = d.settings.gymName || 'Vano Gym';
  view.innerHTML = `
    <div class="auth-card">
      <div class="auth-head">
        <div>
          <img src="img/logo.png?v=13" alt="${esc(gymName)}" class="auth-logo" width="384" height="133" decoding="async">
          <span class="muted">${esc(sub)}</span>
        </div>
        <button class="btn small" id="auth-theme" type="button">${d.settings.theme === 'dark' ? 'Tema terang' : 'Tema gelap'}</button>
      </div>
      <h1>${esc(title)}</h1>
      ${bodyHtml}
    </div>`;
  $('#auth-theme').addEventListener('click', toggleTheme);
}

function viewDbPending() {
  const notCfg = !STORAGE_MODE.dbConfigured;
  renderAuthCard(
    notCfg ? 'Menunggu konfigurasi database' : 'Koneksi database gagal',
    'Absensi QR Online · MySQL',
    `<div class="notice ${notCfg ? 'warn' : 'bad'}">
      ${notCfg
        ? '<b>Server web sudah aktif</b>, tetapi koneksi MySQL (<code>api/config.php</code>) belum terpasang. Masukkan <code>DB_HOST</code> dan <code>DB_NAME</code> dari Control Panel InfinityFree terlebih dahulu.'
        : '<b>Konfigurasi database ditemukan</b>, tetapi koneksi ke MySQL gagal. Periksa nama host, nama database, username, dan password MySQL Anda.'}
    </div>
    <button class="btn primary" id="retry-conn" type="button">Periksa ulang koneksi</button>`
  );
  $('#retry-conn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Memeriksa...';
    await initStorage();
    route();
  });
}

function viewSetupOwner() {
  renderAuthCard(
    'Buat Akun Pemilik',
    'Pendaftaran pertama · Sekali saja',
    `<div class="notice">Setelah akun Owner dibuat, pendaftaran umum otomatis ditutup. Akun kasir atau staf bisa ditambahkan kapan saja di menu <b>Pengaturan</b>.</div>
    <form class="auth-form" id="f-owner">
      <div class="notice bad" id="auth-err" role="alert" hidden></div>
      <label class="field">Nama gym<input name="gymName" type="text" required value="${esc(getDb().settings.gymName || 'Vano Gym')}"></label>
      <label class="field">Nama lengkap pemilik<input name="name" type="text" required placeholder="Contoh: Ruben" autocomplete="name"></label>
      <label class="field">Username atau Email<input name="email" type="text" required minlength="3" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Contoh: ruben atau owner@gym.com" autocomplete="username"></label>
      <label class="field">Password<input name="password" type="password" required minlength="6" placeholder="Minimal 6 karakter" autocomplete="new-password"></label>
      <label class="field">Ulangi password<input name="password2" type="password" required minlength="6" placeholder="Ketik ulang password" autocomplete="new-password"></label>
      <button class="btn primary" type="submit">Buat Akun Owner &amp; Masuk</button>
    </form>`
  );
  $('#f-owner').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const btn = $('[type=submit]', form);
    const errEl = $('#auth-err', form);
    const fd = new FormData(form);
    const password = String(fd.get('password') || '');
    const password2 = String(fd.get('password2') || '');
    errEl.hidden = true;
    if (password !== password2) {
      errEl.textContent = 'Konfirmasi password tidak cocok.';
      errEl.hidden = false;
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Menyiapkan akun...';
    try {
      await setupOwner({
        gymName: String(fd.get('gymName') || '').trim(),
        name: String(fd.get('name') || '').trim(),
        email: String(fd.get('email') || '').trim(),
        password,
      });
      toast('Akun Owner dibuat dan tersambung ke database online.');
      route();
    } catch (err) {
      errEl.textContent = err.message || 'Gagal membuat akun.';
      errEl.hidden = false;
      btn.disabled = false;
      btn.textContent = 'Buat Akun Owner & Masuk';
    }
  });
}

function viewLogin() {
  renderAuthCard(
    'Masuk Sistem Absensi',
    'Data member & laporan tersinkron online',
    `<form class="auth-form" id="f-login">
      <div class="notice bad" id="auth-err" role="alert" hidden></div>
      <label class="field">Username atau Email<input name="email" type="text" required autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Contoh: ruben" autocomplete="username"></label>
      <label class="field">Password<input name="password" type="password" required placeholder="Password akun" autocomplete="current-password"></label>
      <button class="btn primary" type="submit">Masuk</button>
    </form>
    <p class="muted" style="font-size:.88rem">Gunakan akun Owner atau Staf yang terdaftar.</p>`
  );
  $('#f-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const btn = $('[type=submit]', form);
    const errEl = $('#auth-err', form);
    const fd = new FormData(form);
    errEl.hidden = true;
    btn.disabled = true;
    btn.textContent = 'Memeriksa...';
    try {
      await login({ email: String(fd.get('email') || '').trim(), password: String(fd.get('password') || '') });
      route();
    } catch (err) {
      errEl.textContent = err.message || 'Gagal masuk.';
      errEl.hidden = false;
      btn.disabled = false;
      btn.textContent = 'Masuk';
    }
  });
}

async function route() {
  const seq = ++routeSeq;
  if (leave) { try { await leave(); } catch { /* abaikan */ } leave = null; }
  if (seq !== routeSeq) return;
  onSyncView = null;
  document.body.classList.remove('nav-open');
  $('#menu-btn').setAttribute('aria-expanded', 'false');
  // Elemen baru agar semua event listener halaman sebelumnya ikut hilang.
  const fresh = view.cloneNode(false);
  view.replaceWith(fresh);
  view = fresh;
  document.documentElement.classList.remove('boot-auth');

  if (STORAGE_MODE.online && (!STORAGE_MODE.dbConfigured || !STORAGE_MODE.dbReady)) {
    setKiosk(false);
    document.body.classList.add('auth-mode');
    document.title = `Koneksi Database · ${getDb().settings.gymName}`;
    viewDbPending();
    window.scrollTo(0, 0);
    return;
  }
  if (STORAGE_MODE.online && !STORAGE_MODE.hasOwner) {
    setKiosk(false);
    document.body.classList.add('auth-mode');
    document.title = `Buat Akun Pemilik · ${getDb().settings.gymName}`;
    viewSetupOwner();
    window.scrollTo(0, 0);
    return;
  }
  if (STORAGE_MODE.online && !STORAGE_MODE.user) {
    setKiosk(false);
    document.body.classList.add('auth-mode');
    document.title = `Masuk · ${getDb().settings.gymName}`;
    viewLogin();
    window.scrollTo(0, 0);
    return;
  }

  document.body.classList.remove('auth-mode');
  const { name, arg } = parseHash();
  document.body.classList.toggle('kiosk-mode', name === 'checkin' && isKiosk());
  document.title = `${TITLES[name]} · ${getDb().settings.gymName}`;
  renderNav(name === 'member' ? 'members' : name);
  await VIEWS[name](arg, () => seq !== routeSeq);
  if (seq === routeSeq) window.scrollTo(0, 0);
}

function renderNav(active) {
  const isOwner = !STORAGE_MODE.online || STORAGE_MODE.user?.role === 'owner';
  $('#nav').innerHTML = NAV.map((g) => {
    const items = g.items.filter((it) => !it.ownerOnly || isOwner);
    if (!items.length) return '';
    return `<div class="nav-group"><div class="nav-label">${g.group}</div>${items
      .map(
        (it) => `<a href="#/${it.id}" ${it.id === active ? 'aria-current="page"' : ''}>${it.label}${
          it.count ? `<span class="count" data-presence-count>${openSessions().length}</span>` : ''
        }</a>`
      )
      .join('')}</div>`;
  }).join('');
  updateChrome();
}

function refreshNavCount() {
  $$('[data-presence-count]').forEach((el) => (el.textContent = openSessions().length));
}

/* ============================== Shell ============================== */

function tickClock() {
  const n = new Date();
  $('#clock').innerHTML = `${timeStr(n)}<small>${fmtDateLong(n)}</small>`;
}

function setupShell() {
  $('#menu-btn').addEventListener('click', () => {
    const open = document.body.classList.toggle('nav-open');
    $('#menu-btn').setAttribute('aria-expanded', String(open));
    if (open) $('#nav a')?.focus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('nav-open')) {
      document.body.classList.remove('nav-open');
      $('#menu-btn').setAttribute('aria-expanded', 'false');
      $('#menu-btn').focus();
    }
  });
  document.body.addEventListener('click', (e) => {
    if (document.body.classList.contains('nav-open') && !e.target.closest('.sidebar') && !e.target.closest('#menu-btn')) {
      document.body.classList.remove('nav-open');
      $('#menu-btn').setAttribute('aria-expanded', 'false');
    }
  });
  $('#theme-btn').addEventListener('click', toggleTheme);
  $('#logout-btn').addEventListener('click', async () => {
    if (scanModLoaded) await scanModLoaded.stopScan();
    await logout();
    if (location.hash && location.hash !== '#/checkin') {
      history.replaceState(null, '', '#/checkin');
    }
    toast('Anda sudah keluar.');
    route();
  });
  tickClock();
  setInterval(tickClock, 1000);
}

/* ============================== Check-in ============================== */

function recentEvents(limit = 10) {
  const d = getDb();
  const ev = [];
  const since = Date.now() - 36 * 3600 * 1000;
  for (let i = d.sessions.length - 1; i >= 0 && ev.length < limit * 3; i--) {
    const s = d.sessions[i];
    if (new Date(s.in).getTime() < since && ev.length >= limit) break;
    ev.push({ t: new Date(s.in), kind: 'in', memberId: s.memberId, info: s.door });
    if (s.out) ev.push({ t: new Date(s.out), kind: 'out', memberId: s.memberId, info: OUT_LABEL[s.outType], auto: s.outType === 'auto' });
  }
  for (let i = d.denied.length - 1; i >= 0 && i >= d.denied.length - limit; i--) {
    const x = d.denied[i];
    ev.push({ t: new Date(x.at), kind: 'denied', memberId: x.memberId, info: x.reason, raw: x.raw });
  }
  return ev.sort((a, b) => b.t - a.t).slice(0, limit);
}

function viewCheckin() {
  const d = getDb();
  const isOwner = !STORAGE_MODE.online || STORAGE_MODE.user?.role === 'owner';
  view.innerHTML = `
    <div class="kiosk-bar">
      <div class="row" style="gap:10px">
        <img src="img/icon-180.png?v=13" alt="" width="28" height="28" style="border-radius:5px">
        <div><strong>Mode Kiosk · ${esc(d.settings.gymName)}</strong><div class="muted" style="font-size:.82rem">Layar check-in QR terkunci untuk meja depan</div></div>
      </div>
      <button class="btn small" id="kiosk-exit" type="button">Keluar Kiosk</button>
    </div>
    <div class="page-head">
      <div class="grow"><h1>Check-in</h1><p>Scan QR kartu member. Scan pertama dicatat MASUK, scan berikutnya KELUAR.</p></div>
      <div class="row" style="gap:12px">
        <div class="occupancy" id="occ" aria-live="polite"></div>
        <button class="btn" id="kiosk-btn" type="button" title="Kunci tampilan ke layar scan QR">Mode Kiosk</button>
      </div>
    </div>
    <div id="checkin-notices"></div>
    <div class="checkin">
      <section class="panel scanner" aria-label="Pemindai QR">
        <div id="reader"><div class="reader-idle"><span>Kamera mati. Ketuk <b>Nyalakan kamera</b>, lalu arahkan QR kartu member ke kamera.</span></div></div>
        <div class="scan-tools">
          <div class="row">
            <button class="btn primary" id="cam-btn" type="button">Nyalakan kamera</button>
            <button class="btn" id="flip-btn" type="button">Pakai kamera depan</button>
            <button class="btn" id="torch-btn" type="button" hidden>Lampu</button>
            <label class="btn" for="qr-file" style="cursor:pointer">Scan foto QR</label>
            <input id="qr-file" type="file" accept="image/*" class="sr-only">
            <select id="cam-select" aria-label="Pilih lensa kamera" hidden></select>
          </div>
          <p class="muted" id="cam-msg" aria-live="polite"></p>
          <div class="notice warn" id="cam-black-help" hidden>
            <b>Kamera terbuka tetapi gambar hitam.</b> Di iPhone, ini biasa terjadi jika link dibuka langsung dari <b>WhatsApp / Telegram / Instagram</b> (browser dalam aplikasi membatasi video kamera).
            <div class="row" style="margin-top:8px">
              <button class="btn small" id="copy-url-btn" type="button">Salin link untuk buka di Safari</button>
              <label class="btn small primary" for="qr-file" style="cursor:pointer">Potret / pilih foto QR</label>
            </div>
          </div>
          <form class="manual" id="manual" autocomplete="off">
            <label class="sr-only" for="manual-code">Kode member atau nama</label>
            <input id="manual-code" type="text" list="member-list" placeholder="Ketik kode (GYM-0001) atau nama, atau scan dengan scanner USB" autocapitalize="characters" enterkeyhint="done">
            <button class="btn" type="submit">Catat</button>
            <datalist id="member-list">${d.members.map((m) => `<option value="${esc(m.code)}">${esc(m.name)}</option>`).join('')}</datalist>
          </form>
        </div>
      </section>
      <section aria-label="Hasil scan">
        <div id="result" class="result" aria-live="assertive"></div>
      </section>
    </div>
    <section class="panel" style="margin-top:20px">
      <div class="panel-head"><h2>Kejadian terakhir</h2><span class="muted">Masuk, keluar, dan penolakan</span></div>
      <div class="table-wrap" id="recent"></div>
    </section>`;

  const resultEl = $('#result');
  const readerEl = $('#reader');
  const idleHtml = readerEl.innerHTML;

  const renderNotices = () => {
    const cur = getDb();
    const parts = [];
    if (cur.members.length === 0) {
      parts.push(`<div class="notice warn" style="margin-bottom:12px">Belum ada member. <a href="#/members">Tambah member</a>${isOwner ? ' atau <a href="#/settings">isi data demo di Pengaturan</a>' : ''}.</div>`);
    }
    if (STORAGE_MODE.online && STORAGE_MODE.queueCount > 0) {
      parts.push(`<div class="notice warn" style="margin-bottom:12px">Ada <b>${STORAGE_MODE.queueCount} scan tersimpan offline</b> dan akan dikirim otomatis ke server saat koneksi pulih.</div>`);
    }
    $('#checkin-notices').innerHTML = parts.join('');
    $('#member-list').innerHTML = cur.members.map((m) => `<option value="${esc(m.code)}">${esc(m.name)}</option>`).join('');
  };

  const renderOcc = () => {
    const n = openSessions().length;
    const cap = getDb().settings.capacity;
    $('#occ').innerHTML = `<div><div><b>${n}</b> <span class="muted">dari ${cap} orang di dalam</span></div><div class="meter ${n >= cap ? 'full' : ''}"><i style="width:${Math.min(100, (n / cap) * 100)}%"></i></div></div>`;
    refreshNavCount();
  };
  const renderRecent = () => {
    const ev = recentEvents(10);
    if (!ev.length) {
      $('#recent').innerHTML = `<div class="empty"><strong>Belum ada kejadian.</strong><p>Setiap scan MASUK, KELUAR, atau ditolak akan muncul di sini beserta jamnya.</p></div>`;
      return;
    }
    $('#recent').innerHTML = `<table><thead><tr><th>Jam</th><th>Tanggal</th><th>Member</th><th>Kejadian</th><th>Keterangan</th></tr></thead><tbody>${ev
      .map((e) => {
        const m = e.memberId ? findMemberById(e.memberId) : null;
        const chip = e.kind === 'in' ? '<span class="chip ok">MASUK</span>' : e.kind === 'out' ? '<span class="chip inv">KELUAR</span>' : '<span class="chip bad">DITOLAK</span>';
        return `<tr><td>${timeStr(e.t)}</td><td>${fmtDate(e.t)}</td><td>${esc(m?.name ?? (e.raw ? `QR tidak dikenal` : '—'))}</td><td>${chip}</td><td>${esc(e.info ?? '')}</td></tr>`;
      })
      .join('')}</tbody></table>`;
  };
  const renderIdle = () => {
    resultEl.className = 'result';
    resultEl.innerHTML = `<div class="big" style="font-size:1.6rem;color:var(--muted)">Menunggu scan</div><p class="muted">Hasil MASUK atau KELUAR tampil di sini lengkap dengan nama, jam, dan sisa masa aktif paket.</p>`;
  };

  const renderResult = (res) => {
    const m = res.member;
    const now = new Date();
    if (res.type === 'in') {
      const left = res.daysLeft;
      const msLeft = res.msLeft ?? membershipState(m, now).msLeft;
      const warnText = msLeft != null && msLeft < 86400000
        ? `sisa ${fmtRemMs(msLeft)}`
        : left === 0 ? 'hari ini' : `dalam ${left} hari`;
      resultEl.className = 'result in';
      resultEl.innerHTML = `
        <div class="big">MASUK</div>
        <div class="who">${avatar(m)}<div><h2>${esc(m.name)}</h2><span>${esc(m.code)}</span></div></div>
        <dl>
          <dt>Waktu masuk</dt><dd>${timeStr(new Date(res.session.in))} · ${fmtDateLong(new Date(res.session.in))}</dd>
          <dt>Paket</dt><dd>${esc(planLabel(m))}</dd>
          <dt>Berlaku sampai</dt><dd>${esc(expiryText(m, now))}</dd>
          <dt>Kunjungan bulan ini</dt><dd>ke-${res.visitNo}</dd>
        </dl>
        ${res.warn ? `<div class="notice warn">Paket berakhir ${esc(warnText)}. Ingatkan member untuk perpanjang.</div>` : ''}`;
    } else if (res.type === 'out') {
      const inAt = new Date(res.session.in);
      resultEl.className = 'result out';
      resultEl.innerHTML = `
        <div class="big">KELUAR</div>
        <div class="who">${avatar(m)}<div><h2>${esc(m.name)}</h2><span>${esc(m.code)}</span></div></div>
        <dl>
          <dt>Waktu keluar</dt><dd>${timeStr(new Date(res.session.out))} · ${fmtDateLong(new Date(res.session.out))}</dd>
          <dt>Masuk pukul</dt><dd>${timeStr(inAt)}</dd>
          <dt>Durasi latihan</dt><dd>${fmtDur(res.durationMs)}</dd>
          <dt>Paket</dt><dd>${esc(planLabel(m))} · ${esc(expiryText(m, now))}</dd>
        </dl>`;
    } else if (res.type === 'ignored') {
      resultEl.className = 'result ignored';
      resultEl.innerHTML = `
        <div class="big" style="font-size:2rem">SUDAH TERCATAT</div>
        <div class="who">${avatar(m)}<div><h2>${esc(m.name)}</h2><span>${esc(m.code)}</span></div></div>
        <p><b>${res.lastType === 'in' ? 'MASUK' : 'KELUAR'}</b> sudah dicatat pukul ${timeStr(res.lastTime)}. Scan yang sama dalam waktu singkat tidak dicatat ulang. Bisa scan lagi ${res.retrySec} detik lagi.</p>`;
    } else if (res.type === 'ambiguous') {
      resultEl.className = 'result ignored';
      resultEl.innerHTML = `
        <div class="big" style="font-size:1.8rem">PILIH MEMBER</div>
        <p>Ditemukan ${res.matches.length} member dengan nama <b>${esc(res.query)}</b>. Ketuk salah satu:</p>
        <div class="row">${res.matches.slice(0, 8).map((x) => `<button class="btn" type="button" data-pick-code="${esc(x.code)}">${esc(x.name)} (${esc(x.code)})</button>`).join('')}</div>`;
    } else if (res.type === 'queued') {
      resultEl.className = 'result ignored';
      resultEl.innerHTML = `
        <div class="big" style="font-size:1.8rem">TERSIMPAN OFFLINE</div>
        <p>Koneksi internet terputus sementara. Scan (<b>${esc(res.raw ?? '')}</b>) masuk antrean perangkat ini (${res.queueCount} menunggu) dan akan dikirim otomatis ke database online saat tersambung kembali.</p>`;
    } else {
      const curSet = getDb().settings;
      const isClosed = res.code === 'closed' || res.reason === 'Di luar jam operasional';
      resultEl.className = 'result denied';
      resultEl.innerHTML = `
        <div class="big">DITOLAK</div>
        ${m ? `<div class="who">${avatar(m)}<div><h2>${esc(m.name)}</h2><span>${esc(m.code)}</span></div></div>` : ''}
        <p style="font-size:1.25rem;font-weight:600">${esc(res.reason)}</p>
        ${isClosed ? `<p class="muted">Jam buka aktif saat ini: <b>${esc(curSet.openTime)} – ${esc(curSet.closeTime)}</b> WIB (ubah di Pengaturan bila perlu).</p>` : ''}
        ${m ? `<dl><dt>Paket</dt><dd>${esc(planLabel(m))}</dd><dt>Berlaku sampai</dt><dd>${esc(expiryText(m, now))}</dd></dl>` : `<p>Kode terbaca: <b>${esc(res.raw ?? '')}</b>. Pastikan memakai kartu member yang benar.</p>`}
        <p>Penolakan ini tercatat di riwayat. Arahkan member ke resepsionis.</p>`;
    }
  };

  let lastRaw = '', lastRawAt = 0, scanningBusy = false;
  const handle = async (raw, door, allowName = false) => {
    const t = Date.now();
    if (raw === lastRaw && t - lastRawAt < 3000) return; // QR yang sama masih di depan kamera
    if (scanningBusy) return;
    lastRaw = raw; lastRawAt = t;
    scanningBusy = true;
    try {
      const res = STORAGE_MODE.online
        ? await scanRemote(raw, { door, allowName })
        : processScan(raw, { door, allowName });
      renderResult(res);
      beep(res.type === 'queued' ? 'in' : res.type === 'ambiguous' ? 'ignored' : res.type);
      renderOcc();
      renderRecent();
      renderNotices();
    } catch (err) {
      toast(`Gagal mencatat scan: ${err.message}`, 5000);
    } finally {
      scanningBusy = false;
    }
  };

  renderNotices(); renderIdle(); renderOcc(); renderRecent();
  onSyncView = () => { renderNotices(); renderOcc(); renderRecent(); };

  $('#manual').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#manual-code');
    const raw = input.value.trim();
    if (!raw) return;
    lastRaw = '';
    handle(raw, 'Input manual', true);
    input.value = '';
    input.focus();
  });
  resultEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-code]');
    if (!btn) return;
    lastRaw = '';
    handle(btn.dataset.pickCode, 'Input manual', false);
  });

  const camBtn = $('#cam-btn');
  const flipBtn = $('#flip-btn');
  const torchBtn = $('#torch-btn');
  const camMsg = $('#cam-msg');
  const camSel = $('#cam-select');
  const blackHelp = $('#cam-black-help');
  const CAM_MODE_KEY = 'gymabsensi.camMode';
  const loadCamMode = () => { try { return localStorage.getItem(CAM_MODE_KEY) === 'front' ? 'front' : 'back'; } catch { return 'back'; } };
  const saveCamMode = (m) => { try { localStorage.setItem(CAM_MODE_KEY, m); } catch { /* abaikan */ } };
  let camMode = loadCamMode();
  let torchOn = false;

  const syncFlipBtn = () => {
    flipBtn.textContent = camMode === 'back' ? 'Pakai kamera depan' : 'Pakai kamera belakang';
  };
  syncFlipBtn();

  const stopUi = () => {
    camBtn.textContent = 'Nyalakan kamera';
    torchBtn.hidden = true;
    blackHelp.hidden = true;
    torchOn = false;
    torchBtn.textContent = 'Lampu';
    readerEl.innerHTML = idleHtml;
  };

  const applyCameraInfo = async (info, scan) => {
    camBtn.textContent = 'Matikan kamera';
    const camLabel = info.label || (camMode === 'front' ? 'Kamera depan' : 'Kamera belakang');
    camMsg.textContent = info.usedFallback
      ? `Kamera belakang tidak tersedia di perangkat ini; memakai ${camLabel}.`
      : `Kamera aktif (${camLabel}). Arahkan QR ke kamera.`;
    if (info.hasTorch) {
      torchBtn.hidden = false;
      torchBtn.textContent = 'Lampu: Mati';
    } else {
      torchBtn.hidden = true;
    }
    const cams = await scan.listCameras();
    if (cams.length > 1) {
      camSel.hidden = false;
      camSel.innerHTML = cams.map((c, i) => `<option value="${esc(c.id)}">${esc(c.label || `Kamera ${i + 1}`)}</option>`).join('');
      if (info.deviceId && cams.some((c) => c.id === info.deviceId)) camSel.value = info.deviceId;
    }
  };

  const start = async (target = { mode: camMode }) => {
    camMsg.textContent = 'Menyiapkan pemindai kamera...';
    camBtn.disabled = true;
    flipBtn.disabled = true;
    camSel.disabled = true;
    let scan;
    try {
      scan = await loadScan();
    } catch (err) {
      camBtn.disabled = false; flipBtn.disabled = false; camSel.disabled = false;
      camMsg.textContent = err.message || 'Gagal memuat modul kamera.';
      return;
    }
    const sup = scan.cameraSupport();
    if (!sup.ok) {
      camBtn.disabled = false; flipBtn.disabled = false; camSel.disabled = false;
      camMsg.textContent = sup.msg;
      return;
    }
    camMsg.textContent = target.mode === 'front' ? 'Menyalakan kamera depan...' : target.mode === 'back' ? 'Menyalakan kamera belakang...' : 'Menyalakan kamera pilihan...';
    torchBtn.hidden = true;
    blackHelp.hidden = true;
    torchOn = false;
    try {
      readerEl.innerHTML = '';
      const info = await scan.startScan(
        'reader',
        (txt) => {
          blackHelp.hidden = true;
          handle(txt, 'Kamera HP');
        },
        target,
        (msg) => {
          stopUi();
          camMsg.textContent = msg;
        },
        ({ width, height, label }) => {
          blackHelp.hidden = false;
          camMsg.textContent = `Kamera terhubung (${label || 'Kamera'}, ${width}×${height}) tetapi gambar masih hitam. Coba ganti lensa lain, buka di aplikasi Safari, atau pakai Scan foto QR.`;
        },
        (switchedInfo) => {
          blackHelp.hidden = true;
          applyCameraInfo(switchedInfo, scan);
        }
      );
      if (!info) return;
      if (target.mode === 'back' || target.mode === 'front') {
        camMode = target.mode;
        saveCamMode(camMode);
        syncFlipBtn();
      }
      await applyCameraInfo(info, scan);
    } catch (err) {
      stopUi();
      camMsg.textContent = scan.explainCameraError(err);
    } finally {
      camBtn.disabled = false;
      flipBtn.disabled = false;
      camSel.disabled = false;
    }
  };
  camBtn.addEventListener('click', async () => {
    if (scanModLoaded?.isScanning()) {
      await scanModLoaded.stopScan();
      stopUi();
      camMsg.textContent = 'Kamera dimatikan.';
    } else {
      start({ mode: camMode });
    }
  });
  flipBtn.addEventListener('click', () => {
    camMode = camMode === 'back' ? 'front' : 'back';
    saveCamMode(camMode);
    syncFlipBtn();
    start({ mode: camMode });
  });
  torchBtn.addEventListener('click', async () => {
    const scan = await loadScan();
    const next = !torchOn;
    if (await scan.setTorch('reader', next)) {
      torchOn = next;
      torchBtn.textContent = torchOn ? 'Lampu: Nyala' : 'Lampu: Mati';
    } else {
      toast('Lampu kilat tidak didukung oleh lensa ini.');
    }
  });
  camSel.addEventListener('change', () => start({ mode: 'device', deviceId: camSel.value }));
  $('#copy-url-btn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      toast('Link disalin. Tempel di browser Safari.');
    } catch {
      toast('Salin manual dari address bar: ' + location.href, 5000);
    }
  });
  $('#qr-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (scanModLoaded?.isScanning()) stopUi();
    camMsg.textContent = 'Membaca QR dari foto...';
    try {
      const scan = await loadScan();
      const txt = await scan.scanImageFile(file);
      lastRaw = '';
      handle(txt, 'Foto QR', false);
      camMsg.textContent = 'QR berhasil dibaca dari foto.';
    } catch {
      camMsg.textContent = 'QR tidak terbaca pada foto ini. Pastikan kode QR terlihat jelas, tidak terpotong, dan cukup terang.';
    }
  });

  $('#kiosk-btn').addEventListener('click', () => {
    setKiosk(true);
    toast('Mode Kiosk aktif. Menu admin terkunci.');
  });
  $('#kiosk-exit').addEventListener('click', async () => {
    if (!STORAGE_MODE.online) {
      if (await confirmDialog({ title: 'Keluar Mode Kiosk?', body: 'Tampilkan kembali menu admin penuh?', confirmLabel: 'Keluar Kiosk' })) {
        setKiosk(false);
        toast('Mode Kiosk dimatikan.');
      }
      return;
    }
    openDialog(
      `<h2>Keluar Mode Kiosk</h2>
       <p class="muted">Masukkan password akun <b>${esc(STORAGE_MODE.user?.name ?? 'petugas')}</b> untuk membuka kembali menu admin.</p>
       <label class="field">Password akun<input name="password" type="password" required autocomplete="current-password"></label>
       <div class="dialog-actions"><button class="btn" type="button" data-close>Batal</button><button class="btn primary" type="submit">Buka menu</button></div>`,
      async (fd, close) => {
        await verifyPasswordRemote(String(fd.get('password') || ''));
        setKiosk(false);
        close();
        toast('Mode Kiosk dimatikan.');
      }
    );
  });

  const warmScanTimer = setTimeout(() => { loadScan().catch(() => {}); }, 80);
  const timer = setInterval(() => {
    if (!STORAGE_MODE.online && autoCloseStale()) { renderOcc(); renderRecent(); }
  }, 30000);
  leave = async () => { clearTimeout(warmScanTimer); clearInterval(timer); if (scanModLoaded) await scanModLoaded.stopScan(); };
}

/* ============================== Sedang di dalam ============================== */

function viewPresence() {
  view.innerHTML = `
    <div class="page-head">
      <div class="grow"><h1>Sedang di dalam gym</h1><p>Daftar member yang sudah MASUK dan belum KELUAR. Diperbarui otomatis.</p></div>
      <div class="occupancy" id="occ"></div>
    </div>
    <section class="panel"><div class="table-wrap" id="list"></div></section>`;

  let renderedRev = STORAGE_MODE.rev;
  const render = () => {
    renderedRev = STORAGE_MODE.rev;
    if (!STORAGE_MODE.online) autoCloseStale();
    const d = getDb();
    const open = openSessions().sort((a, b) => new Date(a.in) - new Date(b.in));
    const cap = d.settings.capacity;
    $('#occ').innerHTML = `<div><div><b>${open.length}</b> <span class="muted">dari ${cap} orang</span></div><div class="meter ${open.length >= cap ? 'full' : ''}"><i style="width:${Math.min(100, (open.length / cap) * 100)}%"></i></div></div>`;
    refreshNavCount();
    if (!open.length) {
      $('#list').innerHTML = `<div class="empty"><strong>Tidak ada member di dalam gym saat ini.</strong><p>Member muncul di sini setelah scan MASUK dan hilang setelah scan KELUAR atau ditutup otomatis saat gym tutup (${esc(d.settings.closeTime)}).</p><a class="btn primary" href="#/checkin">Ke halaman Check-in</a></div>`;
      return;
    }
    const now = Date.now();
    $('#list').innerHTML = `<table><thead><tr><th>Member</th><th>Masuk</th><th>Sudah di dalam</th><th>Paket</th><th>Masa aktif</th><th>Pintu</th><th></th></tr></thead><tbody>${open
      .map((s) => {
        const m = findMemberById(s.memberId);
        const ms = now - new Date(s.in);
        const long = ms > d.settings.forgetHours * 3600000;
        return `<tr><td><b>${esc(m?.name ?? '?')}</b><br><span class="muted">${esc(m?.code ?? '')}</span></td>
          <td>${timeStr(new Date(s.in))}</td>
          <td>${fmtDur(ms)} ${long ? '<span class="chip warn">Lama, mungkin lupa keluar</span>' : ''}</td>
          <td>${esc(m ? planLabel(m) : '—')}</td><td>${m ? statusChip(m) : ''}</td><td>${esc(s.door ?? '')}</td>
          <td class="r"><button class="btn small" data-out="${s.id}" type="button">Keluarkan</button></td></tr>`;
      })
      .join('')}</tbody></table>`;
  };
  render();
  onSyncView = () => {
    if (!STORAGE_MODE.online || STORAGE_MODE.rev !== renderedRev) render();
  };
  const timer = setInterval(render, 30000);
  leave = () => clearInterval(timer);

  view.addEventListener('click', (e) => {
    const b = e.target.closest('[data-out]');
    if (!b) return;
    const s = getDb().sessions.find((x) => x.id === b.dataset.out);
    const m = s && findMemberById(s.memberId);
    openDialog(
      `<h2>Keluarkan ${esc(m?.name ?? '')} secara manual</h2>
       <p class="muted">Dipakai jika member lupa scan keluar. Jam keluar dicatat sekarang dan alasan masuk ke audit log.</p>
       <label class="field">Alasan (wajib)<input name="reason" type="text" required placeholder="Contoh: lupa scan saat pulang"></label>
       <div class="dialog-actions"><button class="btn" type="button" data-close>Batal</button><button class="btn primary" type="submit">Keluarkan</button></div>`,
      async (fd, close) => {
        const reason = String(fd.get('reason')).trim();
        if (!reason) throw new Error('Alasan wajib diisi.');
        if (STORAGE_MODE.online) await manualCheckoutRemote(s.id, reason);
        else manualCheckout(s.id, reason);
        close();
        toast('Member dikeluarkan dan tercatat.');
        render();
      }
    );
  });
}

/* ============================== Kasir & Minuman ============================== */

function viewCashier() {
  const isOwner = !STORAGE_MODE.online || STORAGE_MODE.user?.role === 'owner';
  const cart = new Map();
  let selMethod = 'Tunai';
  let noteDraft = '';

  const getDailyPlanPrice = () => {
    const d = getDb();
    const p = (d.plans || []).find((x) => (x.id === 'p-harian' || Number(x.days) === 1) && x.price != null);
    return p ? Math.max(0, Number(p.price) || 0) : null;
  };

  const syncCartWithDb = () => {
    const dailyPrice = getDailyPlanPrice();
    for (const [k, item] of cart.entries()) {
      if (item.category === 'drink') {
        const pr = findProduct(item.productId);
        if (pr) {
          item.itemName = pr.name;
          item.unitPrice = Math.max(0, Number(pr.price) || 0);
          item.missing = false;
        } else {
          item.missing = true;
        }
      } else if (item.category === 'visit' && !isOwner && dailyPrice != null) {
        item.unitPrice = dailyPrice;
      }
      cart.set(k, item);
    }
  };

  view.innerHTML = `
    <div class="page-head">
      <div class="grow">
        <h1>Kasir &amp; Minuman</h1>
        <p>${isOwner ? 'Catat pesanan minuman, suplemen, atau fisit harian. Kelola daftar item di Pengaturan.' : 'Layani pesanan minuman, suplemen, atau fisit harian. Stok tidak dibatasi — jumlah terjual otomatis masuk ke laporan.'}</p>
      </div>
      ${isOwner ? '<a class="btn" href="#/settings">Kelola item di Pengaturan</a>' : ''}
    </div>
    <div id="cashier-body"></div>`;

  let renderedRev = STORAGE_MODE.rev;
  let pendingSyncRender = false;
  const render = () => {
    renderedRev = STORAGE_MODE.rev;
    pendingSyncRender = false;
    syncCartWithDb();
    const d = getDb();
    const products = d.products || [];
    const dailyPrice = getDailyPlanPrice();
    const todayKey = dateKey(new Date());
    const todaySales = [...(d.sales || [])]
      .filter((s) => dateKey(new Date(s.soldAt)) === todayKey)
      .sort((a, b) => new Date(b.soldAt) - new Date(a.soldAt));
    const todayQty = todaySales.reduce(
      (sum, sl) => sum + (sl.items || []).reduce((q, it) => q + (Number(it.qty) || 0), 0),
      0
    );
    const todayRevenue = todaySales.reduce((sum, sl) => sum + (Number(sl.totalAmount) || 0), 0);

    const cartEntries = [...cart.values()];
    const totalCart = cartEntries.reduce((sum, it) => sum + (it.missing ? 0 : it.qty * it.unitPrice), 0);
    const totalItems = cartEntries.reduce((sum, it) => sum + (it.missing ? 0 : it.qty), 0);
    const visitInCart = cart.get('visit');

    $('#cashier-body').innerHTML = `
      <div class="cashier-grid">
        <section class="panel">
          <div class="panel-head">
            <h2>Pilih Item Pesanan</h2>
            <span class="muted">Stok bebas / tidak dibatasi</span>
          </div>
          <div class="panel-body" style="display:grid;gap:14px">
            <div class="prod-grid">
              <button type="button" class="prod-btn prod-btn--visit" data-add-visit>
                ${visitInCart ? `<span class="prod-badge">x${visitInCart.qty}</span>` : ''}
                <b>+ Fisit / Visit Harian</b>
                <span>${dailyPrice != null ? rupiah(dailyPrice) : 'Isi nominal di keranjang'}</span>
              </button>
              ${products.map((p) => {
                const inCart = cart.get(`p:${p.id}`);
                return `<button type="button" class="prod-btn" data-add-prod="${esc(p.id)}">
                  ${inCart ? `<span class="prod-badge">x${inCart.qty}</span>` : ''}
                  <b>${esc(p.name)}</b>
                  <span>${rupiah(p.price)}</span>
                </button>`;
              }).join('')}
            </div>
            ${!products.length ? `<div class="notice">${isOwner ? 'Belum ada item minuman/suplemen terdaftar. Tambahkan di <a href="#/settings">Pengaturan &rarr; Paket Minuman &amp; Suplemen</a>.' : 'Daftar minuman &amp; suplemen belum diisi oleh Owner. Hubungi Owner jika ada item yang perlu ditambahkan.'}</div>` : ''}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2>Keranjang Pesanan</h2>
            <span class="muted" id="c-item-count">${totalItems} item</span>
          </div>
          <div class="panel-body" style="display:grid;gap:14px">
            ${cartEntries.length ? `
              <div class="cart-list">
                ${cartEntries.map((it) => `
                  <div class="cart-row" data-cart-row="${esc(it.key)}">
                    <div class="cart-row-info">
                      <b>${esc(it.itemName)}${it.missing ? ' <span class="chip bad">Dihapus Owner</span>' : ''}</b>
                      <small>
                        ${it.category === 'visit' && (isOwner || dailyPrice == null)
                          ? `<label style="display:inline-flex;align-items:center;gap:6px;margin-top:4px">Harga Rp <input type="number" min="0" step="500" data-visit-price value="${it.unitPrice}" style="width:105px;padding:4px 8px"></label>`
                          : `${rupiah(it.unitPrice)} / pcs`}
                      </small>
                    </div>
                    <div class="cart-sub">${rupiah(it.missing ? 0 : it.qty * it.unitPrice)}</div>
                    <div class="cart-qty">
                      <button type="button" class="btn small" data-dec="${esc(it.key)}" aria-label="Kurangi ${esc(it.itemName)}">−</button>
                      <input type="number" min="1" max="999" value="${it.qty}" data-qty="${esc(it.key)}" aria-label="Jumlah ${esc(it.itemName)}">
                      <button type="button" class="btn small" data-inc="${esc(it.key)}" aria-label="Tambah ${esc(it.itemName)}">+</button>
                    </div>
                    <button type="button" class="btn small danger cart-del" data-rem="${esc(it.key)}" aria-label="Hapus ${esc(it.itemName)}">×</button>
                  </div>`).join('')}
              </div>` : `<div class="empty" style="padding:18px 12px"><strong>Keranjang masih kosong.</strong><p>Ketuk minuman, suplemen, atau Fisit di sebelah kiri untuk menambahkan pesanan.</p></div>`}

            <div class="grid-2">
              <label class="field">Metode pembayaran
                <select id="c-method">${PAY_METHODS.map((m) => `<option ${m === selMethod ? 'selected' : ''}>${m}</option>`).join('')}</select>
              </label>
              <label class="field">Catatan (opsional)
                <input id="c-note" type="text" maxlength="120" value="${esc(noteDraft)}" placeholder="Nama tamu / catatan order">
              </label>
            </div>

            <div class="cashier-total">
              <div>
                <div class="muted" style="font-size:12px">Total bayar</div>
                <strong id="c-total-amt">${rupiah(totalCart)}</strong>
              </div>
              <div class="row">
                ${cartEntries.length ? '<button type="button" class="btn" id="c-clear">Kosongkan</button>' : ''}
                <button type="button" class="btn primary" id="c-submit" ${cartEntries.length ? '' : 'disabled'}>Catat Pesanan</button>
              </div>
            </div>
          </div>
        </section>
      </div>

      <section class="panel" style="margin-top:18px">
        <div class="panel-head">
          <h2>Pesanan Kasir Hari Ini</h2>
          <strong>${todaySales.length} transaksi · ${todayQty} item · ${rupiah(todayRevenue)}</strong>
        </div>
        ${todaySales.length ? `
          <div class="table-wrap" style="max-height:380px">
            <table>
              <thead>
                <tr><th>Jam</th><th>Pesanan</th><th class="r">Qty</th><th>Metode</th><th class="r">Total</th><th>Kasir</th><th class="r">Aksi</th></tr>
              </thead>
              <tbody>
                ${todaySales.map((sl) => {
                  const t = new Date(sl.soldAt);
                  const qtySum = (sl.items || []).reduce((q, it) => q + (Number(it.qty) || 0), 0);
                  const desc = (sl.items || []).map((it) => `${esc(it.itemName)} ×${it.qty}`).join(', ');
                  return `<tr>
                    <td>${timeStr(t, false)}</td>
                    <td><b>${desc || '—'}</b>${sl.note ? `<div class="muted" style="font-size:12px">${esc(sl.note)}</div>` : ''}</td>
                    <td class="r">${qtySum}</td>
                    <td>${esc(sl.method)}</td>
                    <td class="r"><b>${rupiah(sl.totalAmount)}</b></td>
                    <td>${esc(sl.staff || '—')}</td>
                    <td class="r" style="white-space:nowrap"><button type="button" class="btn small" data-sale-receipt="${esc(sl.id)}">Cetak Struk</button>${isOwner ? ` <button type="button" class="btn small danger" data-del-sale="${esc(sl.id)}">Hapus</button>` : ''}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>` : `<div class="empty"><strong>Belum ada pesanan kasir hari ini.</strong><p>Pesanan yang dicatat lewat kasir langsung muncul di sini dan masuk ke rekap Excel harian Owner.</p></div>`}
      </section>`;
  };

  render();
  onSyncView = () => {
    if (STORAGE_MODE.online && STORAGE_MODE.rev === renderedRev) return;
    const body = $('#cashier-body');
    if (body && body.contains(document.activeElement) && document.activeElement.matches('input, select, textarea')) {
      pendingSyncRender = true;
      return;
    }
    render();
  };
  view.addEventListener('focusout', () => {
    if (!pendingSyncRender) return;
    setTimeout(() => {
      const body = $('#cashier-body');
      if (pendingSyncRender && (!body || !body.contains(document.activeElement) || !document.activeElement.matches('input, select, textarea'))) {
        pendingSyncRender = false;
        render();
      }
    }, 0);
  });

  view.addEventListener('click', async (e) => {
    const addVisit = e.target.closest('[data-add-visit]');
    if (addVisit) {
      const cur = cart.get('visit');
      const dailyPrice = getDailyPlanPrice() ?? 0;
      if (cur) cur.qty = Math.min(999, cur.qty + 1);
      else cart.set('visit', { key: 'visit', productId: null, category: 'visit', itemName: 'Fisit / Visit Harian', qty: 1, unitPrice: dailyPrice });
      render();
      return;
    }

    const addProd = e.target.closest('[data-add-prod]');
    if (addProd) {
      const pr = findProduct(addProd.dataset.addProd);
      if (!pr) { toast('Item sudah dihapus.'); return; }
      const key = `p:${pr.id}`;
      const cur = cart.get(key);
      if (cur) cur.qty = Math.min(999, cur.qty + 1);
      else cart.set(key, { key, productId: pr.id, category: 'drink', itemName: pr.name, qty: 1, unitPrice: Math.max(0, Number(pr.price) || 0) });
      render();
      return;
    }

    const incBtn = e.target.closest('[data-inc]');
    if (incBtn) {
      const cur = cart.get(incBtn.dataset.inc);
      if (cur) { cur.qty = Math.min(999, cur.qty + 1); render(); }
      return;
    }

    const decBtn = e.target.closest('[data-dec]');
    if (decBtn) {
      const key = decBtn.dataset.dec;
      const cur = cart.get(key);
      if (cur) {
        if (cur.qty <= 1) cart.delete(key);
        else cur.qty -= 1;
        render();
      }
      return;
    }

    const remBtn = e.target.closest('[data-rem]');
    if (remBtn) {
      cart.delete(remBtn.dataset.rem);
      render();
      return;
    }

    if (e.target.closest('#c-clear')) {
      cart.clear();
      noteDraft = '';
      render();
      return;
    }

    const submitBtn = e.target.closest('#c-submit');
    if (submitBtn) {
      syncCartWithDb();
      const validItems = [...cart.values()].filter((x) => !x.missing && x.qty > 0);
      if (!validItems.length) { toast('Keranjang kosong atau item tidak tersedia.'); return; }
      const items = validItems.map((x) => (
        x.category === 'visit'
          ? { category: 'visit', itemName: 'Fisit / Visit Harian', qty: x.qty, unitPrice: Math.max(0, Number(x.unitPrice) || 0) }
          : { category: 'drink', productId: x.productId, qty: x.qty }
      ));
      submitBtn.disabled = true; submitBtn.textContent = 'Menyimpan...';
      try {
        if (STORAGE_MODE.online) await createSaleRemote({ items, method: selMethod, note: noteDraft });
        else createSaleLocal({ items, method: selMethod, note: noteDraft });
        const totalPaid = validItems.reduce((s, x) => s + x.qty * x.unitPrice, 0);
        cart.clear();
        noteDraft = '';
        toast(`Pesanan dicatat: ${rupiah(totalPaid)}.`);
        render();
      } catch (err) {
        toast(err.message || String(err), 5000);
        submitBtn.disabled = false; submitBtn.textContent = 'Catat Pesanan';
      }
      return;
    }

    const recSale = e.target.closest('[data-sale-receipt]');
    if (recSale) {
      const sl = (getDb().sales || []).find((x) => x.id === recSale.dataset.saleReceipt);
      if (sl) openSaleReceiptDialog(sl);
      return;
    }

    const delSale = e.target.closest('[data-del-sale]');
    if (delSale && isOwner) {
      const ok = await confirmDialog({
        title: 'Hapus pesanan kasir?',
        body: 'Data transaksi ini akan dihapus dari laporan dan Excel.',
        confirmLabel: 'Hapus',
        danger: true,
      });
      if (!ok) return;
      try {
        if (STORAGE_MODE.online) await deleteSaleRemote(delSale.dataset.delSale);
        else deleteSaleLocal(delSale.dataset.delSale);
        toast('Pesanan kasir dihapus.');
        render();
      } catch (err) {
        toast(err.message || String(err), 5000);
      }
    }
  });

  view.addEventListener('change', (e) => {
    if (e.target.id === 'c-method') { selMethod = e.target.value; return; }
    if (e.target.matches('[data-qty]')) {
      const cur = cart.get(e.target.dataset.qty);
      if (!cur) return;
      cur.qty = Math.max(1, Math.min(999, Math.round(Number(e.target.value) || 1)));
      render();
      return;
    }
    if (e.target.matches('[data-visit-price]')) {
      const cur = cart.get('visit');
      if (!cur) return;
      cur.unitPrice = Math.max(0, Math.round(Number(e.target.value) || 0));
      render();
    }
  });

  view.addEventListener('input', (e) => {
    if (e.target.id === 'c-note') { noteDraft = e.target.value; return; }
    let changed = false;
    if (e.target.matches('[data-qty]')) {
      const cur = cart.get(e.target.dataset.qty);
      if (cur && e.target.value !== '') {
        cur.qty = Math.max(1, Math.min(999, Math.round(Number(e.target.value) || 1)));
        changed = true;
      }
    } else if (e.target.matches('[data-visit-price]')) {
      const cur = cart.get('visit');
      if (cur && e.target.value !== '') {
        cur.unitPrice = Math.max(0, Math.round(Number(e.target.value) || 0));
        changed = true;
      }
    }
    if (!changed) return;
    let sumAmt = 0;
    let sumQty = 0;
    for (const it of cart.values()) {
      if (it.missing) continue;
      const lineSub = it.qty * it.unitPrice;
      sumAmt += lineSub;
      sumQty += it.qty;
      const rowEl = $(`[data-cart-row="${CSS.escape(it.key)}"] .cart-sub`);
      if (rowEl) rowEl.textContent = rupiah(lineSub);
      const badgeSel = it.key === 'visit'
        ? '[data-add-visit] .prod-badge'
        : `[data-add-prod="${CSS.escape(it.productId || '')}"] .prod-badge`;
      const badgeEl = $(badgeSel);
      if (badgeEl) badgeEl.textContent = `x${it.qty}`;
    }
    const cntEl = $('#c-item-count');
    if (cntEl) cntEl.textContent = `${sumQty} item`;
    const totEl = $('#c-total-amt');
    if (totEl) totEl.textContent = rupiah(sumAmt);
  });
}

/* ============================== Member ============================== */

function normHhmm(raw) {
  let s = String(raw ?? '').trim().replace('.', ':');
  if (/^\d{4}$/.test(s)) s = `${s.slice(0, 2)}:${s.slice(2)}`;
  if (/^\d:\d{2}$/.test(s)) s = `0${s}`;
  return s;
}

function memberFormHtml(m = {}) {
  const d = getDb();
  const nowHm = timeStr(new Date(), false);
  const sDate = m.startAt ? dateKey(new Date(m.startAt)) : (m.start ?? '');
  const sTime = m.startAt ? timeStr(new Date(m.startAt), false) : (m.start ? '00:00' : nowHm);
  const eDate = m.endAt ? dateKey(new Date(m.endAt)) : (m.end ?? '');
  const eTime = m.endAt ? timeStr(new Date(m.endAt), false) : (m.end ? '23:59' : nowHm);
  return `
    <h2>${m.id ? 'Ubah data member' : 'Member baru'}</h2>
    <div class="notice warn" id="dup-warn" hidden></div>
    <div class="grid-2">
      <label class="field">Nama lengkap<input name="name" type="text" required value="${esc(m.name ?? '')}" placeholder="Nama Member" autocomplete="off"></label>
      <label class="field">No. HP<input name="phone" type="tel" value="${esc(m.phone ?? '')}" placeholder="08xxxxxxxxxx"></label>
      <label class="field">Jenis kelamin<select name="gender"><option value="">—</option>${['Laki-laki', 'Perempuan'].map((g) => `<option ${m.gender === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
      <label class="field">Status<select name="status">${[['active', 'Aktif'], ['frozen', 'Cuti'], ['inactive', 'Nonaktif'], ['blacklist', 'Blacklist']].map(([v, l]) => `<option value="${v}" ${(m.status ?? 'active') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field">Paket<select name="planId" id="f-plan"><option value="">Belum ada paket</option>${d.plans.map((p) => `<option value="${p.id}" ${m.planId === p.id ? 'selected' : ''}>${esc(p.name)} (${p.days} hari)${p.price != null ? ' · ' + rupiah(p.price) : ''}</option>`).join('')}</select></label>
      <label class="field">Mulai (tanggal &amp; jam WIB)
        <div class="row" style="gap:6px;flex-wrap:nowrap">
          <input name="start" id="f-start" type="date" value="${esc(sDate)}" style="flex:1;min-width:0">
          <input name="startTime" id="f-start-time" type="text" value="${esc(sTime)}" maxlength="5" inputmode="numeric" placeholder="HH:mm" aria-label="Jam mulai (24 jam)" style="width:88px;flex:none">
        </div>
      </label>
      <label class="field">Berakhir (tanggal &amp; jam WIB)
        <div class="row" style="gap:6px;flex-wrap:nowrap">
          <input name="end" id="f-end" type="date" value="${esc(eDate)}" style="flex:1;min-width:0">
          <input name="endTime" id="f-end-time" type="text" value="${esc(eTime)}" maxlength="5" inputmode="numeric" placeholder="HH:mm" aria-label="Jam berakhir (24 jam)" style="width:88px;flex:none">
        </div>
        <span class="hint">Otomatis 24 jam/hari sesuai jam mulai daftar (bisa diubah).</span>
      </label>
      <label class="field">Foto<input name="photo" type="file" accept="image/*"><span class="hint">Foto tampil besar saat check-in untuk mencegah titip kartu.</span></label>
    </div>
    ${m.photo ? `<div class="photo-cur"><img class="avatar sm" src="${m.photo}" alt=""><label class="check-inline"><input type="checkbox" name="clearPhoto" value="1"><span>Hapus foto saat ini</span></label></div>` : ''}
    ${!m.id ? `
    <div class="pay-box" id="new-pay-box">
      <label class="check-inline"><input type="checkbox" name="recordPayment" id="f-rec-pay" value="1"><span>Catat pembayaran paket sekaligus</span></label>
      <div class="grid-2" id="f-pay-fields" hidden>
        <label class="field">Nominal bayar (Rp)<input name="payAmount" id="f-pay-amt" type="number" min="0" value="0"></label>
        <label class="field">Metode bayar<select name="payMethod">${PAY_METHODS.map((x) => `<option>${x}</option>`).join('')}</select></label>
      </div>
      <label class="field" id="f-pay-note-wrap" hidden>Catatan pembayaran<input name="payNote" type="text" placeholder="Opsional"></label>
    </div>` : ''}
    <label class="field">Catatan<textarea name="note" placeholder="Opsional">${esc(m.note ?? '')}</textarea></label>
    <div class="dialog-actions"><button class="btn" type="button" data-close>Batal</button><button class="btn primary" type="submit">Simpan</button></div>`;
}

function bindMemberForm(form, existingId = null) {
  const plan = $('#f-plan', form), start = $('#f-start', form), startTime = $('#f-start-time', form);
  const end = $('#f-end', form), endTime = $('#f-end-time', form);
  const nameIn = $('[name=name]', form), phoneIn = $('[name=phone]', form), dupWarn = $('#dup-warn', form);
  const recPay = $('#f-rec-pay', form), payAmt = $('#f-pay-amt', form), payFields = $('#f-pay-fields', form), payNoteWrap = $('#f-pay-note-wrap', form);
  let endTouched = !!end.value;
  let payTouched = false;

  const checkDup = () => {
    const nm = nameIn.value.trim().toLowerCase();
    const phRaw = phoneIn.value.replace(/\D+/g, '');
    const phWa = waPhone(phoneIn.value);
    const hits = getDb().members.filter((m) => {
      if (existingId && m.id === existingId) return false;
      const sameName = nm.length >= 2 && m.name.trim().toLowerCase() === nm;
      const mWa = waPhone(m.phone);
      const mRaw = String(m.phone || '').replace(/\D+/g, '');
      const samePhone = (phWa && mWa && phWa === mWa) || (phRaw.length >= 7 && mRaw === phRaw);
      return sameName || samePhone;
    });
    if (hits.length) {
      dupWarn.innerHTML = `<b>Potensi data ganda:</b> Sudah ada member ${hits.slice(0, 3).map((x) => `${esc(x.name)} (${esc(x.code)})`).join(', ')}. Pastikan bukan input ganda.`;
      dupWarn.hidden = false;
    } else {
      dupWarn.hidden = true;
    }
  };
  nameIn.addEventListener('input', checkDup);
  phoneIn.addEventListener('input', checkDup);

  const syncPayVisibility = () => {
    if (!recPay) return;
    const on = recPay.checked;
    payFields.hidden = !on;
    payNoteWrap.hidden = !on;
  };
  if (recPay) {
    recPay.addEventListener('change', () => { payTouched = true; syncPayVisibility(); });
    syncPayVisibility();
  }

  end.addEventListener('input', () => (endTouched = true));
  endTime.addEventListener('input', () => (endTouched = true));
  const recompute = () => {
    const p = findPlan(plan.value);
    const now = new Date();
    if (p && !start.value) {
      start.value = dateKey(now);
      if (!normHhmm(startTime.value)) startTime.value = timeStr(now, false);
    }
    if (p && start.value && !endTouched) {
      const hm = normHhmm(startTime.value);
      const useHm = /^([01]\d|2[0-3]):[0-5]\d$/.test(hm) ? hm : timeStr(now, false);
      const startDt = parseLocalDateTime(start.value, useHm);
      const endDt = new Date(startDt.getTime() + p.days * 86400000);
      end.value = dateKey(endDt);
      endTime.value = timeStr(endDt, false);
    }
    if (recPay && payAmt && p) {
      payAmt.value = p.price ?? 0;
      if (!payTouched) recPay.checked = (p.price ?? 0) > 0;
      syncPayVisibility();
    } else if (recPay && !p && !payTouched) {
      recPay.checked = false;
      syncPayVisibility();
    }
  };
  plan.addEventListener('change', () => { endTouched = false; recompute(); });
  start.addEventListener('change', recompute);
  startTime.addEventListener('input', recompute);
}

async function saveMemberFromForm(fd, existing) {
  const name = String(fd.get('name')).trim();
  if (!name) throw new Error('Nama wajib diisi.');
  const clearPhoto = fd.get('clearPhoto') === '1';
  const startDate = String(fd.get('start') || '').trim() || null;
  const endDate = String(fd.get('end') || '').trim() || null;
  if ((startDate && !endDate) || (!startDate && endDate)) throw new Error('Isi tanggal mulai dan berakhir, atau kosongkan keduanya.');
  let startAt = null, endAt = null;
  if (startDate && endDate) {
    const sHm = normHhmm(fd.get('startTime') || '00:00');
    const eHm = normHhmm(fd.get('endTime') || '23:59');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(sHm) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(eHm)) {
      throw new Error('Format jam mulai/berakhir harus 24 jam (HH:mm), contoh 19:30.');
    }
    const startDt = parseLocalDateTime(startDate, sHm);
    const endDt = parseLocalDateTime(endDate, eHm);
    if (endDt < startDt) throw new Error('Waktu berakhir tidak boleh sebelum waktu mulai.');
    startAt = toLocalIso(startDt);
    endAt = toLocalIso(endDt);
  }
  const fields = {
    name,
    phone: String(fd.get('phone') || '').trim(),
    gender: String(fd.get('gender') || ''),
    status: String(fd.get('status') || 'active'),
    planId: String(fd.get('planId') || '') || null,
    start: startDate,
    end: endDate,
    startAt,
    endAt,
    note: String(fd.get('note') || '').trim(),
  };
  const file = fd.get('photo');
  if (clearPhoto) fields.clearPhoto = true;
  else if (file && file.size) fields.photo = await resizePhoto(file);

  const recordPayment = !existing && fd.get('recordPayment') === '1';
  const payAmount = Math.max(0, Number(fd.get('payAmount') || 0));
  const payMethod = String(fd.get('payMethod') || 'Tunai');
  const payNote = String(fd.get('payNote') || '').trim();

  if (STORAGE_MODE.online) {
    const payload = recordPayment ? { ...fields, recordPayment: true, amount: payAmount, payMethod, payNote } : fields;
    return await saveMemberRemote(payload, existing?.id ?? '');
  }
  let m;
  if (existing) {
    if (clearPhoto) existing.photo = null;
    delete fields.clearPhoto;
    Object.assign(existing, fields);
    m = existing;
    addAudit('Ubah member', `${m.code} ${m.name}`);
  } else {
    delete fields.clearPhoto;
    m = newMember(fields);
    addAudit('Member baru', `${m.code} ${m.name}`);
  }
  save();
  if (recordPayment) {
    recordPaymentLocal({ memberId: m.id, planId: m.planId, amount: payAmount, method: payMethod, kind: 'new', note: payNote });
  }
  return m;
}

async function viewMembers(_arg, isStale = () => false) {
  const { daysSinceLastVisit } = await loadReport();
  if (isStale()) return;
  const initD = getDb();
  const isOwner = !STORAGE_MODE.online || STORAGE_MODE.user?.role === 'owner';
  view.innerHTML = `
    <div class="page-head">
      <div class="grow"><h1>Daftar member</h1><p id="members-sub">${initD.members.length} member terdaftar. Ketuk baris untuk melihat kartu QR dan riwayat.</p></div>
      <button class="btn primary" id="add" type="button">Tambah member</button>
    </div>
    <div class="row" style="margin-bottom:14px">
      <label class="sr-only" for="q">Cari member</label>
      <input id="q" type="search" placeholder="Cari nama, kode, atau no. HP" style="max-width:340px">
      <label class="sr-only" for="flt">Filter status</label>
      <select id="flt" style="max-width:250px">
        <option value="">Semua status</option><option value="remind">Perlu pengingat WA (≤3 hari &amp; lewat)</option><option value="active">Aktif</option><option value="soon">Segera berakhir (7 hari)</option>
        <option value="expired">Paket berakhir</option><option value="inside">Sedang di dalam</option><option value="absent">Tidak hadir 14+ hari</option>
        <option value="frozen">Cuti</option><option value="blacklist">Blacklist</option><option value="inactive">Nonaktif</option>
      </select>
    </div>
    <div id="remind-bar" class="remind-bar" hidden></div>
    <section class="panel"><div class="table-wrap" id="tbl"></div></section>`;

  let renderedRev = STORAGE_MODE.rev;
  const render = () => {
    renderedRev = STORAGE_MODE.rev;
    const d = getDb();
    $('#members-sub').textContent = `${d.members.length} member terdaftar. Ketuk baris untuk melihat kartu QR dan riwayat.`;
    const q = $('#q').value.trim().toLowerCase();
    const f = $('#flt').value;
    const now = new Date();
    const insideIds = new Set(openSessions().map((s) => s.memberId));
    const needRemCount = d.members.filter((m) => needsWaReminder(m, now).need).length;
    const remBar = $('#remind-bar');
    if (remBar) {
      if (needRemCount > 0) {
        remBar.hidden = false;
        remBar.innerHTML = `<span><b>Perlu pengingat:</b> ${needRemCount} member segera berakhir (≤3 hari) atau sudah berakhir. Ketuk tombol <b>WA</b> untuk kirim foto QR &amp; pengingat.</span>${f !== 'remind' ? ' <button class="btn small" type="button" id="flt-remind-btn">Tampilkan</button>' : ' <button class="btn small" type="button" id="flt-all-btn">Semua member</button>'}`;
        $('#flt-remind-btn', remBar)?.addEventListener('click', () => { $('#flt').value = 'remind'; render(); });
        $('#flt-all-btn', remBar)?.addEventListener('click', () => { $('#flt').value = ''; render(); });
      } else {
        remBar.hidden = true;
        remBar.innerHTML = '';
      }
    }
    let list = d.members.filter((m) => !q || `${m.name} ${m.code} ${m.phone}`.toLowerCase().includes(q));
    list = list.filter((m) => {
      const st = membershipState(m, now);
      if (f === 'remind') return needsWaReminder(m, now).need;
      if (f === 'active') return m.status === 'active' && st.ok;
      if (f === 'soon') return m.status === 'active' && st.ok && st.daysLeft <= 7;
      if (f === 'expired') return !st.ok && st.code === 'expired';
      if (f === 'inside') return insideIds.has(m.id);
      if (f === 'absent') { const x = daysSinceLastVisit(m.id, now); return m.status === 'active' && st.ok && (x == null || x >= 14); }
      if (['frozen', 'blacklist', 'inactive'].includes(f)) return m.status === f;
      return true;
    });
    if (!d.members.length) {
      $('#tbl').innerHTML = `<div class="empty"><strong>Belum ada member.</strong><p>Tambahkan member pertama untuk membuat kartu QR.${isOwner ? ' Atau isi data demo untuk mencoba laporan dan Excel lebih dulu.' : ''}</p><div class="row"><button class="btn primary" id="add2" type="button">Tambah member</button>${isOwner ? '<a class="btn" href="#/settings">Isi data demo</a>' : ''}</div></div>`;
      $('#add2').addEventListener('click', () => $('#add').click());
      return;
    }
    if (!list.length) { $('#tbl').innerHTML = `<div class="empty"><strong>Tidak ada member yang cocok.</strong><p>Ubah kata kunci atau filter.</p></div>`; return; }
    $('#tbl').innerHTML = `<table><thead><tr><th>Member</th><th>Kode</th><th>Paket</th><th>Berakhir</th><th>Status</th><th>Terakhir hadir</th><th class="r">Aksi</th></tr></thead><tbody>${list
      .map((m) => {
        const last = daysSinceLastVisit(m.id, now);
        const rem = needsWaReminder(m, now);
        return `<tr class="row-link" tabindex="0" data-id="${m.id}"><td><div class="row" style="flex-wrap:nowrap">${avatar(m, 'sm')}<b>${esc(m.name)}</b></div></td><td>${esc(m.code)}</td><td>${esc(planLabel(m))}</td>
          <td>${m.endAt ? esc(fmtDateTimeShort(new Date(m.endAt))) : (m.end ? fmtDate(parseDateKey(m.end)) : '—')}</td>
          <td>${statusChip(m, now)} ${insideIds.has(m.id) ? '<span class="chip inv">Di dalam</span>' : ''}</td>
          <td>${last == null ? '<span class="muted">Belum pernah</span>' : last === 0 ? 'Hari ini' : `${last} hari lalu`}</td>
          <td class="r"><button class="btn small" type="button" data-wa-id="${m.id}" title="Kirim Foto QR &amp; Pengingat WA">${rem.need ? 'WA Pengingat' : 'WA'}</button></td></tr>`;
      })
      .join('')}</tbody></table>`;
  };
  render();
  onSyncView = () => {
    if (!STORAGE_MODE.online || STORAGE_MODE.rev !== renderedRev) render();
  };
  $('#q').addEventListener('input', render);
  $('#flt').addEventListener('change', render);
  view.addEventListener('click', (e) => {
    const waBtn = e.target.closest('[data-wa-id]');
    if (waBtn) {
      e.stopPropagation();
      const targetMember = findMemberById(waBtn.dataset.waId);
      if (targetMember) openMemberWaDialog(targetMember, needsWaReminder(targetMember).need ? 'reminder' : 'auto', () => render()).catch((err) => toast(err?.message || String(err), 5000));
      return;
    }
    const tr = e.target.closest('tr[data-id]');
    if (tr) location.hash = `#/member/${tr.dataset.id}`;
  });
  view.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.target.closest('button, a, input, select')) { const tr = e.target.closest('tr[data-id]'); if (tr) location.hash = `#/member/${tr.dataset.id}`; } });
  $('#add').addEventListener('click', () => {
    const dlg = openDialog(memberFormHtml(), async (fd, close) => {
      const m = await saveMemberFromForm(fd, null);
      close();
      toast(`Member ${m.name} ditambahkan (${m.code}).`);
      location.hash = `#/member/${m.id}`;
    });
    bindMemberForm($('form', dlg));
  });
}

async function viewMember(id, isStale = () => false) {
  const m = findMemberById(id);
  if (!m) {
    view.innerHTML = `<div class="empty"><strong>Member tidak ditemukan.</strong><a class="btn" href="#/members">Kembali ke daftar</a></div>`;
    return;
  }
  const [{ summarize, daysSinceLastVisit }] = await Promise.all([loadReport(), loadQrLib()]);
  if (isStale()) return;
  const d = getDb();
  const isOwner = !STORAGE_MODE.online || STORAGE_MODE.user?.role === 'owner';
  const now = new Date();
  const sessions = d.sessions.filter((s) => s.memberId === m.id);
  const total = summarize(sessions);
  const last = daysSinceLastVisit(m.id, now);
  const inside = openSessionOf(m.id);
  const hist = [...sessions].reverse().slice(0, 100);
  const den = d.denied.filter((x) => x.memberId === m.id).slice(-20).reverse();
  const pays = (d.payments || []).filter((p) => p.memberId === m.id).slice().reverse();
  const totalPaid = pays.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

  view.innerHTML = `
    <div class="page-head">
      <div class="grow"><p><a href="#/members">← Daftar member</a></p><h1>${esc(m.name)}</h1></div>
      <div class="row">
        ${isOwner ? `<button class="btn" id="edit" type="button">Ubah data</button>` : ''}
        <button class="btn primary" id="extend" type="button">Perpanjang paket</button>
        ${isOwner ? `<button class="btn danger" id="del-member" type="button">Hapus</button>` : ''}
      </div>
    </div>
    <div class="layout-member">
      <div style="display:grid;gap:12px">
        <div class="print-area">
          <div class="card-id">
            <div class="card-id-hero">
              <img class="card-id-bg" src="img/card-bg.jpg?v=30" alt="${esc(d.settings.gymName)}" width="1100" height="500" decoding="async">
              <span class="card-id-pill">OFFICIAL MEMBER</span>
            </div>
            <div class="card-id-accent"></div>
            <div class="body">
              <div class="row" style="flex-wrap:nowrap">${avatar(m, 'lg')}<div><b class="card-id-name">${esc(m.name)}</b></div></div>
              <div class="qr">${qrSvg(qrPayload(m))}</div>
              <div class="code">${esc(m.code)}</div>
            </div>
          </div>
        </div>
        <div class="row">
          <button class="btn" id="print" type="button">Cetak kartu</button>
          <button class="btn" id="dl-qr" type="button">Unduh QR (.png)</button>
          <button class="btn" id="rotate-qr" type="button">Ganti kode QR</button>
          <button class="btn primary" id="wa-member" type="button">Kirim WA + Foto QR</button>
        </div>
        <p class="muted">QR berisi kode acak, bukan nomor urut, sehingga tidak bisa ditebak. Gunakan "Ganti kode QR" jika kartu hilang.</p>
      </div>
      <div style="display:grid;gap:16px">
        <section class="panel"><div class="panel-body">
          <dl class="defs">
            <dt class="muted">Status</dt><dd style="margin:0">${statusChip(m, now)} ${inside ? `<span class="chip inv">Di dalam sejak ${timeStr(new Date(inside.in), false)}</span>` : ''}</dd>
            <dt class="muted">Paket</dt><dd style="margin:0">${esc(planLabel(m))}</dd>
            <dt class="muted">Masa aktif</dt><dd style="margin:0">${m.startAt ? esc(fmtDateTimeShort(new Date(m.startAt))) : (m.start ? fmtDate(parseDateKey(m.start)) : '—')} s.d. ${esc(expiryText(m, now))}</dd>
            <dt class="muted">No. HP</dt><dd id="member-phone-val" style="margin:0">${esc(m.phone || '—')}</dd>
            <dt class="muted">Terdaftar</dt><dd style="margin:0">${fmtDateTimeShort(new Date(m.createdAt))}</dd>
            <dt class="muted">Total bayar</dt><dd style="margin:0">${pays.length ? `${rupiah(totalPaid)} (${pays.length} transaksi)` : '—'}</dd>
            <dt class="muted">Catatan</dt><dd style="margin:0">${esc(m.note || '—')}</dd>
          </dl>
        </div></section>
        <dl class="summary">
          <div><dt>Total kunjungan</dt><dd>${total.total}</dd></div>
          <div><dt>Total jam latihan</dt><dd>${fmtDur(total.totalMs)}</dd></div>
          <div><dt>Rata-rata durasi</dt><dd>${total.avgMs != null ? fmtDur(total.avgMs) : '—'}</dd></div>
          <div><dt>Terakhir hadir</dt><dd>${last == null ? '—' : last === 0 ? 'Hari ini' : `${last} hari lalu`}</dd></div>
        </dl>
        <section class="panel">
          <div class="panel-head"><h2>Riwayat pembayaran</h2><button class="btn small" id="add-pay" type="button">+ Catat bayar</button></div>
          <div class="table-wrap" id="member-pays">${pays.length ? `<table><thead><tr><th>Tanggal</th><th>Paket</th><th>Jenis</th><th>Metode</th><th class="r">Nominal</th><th>Kasir</th><th></th></tr></thead><tbody>${pays
            .map((p) => { const t = new Date(p.paidAt); return `<tr><td>${fmtDate(t)}</td><td>${esc(p.planName || '—')}</td><td>${esc(PAY_KIND_LABEL[p.kind] ?? p.kind)}</td><td>${esc(p.method)}</td><td class="r"><b>${rupiah(p.amount)}</b></td><td>${esc(p.staff || '—')}</td><td class="r" style="white-space:nowrap"><button class="btn small" type="button" data-receipt="${esc(p.id)}">Struk</button> <button class="btn small" type="button" data-wa-pay="${esc(p.id)}" title="Kirim Struk ke WhatsApp">WA</button>${isOwner ? ` <button class="btn small danger" type="button" data-del-pay="${esc(p.id)}">Hapus</button>` : ''}</td></tr>`; })
            .join('')}</tbody></table>` : `<div class="empty"><strong>Belum ada catatan pembayaran.</strong><p>Pembayaran otomatis tercatat saat perpanjang paket atau klik "+ Catat bayar".</p></div>`}</div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Riwayat keluar-masuk</h2><span class="muted">${sessions.length ? `100 sesi terbaru dari ${sessions.length}` : ''}</span></div>
          <div class="table-wrap">${hist.length ? `<table><thead><tr><th>Tanggal</th><th>Hari</th><th>Masuk</th><th>Keluar</th><th>Durasi</th><th>Cara keluar</th></tr></thead><tbody>${hist
            .map((s) => { const t = new Date(s.in); const du = sessionDuration(s); return `<tr><td>${fmtDate(t)}</td><td>${DAYS[t.getDay()]}</td><td>${timeStr(t)}</td><td>${s.out ? timeStr(new Date(s.out)) : '<span class="chip inv">Masih di dalam</span>'}</td><td>${du != null ? fmtDur(du) : '—'}</td><td>${s.out ? esc(OUT_LABEL[s.outType] ?? '') : ''}</td></tr>`; })
            .join('')}</tbody></table>` : `<div class="empty"><strong>Belum ada kunjungan.</strong><p>Riwayat muncul setelah member scan MASUK pertama kali.</p></div>`}</div>
        </section>
        ${den.length ? `<section class="panel"><div class="panel-head"><h2>Percobaan masuk ditolak</h2></div><div class="table-wrap"><table><thead><tr><th>Waktu</th><th>Alasan</th></tr></thead><tbody>${den.map((x) => `<tr><td>${fmtDateTime(new Date(x.at))}</td><td>${esc(x.reason)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
      </div>
    </div>`;

  const syncMemberPhoneUi = (saved) => {
    const dd = $('#member-phone-val');
    if (dd) dd.textContent = saved;
  };
  $('#print').addEventListener('click', () => openCardPrintDialog(m, syncMemberPhoneUi));
  $('#dl-qr').addEventListener('click', () => {
    try { downloadQrPng(m, { gymName: d.settings.gymName, subtitle: waCardSubtitle(m) }); toast(`Gambar QR-${m.code}.png diunduh.`); }
    catch (err) { toast(err.message); }
  });
  $('#wa-member').addEventListener('click', () => {
    openMemberWaDialog(m, needsWaReminder(m).need ? 'reminder' : 'auto', syncMemberPhoneUi).catch((err) => toast(err?.message || String(err), 5000));
  });
  $('#rotate-qr').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: `Ganti kode QR ${m.name}?`,
      body: 'Kode QR pada kartu lama langsung tidak berlaku lagi. Unduh/cetak ulang kartu baru setelah ini.',
      danger: true,
      confirmLabel: 'Buat ulang QR',
    });
    if (!ok) return;
    try {
      if (STORAGE_MODE.online) await rotateMemberQrRemote(m.id);
      else rotateMemberQrLocal(m.id);
      toast('Kode QR diperbarui. Kartu lama kini nonaktif.');
      route();
    } catch (err) {
      toast(`Gagal memperbarui QR: ${err.message || err}`, 5000);
    }
  });
  if (isOwner) {
    $('#del-member')?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: `Hapus member ${m.name} (${m.code})?`,
        body: 'Data member beserta seluruh riwayat kunjungan dan pembayarannya akan dihapus permanen. Gunakan status <b>Nonaktif</b> jika hanya ingin menghentikan akses tanpa menghapus riwayat.',
        danger: true,
        confirmLabel: 'Ya, hapus permanen',
      });
      if (!ok) return;
      try {
        if (STORAGE_MODE.online) await deleteMemberRemote(m.id);
        else deleteMemberLocal(m.id);
        toast(`Member ${m.name} dihapus.`);
        location.hash = '#/members';
      } catch (err) {
        toast(`Gagal menghapus member: ${err.message || err}`, 5000);
      }
    });
    $('#edit')?.addEventListener('click', () => {
      const dlg = openDialog(memberFormHtml(m), async (fd, close) => {
        await saveMemberFromForm(fd, m);
        close();
        toast('Data member disimpan.');
        route();
      });
      bindMemberForm($('form', dlg), m.id);
    });
  }
  $('#add-pay').addEventListener('click', () => {
    const curPlan = findPlan(m.planId) || d.plans[0];
    const dlg = openDialog(
      `<h2>Catat Pembayaran · ${esc(m.name)}</h2>
       <div class="grid-2">
         <label class="field">Untuk paket<select name="planId" id="pay-plan">${d.plans.map((p) => `<option value="${p.id}" ${p.id === (m.planId || curPlan?.id) ? 'selected' : ''}>${esc(p.name)}${p.price != null ? ' · ' + rupiah(p.price) : ''}</option>`).join('')}<option value="">Lainnya / Administrasi</option></select></label>
         <label class="field">Nominal (Rp)<input name="amount" id="pay-amt" type="number" min="0" required value="${curPlan?.price ?? 0}"></label>
         <label class="field">Metode bayar<select name="method">${PAY_METHODS.map((x) => `<option>${x}</option>`).join('')}</select></label>
         <label class="field">Catatan<input name="note" type="text" placeholder="Opsional"></label>
       </div>
       <div class="dialog-actions"><button class="btn" type="button" data-close>Batal</button><button class="btn primary" type="submit">Simpan pembayaran</button></div>`,
      async (fd, close) => {
        const pid = String(fd.get('planId') || '') || null;
        const pl = pid ? findPlan(pid) : null;
        const amt = Math.max(0, Number(fd.get('amount') || 0));
        const method = String(fd.get('method') || 'Tunai');
        const note = String(fd.get('note') || '').trim();
        if (STORAGE_MODE.online) {
          await savePaymentRemote({ memberId: m.id, planId: pid, planName: pl?.name || 'Lainnya', amount: amt, method, note });
        } else {
          recordPaymentLocal({ memberId: m.id, planId: pid, planName: pl?.name || 'Lainnya', amount: amt, method, kind: 'manual', note });
        }
        close();
        toast('Pembayaran dicatat.');
        route();
      }
    );
    $('#pay-plan', dlg)?.addEventListener('change', (e) => {
      const pl = findPlan(e.target.value);
      if (pl && pl.price != null) $('#pay-amt', dlg).value = pl.price;
    });
  });
  $('#member-pays').addEventListener('click', async (e) => {
    const recBtn = e.target.closest('[data-receipt]');
    if (recBtn) {
      const pay = pays.find((p) => p.id === recBtn.dataset.receipt);
      if (pay) openReceiptDialog(pay, m, syncMemberPhoneUi);
      return;
    }
    const waPayBtn = e.target.closest('[data-wa-pay]');
    if (waPayBtn) {
      const pay = pays.find((p) => p.id === waPayBtn.dataset.waPay);
      if (pay) openReceiptWaDialog(pay, m, syncMemberPhoneUi);
      return;
    }
    const delBtn = e.target.closest('[data-del-pay]');
    if (delBtn && isOwner) {
      const pay = pays.find((p) => p.id === delBtn.dataset.delPay);
      if (!pay) return;
      if (await confirmDialog({ title: 'Hapus catatan pembayaran?', body: `${rupiah(pay.amount)} (${pay.method}) akan dihapus dari riwayat.`, danger: true, confirmLabel: 'Hapus' })) {
        if (STORAGE_MODE.online) await deletePaymentRemote(pay.id);
        else deletePaymentLocal(pay.id);
        toast('Pembayaran dihapus.');
        route();
      }
    }
  });
  $('#extend').addEventListener('click', () => {
    const selPlan = findPlan(m.planId) || d.plans[0];
    const initPrice = selPlan?.price ?? 0;
    const dlg = openDialog(
      `<h2>Perpanjang paket ${esc(m.name)}</h2>
       <p class="muted">Jika paket masih aktif, masa baru dilanjutkan tepat dari jam berakhir sebelumnya. Jika sudah berakhir, dihitung 24 jam/hari mulai detik ini.</p>
       <label class="field">Pilih paket<select name="planId" id="ext-plan" required>${d.plans.map((p) => `<option value="${p.id}" ${p.id === m.planId ? 'selected' : ''}>${esc(p.name)} (${p.days} hari)${p.price != null ? ' · ' + rupiah(p.price) : ''}</option>`).join('')}</select></label>
       <div class="pay-box">
         <label class="check-inline"><input type="checkbox" name="recordPayment" id="ext-rec" value="1" ${initPrice > 0 ? 'checked' : ''}><span>Catat pembayaran perpanjangan</span></label>
         <div class="grid-2" id="ext-pay-fields" ${initPrice > 0 ? '' : 'hidden'}>
           <label class="field">Nominal (Rp)<input name="amount" id="ext-amt" type="number" min="0" value="${initPrice}"></label>
           <label class="field">Metode<select name="method">${PAY_METHODS.map((x) => `<option>${x}</option>`).join('')}</select></label>
         </div>
         <label class="field" id="ext-note-wrap" ${initPrice > 0 ? '' : 'hidden'}>Catatan bayar<input name="payNote" type="text" placeholder="Opsional"></label>
       </div>
       <div class="dialog-actions"><button class="btn" type="button" data-close>Batal</button><button class="btn primary" type="submit">Perpanjang</button></div>`,
      async (fd, close) => {
        const p = findPlan(String(fd.get('planId')));
        if (!p) throw new Error('Pilih paket.');
        const recordPayment = fd.get('recordPayment') === '1';
        const amount = Math.max(0, Number(fd.get('amount') || 0));
        const method = String(fd.get('method') || 'Tunai');
        const payNote = String(fd.get('payNote') || '').trim();
        let endVal;
        if (STORAGE_MODE.online) {
          endVal = await extendMemberRemote(m.id, p.id, recordPayment ? { recordPayment: true, amount, method, payNote } : null);
        } else {
          extendMembership(m, p);
          if (recordPayment) recordPaymentLocal({ memberId: m.id, planId: p.id, planName: p.name, amount, method, kind: 'extend', note: payNote });
          endVal = m.endAt || m.end;
        }
        close();
        const endStr = String(endVal || '').includes('T') ? fmtDateTimeShort(new Date(endVal)) : fmtDate(parseDateKey(endVal));
        toast(`Paket diperpanjang sampai ${endStr}.`);
        route();
      }
    );
    const extRec = $('#ext-rec', dlg), extAmt = $('#ext-amt', dlg), extFields = $('#ext-pay-fields', dlg), extNote = $('#ext-note-wrap', dlg);
    let recTouched = false;
    const syncExtPay = () => { extFields.hidden = !extRec.checked; extNote.hidden = !extRec.checked; };
    extRec.addEventListener('change', () => { recTouched = true; syncExtPay(); });
    $('#ext-plan', dlg).addEventListener('change', (e) => {
      const p = findPlan(e.target.value);
      extAmt.value = p?.price ?? 0;
      if (!recTouched) { extRec.checked = (p?.price ?? 0) > 0; syncExtPay(); }
    });
  });
  let renderedRev = STORAGE_MODE.rev;
  onSyncView = () => {
    if (STORAGE_MODE.rev !== renderedRev) {
      renderedRev = STORAGE_MODE.rev;
      route();
    }
  };
}

/* ============================== Riwayat ============================== */

const histState = { from: null, to: null, q: '', tab: 'visits' };

async function viewHistory(_arg, isStale = () => false) {
  const { sessionsIn, deniedIn } = await loadReport();
  if (isStale()) return;
  const today = startOfDay(new Date());
  histState.from ??= dateKey(addDays(today, -6));
  histState.to ??= dateKey(today);
  view.innerHTML = `
    <div class="page-head"><div class="grow"><h1>Riwayat keluar-masuk</h1><p>Setiap sesi: siapa, tanggal, kapan masuk, kapan keluar.</p></div></div>
    <div class="row" style="margin-bottom:14px;align-items:flex-end">
      <label class="field">Dari<input id="from" type="date" value="${histState.from}"></label>
      <label class="field">Sampai<input id="to" type="date" value="${histState.to}"></label>
      <label class="field" style="flex:1;min-width:200px">Cari member<input id="q" type="search" value="${esc(histState.q)}" placeholder="Nama atau kode"></label>
      <div class="seg" role="group" aria-label="Jenis data">
        <button type="button" data-tab="visits" aria-pressed="${histState.tab === 'visits'}">Keluar-masuk</button>
        <button type="button" data-tab="denied" aria-pressed="${histState.tab === 'denied'}">Ditolak</button>
      </div>
    </div>
    <section class="panel"><div class="panel-head"><h2 id="h-title"></h2><span class="muted" id="h-count"></span></div><div class="table-wrap" id="tbl"></div></section>`;

  const LIMIT = 300;
  let renderedRev = STORAGE_MODE.rev;
  const render = () => {
    renderedRev = STORAGE_MODE.rev;
    const from = parseDateKey(histState.from), to = addDays(parseDateKey(histState.to), 1);
    const q = histState.q.toLowerCase();
    const matchM = (id, raw) => {
      if (!q) return true;
      const m = id ? findMemberById(id) : null;
      return `${m?.name ?? ''} ${m?.code ?? ''} ${raw ?? ''}`.toLowerCase().includes(q);
    };
    $$('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === histState.tab)));
    if (histState.tab === 'visits') {
      const list = sessionsIn(from, to).filter((s) => matchM(s.memberId)).reverse();
      $('#h-title').textContent = 'Sesi keluar-masuk';
      $('#h-count').textContent = `${list.length} sesi${list.length > LIMIT ? `, ${LIMIT} terbaru ditampilkan (unduh Excel untuk semuanya)` : ''}`;
      $('#tbl').innerHTML = list.length
        ? `<table><thead><tr><th>Tanggal</th><th>Hari</th><th>Member</th><th>Kode</th><th>Masuk</th><th>Keluar</th><th>Durasi</th><th>Cara keluar</th><th>Pintu</th></tr></thead><tbody>${list.slice(0, LIMIT).map((s) => {
            const t = new Date(s.in); const m = findMemberById(s.memberId); const du = sessionDuration(s);
            return `<tr><td>${fmtDate(t)}</td><td>${DAYS[t.getDay()]}</td><td><b>${esc(m?.name ?? '?')}</b></td><td>${esc(m?.code ?? '')}</td><td>${timeStr(t)}</td><td>${s.out ? timeStr(new Date(s.out)) : '<span class="chip inv">Masih di dalam</span>'}</td><td>${du != null ? fmtDur(du) : '—'}</td><td>${s.out ? esc(OUT_LABEL[s.outType] ?? '') : ''}</td><td>${esc(s.door ?? '')}</td></tr>`;
          }).join('')}</tbody></table>`
        : `<div class="empty"><strong>Tidak ada sesi pada rentang ini.</strong><p>Ubah tanggal, atau scan member di halaman Check-in.</p></div>`;
    } else {
      const list = deniedIn(from, to).filter((x) => matchM(x.memberId, x.raw)).reverse();
      $('#h-title').textContent = 'Percobaan masuk yang ditolak';
      $('#h-count').textContent = `${list.length} kejadian`;
      $('#tbl').innerHTML = list.length
        ? `<table><thead><tr><th>Tanggal</th><th>Jam</th><th>Member</th><th>Alasan</th><th>Pintu</th></tr></thead><tbody>${list.slice(0, LIMIT).map((x) => {
            const t = new Date(x.at); const m = x.memberId ? findMemberById(x.memberId) : null;
            return `<tr><td>${fmtDate(t)}</td><td>${timeStr(t)}</td><td>${m ? `<b>${esc(m.name)}</b> ${esc(m.code)}` : `<span class="muted">QR tidak dikenal</span>`}</td><td>${esc(x.reason)}</td><td>${esc(x.door ?? '')}</td></tr>`;
          }).join('')}</tbody></table>`
        : `<div class="empty"><strong>Tidak ada penolakan pada rentang ini.</strong></div>`;
    }
  };
  render();
  onSyncView = () => {
    if (!STORAGE_MODE.online || STORAGE_MODE.rev !== renderedRev) render();
  };
  $('#from').addEventListener('change', (e) => {
    if (e.target.value) { histState.from = e.target.value; render(); }
    else e.target.value = histState.from;
  });
  $('#to').addEventListener('change', (e) => {
    if (e.target.value) { histState.to = e.target.value; render(); }
    else e.target.value = histState.to;
  });
  $('#q').addEventListener('input', (e) => { histState.q = e.target.value; render(); });
  view.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) { histState.tab = b.dataset.tab; render(); } });
}

/* ============================== Laporan ============================== */

const repState = { kind: 'day', anchor: null };
const KIND_LABEL = { day: 'Hari', week: 'Minggu', month: 'Bulan', year: 'Tahun' };

async function viewReports(_arg, isStale = () => false) {
  const isOwner = !STORAGE_MODE.online || STORAGE_MODE.user?.role === 'owner';
  if (!isOwner) {
    view.innerHTML = `
      <div class="page-head"><div class="grow"><h1>Laporan dan Excel</h1><p>Rekap keuangan, catatan modal, dan unduhan Excel khusus akun Owner.</p></div></div>
      <div class="panel"><div class="empty">
        <strong>Halaman ini khusus Owner.</strong>
        <p>Akun Staf / Kasir hanya melayani check-in dan pesanan kasir. Hubungi Owner untuk melihat laporan pendapatan atau mengunduh Excel.</p>
        <div class="row"><a class="btn primary" href="#/checkin">Ke Check-in</a><a class="btn" href="#/cashier">Buka Kasir &amp; Minuman</a></div>
      </div></div>`;
    return;
  }

  const {
    periodRange, sessionsIn, deniedIn, paymentsIn, salesIn, expensesIn,
    summarize, summarizePeriodFinance,
    distribution, distributionQuestion, memberRecap, countableDuration,
  } = await loadReport();
  if (isStale()) return;

  repState.anchor ??= startOfDay(new Date());
  const now = new Date();
  const collectYears = () => {
    const db = getDb();
    const ys = new Set([new Date().getFullYear()]);
    const addYear = (iso) => {
      if (!iso) return;
      const dt = new Date(iso);
      if (!isNaN(dt.getTime())) ys.add(dt.getFullYear());
    };
    (db.sessions || []).forEach((s) => addYear(s.in));
    (db.payments || []).forEach((p) => addYear(p.paidAt));
    (db.sales || []).forEach((s) => addYear(s.soldAt));
    (db.expenses || []).forEach((e) => addYear(e.spentAt));
    return [...ys].sort((a, b) => b - a);
  };
  const yearOpts = collectYears();

  view.innerHTML = `
    <div class="page-head"><div class="grow"><h1>Laporan dan Excel</h1><p>Rekap absensi, kasir, fisit, minuman, modal, laba bersih, serta ekspor Excel tahunan dan kas harian bulanan.</p></div></div>
    <div class="row" style="margin-bottom:16px">
      <div class="seg" role="group" aria-label="Periode">${Object.entries(KIND_LABEL).map(([k, l]) => `<button type="button" data-kind="${k}" aria-pressed="${repState.kind === k}">${l}</button>`).join('')}</div>
      <button class="btn" id="prev" type="button" aria-label="Periode sebelumnya">‹ Sebelumnya</button>
      <button class="btn" id="next" type="button" aria-label="Periode berikutnya">Berikutnya ›</button>
      <button class="btn" id="today" type="button">Hari ini</button>
      <label class="sr-only" for="anchor">Pilih tanggal</label>
      <input id="anchor" type="date" style="max-width:190px">
    </div>
    <div id="rep"></div>

    <form class="panel" id="f-expense" style="margin-top:20px">
      <div class="panel-head"><h2>Catat Modal &amp; Pengeluaran (Khusus Owner)</h2><span class="muted">Mengurangi hasil bersih harian &amp; Excel bulanan</span></div>
      <div class="panel-body" style="display:grid;gap:12px">
        <div class="grid-2">
          <label class="field">Keterangan belanja / modal<input name="title" type="text" required placeholder="Contoh: Kulak air mineral 2 dus / Galon / Listrik"></label>
          <label class="field">Nominal modal (Rp)<input name="amount" type="number" min="0" required placeholder="Contoh: 50000"></label>
        </div>
        <div class="grid-2">
          <label class="field">Tanggal pengeluaran<input name="spentDate" type="date" required value="${dateKey(now)}"></label>
          <label class="field">Catatan tambahan (opsional)<input name="note" type="text" placeholder="Nomor nota / supplier"></label>
        </div>
        <div><button class="btn primary" type="submit">+ Catat Modal</button></div>
      </div>
    </form>

    <section class="panel" style="margin-top:20px">
      <div class="panel-head"><h2>Unduh Excel (.xlsx)</h2><span class="muted">Terbuka rapi di Microsoft Excel &amp; Google Sheets</span></div>
      <div class="panel-body" style="display:grid;gap:18px">
        <div style="display:grid;gap:10px;padding:14px;border:1px solid var(--line);border-radius:var(--r-sm);background:var(--surface-2)">
          <div>
            <strong>1. Laporan Kas Harian Bulanan (Senin–Minggu)</strong>
            <p class="muted" style="margin-top:4px">File terpisah berisi tanggal 1 s.d. akhir bulan pilihan Anda lengkap dengan subtotal mingguan (Senin–Minggu): Fisit, Daftar/Perpanjang Member, Jumlah (Qty) &amp; Omzet Minuman per item, Modal/Pengeluaran, dan Hasil Bersih memakai rumus otomatis.</p>
          </div>
          <div class="row">
            <label class="field" style="width:165px">Bulan<select id="xl-month">${MONTHS.map((m, i) => `<option value="${i}" ${i === now.getMonth() ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
            <label class="field" style="width:130px">Tahun<select id="xl-monthly-year">${yearOpts.map((y) => `<option ${y === now.getFullYear() ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
            <button class="btn primary" id="xl-monthly" type="button" style="align-self:flex-end">Unduh Kas Harian Bulanan (.xlsx)</button>
          </div>
        </div>

        <div style="display:grid;gap:10px;padding:14px;border:1px solid var(--line);border-radius:var(--r-sm)">
          <div>
            <strong>2. Laporan Lengkap Absensi Tahunan (11 Sheet)</strong>
            <p class="muted" style="margin-top:4px">Berisi: <b>Log Kunjungan</b>, <b>Penolakan</b>, <b>Pembayaran</b>, <b>Rekap Harian, Mingguan, Bulanan, Tahunan</b>, <b>Rekap Member</b>, <b>Jam Ramai</b>, dan <b>Member</b>.</p>
          </div>
          <div class="row">
            <label class="field" style="width:130px">Tahun<select id="xl-year">${yearOpts.map((y) => `<option ${y === now.getFullYear() ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
            <button class="btn" id="xl" type="button" style="align-self:flex-end">Unduh Excel Tahunan (.xlsx)</button>
          </div>
        </div>

        <p class="muted">${STORAGE_MODE.online ? 'Semua data tersimpan di database online dan dapat diunduh menjadi file Excel (.xlsx) kapan saja.' : 'Mode demo: Data tersimpan lokal di browser ini dan siap diekspor ke Excel (.xlsx).'}</p>
      </div>
    </section>`;

  let renderedRev = STORAGE_MODE.rev;
  const render = () => {
    renderedRev = STORAGE_MODE.rev;
    const r = periodRange(repState.kind, repState.anchor);
    $('#anchor').value = dateKey(repState.anchor);
    $$('[data-kind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === repState.kind)));

    const ses = sessionsIn(r.from, r.to);
    const den = deniedIn(r.from, r.to);
    const pays = paymentsIn(r.from, r.to);
    const sls = salesIn(r.from, r.to);
    const exps = expensesIn(r.from, r.to);
    const fin = summarizePeriodFinance({ payments: pays, sales: sls, expenses: exps, plans: getDb().plans });

    const sm = summarize(ses);
    const dist = distribution(repState.kind, r, ses);
    const max = Math.max(1, ...dist.map((x) => x.count));
    const top = memberRecap(ses).filter((x) => x.visits > 0).slice(0, 5);
    const hasVisits = ses.length > 0;
    const hasFinance = pays.length > 0 || sls.length > 0 || exps.length > 0;

    const financeHtml = hasFinance ? `
      <section class="panel" style="margin-top:16px">
        <div class="panel-head">
          <h3>Ringkasan Keuangan &amp; Kasir</h3>
          <strong>Hasil bersih: ${rupiah(fin.netTotal)}</strong>
        </div>
        <div class="panel-body" style="display:grid;gap:14px">
          <dl class="summary">
            <div><dt>Fisit / Harian</dt><dd>${rupiah(fin.visitAmount)}</dd><small class="muted">${fin.visitCount} transaksi</small></div>
            <div><dt>Member / Perpanjang</dt><dd>${rupiah(fin.memberAmount)}</dd><small class="muted">${fin.memberCount} transaksi</small></div>
            <div><dt>Minuman &amp; Suplemen</dt><dd>${rupiah(fin.drinkAmount)}</dd><small class="muted">${fin.drinkQty} pcs terjual</small></div>
            <div><dt>Total Pendapatan</dt><dd>${rupiah(fin.totalRevenue)}</dd></div>
            <div><dt>Total Modal</dt><dd>${rupiah(fin.totalCost)}</dd><small class="muted">HPP ${rupiah(fin.drinkCost)} + Belanja ${rupiah(fin.expenseAmount)}</small></div>
            <div><dt>Hasil Bersih</dt><dd>${rupiah(fin.netTotal)}</dd></div>
          </dl>
          ${Object.keys(fin.byMethod).length ? `<div class="pay-pills">${Object.entries(fin.byMethod).map(([mth, amt]) => `<span class="pay-pill"><span>${esc(mth)}</span><b>${rupiah(amt)}</b></span>`).join('')}</div>` : ''}
        </div>
      </section>

      ${sls.length ? `
      <section class="panel" style="margin-top:16px">
        <div class="panel-head"><h3>Qty Minuman &amp; Suplemen Terjual</h3><span class="muted">${fin.drinkQty} pcs</span></div>
        ${fin.productRecap.length ? `
          <div class="table-wrap" style="max-height:320px"><table>
            <thead><tr><th>Item</th><th class="r">Qty Terjual</th><th class="r">Omzet</th><th class="r">Modal HPP</th><th class="r">Laba</th></tr></thead>
            <tbody>${fin.productRecap.map((p) => `<tr><td><b>${esc(p.name)}</b></td><td class="r"><b>${p.qty}</b></td><td class="r">${rupiah(p.revenue)}</td><td class="r">${rupiah(p.cost)}</td><td class="r"><b>${rupiah(p.revenue - p.cost)}</b></td></tr>`).join('')}</tbody>
          </table></div>` : '<div class="empty"><p>Tidak ada item minuman pada transaksi kasir periode ini (hanya fisit).</p></div>'}
      </section>

      <section class="panel" style="margin-top:16px">
        <div class="panel-head"><h3>Histori Pesanan Kasir</h3><span class="muted">${sls.length} transaksi</span></div>
        <div class="table-wrap" style="max-height:340px"><table>
          <thead><tr><th>Waktu</th><th>Item &amp; Qty</th><th>Metode</th><th class="r">Total</th><th>Kasir</th><th class="r">Aksi</th></tr></thead>
          <tbody>${[...sls].reverse().slice(0, 50).map((sl) => {
            const t = new Date(sl.soldAt);
            const desc = (sl.items || []).map((it) => `${esc(it.itemName)} ×${it.qty}`).join(', ');
            return `<tr><td>${fmtDate(t)} ${timeStr(t, false)}</td><td>${desc}${sl.note ? `<div class="muted" style="font-size:12px">${esc(sl.note)}</div>` : ''}</td><td>${esc(sl.method)}</td><td class="r"><b>${rupiah(sl.totalAmount)}</b></td><td>${esc(sl.staff || '—')}</td><td class="r" style="white-space:nowrap"><button type="button" class="btn small" data-sale-receipt="${esc(sl.id)}">Cetak Struk</button> <button type="button" class="btn small danger" data-del-sale="${esc(sl.id)}">Hapus</button></td></tr>`;
          }).join('')}</tbody>
        </table></div>
      </section>` : ''}

      ${exps.length ? `
      <section class="panel" style="margin-top:16px">
        <div class="panel-head"><h3>Modal &amp; Pengeluaran Periode Ini</h3><strong>${rupiah(fin.expenseAmount)}</strong></div>
        <div class="table-wrap" style="max-height:260px"><table>
          <thead><tr><th>Tanggal</th><th>Keterangan</th><th>Catatan</th><th class="r">Nominal</th><th>Petugas</th><th class="r">Aksi</th></tr></thead>
          <tbody>${[...exps].reverse().map((ex) => {
            const t = new Date(ex.spentAt);
            return `<tr><td>${fmtDate(t)}</td><td><b>${esc(ex.title)}</b></td><td>${esc(ex.note || '—')}</td><td class="r"><b>${rupiah(ex.amount)}</b></td><td>${esc(ex.staff || '—')}</td><td class="r"><button type="button" class="btn small danger" data-del-exp="${esc(ex.id)}">Hapus</button></td></tr>`;
          }).join('')}</tbody>
        </table></div>
      </section>` : ''}

      ${pays.length ? `
      <section class="panel" style="margin-top:16px">
        <div class="panel-head"><h3>Pembayaran Member Periode Ini</h3><strong>${rupiah(fin.visitCount || fin.memberCount ? pays.reduce((s, p) => s + (Number(p.amount) || 0), 0) : 0)} · ${pays.length} transaksi</strong></div>
        <div class="table-wrap" style="max-height:280px"><table><thead><tr><th>Tanggal</th><th>Member</th><th>Paket</th><th>Metode</th><th class="r">Nominal</th><th>Kasir</th><th class="r">Aksi</th></tr></thead><tbody>${[...pays].reverse().slice(0, 40).map((p) => { const t = new Date(p.paidAt); const mb = findMemberById(p.memberId); return `<tr><td>${fmtDate(t)} ${timeStr(t, false)}</td><td>${esc(mb?.name ?? '?')}</td><td>${esc(p.planName || '—')}</td><td>${esc(p.method)}</td><td class="r"><b>${rupiah(p.amount)}</b></td><td>${esc(p.staff || '—')}</td><td class="r" style="white-space:nowrap"><button type="button" class="btn small" data-pay-receipt="${esc(p.id)}">Cetak Struk</button></td></tr>`; }).join('')}</tbody></table></div>
      </section>` : ''}` : '';

    $('#rep').innerHTML = `
      <h2 style="margin-bottom:10px">${esc(r.label)}</h2>
      ${hasVisits ? `
      <dl class="summary">
        <div><dt>Total kunjungan</dt><dd>${sm.total}</dd></div>
        <div><dt>Member berbeda</dt><dd>${sm.unique}</dd></div>
        <div><dt>Rata-rata durasi</dt><dd>${sm.avgMs != null ? fmtDur(sm.avgMs) : '—'}</dd></div>
        <div><dt>Puncak di dalam</dt><dd>${sm.peak} <small>orang</small></dd></div>
        <div><dt>Jam tersibuk</dt><dd>${sm.busiestHour != null ? `${pad(sm.busiestHour)}.00` : '—'}</dd></div>
        <div><dt>Ditolak</dt><dd>${den.length}</dd></div>
        <div><dt>Total omzet</dt><dd>${rupiah(fin.totalRevenue)}</dd></div>
      </dl>
      <p class="muted" style="margin-top:6px">Rata-rata durasi tidak menghitung ${sm.auto} sesi yang ditutup otomatis${sm.stillInside ? ` dan ${sm.stillInside} yang masih di dalam` : ''}.</p>
      <section class="panel" style="margin-top:16px">
        <div class="panel-head"><h3>${distributionQuestion[repState.kind]}</h3></div>
        <div class="panel-body"><div class="bars" role="img" aria-label="Grafik kunjungan">${dist.map((x) => `<div class="bar ${x.count === max && max > 0 ? 'max' : ''} ${x.count === 0 ? 'zero' : ''}" title="${esc(x.title)}: ${x.count} kunjungan"><b>${x.count || ''}</b><i style="height:${(x.count / max) * 100}%"></i><span>${esc(x.label)}</span></div>`).join('')}</div></div>
      </section>
      <div class="layout-2col" style="margin-top:16px">
        <section class="panel"><div class="panel-head"><h3>Paling sering hadir</h3></div><div class="table-wrap"><table><thead><tr><th>Member</th><th class="r">Hadir</th><th class="r">Jam latihan</th></tr></thead><tbody>${top.map((x) => `<tr><td>${esc(x.member.name)}</td><td class="r">${x.visits}</td><td class="r">${fmtDur(x.ms)}</td></tr>`).join('')}</tbody></table></div></section>
        <section class="panel"><div class="panel-head"><h3>Kunjungan pada periode ini</h3><span class="muted">${ses.length > 60 ? '60 terbaru dari ' + ses.length : ses.length + ' sesi'}</span></div><div class="table-wrap" style="max-height:420px"><table><thead><tr><th>Tanggal</th><th>Member</th><th>Masuk</th><th>Keluar</th><th>Durasi</th></tr></thead><tbody>${[...ses].reverse().slice(0, 60).map((s) => { const t = new Date(s.in); const m = findMemberById(s.memberId); const du = countableDuration(s); return `<tr><td>${fmtDate(t)}</td><td>${esc(m?.name ?? '?')}</td><td>${timeStr(t)}</td><td>${s.out ? timeStr(new Date(s.out)) : '—'}</td><td>${s.outType === 'auto' ? '<span class="muted">Otomatis</span>' : du != null ? fmtDur(du) : '—'}</td></tr>`; }).join('')}</tbody></table></div></section>
      </div>` : (!hasFinance ? `<div class="panel"><div class="empty"><strong>Belum ada kunjungan maupun transaksi pada ${esc(r.label.toLowerCase())}.</strong><p>Data muncul setelah member scan MASUK, melakukan pembayaran, atau ada pesanan di Kasir.</p><div class="row"><a class="btn primary" href="#/checkin">Ke Check-in</a><a class="btn" href="#/cashier">Buka Kasir</a></div></div></div>` : '<div class="notice">Belum ada scan absensi pada periode ini, namun transaksi keuangan tetap ditampilkan di bawah.</div>')}
      ${financeHtml}`;
  };
  render();

  const refreshYearSelects = () => {
    const opts = collectYears();
    for (const selId of ['#xl-year', '#xl-monthly-year']) {
      const sel = $(selId);
      if (!sel) continue;
      const prev = sel.value;
      sel.innerHTML = opts.map((y) => `<option>${y}</option>`).join('');
      if (opts.some((y) => String(y) === prev)) sel.value = prev;
    }
  };
  onSyncView = () => {
    if (!STORAGE_MODE.online || STORAGE_MODE.rev !== renderedRev) {
      refreshYearSelects();
      render();
    }
  };

  view.addEventListener('click', async (e) => {
    const k = e.target.closest('[data-kind]');
    if (k) { repState.kind = k.dataset.kind; render(); return; }

    const recSale = e.target.closest('[data-sale-receipt]');
    if (recSale) {
      const sl = (getDb().sales || []).find((x) => x.id === recSale.dataset.saleReceipt);
      if (sl) openSaleReceiptDialog(sl);
      return;
    }

    const recPay = e.target.closest('[data-pay-receipt]');
    if (recPay) {
      const pay = (getDb().payments || []).find((x) => x.id === recPay.dataset.payReceipt);
      if (pay) openReceiptDialog(pay, findMemberById(pay.memberId));
      return;
    }

    const delSale = e.target.closest('[data-del-sale]');
    if (delSale) {
      const ok = await confirmDialog({
        title: 'Hapus pesanan kasir?',
        body: 'Transaksi ini akan dihapus dari laporan dan Excel.',
        confirmLabel: 'Hapus',
        danger: true,
      });
      if (!ok) return;
      try {
        if (STORAGE_MODE.online) await deleteSaleRemote(delSale.dataset.delSale);
        else deleteSaleLocal(delSale.dataset.delSale);
        toast('Pesanan kasir dihapus.');
        render();
      } catch (err) {
        toast(err.message || String(err), 5000);
      }
      return;
    }

    const delExp = e.target.closest('[data-del-exp]');
    if (delExp) {
      const ok = await confirmDialog({
        title: 'Hapus catatan modal?',
        body: 'Pengeluaran ini akan dihapus dari laporan dan Excel.',
        confirmLabel: 'Hapus',
        danger: true,
      });
      if (!ok) return;
      try {
        if (STORAGE_MODE.online) await deleteExpenseRemote(delExp.dataset.delExp);
        else deleteExpenseLocal(delExp.dataset.delExp);
        toast('Catatan modal dihapus.');
        render();
      } catch (err) {
        toast(err.message || String(err), 5000);
      }
    }
  });

  $('#f-expense').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const title = String(fd.get('title') || '').trim();
    const amount = Math.max(0, Number(fd.get('amount') || 0));
    const spentDate = String(fd.get('spentDate') || dateKey(new Date()));
    const note = String(fd.get('note') || '').trim();
    if (!title) { toast('Keterangan modal wajib diisi.'); return; }
    const spentAt = spentDate === dateKey(new Date())
      ? toLocalIso(new Date())
      : toLocalIso(parseLocalDateTime(spentDate, '12:00'));
    const btn = $('[type=submit]', form);
    btn.disabled = true; btn.textContent = 'Menyimpan...';
    try {
      if (STORAGE_MODE.online) await saveExpenseRemote({ title, amount, note, spentAt });
      else recordExpenseLocal({ title, amount, note, spentAt });
      form.reset();
      $('[name=spentDate]', form).value = dateKey(new Date());
      toast(`Modal dicatat: ${rupiah(amount)}.`);
      render();
    } catch (err) {
      toast(err.message || String(err), 5000);
    } finally {
      btn.disabled = false; btn.textContent = '+ Catat Modal';
    }
  });

  $('#prev').addEventListener('click', () => { repState.anchor = periodRange(repState.kind, repState.anchor).prev; render(); });
  $('#next').addEventListener('click', () => { repState.anchor = periodRange(repState.kind, repState.anchor).next; render(); });
  $('#today').addEventListener('click', () => { repState.anchor = startOfDay(new Date()); render(); });
  $('#anchor').addEventListener('change', (e) => { if (e.target.value) { repState.anchor = parseDateKey(e.target.value); render(); } });

  $('#xl-monthly').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = 'Menyiapkan file...';
    try {
      const { downloadMonthlyCashExcel } = await loadExcel();
      const name = await downloadMonthlyCashExcel(Number($('#xl-monthly-year').value), Number($('#xl-month').value));
      toast(`File ${name} diunduh.`);
    } catch (err) {
      toast(`Gagal membuat Excel bulanan: ${err.message}`, 6000);
      console.error(err);
    } finally {
      btn.disabled = false; btn.textContent = 'Unduh Kas Harian Bulanan (.xlsx)';
    }
  });

  $('#xl').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = 'Menyiapkan file...';
    try {
      const { downloadExcel } = await loadExcel();
      const name = await downloadExcel(Number($('#xl-year').value));
      toast(`File ${name} diunduh.`);
    } catch (err) {
      toast(`Gagal membuat Excel: ${err.message}`, 6000);
      console.error(err);
    } finally {
      btn.disabled = false; btn.textContent = 'Unduh Excel Tahunan (.xlsx)';
    }
  });
}

/* ============================== Pengaturan ============================== */

function renderSyncDetail() {
  if (!STORAGE_MODE.online) return '';
  const ts = STORAGE_MODE.lastSyncAt ? timeStr(STORAGE_MODE.lastSyncAt) : 'Belum';
  return `Revisi server: <b>#${STORAGE_MODE.rev}</b> · Terakhir sinkron: <b>${ts}</b> · Antrean offline: <b>${STORAGE_MODE.queueCount}</b>${
    STORAGE_MODE.syncError ? ` · <span class="sync-bad">${esc(STORAGE_MODE.syncError)}</span>` : ''
  }`;
}

function timeOptionsHtml(cur) {
  const times = [];
  for (let h = 0; h < 24; h++) {
    times.push(`${pad(h)}:00`, `${pad(h)}:30`);
  }
  times.push('23:59');
  if (cur && /^\d{2}:\d{2}$/.test(cur) && !times.includes(cur)) {
    times.push(cur);
    times.sort();
  }
  const tag = (v) => (v === '00:00' ? ' (Tengah malam)' : v === '12:00' ? ' (Siang)' : v === '23:59' ? ' (Akhir malam)' : '');
  return times.map((v) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${v}${tag(v)}</option>`).join('');
}

function viewSettings() {
  const d = getDb();
  const s = d.settings;
  const demo = d.members.some((m) => m.demo) || d.sessions.some((x) => x.demo);
  const online = STORAGE_MODE.online;
  const user = STORAGE_MODE.user;
  const isOwner = !online || user?.role === 'owner';
  const legacy = online ? getLocalLegacySnapshot() : null;

  if (online && !isOwner) {
    view.innerHTML = `
      <div class="page-head"><div class="grow"><h1>Pengaturan</h1><p>Informasi akun petugas dan sinkronisasi database online.</p></div></div>
      <div style="display:grid;gap:18px;max-width:720px">
        <section class="panel"><div class="panel-head"><h2>Akun aktif</h2></div><div class="panel-body" style="display:grid;gap:14px">
          <dl class="defs">
            <dt class="muted">Nama</dt><dd>${esc(user?.name ?? s.staffName)}</dd>
            <dt class="muted">Username / Email</dt><dd>${esc(user?.email ?? '—')}</dd>
            <dt class="muted">Peran</dt><dd><span class="chip">Staf / Kasir</span></dd>
          </dl>
          ${changePasswordHtml()}
          <div><button class="btn danger" id="settings-logout" type="button">Keluar akun</button></div>
        </div></section>
        <div class="notice">Pengaturan jam operasional, paket keanggotaan, pengelolaan akun staf, dan pemulihan database hanya dapat diubah oleh akun <b>Owner</b>.</div>
        <section class="panel"><div class="panel-head"><h2>Status sinkronisasi</h2></div><div class="panel-body" style="display:grid;gap:12px">
          <div class="notice ok"><b>Database online aktif.</b> Semua absensi langsung tersimpan di server dan sinkron antar perangkat.</div>
          <p class="muted" id="sync-detail">${renderSyncDetail()}</p>
          <div class="row">
            <button class="btn" id="sync-now-btn" type="button">Sinkronkan sekarang</button>
          </div>
        </div></section>
      </div>`;
    onSyncView = () => { const el = $('#sync-detail'); if (el) el.innerHTML = renderSyncDetail(); };
    bindPasswordChangeForm($('#f-chpass'));
    $('#settings-logout').addEventListener('click', () => $('#logout-btn').click());
    $('#sync-now-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true; btn.textContent = 'Menyinkronkan...';
      await syncNow();
      btn.disabled = false; btn.textContent = 'Sinkronkan sekarang';
      const el = $('#sync-detail'); if (el) el.innerHTML = renderSyncDetail();
      toast('Sinkronisasi selesai.');
    });
    return;
  }

  view.innerHTML = `
    <div class="page-head"><div class="grow"><h1>Pengaturan</h1><p>Data gym, aturan check-in, ${online ? 'akun staf, ' : ''}paket, dan cadangan data.</p></div></div>
    <div style="display:grid;gap:18px;max-width:880px">
      <form class="panel" id="f-gym"><div class="panel-head"><h2>Data gym dan aturan check-in</h2></div><div class="panel-body" style="display:grid;gap:14px">
        <div class="grid-2">
          <label class="field">Nama gym<input name="gymName" type="text" required value="${esc(s.gymName)}"></label>
          ${online
            ? `<label class="field">Petugas aktif<input type="text" value="${esc(`${user?.name ?? s.staffName} (${user?.role === 'owner' ? 'Owner' : 'Staf'})`)}" readonly disabled><span class="hint">Otomatis mengikuti akun yang sedang masuk.</span></label>`
            : `<label class="field">Nama petugas<input name="staffName" type="text" required value="${esc(s.staffName)}"><span class="hint">Tercatat di setiap sesi dan audit log.</span></label>`}
          <label class="field">Jam buka (format 24 jam)<select name="openTime">${timeOptionsHtml(s.openTime)}</select></label>
          <label class="field">Jam tutup (format 24 jam)<select name="closeTime">${timeOptionsHtml(s.closeTime)}</select><span class="hint">Contoh: 00:00 = tengah malam, 12:00 = siang. Sesi yang lupa keluar ditutup otomatis pada jam ini.</span></label>
          <label class="field">Kapasitas maksimal<input name="capacity" type="number" min="1" required value="${s.capacity}"></label>
          <label class="field">Jeda anti-dobel scan (detik)<input name="debounceSec" type="number" min="0" max="600" required value="${s.debounceSec}"><span class="hint">Scan ulang oleh member yang sama dalam jeda ini tidak dicatat.</span></label>
          <label class="field">Batas lupa keluar (jam)<input name="forgetHours" type="number" min="1" max="24" required value="${s.forgetHours}"><span class="hint">Dipakai menandai sesi yang kelamaan di halaman "Sedang di dalam".</span></label>
        </div>
        <div class="row" style="gap:8px">
          <span class="muted" style="font-size:.88rem">Pilih cepat:</span>
          <button class="btn small" type="button" data-hours="06:00,22:00">06:00 – 22:00</button>
          <button class="btn small" type="button" data-hours="06:00,00:00">06:00 – 00:00 (Tengah malam)</button>
          <button class="btn small" type="button" data-hours="00:00,23:59">Buka 24 Jam</button>
        </div>
        <div><button class="btn primary" type="submit">Simpan</button></div>
      </div></form>

      ${online ? `
      <section class="panel"><div class="panel-head"><h2>Akun Owner dan Staf</h2><span class="muted">${(d.users || []).length} akun terdaftar</span></div><div class="panel-body" style="display:grid;gap:14px">
        <div class="table-wrap" id="staff-list">
          <table><thead><tr><th>Nama</th><th>Username / Email</th><th>Peran</th><th>Status</th><th></th></tr></thead><tbody>
            ${(d.users || []).map((u) => `<tr>
              <td><b>${esc(u.name)}</b>${u.id === user?.id ? ' <span class="muted">(Anda)</span>' : ''}</td>
              <td>${esc(u.email)}</td>
              <td>${u.role === 'owner' ? 'Owner' : 'Staf'}</td>
              <td>${u.active ? '<span class="chip ok">Aktif</span>' : '<span class="chip bad">Nonaktif</span>'}</td>
              <td class="r">${u.id === user?.id ? '' : `<div class="row" style="justify-content:flex-end;gap:6px"><button class="btn small" type="button" data-reset-user="${esc(u.id)}" data-reset-name="${esc(u.name)}">Reset password</button><button class="btn small ${u.active ? 'danger' : ''}" type="button" data-toggle-user="${esc(u.id)}">${u.active ? 'Nonaktifkan' : 'Aktifkan'}</button></div>`}</td>
            </tr>`).join('')}
          </tbody></table>
        </div>
        <form id="f-staff" style="display:grid;gap:12px;border-top:1px solid var(--line);padding-top:14px">
          <h3>Tambah akun kasir / staf baru</h3>
          <div class="grid-2">
            <label class="field">Nama lengkap<input name="name" type="text" required placeholder="Nama kasir/staf"></label>
            <label class="field">Username / Email login<input name="email" type="text" required minlength="3" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Contoh: kasir1 atau staf@gym.com" autocomplete="off"></label>
            <label class="field">Password<input name="password" type="password" required minlength="6" placeholder="Minimal 6 karakter" autocomplete="new-password"></label>
            <label class="field">Peran<select name="role"><option value="staff">Staf / Kasir</option><option value="owner">Owner</option></select></label>
          </div>
          <div><button class="btn primary" type="submit">Tambah akun</button></div>
        </form>
        ${changePasswordHtml()}
      </div></section>` : ''}

      <form class="panel" id="f-plans"><div class="panel-head"><h2>Paket keanggotaan</h2><button class="btn small" id="add-plan" type="button">Tambah paket</button></div><div class="panel-body" style="display:grid;gap:12px">
        <p class="muted">Isi harga sesuai gym Anda. Harga yang kosong tidak ditampilkan.</p>
        <div id="plans" style="display:grid;gap:8px"></div>
        <div><button class="btn primary" type="submit">Simpan paket</button></div>
      </div></form>

      <form class="panel" id="f-products"><div class="panel-head"><h2>Paket Minuman &amp; Suplemen</h2><button class="btn small" id="add-prod" type="button">Tambah item</button></div><div class="panel-body" style="display:grid;gap:12px">
        <p class="muted">Daftar pilihan untuk halaman Kasir (stok bebas / tidak dibatasi). Isi Nama item, Harga jual, dan Modal/pcs opsional agar laba dan modal terhitung di Excel.</p>
        <div id="products" style="display:grid;gap:8px"></div>
        <div><button class="btn primary" type="submit">Simpan produk</button></div>
      </div></form>

      <section class="panel"><div class="panel-head"><h2>Penyimpanan dan sinkronisasi</h2></div><div class="panel-body" style="display:grid;gap:12px">
        ${online ? `
          <div class="notice ok"><b>Database online aktif (MySQL).</b> Semua data member, absensi, dan laporan tersimpan aman di server dan sinkron otomatis ke semua perangkat. Update web lewat <code>deploy.bat</code> tidak menghapus data database.</div>
          <p class="muted" id="sync-detail">${renderSyncDetail()}</p>
          <div class="row"><button class="btn" id="sync-now-btn" type="button">Sinkronkan sekarang</button></div>
          ${legacy ? `<div class="notice warn">Ditemukan data lama tersimpan di browser perangkat ini (<b>${legacy.members.length} member</b>, <b>${legacy.sessions.length} sesi</b>). <button class="btn small" id="migrate-local" type="button" style="margin-left:8px">Impor ke database online</button></div>` : ''}
        ` : `
          <div class="notice warn"><b>Penyimpanan online belum aktif.</b> Pada mode demo, data disimpan di browser perangkat ini saja.</div>
        `}
      </div></section>

      <section class="panel"><div class="panel-head"><h2>Log aktivitas staf &amp; sistem</h2><input id="audit-q" type="search" placeholder="Cari petugas atau aksi..." style="max-width:240px"></div><div class="table-wrap" id="audit-box" style="max-height:320px"></div></section>

      <section class="panel"><div class="panel-head"><h2>Cadangan dan data</h2></div><div class="panel-body" style="display:grid;gap:14px">
        <div class="row"><button class="btn" id="backup" type="button">Unduh cadangan (.json)</button>
          <label class="btn" for="restore" style="cursor:pointer">Pulihkan dari cadangan</label><input id="restore" type="file" accept="application/json,.json" class="sr-only"></div>
        <hr style="border:0;border-top:1px solid var(--line);width:100%">
        <div class="row">
          <button class="btn" id="seed" type="button" ${demo ? 'disabled' : ''}>Isi data demo</button>
          <button class="btn" id="unseed" type="button" ${demo ? '' : 'disabled'}>Hapus data demo</button>
          <span class="muted">Data demo diberi label DEMO dan hanya untuk mencoba. Hapus sebelum dipakai resmi.</span>
        </div>
        ${online ? '' : `
        <hr style="border:0;border-top:1px solid var(--line);width:100%">
        <div><button class="btn danger" id="wipe" type="button">Hapus semua data</button></div>`}
      </div></section>
    </div>`;

  const renderAudit = () => {
    const box = $('#audit-box');
    if (!box) return;
    const q = ($('#audit-q')?.value || '').trim().toLowerCase();
    const rows = [...(getDb().audit || [])]
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .filter((a) => !q || `${a.staff} ${a.action} ${a.detail}`.toLowerCase().includes(q))
      .slice(0, 100);
    box.innerHTML = rows.length
      ? `<table><thead><tr><th>Waktu</th><th>Petugas</th><th>Aksi</th><th>Keterangan</th></tr></thead><tbody>${rows
          .map((a) => `<tr><td>${fmtDateTime(new Date(a.at))}</td><td>${esc(a.staff || '—')}</td><td><b>${esc(a.action)}</b></td><td class="wrap">${esc(a.detail)}</td></tr>`)
          .join('')}</tbody></table>`
      : `<div class="empty"><strong>Belum ada catatan aktivitas.</strong></div>`;
  };
  renderAudit();
  $('#audit-q')?.addEventListener('input', renderAudit);

  onSyncView = () => {
    const el = $('#sync-detail');
    if (el) el.innerHTML = renderSyncDetail();
    renderAudit();
  };

  $('#f-gym').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hours]');
    if (!btn) return;
    const [o, c] = btn.dataset.hours.split(',');
    $('#f-gym [name=openTime]').value = o;
    $('#f-gym [name=closeTime]').value = c;
  });

  $('#f-gym').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const btn = $('[type=submit]', form);
    const fd = new FormData(form);
    const next = {
      gymName: String(fd.get('gymName')).trim() || s.gymName,
      openTime: String(fd.get('openTime')),
      closeTime: String(fd.get('closeTime')),
      capacity: Number(fd.get('capacity')),
      debounceSec: Number(fd.get('debounceSec')),
      forgetHours: Number(fd.get('forgetHours')),
    };
    btn.disabled = true; btn.textContent = 'Menyimpan...';
    try {
      if (online) {
        await saveSettingsRemote(next);
      } else {
        Object.assign(d.settings, next, { staffName: String(fd.get('staffName')).trim() || s.staffName });
        save();
      }
      renderNav('settings');
      toast('Pengaturan disimpan.');
    } catch (err) {
      toast(`Gagal menyimpan: ${err.message}`, 5000);
    } finally {
      btn.disabled = false; btn.textContent = 'Simpan';
    }
  });

  if (online) {
    bindPasswordChangeForm($('#f-chpass'));
    $('#staff-list').addEventListener('click', async (e) => {
      const rb = e.target.closest('[data-reset-user]');
      if (rb) {
        const uid = rb.dataset.resetUser;
        const uname = rb.dataset.resetName || 'staf';
        openDialog(
          `<h2>Reset Password · ${esc(uname)}</h2>
           <p class="muted">Masukkan password baru untuk akun ini. Sesi aktif akun tersebut akan diminta login ulang.</p>
           <label class="field">Password baru<input name="newPassword" type="password" required minlength="6" placeholder="Minimal 6 karakter" autocomplete="new-password"></label>
           <div class="dialog-actions"><button class="btn" type="button" data-close>Batal</button><button class="btn primary" type="submit">Simpan password baru</button></div>`,
          async (fd, close) => {
            await resetStaffPasswordRemote(uid, String(fd.get('newPassword') || ''));
            close();
            toast(`Password akun ${uname} diperbarui.`);
          }
        );
        return;
      }
      const b = e.target.closest('[data-toggle-user]');
      if (!b) return;
      b.disabled = true;
      try {
        await toggleStaffRemote(b.dataset.toggleUser);
        toast('Status akun diperbarui.');
        route();
      } catch (err) {
        toast(`Gagal mengubah status: ${err.message}`, 5000);
        b.disabled = false;
      }
    });
    $('#f-staff').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const btn = $('[type=submit]', form);
      const fd = new FormData(form);
      btn.disabled = true; btn.textContent = 'Menyimpan...';
      try {
        await createStaffRemote({
          name: String(fd.get('name') || '').trim(),
          email: String(fd.get('email') || '').trim(),
          password: String(fd.get('password') || ''),
          role: String(fd.get('role') || 'staff'),
        });
        toast('Akun baru ditambahkan.');
        route();
      } catch (err) {
        toast(`Gagal menambah akun: ${err.message}`, 5000);
        btn.disabled = false; btn.textContent = 'Tambah akun';
      }
    });
    $('#sync-now-btn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true; btn.textContent = 'Menyinkronkan...';
      await syncNow();
      btn.disabled = false; btn.textContent = 'Sinkronkan sekarang';
      const el = $('#sync-detail'); if (el) el.innerHTML = renderSyncDetail();
      toast('Sinkronisasi selesai.');
    });
    $('#migrate-local')?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Impor data browser ke database online?',
        body: `Data di database online saat ini akan diganti dengan ${legacy.members.length} member dan ${legacy.sessions.length} sesi dari browser ini.`,
        danger: true,
        confirmLabel: 'Ya, impor sekarang',
      });
      if (!ok) return;
      try {
        await importBackupRemote(legacy);
        toast('Data browser berhasil dipindahkan ke database online.');
        route();
      } catch (err) {
        toast(`Gagal mengimpor: ${err.message}`, 5000);
      }
    });
  }

  const plansEl = $('#plans');
  const drawPlans = (rows) => {
    plansEl.innerHTML = rows.map((p, i) => `
      <div class="plan-row" data-row="${i}">
        <label class="field">Nama paket<input name="n" type="text" required value="${esc(p.name)}"></label>
        <label class="field">Durasi (hari)<input name="d" type="number" min="1" required value="${p.days}"></label>
        <label class="field">Harga (Rp)<input name="p" type="number" min="0" value="${p.price ?? ''}" placeholder="Isi harga"></label>
        <button class="btn small danger" type="button" data-del="${i}" aria-label="Hapus paket ${esc(p.name)}">Hapus</button>
      </div>`).join('');
  };
  let planRows = d.plans.map((p) => ({ ...p }));
  drawPlans(planRows);
  const readRows = () => $$('[data-row]', plansEl).map((row, i) => ({
    id: planRows[i].id, name: $('[name=n]', row).value.trim(), days: Number($('[name=d]', row).value),
    price: $('[name=p]', row).value === '' ? null : Number($('[name=p]', row).value),
  }));
  $('#add-plan').addEventListener('click', () => { planRows = readRows(); planRows.push({ id: 'p-' + Math.random().toString(36).slice(2, 8), name: '', days: 30, price: null }); drawPlans(planRows); });
  plansEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    planRows = readRows();
    const p = planRows[Number(b.dataset.del)];
    if (getDb().members.some((m) => m.planId === p.id)) { toast('Paket ini dipakai member, tidak bisa dihapus.'); return; }
    planRows.splice(Number(b.dataset.del), 1);
    drawPlans(planRows);
  });
  $('#f-plans').addEventListener('submit', async (e) => {
    e.preventDefault();
    const rows = readRows();
    if (!rows.length) { toast('Minimal satu paket.'); return; }
    if (rows.some((r) => !r.name || !(r.days >= 1))) { toast('Nama paket dan durasi (minimal 1 hari) wajib diisi.'); return; }
    const btn = $('[type=submit]', e.currentTarget);
    btn.disabled = true; btn.textContent = 'Menyimpan...';
    try {
      if (online) {
        await savePlansRemote(rows);
      } else {
        d.plans = rows;
        save();
      }
      planRows = rows.map((r) => ({ ...r }));
      toast('Paket disimpan.');
    } catch (err) {
      toast(`Gagal menyimpan paket: ${err.message}`, 5000);
    } finally {
      btn.disabled = false; btn.textContent = 'Simpan paket';
    }
  });

  const prodsEl = $('#products');
  const drawProducts = (rows) => {
    prodsEl.innerHTML = rows.length
      ? rows.map((p, i) => `
        <div class="plan-row" data-prod-row="${i}">
          <label class="field">Nama minuman / suplemen<input name="n" type="text" required value="${esc(p.name)}" placeholder="Contoh: Air Mineral 600ml"></label>
          <label class="field">Harga jual (Rp)<input name="p" type="number" min="0" required value="${p.price ?? 0}"></label>
          <label class="field">Modal / pcs (Rp)<input name="c" type="number" min="0" value="${p.cost ?? 0}" placeholder="0"></label>
          <button class="btn small danger" type="button" data-del-prod="${i}" aria-label="Hapus item ${esc(p.name)}">Hapus</button>
        </div>`).join('')
      : '<p class="muted">Belum ada item. Klik <b>Tambah item</b> untuk menambahkan minuman atau suplemen ke halaman Kasir.</p>';
  };
  let prodRows = (d.products || []).map((p) => ({ ...p }));
  drawProducts(prodRows);
  const readProdRows = () => $$('[data-prod-row]', prodsEl).map((row, i) => ({
    id: prodRows[i].id,
    name: $('[name=n]', row).value.trim(),
    price: Math.max(0, Math.round(Number($('[name=p]', row).value) || 0)),
    cost: Math.max(0, Math.round(Number($('[name=c]', row).value) || 0)),
  }));
  $('#add-prod').addEventListener('click', () => {
    prodRows = readProdRows();
    prodRows.push({ id: 'pr-' + Math.random().toString(36).slice(2, 8), name: '', price: 5000, cost: 0 });
    drawProducts(prodRows);
  });
  prodsEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-del-prod]');
    if (!b) return;
    prodRows = readProdRows();
    prodRows.splice(Number(b.dataset.delProd), 1);
    drawProducts(prodRows);
  });
  $('#f-products').addEventListener('submit', async (e) => {
    e.preventDefault();
    const rows = readProdRows();
    if (rows.some((r) => !r.name)) { toast('Nama setiap minuman / suplemen wajib diisi.'); return; }
    const btn = $('[type=submit]', e.currentTarget);
    btn.disabled = true; btn.textContent = 'Menyimpan...';
    try {
      if (online) {
        await saveProductsRemote(rows);
      } else {
        saveProductsLocal(rows);
      }
      prodRows = (getDb().products || []).map((r) => ({ ...r }));
      drawProducts(prodRows);
      toast('Daftar minuman & suplemen disimpan.');
    } catch (err) {
      toast(`Gagal menyimpan produk: ${err.message}`, 5000);
    } finally {
      btn.disabled = false; btn.textContent = 'Simpan produk';
    }
  });

  $('#backup').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(getDb(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `cadangan-absensi-gym-${dateKey(new Date())}.json`;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  });
  $('#restore').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      if (!Array.isArray(parsed.members) || !Array.isArray(parsed.sessions)) throw new Error('Format cadangan tidak dikenali.');
      const ok = await confirmDialog({ title: 'Pulihkan dari cadangan?', body: `Semua data saat ini akan diganti dengan isi file (${parsed.members.length} member, ${parsed.sessions.length} sesi).`, danger: true, confirmLabel: 'Ya, ganti data' });
      if (!ok) return;
      if (online) await importBackupRemote(parsed);
      else replaceAll(parsed);
      toast('Data dipulihkan.');
      route();
    } catch (err) { toast(`Gagal memulihkan: ${err.message}`, 5000); }
    e.target.value = '';
  });
  $('#seed').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const { buildDemoData, seedDemo } = await loadDemo();
      if (online) {
        const cur = getDb();
        const payload = buildDemoData(cur.settings, new Date());
        const validPlans = new Set(cur.plans.map((p) => p.id));
        const fallbackPlan = cur.plans[0]?.id ?? null;
        payload.members.forEach((m) => { if (m.planId && !validPlans.has(m.planId)) m.planId = fallbackPlan; });
        await seedDemoRemote(payload);
        toast(`${payload.members.length} member demo dan riwayat 5 minggu ditambahkan ke database online.`);
      } else {
        const n = seedDemo();
        toast(`${n} member demo dan riwayat 5 minggu ditambahkan.`);
      }
      route();
    } catch (err) {
      toast(`Gagal mengisi data demo: ${err.message}`, 5000);
      btn.disabled = false;
    }
  });
  $('#unseed').addEventListener('click', async () => {
    if (await confirmDialog({ title: 'Hapus data demo?', body: 'Hanya data berlabel DEMO yang dihapus. Data asli tidak tersentuh.', confirmLabel: 'Hapus data demo' })) {
      try {
        if (online) await clearDemoRemote();
        else removeDemo();
        toast('Data demo dihapus.');
        route();
      } catch (err) {
        toast(`Gagal menghapus data demo: ${err.message}`, 5000);
      }
    }
  });
  $('#wipe')?.addEventListener('click', async () => {
    if (await confirmDialog({ title: 'Hapus SEMUA data?', body: 'Member, riwayat keluar-masuk, dan pengaturan akan dihapus permanen dari browser ini. Unduh cadangan lebih dulu bila perlu.', danger: true, confirmLabel: 'Ya, hapus semua' })) {
      resetAll();
      toast('Semua data dihapus.');
      renderNav('settings');
      route();
    }
  });
}

/* ============================== Mulai ============================== */

async function main() {
  setupShell();
  const hasCache = restoreCachedOnline();
  let booted = false;
  onChange(() => {
    if (STORAGE_MODE.online && !STORAGE_MODE.user) {
      if (booted) route();
      return;
    }
    if (STORAGE_MODE.online && STORAGE_MODE.user && document.body.classList.contains('auth-mode') && booted) {
      route();
      return;
    }
    updateChrome();
    if (onSyncView && !$('#dlg')?.open) {
      try { onSyncView(); } catch { /* abaikan */ }
    }
  });
  window.addEventListener('hashchange', route);
  setInterval(() => {
    if (!STORAGE_MODE.online && autoCloseStale()) refreshNavCount();
  }, 30000);

  if (hasCache) {
    await route();
    booted = true;
    window.__appBooted = true;
    initStorage().then(() => {
      if (!STORAGE_MODE.online) {
        autoCloseStale();
        route();
      }
    });
    return;
  }

  if (location.hostname.endsWith('.infinityfreeapp.com')) {
    STORAGE_MODE.id = 'mysql';
    STORAGE_MODE.online = true;
    STORAGE_MODE.label = 'Online · Tersimpan di MySQL & sinkron otomatis';
    STORAGE_MODE.dbConfigured = true;
    STORAGE_MODE.dbReady = true;
    STORAGE_MODE.hasOwner = true;
    STORAGE_MODE.user = null;
    load();
    await route();
    booted = true;
    window.__appBooted = true;
    initStorage().then((st) => {
      if (st.user || !st.online || !st.dbConfigured || !st.dbReady || !st.hasOwner) route();
    }).catch(() => {});
    return;
  }

  await initStorage();
  booted = true;
  window.__appBooted = true;
  if (!STORAGE_MODE.online) autoCloseStale();
  await route();
}

main();
