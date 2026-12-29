// Uji logika inti tanpa browser: node tests/logic.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';

// Muat bundel ExcelJS versi browser (yang sama dipakai di web) di realm yang sama dengan kode aplikasi.
globalThis.window = globalThis;
(0, eval)(readFileSync(new URL('../vendor/exceljs.min.js', import.meta.url), 'utf8'));
const {
  load, getDb, newMember, resetAll, recordPaymentLocal, deletePaymentLocal, rotateMemberQrLocal, deleteMemberLocal,
  saveProductsLocal, createSaleLocal, deleteSaleLocal, recordExpenseLocal, deleteExpenseLocal,
} = await import('../js/store.js');
const att = await import('../js/attendance.js');
const rep = await import('../js/report.js');
const { seedDemo } = await import('../js/demo.js');
const { buildWorkbook, buildMonthlyCashWorkbook } = await import('../js/excel.js');
const U = await import('../js/util.js');
const UI = await import('../js/ui.js');

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; console.log('  ok  ', name); } catch (e) { console.error('  GAGAL', name, '\n', e); process.exitCode = 1; } };
const tAsync = async (name, fn) => { try { await fn(); passed++; console.log('  ok  ', name); } catch (e) { console.error('  GAGAL', name, '\n', e); process.exitCode = 1; } };
const at = (h, m = 0, s = 0, day = 24) => new Date(2026, 11, day, h, m, s);

load(); resetAll();
const d = getDb();
d.settings.debounceSec = 60;
d.settings.capacity = 2;

const mk = (name, extra = {}) => newMember({ name, planId: 'p-bulanan', start: '2026-12-01', end: '2026-12-30', ...extra });
const a = mk('Ani'), b = mk('Budi'), c = mk('Cici'), exp = mk('Expired', { start: '2026-10-01', end: '2026-10-30' });
const bl = mk('Black', { status: 'blacklist' });
const near = mk('Hampir', { end: '2026-12-27' });

