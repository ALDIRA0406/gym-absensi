<?php
declare(strict_types=1);

class HttpException extends RuntimeException {
  public int $status;
  public function __construct(int $status, string $message) {
    parent::__construct($message);
    $this->status = $status;
  }
}

const DENY_REASONS = [
  'unknown' => 'QR tidak dikenal',
  'blacklist' => 'Member di-blacklist',
  'frozen' => 'Keanggotaan sedang cuti',
  'inactive' => 'Member nonaktif',
  'nopackage' => 'Belum ada paket aktif',
  'notstarted' => 'Paket belum dimulai',
  'expired' => 'Paket sudah berakhir',
  'closed' => 'Di luar jam operasional',
  'full' => 'Kapasitas gym penuh',
];

function get_meta_int(PDO $pdo, string $k, int $default = 0): int {
  $st = $pdo->prepare('SELECT v FROM meta WHERE k = ?');
  $st->execute([$k]);
  $val = $st->fetchColumn();
  return $val === false ? $default : (int)$val;
}

function bump_rev(PDO $pdo): int {
  $rev = get_meta_int($pdo, 'rev', 1) + 1;
  $pdo->prepare('UPDATE meta SET v = ? WHERE k = ?')->execute([(string)$rev, 'rev']);
  return $rev;
}

function next_member_code(PDO $pdo): string {
  $seq = get_meta_int($pdo, 'seq', 0) + 1;
  $pdo->prepare('UPDATE meta SET v = ? WHERE k = ?')->execute([(string)$seq, 'seq']);
  return sprintf('GYM-%04d', $seq);
}

function add_audit(PDO $pdo, string $staffName, string $action, string $detail): void {
  $pdo->prepare('INSERT INTO audit_logs (id, at, staff_name, action, detail) VALUES (?, ?, ?, ?, ?)')
      ->execute([uuid_v4(), now_iso(), $staffName, $action, $detail]);
}

function record_payment_row(PDO $pdo, string $memberId, ?string $planId, string $planName, int $amount, string $method, string $kind, string $note, string $staffName, ?string $paidAt = null, int $demo = 0): string {
  $pid = uuid_v4();
  $allowed = ['Tunai', 'QRIS', 'Transfer', 'Kartu', 'Gratis'];
  $cleanMethod = in_array($method, $allowed, true) ? $method : 'Tunai';
  $cleanKind = in_array($kind, ['new', 'extend', 'manual'], true) ? $kind : 'manual';
  $pdo->prepare('INSERT INTO payments (id, member_id, plan_id, plan_name, amount, method, kind, note, staff_name, paid_at, demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      ->execute([
        $pid, $memberId, $planId, substr($planName, 0, 100), max(0, $amount),
        $cleanMethod, $cleanKind, substr($note, 0, 255), substr($staffName, 0, 120), $paidAt ?: now_iso(), $demo ? 1 : 0,
      ]);
  return $pid;
}

function get_settings(PDO $pdo): array {
  $s = $pdo->query('SELECT * FROM settings WHERE id = 1')->fetch();
  return [
    'gymName' => $s['gym_name'],
    'openTime' => $s['open_time'],
    'closeTime' => $s['close_time'],
    'capacity' => (int)$s['capacity'],
    'debounceSec' => (int)$s['debounce_sec'],
    'forgetHours' => (int)$s['forget_hours'],
  ];
}

function is_within_open_hours(int $curMins, string $openTime, string $closeTime): bool {
  [$oh, $om] = array_map('intval', explode(':', $openTime));
  [$ch, $cm] = array_map('intval', explode(':', $closeTime));
  $openMin = $oh * 60 + $om;
  $closeMin = $ch * 60 + $cm;
  if ($openMin === $closeMin) return true; // Buka 24 jam penuh
  if ($openMin < $closeMin) {
    if ($closeMin === 1439) return $curMins >= $openMin; // Sampai 23:59:59
    return $curMins >= $openMin && $curMins < $closeMin;
  }
  // Lewat tengah malam (mis. 06:00 s.d. 00:00 atau 02:00)
  return $curMins >= $openMin || $curMins < $closeMin;
}

