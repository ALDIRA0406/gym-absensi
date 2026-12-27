// Penyimpanan data & sinkronisasi otomatis.
// - Saat terhubung ke backend PHP+MySQL (mode online resmi): membaca/menulis langsung ke server,
//   sinkron otomatis tiap 4 detik antar semua perangkat, plus antrean offline bila internet putus.
// - Saat dijalankan tanpa backend (node serve.mjs / unit test): berjalan di mode lokal (localStorage).

import { uid, randomToken } from './util.js';

const KEY = 'gymabsensi.v1';
const CACHE_KEY = 'gymabsensi.cache';
const USER_HINT_KEY = 'gymabsensi.userHint';
const QUEUE_KEY = 'gymabsensi.offlineQueue';
const THEME_KEY = 'gymabsensi.theme';

export const STORAGE_MODE = {
  id: 'local',
  label: 'Mode lokal: data tersimpan di browser ini saja',
  online: false,
  dbConfigured: false,
  dbReady: false,
  hasOwner: false,
  user: null,
  rev: 0,
  lastSyncAt: null,
  syncError: null,
  queueCount: 0,
};

const memoryFallback = (() => {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, x) => map.set(k, String(x)),
    removeItem: (k) => map.delete(k),
  };
})();
const ls = () => {
  try {
    return globalThis.localStorage ?? memoryFallback;
  } catch {
    return memoryFallback;
  }
};

export const DEFAULT_PLANS = [
  { id: 'p-harian', name: 'Harian', days: 1, price: null },
  { id: 'p-mingguan', name: 'Mingguan', days: 7, price: null },
  { id: 'p-bulanan', name: 'Bulanan', days: 30, price: null },
  { id: 'p-3bulan', name: '3 Bulan', days: 90, price: null },
  { id: 'p-6bulan', name: '6 Bulan', days: 180, price: null },
  { id: 'p-tahunan', name: 'Tahunan', days: 365, price: null },
];

export const loadTheme = () => {
  try {
    const t = ls().getItem(THEME_KEY);
    if (t === 'dark' || t === 'light') return t;
    const old = JSON.parse(ls().getItem(KEY) || '{}');
    if (old?.settings?.theme === 'dark') return 'dark';
  } catch { /* abaikan */ }
  return 'light';
};

export const saveTheme = (theme) => {
  try { ls().setItem(THEME_KEY, theme === 'dark' ? 'dark' : 'light'); } catch { /* abaikan */ }
  if (db) db.settings.theme = theme === 'dark' ? 'dark' : 'light';
};

export const defaultDb = () => ({
  version: 1,
  settings: {
    gymName: 'Vano Gym',
    openTime: '06:00',
    closeTime: '22:00',
    capacity: 50,
    debounceSec: 60,
    forgetHours: 4,
    staffName: 'Petugas',
    theme: loadTheme(),
  },
  plans: DEFAULT_PLANS.map((p) => ({ ...p })),
  products: [],
  members: [],
  sessions: [],
  denied: [],
  payments: [],
  sales: [],
  expenses: [],
  audit: [],
  users: [],
  seq: 0,
});

let db = null;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

export function load() {
  try {
    const raw = ls().getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      db = { ...defaultDb(), ...parsed, settings: { ...defaultDb().settings, ...(parsed.settings || {}), theme: loadTheme() } };
      return db;
    }
  } catch (e) {
    console.error('Gagal membaca data tersimpan:', e);
  }
  db = defaultDb();
  return db;
}

export const getDb = () => db ?? load();

export function save() {
  if (STORAGE_MODE.online) return; // Pada mode online, penulisan dilakukan lewat API server.
  try {
    ls().setItem(KEY, JSON.stringify(db));
  } catch (e) {
    console.error('Gagal menyimpan:', e);
    throw new Error('Penyimpanan penuh atau diblokir browser. Unduh cadangan data lalu kosongkan data lama.');
  }
  notify();
}

export const onChange = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function replaceAll(newDb) {
  db = { ...defaultDb(), ...newDb, settings: { ...defaultDb().settings, ...(newDb.settings || {}) } };
  save();
}

export function resetAll() {
  db = defaultDb();
  save();
}

