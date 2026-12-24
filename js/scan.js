// Pemindai QR langsung lewat getUserMedia + <video> (kompatibel iPhone Safari/iOS, Android, laptop)
// memakai BarcodeDetector native bila tersedia atau jsQR sebagai decoder universal.

let jsqrPromise = null;
function loadJsQR() {
  if (typeof globalThis.jsQR === 'function') return Promise.resolve(globalThis.jsQR);
  jsqrPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'vendor/jsqr.min.js';
    s.onload = () => resolve(globalThis.jsQR);
    s.onerror = () => { jsqrPromise = null; reject(new Error('Pustaka pembaca QR gagal dimuat.')); };
    document.head.appendChild(s);
  });
  return jsqrPromise;
}

let barcodeDetectorPromise = null;
function getBarcodeDetector() {
  if (barcodeDetectorPromise) return barcodeDetectorPromise;
  barcodeDetectorPromise = (async () => {
    if (!('BarcodeDetector' in globalThis)) return null;
    try {
      const fmts = await globalThis.BarcodeDetector.getSupportedFormats?.();
      if (Array.isArray(fmts) && !fmts.includes('qr_code')) return null;
      return new globalThis.BarcodeDetector({ formats: ['qr_code'] });
    } catch {
      return null;
    }
  })();
  return barcodeDetectorPromise;
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const REAR_RE = /back|rear|belakang|environment|traseira|arrière|trasera/i;
const FRONT_RE = /front|user|depan|selfie|facetime/i;

let session = null; // { stream, video, timer, track, hostId, stopCallback }

export function cameraSupport() {
  if (!globalThis.isSecureContext) {
    return { ok: false, msg: 'Kamera hanya bisa dipakai lewat alamat HTTPS atau localhost. Buka situs ini dari alamat https:// (GitHub Pages) atau http://localhost.' };
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return { ok: false, msg: 'Browser ini tidak mendukung akses kamera langsung. Buka link ini di Safari atau Chrome HP, atau pakai tombol Scan foto QR.' };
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

function isConstraintError(e) {
  const name = e?.name || '';
  const msg = String(e?.message || e || '');
  return name === 'OverconstrainedError' || name === 'NotFoundError' || /OverconstrainedError|NotFoundError|constraint|not found|requested device/i.test(msg);
}

export function explainCameraError(e) {
  const name = e?.name || '';
  const msg = String(e?.message || e || '');
  if (isPermissionDenied(e)) {
    return 'Izin kamera ditolak/dibatalkan. Di iPhone Safari: ketuk tombol "AA" atau ikon gembok di address bar -> Pengaturan Situs Web -> Kamera -> Izinkan, lalu coba lagi.';
  }
  if (name === 'NotFoundError' || /NotFoundError|no camera|not found|requested device/i.test(msg)) {
    return 'Kamera tidak ditemukan di perangkat ini. Anda tetap bisa memakai Scan foto QR atau input kode manual.';
  }
  if (isHardwareBusy(e)) {
    return 'Kamera sedang dipakai aplikasi lain atau masih dalam proses pindah lensa. Tunggu 1 detik lalu tekan Nyalakan kamera lagi.';
  }
  if (name === 'OverconstrainedError' || /OverconstrainedError|constraint/i.test(msg)) {
    return 'Kamera/lensa yang dipilih tidak didukung perangkat ini. Coba ganti ke kamera depan atau pilih lensa lain.';
  }
  if (/not supported|secure context|insecure/i.test(msg)) {
    return 'Browser ini tidak mendukung kamera di halaman ini. Buka lewat Safari/Chrome HP, atau pakai Scan foto QR.';
  }
  return `Kamera tidak bisa dinyalakan (${name || 'Error'}): ${msg || 'penyebab tidak diketahui'}.`;
}

export async function listCameras() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all
      .filter((d) => d.kind === 'videoinput')
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Kamera ${i + 1}` }));
  } catch {
    return [];
  }
}

function getActiveTrack() {
  return session?.track ?? null;
}

async function acquireStream(videoConstraint) {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: false, video: videoConstraint });
  } catch (err) {
    if (isPermissionDenied(err)) throw err;
    if (isHardwareBusy(err)) {
      await delay(380);
      return await navigator.mediaDevices.getUserMedia({ audio: false, video: videoConstraint });
    }
    throw err;
  }
}

async function openPreferredStream(target) {
  if (target?.mode === 'device' && target.deviceId) {
    return { stream: await acquireStream({ deviceId: { exact: target.deviceId } }), usedFallback: false };
  }

  if (target?.mode === 'front') {
    try {
      return { stream: await acquireStream({ facingMode: { exact: 'user' } }), usedFallback: false };
    } catch (err) {
      if (isPermissionDenied(err)) throw err;
      const cams = await listCameras();
      const front = cams.filter((c) => FRONT_RE.test(c.label));
      for (const c of front) {
        try { return { stream: await acquireStream({ deviceId: { exact: c.id } }), usedFallback: false }; } catch { /* lanjut */ }
      }
      try {
        return { stream: await acquireStream({ facingMode: 'user' }), usedFallback: false };
      } catch {
        if (cams.length) return { stream: await acquireStream({ deviceId: { exact: cams[0].id } }), usedFallback: false };
        throw err;
      }
    }
  }

  // Default: KAMERA BELAKANG. Constraint sederhana agar paling kompatibel di Safari iOS & Android.
  try {
    return { stream: await acquireStream({ facingMode: { exact: 'environment' } }), usedFallback: false };
  } catch (err) {
    if (isPermissionDenied(err)) throw err;
    const cams = await listCameras();
    const rear = cams.filter((c) => REAR_RE.test(c.label));
    for (const c of rear) {
      try { return { stream: await acquireStream({ deviceId: { exact: c.id } }), usedFallback: false }; } catch { /* lanjut */ }
    }
    try {
      const stream = await acquireStream({ facingMode: 'environment' });
      const fm = stream.getVideoTracks()[0]?.getSettings?.().facingMode;
      return { stream, usedFallback: fm === 'user' };
    } catch { /* perangkat mungkin tidak punya kamera belakang, mis. laptop */ }
    for (const c of cams) {
      if (rear.includes(c) || !c.id) continue;
      try {
        return { stream: await acquireStream({ deviceId: { exact: c.id } }), usedFallback: true };
      } catch { /* lanjut */ }
    }
    if (!cams.length) throw err;
    return { stream: await acquireStream(true), usedFallback: true };
  }
}

function waitVideoReady(video, timeoutMs = 2000) {
  if (video.readyState >= 2 && video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      video.removeEventListener('loadeddata', done);
      video.removeEventListener('playing', done);
      resolve();
    };
    const t = setTimeout(done, timeoutMs);
    video.addEventListener('loadeddata', done, { once: true });
    video.addEventListener('playing', done, { once: true });
  });
}

function startDecodeLoop(video, onCode) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let busy = false;
  let stopped = false;

  const tick = async () => {
    if (stopped || !session || session.video !== video) return;
    if (!busy && !video.paused && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      busy = true;
      try {
        const detector = await getBarcodeDetector();
        if (detector) {
          const hits = await detector.detect(video);
          const hit = hits.find((h) => h.rawValue);
          if (hit) onCode(hit.rawValue);
        } else {
          const decode = await loadJsQR();
          const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
          const w = Math.max(1, Math.round(video.videoWidth * scale));
          const h = Math.max(1, Math.round(video.videoHeight * scale));
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          ctx.drawImage(video, 0, 0, w, h);
          const img = ctx.getImageData(0, 0, w, h);
          const res = decode(img.data, w, h, { inversionAttempts: 'attemptBoth' });
          if (res?.data) onCode(res.data);
        }
      } catch {
        /* abaikan error decode satu frame */
      } finally {
        busy = false;
      }
    }
    if (!stopped && session && session.video === video) {
      session.timer = setTimeout(tick, 110);
    }
  };
  session.timer = setTimeout(tick, 100);
  return () => { stopped = true; };
}

function isVideoBlack(video) {
  if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) return true;
  try {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, 16, 16);
    const d = ctx.getImageData(0, 0, 16, 16).data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] > 4 || d[i + 1] > 4 || d[i + 2] > 4) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Nyalakan kamera dan mulai membaca QR.
 * target: { mode: 'back' | 'front' | 'device', deviceId?: string }
 */
export async function startScan(elId, onCode, target = { mode: 'back' }, onEnded = null, onBlackFrame = null) {
  const host = document.getElementById(elId);
  if (!host) throw new Error('Area kamera tidak ditemukan.');
  await stopScan();

  const { stream, usedFallback } = await openPreferredStream(target);
  const track = stream.getVideoTracks()[0] ?? null;

  const video = document.createElement('video');
  // Pasang elemen ke DOM terlebih dahulu agar iOS WebKit tidak membekukan render video.
  host.replaceChildren(video);
  video.setAttribute('playsinline', '');
  video.setAttribute('autoplay', '');
  video.setAttribute('muted', '');
  video.playsInline = true;
  video.autoplay = true;
  video.muted = true;
  video.srcObject = stream;

  const cur = { stream, video, track, timer: null, blackTimer: null, hostId: elId, stopLoop: null };
  session = cur;

  try {
    await video.play();
    await waitVideoReady(video);
  } catch (err) {
    if (session === cur) await stopScan();
    throw err;
  }
  if (session !== cur) {
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }

  if (video.videoWidth > 0 && video.videoHeight > 0) {
    video.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
  }

  // Mulai muat jsQR & detector di latar belakang jika belum termuat
  getBarcodeDetector();
  loadJsQR().catch(() => {});

  const settings = track?.getSettings?.() ?? {};
  const caps = track?.getCapabilities?.() ?? {};
  if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
    track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
  }

  if (track) {
    track.addEventListener('ended', () => {
      if (session === cur) {
        stopScan();
        onEnded?.('Kamera berhenti (layar terkunci atau pindah aplikasi). Ketuk Nyalakan kamera untuk lanjut.');
      }
    }, { once: true });
  }

  if (onBlackFrame) {
    cur.blackTimer = setTimeout(() => {
      if (session === cur && isVideoBlack(video)) {
        onBlackFrame({ width: video.videoWidth, height: video.videoHeight });
      }
    }, 1400);
  }

  cur.stopLoop = startDecodeLoop(video, onCode);

  return {
    deviceId: settings.deviceId ?? null,
    label: track?.label || '',
    facingMode: settings.facingMode ?? null,
    hasTorch: !!caps.torch,
    usedFallback,
  };
}

export async function setTorch(_elId, on) {
  const track = getActiveTrack();
  if (!track) return false;
  try {
    await track.applyConstraints({ advanced: [{ torch: !!on }] });
    return true;
  } catch {
    return false;
  }
}

/** Pindai QR dari file foto/gambar (aman di iPhone, Android, maupun PC tanpa kamera). */
export async function scanImageFile(file) {
  if (isScanning()) await stopScan();
  const [detector, decode] = await Promise.all([getBarcodeDetector(), loadJsQR()]);

  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Gambar tidak dapat dibuka.'));
      i.src = imgUrl;
    });

    // Kecilkan foto kamera 12MP iPhone agar muat memori canvas iOS & terbaca cepat.
    const maxDim = 1200;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);

    if (detector) {
      try {
        const hits = await detector.detect(canvas);
        const hit = hits.find((x) => x.rawValue);
        if (hit) return hit.rawValue;
      } catch { /* fallback ke jsQR */ }
    }

    const data = ctx.getImageData(0, 0, w, h);
    const res = decode(data.data, w, h, { inversionAttempts: 'attemptBoth' });
    if (res?.data) return res.data;
    throw new Error('QR tidak ditemukan pada gambar.');
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

export async function stopScan() {
  const cur = session;
  if (!cur) return;
  session = null;
  cur.stopLoop?.();
  if (cur.timer) clearTimeout(cur.timer);
  if (cur.blackTimer) clearTimeout(cur.blackTimer);
  try {
    cur.stream.getTracks().forEach((t) => t.stop());
  } catch { /* abaikan */ }
  try {
    cur.video.srcObject = null;
    cur.video.remove();
  } catch { /* abaikan */ }
}

export const isScanning = () => !!session;
