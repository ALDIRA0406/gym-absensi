// Pemindai QR lewat kamera HP/tablet/laptop atau foto gambar (html5-qrcode, dimuat saat dibutuhkan).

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

export function explainCameraError(e) {
  const name = e?.name || '';
  const msg = String(e?.message || e || '');
  if (isPermissionDenied(e)) {
    return 'Izin kamera ditolak/dibatalkan. Ketuk ikon gembok di address bar, izinkan Kamera untuk situs ini, lalu tekan Nyalakan kamera lagi.';
  }
  if (name === 'NotFoundError' || /NotFoundError|no camera|not found|requested device/i.test(msg)) {
    return 'Kamera tidak ditemukan di perangkat ini. Anda tetap bisa memakai tombol Scan foto QR atau input kode manual di bawah.';
  }
  if (name === 'NotReadableError' || /NotReadableError|in use|could not start|TrackStartError/i.test(msg)) {
    return 'Kamera sedang dipakai aplikasi lain atau tidak merespons. Tutup aplikasi kamera lain lalu coba lagi.';
  }
  if (name === 'OverconstrainedError' || /OverconstrainedError|constraint/i.test(msg)) {
    return 'Resolusi/kamera yang dipilih tidak didukung perangkat. Pilih kamera lain atau coba lagi.';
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

function waitVideoPlaying(elId, timeoutMs = 800) {
  const v = document.getElementById(elId)?.querySelector('video');
  if (!v || (!v.paused && v.readyState >= 2)) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { clearTimeout(t); v.removeEventListener('playing', done); resolve(); };
    const t = setTimeout(done, timeoutMs);
    v.addEventListener('playing', done, { once: true });
  });
}

function activeTrackInfo(elId) {
  const v = document.getElementById(elId)?.querySelector('video');
  const track = v?.srcObject?.getVideoTracks?.()[0];
  if (!track) return { deviceId: null, label: '' };
  return {
    deviceId: track.getSettings?.().deviceId ?? null,
    label: track.label || '',
  };
}

async function tryStart(elId, source, onCode) {
  const { Html5Qrcode, Html5QrcodeSupportedFormats } = globalThis;
  const qr = new Html5Qrcode(elId, {
    verbose: false,
    formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
    experimentalFeatures: { useBarCodeDetectorIfSupported: true },
  });
  inst = qr;
  try {
    // Scan seluruh frame (tanpa qrbox) agar QR dekat/agak miring/di pinggir tetap terbaca cepat.
    await qr.start(source, { fps: 15 }, (text) => onCode(text), () => {});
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

export async function startScan(elId, onCode, deviceId = null) {
  await loadLib();
  await stopScan();
  const primary = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'environment' };
  try {
    return await tryStart(elId, primary, onCode);
  } catch (err) {
    if (isPermissionDenied(err)) throw err;
    // Fallback jika facingMode/deviceId pilihan gagal (mis. laptop hanya ada webcam depan atau kamera spesifik dilepas).
    const cams = await listCameras();
    for (const c of cams) {
      if (c.id === deviceId) continue;
      try {
        return await tryStart(elId, c.id, onCode);
      } catch { /* coba kamera berikutnya */ }
    }
    if (deviceId) {
      try {
        return await tryStart(elId, { facingMode: 'environment' }, onCode);
      } catch { /* lanjut lempar error awal */ }
    }
    throw err;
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
