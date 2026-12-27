// Ekspor Excel (.xlsx) rapi: log detail + rekap harian, mingguan, bulanan, tahunan + rekap member + jam ramai.
// Total kunjungan di rekap memakai rumus (COUNTIFS) dari sheet "Log Kunjungan" agar selalu cocok dengan data mentah.

import { getDb, findPlan, findMemberById } from './store.js';
import {
  DAYS, MONTHS, startOfDay, addDays, dateKey, monthKey, weekKey, isoWeek, parseDateKey, fmtDate, pad, startOfWeek,
} from './util.js';
import { countableDuration, summarize, peakInside, isDailyPlanPayment } from './report.js';
import { OUT_LABEL } from './attendance.js';

const LOG = "'Log Kunjungan'";
const DENIED = "'Penolakan'";

const utcDate = (d) => new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
const frac = (d) => (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400;
const msFrac = (ms) => ms / 86400000;

function colLetter(n) {
  let s = '';
  let num = n;
  while (num > 0) {
    num--;
    s = String.fromCharCode(65 + (num % 26)) + s;
    num = Math.floor(num / 26);
  }
  return s;
}

let exceljsPromise = null;
export function loadExcelJS() {
  if (globalThis.ExcelJS) return Promise.resolve(globalThis.ExcelJS);
  exceljsPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'vendor/exceljs.min.js?v=19';
    s.onload = () => resolve(globalThis.ExcelJS);
    s.onerror = () => reject(new Error('Pustaka Excel gagal dimuat.'));
    document.head.appendChild(s);
  });
  return exceljsPromise;
}

const INK = 'FF2B2620';
const ACCENT = 'FFB8431B';
const ZEBRA = 'FFF4F1EC';

function styleHeader(ws, colCount, headerRow = 1) {
  const row = ws.getRow(headerRow);
  row.height = 26;
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Calibri', size: 11 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: INK } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = { bottom: { style: 'medium', color: { argb: ACCENT } } };
  }
  ws.views = [{ state: 'frozen', ySplit: headerRow }];
}

function finishSheet(ws, colCount, rowCount, { zebra = true } = {}) {
  styleHeader(ws, colCount, 1);
  const last = colLetter(colCount);
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: colCount } };
  if (zebra && rowCount > 0) {
    ws.addConditionalFormatting({
      ref: `A2:${last}${rowCount + 1}`,
      rules: [{ type: 'expression', formulae: ['MOD(ROW(),2)=0'], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: ZEBRA } } } }],
    });
  }
}

function defineCols(ws, cols) {
  ws.columns = cols.map((c) => ({ header: c.h, key: c.k, width: c.w, style: c.fmt ? { numFmt: c.fmt } : {} }));
}

const FMT = { date: 'dd/mm/yyyy', time: 'hh:mm:ss', dur: '[h]:mm', int: '0', rp: '#,##0' };