function auto_close_stale(PDO $pdo, ?int $nowTs = null): int {
  $nowTs ??= time();
  $s = get_settings($pdo);
  $open = $pdo->query('SELECT id, in_at FROM sessions WHERE out_at IS NULL')->fetchAll();
  if (!$open) return 0;

  [$oh, $om] = array_map('intval', explode(':', $s['openTime']));
  [$ch, $cm] = array_map('intval', explode(':', $s['closeTime']));
  $openMin = $oh * 60 + $om;
  $closeMin = $ch * 60 + $cm;
  $is24h = ($openMin === $closeMin) || ($openMin === 0 && $closeMin === 1439);
  $n = 0;
  $upd = $pdo->prepare("UPDATE sessions SET out_at = ?, out_type = 'auto' WHERE id = ? AND out_at IS NULL");

  foreach ($open as $ses) {
    $inTs = strtotime($ses['in_at']);
    $dayY = (int)date('Y', $inTs);
    $dayM = (int)date('n', $inTs);
    $dayD = (int)date('j', $inTs);
    $outTs = null;
    if ($is24h) {
      $limitTs = $inTs + $s['forgetHours'] * 3600;
      if ($nowTs >= $limitTs) $outTs = $limitTs;
    } elseif ($openMin < $closeMin) {
      $closeTs = mktime($ch, $cm, 0, $dayM, $dayD, $dayY);
      if ($inTs < $closeTs) {
        if ($nowTs >= $closeTs) $outTs = $closeTs;
      } else {
        $limitTs = $inTs + $s['forgetHours'] * 3600;
        if ($nowTs >= $limitTs) $outTs = $limitTs;
      }
    } else {
      // Tutup lewat tengah malam
      $openTs = mktime($oh, $om, 0, $dayM, $dayD, $dayY);
      $closeTodayTs = mktime($ch, $cm, 0, $dayM, $dayD, $dayY);
      if ($inTs >= $openTs) {
        $closeNextTs = mktime($ch, $cm, 0, $dayM, $dayD + 1, $dayY);
        if ($nowTs >= $closeNextTs) $outTs = $closeNextTs;
      } elseif ($inTs < $closeTodayTs) {
        if ($nowTs >= $closeTodayTs) $outTs = $closeTodayTs;
      } else {
        $limitTs = $inTs + $s['forgetHours'] * 3600;
        if ($nowTs >= $limitTs) $outTs = $limitTs;
      }
    }
    if ($outTs !== null) {
      $upd->execute([date('c', $outTs), $ses['id']]);
      $n++;
    }
  }
  if ($n > 0) bump_rev($pdo);
  return $n;
}

function normalize_scan(string $raw): string {
  $s = trim($raw);
  if (stripos($s, 'GYMQR:') === 0) $s = substr($s, 6);
  return trim($s);
}

function day_diff_ymd(string $aYmd, string $bYmd): int {
  $a = DateTimeImmutable::createFromFormat('Y-m-d', $aYmd, new DateTimeZone('Asia/Jakarta'))->setTime(0, 0);
  $b = DateTimeImmutable::createFromFormat('Y-m-d', $bYmd, new DateTimeZone('Asia/Jakarta'))->setTime(0, 0);
  return (int)$a->diff($b)->format('%r%a');
}

function format_local_iso(?string $raw): ?string {
  if ($raw === null) return null;
  $s = trim($raw);
  if ($s === '') return null;
  $tz = new DateTimeZone('Asia/Jakarta');
  if (preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/', $s)) {
    $dt = DateTimeImmutable::createFromFormat('Y-m-d\TH:i', $s, $tz);
  } elseif (preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/', $s)) {
    $dt = new DateTimeImmutable($s, $tz);
  } else {
    try {
      $dt = (new DateTimeImmutable($s))->setTimezone($tz);
    } catch (Throwable) {
      return null;
    }
  }
  return $dt ? $dt->format('Y-m-d\TH:i:sP') : null;
}

