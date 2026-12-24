// Logika inti absensi: scan QR -> MASUK / KELUAR / DITOLAK, tutup otomatis, koreksi manual.

import { getDb, save, findMemberById, findPlan, addAudit } from './store.js';
import { uid, dateKey, parseDateKey, dayDiff, atTime, timeStr, fmtDate, monthKey, toMinutes, toLocalIso } from './util.js';

export const REASONS = {
  unknown: 'QR tidak dikenal',
  blacklist: 'Member di-blacklist',
  frozen: 'Keanggotaan sedang cuti',
  inactive: 'Member nonaktif',
  nopackage: 'Belum ada paket aktif',
  notstarted: 'Paket belum dimulai',
  expired: 'Paket sudah berakhir',
  closed: 'Di luar jam operasional',
  full: 'Kapasitas gym penuh',
};

/** Ambil kode dari isi QR / ketikan scanner. */
export function normalizeScan(raw) {
  let s = String(raw ?? '').trim();
  if (s.toUpperCase().startsWith('GYMQR:')) s = s.slice(6);
  return s.trim();
}

export function resolveMember(raw) {
  const s = normalizeScan(raw);
  if (!s) return null;
  const up = s.toUpperCase();
  return getDb().members.find((m) => m.token === up || m.code.toUpperCase() === up) ?? null;
}

export function findMembersByName(query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return [];
  const list = getDb().members;
  const exact = list.filter((m) => m.name.trim().toLowerCase() === q);
  if (exact.length) return exact;
  return list.filter((m) => m.name.toLowerCase().includes(q));
}

export const openSessionOf = (memberId) =>
  getDb().sessions.find((s) => s.memberId === memberId && !s.out) ?? null;

export const openSessions = () => getDb().sessions.filter((s) => !s.out);

function lastEventOf(memberId) {
  const arr = getDb().sessions;
  for (let i = arr.length - 1; i >= 0; i--) {
    const s = arr[i];
    if (s.memberId === memberId) {
      const t = s.out ? Math.max(new Date(s.in), new Date(s.out)) : new Date(s.in).getTime();
      return { time: t, type: s.out && new Date(s.out) >= new Date(s.in) ? 'out' : 'in', outType: s.outType };
    }
  }
  return null;
}

/** Status paket pada waktu tertentu (mendukung jam presisi `startAt`/`endAt` serta kompatibilitas data tanggal lama). */
export function membershipState(member, now = new Date()) {
  if (member.startAt && member.endAt) {
    const sTs = new Date(member.startAt).getTime();
    const eTs = new Date(member.endAt).getTime();
    if (!isNaN(sTs) && !isNaN(eTs)) {
      const nTs = now.getTime();
      const msLeft = eTs - nTs;
      const daysLeft = Math.floor(msLeft / 86400000);
      if (nTs < sTs) return { ok: false, code: 'notstarted', daysLeft, msLeft };
      if (nTs > eTs) return { ok: false, code: 'expired', daysLeft: Math.min(-1, daysLeft), msLeft };
      return { ok: true, daysLeft, msLeft };
    }
  }
  if (!member.end || !member.start) return { ok: false, code: 'nopackage', daysLeft: null, msLeft: null };
  const end = parseDateKey(member.end);
  const start = parseDateKey(member.start);
  if (dayDiff(now, start) > 0) return { ok: false, code: 'notstarted', daysLeft: dayDiff(now, end), msLeft: null };
  const daysLeft = dayDiff(now, end);
  if (daysLeft < 0) return { ok: false, code: 'expired', daysLeft, msLeft: null };
  return { ok: true, daysLeft, msLeft: null };
}

function logDenied(raw, member, reasonCode, door, now) {
  const d = getDb();
  const reason = REASONS[reasonCode];
  // Hindari baris ganda saat QR yang sama masih di depan kamera.
  const dupe = [...d.denied].reverse().find(
    (x) => x.raw === normalizeScan(raw) && x.reason === reason && now - new Date(x.at) < 15000
  );
  if (dupe) return dupe;
  const row = {
    id: uid(),
    memberId: member?.id ?? null,
    raw: normalizeScan(raw),
    at: now.toISOString(),
    reason,
    door,
  };
  d.denied.push(row);
  save();
  return row;
}

