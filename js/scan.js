// Pemindai QR lewat kamera HP/tablet/laptop atau foto gambar (html5-qrcode).

let libPromise = null;
function loadLib() {
  if (globalThis.Html5Qrcode) return Promise.resolve();
  libPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'vendor/html5-qrcode.min.js';
    s.onload = () => resolve();
    s.onerror = () => { libPromise = null; reject(new Error('Pustaka pemindai QR gagal dimuat.')); };
    document.head.appendChild(s);
  });
  return libPromise;
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
let inst = null;

export function cameraSupport() {
  if (!globalThis.isSecureContext) {
    return { ok: false, msg: 'Kamera hanya bisa dipakai lewat alamat HTTPS atau localhost. Buka situs ini dari alamat https:// (GitHub Pages) atau http://localhost.' };
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return { ok: false, msg: 'Browser ini tidak mendukung akses kamera. Pakai Chrome, Edge, Safari, atau Firefox versi terbaru, atau pakai tombol Scan foto QR.' };
  }
  return { ok: true };
}

function isPermissionDenied(e) {
  const name = e?.name || '';
  const msg = String(e?.message || e || '');
  return name === 'NotAllowedError' || /NotAllowedError|permission|denied|dismissed/i.test(msg);
}

function isHardwareBusy(e) {
  const name = e?.name || '';
  const msg = String(e?.message || e || '');
  return name === 'NotReadableError' || name === 'AbortError' || /NotReadableError|TrackStartError|in use|could not start/i.test(msg);
}

export function explainCameraError(e) {
  const name = e?.name || '';
  const msg = String(e?.message || e || '');
  if (isPermissionDenied(e)) {
    return 'Izin kamera ditolak/dibatalkan. Ketuk ikon gembok di address bar, izinkan Kamera untuk situs ini, lalu tekan Nyalakan kamera lagi.';
  }
  if (name === 'NotFoundError' || /NotFoundError|no camera|not found|requested device/i.test(msg)) {
    return 'Kamera yang diminta tidak ditemukan di perangkat ini. Coba ganti kamera atau pakai tombol Scan foto QR.';
  }
  if (isHardwareBusy(e)) {
    return 'Kamera sedang dipakai aplikasi lain atau masih dalam proses pindah lensa. Tunggu 1 detik lalu tekan Nyalakan kamera lagi.';
  }
  if (name === 'OverconstrainedError' || /OverconstrainedError|constraint/i.test(msg)) {
    return 'Kamera belakang/lensa yang dipilih tidak didukung perangkat ini. Coba pilih lensa lain atau ganti ke kamera depan.';
  }
  if (/not supported|secure context|insecure/i.test(msg)) {
    return 'Browser ini tidak mendukung streaming kamera di halaman ini. Buka di Chrome/Safari HP lewat HTTPS, atau pakai Scan foto QR.';
  }
  return `Kamera tidak bisa dinyalakan: ${msg || 'penyebab tidak diketahui'}.`;
}

export async function listCameras() {
  await loadLib();
  try {
    return await globalThis.Html5Qrcode.getCameras();
  } catch {
    return [];
  }
}

function waitVideoPlaying(elId, timeoutMs = 1200) {
  const v = document.getElementById(elId)?.querySelector('video');
  if (!v || (!v.paused && v.readyState >= 2)) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { clearTimeout(t); v.removeEventListener('playing', done); resolve(); };
    const t = setTimeout(done, timeoutMs);
    v.addEventListener('playing', done, { once: true });
  });
}

function getActiveTrack(elId) {
  const v = document.getElementById(elId)?.querySelector('video');
  return v?.srcObject?.getVideoTracks?.()[0] ?? null;
}

function activeTrackInfo(elId) {
  const track = getActiveTrack(elId);
  if (!track) return { deviceId: null, label: '', facingMode: null, hasTorch: false };
  const settings = track.getSettings?.() ?? {};
  const caps = track.getCapabilities?.() ?? {};
  if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
    track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
  }
  return {
    deviceId: settings.deviceId ?? null,
    label: track.label || '',
    facingMode: settings.facingMode ?? null,
    hasTorch: !!caps.torch,
  };
}

async function tryStartOnce(elId, source, onCode, withHd = true) {
  const { Html5Qrcode, Html5QrcodeSupportedFormats } = globalThis;
  const constraint = typeof source === 'string' ? { deviceId: { exact: source } } : source;
  const qr = new Html5Qrcode(elId, {
    verbose: false,
    formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
  });
  inst = qr;
  try {
    const cfg = withHd
      ? { fps: 15, videoConstraints: { ...constraint, width: { ideal: 1280 } } }
      : { fps: 15 };
    await qr.start(source, cfg, (text) => onCode(text), () => {});
    await waitVideoPlaying(elId);
    return activeTrackInfo(elId);
  } catch (err) {
    if (inst === qr) inst = null;
    try {
      if (qr.isScanning) await qr.stop();
      qr.clear();
    } catch { /* abaikan */ }
    throw err;
  }
}