console.log('Logika absensi');
t('kode member berurutan & token acak 20 karakter', () => {
  assert.equal(a.code, 'GYM-0001');
  assert.equal(a.token.length, 20);
  assert.notEqual(a.token, b.token);
});
t('scan pertama = MASUK, dengan sisa hari', () => {
  const r = att.processScan(`GYMQR:${a.token}`, { now: at(10) });
  assert.equal(r.type, 'in');
  assert.equal(r.daysLeft, 6);
  assert.equal(r.visitNo, 1);
});
t('scan ulang < jeda = diabaikan (tidak ada sesi baru)', () => {
  const r = att.processScan(a.code, { now: at(10, 0, 20) });
  assert.equal(r.type, 'ignored');
  assert.equal(getDb().sessions.length, 1);
  assert.equal(r.retrySec, 40);
});
t('scan setelah jeda = KELUAR dengan durasi', () => {
  const r = att.processScan(a.token.toLowerCase(), { now: at(11, 30) });
  assert.equal(r.type, 'out');
  assert.equal(r.durationMs, 90 * 60000);
  assert.equal(getDb().sessions[0].outType, 'scan');
});
t('paket berakhir ditolak & tercatat', () => {
  const r = att.processScan(exp.code, { now: at(10) });
  assert.equal(r.type, 'denied');
  assert.equal(r.reason, 'Paket sudah berakhir');
  assert.equal(getDb().denied.length, 1);
});
t('penolakan yang sama dalam 15 detik tidak dobel di log', () => {
  att.processScan(exp.code, { now: at(10, 0, 5) });
  assert.equal(getDb().denied.length, 1);
});
t('blacklist ditolak', () => assert.equal(att.processScan(bl.code, { now: at(10) }).reason, 'Member di-blacklist'));
t('QR tidak dikenal ditolak', () => assert.equal(att.processScan('GYMQR:XXXX', { now: at(10) }).reason, 'QR tidak dikenal'));
t('di luar jam operasional ditolak', () => {
  assert.equal(att.processScan(b.code, { now: at(5, 30) }).reason, 'Di luar jam operasional');
  assert.equal(att.processScan(b.code, { now: at(22, 0) }).reason, 'Di luar jam operasional');
});
t('peringatan paket segera berakhir', () => {
  const r = att.processScan(near.code, { now: at(12) });
  assert.equal(r.type, 'in');
  assert.equal(r.warn, true);
});
t('kapasitas penuh ditolak', () => {
  att.processScan(b.code, { now: at(12, 5) });
  const r = att.processScan(c.code, { now: at(12, 6) });
  assert.equal(r.reason, 'Kapasitas gym penuh');
});
t('KELUAR tetap diizinkan walau paket sudah berakhir', () => {
  const s = getDb().sessions.find((x) => x.memberId === b.id && !x.out);
  exp.start = '2026-12-01'; exp.end = '2026-12-30';
  const r1 = att.processScan(exp.code, { now: at(13) }); // masuk (kapasitas sudah penuh -> ditolak)
  assert.equal(r1.type, 'denied');
  b.end = '2026-12-01'; // berakhir
  const r2 = att.processScan(b.code, { now: at(13, 10) });
  assert.equal(r2.type, 'out');
  assert.ok(s.out);
});
t('jam buka lewat tengah malam & 24 jam (00:00 / 23:59)', () => {
  assert.equal(att.isWithinOpenHours(23 * 60 + 58, '06:00', '00:00'), true);
  assert.equal(att.isWithinOpenHours(1 * 60, '06:00', '00:00'), false);
  assert.equal(att.isWithinOpenHours(1 * 60 + 30, '06:00', '02:00'), true);
  assert.equal(att.isWithinOpenHours(3 * 60, '06:00', '02:00'), false);
  assert.equal(att.isWithinOpenHours(23 * 60 + 59, '00:00', '23:59'), true);
  assert.equal(att.isWithinOpenHours(2 * 60, '00:00', '00:00'), true);
});
t('masa aktif paket 24 jam presisi mengikuti jam daftar', () => {
  const m24 = mk('Harian 24j', {
    planId: 'p-harian',
    start: '2026-12-24',
    end: '2026-12-25',
    startAt: U.toLocalIso(at(19, 24, 0, 24)),
    endAt: U.toLocalIso(at(19, 24, 0, 25)),
  });
  // Pukul 00:06 tanggal 25 (< 24 jam dari daftar) MASIH AKTIF!
  const stMidnight = att.membershipState(m24, at(0, 6, 0, 25));
  assert.equal(stMidnight.ok, true);
  assert.ok(stMidnight.msLeft > 19 * 3600000);
  // Pukul 19:25 tanggal 25 (> 24 jam dari daftar) BARU HABIS!
  const stAfter24 = att.membershipState(m24, at(19, 25, 0, 25));
  assert.equal(stAfter24.ok, false);
  assert.equal(stAfter24.code, 'expired');
  // Perpanjang saat masih aktif (pukul 10:00 tgl 25) lanjut dari 19:24 tgl 25 -> 19:24 tgl 26
  att.extendMembership(m24, getDb().plans.find((p) => p.id === 'p-harian'), at(10, 0, 0, 25));
  assert.equal(m24.end, '2026-12-26');
  assert.equal(U.timeStr(new Date(m24.endAt), false), '19:24');
});
t('tutup otomatis saat jam tutup & ditandai auto', () => {
  assert.equal(att.autoCloseStale(at(21, 59)), 0);
  const n = att.autoCloseStale(at(22, 1));
  assert.ok(n >= 1);
  const s = getDb().sessions.find((x) => x.memberId === near.id);
  assert.equal(s.outType, 'auto');
  assert.equal(new Date(s.out).getHours(), 22);
  assert.equal(rep.countableDuration(s), null); // tidak masuk rata-rata
});
t('keluarkan manual wajib tercatat di audit', () => {
  d.settings.capacity = 50;
  const r = att.processScan(a.code, { now: at(9, 0, 0, 25) });
  assert.equal(r.type, 'in');
  const ses = att.manualCheckout(r.session.id, 'lupa scan', at(10, 0, 0, 25));
  assert.equal(ses.outType, 'manual');
  assert.ok(getDb().audit.some((x) => x.action === 'Keluarkan manual'));
});
t('perpanjang paket aktif dilanjutkan dari tanggal berakhir', () => {
  const m = mk('Perpanjang', { start: '2026-12-01', end: '2026-12-30' });
  att.extendMembership(m, getDb().plans.find((p) => p.id === 'p-bulanan'), at(10));
  assert.equal(m.end, '2027-01-29');
  assert.equal(m.start, '2026-12-01');
});
t('perpanjang paket berakhir mulai hari ini', () => {
  const m = mk('Lama', { start: '2026-01-01', end: '2026-01-30' });
  att.extendMembership(m, getDb().plans.find((p) => p.id === 'p-bulanan'), at(10));
  assert.equal(m.start, '2026-12-24');
});
t('input manual pakai nama unik berhasil & nama ganda minta pilih', () => {
  const x1 = mk('Raka Pratama');
  const x2 = mk('Raka Wijaya');
  const r1 = att.processScan('Raka Pratama', { door: 'Input manual', now: at(14, 0, 0, 26), allowName: true });
  assert.equal(r1.type, 'in');
  assert.equal(r1.member.id, x1.id);
  const r2 = att.processScan('Raka', { door: 'Input manual', now: at(14, 1, 0, 26), allowName: true });
  assert.equal(r2.type, 'ambiguous');
  assert.equal(r2.matches.length, 2);
  assert.equal(r2.matches[1].id, x2.id);
});