function membership_state(array $member, string $todayYmd, ?int $nowTs = null): array {
  $nowTs ??= time();
  if (!empty($member['start_at']) && !empty($member['end_at'])) {
    $sTs = strtotime($member['start_at']);
    $eTs = strtotime($member['end_at']);
    if ($sTs !== false && $eTs !== false) {
      $msLeft = ($eTs - $nowTs) * 1000;
      $daysLeft = (int)floor(($eTs - $nowTs) / 86400);
      if ($nowTs < $sTs) {
        return ['ok' => false, 'code' => 'notstarted', 'daysLeft' => $daysLeft, 'msLeft' => $msLeft];
      }
      if ($nowTs > $eTs) {
        return ['ok' => false, 'code' => 'expired', 'daysLeft' => min(-1, $daysLeft), 'msLeft' => $msLeft];
      }
      return ['ok' => true, 'daysLeft' => $daysLeft, 'msLeft' => $msLeft];
    }
  }
  if (empty($member['start_date']) || empty($member['end_date'])) {
    return ['ok' => false, 'code' => 'nopackage', 'daysLeft' => null, 'msLeft' => null];
  }
  if (day_diff_ymd($todayYmd, $member['start_date']) > 0) {
    return ['ok' => false, 'code' => 'notstarted', 'daysLeft' => day_diff_ymd($todayYmd, $member['end_date']), 'msLeft' => null];
  }
  $daysLeft = day_diff_ymd($todayYmd, $member['end_date']);
  if ($daysLeft < 0) {
    return ['ok' => false, 'code' => 'expired', 'daysLeft' => $daysLeft, 'msLeft' => null];
  }
  return ['ok' => true, 'daysLeft' => $daysLeft, 'msLeft' => null];
}

function log_denied(PDO $pdo, string $raw, ?string $memberId, string $reasonCode, string $door, int $nowTs): void {
  $reason = DENY_REASONS[$reasonCode] ?? $reasonCode;
  $cleanRaw = normalize_scan($raw);
  $st = $pdo->prepare('SELECT at FROM denied WHERE raw_code = ? AND reason = ? ORDER BY at DESC LIMIT 1');
  $st->execute([$cleanRaw, $reason]);
  $lastAt = $st->fetchColumn();
  if ($lastAt && ($nowTs - strtotime($lastAt)) < 15) return;
  $pdo->prepare('INSERT INTO denied (id, member_id, raw_code, at, reason, door, demo) VALUES (?, ?, ?, ?, ?, ?, 0)')
      ->execute([uuid_v4(), $memberId, $cleanRaw, date('c', $nowTs), $reason, $door]);
  bump_rev($pdo);
}