export function isWithinOpenHours(mins, openTime, closeTime) {
  const openMin = toMinutes(openTime);
  const closeMin = toMinutes(closeTime);
  if (openMin === closeMin) return true;
  if (openMin < closeMin) {
    if (closeMin === 1439) return mins >= openMin;
    return mins >= openMin && mins < closeMin;
  }
  return mins >= openMin || mins < closeMin;
}

/**
 * Proses satu scan.
 * @returns {{type:'in'|'out'|'denied'|'ignored', member?, session?, reason?, daysLeft?, warn?, durationMs?, visitNo?, lastType?, retrySec?}}
 */
export function processScan(raw, { door = 'Kamera HP', now = new Date(), allowName = false } = {}) {
  const d = getDb();
  const s = d.settings;
  let member = resolveMember(raw);
  if (!member && allowName) {
    const matches = findMembersByName(raw);
    if (matches.length === 1) member = matches[0];
    else if (matches.length > 1) return { type: 'ambiguous', query: String(raw).trim(), matches };
  }
  if (!member) {
    logDenied(raw, null, 'unknown', door, now);
    return { type: 'denied', reason: REASONS.unknown, raw: normalizeScan(raw) };
  }

  const open = openSessionOf(member.id);
  const last = lastEventOf(member.id);

  // Jeda anti-dobel: scan ulang terlalu cepat tidak dicatat.
  if (last && now.getTime() - last.time < s.debounceSec * 1000) {
    const retrySec = Math.ceil((s.debounceSec * 1000 - (now.getTime() - last.time)) / 1000);
    return { type: 'ignored', member, lastType: open ? 'in' : 'out', lastTime: new Date(last.time), retrySec };
  }

  // KELUAR selalu diizinkan, termasuk jika paket sudah berakhir.
  if (open) {
    open.out = now.toISOString();
    open.outType = 'scan';
    save();
    return {
      type: 'out',
      member,
      session: open,
      durationMs: now - new Date(open.in),
      state: membershipState(member, now),
    };
  }

  // MASUK: validasi.
  const deny = (code) => {
    logDenied(raw, member, code, door, now);
    return { type: 'denied', member, reason: REASONS[code], code, state: membershipState(member, now) };
  };
  if (member.status === 'blacklist') return deny('blacklist');
  if (member.status === 'frozen') return deny('frozen');
  if (member.status === 'inactive') return deny('inactive');
  const state = membershipState(member, now);
  if (!state.ok) return deny(state.code);
  const mins = now.getHours() * 60 + now.getMinutes();
  if (!isWithinOpenHours(mins, s.openTime, s.closeTime)) return deny('closed');
  if (openSessions().length >= s.capacity) return deny('full');

  const session = {
    id: uid(),
    memberId: member.id,
    in: now.toISOString(),
    out: null,
    outType: null,
    door,
    staff: s.staffName,
    note: '',
  };
  d.sessions.push(session);
  save();
  const visitNo = d.sessions.filter(
    (x) => x.memberId === member.id && monthKey(new Date(x.in)) === monthKey(now)
  ).length;
  return { type: 'in', member, session, state, daysLeft: state.daysLeft, msLeft: state.msLeft, warn: state.daysLeft <= 7, visitNo };
}