console.log('Tanggal & periode');
t('minggu ISO', () => {
  assert.equal(U.weekKey(new Date(2026, 11, 24)), '2026-W52');
  assert.equal(U.weekKey(new Date(2027, 0, 1)), '2026-W53');
  assert.equal(U.weekKey(new Date(2026, 0, 1)), '2026-W01');
});
t('rentang minggu mulai Senin', () => {
  const r = rep.periodRange('week', new Date(2026, 11, 24));
  assert.equal(U.dateKey(r.from), '2026-12-21');
  assert.equal(U.dateKey(r.to), '2026-12-28');
});

console.log('Data demo, laporan, Excel');
resetAll();
const n = seedDemo(at(15));
t('data demo dibuat berlabel demo', () => {
  assert.equal(n, 10);
  const db = getDb();
  assert.ok(db.members.every((m) => m.demo));
  assert.ok(db.sessions.length > 100);
  const sorted = [...db.sessions].sort((x, y) => new Date(x.in) - new Date(y.in));
  assert.deepEqual(db.sessions.map((s) => s.id), sorted.map((s) => s.id));
});
t('ringkasan bulan konsisten dengan jumlah sesi', () => {
  const r = rep.periodRange('month', at(15));
  const ses = rep.sessionsIn(r.from, r.to);
  const sm = rep.summarize(ses);
  assert.equal(sm.total, ses.length);
  assert.ok(sm.unique > 0 && sm.unique <= 10);
  assert.equal(sm.hours.reduce((x, y) => x + y, 0), ses.length);
});