function process_scan_server(PDO $pdo, string $raw, string $door, string $staffName, bool $allowName = false, ?int $nowTs = null): array {
  $nowTs ??= time();
  $nowIso = date('c', $nowTs);
  $todayYmd = date('Y-m-d', $nowTs);
  $s = get_settings($pdo);

  $clean = normalize_scan($raw);
  if ($clean === '') throw new HttpException(400, 'Kode scan kosong.');
  $up = strtoupper($clean);

  $st = $pdo->prepare('SELECT * FROM members WHERE UPPER(token) = ? OR UPPER(code) = ? LIMIT 1');
  $st->execute([$up, $up]);
  $member = $st->fetch();

  if (!$member && $allowName) {
    $q = function_exists('mb_strtolower') ? mb_strtolower($clean, 'UTF-8') : strtolower($clean);
    $all = $pdo->query('SELECT * FROM members')->fetchAll();
    $exact = array_values(array_filter($all, fn($m) => (function_exists('mb_strtolower') ? mb_strtolower(trim($m['name']), 'UTF-8') : strtolower(trim($m['name']))) === $q));
    $matches = $exact ?: array_values(array_filter($all, fn($m) => (function_exists('mb_stripos') ? mb_stripos($m['name'], $clean, 0, 'UTF-8') : stripos($m['name'], $clean)) !== false));
    if (count($matches) === 1) {
      $member = $matches[0];
    } elseif (count($matches) > 1) {
      return [
        'type' => 'ambiguous',
        'query' => $clean,
        'matches' => array_slice(array_map(fn($m) => ['id' => $m['id'], 'code' => $m['code'], 'name' => $m['name']], $matches), 0, 8),
      ];
    }
  }

  if (!$member) {
    log_denied($pdo, $raw, null, 'unknown', $door, $nowTs);
    return ['type' => 'denied', 'reason' => DENY_REASONS['unknown'], 'raw' => $clean];
  }

  $stOpen = $pdo->prepare('SELECT * FROM sessions WHERE member_id = ? AND out_at IS NULL ORDER BY in_at DESC LIMIT 1');
  $stOpen->execute([$member['id']]);
  $open = $stOpen->fetch();

  $stLast = $pdo->prepare('SELECT in_at, out_at FROM sessions WHERE member_id = ? ORDER BY in_at DESC LIMIT 1');
  $stLast->execute([$member['id']]);
  $lastRow = $stLast->fetch();
  if ($lastRow) {
    $lastTs = $lastRow['out_at'] ? max(strtotime($lastRow['in_at']), strtotime($lastRow['out_at'])) : strtotime($lastRow['in_at']);
    $diff = $nowTs - $lastTs;
    if ($diff < $s['debounceSec']) {
      return [
        'type' => 'ignored',
        'memberId' => $member['id'],
        'lastType' => $open ? 'in' : 'out',
        'lastTime' => date('c', $lastTs),
        'retrySec' => max(1, $s['debounceSec'] - $diff),
      ];
    }
  }

  if ($open) {
    $pdo->prepare("UPDATE sessions SET out_at = ?, out_type = 'scan' WHERE id = ?")
        ->execute([$nowIso, $open['id']]);
    bump_rev($pdo);
    return [
      'type' => 'out',
      'memberId' => $member['id'],
      'sessionId' => $open['id'],
      'inAt' => $open['in_at'],
      'outAt' => $nowIso,
      'durationMs' => ($nowTs - strtotime($open['in_at'])) * 1000,
    ];
  }

  $deny = function (string $code) use ($pdo, $raw, $member, $door, $nowTs, $todayYmd): array {
    log_denied($pdo, $raw, $member['id'], $code, $door, $nowTs);
    return ['type' => 'denied', 'memberId' => $member['id'], 'reason' => DENY_REASONS[$code], 'code' => $code, 'state' => membership_state($member, $todayYmd, $nowTs)];
  };

  if ($member['status'] === 'blacklist') return $deny('blacklist');
  if ($member['status'] === 'frozen') return $deny('frozen');
  if ($member['status'] === 'inactive') return $deny('inactive');

  $state = membership_state($member, $todayYmd, $nowTs);
  if (!$state['ok']) return $deny($state['code']);

  $curMins = (int)date('G', $nowTs) * 60 + (int)date('i', $nowTs);
  if (!is_within_open_hours($curMins, $s['openTime'], $s['closeTime'])) return $deny('closed');

  $openCount = (int)$pdo->query('SELECT COUNT(*) FROM sessions WHERE out_at IS NULL')->fetchColumn();
  if ($openCount >= $s['capacity']) return $deny('full');

  $sesId = uuid_v4();
  $pdo->prepare('INSERT INTO sessions (id, member_id, in_at, out_at, out_type, door, staff_name, note, demo) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, 0)')
      ->execute([$sesId, $member['id'], $nowIso, $door, $staffName, '']);
  bump_rev($pdo);

  $ymPrefix = date('Y-m', $nowTs) . '%';
  $stVis = $pdo->prepare('SELECT COUNT(*) FROM sessions WHERE member_id = ? AND in_at LIKE ?');
  $stVis->execute([$member['id'], $ymPrefix]);
  $visitNo = (int)$stVis->fetchColumn();

  return [
    'type' => 'in',
    'memberId' => $member['id'],
    'sessionId' => $sesId,
    'inAt' => $nowIso,
    'daysLeft' => $state['daysLeft'],
    'msLeft' => $state['msLeft'] ?? null,
    'warn' => $state['daysLeft'] <= 7,
    'visitNo' => $visitNo,
  ];
}

