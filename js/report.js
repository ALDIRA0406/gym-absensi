// Agregasi laporan: harian, mingguan, bulanan, tahunan. Dipakai oleh halaman Laporan dan ekspor Excel.

import { getDb } from './store.js';
import {
  DAYS, MONTHS, MONTHS_SHORT, startOfDay, startOfWeek, addDays, fmtDate, fmtDateLong, isoWeek, dateKey, pad,
} from './util.js';

/** Rentang periode. kind: 'day' | 'week' | 'month' | 'year'. to = batas atas eksklusif. */
export function periodRange(kind, anchor) {
  const a = startOfDay(anchor);
  if (kind === 'day') {
    return { kind, from: a, to: addDays(a, 1), label: fmtDateLong(a), prev: addDays(a, -1), next: addDays(a, 1) };
  }
  if (kind === 'week') {
    const from = startOfWeek(a);
    const to = addDays(from, 7);
    const { week, year } = isoWeek(from);
    return {
      kind, from, to,
      label: `Minggu ke-${week} ${year} (${fmtDate(from)} – ${fmtDate(addDays(to, -1))})`,
      prev: addDays(from, -7), next: addDays(from, 7),
    };
  }
  if (kind === 'month') {
    const from = new Date(a.getFullYear(), a.getMonth(), 1);
    const to = new Date(a.getFullYear(), a.getMonth() + 1, 1);
    return {
      kind, from, to, label: `${MONTHS[from.getMonth()]} ${from.getFullYear()}`,
      prev: new Date(a.getFullYear(), a.getMonth() - 1, 1), next: to,
    };
  }
  const from = new Date(a.getFullYear(), 0, 1);
  const to = new Date(a.getFullYear() + 1, 0, 1);
  return {
    kind: 'year', from, to, label: `Tahun ${from.getFullYear()}`,
    prev: new Date(a.getFullYear() - 1, 0, 1), next: to,
  };
}

export const inRange = (iso, from, to) => {
  const t = new Date(iso);
  return t >= from && t < to;
};

export const sessionsIn = (from, to) => getDb().sessions.filter((s) => inRange(s.in, from, to));
export const deniedIn = (from, to) => getDb().denied.filter((s) => inRange(s.at, from, to));
export const paymentsIn = (from, to) => (getDb().payments || []).filter((p) => inRange(p.paidAt, from, to));
export const salesIn = (from, to) => (getDb().sales || []).filter((s) => inRange(s.soldAt, from, to));
export const expensesIn = (from, to) => (getDb().expenses || []).filter((e) => inRange(e.spentAt, from, to));

/** Tentukan apakah pembayaran member termasuk kategori Fisit (paket harian/1 hari). */
export function isDailyPlanPayment(payment, plans = getDb().plans) {
  if (!payment) return false;
  const plan = payment.planId ? plans.find((p) => p.id === payment.planId) : null;
  if (plan) return Number(plan.days) === 1;
  if (payment.planId === 'p-harian') return true;
  return /^(1\s*hari|harian|visit|fisit)\b/i.test(String(payment.planName || '').trim());
}

/** Ringkas pendapatan (Fisit, Member/Perpanjang, Minuman), modal keluar, dan laba pada periode tertentu. */
export function summarizePeriodFinance({ payments = [], sales = [], expenses = [], plans = getDb().plans } = {}) {
  const byMethod = {};
  const addM = (m, amt) => {
    const k = m || 'Tunai';
    byMethod[k] = (byMethod[k] ?? 0) + amt;
  };

  let visitCount = 0, visitAmount = 0;
  let memberCount = 0, memberAmount = 0;
  for (const p of payments) {
    const amt = Number(p.amount) || 0;
    addM(p.method, amt);
    if (isDailyPlanPayment(p, plans)) {
      visitCount += 1;
      visitAmount += amt;
    } else {
      memberCount += 1;
      memberAmount += amt;
    }
  }

  let drinkQty = 0, drinkAmount = 0, drinkCost = 0;
  const byProduct = new Map();
  for (const sl of sales) {
    const items = Array.isArray(sl.items) ? sl.items : [];
    const saleAmt = Number(sl.totalAmount) || 0;
    addM(sl.method, saleAmt);
    for (const it of items) {
      const qty = Math.max(0, Number(it.qty) || 0);
      const sub = Number(it.subtotal) || 0;
      const cost = Number(it.costTotal) || 0;
      if (it.category === 'visit') {
        visitCount += qty;
        visitAmount += sub;
      } else {
        drinkQty += qty;
        drinkAmount += sub;
        drinkCost += cost;
        const name = String(it.itemName || 'Item').trim() || 'Item';
        const cur = byProduct.get(name) ?? { name, qty: 0, revenue: 0, cost: 0 };
        cur.qty += qty;
        cur.revenue += sub;
        cur.cost += cost;
        byProduct.set(name, cur);
      }
    }
  }

  const expenseAmount = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const totalRevenue = visitAmount + memberAmount + drinkAmount;
  const totalCost = drinkCost + expenseAmount;
  const netTotal = totalRevenue - totalCost;
  const productRecap = [...byProduct.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));

  return {
    visitCount, visitAmount,
    memberCount, memberAmount,
    drinkQty, drinkAmount, drinkCost,
    expenseAmount, totalRevenue, totalCost, netTotal,
    byMethod, productRecap,
  };
}