const wb = await buildWorkbook(2026, at(15));
t('workbook punya semua sheet', () => {
  assert.equal(JSON.stringify(wb.worksheets.map((w) => w.name)), JSON.stringify([
    'Info', 'Log Kunjungan', 'Penolakan', 'Pembayaran', 'Rekap Harian', 'Rekap Mingguan', 'Rekap Bulanan', 'Rekap Tahunan', 'Rekap Member', 'Jam Ramai', 'Member',
  ]));
});
t('sheet Pembayaran punya data demo & rumus SUM', () => {
  const pw = wb.getWorksheet('Pembayaran');
  assert.equal(pw.rowCount - 2, getDb().payments.length);
  const totCell = pw.getRow(pw.rowCount).getCell(8).value;
  assert.match(totCell.formula, /^SUM\(H2:H\d+\)$/);
  assert.ok(totCell.result > 0);
});
t('baris log = jumlah sesi tahun 2026', () => {
  const total = getDb().sessions.filter((s) => new Date(s.in).getFullYear() === 2026).length;
  assert.equal(wb.getWorksheet('Log Kunjungan').rowCount - 1, total);
});
t('rekap memakai rumus COUNTIFS dan hasil cocok dengan log', () => {
  const ws = wb.getWorksheet('Rekap Harian');
  const cell = ws.getCell('E2').value;
  assert.match(cell.formula, /COUNTIFS\('Log Kunjungan'!\$A:\$A,A2\)/);
  let sum = 0;
  ws.eachRow((row, i) => { if (i > 1) sum += row.getCell(5).value.result; });
  assert.equal(sum, wb.getWorksheet('Log Kunjungan').rowCount - 1);
});
t('xlsx bisa ditulis dan dibaca ulang', async () => {});
const buf = await wb.xlsx.writeBuffer();
const re = new ExcelJS.Workbook();
await re.xlsx.load(buf);
t('file hasil bisa dibaca ulang & berisi nama/tanggal/jam', () => {
  const ws = re.getWorksheet('Log Kunjungan');
  const row = ws.getRow(2);
  assert.ok(String(row.getCell(7).value).startsWith('Member Demo'));
  assert.equal(Object.prototype.toString.call(row.getCell(1).value), '[object Date]');
  const tv = row.getCell(9).value; assert.ok(tv instanceof Date ? tv.getUTCHours() >= 0 : typeof tv === 'number'); // jam masuk tersimpan sebagai waktu
});
t('waPhone, pembayaran lokal, ganti QR, & hapus member', () => {
  assert.equal(U.waPhone('0812-3456-7890'), '6281234567890');
  assert.equal(U.waPhone('+62 813 1111 2222'), '6281311112222');
  assert.equal(U.waPhone('123'), '');
  const m = getDb().members[0];
  const oldTok = m.token;
  const newTok = rotateMemberQrLocal(m.id);
  assert.notEqual(newTok, oldTok);
  const pay = recordPaymentLocal({ memberId: m.id, planId: 'p-bulanan', amount: 250000, method: 'QRIS', kind: 'manual', note: 'Tambahan' });
  const pays = rep.paymentsIn(new Date(2020, 0, 1), new Date(2030, 0, 1));
  assert.ok(pays.some((p) => p.id === pay.id));
  const sm = rep.summarizePayments(pays);
  assert.ok(sm.totalAmount >= 250000);
  deletePaymentLocal(pay.id);
  assert.ok(!getDb().payments.some((p) => p.id === pay.id));
  deleteMemberLocal(m.id);
  assert.ok(!getDb().members.some((x) => x.id === m.id));
});
t('pengingat WA, subtitle kartu QR, dan pesan presisi 24 jam', () => {
  const refNow = new Date(2026, 11, 26, 20, 0, 0);
  const mLong = newMember({
    name: 'Tono', planId: 'p-bulanan', phone: '081234567890',
    startAt: U.toLocalIso(new Date(2026, 11, 20, 10, 0, 0)),
    endAt: U.toLocalIso(new Date(2027, 0, 19, 10, 0, 0)),
  });
  const mSoonHours = newMember({
    name: 'Sari', planId: 'p-harian', phone: '085611112222',
    startAt: U.toLocalIso(new Date(2026, 11, 26, 1, 0, 0)),
    endAt: U.toLocalIso(new Date(2026, 11, 27, 1, 0, 0)),
  });
  const mExp = newMember({
    name: 'Budi', planId: 'p-harian', phone: '',
    startAt: U.toLocalIso(new Date(2026, 11, 24, 19, 24, 0)),
    endAt: U.toLocalIso(new Date(2026, 11, 25, 19, 24, 0)),
  });
  const mCut = newMember({ name: 'Rina', planId: 'p-bulanan', status: 'frozen' });

  assert.equal(UI.needsWaReminder(mLong, refNow).need, false);
  assert.deepEqual(UI.needsWaReminder(mSoonHours, refNow), { need: true, kind: 'soon' });
  assert.deepEqual(UI.needsWaReminder(mExp, refNow), { need: true, kind: 'expired' });
  assert.equal(UI.needsWaReminder(mCut, refNow).need, false);

  assert.match(UI.waCardSubtitle(mLong), /^Bulanan · s\.d\. 19\/01\/2027 10:00$/);
  assert.equal(UI.waCardSubtitle(mCut), 'Bulanan · Status: Cuti');

  const msgSoon = UI.buildMemberWaMessage(mSoonHours, 'Vano Gym', refNow, 'auto');
  assert.match(msgSoon, /berakhir dalam \*5 jam/);
  assert.match(msgSoon, /27\/12\/2026 01:00/);
  assert.match(msgSoon, /gambar kartu QR terlampir/i);

  const msgExp = UI.buildMemberWaMessage(mExp, 'Vano Gym', refNow, 'reminder');
  assert.match(msgExp, /telah berakhir pada \*25\/12\/2026 19:24\*/);
  assert.match(msgExp, /Terlampir kartu QR Anda/);

  const url = UI.buildMemberWaUrl('085611112222', msgSoon);
  assert.ok(url.startsWith('https://wa.me/6285611112222?text='));
  assert.equal(UI.buildMemberWaUrl('', msgSoon), '');
});
t('cetak kartu member CR80/potret dan struk termal/A4 profesional', () => {
  globalThis.qrcode = (typeNumber, errLevel) => ({
    addData() {}, make() {}, getModuleCount: () => 21, isDark: (r, c) => (r + c) % 2 === 0,
  });
  const m = getDb().members[0] || mk('Syifa Test', { planId: 'p-harian' });
  const settings = { gymName: 'Vano Gym', openTime: '06:00', closeTime: '22:00' };
  const cr80Html = UI.buildMemberCardPrintHtml(m, { settings, layout: 'cr80', includeBack: true });
  assert.match(cr80Html, /pro-id-front/);
  assert.match(cr80Html, /pro-id-back/);
  assert.match(cr80Html, /img\/card-bg\.jpg/);
  assert.match(cr80Html, /pic-bg-plate/);
  assert.match(cr80Html, /TATA TERTIB/);
  assert.match(cr80Html, /OFFICIAL MEMBER PASS/);
  assert.doesNotMatch(cr80Html, />Paket<|>Berlaku s\.d\.<|>Terdaftar</);

  const portHtml = UI.buildMemberCardPrintHtml(m, { settings, layout: 'portrait', includeBack: false });
  assert.match(portHtml, /pro-id-portrait/);
  assert.match(portHtml, /img\/card-bg\.jpg/);
  assert.match(portHtml, /KARTU MEMBER RESMI/);
  assert.doesNotMatch(portHtml, /Paket:|Mulai Aktif|Berlaku s\.d\.|Terdaftar:/);

  const pay = { id: 'pay-9988abc123', paidAt: '2026-12-26T13:08:40Z', planName: 'Harian', amount: 1000000, method: 'QRIS', kind: 'new', staff: 'Ruben', note: 'Lunas' };
  assert.equal(UI.receiptRefCode(pay), 'INV-ABC123');
  const thHtml = UI.buildReceiptPrintHtml(pay, m, { settings, kindLabel: 'Daftar baru', layout: 'thermal' });
  assert.match(thHtml, /pro-receipt-thermal/);
  assert.match(thHtml, /INV-ABC123/);
  assert.match(thHtml, /LUNAS/);
  assert.match(thHtml, /Rp\s?1\.000\.000/);

  const a4Html = UI.buildReceiptPrintHtml(pay, m, { settings, kindLabel: 'Daftar baru', layout: 'a4' });
  assert.match(a4Html, /pro-receipt-a4/);
  assert.match(a4Html, /Kuitansi Pembayaran Resmi/);
  assert.match(a4Html, /Member \/ Pembayar/);

  const recWaMsg = UI.buildReceiptWaMessage(pay, m, { settings, kindLabel: 'Daftar baru' });
  assert.match(recWaMsg, /LUNAS/);
  assert.match(recWaMsg, /INV-ABC123/);
  assert.match(recWaMsg, /Rp\s?1\.000\.000/);
  assert.match(recWaMsg, /gambar struk terlampir/i);

  const drawnTexts = [];
  const origDocument = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic',
            fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
            closePath() {}, fill() {}, stroke() {},
            fillText(txt) { drawnTexts.push(String(txt)); },
          };
        },
      };
    },
  };
  try {
    const c = UI.receiptCardCanvas(pay, m, { settings, kindLabel: 'Daftar baru' });
    assert.equal(c.width, 540);
    assert.ok(c.height > 400);
    assert.ok(drawnTexts.includes('Vano Gym'));
    assert.ok(drawnTexts.includes('LUNAS'));
    assert.ok(drawnTexts.includes('INV-ABC123'));
    assert.ok(drawnTexts.some((s) => /Rp\s?1\.000\.000/.test(s)));

    drawnTexts.length = 0;
    const sale = {
      id: 'sale-9988xyz789',
      soldAt: '2026-12-29T14:40:00Z',
      method: 'Tunai',
      totalAmount: 73000,
      note: 'budi',
      staff: 'Ruben',
      items: [
        { itemName: 'Fisit / Visit Harian', qty: 1, unitPrice: 40000, subtotal: 40000 },
        { itemName: 'jus suplemen', qty: 1, unitPrice: 33000, subtotal: 33000 },
      ],
    };
    assert.equal(UI.saleReceiptRefCode(sale), 'KSR-XYZ789');
    const sThHtml = UI.buildSaleReceiptPrintHtml(sale, { settings, layout: 'thermal' });
    assert.match(sThHtml, /pro-receipt-thermal/);
    assert.match(sThHtml, /KSR-XYZ789/);
    assert.match(sThHtml, /Fisit \/ Visit Harian/);
    assert.match(sThHtml, /jus suplemen/);
    assert.match(sThHtml, /budi/);
    assert.match(sThHtml, /Rp\s?73\.000/);

    const sA4Html = UI.buildSaleReceiptPrintHtml(sale, { settings, layout: 'a4' });
    assert.match(sA4Html, /pro-receipt-a4/);
    assert.match(sA4Html, /Kuitansi Pembayaran Kasir/);
    assert.match(sA4Html, /Fisit \/ Visit Harian/);
    assert.match(sA4Html, /Rp\s?73\.000/);

    const sWaMsg = UI.buildSaleReceiptWaMessage(sale, { settings });
    assert.match(sWaMsg, /KSR-XYZ789/);
    assert.match(sWaMsg, /Fisit \/ Visit Harian ×1/);
    assert.match(sWaMsg, /Rp\s?73\.000/);

    const sc = UI.saleReceiptCardCanvas(sale, { settings });
    assert.equal(sc.width, 540);
    assert.ok(sc.height > 400);
    assert.ok(drawnTexts.includes('Vano Gym'));
    assert.ok(drawnTexts.includes('LUNAS'));
    assert.ok(drawnTexts.includes('KSR-XYZ789'));
    assert.ok(drawnTexts.includes('Fisit / Visit Harian ×1'));
    assert.ok(drawnTexts.some((s) => /Rp\s?73\.000/.test(s)));
  } finally {
    globalThis.document = origDocument;
  }
});