function build_snapshot(PDO $pdo, array $user): array {
  $settings = get_settings($pdo);
  $plans = array_map(fn($p) => [
    'id' => $p['id'],
    'name' => $p['name'],
    'days' => (int)$p['days'],
    'price' => $p['price'] === null ? null : (int)$p['price'],
  ], $pdo->query('SELECT * FROM plans ORDER BY sort_order ASC, name ASC')->fetchAll());

  $members = array_map(fn($m) => [
    'id' => $m['id'],
    'code' => $m['code'],
    'token' => $m['token'],
    'name' => $m['name'],
    'phone' => $m['phone'],
    'gender' => $m['gender'],
    'planId' => $m['plan_id'],
    'start' => $m['start_date'],
    'end' => $m['end_date'],
    'startAt' => $m['start_at'] ?? null,
    'endAt' => $m['end_at'] ?? null,
    'status' => $m['status'],
    'note' => $m['note'],
    'photo' => $m['photo'],
    'createdAt' => $m['created_at'],
    'demo' => (bool)$m['demo'],
  ], $pdo->query('SELECT * FROM members ORDER BY code ASC')->fetchAll());

  $sessions = array_map(fn($s) => [
    'id' => $s['id'],
    'memberId' => $s['member_id'],
    'in' => $s['in_at'],
    'out' => $s['out_at'],
    'outType' => $s['out_type'],
    'door' => $s['door'],
    'staff' => $s['staff_name'],
    'note' => $s['note'],
    'demo' => (bool)$s['demo'],
  ], $pdo->query('SELECT * FROM sessions ORDER BY in_at ASC')->fetchAll());

  $denied = array_map(fn($x) => [
    'id' => $x['id'],
    'memberId' => $x['member_id'],
    'raw' => $x['raw_code'],
    'at' => $x['at'],
    'reason' => $x['reason'],
    'door' => $x['door'],
    'demo' => (bool)$x['demo'],
  ], $pdo->query('SELECT * FROM denied ORDER BY at ASC')->fetchAll());

  $audit = array_map(fn($a) => [
    'id' => $a['id'],
    'at' => $a['at'],
    'staff' => $a['staff_name'],
    'action' => $a['action'],
    'detail' => $a['detail'],
  ], $pdo->query('SELECT * FROM audit_logs ORDER BY at DESC LIMIT 300')->fetchAll());

  $payments = array_map(fn($p) => [
    'id' => $p['id'],
    'memberId' => $p['member_id'],
    'planId' => $p['plan_id'],
    'planName' => $p['plan_name'],
    'amount' => (int)$p['amount'],
    'method' => $p['method'],
    'kind' => $p['kind'],
    'note' => $p['note'],
    'staff' => $p['staff_name'],
    'paidAt' => $p['paid_at'],
    'demo' => (bool)$p['demo'],
  ], $pdo->query('SELECT * FROM payments ORDER BY paid_at ASC')->fetchAll());

  $isOwner = $user['role'] === 'owner';
  $products = array_map(fn($pr) => [
    'id' => $pr['id'],
    'name' => $pr['name'],
    'price' => (int)$pr['price'],
    'cost' => $isOwner ? (int)$pr['cost'] : 0,
  ], $pdo->query('SELECT * FROM products ORDER BY sort_order ASC, name ASC')->fetchAll());

  $itemsBySale = [];
  foreach ($pdo->query('SELECT * FROM sale_items')->fetchAll() as $it) {
    $itemsBySale[$it['sale_id']][] = [
      'id' => $it['id'],
      'productId' => $it['product_id'],
      'itemName' => $it['item_name'],
      'category' => $it['category'],
      'qty' => (int)$it['qty'],
      'unitPrice' => (int)$it['unit_price'],
      'unitCost' => $isOwner ? (int)$it['unit_cost'] : 0,
      'subtotal' => (int)$it['subtotal'],
      'costTotal' => $isOwner ? (int)$it['cost_total'] : 0,
    ];
  }
  $sales = array_map(fn($sl) => [
    'id' => $sl['id'],
    'soldAt' => $sl['sold_at'],
    'method' => $sl['method'],
    'totalAmount' => (int)$sl['total_amount'],
    'totalCost' => $isOwner ? (int)$sl['total_cost'] : 0,
    'note' => $sl['note'],
    'staff' => $sl['staff_name'],
    'demo' => (bool)$sl['demo'],
    'items' => $itemsBySale[$sl['id']] ?? [],
  ], $pdo->query('SELECT * FROM sales ORDER BY sold_at ASC')->fetchAll());

  $expenses = [];
  $users = [];
  if ($isOwner) {
    $expenses = array_map(fn($ex) => [
      'id' => $ex['id'],
      'spentAt' => $ex['spent_at'],
      'title' => $ex['title'],
      'amount' => (int)$ex['amount'],
      'note' => $ex['note'],
      'staff' => $ex['staff_name'],
      'demo' => (bool)$ex['demo'],
    ], $pdo->query('SELECT * FROM expenses ORDER BY spent_at ASC')->fetchAll());
    $users = array_map(fn($u) => [
      'id' => $u['id'],
      'name' => $u['name'],
      'email' => $u['email'],
      'role' => $u['role'],
      'active' => (bool)$u['active'],
      'createdAt' => $u['created_at'],
    ], $pdo->query('SELECT id, name, email, role, active, created_at FROM users ORDER BY created_at ASC')->fetchAll());
  }

  return [
    'rev' => get_meta_int($pdo, 'rev', 1),
    'seq' => get_meta_int($pdo, 'seq', 0),
    'settings' => $settings,
    'plans' => $plans,
    'products' => $products,
    'members' => $members,
    'sessions' => $sessions,
    'denied' => $denied,
    'payments' => $payments,
    'sales' => $sales,
    'expenses' => $expenses,
    'audit' => $audit,
    'users' => $users,
  ];
}