/** Bangun workbook untuk satu tahun. */
export async function buildWorkbook(year, now = new Date()) {
  const ExcelJS = await loadExcelJS();
  const db = getDb();
  const wb = new ExcelJS.Workbook();
  wb.creator = db.settings.gymName;
  wb.created = now;

  const from = new Date(year, 0, 1);
  const to = new Date(year + 1, 0, 1);
  const sessions = db.sessions
    .filter((s) => { const t = new Date(s.in); return t >= from && t < to; })
    .sort((a, b) => new Date(a.in) - new Date(b.in));
  const denied = db.denied
    .filter((s) => { const t = new Date(s.at); return t >= from && t < to; })
    .sort((a, b) => new Date(a.at) - new Date(b.at));
  const payments = (db.payments || [])
    .filter((p) => { const t = new Date(p.paidAt); return t >= from && t < to; })
    .sort((a, b) => new Date(a.paidAt) - new Date(b.paidAt));
  const mem = (id) => db.members.find((m) => m.id === id);

  // ---------- Info ----------
  const info = wb.addWorksheet('Info');
  info.columns = [{ width: 28 }, { width: 90 }];
  const infoRows = [
    ['Gym', db.settings.gymName],
    ['Tahun laporan', year],
    ['Dibuat pada', `${fmtDate(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}`],
    ['Zona waktu', 'Waktu perangkat (WIB)'],
    ['', ''],
    ['Log Kunjungan', 'Satu baris per sesi: nama, tanggal, jam masuk, jam keluar, durasi, cara keluar. Sumber semua rekap.'],
    ['Penolakan', 'Percobaan masuk yang ditolak beserta alasannya.'],
    ['Pembayaran', 'Catatan transaksi pembayaran pendaftaran & perpanjangan paket beserta metode bayar dan total omzet.'],
    ['Rekap Harian / Mingguan / Bulanan / Tahunan', 'Total kunjungan dihitung dengan rumus dari Log Kunjungan.'],
    ['Rekap Member', 'Kehadiran dan total jam latihan tiap member pada tahun ini.'],
    ['Jam Ramai', 'Jumlah kunjungan menurut hari dan jam masuk.'],
    ['Member', 'Daftar semua member dan masa aktif paket.'],
    ['', ''],
    ['Catatan durasi', 'Sesi yang ditutup otomatis saat gym tutup ditandai "Otomatis (tutup)" dan TIDAK dihitung ke rata-rata durasi.'],
    ['Catatan data', 'File ini salinan laporan. Koreksi data dilakukan lewat aplikasi agar tercatat di audit log.'],
  ];
  if (db.members.some((m) => m.demo) || db.sessions.some((s) => s.demo)) {
    infoRows.push(['PERINGATAN', 'Data berisi DATA DEMO (ditandai [DEMO]). Hapus data demo di Pengaturan sebelum dipakai resmi.']);
  }
  infoRows.forEach((r) => info.addRow(r));
  info.getColumn(1).font = { bold: true };
  info.getCell('A1').font = { bold: true, size: 14, color: { argb: ACCENT } };
  info.getColumn(2).alignment = { wrapText: true, vertical: 'top' };

  // ---------- Log Kunjungan ----------
  const log = wb.addWorksheet('Log Kunjungan');
  defineCols(log, [
    { h: 'Tanggal', k: 'a', w: 12, fmt: FMT.date },
    { h: 'Hari', k: 'b', w: 10 },
    { h: 'Minggu', k: 'c', w: 10 },
    { h: 'Bulan', k: 'd', w: 9 },
    { h: 'Tahun', k: 'e', w: 7, fmt: FMT.int },
    { h: 'Kode Member', k: 'f', w: 12 },
    { h: 'Nama Member', k: 'g', w: 26 },
    { h: 'Paket', k: 'h', w: 14 },
    { h: 'Jam Masuk', k: 'i', w: 11, fmt: FMT.time },
    { h: 'Jam Keluar', k: 'j', w: 11, fmt: FMT.time },
    { h: 'Durasi', k: 'k', w: 9, fmt: FMT.dur },
    { h: 'Cara Keluar', k: 'l', w: 18 },
    { h: 'Pintu/Perangkat', k: 'm', w: 16 },
    { h: 'Petugas', k: 'n', w: 14 },
    { h: 'Catatan', k: 'o', w: 28 },
  ]);
  for (const s of sessions) {
    const m = mem(s.memberId);
    const tin = new Date(s.in);
    const tout = s.out ? new Date(s.out) : null;
    const dur = countableDuration(s);
    log.addRow({
      a: utcDate(tin), b: DAYS[tin.getDay()], c: weekKey(tin), d: monthKey(tin), e: tin.getFullYear(),
      f: m?.code ?? '—', g: m?.name ?? '(member dihapus)', h: m ? findPlan(m.planId)?.name ?? '—' : '—',
      i: frac(tin), j: tout ? frac(tout) : null, k: dur != null ? msFrac(dur) : null,
      l: tout ? OUT_LABEL[s.outType] ?? '—' : 'Masih di dalam',
      m: s.door ?? '', n: s.staff ?? '', o: `${s.demo ? '[DEMO] ' : ''}${s.note ?? ''}`.trim(),
    });
  }
  finishSheet(log, 15, sessions.length);

  // ---------- Penolakan ----------
  const den = wb.addWorksheet('Penolakan');
  defineCols(den, [
    { h: 'Tanggal', k: 'a', w: 12, fmt: FMT.date },
    { h: 'Hari', k: 'b', w: 10 },
    { h: 'Jam', k: 'c', w: 11, fmt: FMT.time },
    { h: 'Kode Member', k: 'd', w: 14 },
    { h: 'Nama Member', k: 'e', w: 26 },
    { h: 'Alasan Ditolak', k: 'f', w: 30 },
    { h: 'Pintu/Perangkat', k: 'g', w: 16 },
    { h: 'Catatan', k: 'h', w: 14 },
  ]);
  for (const x of denied) {
    const t = new Date(x.at);
    const m = x.memberId ? mem(x.memberId) : null;
    den.addRow({
      a: utcDate(t), b: DAYS[t.getDay()], c: frac(t), d: m?.code ?? '—', e: m?.name ?? '(QR tidak dikenal)',
      f: x.reason, g: x.door ?? '', h: x.demo ? '[DEMO]' : '',
    });
  }
  finishSheet(den, 8, denied.length);

  // ---------- Pembayaran ----------
  const PAY_KIND = { new: 'Daftar baru', extend: 'Perpanjang', manual: 'Manual' };
  const payWs = wb.addWorksheet('Pembayaran');
  defineCols(payWs, [
    { h: 'Tanggal', k: 'a', w: 12, fmt: FMT.date },
    { h: 'Jam', k: 'b', w: 11, fmt: FMT.time },
    { h: 'Kode Member', k: 'c', w: 13 },
    { h: 'Nama Member', k: 'd', w: 26 },
    { h: 'Paket', k: 'e', w: 16 },
    { h: 'Jenis', k: 'f', w: 14 },
    { h: 'Metode', k: 'g', w: 12 },
    { h: 'Nominal (Rp)', k: 'h', w: 16, fmt: FMT.rp },
    { h: 'Kasir', k: 'i', w: 14 },
    { h: 'Catatan', k: 'j', w: 26 },
  ]);
  let totalPay = 0;
  for (const p of payments) {
    const t = new Date(p.paidAt);
    const m = mem(p.memberId);
    const amt = Number(p.amount) || 0;
    totalPay += amt;
    payWs.addRow({
      a: utcDate(t), b: frac(t), c: m?.code ?? '—', d: m?.name ?? '(member dihapus)',
      e: p.planName || findPlan(p.planId)?.name || '—',
      f: PAY_KIND[p.kind] ?? p.kind, g: p.method || 'Tunai', h: amt,
      i: p.staff ?? '', j: `${p.demo ? '[DEMO] ' : ''}${p.note ?? ''}`.trim(),
    });
  }
  finishSheet(payWs, 10, payments.length);
  if (payments.length > 0) {
    const totRow = payWs.addRow({ g: 'TOTAL', h: { formula: `SUM(H2:H${payments.length + 1})`, result: totalPay } });
    totRow.font = { bold: true };
  }

  // ---------- Rentang hari ----------
  const today = startOfDay(now);
  let first = sessions.length ? startOfDay(new Date(sessions[0].in)) : null;
  let lastD = sessions.length ? startOfDay(new Date(sessions[sessions.length - 1].in)) : null;
  if (denied.length) {
    const d0 = startOfDay(new Date(denied[0].at));
    const d1 = startOfDay(new Date(denied[denied.length - 1].at));
    if (!first || d0 < first) first = d0;
    if (!lastD || d1 > lastD) lastD = d1;
  }
  const inYear = (d) => d.getFullYear() === year;
  if (!first) { first = inYear(today) ? today : from; lastD = first; }
  if (inYear(today) && today > lastD) lastD = today;
  if (lastD >= to) lastD = addDays(to, -1);

  const sessionsByDay = new Map();
  for (const s of sessions) {
    const k = dateKey(new Date(s.in));
    (sessionsByDay.get(k) ?? sessionsByDay.set(k, []).get(k)).push(s);
  }
  const deniedByDay = new Map();
  for (const x of denied) deniedByDay.set(dateKey(new Date(x.at)), (deniedByDay.get(dateKey(new Date(x.at))) ?? 0) + 1);
  const newMembersByDay = new Map();
  for (const m of db.members) {
    const k = dateKey(new Date(m.createdAt));
    newMembersByDay.set(k, (newMembersByDay.get(k) ?? 0) + 1);
  }
  const hourLabel = (h) => (h == null ? '' : `${pad(h)}.00–${pad(h)}.59`);

  // ---------- Rekap Harian ----------
  const rd = wb.addWorksheet('Rekap Harian');
  defineCols(rd, [
    { h: 'Tanggal', k: 'a', w: 12, fmt: FMT.date },
    { h: 'Hari', k: 'b', w: 10 },
    { h: 'Minggu', k: 'c', w: 10 },
    { h: 'Bulan', k: 'd', w: 9 },
    { h: 'Total Kunjungan', k: 'e', w: 12, fmt: FMT.int },
    { h: 'Member Unik', k: 'f', w: 11, fmt: FMT.int },
    { h: 'Rata-rata Durasi', k: 'g', w: 12, fmt: FMT.dur },
    { h: 'Puncak di Dalam', k: 'h', w: 12, fmt: FMT.int },
    { h: 'Jam Tersibuk', k: 'i', w: 14 },
    { h: 'Ditolak', k: 'j', w: 9, fmt: FMT.int },
    { h: 'Ditutup Otomatis', k: 'k', w: 12, fmt: FMT.int },
    { h: 'Member Baru', k: 'l', w: 11, fmt: FMT.int },
  ]);
  let r = 2;
  for (let d = new Date(first); d <= lastD; d = addDays(d, 1)) {
    const key = dateKey(d);
    const list = sessionsByDay.get(key) ?? [];
    const sm = summarize(list);
    const nDen = deniedByDay.get(key) ?? 0;
    rd.addRow({
      a: utcDate(d), b: DAYS[d.getDay()], c: weekKey(d), d: monthKey(d),
      e: { formula: `COUNTIFS(${LOG}!$A:$A,A${r})`, result: list.length },
      f: sm.unique,
      g: { formula: `IFERROR(AVERAGEIFS(${LOG}!$K:$K,${LOG}!$A:$A,A${r}),"")`, result: sm.avgMs != null ? msFrac(sm.avgMs) : '' },
      h: sm.peak, i: hourLabel(sm.busiestHour),
      j: { formula: `COUNTIFS(${DENIED}!$A:$A,A${r})`, result: nDen },
      k: { formula: `COUNTIFS(${LOG}!$A:$A,A${r},${LOG}!$L:$L,"Otomatis (tutup)")`, result: sm.auto },
      l: newMembersByDay.get(key) ?? 0,
    });
    r++;
  }
  finishSheet(rd, 12, r - 2);

  // ---------- Rekap Mingguan ----------
  const rw = wb.addWorksheet('Rekap Mingguan');
  defineCols(rw, [
    { h: 'Minggu', k: 'a', w: 11 },
    { h: 'Dari', k: 'b', w: 12, fmt: FMT.date },
    { h: 'Sampai', k: 'c', w: 12, fmt: FMT.date },
    { h: 'Total Kunjungan', k: 'd', w: 12, fmt: FMT.int },
    { h: 'Member Unik', k: 'e', w: 11, fmt: FMT.int },
    { h: 'Rata-rata Durasi', k: 'f', w: 12, fmt: FMT.dur },
    { h: 'Rata-rata per Hari', k: 'g', w: 12, fmt: '0.0' },
    { h: 'Hari Tersibuk', k: 'h', w: 14 },
    { h: 'Ditolak', k: 'i', w: 9, fmt: FMT.int },
    { h: 'Member Baru', k: 'j', w: 11, fmt: FMT.int },
  ]);
  r = 2;
  for (let ws0 = startOfWeek(first); ws0 <= lastD; ws0 = addDays(ws0, 7)) {
    const we = addDays(ws0, 7);
    const list = sessions.filter((s) => { const t = new Date(s.in); return t >= ws0 && t < we; });
    const sm = summarize(list);
    const perDay = new Array(7).fill(0);
    list.forEach((s) => perDay[(new Date(s.in).getDay() + 6) % 7]++);
    const maxD = Math.max(...perDay);
    const busiest = maxD > 0 ? DAYS[(perDay.indexOf(maxD) + 1) % 7] : '';
    const nDen = denied.filter((x) => { const t = new Date(x.at); return t >= ws0 && t < we; }).length;
    const nNew = db.members.filter((m) => { const t = new Date(m.createdAt); return t >= ws0 && t < we; }).length;
    const key = weekKey(ws0);
    rw.addRow({
      a: key, b: utcDate(ws0), c: utcDate(addDays(we, -1)),
      d: { formula: `COUNTIFS(${LOG}!$C:$C,A${r})`, result: list.length },
      e: sm.unique,
      f: { formula: `IFERROR(AVERAGEIFS(${LOG}!$K:$K,${LOG}!$C:$C,A${r}),"")`, result: sm.avgMs != null ? msFrac(sm.avgMs) : '' },
      g: { formula: `D${r}/7`, result: list.length / 7 },
      h: busiest, i: nDen, j: nNew,
    });
    r++;
  }
  finishSheet(rw, 10, r - 2);

  // ---------- Rekap Bulanan ----------
  const rm = wb.addWorksheet('Rekap Bulanan');
  defineCols(rm, [
    { h: 'Bulan', k: 'a', w: 9 },
    { h: 'Nama Bulan', k: 'b', w: 12 },
    { h: 'Total Kunjungan', k: 'c', w: 12, fmt: FMT.int },
    { h: 'Member Unik', k: 'd', w: 11, fmt: FMT.int },
    { h: 'Rata-rata Durasi', k: 'e', w: 12, fmt: FMT.dur },
    { h: 'Total Jam Latihan', k: 'f', w: 12, fmt: FMT.dur },
    { h: 'Rata-rata per Hari Berjalan', k: 'g', w: 14, fmt: '0.0' },
    { h: 'Tanggal Tersibuk', k: 'h', w: 14, fmt: FMT.date },
    { h: 'Ditolak', k: 'i', w: 9, fmt: FMT.int },
    { h: 'Member Baru', k: 'j', w: 11, fmt: FMT.int },
  ]);
  const lastMonth = inYear(today) ? today.getMonth() : 11;
  r = 2;
  for (let mo = 0; mo <= lastMonth; mo++) {
    const ms = new Date(year, mo, 1);
    const me = new Date(year, mo + 1, 1);
    const list = sessions.filter((s) => { const t = new Date(s.in); return t >= ms && t < me; });
    const sm = summarize(list);
    const perDate = new Map();
    list.forEach((s) => { const k = dateKey(new Date(s.in)); perDate.set(k, (perDate.get(k) ?? 0) + 1); });
    let bestK = null, bestN = 0;
    perDate.forEach((n, k) => { if (n > bestN) { bestN = n; bestK = k; } });
    const daysElapsed = inYear(today) && mo === today.getMonth() ? today.getDate() : new Date(year, mo + 1, 0).getDate();
    const nDen = denied.filter((x) => { const t = new Date(x.at); return t >= ms && t < me; }).length;
    const nNew = db.members.filter((m) => { const t = new Date(m.createdAt); return t >= ms && t < me; }).length;
    const key = `${year}-${pad(mo + 1)}`;
    rm.addRow({
      a: key, b: MONTHS[mo],
      c: { formula: `COUNTIFS(${LOG}!$D:$D,A${r})`, result: list.length },
      d: sm.unique,
      e: { formula: `IFERROR(AVERAGEIFS(${LOG}!$K:$K,${LOG}!$D:$D,A${r}),"")`, result: sm.avgMs != null ? msFrac(sm.avgMs) : '' },
      f: { formula: `SUMIFS(${LOG}!$K:$K,${LOG}!$D:$D,A${r})`, result: msFrac(sm.totalMs) },
      g: list.length / daysElapsed,
      h: bestK ? utcDate(parseDateKey(bestK)) : null, i: nDen, j: nNew,
    });
    r++;
  }
  finishSheet(rm, 10, r - 2);

  // ---------- Rekap Tahunan ----------
  const ry = wb.addWorksheet('Rekap Tahunan');
  defineCols(ry, [
    { h: 'Tahun', k: 'a', w: 8, fmt: FMT.int },
    { h: 'Total Kunjungan', k: 'b', w: 12, fmt: FMT.int },
    { h: 'Member Unik', k: 'c', w: 11, fmt: FMT.int },
    { h: 'Rata-rata Durasi', k: 'd', w: 12, fmt: FMT.dur },
    { h: 'Total Jam Latihan', k: 'e', w: 12, fmt: FMT.dur },
    { h: 'Bulan Tersibuk', k: 'f', w: 14 },
    { h: 'Bulan Tersepi', k: 'g', w: 14 },
    { h: 'Member Baru', k: 'h', w: 11, fmt: FMT.int },
    { h: 'Ditolak', k: 'i', w: 9, fmt: FMT.int },
  ]);
  const years = new Set([year]);
  db.sessions.forEach((s) => years.add(new Date(s.in).getFullYear()));
  r = 2;
  for (const y of [...years].sort()) {
    const ys = db.sessions.filter((s) => new Date(s.in).getFullYear() === y);
    const sm = summarize(ys);
    const perM = new Array(12).fill(0);
    ys.forEach((s) => perM[new Date(s.in).getMonth()]++);
    const withData = perM.map((n, i) => ({ n, i })).filter((x) => x.n > 0);
    const busiest = withData.length ? withData.reduce((a, b) => (b.n > a.n ? b : a)) : null;
    const quietest = withData.length ? withData.reduce((a, b) => (b.n < a.n ? b : a)) : null;
    ry.addRow({
      a: y,
      b: y === year ? { formula: `COUNTIFS(${LOG}!$E:$E,A${r})`, result: ys.length } : ys.length,
      c: sm.unique, d: sm.avgMs != null ? msFrac(sm.avgMs) : null, e: msFrac(sm.totalMs),
      f: busiest ? MONTHS[busiest.i] : '', g: quietest ? MONTHS[quietest.i] : '',
      h: db.members.filter((m) => new Date(m.createdAt).getFullYear() === y).length,
      i: db.denied.filter((x) => new Date(x.at).getFullYear() === y).length,
    });
    r++;
  }
  finishSheet(ry, 9, r - 2);

  // ---------- Rekap Member ----------
  const rmb = wb.addWorksheet('Rekap Member');
  defineCols(rmb, [
    { h: 'Kode Member', k: 'a', w: 13 },
    { h: 'Nama Member', k: 'b', w: 26 },
    { h: 'Paket', k: 'c', w: 14 },
    { h: 'Paket Berakhir', k: 'd', w: 13, fmt: FMT.date },
    { h: 'Status', k: 'e', w: 11 },
    { h: 'Total Hadir', k: 'f', w: 10, fmt: FMT.int },
    { h: 'Hari Hadir', k: 'g', w: 10, fmt: FMT.int },
    { h: 'Total Jam Latihan', k: 'h', w: 12, fmt: FMT.dur },
    { h: 'Rata-rata Durasi', k: 'i', w: 12, fmt: FMT.dur },
    { h: 'Terakhir Hadir', k: 'j', w: 13, fmt: FMT.date },
    { h: 'Hari Sejak Terakhir', k: 'k', w: 12, fmt: FMT.int },
  ]);
  const STATUS = { active: 'Aktif', frozen: 'Cuti', blacklist: 'Blacklist', inactive: 'Nonaktif' };
  r = 2;
  for (const m of db.members) {
    const ms = sessions.filter((s) => s.memberId === m.id);
    const durs = ms.map(countableDuration).filter((x) => x != null);
    const lastT = ms.length ? new Date(ms[ms.length - 1].in) : null;
    rmb.addRow({
      a: m.code, b: `${m.demo ? '[DEMO] ' : ''}${m.name}`, c: findPlan(m.planId)?.name ?? '—',
      d: m.end ? utcDate(parseDateKey(m.end)) : null, e: STATUS[m.status] ?? m.status,
      f: { formula: `COUNTIFS(${LOG}!$F:$F,A${r})`, result: ms.length },
      g: new Set(ms.map((s) => dateKey(new Date(s.in)))).size,
      h: { formula: `SUMIFS(${LOG}!$K:$K,${LOG}!$F:$F,A${r})`, result: msFrac(durs.reduce((a, b) => a + b, 0)) },
      i: { formula: `IFERROR(AVERAGEIFS(${LOG}!$K:$K,${LOG}!$F:$F,A${r}),"")`, result: durs.length ? msFrac(durs.reduce((a, b) => a + b, 0) / durs.length) : '' },
      j: lastT ? utcDate(lastT) : null,
      k: lastT ? Math.round((today - startOfDay(lastT)) / 86400000) : null,
    });
    r++;
  }
  finishSheet(rmb, 11, r - 2);

  // ---------- Jam Ramai ----------
  const jr = wb.addWorksheet('Jam Ramai');
  const hcols = [{ h: 'Hari \\ Jam masuk', k: 'd', w: 16 }];
  for (let h = 0; h < 24; h++) hcols.push({ h: `${pad(h)}`, k: `h${h}`, w: 5, fmt: FMT.int });
  hcols.push({ h: 'Total', k: 'tot', w: 8, fmt: FMT.int });
  defineCols(jr, hcols);
  const matrix = Array.from({ length: 7 }, () => new Array(24).fill(0));
  sessions.forEach((s) => { const t = new Date(s.in); matrix[(t.getDay() + 6) % 7][t.getHours()]++; });
  for (let di = 0; di < 7; di++) {
    const row = { d: DAYS[(di + 1) % 7] };
    let tot = 0;
    for (let h = 0; h < 24; h++) { row[`h${h}`] = matrix[di][h]; tot += matrix[di][h]; }
    row.tot = tot;
    jr.addRow(row);
  }
  styleHeader(jr, 26);
  jr.addConditionalFormatting({
    ref: 'B2:Y8',
    rules: [{
      type: 'colorScale',
      cfvo: [{ type: 'min' }, { type: 'max' }],
      color: [{ argb: 'FFFFFFFF' }, { argb: 'FFE08A5F' }],
    }],
  });
  jr.getColumn(1).font = { bold: true };

  // ---------- Member ----------
  const utcDt = (iso, fallbackYmd) => {
    if (iso) {
      const d = new Date(iso);
      if (!isNaN(d.getTime())) return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()));
    }
    return fallbackYmd ? utcDate(parseDateKey(fallbackYmd)) : null;
  };
  const mb = wb.addWorksheet('Member');
  defineCols(mb, [
    { h: 'Kode Member', k: 'a', w: 13 },
    { h: 'Nama', k: 'b', w: 26 },
    { h: 'No. HP', k: 'c', w: 16 },
    { h: 'Gender', k: 'd', w: 10 },
    { h: 'Paket', k: 'e', w: 14 },
    { h: 'Mulai', k: 'f', w: 17, fmt: 'dd/mm/yyyy hh:mm' },
    { h: 'Berakhir', k: 'g', w: 17, fmt: 'dd/mm/yyyy hh:mm' },
    { h: 'Sisa Hari', k: 'h', w: 10, fmt: FMT.int },
    { h: 'Status', k: 'i', w: 11 },
    { h: 'Terdaftar', k: 'j', w: 12, fmt: FMT.date },
    { h: 'Catatan', k: 'k', w: 30 },
  ]);
  r = 2;
  for (const m of db.members) {
    const endDateRef = m.endAt ? new Date(m.endAt) : (m.end ? parseDateKey(m.end) : null);
    mb.addRow({
      a: m.code, b: `${m.demo ? '[DEMO] ' : ''}${m.name}`, c: m.phone, d: m.gender,
      e: findPlan(m.planId)?.name ?? '—',
      f: utcDt(m.startAt, m.start), g: utcDt(m.endAt, m.end),
      h: endDateRef ? { formula: `IF(G${r}="","",INT(G${r})-TODAY())`, result: Math.floor((endDateRef - today) / 86400000) } : null,
      i: STATUS[m.status] ?? m.status, j: utcDate(new Date(m.createdAt)), k: m.note,
    });
    r++;
  }
  finishSheet(mb, 11, r - 2);

  return wb;
}