await tAsync('kartu member CR80/potret dapat dirender menjadi PNG siap kirim ke WA', async () => {
  globalThis.qrcode = () => ({
    addData() {}, make() {}, getModuleCount: () => 21, isDark: (r, c) => (r + c) % 2 === 0,
  });
  const m = getDb().members[0] || mk('Syifa Card', { planId: 'p-harian' });
  const settings = { gymName: 'Vano Gym', openTime: '06:00', closeTime: '22:00' };
  const msgCard = UI.buildMemberWaMessage(m, 'Vano Gym', new Date(2026, 11, 26, 20, 0), 'card');
  assert.match(msgCard, /kartu member resmi/i);

  const drawn = [];
  const origDocument = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic',
            save() {}, restore() {}, clip() {}, drawImage() {}, setLineDash() {},
            measureText(txt) { return { width: String(txt).length * 8 }; },
            fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {},
            closePath() {}, fill() {}, stroke() {},
            fillText(txt) { drawn.push(String(txt)); },
          };
        },
      };
    },
  };
  try {
    const cr80 = await UI.memberCardPassCanvas(m, { settings, layout: 'cr80', includeBack: true });
    assert.equal(cr80.width, 760);
    assert.ok(cr80.height > 850);
    assert.ok(drawn.includes('OFFICIAL MEMBER PASS'));
    assert.ok(drawn.includes('TATA TERTIB & INFO MEMBER'));
    assert.ok(drawn.includes('QR PASS'));

    const port = await UI.memberCardPassCanvas(m, { settings, layout: 'portrait', includeBack: false });
    assert.equal(port.width, 560);
    assert.equal(port.height, 740);
    assert.ok(drawn.includes('KARTU MEMBER RESMI'));
    assert.ok(!drawn.some((s) => /^(Paket|Berlaku s\.d\.|Mulai Aktif|Terdaftar)/.test(s)));
  } finally {
    globalThis.document = origDocument;
  }
});
mkdirSync(new URL('../tests/out/', import.meta.url), { recursive: true });
writeFileSync(new URL('../tests/out/contoh-demo.xlsx', import.meta.url), Buffer.from(buf));