async function runWithRetry(elId, source, onCode) {
  try {
    return await tryStartOnce(elId, source, onCode, true);
  } catch (err) {
    if (isPermissionDenied(err)) throw err;
    if (isHardwareBusy(err)) {
      await delay(450);
      return await tryStartOnce(elId, source, onCode, true);
    }
    if (/OverconstrainedError|constraint/i.test(String(err?.name || err || ''))) {
      return await tryStartOnce(elId, source, onCode, false);
    }
    throw err;
  }
}

const REAR_RE = /back|rear|belakang|environment|traseira|arrière|trasera/i;
const FRONT_RE = /front|user|depan|selfie|facetime/i;

/**
 * Nyalakan pemindai QR.
 * target: { mode: 'back' | 'front' | 'device', deviceId?: string }
 */
export async function startScan(elId, onCode, target = { mode: 'back' }) {
  await loadLib();
  const wasActive = isScanning();
  await stopScan();
  // Di Android/iOS, pelepasan kamera sebelumnya butuh jeda singkat sebelum membuka kamera lain.
  if (wasActive) await delay(320);

  if (target?.mode === 'device' && target.deviceId) {
    return await runWithRetry(elId, { deviceId: { exact: target.deviceId } }, onCode);
  }

  if (target?.mode === 'front') {
    try {
      return await runWithRetry(elId, { facingMode: { exact: 'user' } }, onCode);
    } catch (err) {
      if (isPermissionDenied(err)) throw err;
      const cams = await listCameras();
      const front = cams.filter((c) => FRONT_RE.test(c.label));
      for (const c of front) {
        try { return await runWithRetry(elId, c.id, onCode); } catch { /* lanjut */ }
      }
      try {
        return await runWithRetry(elId, { facingMode: 'user' }, onCode);
      } catch {
        if (cams.length) return await runWithRetry(elId, cams[0].id, onCode);
        throw err;
      }
    }
  }

  // Default: KAMERA BELAKANG (prioritaskan belakang sebelum fallback ke kamera lain).
  try {
    return await runWithRetry(elId, { facingMode: { exact: 'environment' } }, onCode);
  } catch (err) {
    if (isPermissionDenied(err)) throw err;
    const cams = await listCameras();
    // Di Android, kamera utama belakang berlabel back/rear/environment.
    const rear = cams.filter((c) => REAR_RE.test(c.label));
    for (const c of rear) {
      try { return await runWithRetry(elId, c.id, onCode); } catch { /* coba lensa belakang lain */ }
    }
    try {
      const info = await runWithRetry(elId, { facingMode: 'environment' }, onCode);
      return info.facingMode === 'user' ? { ...info, usedFallback: true } : info;
    } catch { /* lanjut cek kamera lain jika memang tidak ada kamera belakang */ }
    for (const c of cams) {
      if (rear.includes(c)) continue;
      try {
        const info = await runWithRetry(elId, c.id, onCode);
        return { ...info, usedFallback: true };
      } catch { /* lanjut */ }
    }
    throw err;
  }
}

export async function setTorch(elId, on) {
  const track = getActiveTrack(elId);
  if (!track) return false;
  try {
    await track.applyConstraints({ advanced: [{ torch: !!on }] });
    return true;
  } catch {
    return false;
  }
}

/** Pindai QR dari file gambar/foto (aman dipakai meski kamera live tidak tersedia). */
export async function scanImageFile(file) {
  await loadLib();
  if (isScanning()) await stopScan();
  const { Html5Qrcode, Html5QrcodeSupportedFormats } = globalThis;
  const hostId = 'qr-file-tmp';
  let host = document.getElementById(hostId);
  if (!host) {
    host = document.createElement('div');
    host.id = hostId;
    host.hidden = true;
    document.body.appendChild(host);
  }
  const scanner = new Html5Qrcode(hostId, {
    verbose: false,
    formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
  });
  try {
    return await scanner.scanFile(file, false);
  } finally {
    try { scanner.clear(); } catch { /* abaikan */ }
  }
}

export async function stopScan() {
  if (!inst) return;
  const i = inst;
  inst = null;
  try {
    if (i.isScanning) await i.stop();
    i.clear();
  } catch {
    /* sudah berhenti */
  }
}

export const isScanning = () => !!inst;