async function triggerWorkbookDownload(wb, name) {
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  return name;
}

function gymSlug(db) {
  return (db.settings?.gymName || 'Gym').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'Gym';
}

export async function downloadExcel(year) {
  const wb = await buildWorkbook(year);
  return triggerWorkbookDownload(wb, `Absensi_${gymSlug(getDb())}_${year}.xlsx`);
}

function setupTitledMonthlySheet(ws, title, subtitle, cols) {
  ws.columns = cols.map((c) => ({ key: c.k, width: c.w, style: c.fmt ? { numFmt: c.fmt } : {} }));
  const totalCols = cols.length;
  const lastCol = colLetter(totalCols);

  ws.mergeCells(`A1:${lastCol}1`);
  const r1 = ws.getRow(1);
  r1.height = 28;
  const c1 = ws.getCell('A1');
  c1.value = title;
  c1.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Calibri', size: 13 };
  c1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: INK } };
  c1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

  ws.mergeCells(`A2:${lastCol}2`);
  const r2 = ws.getRow(2);
  r2.height = 20;
  const c2 = ws.getCell('A2');
  c2.value = subtitle;
  c2.font = { italic: true, color: { argb: 'FF554E46' }, name: 'Calibri', size: 10 };
  c2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA } };
  c2.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

  const hdr = ws.getRow(3);
  cols.forEach((c, idx) => { hdr.getCell(idx + 1).value = c.h; });
  styleHeader(ws, totalCols, 3);
}