console.log('\nKasir minuman, modal & Excel kas harian bulanan');
load(); resetAll();
const kDb = getDb();
kDb.settings.gymName = 'Vano Gym';
saveProductsLocal([
  { id: 'pr-air', name: 'Air Mineral 600ml', price: 5000, cost: 2500 },
  { id: 'pr-whey', name: 'Whey Protein Sachet', price: 25000, cost: 16000 },
]);
const mMem = newMember({ name: 'Rino Member', planId: 'p-bulanan', start: '2026-12-07', end: '2027-01-06' });
recordPaymentLocal({
  memberId: mMem.id, planId: 'p-bulanan', planName: 'Bulanan', kind: 'extend',
  method: 'QRIS', amount: 235000, paidAt: '2026-12-07T10:00:00+07:00',
});
const mVisit = newMember({ name: 'Tamu Visit', planId: 'p-harian', start: '2026-12-07', end: '2026-12-08' });
recordPaymentLocal({
  memberId: mVisit.id, planId: 'p-harian', planName: '1 hari', kind: 'new',
  method: 'Tunai', amount: 40000, paidAt: '2026-12-07T14:00:00+07:00',
});
const s1 = createSaleLocal({
  items: [
    { category: 'drink', productId: 'pr-air', qty: 12 },
    { category: 'drink', productId: 'pr-whey', qty: 3 },
    { category: 'visit', itemName: 'Fisit / Visit Harian', qty: 2, unitPrice: 40000 },
  ],
  method: 'Tunai',
  note: 'Order ramai siang',
  soldAt: '2026-12-07T15:15:00+07:00',
});
const sDel = createSaleLocal({
  items: [{ category: 'drink', productId: 'pr-air', qty: 1 }],
  method: 'Tunai',
  soldAt: '2026-12-10T09:00:00+07:00',
});
deleteSaleLocal(sDel.id);

