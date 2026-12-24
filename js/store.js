// Penyimpanan data. Mode DEMO: localStorage di browser ini.
// Semua fungsi akses data dikumpulkan di sini supaya nanti bisa diganti ke database online
// (Firebase/Supabase) tanpa mengubah tampilan dan logika absensi.

import { uid, randomToken } from './util.js';

const KEY = 'gymabsensi.v1';

export const STORAGE_MODE = {
  id: 'local',
  label: 'Mode demo: data tersimpan di browser ini saja',
  online: false,
};

const memoryFallback = (() => {
  let v = null;
  return { getItem: () => v, setItem: (_k, x) => (v = x), removeItem: () => (v = null) };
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

export const defaultDb = () => ({
  version: 1,
  settings: {
    gymName: 'Nama Gym Anda',
    openTime: '06:00',
    closeTime: '22:00',
    capacity: 50,
    debounceSec: 60,
    forgetHours: 4,
    staffName: 'Petugas',
    theme: 'light',
  },
  plans: DEFAULT_PLANS.map((p) => ({ ...p })),
  members: [],
  sessions: [], // { id, memberId, in, out, outType: 'scan'|'auto'|'manual', door, staff, note, demo }
  denied: [], // { id, memberId, raw, at, reason, door, demo }
  audit: [], // { id, at, staff, action, detail }
  seq: 0,
});

let db = null;
const listeners = new Set();

export function load() {
  try {
    const raw = ls().getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      db = { ...defaultDb(), ...parsed, settings: { ...defaultDb().settings, ...(parsed.settings || {}) } };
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
  try {
    ls().setItem(KEY, JSON.stringify(db));
  } catch (e) {
    console.error('Gagal menyimpan:', e);
    throw new Error('Penyimpanan penuh atau diblokir browser. Unduh cadangan data lalu kosongkan data lama.');
  }
  listeners.forEach((fn) => fn());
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
    start: null, // 'YYYY-MM-DD'
    end: null,
    status: 'active', // active | frozen | blacklist | inactive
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

export function addAudit(action, detail) {
  const d = getDb();
  d.audit.push({ id: uid(), at: new Date().toISOString(), staff: d.settings.staffName, action, detail });
}

export function removeDemo() {
  const d = getDb();
  const demoIds = new Set(d.members.filter((m) => m.demo).map((m) => m.id));
  d.members = d.members.filter((m) => !m.demo);
  d.sessions = d.sessions.filter((s) => !s.demo && !demoIds.has(s.memberId));
  d.denied = d.denied.filter((s) => !s.demo && !demoIds.has(s.memberId));
  save();
}