export function nextMemberCode() {
  const d = getDb();
  d.seq += 1;
  return `GYM-${String(d.seq).padStart(4, '0')}`;
}

export function newMember(fields) {
  const d = getDb();
  const m = {
    id: uid(),
    code: nextMemberCode(),
    token: randomToken(20),
    name: '',
    phone: '',
    gender: '',
    planId: null,
    start: null,
    end: null,
    startAt: null,
    endAt: null,
    status: 'active',
    note: '',
    photo: null,
    createdAt: new Date().toISOString(),
    ...fields,
  };
  d.members.push(m);
  return m;
}

export const findMemberById = (id) => getDb().members.find((m) => m.id === id);
export const findPlan = (id) => getDb().plans.find((p) => p.id === id);
export const findProduct = (id) => (getDb().products || []).find((p) => p.id === id);

export function addAudit(action, detail) {
  const d = getDb();
  d.audit.push({ id: uid(), at: new Date().toISOString(), staff: d.settings.staffName, action, detail });
}

export function recordPaymentLocal({ memberId, planId = null, planName = '', amount = 0, method = 'Tunai', kind = 'manual', note = '', paidAt = null }) {
  const d = getDb();
  d.payments ??= [];
  const p = {
    id: uid(),
    memberId,
    planId,
    planName: planName || findPlan(planId)?.name || 'Keanggotaan',
    amount: Math.max(0, Number(amount) || 0),
    method: method || 'Tunai',
    kind: kind || 'manual',
    note: note || '',
    staff: d.settings.staffName,
    paidAt: paidAt || new Date().toISOString(),
  };
  d.payments.push(p);
  const m = findMemberById(memberId);
  addAudit('Catat bayar', `${m?.code ?? '?'} ${m?.name ?? ''} — Rp ${p.amount.toLocaleString('id-ID')} (${p.method})`);
  save();
  return p;
}

export function deletePaymentLocal(paymentId) {
  const d = getDb();
  d.payments ??= [];
  const p = d.payments.find((x) => x.id === paymentId);
  if (!p) return;
  d.payments = d.payments.filter((x) => x.id !== paymentId);
  const m = findMemberById(p.memberId);
  addAudit('Hapus pembayaran', `${m?.code ?? '?'} ${m?.name ?? ''} — Rp ${Number(p.amount || 0).toLocaleString('id-ID')}`);
  save();
}

export function deleteMemberLocal(memberId) {
  const d = getDb();
  const m = findMemberById(memberId);
  if (!m) return;
  d.members = d.members.filter((x) => x.id !== memberId);
  d.sessions = d.sessions.filter((x) => x.memberId !== memberId);
  d.denied = d.denied.filter((x) => x.memberId !== memberId);
  d.payments = (d.payments || []).filter((x) => x.memberId !== memberId);
  addAudit('Hapus member', `${m.code} ${m.name}`);
  save();
}

export function rotateMemberQrLocal(memberId) {
  const m = findMemberById(memberId);
  if (!m) throw new Error('Member tidak ditemukan.');
  m.token = randomToken(20);
  addAudit('Ganti QR', `${m.code} ${m.name}`);
  save();
  return m.token;
}

export function removeDemo() {
  const d = getDb();
  const demoIds = new Set(d.members.filter((m) => m.demo).map((m) => m.id));
  d.members = d.members.filter((m) => !m.demo);
  d.sessions = d.sessions.filter((s) => !s.demo && !demoIds.has(s.memberId));
  d.denied = d.denied.filter((s) => !s.demo && !demoIds.has(s.memberId));
  d.payments = (d.payments || []).filter((p) => !p.demo && !demoIds.has(p.memberId));
  d.sales = (d.sales || []).filter((s) => !s.demo);
  d.expenses = (d.expenses || []).filter((e) => !e.demo);
  save();
}

export function saveProductsLocal(products) {
  const d = getDb();
  d.products = products.map((pr) => ({
    id: pr.id || `prod-${uid().slice(0, 8)}`,
    name: String(pr.name || '').trim(),
    price: Math.max(0, Number(pr.price) || 0),
    cost: Math.max(0, Number(pr.cost) || 0),
  }));
  addAudit('Ubah produk minuman', `${d.products.length} item disimpan`);
  save();
}