const e1 = recordExpenseLocal({
  title: 'Kulak Air Mineral + Es',
  amount: 55000,
  note: 'Toko Jaya',
  spentAt: '2026-12-07T08:30:00+07:00',
});
const eDel = recordExpenseLocal({ title: 'Salah catat', amount: 99000, spentAt: '2026-12-09T09:00:00+07:00' });
deleteExpenseLocal(eDel.id);

t('stok bebas melayani qty banyak & menghitung pendapatan/HPP kasir dengan tepat', () => {
  assert.equal(getDb().products.length, 2);
  assert.equal(s1.totalAmount, 12 * 5000 + 3 * 25000 + 2 * 40000); // 60k + 75k + 80k = 215k
  assert.equal(s1.totalCost, 12 * 2500 + 3 * 16000); // 30k + 48k = 78k
  assert.equal(getDb().sales.length, 1);
  assert.equal(getDb().expenses.length, 1);
  assert.equal(e1.amount, 55000);
});

t('summarizePeriodFinance memisahkan Fisit, Member, Minuman, Modal, dan Hasil Bersih', () => {
  const from = new Date(2026, 11, 1, 0, 0, 0);
  const to = new Date(2027, 0, 1, 0, 0, 0);
  const fin = rep.summarizePeriodFinance({
    payments: rep.paymentsIn(from, to),
    sales: rep.salesIn(from, to),
    expenses: rep.expensesIn(from, to),
    plans: getDb().plans,
  });
  assert.equal(fin.visitCount, 3); // 1 dari p-harian + 2 dari kasir visit
  assert.equal(fin.visitAmount, 120000);
  assert.equal(fin.memberCount, 1);
  assert.equal(fin.memberAmount, 235000);
  assert.equal(fin.drinkQty, 15);
  assert.equal(fin.drinkAmount, 135000);
  assert.equal(fin.drinkCost, 78000);
  assert.equal(fin.expenseAmount, 55000);
  assert.equal(fin.totalRevenue, 490000);
  assert.equal(fin.totalCost, 133000);
  assert.equal(fin.netTotal, 357000);
  assert.equal(fin.productRecap[0].name, 'Air Mineral 600ml');
  assert.equal(fin.productRecap[0].qty, 12);
});