/** Tutup otomatis sesi yang lupa keluar. Mengembalikan jumlah sesi yang ditutup. */
export function autoCloseStale(now = new Date()) {
  const d = getDb();
  const s = d.settings;
  const openMin = toMinutes(s.openTime);
  const closeMin = toMinutes(s.closeTime);
  const is24h = openMin === closeMin || (openMin === 0 && closeMin === 1439);
  let n = 0;
  for (const ses of d.sessions) {
    if (ses.out) continue;
    const inAt = new Date(ses.in);
    let outAt = null;
    if (is24h) {
      const limit = new Date(inAt.getTime() + s.forgetHours * 3600 * 1000);
      if (now >= limit) outAt = limit;
    } else if (openMin < closeMin) {
      const closeAt = atTime(inAt, s.closeTime);
      if (inAt < closeAt) {
        if (now >= closeAt) outAt = closeAt;
      } else {
        // Masuk setelah jam tutup (misal koreksi): batasi dengan batas lupa-keluar.
        const limit = new Date(inAt.getTime() + s.forgetHours * 3600 * 1000);
        if (now >= limit) outAt = limit;
      }
    } else {
      // Jam tutup lewat tengah malam (misal 06:00 s.d. 00:00 atau 02:00)
      const openToday = atTime(inAt, s.openTime);
      const closeToday = atTime(inAt, s.closeTime);
      if (inAt >= openToday) {
        const closeNext = atTime(new Date(inAt.getFullYear(), inAt.getMonth(), inAt.getDate() + 1), s.closeTime);
        if (now >= closeNext) outAt = closeNext;
      } else if (inAt < closeToday) {
        if (now >= closeToday) outAt = closeToday;
      } else {
        const limit = new Date(inAt.getTime() + s.forgetHours * 3600 * 1000);
        if (now >= limit) outAt = limit;
      }
    }
    if (outAt) {
      ses.out = outAt.toISOString();
      ses.outType = 'auto';
      n++;
    }
  }
  if (n) save();
  return n;
}

/** Keluarkan member secara manual oleh staf (wajib alasan, tercatat di audit). */
export function manualCheckout(sessionId, reason, now = new Date()) {
  const d = getDb();
  const ses = d.sessions.find((x) => x.id === sessionId);
  if (!ses || ses.out) return null;
  ses.out = now.toISOString();
  ses.outType = 'manual';
  ses.note = reason;
  const m = findMemberById(ses.memberId);
  addAudit('Keluarkan manual', `${m?.code ?? '?'} ${m?.name ?? ''} — ${reason}`);
  save();
  return ses;
}

export function sessionDuration(ses) {
  if (!ses.out) return null;
  return new Date(ses.out) - new Date(ses.in);
}

export const OUT_LABEL = {
  scan: 'Scan QR',
  auto: 'Otomatis (tutup)',
  manual: 'Manual (staf)',
};

export function planName(member) {
  return findPlan(member.planId)?.name ?? '—';
}

/** Perpanjang paket: jika masih aktif lanjut tepat dari jam berakhirnya, jika tidak mulai detik ini (`days * 24 jam`). */
export function extendMembership(member, plan, now = new Date()) {
  const today = dateKey(now);
  const state = membershipState(member, now);
  if (state.ok && member.endAt) {
    const base = new Date(member.endAt);
    const nextEnd = new Date(base.getTime() + plan.days * 86400000);
    member.startAt ||= toLocalIso(parseDateKey(member.start || today));
    member.start ||= dateKey(new Date(member.startAt));
    member.endAt = toLocalIso(nextEnd);
    member.end = dateKey(nextEnd);
  } else if (state.ok && member.end) {
    const nextDay = new Date(parseDateKey(member.end));
    nextDay.setDate(nextDay.getDate() + 1);
    const end = parseDateKey(dateKey(nextDay));
    end.setDate(end.getDate() + plan.days - 1);
    member.end = dateKey(end);
  } else {
    const end = new Date(now.getTime() + plan.days * 86400000);
    member.startAt = toLocalIso(now);
    member.endAt = toLocalIso(end);
    member.start = today;
    member.end = dateKey(end);
  }
  member.planId = plan.id;
  if (member.status === 'inactive') member.status = 'active';
  const endLabel = member.endAt ? `${fmtDate(new Date(member.endAt))} ${timeStr(new Date(member.endAt), false)}` : fmtDate(parseDateKey(member.end));
  addAudit('Perpanjang paket', `${member.code} ${member.name} — ${plan.name} s.d. ${endLabel}`);
  save();
}

export { timeStr };