export function createSaleLocal({ items = [], method = 'Tunai', note = '', soldAt = null }) {
  const d = getDb();
  d.sales ??= [];
  if (!items.length) throw new Error('Pilih minimal 1 pesanan.');
  const built = items.map((it) => {
    const qty = Math.max(1, Math.min(999, Number(it.qty) || 1));
    const cat = it.category === 'visit' ? 'visit' : 'drink';
    const prod = cat === 'drink' && it.productId ? findProduct(it.productId) : null;
    const itemName = prod ? prod.name : (String(it.itemName || (cat === 'visit' ? 'Fisit / Visit Harian' : '')).trim() || 'Item');
    const unitPrice = prod ? Math.max(0, Number(prod.price) || 0) : Math.max(0, Number(it.unitPrice) || 0);
    const unitCost = prod ? Math.max(0, Number(prod.cost) || 0) : 0;
    return {
      id: uid(),
      productId: prod?.id || null,
      itemName,
      category: cat,
      qty,
      unitPrice,
      unitCost,
      subtotal: qty * unitPrice,
      costTotal: qty * unitCost,
    };
  });
  const totalAmount = built.reduce((s, x) => s + x.subtotal, 0);
  const totalCost = built.reduce((s, x) => s + x.costTotal, 0);
  const sale = {
    id: uid(),
    soldAt: soldAt || new Date().toISOString(),
    method: method || 'Tunai',
    totalAmount,
    totalCost,
    note: String(note || '').trim(),
    staff: d.settings.staffName,
    items: built,
  };
  d.sales.push(sale);
  const summary = built.map((x) => `${x.itemName} x${x.qty}`).join(', ');
  addAudit('Pesanan kasir', `${summary} — Rp ${totalAmount.toLocaleString('id-ID')} (${sale.method})`);
  save();
  return sale;
}

export function deleteSaleLocal(saleId) {
  const d = getDb();
  const s = (d.sales || []).find((x) => x.id === saleId);
  if (!s) return;
  d.sales = (d.sales || []).filter((x) => x.id !== saleId);
  addAudit('Hapus pesanan kasir', `Rp ${Number(s.totalAmount || 0).toLocaleString('id-ID')} (${s.method})`);
  save();
}

export function recordExpenseLocal({ title, amount = 0, note = '', spentAt = null }) {
  const d = getDb();
  d.expenses ??= [];
  const cleanTitle = String(title || '').trim();
  const amt = Math.max(0, Number(amount) || 0);
  if (!cleanTitle) throw new Error('Keterangan modal wajib diisi.');
  const exp = {
    id: uid(),
    spentAt: spentAt || new Date().toISOString(),
    title: cleanTitle,
    amount: amt,
    note: String(note || '').trim(),
    staff: d.settings.staffName,
  };
  d.expenses.push(exp);
  addAudit('Catat modal', `${cleanTitle} — Rp ${amt.toLocaleString('id-ID')}`);
  save();
  return exp;
}

export function deleteExpenseLocal(expenseId) {
  const d = getDb();
  const e = (d.expenses || []).find((x) => x.id === expenseId);
  if (!e) return;
  d.expenses = (d.expenses || []).filter((x) => x.id !== expenseId);
  addAudit('Hapus catatan modal', `${e.title} — Rp ${Number(e.amount || 0).toLocaleString('id-ID')}`);
  save();
}

/* ==================== Sinkronisasi Online (PHP + MySQL) ==================== */

