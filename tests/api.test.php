<?php
declare(strict_types=1);

// Uji integrasi backend PHP (PDO SQLite di CI/lokal; struktur sama dengan MySQL di InfinityFree).
define('GYM_API_TEST', true);

$tmpDir = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'gym_api_test_' . bin2hex(random_bytes(4));
mkdir($tmpDir, 0777, true);
$dbFile = $tmpDir . DIRECTORY_SEPARATOR . 'test.sqlite';
$cfgFile = $tmpDir . DIRECTORY_SEPARATOR . 'config.php';
file_put_contents($cfgFile, "<?php return ['db_driver' => 'sqlite', 'db_path' => " . var_export($dbFile, true) . "];\n");
putenv("GYM_CONFIG_PATH=$cfgFile");

require_once __DIR__ . '/../api/index.php';

$passed = 0;
function ok(string $name, bool $cond, string $detail = ''): void {
  global $passed;
  if (!$cond) {
    fwrite(STDERR, "  GAGAL $name $detail\n");
    exit(1);
  }
  $passed++;
  echo "  ok   $name\n";
}

function call_api(string $method, string $route, array $body = [], array $query = []): array {
  $_GET = $query;
  $raw = $method === 'POST' ? json_encode($body) : null;
  return handle_api_request($method, $route, $raw);
}

echo "Uji API PHP\n";
$st0 = call_api('GET', 'auth_status');
ok('awal belum ada owner', $st0['dbReady'] === true && $st0['hasOwner'] === false && $st0['user'] === null);

// 1. Setup owner
$pdo = get_pdo();
$resSetup = call_api('POST', 'setup_owner', [
  'name' => 'Vano Owner',
  'email' => 'owner@vanogym.test',
  'password' => 'rahasia123',
  'gymName' => 'Vano Gym Resmi',
]);
ok('setup owner berhasil', $resSetup['user']['role'] === 'owner');
$stOwner = $pdo->query("SELECT token_hash FROM user_sessions LIMIT 1")->fetchColumn();
ok('session tersimpan di DB', is_string($stOwner) && strlen($stOwner) === 64);

