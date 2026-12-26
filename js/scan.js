// Pemindai QR langsung lewat getUserMedia -> <canvas> preview & decoder (kompatibel iPhone Safari/WebKit, Android, laptop).
// Merender frame ke <canvas> agar tidak terkena bug layer <video> hitam di iOS WebKit.

let jsqrPromise = null;
function loadJsQR() {
  if (typeof globalThis.jsQR === 'function') return Promise.resolve(globalThis.jsQR);
  jsqrPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'vendor/jsqr.min.js?v=19';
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
const MULTI_RE = /dual|triple|ultra|tele|macro|ganda|tiga|lebar|wide/i;
const FRONT_RE = /front|user|depan|selfie|facetime/i;

let session = null; // { stream, video, canvas, track, raf, blackTimer, stopLoop }
let scanGen = 0;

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

/** Urutkan kamera belakang: lensa utama tunggal dulu sebelum dual/triple/wide. */
function sortedRearCameras(cams) {
  const rear = cams.filter((c) => REAR_RE.test(c.label));
  const single = rear.filter((c) => !MULTI_RE.test(c.label));
  const multi = rear.filter((c) => MULTI_RE.test(c.label));
  return [...single, ...multi];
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
    const rear = sortedRearCameras(cams);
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

function isCanvasBlack(canvas, ctx) {
  if (!canvas.width || !canvas.height) return true;
  try {
    const stepX = Math.max(1, Math.floor(canvas.width / 8));
    const stepY = Math.max(1, Math.floor(canvas.height / 8));
    for (let y = Math.floor(stepY / 2); y < canvas.height; y += stepY) {
      for (let x = Math.floor(stepX / 2); x < canvas.width; x += stepX) {
        const d = ctx.getImageData(x, y, 1, 1).data;
        if (d[0] > 4 || d[1] > 4 || d[2] > 4) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function mountStream(host, stream, onCode) {
  const track = stream.getVideoTracks()[0] ?? null;
  const video = document.createElement('video');
  video.setAttribute('playsinline', '');
  video.setAttribute('autoplay', '');
  video.setAttribute('muted', '');
  video.playsInline = true;
  video.autoplay = true;
  video.muted = true;
  // Video tetap di dalam #reader (terlihat oleh iOS WebKit agar frame tidak dijeda), tertutup oleh canvas preview.
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  host.replaceChildren(video, canvas);
  video.srcObject = stream;

  const cur = { stream, video, canvas, ctx, track, raf: 0, blackTimer: null, host, stopLoop: null, stopped: false };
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

  getBarcodeDetector();
  loadJsQR().catch(() => {});

  let lastDecodeAt = 0;
  let decoding = false;
  const renderAndScan = () => {
    if (cur.stopped || session !== cur) return;
    if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
      const w = Math.max(1, Math.round(video.videoWidth * scale));
      const h = Math.max(1, Math.round(video.videoHeight * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.drawImage(video, 0, 0, w, h);

      const now = performance.now();
      if (!decoding && now - lastDecodeAt >= 110) {
        lastDecodeAt = now;
        decoding = true;
        Promise.resolve()
          .then(async () => {
            const detector = await getBarcodeDetector();
            if (detector) {
              const hits = await detector.detect(canvas);
              const hit = hits.find((x) => x.rawValue);
              if (hit) { onCode(hit.rawValue); return; }
            }
            const decode = await loadJsQR();
            const img = ctx.getImageData(0, 0, w, h);
            const res = decode(img.data, w, h, { inversionAttempts: 'attemptBoth' });
            if (res?.data) onCode(res.data);
          })
          .catch(() => {})
          .finally(() => { decoding = false; });
      }
    }
    cur.raf = requestAnimationFrame(renderAndScan);
  };
  cur.raf = requestAnimationFrame(renderAndScan);
  cur.stopLoop = () => { cur.stopped = true; cancelAnimationFrame(cur.raf); };

  const settings = track?.getSettings?.() ?? {};
  const caps = track?.getCapabilities?.() ?? {};
  if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
    track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
  }

  return {
    cur,
    track,
    info: {
      deviceId: settings.deviceId ?? null,
      label: track?.label || '',
      facingMode: settings.facingMode ?? null,
      hasTorch: !!caps.torch,
    },
  };
}

/**
 * Nyalakan kamera dan mulai membaca QR.
 * target: { mode: 'back' | 'front' | 'device', deviceId?: string }
 */
export async function startScan(elId, onCode, target = { mode: 'back' }, onEnded = null, onBlackFrame = null, onAutoSwitch = null) {
  const host = document.getElementById(elId);
  if (!host) throw new Error('Area kamera tidak ditemukan.');
  await stopScan();
  const myGen = ++scanGen;

  const { stream, usedFallback } = await openPreferredStream(target);
  if (myGen !== scanGen) { stream.getTracks().forEach((t) => t.stop()); return null; }
  const mounted = await mountStream(host, stream, onCode);
  if (!mounted || myGen !== scanGen) return null;

  const { cur, track, info } = mounted;
  const attachEnd = (c, tr) => {
    if (!tr) return;
    tr.addEventListener('ended', () => {
      if (session === c) {
        stopScan();
        onEnded?.('Kamera berhenti (layar terkunci atau pindah aplikasi). Ketuk Nyalakan kamera untuk lanjut.');
      }
    }, { once: true });
  };
  attachEnd(cur, track);

  // Cek frame hitam: di beberapa iPhone, lensa "Back Dual Wide" bisa hitam sementara "Back Camera" normal.
  cur.blackTimer = setTimeout(async () => {
    if (myGen !== scanGen || session !== cur) return;
    if (!isCanvasBlack(cur.canvas, cur.ctx)) return;

    if (target?.mode === 'back' && !usedFallback) {
      const cams = await listCameras();
      const altRear = sortedRearCameras(cams).filter((c) => c.id && c.id !== info.deviceId);
      for (const alt of altRear) {
        if (myGen !== scanGen) return;
        try {
          await stopScan(false);
          const altStream = await acquireStream({ deviceId: { exact: alt.id } });
          if (myGen !== scanGen) { altStream.getTracks().forEach((t) => t.stop()); return; }
          const altMount = await mountStream(host, altStream, onCode);
          if (!altMount || myGen !== scanGen) return;
          attachEnd(altMount.cur, altMount.track);
          await delay(900);
          if (myGen === scanGen && session === altMount.cur && !isCanvasBlack(altMount.cur.canvas, altMount.cur.ctx)) {
            onAutoSwitch?.({ ...altMount.info, usedFallback: false });
            return;
          }
        } catch { /* coba lensa berikutnya */ }
      }
    }

    if (myGen === scanGen && session) {
      const active = session;
      onBlackFrame?.({
        width: active.video.videoWidth,
        height: active.video.videoHeight,
        label: active.track?.label || info.label,
      });
    }
  }, 1300);

  return { ...info, usedFallback };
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

export async function stopScan(bumpGen = true) {
  if (bumpGen) ++scanGen;
  const cur = session;
  if (!cur) return;
  session = null;
  cur.stopLoop?.();
  if (cur.blackTimer) clearTimeout(cur.blackTimer);
  try {
    cur.stream.getTracks().forEach((t) => t.stop());
  } catch { /* abaikan */ }
  try {
    cur.video.srcObject = null;
    cur.video.remove();
    cur.canvas.remove();
  } catch { /* abaikan */ }
}

export const isScanning = () => !!session;