function readQueue() {
  try {
    const arr = JSON.parse(ls().getItem(QUEUE_KEY) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeQueue(arr) {
  try { ls().setItem(QUEUE_KEY, JSON.stringify(arr)); } catch { /* abaikan */ }
  STORAGE_MODE.queueCount = arr.length;
}

function saveUserHint(user) {
  try {
    if (user && user.name) {
      ls().setItem(USER_HINT_KEY, JSON.stringify({
        id: user.id ?? null,
        name: user.name,
        email: user.email || '',
        role: user.role || 'staff',
      }));
    } else {
      ls().removeItem(USER_HINT_KEY);
    }
  } catch { /* abaikan */ }
}

function saveCacheSafely(dbObj) {
  try {
    ls().setItem(CACHE_KEY, JSON.stringify(dbObj));
  } catch {
    // Jika foto base64 member memenuhi kuota ~5MB browser, tetap simpan cache inti tanpa foto agar startup instan tetap jalan.
    try {
      const slim = { ...dbObj, members: (dbObj.members || []).map((m) => ({ ...m, photo: null })) };
      ls().setItem(CACHE_KEY, JSON.stringify(slim));
    } catch { /* abaikan */ }
  }
}

function hydrateSnapshot(snap, user = null) {
  if (!snap) return;
  if (user) STORAGE_MODE.user = user;
  const activeUser = STORAGE_MODE.user;
  if (STORAGE_MODE.online && activeUser) saveUserHint(activeUser);
  db = {
    ...defaultDb(),
    ...snap,
    settings: {
      ...defaultDb().settings,
      ...(snap.settings || {}),
      staffName: activeUser?.name || snap.settings?.staffName || 'Petugas',
      theme: loadTheme(),
    },
  };
  STORAGE_MODE.rev = Number(snap.rev || 0);
  STORAGE_MODE.lastSyncAt = new Date();
  STORAGE_MODE.syncError = null;
  saveCacheSafely(db);
  notify();
}

async function apiFetch(route, { method = 'GET', body = null, query = null, timeoutMs = 12000 } = {}) {
  const url = new URL('api/index.php', location.href);
  url.searchParams.set('route', route);
  if (query) Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, String(v)));
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl && timeoutMs > 0 ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  const opts = {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'X-Requested-With': 'fetch' },
    signal: ctrl?.signal,
  };
  if (body !== null) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url.toString(), opts);
  } catch (err) {
    if (err?.name === 'AbortError') throw new Error('Koneksi ke server lambat atau terputus. Coba lagi.');
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    const err = new Error('Server mengembalikan respons non-JSON.');
    err.nonJson = true;
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data?.error || `HTTP ${res.status}`);
    err.status = res.status;
    if (res.status === 401) {
      saveUserHint(null);
      if (STORAGE_MODE.user) {
        STORAGE_MODE.user = null;
        stopSyncLoop();
        notify();
      }
    }
    throw err;
  }
  return data;
}

let syncTimer = null;
let syncing = false;
let syncHooksBound = false;
let authEpoch = 0;

export async function flushOfflineQueue() {
  if (!STORAGE_MODE.online || !STORAGE_MODE.user) return 0;
  const q = readQueue();
  if (!q.length) return 0;
  let sent = 0;
  const rest = [...q];
  while (rest.length) {
    const item = rest[0];
    try {
      const res = await apiFetch('scan', { method: 'POST', body: { raw: item.raw, door: item.door, allowName: !!item.allowName } });
      rest.shift();
      writeQueue(rest);
      sent++;
      if (res.data) hydrateSnapshot(res.data);
    } catch (err) {
      if (err.status >= 400 && err.status < 500) {
        // Error validasi server -> buang item rusak agar tidak menyumbat antrean.
        rest.shift();
        writeQueue(rest);
      } else {
        throw err;
      }
    }
  }
  return sent;
}

export async function syncNow() {
  if (!STORAGE_MODE.online || !STORAGE_MODE.user || syncing) return;
  syncing = true;
  try {
    await flushOfflineQueue();
    const res = await apiFetch('sync', { query: { rev: STORAGE_MODE.rev } });
    if (!res.unchanged && res.data) {
      hydrateSnapshot(res.data, res.user);
    } else {
      STORAGE_MODE.lastSyncAt = new Date();
      STORAGE_MODE.syncError = null;
      notify();
    }
  } catch (err) {
    if (err.status !== 401) {
      STORAGE_MODE.syncError = err.message || 'Gagal sinkron';
      notify();
    }
  } finally {
    syncing = false;
  }
}

export function startSyncLoop() {
  stopSyncLoop();
  syncTimer = setInterval(() => {
    if (document.visibilityState === 'visible') syncNow();
  }, 4000);
  if (!syncHooksBound && typeof window !== 'undefined') {
    syncHooksBound = true;
    window.addEventListener('online', () => syncNow());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') syncNow();
    });
  }
}