// Simulasikan cookie dari session terbaru
function login_as(PDO $pdo, string $email, string $pass): array {
  // Buat token baru via login flow, tapi di CLI setcookie tidak menulis $_COOKIE, jadi sisipkan token langsung
  $res = call_api('POST', 'login', ['email' => $email, 'password' => $pass]);
  $tok = bin2hex(random_bytes(32));
  $pdo->prepare('INSERT INTO user_sessions (id, token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
      ->execute([uuid_v4(), hash('sha256', $tok), $res['user']['id'], date('c', time() + 3600), now_iso()]);
  $_COOKIE[SESS_COOKIE] = $tok;
  return $res;
}

login_as($pdo, 'owner@vanogym.test', 'rahasia123');

// 2. Setup owner kedua harus ditolak (403)
$deniedSecondOwner = false;
try {
  call_api('POST', 'setup_owner', ['name' => 'Hacker', 'email' => 'h@x.test', 'password' => '123456']);
} catch (HttpException $e) {
  $deniedSecondOwner = $e->status === 403;
}
ok('setup owner kedua ditolak', $deniedSecondOwner);

$stMid = call_api('POST', 'settings_save', [
  'gymName' => 'Vano Gym Resmi',
  'openTime' => '06:00',
  'closeTime' => '00:00',
  'capacity' => 50,
  'debounceSec' => 0,
  'forgetHours' => 4,
]);
ok('simpan pengaturan jam tutup 00:00 (tengah malam) berhasil', $stMid['data']['settings']['closeTime'] === '00:00');
ok('scan pukul 23:58 diterima saat jam tutup 00:00', is_within_open_hours(23 * 60 + 58, '06:00', '00:00') === true);
ok('scan pukul 01:00 ditolak saat jam tutup 00:00', is_within_open_hours(60, '06:00', '00:00') === false);

// 3. Pengaturan jam buka full 00:00-23:59 agar tes scan jalan kapan saja
$stSet = call_api('POST', 'settings_save', [
  'gymName' => 'Vano Gym Resmi',
  'openTime' => '00:00',
  'closeTime' => '23:59',
  'capacity' => 50,
  'debounceSec' => 0,
  'forgetHours' => 4,
]);
ok('simpan pengaturan berhasil', $stSet['data']['settings']['gymName'] === 'Vano Gym Resmi');

// 4. Tambah member & cek kode/token
$today = date('Y-m-d');
$nextMonth = date('Y-m-d', strtotime('+29 days'));
$mRes = call_api('POST', 'member_save', [
  'name' => 'Raka Pratama',
  'phone' => '08123456789',
  'gender' => 'Laki-laki',
  'status' => 'active',
  'planId' => 'p-bulanan',
  'start' => $today,
  'end' => $nextMonth,
  'note' => 'Member perdana',
]);
$m = $mRes['data']['members'][0];
ok('member dibuat dengan kode GYM-0001 & token acak', $m['code'] === 'GYM-0001' && strlen($m['token']) === 20);

// 5. Scan MASUK -> KELUAR -> sync revision
$revBefore = $mRes['data']['rev'];
$inRes = call_api('POST', 'scan', ['raw' => 'GYMQR:' . $m['token'], 'door' => 'Kamera HP']);
ok('scan QR masuk berhasil', $inRes['result']['type'] === 'in' && $inRes['data']['rev'] > $revBefore);

$syncSame = call_api('GET', 'sync', [], ['rev' => (string)$inRes['data']['rev']]);
ok('sync unchanged saat rev sama', $syncSame['unchanged'] === true);

$outRes = call_api('POST', 'scan', ['raw' => $m['code'], 'door' => 'Kamera HP']);
ok('scan keluar berhasil', $outRes['result']['type'] === 'out');

$syncNew = call_api('GET', 'sync', [], ['rev' => (string)$revBefore]);
ok('sync mengirim data baru saat rev berbeda', $syncNew['unchanged'] === false && count($syncNew['data']['sessions']) === 1);

// 6. Tambah akun staf & cek pembatasan hak akses staf
call_api('POST', 'staff_create', [
  'name' => 'Kasir Pagi',
  'email' => 'kasir@vanogym.test',
  'password' => 'kasir123',
  'role' => 'staff',
]);
login_as($pdo, 'kasir@vanogym.test', 'kasir123');
$staffForbidden = false;
try {
  call_api('POST', 'settings_save', ['gymName' => 'Hack', 'openTime' => '06:00', 'closeTime' => '22:00', 'capacity' => 10, 'debounceSec' => 60, 'forgetHours' => 4]);
} catch (HttpException $e) {
  $staffForbidden = $e->status === 403;
}
ok('staf ditolak ubah pengaturan owner', $staffForbidden);

$staffScan = call_api('POST', 'scan', ['raw' => 'Raka Pratama', 'door' => 'Input manual', 'allowName' => true]);
ok('staf bisa scan member', $staffScan['result']['type'] === 'in');

$manOut = call_api('POST', 'manual_checkout', ['sessionId' => $staffScan['result']['sessionId'], 'reason' => 'lupa scan']);
$auditActions = array_column($manOut['data']['audit'], 'action');
ok('keluarkan manual dicatat ke audit', in_array('Keluarkan manual', $auditActions, true));

// 7. Tambah staf pakai username biasa (tanpa @) & cek bootstrap_owner idempoten
login_as($pdo, 'owner@vanogym.test', 'rahasia123');
$stUserRes = call_api('POST', 'staff_create', [
  'name' => 'Kasir Sore',
  'email' => 'kasirsore',
  'password' => 'sore123',
  'role' => 'staff',
]);
$stLogin = login_as($pdo, 'kasirsore', 'sore123');
ok('staf bisa dibuat dan login pakai username biasa', $stLogin['user']['email'] === 'kasirsore');

// 8. Uji ganti password sendiri, verifikasi password kiosk, dan reset password staf oleh owner
$chOk = call_api('POST', 'password_change', ['currentPassword' => 'sore123', 'newPassword' => 'sorebaru123']);
ok('staf bisa ganti password akun sendiri', ($chOk['ok'] ?? false) === true);
$stNewLogin = login_as($pdo, 'kasirsore', 'sorebaru123');
ok('login dengan password baru berhasil', $stNewLogin['user']['email'] === 'kasirsore');
$vpOk = call_api('POST', 'verify_password', ['password' => 'sorebaru123']);
ok('verify_password berhasil untuk keluar mode kiosk', ($vpOk['ok'] ?? false) === true);

$stDelDenied = false;
try {
  call_api('POST', 'member_delete', ['memberId' => $m['id']]);
} catch (HttpException $e) {
  $stDelDenied = $e->status === 403;
}
ok('staf ditolak menghapus member (hanya owner)', $stDelDenied);

$stEditDenied = false;
try {
  call_api('POST', 'member_save', [
    'id' => $m['id'],
    'name' => 'Raka Ubah Ilegal',
    'status' => 'active',
    'planId' => 'p-bulanan',
    'start' => $today,
    'end' => $nextMonth,
  ]);
} catch (HttpException $e) {
  $stEditDenied = $e->status === 403;
}
ok('staf ditolak mengubah data member (hanya owner)', $stEditDenied);

$stExtRes = call_api('POST', 'member_extend', ['memberId' => $m['id'], 'planId' => 'p-bulanan']);
ok('staf tetap bisa memperpanjang paket member', !empty($stExtRes['end']));

// Pembayaran, perpanjang berbayar, ganti QR, clearPhoto, reset password staf, dan hapus member sebagai Owner
login_as($pdo, 'owner@vanogym.test', 'rahasia123');
$rstRes = call_api('POST', 'staff_reset_password', ['userId' => $stLogin['user']['id'], 'newPassword' => 'sore999']);
ok('owner bisa reset password staf', is_array($rstRes['data']['users'] ?? null));
$stAfterReset = login_as($pdo, 'kasirsore', 'sore999');
ok('staf bisa login memakai password hasil reset owner', $stAfterReset['user']['email'] === 'kasirsore');

login_as($pdo, 'owner@vanogym.test', 'rahasia123');
$mPaid = call_api('POST', 'member_save', [
  'name' => 'Budi Bayar',
  'phone' => '081399988877',
  'status' => 'active',
  'planId' => 'p-bulanan',
  'start' => $today,
  'end' => $nextMonth,
  'photo' => 'data:image/png;base64,iVBORw0KGgo=',
  'recordPayment' => true,
  'amount' => 250000,
  'payMethod' => 'QRIS',
  'payNote' => 'Lunas awal',
]);
$budi = array_values(array_filter($mPaid['data']['members'], fn($x) => $x['name'] === 'Budi Bayar'))[0];
ok('daftar member dengan pembayaran + foto tersimpan', $budi && count($mPaid['data']['payments']) === 1 && (int)$mPaid['data']['payments'][0]['amount'] === 250000 && $mPaid['data']['payments'][0]['method'] === 'QRIS' && !empty($budi['photo']));

$cleared = call_api('POST', 'member_save', [
  'id' => $budi['id'],
  'name' => 'Budi Bayar',
  'phone' => '081399988877',
  'status' => 'active',
  'planId' => 'p-bulanan',
  'start' => $today,
  'end' => $nextMonth,
  'clearPhoto' => true,
]);
$budiAfterClear = array_values(array_filter($cleared['data']['members'], fn($x) => $x['id'] === $budi['id']))[0];
ok('hapus foto member (clearPhoto) berhasil', ($budiAfterClear['photo'] ?? null) === null);

$rotRes = call_api('POST', 'member_rotate_qr', ['memberId' => $budi['id']]);
ok('ganti kode QR menghasilkan token baru yang berbeda', !empty($rotRes['token']) && $rotRes['token'] !== $budi['token']);

$extPaid = call_api('POST', 'member_extend', [
  'memberId' => $budi['id'],
  'planId' => 'p-mingguan',
  'recordPayment' => true,
  'amount' => 125000,
  'method' => 'Transfer',
]);
ok('perpanjang paket + catat pembayaran tersimpan', count($extPaid['data']['payments']) === 2 && (int)$extPaid['data']['payments'][1]['amount'] === 125000);

$m24Res = call_api('POST', 'member_save', [
  'name' => 'Test 24 Jam',
  'status' => 'active',
  'planId' => 'p-harian',
  'startAt' => '2026-12-24T19:24:00+07:00',
  'endAt' => '2026-12-25T19:24:00+07:00',
]);
$m24 = array_values(array_filter($m24Res['data']['members'], fn($x) => $x['name'] === 'Test 24 Jam'))[0];
$m24Db = ['start_date' => $m24['start'], 'end_date' => $m24['end'], 'start_at' => $m24['startAt'], 'end_at' => $m24['endAt']];
ok('paket 24 jam tetap aktif lewat tengah malam (00:06) dan habis tepat setelah 24 jam',
  membership_state($m24Db, '2026-12-25', strtotime('2026-12-25T00:06:00+07:00'))['ok'] === true
  && membership_state($m24Db, '2026-12-25', strtotime('2026-12-25T19:25:00+07:00'))['ok'] === false
);
call_api('POST', 'member_delete', ['memberId' => $m24['id']]);

$delPay = call_api('POST', 'payment_delete', ['paymentId' => $extPaid['data']['payments'][1]['id']]);
ok('owner bisa menghapus catatan pembayaran', count($delPay['data']['payments']) === 1);

$delMem = call_api('POST', 'member_delete', ['memberId' => $budi['id']]);
$stillExists = array_filter($delMem['data']['members'], fn($x) => $x['id'] === $budi['id']);
$budiPays = array_filter($delMem['data']['payments'], fn($p) => $p['memberId'] === $budi['id']);
ok('owner hapus member menghapus member dan pembayarannya', count($stillExists) === 0 && count($budiPays) === 0);

// 7. Kasir minuman/suplemen, hak akses Owner vs Staf, & catatan modal
$prodSave = call_api('POST', 'products_save', [
  'products' => [
    ['id' => 'pr-air', 'name' => 'Air Mineral 600ml', 'price' => 5000, 'cost' => 2500],
    ['id' => 'pr-iso', 'name' => 'Isotonik Botol', 'price' => 9000, 'cost' => 5500],
  ],
]);
ok('owner simpan daftar minuman berhasil', count($prodSave['data']['products']) === 2 && (int)$prodSave['data']['products'][0]['cost'] === 2500);

// Tetapkan harga paket Harian (Fisit) = 40000 agar proteksi harga server untuk Staf ikut diuji
$updatedPlans = array_map(
  fn($pl) => $pl['id'] === 'p-harian' ? array_merge($pl, ['price' => 40000]) : $pl,
  $prodSave['data']['plans']
);
call_api('POST', 'plans_save', ['plans' => $updatedPlans]);

// Uji pembatasan akses & harga server sebagai akun staf (kasir@vanogym.test sudah aktif)
login_as($pdo, 'kasir@vanogym.test', 'kasir123');

$staffDeniedProd = false;
try { call_api('POST', 'products_save', ['products' => [['name' => 'Hacked', 'price' => 1, 'cost' => 0]]]); }
catch (HttpException $e) { $staffDeniedProd = $e->status === 403; }
ok('staf ditolak mengubah daftar minuman (403)', $staffDeniedProd);

$staffDeniedExp = false;
try { call_api('POST', 'expense_save', ['title' => 'Test', 'amount' => 1000]); }
catch (HttpException $e) { $staffDeniedExp = $e->status === 403; }
ok('staf ditolak mencatat modal/pengeluaran (403)', $staffDeniedExp);

// Staf membuat order kasir (qty 5 air mineral + 1 fisit dengan harga dipalsukan -> server wajib pakai harga DB/plan)
$staffSale = call_api('POST', 'sale_create', [
  'items' => [
    ['category' => 'drink', 'productId' => 'pr-air', 'qty' => 5, 'unitPrice' => 1],
    ['category' => 'visit', 'itemName' => 'Fisit / Visit Harian', 'qty' => 1, 'unitPrice' => 1],
  ],
  'method' => 'Tunai',
  'note' => 'Tamu pagi',
]);
$saleRec = $staffSale['data']['sales'][0] ?? null;
$dailyPlanPrice = null;
foreach ($staffSale['data']['plans'] as $pl) {
  if (($pl['id'] === 'p-harian' || (int)$pl['days'] === 1) && $pl['price'] !== null) {
    $dailyPlanPrice = (int)$pl['price'];
    break;
  }
}
$expectedTotal = 5 * 5000 + ($dailyPlanPrice ?? 1);
ok('staf catat pesanan memakai harga resmi server & menyembunyikan modal/cost di snapshot staf',
  $saleRec && (int)$saleRec['totalAmount'] === $expectedTotal
  && $expectedTotal === 65000
  && (int)$saleRec['totalCost'] === 0
  && (int)$staffSale['data']['products'][0]['cost'] === 0
  && count($staffSale['data']['expenses']) === 0
);

$staffDeniedDelSale = false;
try { call_api('POST', 'sale_delete', ['saleId' => $staffSale['saleId']]); }
catch (HttpException $e) { $staffDeniedDelSale = $e->status === 403; }
ok('staf ditolak menghapus transaksi kasir (403)', $staffDeniedDelSale);

// Login kembali sebagai Owner untuk verifikasi HPP/modal asli, catatan pengeluaran, dan penghapusan
login_as($pdo, 'owner@vanogym.test', 'rahasia123');
$ownerSnap = call_api('GET', 'snapshot');
$ownerSale = $ownerSnap['data']['sales'][0] ?? null;
ok('snapshot owner melihat modal/HPP asli transaksi staf', $ownerSale && (int)$ownerSale['totalCost'] === 12500);

$expRes = call_api('POST', 'expense_save', ['title' => 'Kulak Air Dus', 'amount' => 70000, 'note' => 'Agen']);
ok('owner mencatat modal/pengeluaran berhasil', !empty($expRes['expenseId']) && count($expRes['data']['expenses']) === 1 && (int)$expRes['data']['expenses'][0]['amount'] === 70000);

$delExp = call_api('POST', 'expense_delete', ['expenseId' => $expRes['expenseId']]);
$delSale = call_api('POST', 'sale_delete', ['saleId' => $staffSale['saleId']]);
ok('owner dapat menghapus catatan modal dan transaksi kasir', count($delExp['data']['expenses']) === 0 && count($delSale['data']['sales']) === 0);

$memPdo = new PDO('sqlite::memory:', null, null, [
  PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
  PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
]);
require_once __DIR__ . '/../api/schema.php';
$memPdo->exec('CREATE TABLE IF NOT EXISTS users (id VARCHAR(48) PRIMARY KEY, name VARCHAR(120) NOT NULL, email VARCHAR(160) NOT NULL UNIQUE, password_hash VARCHAR(255) NOT NULL, role VARCHAR(16) NOT NULL, active TINYINT NOT NULL DEFAULT 1, created_at VARCHAR(32) NOT NULL)');
$memPdo->exec('CREATE TABLE IF NOT EXISTS audit_logs (id VARCHAR(48) PRIMARY KEY, at VARCHAR(32) NOT NULL, staff_name VARCHAR(120) NOT NULL, action VARCHAR(80) NOT NULL, detail TEXT NOT NULL)');
$bootCfg = ['bootstrap_owner' => ['name' => 'Ruben', 'login' => 'ruben', 'password_hash' => password_hash('vanogym', PASSWORD_BCRYPT)]];
ensure_bootstrap_owner($memPdo, $bootCfg);
ensure_bootstrap_owner($memPdo, $bootCfg);
$bootRow = $memPdo->query("SELECT name, email, password_hash, role FROM users")->fetch();
ok('bootstrap owner ruben dibuat sekali & password cocok', $bootRow && $bootRow['email'] === 'ruben' && password_verify('vanogym', $bootRow['password_hash']) && (int)$memPdo->query("SELECT COUNT(*) FROM users")->fetchColumn() === 1);

echo "\n$passed uji API PHP lulus\n";
@unlink($dbFile); @unlink($cfgFile); @rmdir($tmpDir);