export function summarizePayments(payments) {
  const byMethod = {};
  let totalAmount = 0;
  for (const p of payments) {
    const amt = Number(p.amount) || 0;
    totalAmount += amt;
    const m = p.method || 'Tunai';
    byMethod[m] = (byMethod[m] ?? 0) + amt;
  }
  return { totalAmount, count: payments.length, byMethod };
}

/** Durasi hanya dihitung dari sesi yang selesai dengan scan/manual (bukan tutup otomatis). */
export const countableDuration = (s) =>
  s.out && s.outType !== 'auto' ? new Date(s.out) - new Date(s.in) : null;

export function peakInside(sessions, endCap = new Date()) {
  const ev = [];
  for (const s of sessions) {
    ev.push([new Date(s.in).getTime(), 1]);
    ev.push([(s.out ? new Date(s.out) : endCap).getTime(), -1]);
  }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, max = 0;
  for (const [, d] of ev) {
    cur += d;
    if (cur > max) max = cur;
  }
  return max;
}

export function summarize(sessions) {
  const durs = sessions.map(countableDuration).filter((x) => x != null);
  const hours = new Array(24).fill(0);
  for (const s of sessions) hours[new Date(s.in).getHours()]++;
  const max = Math.max(...hours);
  return {
    total: sessions.length,
    unique: new Set(sessions.map((s) => s.memberId)).size,
    avgMs: durs.length ? durs.reduce((a, b) => a + b, 0) / durs.length : null,
    totalMs: durs.reduce((a, b) => a + b, 0),
    durCount: durs.length,
    auto: sessions.filter((s) => s.outType === 'auto').length,
    stillInside: sessions.filter((s) => !s.out).length,
    peak: sessions.length ? peakInside(sessions) : 0,
    busiestHour: max > 0 ? hours.indexOf(max) : null,
    hours,
  };
}

/** Sebaran kunjungan menurut jenis periode. */
export function distribution(kind, range, sessions) {
  if (kind === 'day') {
    const arr = new Array(24).fill(0);
    for (const s of sessions) arr[new Date(s.in).getHours()]++;
    const items = arr.map((c, h) => ({ label: `${pad(h)}`, count: c, title: `${pad(h)}.00–${pad(h)}.59` }));
    // tampilkan jam operasional + jam yang ada data
    const { openTime, closeTime } = getDb().settings;
    const o = Number(openTime.split(':')[0]);
    const c = Number(closeTime.split(':')[0]);
    return items.filter((it, h) => (o === c ? true : o < c ? (h >= o && h <= c) : (h >= o || h <= c)) || it.count > 0);
  }
  if (kind === 'week' || kind === 'month') {
    const days = Math.round((range.to - range.from) / 86400000);
    const items = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(range.from, i);
      const key = dateKey(d);
      const count = sessions.filter((s) => dateKey(new Date(s.in)) === key).length;
      items.push({
        label: kind === 'week' ? DAYS[d.getDay()].slice(0, 3) : String(d.getDate()),
        count,
        title: fmtDateLong(d),
      });
    }
    return items;
  }
  const items = [];
  for (let m = 0; m < 12; m++) {
    const count = sessions.filter((s) => new Date(s.in).getMonth() === m).length;
    items.push({ label: MONTHS_SHORT[m], count, title: MONTHS[m] });
  }
  return items;
}

export const distributionQuestion = {
  day: 'Jam berapa gym paling ramai?',
  week: 'Hari apa gym paling ramai minggu ini?',
  month: 'Tanggal berapa gym paling ramai bulan ini?',
  year: 'Bulan apa gym paling ramai tahun ini?',
};

/** Rekap per member untuk sebuah rentang. */
export function memberRecap(sessions) {
  const d = getDb();
  const by = new Map();
  for (const s of sessions) {
    const r = by.get(s.memberId) ?? { visits: 0, ms: 0, last: null, days: new Set() };
    r.visits++;
    const du = countableDuration(s);
    if (du != null) r.ms += du;
    const t = new Date(s.in);
    if (!r.last || t > r.last) r.last = t;
    r.days.add(dateKey(t));
    by.set(s.memberId, r);
  }
  return d.members
    .map((m) => {
      const r = by.get(m.id);
      return { member: m, visits: r?.visits ?? 0, days: r?.days.size ?? 0, ms: r?.ms ?? 0, last: r?.last ?? null };
    })
    .sort((a, b) => b.visits - a.visits || a.member.name.localeCompare(b.member.name));
}

/** Hari berturut-turut sejak kunjungan terakhir (untuk follow-up). */
export function daysSinceLastVisit(memberId, now = new Date()) {
  const arr = getDb().sessions;
  for (let i = arr.length - 1; i >= 0; i--) {
    if (arr[i].memberId === memberId) {
      return Math.round((startOfDay(now) - startOfDay(new Date(arr[i].in))) / 86400000);
    }
  }
  return null;
}