function styleSummaryRow(row, colCount, { grand = false } = {}) {
  row.height = grand ? 24 : 21;
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    if (c <= 2) cell.numFmt = '@';
    cell.font = {
      bold: true,
      name: 'Calibri',
      size: grand ? 11 : 10,
      color: { argb: grand ? 'FFFFFFFF' : 'FF1C1917' },
    };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: grand ? INK : 'FFEDE4D8' } };
    cell.border = grand
      ? { top: { style: 'medium', color: { argb: ACCENT } }, bottom: { style: 'double', color: { argb: ACCENT } } }
      : { top: { style: 'thin', color: { argb: 'FFC8BCB0' } }, bottom: { style: 'thin', color: { argb: 'FFC8BCB0' } } };
  }
}

export async function buildMonthlyCashWorkbook(year, monthIndex, now = new Date()) {
  const ExcelJS = await loadExcelJS();
  const db = getDb();
  const y = Number(year) || now.getFullYear();
  const m = Math.max(0, Math.min(11, Number(monthIndex) || 0));
  const monthLabel = `${MONTHS[m]} ${y}`;
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const inMonth = (iso) => {
    const d = new Date(iso);
    return !isNaN(d.getTime()) && d.getFullYear() === y && d.getMonth() === m;
  };
  const mem = (id) => findMemberById(id) || db.members.find((x) => x.id === id);

  const monthPayments = (db.payments || [])
    .filter((p) => inMonth(p.paidAt))
    .sort((a, b) => new Date(a.paidAt) - new Date(b.paidAt));
  const monthSales = (db.sales || [])
    .filter((s) => inMonth(s.soldAt))
    .sort((a, b) => new Date(a.soldAt) - new Date(b.soldAt));
  const monthExpenses = (db.expenses || [])
    .filter((e) => inMonth(e.spentAt))
    .sort((a, b) => new Date(a.spentAt) - new Date(b.spentAt));

  // Gabungkan urutan produk terdaftar di Pengaturan + item minuman yang pernah terjual di bulan ini.
  const productSet = new Set();
  const productNames = [];
  for (const pr of db.products || []) {
    const nm = String(pr.name || '').trim();
    if (nm && !productSet.has(nm)) { productSet.add(nm); productNames.push(nm); }
  }
  const orderRows = [];
  for (const sl of monthSales) {
    const t = new Date(sl.soldAt);
    const dk = dateKey(t);
    const orderRef = `ORD-${String(sl.id || '').replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase() || '0000'}`;
    for (const it of sl.items || []) {
      const cat = it.category === 'visit' ? 'Fisit' : 'Minuman';
      const itemName = String(it.itemName || (cat === 'Fisit' ? 'Fisit / Visit Harian' : 'Item')).trim() || 'Item';
      if (cat === 'Minuman' && !productSet.has(itemName)) {
        productSet.add(itemName);
        productNames.push(itemName);
      }
      const qty = Math.max(0, Number(it.qty) || 0);
      const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
      const unitCost = cat === 'Fisit' ? 0 : Math.max(0, Number(it.unitCost) || 0);
      orderRows.push({
        t, dk, orderRef, itemName, cat, qty, unitPrice, unitCost,
        subtotal: qty * unitPrice,
        costTotal: qty * unitCost,
        method: sl.method || 'Tunai',
        staff: sl.staff || '',
        note: sl.note || '',
      });
    }
  }

  // Hitung agregasi JS harian per tanggal YYYY-MM-DD agar nilai result formula 100% cocok.
  const dailyMap = new Map();
  const getDayAcc = (k) => {
    let acc = dailyMap.get(k);
    if (!acc) {
      acc = {
        fisitQty: 0, fisitAmt: 0, memCount: 0, memAmt: 0,
        drinkQty: 0, drinkAmt: 0, hppAmt: 0, expAmt: 0,
        byProduct: new Map(),
      };
      dailyMap.set(k, acc);
    }
    return acc;
  };
  for (const p of monthPayments) {
    const dk = dateKey(new Date(p.paidAt));
    const acc = getDayAcc(dk);
    const amt = Number(p.amount) || 0;
    if (isDailyPlanPayment(p, db.plans)) {
      acc.fisitQty += 1;
      acc.fisitAmt += amt;
    } else {
      acc.memCount += 1;
      acc.memAmt += amt;
    }
  }
  for (const ord of orderRows) {
    const acc = getDayAcc(ord.dk);
    if (ord.cat === 'Fisit') {
      acc.fisitQty += ord.qty;
      acc.fisitAmt += ord.subtotal;
    } else {
      acc.drinkQty += ord.qty;
      acc.drinkAmt += ord.subtotal;
      acc.hppAmt += ord.costTotal;
      acc.byProduct.set(ord.itemName, (acc.byProduct.get(ord.itemName) ?? 0) + ord.qty);
    }
  }
  for (const ex of monthExpenses) {
    const dk = dateKey(new Date(ex.spentAt));
    getDayAcc(dk).expAmt += Number(ex.amount) || 0;
  }

  const ordEnd = Math.max(2, orderRows.length + 1);
  const expEnd = Math.max(2, monthExpenses.length + 1);
  const payEnd = Math.max(2, monthPayments.length + 1);

  const SH_ORD = "'Log Order Kasir'";
  const SH_EXP = "'Modal & Pengeluaran'";
  const SH_PAY = "'Pembayaran Member'";

  const wb = new ExcelJS.Workbook();
  wb.creator = db.settings.gymName || 'Vano Gym';
  wb.created = now;

  // ---------- 1. Kas Harian (Senin - Minggu) ----------
  const kh = wb.addWorksheet('Kas Harian');
  const khCols = [
    { h: 'Tanggal', k: 'a', w: 14, fmt: FMT.date },
    { h: 'Hari', k: 'b', w: 13 },
    { h: 'Jml Fisit', k: 'c', w: 11, fmt: FMT.int },
    { h: 'Omzet Fisit (Rp)', k: 'd', w: 17, fmt: FMT.rp },
    { h: 'Jml Member', k: 'e', w: 12, fmt: FMT.int },
    { h: 'Omzet Member / Perpanjang (Rp)', k: 'f', w: 23, fmt: FMT.rp },
    { h: 'Qty Minuman', k: 'g', w: 13, fmt: FMT.int },
    { h: 'Omzet Minuman (Rp)', k: 'h', w: 19, fmt: FMT.rp },
    { h: 'Total Pendapatan (Rp)', k: 'i', w: 21, fmt: FMT.rp },
    { h: 'Modal HPP Minuman (Rp)', k: 'j', w: 21, fmt: FMT.rp },
    { h: 'Modal Belanja / Ops (Rp)', k: 'k', w: 22, fmt: FMT.rp },
    { h: 'Total Modal (Rp)', k: 'l', w: 18, fmt: FMT.rp },
    { h: 'Hasil Bersih / Laba (Rp)', k: 'm', w: 22, fmt: FMT.rp },
  ];
  setupTitledMonthlySheet(
    kh,
    `REKAP KAS HARIAN BULANAN — ${String(db.settings.gymName || 'GYM').toUpperCase()} (${monthLabel.toUpperCase()})`,
    'Urutan tanggal 1 s.d. akhir bulan dengan pemisah Subtotal Mingguan (Senin–Minggu). Semua kolom memakai rumus otomatis.',
    khCols
  );

  const zeroMetrics = () => ({
    c: 0, d: 0, e: 0, f: 0, g: 0, h: 0, i: 0, j: 0, k: 0, l: 0, m: 0,
  });
  let r = 4;
  let wNum = 1;
  let wStartRow = 4;
  let wStartDay = 1;
  let wAcc = zeroMetrics();
  const monthAcc = zeroMetrics();
  const khSubRows = [];
  const metricKeys = ['c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm'];
  const shortMon = MONTHS[m].slice(0, 3);

  for (let day = 1; day <= daysInMonth; day++) {
    const dt = new Date(y, m, day);
    const dk = dateKey(dt);
    const acc = getDayAcc(dk);
    const rev = acc.fisitAmt + acc.memAmt + acc.drinkAmt;
    const totModal = acc.hppAmt + acc.expAmt;
    const net = rev - totModal;

    const vals = {
      c: acc.fisitQty, d: acc.fisitAmt, e: acc.memCount, f: acc.memAmt,
      g: acc.drinkQty, h: acc.drinkAmt, i: rev, j: acc.hppAmt, k: acc.expAmt, l: totModal, m: net,
    };
    metricKeys.forEach((k) => { wAcc[k] += vals[k]; monthAcc[k] += vals[k]; });

    const dayRow = kh.addRow({
      a: utcDate(dt),
      b: DAYS[dt.getDay()],
      c: { formula: `SUMIFS(${SH_ORD}!$F$2:$F$${ordEnd},${SH_ORD}!$A$2:$A$${ordEnd},A${r},${SH_ORD}!$E$2:$E$${ordEnd},"Fisit")+COUNTIFS(${SH_PAY}!$A$2:$A$${payEnd},A${r},${SH_PAY}!$E$2:$E$${payEnd},"Fisit")`, result: vals.c },
      d: { formula: `SUMIFS(${SH_ORD}!$H$2:$H$${ordEnd},${SH_ORD}!$A$2:$A$${ordEnd},A${r},${SH_ORD}!$E$2:$E$${ordEnd},"Fisit")+SUMIFS(${SH_PAY}!$H$2:$H$${payEnd},${SH_PAY}!$A$2:$A$${payEnd},A${r},${SH_PAY}!$E$2:$E$${payEnd},"Fisit")`, result: vals.d },
      e: { formula: `COUNTIFS(${SH_PAY}!$A$2:$A$${payEnd},A${r},${SH_PAY}!$E$2:$E$${payEnd},"Member")`, result: vals.e },
      f: { formula: `SUMIFS(${SH_PAY}!$H$2:$H$${payEnd},${SH_PAY}!$A$2:$A$${payEnd},A${r},${SH_PAY}!$E$2:$E$${payEnd},"Member")`, result: vals.f },
      g: { formula: `SUMIFS(${SH_ORD}!$F$2:$F$${ordEnd},${SH_ORD}!$A$2:$A$${ordEnd},A${r},${SH_ORD}!$E$2:$E$${ordEnd},"Minuman")`, result: vals.g },
      h: { formula: `SUMIFS(${SH_ORD}!$H$2:$H$${ordEnd},${SH_ORD}!$A$2:$A$${ordEnd},A${r},${SH_ORD}!$E$2:$E$${ordEnd},"Minuman")`, result: vals.h },
      i: { formula: `D${r}+F${r}+H${r}`, result: vals.i },
      j: { formula: `SUMIFS(${SH_ORD}!$J$2:$J$${ordEnd},${SH_ORD}!$A$2:$A$${ordEnd},A${r},${SH_ORD}!$E$2:$E$${ordEnd},"Minuman")`, result: vals.j },
      k: { formula: `SUMIFS(${SH_EXP}!$E$2:$E$${expEnd},${SH_EXP}!$A$2:$A$${expEnd},A${r})`, result: vals.k },
      l: { formula: `J${r}+K${r}`, result: vals.l },
      m: { formula: `I${r}-L${r}`, result: vals.m },
    });
    if (dt.getDay() === 0 || dt.getDay() === 6) {
      dayRow.getCell(2).font = { bold: dt.getDay() === 0, color: { argb: 'FF8C3B19' } };
    }
    r++;

    if (dt.getDay() === 0 || day === daysInMonth) {
      const wEndRow = r - 1;
      const subData = {
        a: `Minggu ${wNum} (${pad(wStartDay)}–${pad(day)} ${shortMon})`,
        b: 'Subtotal Minggu',
      };
      metricKeys.forEach((k, idx) => {
        const col = colLetter(3 + idx);
        subData[k] = { formula: `SUM(${col}${wStartRow}:${col}${wEndRow})`, result: wAcc[k] };
      });
      const subRow = kh.addRow(subData);
      styleSummaryRow(subRow, 13, { grand: false });
      khSubRows.push(r);
      r++;
      wNum++;
      wStartRow = r;
      wStartDay = day + 1;
      wAcc = zeroMetrics();
    }
  }

  const grandData = { a: `TOTAL ${monthLabel.toUpperCase()}`, b: `${daysInMonth} Hari` };
  metricKeys.forEach((k, idx) => {
    const col = colLetter(3 + idx);
    grandData[k] = { formula: khSubRows.map((sr) => `${col}${sr}`).join('+'), result: monthAcc[k] };
  });
  const grandRow = kh.addRow(grandData);
  styleSummaryRow(grandRow, 13, { grand: true });

  // ---------- 2. Qty Minuman per Hari ----------
  const qws = wb.addWorksheet('Qty Minuman per Hari');
  const qtyCols = [
    { h: 'Tanggal', k: 'a', w: 14, fmt: FMT.date },
    { h: 'Hari', k: 'b', w: 13 },
  ];
  productNames.forEach((nm, idx) => {
    qtyCols.push({ h: nm, k: `p${idx}`, w: Math.max(14, Math.min(26, nm.length + 3)), fmt: FMT.int });
  });
  qtyCols.push({ h: 'Total Qty Minuman', k: 'tot', w: 18, fmt: FMT.int });
  setupTitledMonthlySheet(
    qws,
    `QUANTITY (QTY) TERJUAL PER PRODUK — ${monthLabel.toUpperCase()}`,
    'Jumlah item terjual per hari diambil otomatis menggunakan SUMIFS dari sheet Log Order Kasir.',
    qtyCols
  );

  let qr = 4;
  let qwNum = 1;
  let qwStartRow = 4;
  let qwStartDay = 1;
  let qwProdAcc = new Array(productNames.length + 1).fill(0);
  const qMonthAcc = new Array(productNames.length + 1).fill(0);
  const qSubRows = [];
  const qtyTotalColIdx = 3 + productNames.length;

  for (let day = 1; day <= daysInMonth; day++) {
    const dt = new Date(y, m, day);
    const dk = dateKey(dt);
    const acc = getDayAcc(dk);
    const rowObj = { a: utcDate(dt), b: DAYS[dt.getDay()] };

    productNames.forEach((nm, idx) => {
      const col = colLetter(3 + idx);
      const val = acc.byProduct.get(nm) ?? 0;
      rowObj[`p${idx}`] = {
        formula: `SUMIFS(${SH_ORD}!$F$2:$F$${ordEnd},${SH_ORD}!$A$2:$A$${ordEnd},A${qr},${SH_ORD}!$D$2:$D$${ordEnd},${col}$3,${SH_ORD}!$E$2:$E$${ordEnd},"Minuman")`,
        result: val,
      };
      qwProdAcc[idx] += val;
      qMonthAcc[idx] += val;
    });

    if (productNames.length > 0) {
      rowObj.tot = { formula: `SUM(C${qr}:${colLetter(2 + productNames.length)}${qr})`, result: acc.drinkQty };
    } else {
      rowObj.tot = { formula: `SUMIFS(${SH_ORD}!$F$2:$F$${ordEnd},${SH_ORD}!$A$2:$A$${ordEnd},A${qr},${SH_ORD}!$E$2:$E$${ordEnd},"Minuman")`, result: acc.drinkQty };
    }
    qwProdAcc[productNames.length] += acc.drinkQty;
    qMonthAcc[productNames.length] += acc.drinkQty;
    qws.addRow(rowObj);
    qr++;

    if (dt.getDay() === 0 || day === daysInMonth) {
      const qwEndRow = qr - 1;
      const subObj = {
        a: `Minggu ${qwNum} (${pad(qwStartDay)}–${pad(day)} ${shortMon})`,
        b: 'Subtotal Minggu',
      };
      productNames.forEach((_nm, idx) => {
        const col = colLetter(3 + idx);
        subObj[`p${idx}`] = { formula: `SUM(${col}${qwStartRow}:${col}${qwEndRow})`, result: qwProdAcc[idx] };
      });
      const tCol = colLetter(qtyTotalColIdx);
      subObj.tot = { formula: `SUM(${tCol}${qwStartRow}:${tCol}${qwEndRow})`, result: qwProdAcc[productNames.length] };
      const qSubRow = qws.addRow(subObj);
      styleSummaryRow(qSubRow, qtyTotalColIdx, { grand: false });
      qSubRows.push(qr);
      qr++;
      qwNum++;
      qwStartRow = qr;
      qwStartDay = day + 1;
      qwProdAcc = new Array(productNames.length + 1).fill(0);
    }
  }

  const qGrandObj = { a: `TOTAL ${monthLabel.toUpperCase()}`, b: `${daysInMonth} Hari` };
  productNames.forEach((_nm, idx) => {
    const col = colLetter(3 + idx);
    qGrandObj[`p${idx}`] = { formula: qSubRows.map((sr) => `${col}${sr}`).join('+'), result: qMonthAcc[idx] };
  });
  const qtCol = colLetter(qtyTotalColIdx);
  qGrandObj.tot = { formula: qSubRows.map((sr) => `${qtCol}${sr}`).join('+'), result: qMonthAcc[productNames.length] };
  const qGrandRow = qws.addRow(qGrandObj);
  styleSummaryRow(qGrandRow, qtyTotalColIdx, { grand: true });

  // ---------- 3. Log Order Kasir ----------
  const ordWs = wb.addWorksheet('Log Order Kasir');
  defineCols(ordWs, [
    { h: 'Tanggal', k: 'a', w: 12, fmt: FMT.date },
    { h: 'Jam', k: 'b', w: 11, fmt: FMT.time },
    { h: 'No. Order', k: 'c', w: 13 },
    { h: 'Nama Item', k: 'd', w: 24 },
    { h: 'Kategori', k: 'e', w: 12 },
    { h: 'Qty', k: 'f', w: 9, fmt: FMT.int },
    { h: 'Harga Jual (Rp)', k: 'g', w: 16, fmt: FMT.rp },
    { h: 'Subtotal Jual (Rp)', k: 'h', w: 18, fmt: FMT.rp },
    { h: 'Modal / pcs (Rp)', k: 'i', w: 16, fmt: FMT.rp },
    { h: 'Total Modal HPP (Rp)', k: 'j', w: 19, fmt: FMT.rp },
    { h: 'Laba Kotor (Rp)', k: 'k', w: 16, fmt: FMT.rp },
    { h: 'Metode', k: 'l', w: 11 },
    { h: 'Kasir', k: 'm', w: 15 },
    { h: 'Catatan', k: 'n', w: 26 },
  ]);
  let or = 2;
  for (const row of orderRows) {
    ordWs.addRow({
      a: utcDate(row.t),
      b: frac(row.t),
      c: row.orderRef,
      d: row.itemName,
      e: row.cat,
      f: row.qty,
      g: row.unitPrice,
      h: { formula: `F${or}*G${or}`, result: row.subtotal },
      i: row.unitCost,
      j: { formula: `F${or}*I${or}`, result: row.costTotal },
      k: { formula: `H${or}-J${or}`, result: row.subtotal - row.costTotal },
      l: row.method,
      m: row.staff,
      n: row.note,
    });
    or++;
  }
  finishSheet(ordWs, 14, orderRows.length);

  // ---------- 4. Modal & Pengeluaran ----------
  const expWs = wb.addWorksheet('Modal & Pengeluaran');
  defineCols(expWs, [
    { h: 'Tanggal', k: 'a', w: 12, fmt: FMT.date },
    { h: 'Jam', k: 'b', w: 11, fmt: FMT.time },
    { h: 'Keterangan', k: 'c', w: 30 },
    { h: 'Catatan', k: 'd', w: 28 },
    { h: 'Nominal Modal (Rp)', k: 'e', w: 19, fmt: FMT.rp },
    { h: 'Petugas', k: 'f', w: 15 },
  ]);
  for (const ex of monthExpenses) {
    const t = new Date(ex.spentAt);
    expWs.addRow({
      a: utcDate(t),
      b: frac(t),
      c: ex.title,
      d: ex.note || '',
      e: Number(ex.amount) || 0,
      f: ex.staff || '',
    });
  }
  finishSheet(expWs, 6, monthExpenses.length);

  // ---------- 5. Pembayaran Member ----------
  const PAY_KIND = { new: 'Daftar baru', extend: 'Perpanjang', manual: 'Manual' };
  const pmWs = wb.addWorksheet('Pembayaran Member');
  defineCols(pmWs, [
    { h: 'Tanggal', k: 'a', w: 12, fmt: FMT.date },
    { h: 'Kode Member', k: 'b', w: 13 },
    { h: 'Nama Member', k: 'c', w: 24 },
    { h: 'Paket', k: 'd', w: 16 },
    { h: 'Kategori', k: 'e', w: 12 },
    { h: 'Jenis', k: 'f', w: 14 },
    { h: 'Metode', k: 'g', w: 11 },
    { h: 'Nominal (Rp)', k: 'h', w: 16, fmt: FMT.rp },
    { h: 'Kasir', k: 'i', w: 15 },
  ]);
  for (const p of monthPayments) {
    const t = new Date(p.paidAt);
    const mInfo = mem(p.memberId);
    const cat = isDailyPlanPayment(p, db.plans) ? 'Fisit' : 'Member';
    pmWs.addRow({
      a: utcDate(t),
      b: mInfo?.code ?? '—',
      c: mInfo?.name ?? '(member dihapus)',
      d: p.planName || findPlan(p.planId)?.name || '—',
      e: cat,
      f: PAY_KIND[p.kind] ?? p.kind,
      g: p.method || 'Tunai',
      h: Number(p.amount) || 0,
      i: p.staff ?? '',
    });
  }
  finishSheet(pmWs, 9, monthPayments.length);

  return wb;
}

export async function downloadMonthlyCashExcel(year, monthIndex) {
  const y = Number(year) || new Date().getFullYear();
  const m = Math.max(0, Math.min(11, Number(monthIndex) || 0));
  const wb = await buildMonthlyCashWorkbook(y, m);
  const monName = MONTHS[m];
  return triggerWorkbookDownload(wb, `Kas_Harian_${gymSlug(getDb())}_${monName}_${y}.xlsx`);
}
