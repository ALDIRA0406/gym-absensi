// Pemindai QR lewat kamera HP/tablet/laptop (html5-qrcode, dimuat saat dibutuhkan).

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
    return { ok: false, msg: 'Browser ini tidak mendukung akses kamera. Pakai Chrome, Edge, Safari, atau Firefox versi terbaru.' };
  }
  return { ok: true };
}

export function explainCameraError(e) {
  const name = e?.name || '';
  const msg = String(e?.message || e || '');
  if (name === 'NotAllowedError' || /permission|denied/i.test(msg)) {
    return 'Izin kamera ditolak. Ketuk ikon gembok di address bar, izinkan Kamera untuk situs ini, lalu coba lagi.';
  }
  if (name === 'NotFoundError' || /no camera|not found|requested device/i.test(msg)) {
    return 'Kamera tidak ditemukan di perangkat ini. Pakai input kode manual di bawah.';
  }
  if (name === 'NotReadableError' || /in use|could not start/i.test(msg)) {
    return 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi itu lalu coba lagi.';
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

function waitVideoPlaying(elId, timeoutMs = 600) {
  const v = document.getElementById(elId)?.querySelector('video');
  if (!v || (!v.paused && v.readyState >= 2)) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { clearTimeout(t); v.removeEventListener('playing', done); resolve(); };
    const t = setTimeout(done, timeoutMs);
    v.addEventListener('playing', done, { once: true });
  });
}

export async function startScan(elId, onCode, deviceId = null) {
  await loadLib();
  await stopScan();
  const { Html5Qrcode, Html5QrcodeSupportedFormats } = globalThis;
  inst = new Html5Qrcode(elId, { verbose: false, formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE] });
  const config = {
    fps: 10,
    qrbox: (w, h) => {
      const s = Math.floor(Math.min(w, h) * 0.72);
      return { width: s, height: s };
    },
  };
  const source = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'environment' };
  await inst.start(source, config, (text) => onCode(text), () => {});
  await waitVideoPlaying(elId);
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