await tAsync('buildMonthlyCashWorkbook (Desember 2026) menghasilkan 5 sheet, subtotal Senin-Minggu, & rumus SUMIFS/SUM valid', async () => {
  const mWb = await buildMonthlyCashWorkbook(2026, 11, new Date(2026, 11, 28, 10, 0));
  const mBuf = await mWb.xlsx.writeBuffer();
  writeFileSync(new URL('../tests/out/contoh-kas-harian-bulanan.xlsx', import.meta.url), Buffer.from(mBuf));

  const mWb2 = new ExcelJS.Workbook();
  await mWb2.xlsx.load(mBuf);
  assert.deepEqual(
    mWb2.worksheets.map((w) => w.name),
    ['Kas Harian', 'Qty Minuman per Hari', 'Log Order Kasir', 'Modal & Pengeluaran', 'Pembayaran Member']
  );

  const kh = mWb2.getWorksheet('Kas Harian');
  // 3 banner/header rows + 31 days + 5 weekly subtotals + 1 grand total = 40 rows
  assert.equal(kh.rowCount, 40);
  // 7 Desember 2026 adalah hari Senin (row 11 karena tgl 1-6 = 6 hari di Minggu 1 -> row 4..9, subtotal Minggu 1 di row 10, tgl 7 di row 11)
  const rowDec7 = kh.getRow(11);
  assert.equal(rowDec7.getCell('B').value, 'Senin');
  assert.equal(rowDec7.getCell('C').result, 3);
  assert.equal(rowDec7.getCell('D').result, 120000);
  assert.equal(rowDec7.getCell('E').result, 1);
  assert.equal(rowDec7.getCell('F').result, 235000);
  assert.equal(rowDec7.getCell('G').result, 15);
  assert.equal(rowDec7.getCell('H').result, 135000);
  assert.equal(rowDec7.getCell('I').formula, 'D11+F11+H11');
  assert.equal(rowDec7.getCell('I').result, 490000);
  assert.equal(rowDec7.getCell('J').result, 78000);
  assert.equal(rowDec7.getCell('K').result, 55000);
  assert.equal(rowDec7.getCell('L').result, 133000);
  assert.equal(rowDec7.getCell('M').result, 357000);

  const sub1 = kh.getRow(10);
  assert.match(String(sub1.getCell('A').value), /^Minggu 1 \(01–06 Des\)$/);
  assert.equal(sub1.getCell('I').formula, 'SUM(I4:I9)');
  const sub2 = kh.getRow(18);
  assert.match(String(sub2.getCell('A').value), /^Minggu 2 \(07–13 Des\)$/);
  assert.equal(sub2.getCell('I').result, 490000);

  const grand = kh.getRow(40);
  assert.equal(grand.getCell('A').value, 'TOTAL DESEMBER 2026');
  assert.equal(grand.getCell('I').formula, 'I10+I18+I26+I34+I39');
  assert.equal(grand.getCell('I').result, 490000);
  assert.equal(grand.getCell('L').result, 133000);
  assert.equal(grand.getCell('M').result, 357000);

  const qws = mWb2.getWorksheet('Qty Minuman per Hari');
  assert.equal(qws.rowCount, 40);
  assert.equal(qws.getRow(3).getCell('C').value, 'Air Mineral 600ml');
  assert.equal(qws.getRow(3).getCell('D').value, 'Whey Protein Sachet');
  assert.equal(qws.getRow(11).getCell('C').result, 12);
  assert.match(qws.getRow(11).getCell('C').formula, /"Minuman"\)$/);
  assert.equal(qws.getRow(11).getCell('D').result, 3);
  assert.equal(qws.getRow(11).getCell('E').formula, 'SUM(C11:D11)');
  assert.equal(qws.getRow(11).getCell('E').result, 15);
  assert.equal(qws.getRow(40).getCell('C').result, 12);
  assert.equal(qws.getRow(40).getCell('D').result, 3);
  assert.equal(qws.getRow(40).getCell('E').result, 15);
});

console.log(`\n${passed} uji lulus${process.exitCode ? ', ADA YANG GAGAL' : ''}`);