export function stopSyncLoop() {
  if (syncTimer) {
    clearInterval(syncTimer);
    syncTimer = null;
  }
}

export function restoreCachedOnline() {
  if (typeof fetch !== 'function' || typeof location === 'undefined' || location.protocol === 'file:') return false;
  try {
    const rawUser = ls().getItem(USER_HINT_KEY);
    const rawCache = ls().getItem(CACHE_KEY);
    if (!rawUser || !rawCache) return false;
    const user = JSON.parse(rawUser);
    const snap = JSON.parse(rawCache);
    if (!user || !user.name || !snap || typeof snap !== 'object') return false;
    db = {
      ...defaultDb(),
      ...snap,
      settings: {
        ...defaultDb().settings,
        ...(snap.settings || {}),
        staffName: user.name || snap.settings?.staffName || 'Petugas',
        theme: loadTheme(),
      },
    };
    STORAGE_MODE.id = 'mysql';
    STORAGE_MODE.online = true;
    STORAGE_MODE.label = 'Online · Tersimpan di MySQL & sinkron otomatis';
    STORAGE_MODE.dbConfigured = true;
    STORAGE_MODE.dbReady = true;
    STORAGE_MODE.hasOwner = true;
    STORAGE_MODE.user = user;
    STORAGE_MODE.rev = Number(snap.rev || 0);
    STORAGE_MODE.queueCount = readQueue().length;
    return true;
  } catch {
    return false;
  }
}

export async function initStorage() {
  STORAGE_MODE.queueCount = readQueue().length;
  if (typeof fetch !== 'function' || typeof location === 'undefined' || location.protocol === 'file:') {
    load();
    return STORAGE_MODE;
  }
  const hasCachedSession = STORAGE_MODE.online && !!STORAGE_MODE.user;
  const startEpoch = authEpoch;
  try {
    let st = null;
    if (typeof window !== 'undefined' && window.__earlyAuthPromise) {
      const earlyPromise = window.__earlyAuthPromise;
      window.__earlyAuthPromise = null;
      const early = await earlyPromise;
      if (early && early.nonJson) {
        const err = new Error('Server mengembalikan respons non-JSON.');
        err.nonJson = true;
        throw err;
      }
      if (early && early.ok && early.data && typeof early.data.dbConfigured === 'boolean') {
        st = early.data;
      }
    }
    if (!st && authEpoch === startEpoch) {
      st = await apiFetch('auth_status', { timeoutMs: 8000 });
    }
    if (authEpoch !== startEpoch) return STORAGE_MODE;
    if (st && typeof st.dbConfigured === 'boolean') {
      const wasOnline = STORAGE_MODE.online;
      const prevConfigured = STORAGE_MODE.dbConfigured;
      const prevReady = STORAGE_MODE.dbReady;
      const prevOwner = STORAGE_MODE.hasOwner;
      STORAGE_MODE.id = 'mysql';
      STORAGE_MODE.online = true;
      STORAGE_MODE.label = 'Online · Tersimpan di MySQL & sinkron otomatis';
      STORAGE_MODE.dbConfigured = st.dbConfigured;
      STORAGE_MODE.dbReady = st.dbReady;
      STORAGE_MODE.hasOwner = !!st.hasOwner;
      STORAGE_MODE.user = st.user ?? null;
      saveUserHint(STORAGE_MODE.user);
      if (STORAGE_MODE.user) {
        try {
          const cached = ls().getItem(CACHE_KEY);
          if (cached) db = JSON.parse(cached);
        } catch { /* abaikan */ }
        if (st.data) {
          hydrateSnapshot(st.data, st.user);
        } else {
          const full = await apiFetch('state');
          if (authEpoch !== startEpoch) return STORAGE_MODE;
          hydrateSnapshot(full.data, full.user);
        }
        startSyncLoop();
        flushOfflineQueue().catch(() => {});
      } else {
        try { ls().removeItem(CACHE_KEY); } catch { /* abaikan */ }
        db = defaultDb();
        STORAGE_MODE.rev = 0;
        if (hasCachedSession || wasOnline !== STORAGE_MODE.online || prevConfigured !== STORAGE_MODE.dbConfigured || prevReady !== STORAGE_MODE.dbReady || prevOwner !== STORAGE_MODE.hasOwner) {
          notify();
        }
      }
      return STORAGE_MODE;
    }
  } catch (err) {
    if (authEpoch !== startEpoch) return STORAGE_MODE;
    // Jika masih ada cache sesi online valid & hanya gangguan jaringan sementara, pertahankan UI agar kasir tetap bisa scan offline.
    if (hasCachedSession && !err?.nonJson) {
      STORAGE_MODE.syncError = 'Offline · memakai cache lokal';
      startSyncLoop();
      notify();
      return STORAGE_MODE;
    }
    if (typeof location !== 'undefined' && location.hostname.endsWith('.infinityfreeapp.com') && !err?.nonJson) {
      STORAGE_MODE.syncError = err?.message || 'Koneksi ke server lambat';
      return STORAGE_MODE;
    }
    // Tidak ada backend PHP -> mode lokal (demo/test)
  }
  saveUserHint(null);
  STORAGE_MODE.online = false;
  STORAGE_MODE.user = null;
  load();
  if (hasCachedSession) notify();
  return STORAGE_MODE;
}

