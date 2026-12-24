// Data demo (berlabel DEMO, bisa dihapus). Dipakai untuk mencoba laporan dan Excel sebelum data nyata ada.

import { getDb, save, newMember, DEFAULT_PLANS } from './store.js';
import { uid, randomToken, dateKey, addDays, startOfDay, atTime, toLocalIso } from './util.js';

// Pengacak deterministik agar hasil demo konsisten.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hasDemo() {
  const d = getDb();
  return d.members.some((m) => m.demo) || d.sessions.some((s) => s.demo);
}

export function buildDemoData(settings, now = new Date(), createMemberFn = null) {
  const rand = rng(20261224);
  const today = startOfDay(now);
  const { openTime, closeTime } = settings;

  const specs = [
    { plan: 'p-3bulan', startAgo: 40, freq: 0.8 },
    { plan: 'p-bulanan', startAgo: 20, freq: 0.7 },
    { plan: 'p-bulanan', startAgo: 25, freq: 0.5 },
    { plan: 'p-6bulan', startAgo: 60, freq: 0.9 },
    { plan: 'p-tahunan', startAgo: 90, freq: 0.6 },
    { plan: 'p-bulanan', startAgo: 28, freq: 0.4 },
    { plan: 'p-bulanan', startAgo: 45, freq: 0.5 },
    { plan: 'p-3bulan', startAgo: 10, freq: 0.75 },
    { plan: 'p-bulanan', startAgo: 12, freq: 0.3, status: 'blacklist' },
    { plan: 'p-mingguan', startAgo: 3, freq: 0.9 },
  ];

  const members = specs.map((sp, i) => {
    const plan = DEFAULT_PLANS.find((p) => p.id === sp.plan);
    const start = addDays(today, -sp.startAgo);
    const created = atTime(start, '09:00');
    const endAtDt = new Date(created.getTime() + plan.days * 86400000);
    const fields = {
      id: uid(),
      token: randomToken(20),
      name: `Member Demo ${String(i + 1).padStart(2, '0')}`,
      phone: '',
      gender: i % 2 ? 'Perempuan' : 'Laki-laki',
      planId: plan.id,
      start: dateKey(created),
      end: dateKey(endAtDt),
      startAt: toLocalIso(created),
      endAt: toLocalIso(endAtDt),
      status: sp.status ?? 'active',
      note: 'DATA DEMO',
      photo: null,
      createdAt: created.toISOString(),
      demo: true,
    };
    const m = createMemberFn ? createMemberFn(fields) : fields;
    m._freq = sp.freq;
    m._startAgo = sp.startAgo;
    return m;
  });

  const [oh, om] = openTime.split(':').map(Number);
  const [ch] = closeTime.split(':').map(Number);
  const sessions = [];
  for (const m of members) {
    const freq = m._freq;
    const startAgo = m._startAgo;
    delete m._freq;
    delete m._startAgo;
    if (m.status === 'blacklist') continue;
    for (let ago = Math.min(startAgo, 35); ago >= 0; ago--) {
      const day = addDays(today, -ago);
      if (dateKey(day) > m.end) continue;
      if (rand() > freq) continue;
      const peak = rand() < 0.5 ? 6 + rand() * 3 : 17 + rand() * 3;
      const inH = Math.min(Math.max(peak, oh + om / 60), ch - 1.5);
      const tin = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(inH), Math.floor((inH % 1) * 60), Math.floor(rand() * 60));
      const durMin = 40 + Math.floor(rand() * 80);
      const tout = new Date(tin.getTime() + durMin * 60000);
      if (ago === 0 && tin > now) continue;
      const s = { id: uid(), memberId: m.id, in: tin.toISOString(), out: null, outType: null, door: 'Kamera HP', staff: 'Demo', note: '', demo: true };
      if (ago === 0 && tout > now) {
        // masih di dalam
      } else if (rand() < 0.06) {
        s.out = atTime(day, closeTime).toISOString();
        s.outType = 'auto';
      } else {
        s.out = tout.toISOString();
        s.outType = 'scan';
      }
      sessions.push(s);
    }
  }
  sessions.sort((a, b) => new Date(a.in) - new Date(b.in));

  const expired = members[6];
  const black = members[8];
  const denied = [];
  for (let i = 0; i < 4; i++) {
    const day = addDays(today, -i * 3 - 1);
    denied.push({
      id: uid(), memberId: expired.id, raw: expired.token, at: atTime(day, '18:10').toISOString(),
      reason: 'Paket sudah berakhir', door: 'Kamera HP', demo: true,
    });
  }
  denied.push({
    id: uid(), memberId: black.id, raw: black.token, at: atTime(addDays(today, -2), '07:20').toISOString(),
    reason: 'Member di-blacklist', door: 'Kamera HP', demo: true,
  });
  denied.sort((a, b) => new Date(a.at) - new Date(b.at));

  const DEMO_PRICES = {
    'p-harian': 35000, 'p-mingguan': 125000, 'p-bulanan': 250000,
    'p-3bulan': 650000, 'p-6bulan': 1150000, 'p-tahunan': 2100000,
  };
  const METHODS = ['Tunai', 'QRIS', 'Transfer'];
  const payments = members.map((m, i) => {
    const pl = DEFAULT_PLANS.find((p) => p.id === m.planId);
    const amt = pl?.price ?? DEMO_PRICES[m.planId] ?? 250000;
    return {
      id: uid(),
      memberId: m.id,
      planId: m.planId,
      planName: pl?.name ?? 'Paket',
      amount: amt,
      method: METHODS[i % METHODS.length],
      kind: 'new',
      note: 'DATA DEMO',
      staff: 'Demo',
      paidAt: m.createdAt,
      demo: true,
    };
  });

  return { members, sessions, denied, payments };
}

export function seedDemo(now = new Date()) {
  const d = getDb();
  const { members, sessions, denied, payments } = buildDemoData(d.settings, now, (f) => newMember(f));
  d.sessions.push(...sessions);
  d.sessions.sort((a, b) => new Date(a.in) - new Date(b.in));
  d.denied.push(...denied);
  d.denied.sort((a, b) => new Date(a.at) - new Date(b.at));
  d.payments ??= [];
  d.payments.push(...payments);
  d.payments.sort((a, b) => new Date(a.paidAt) - new Date(b.paidAt));
  save();
  return members.length;
}