export async function setupOwner({ name, email, password, gymName }) {
  authEpoch += 1;
  if (typeof window !== 'undefined') window.__earlyAuthPromise = null;
  const res = await apiFetch('setup_owner', { method: 'POST', body: { name, email, password, gymName } });
  STORAGE_MODE.online = true;
  STORAGE_MODE.dbConfigured = true;
  STORAGE_MODE.dbReady = true;
  STORAGE_MODE.hasOwner = true;
  STORAGE_MODE.user = res.user;
  if (res.data) {
    hydrateSnapshot(res.data, res.user);
  } else {
    const full = await apiFetch('state');
    hydrateSnapshot(full.data, full.user);
  }
  startSyncLoop();
  return res.user;
}

export async function login({ email, password }) {
  authEpoch += 1;
  if (typeof window !== 'undefined') window.__earlyAuthPromise = null;
  const res = await apiFetch('login', { method: 'POST', body: { email, password } });
  STORAGE_MODE.online = true;
  STORAGE_MODE.dbConfigured = true;
  STORAGE_MODE.dbReady = true;
  STORAGE_MODE.hasOwner = true;
  STORAGE_MODE.user = res.user;
  if (res.data) {
    hydrateSnapshot(res.data, res.user);
  } else {
    const full = await apiFetch('state');
    hydrateSnapshot(full.data, full.user);
  }
  startSyncLoop();
  flushOfflineQueue().catch(() => {});
  return res.user;
}

export async function logout() {
  authEpoch += 1;
  stopSyncLoop();
  try { await apiFetch('logout', { method: 'POST', body: {} }); } catch { /* abaikan */ }
  saveUserHint(null);
  try { ls().removeItem(CACHE_KEY); } catch { /* abaikan */ }
  STORAGE_MODE.user = null;
  STORAGE_MODE.rev = 0;
  db = defaultDb();
  notify();
}

export async function scanRemote(raw, { door = 'Kamera HP', allowName = false } = {}) {
  try {
    const res = await apiFetch('scan', { method: 'POST', body: { raw, door, allowName } });
    if (res.data) hydrateSnapshot(res.data);
    const r = res.result;
    if (r.memberId) r.member = findMemberById(r.memberId) ?? null;
    if (r.type === 'in' || r.type === 'out') r.session = { in: r.inAt, out: r.outAt ?? null };
    if (r.lastTime) r.lastTime = new Date(r.lastTime);
    return r;
  } catch (err) {
    if (!err.status) {
      const q = readQueue();
      q.push({ raw, door, allowName, at: new Date().toISOString() });
      writeQueue(q);
      STORAGE_MODE.syncError = 'Offline';
      notify();
      return { type: 'queued', raw, door, queueCount: q.length };
    }
    throw err;
  }
}

export async function manualCheckoutRemote(sessionId, reason) {
  const res = await apiFetch('manual_checkout', { method: 'POST', body: { sessionId, reason } });
  if (res.data) hydrateSnapshot(res.data);
}

export async function saveMemberRemote(fields, existingId = '') {
  const res = await apiFetch('member_save', { method: 'POST', body: { ...fields, id: existingId } });
  if (res.data) hydrateSnapshot(res.data);
  return findMemberById(res.memberId);
}

export async function extendMemberRemote(memberId, planId, payment = null) {
  const res = await apiFetch('member_extend', { method: 'POST', body: { memberId, planId, ...(payment || {}) } });
  if (res.data) hydrateSnapshot(res.data);
  return res.endAt || res.end;
}

export async function deleteMemberRemote(memberId) {
  const res = await apiFetch('member_delete', { method: 'POST', body: { memberId } });
  if (res.data) hydrateSnapshot(res.data);
}

export async function rotateMemberQrRemote(memberId) {
  const res = await apiFetch('member_rotate_qr', { method: 'POST', body: { memberId } });
  if (res.data) hydrateSnapshot(res.data);
  return res.token;
}

export async function savePaymentRemote(payload) {
  const res = await apiFetch('payment_save', { method: 'POST', body: payload });
  if (res.data) hydrateSnapshot(res.data);
}

export async function deletePaymentRemote(paymentId) {
  const res = await apiFetch('payment_delete', { method: 'POST', body: { paymentId } });
  if (res.data) hydrateSnapshot(res.data);
}

export async function saveSettingsRemote(fields) {
  const res = await apiFetch('settings_save', { method: 'POST', body: fields });
  if (res.data) hydrateSnapshot(res.data);
}

export async function savePlansRemote(plans) {
  const res = await apiFetch('plans_save', { method: 'POST', body: { plans } });
  if (res.data) hydrateSnapshot(res.data);
}

export async function saveProductsRemote(products) {
  const res = await apiFetch('products_save', { method: 'POST', body: { products } });
  if (res.data) hydrateSnapshot(res.data);
}

export async function createSaleRemote(payload) {
  const res = await apiFetch('sale_create', { method: 'POST', body: payload });
  if (res.data) hydrateSnapshot(res.data);
  return res.saleId;
}

export async function deleteSaleRemote(saleId) {
  const res = await apiFetch('sale_delete', { method: 'POST', body: { saleId } });
  if (res.data) hydrateSnapshot(res.data);
}

export async function saveExpenseRemote(payload) {
  const res = await apiFetch('expense_save', { method: 'POST', body: payload });
  if (res.data) hydrateSnapshot(res.data);
  return res.expenseId;
}

export async function deleteExpenseRemote(expenseId) {
  const res = await apiFetch('expense_delete', { method: 'POST', body: { expenseId } });
  if (res.data) hydrateSnapshot(res.data);
}

export async function createStaffRemote(fields) {
  const res = await apiFetch('staff_create', { method: 'POST', body: fields });
  if (res.data) hydrateSnapshot(res.data);
}

export async function toggleStaffRemote(userId) {
  const res = await apiFetch('staff_toggle', { method: 'POST', body: { userId } });
  if (res.data) hydrateSnapshot(res.data);
}

export async function resetStaffPasswordRemote(userId, newPassword) {
  const res = await apiFetch('staff_reset_password', { method: 'POST', body: { userId, newPassword } });
  if (res.data) hydrateSnapshot(res.data);
}

export async function changePasswordRemote(currentPassword, newPassword) {
  await apiFetch('password_change', { method: 'POST', body: { currentPassword, newPassword } });
}

export async function verifyPasswordRemote(password) {
  await apiFetch('verify_password', { method: 'POST', body: { password } });
}

export async function seedDemoRemote(payload) {
  const res = await apiFetch('demo_seed', { method: 'POST', body: payload });
  if (res.data) hydrateSnapshot(res.data);
}

export async function clearDemoRemote() {
  const res = await apiFetch('demo_clear', { method: 'POST', body: {} });
  if (res.data) hydrateSnapshot(res.data);
}

export async function importBackupRemote(snapshot) {
  const res = await apiFetch('import_json', { method: 'POST', body: { snapshot } });
  if (res.data) hydrateSnapshot(res.data);
}

export function getLocalLegacySnapshot() {
  try {
    const raw = ls().getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (Array.isArray(p?.members) && p.members.length > 0) return p;
  } catch { /* abaikan */ }
  return null;
}
