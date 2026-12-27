<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/logic.php';
require_once __DIR__ . '/auth.php';

function read_json_body(?string $rawOverride = null): array {
  $raw = $rawOverride ?? file_get_contents('php://input');
  if (!is_string($raw) || trim($raw) === '') return [];
  $data = json_decode($raw, true);
  if (!is_array($data)) throw new HttpException(400, 'Format JSON tidak valid.');
  return $data;
}

function valid_login_id(string $id): bool {
  return filter_var($id, FILTER_VALIDATE_EMAIL) !== false
    || preg_match('/^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/', $id) === 1;
}

function assert_csrf(): void {
  if (PHP_SAPI === 'cli') return;
  if (($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') !== 'fetch') {
    throw new HttpException(403, 'Header keamanan tidak valid.');
  }
  $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
  $host = $_SERVER['HTTP_HOST'] ?? '';
  if ($origin !== '' && $host !== '') {
    $oh = parse_url($origin, PHP_URL_HOST);
    $hh = explode(':', $host)[0];
    if ($oh && strcasecmp($oh, $hh) !== 0) {
      throw new HttpException(403, 'Origin tidak diizinkan.');
    }
  }
}

function handle_api_request(string $method, string $route, ?string $rawBody = null): array {
  if ($route === 'health') {
    $cfg = load_config();
    if (!$cfg) return ['ok' => true, 'dbConfigured' => false, 'dbReady' => false];
    try {
      get_pdo();
      return ['ok' => true, 'dbConfigured' => true, 'dbReady' => true, 'serverTime' => now_iso()];
    } catch (Throwable $e) {
      return ['ok' => false, 'dbConfigured' => true, 'dbReady' => false];
    }
  }

  $cfg = load_config();
  if ($route === 'auth_status') {
    if (!$cfg) return ['dbConfigured' => false, 'dbReady' => false, 'hasOwner' => false, 'user' => null];
    try {
      $pdo = get_pdo();
      $hasOwner = (int)$pdo->query("SELECT COUNT(*) FROM users WHERE role = 'owner'")->fetchColumn() > 0;
      $user = current_user($pdo);
      $out = ['dbConfigured' => true, 'dbReady' => true, 'hasOwner' => $hasOwner, 'user' => $user, 'serverTime' => now_iso()];
      if ($user) {
        auto_close_stale($pdo);
        $out['data'] = build_snapshot($pdo, $user);
      }
      return $out;
    } catch (Throwable $e) {
      return ['dbConfigured' => true, 'dbReady' => false, 'hasOwner' => false, 'user' => null];
    }
  }

  if (!$cfg) throw new HttpException(503, 'Database belum dikonfigurasi di server.');
  $pdo = get_pdo();

  if ($method === 'POST') assert_csrf();
  $body = $method === 'POST' ? read_json_body($rawBody) : [];

  if ($route === 'setup_owner' && $method === 'POST') {
    $name = trim((string)($body['name'] ?? ''));
    $email = strtolower(trim((string)($body['email'] ?? '')));
    $pass = (string)($body['password'] ?? '');
    $gymName = trim((string)($body['gymName'] ?? ''));
    if ($name === '' || strlen($name) > 120) throw new HttpException(400, 'Nama owner wajib diisi.');
    if (!valid_login_id($email)) throw new HttpException(400, 'Username atau email tidak valid (minimal 3 karakter huruf/angka, atau email valid).');
    if (strlen($pass) < 6) throw new HttpException(400, 'Password minimal 6 karakter.');

    $pdo->beginTransaction();
    try {
      $cnt = (int)$pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();
      if ($cnt > 0) throw new HttpException(403, 'Akun owner sudah terdaftar. Silakan login.');
      $uid = uuid_v4();
      $pdo->prepare("INSERT INTO users (id, name, email, password_hash, role, active, created_at) VALUES (?, ?, ?, ?, 'owner', 1, ?)")
          ->execute([$uid, $name, $email, password_hash($pass, PASSWORD_DEFAULT), now_iso()]);
      if ($gymName !== '') {
        $pdo->prepare('UPDATE settings SET gym_name = ?, updated_at = ? WHERE id = 1')->execute([substr($gymName, 0, 120), now_iso()]);
      }
      add_audit($pdo, $name, 'Setup owner', "Akun owner dibuat ($email)");
      bump_rev($pdo);
      $pdo->commit();
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
    create_user_session($pdo, $uid);
    $uOut = ['id' => $uid, 'name' => $name, 'email' => $email, 'role' => 'owner'];
    return ['user' => $uOut, 'data' => build_snapshot($pdo, $uOut)];
  }

  if ($route === 'login' && $method === 'POST') {
    $email = strtolower(trim((string)($body['email'] ?? '')));
    $pass = (string)($body['password'] ?? '');
    if ($email === '' || $pass === '') throw new HttpException(400, 'Username/email dan password wajib diisi.');
    check_login_throttle($pdo, $email);
    $st = $pdo->prepare('SELECT * FROM users WHERE email = ? LIMIT 1');
    $st->execute([$email]);
    $u = $st->fetch();
    if (!$u || !password_verify($pass, $u['password_hash'])) {
      record_login_fail($pdo, $email);
      throw new HttpException(401, 'Username/email atau password salah.');
    }
    if ((int)$u['active'] !== 1) throw new HttpException(403, 'Akun ini dinonaktifkan oleh Owner.');
    clear_login_fail($pdo, $email);
    create_user_session($pdo, $u['id']);
    auto_close_stale($pdo);
    $uOut = ['id' => $u['id'], 'name' => $u['name'], 'email' => $u['email'], 'role' => $u['role']];
    return ['user' => $uOut, 'data' => build_snapshot($pdo, $uOut)];
  }

  if ($route === 'logout' && $method === 'POST') {
    clear_user_session($pdo);
    return ['ok' => true];
  }

  // Semua endpoint berikutnya wajib login.
  $user = require_auth($pdo);

  if ($route === 'state' && $method === 'GET') {
    auto_close_stale($pdo);
    return ['user' => $user, 'data' => build_snapshot($pdo, $user)];
  }

  if ($route === 'sync' && $method === 'GET') {
    auto_close_stale($pdo);
    $clientRev = (int)($_GET['rev'] ?? 0);
    $curRev = get_meta_int($pdo, 'rev', 1);
    if ($clientRev === $curRev) return ['unchanged' => true, 'rev' => $curRev];
    return ['unchanged' => false, 'user' => $user, 'data' => build_snapshot($pdo, $user)];
  }

  if ($route === 'scan' && $method === 'POST') {
    $raw = (string)($body['raw'] ?? '');
    $door = substr(trim((string)($body['door'] ?? 'Kamera HP')), 0, 60) ?: 'Kamera HP';
    $allowName = (bool)($body['allowName'] ?? false);
    $pdo->beginTransaction();
    try {
      auto_close_stale($pdo);
      $res = process_scan_server($pdo, $raw, $door, $user['name'], $allowName);
      $pdo->commit();
      return ['result' => $res, 'data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'manual_checkout' && $method === 'POST') {
    $sesId = trim((string)($body['sessionId'] ?? ''));
    $reason = substr(trim((string)($body['reason'] ?? '')), 0, 200);
    if ($sesId === '' || $reason === '') throw new HttpException(400, 'Alasan wajib diisi.');
    $pdo->beginTransaction();
    try {
      $st = $pdo->prepare('SELECT s.*, m.code, m.name FROM sessions s LEFT JOIN members m ON m.id = s.member_id WHERE s.id = ? LIMIT 1');
      $st->execute([$sesId]);
      $ses = $st->fetch();
      if (!$ses || $ses['out_at'] !== null) throw new HttpException(400, 'Sesi sudah ditutup atau tidak ditemukan.');
      $pdo->prepare("UPDATE sessions SET out_at = ?, out_type = 'manual', note = ? WHERE id = ?")
          ->execute([now_iso(), $reason, $sesId]);
      add_audit($pdo, $user['name'], 'Keluarkan manual', ($ses['code'] ?? '?') . ' ' . ($ses['name'] ?? '') . ' — ' . $reason);
      bump_rev($pdo);
      $pdo->commit();
      return ['data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'member_save' && $method === 'POST') {
    $id = trim((string)($body['id'] ?? ''));
    $name = substr(trim((string)($body['name'] ?? '')), 0, 140);
    $phone = substr(trim((string)($body['phone'] ?? '')), 0, 40);
    $gender = substr(trim((string)($body['gender'] ?? '')), 0, 20);
    $status = (string)($body['status'] ?? 'active');
    $planId = ($body['planId'] ?? null) ? (string)$body['planId'] : null;
    $start = ($body['start'] ?? null) ? (string)$body['start'] : null;
    $end = ($body['end'] ?? null) ? (string)$body['end'] : null;
    $startAtRaw = ($body['startAt'] ?? null) ? (string)$body['startAt'] : null;
    $endAtRaw = ($body['endAt'] ?? null) ? (string)$body['endAt'] : null;
    $startAt = null;
    $endAt = null;
    if ($startAtRaw !== null || $endAtRaw !== null) {
      if ($startAtRaw === null || $endAtRaw === null) {
        throw new HttpException(400, 'Isi waktu mulai dan berakhir, atau kosongkan keduanya.');
      }
      $startAt = format_local_iso($startAtRaw);
      $endAt = format_local_iso($endAtRaw);
      if ($startAt === null || $endAt === null || strtotime($endAt) < strtotime($startAt)) {
        throw new HttpException(400, 'Waktu berakhir tidak boleh sebelum waktu mulai.');
      }
      $start = substr($startAt, 0, 10);
      $end = substr($endAt, 0, 10);
    }
    $note = substr(trim((string)($body['note'] ?? '')), 0, 1000);
    $photo = $body['photo'] ?? null;
    if ($photo === '') $photo = null;

    if ($name === '') throw new HttpException(400, 'Nama wajib diisi.');
    if (!in_array($status, ['active', 'frozen', 'inactive', 'blacklist'], true)) throw new HttpException(400, 'Status tidak valid.');
    if (($start && !$end) || (!$start && $end)) throw new HttpException(400, 'Isi tanggal mulai dan berakhir, atau kosongkan keduanya.');
    if ($start && (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $start) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $end) || $end < $start)) {
      throw new HttpException(400, 'Rentang tanggal tidak valid.');
    }
    if ($photo !== null && (!is_string($photo) || strlen($photo) > 450000 || ($photo !== '' && !str_starts_with($photo, 'data:image/')))) {
      throw new HttpException(400, 'Format foto tidak valid atau terlalu besar.');
    }

    $pdo->beginTransaction();
    try {
      $clearPhoto = !empty($body['clearPhoto']);
      if ($id !== '') {
        require_owner($pdo);
        $st = $pdo->prepare('SELECT * FROM members WHERE id = ? LIMIT 1');
        $st->execute([$id]);
        $ex = $st->fetch();
        if (!$ex) throw new HttpException(404, 'Member tidak ditemukan.');
        $finalPhoto = $clearPhoto ? null : (array_key_exists('photo', $body) && $photo !== null ? $photo : $ex['photo']);
        $pdo->prepare('UPDATE members SET name=?, phone=?, gender=?, plan_id=?, start_date=?, end_date=?, start_at=?, end_at=?, status=?, note=?, photo=? WHERE id=?')
            ->execute([$name, $phone, $gender, $planId, $start, $end, $startAt, $endAt, $status, $note, $finalPhoto, $id]);
        add_audit($pdo, $user['name'], 'Ubah member', $ex['code'] . ' ' . $name);
        $savedId = $id;
      } else {
        $savedId = uuid_v4();
        $code = next_member_code($pdo);
        $token = random_qr_token(20);
        $pdo->prepare('INSERT INTO members (id, code, token, name, phone, gender, plan_id, start_date, end_date, start_at, end_at, status, note, photo, created_at, demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)')
            ->execute([$savedId, $code, $token, $name, $phone, $gender, $planId, $start, $end, $startAt, $endAt, $status, $note, $clearPhoto ? null : $photo, now_iso()]);
        $auditDetail = $code . ' ' . $name;
        if (!empty($body['recordPayment'])) {
          $pName = 'Keanggotaan';
          if ($planId) {
            $stP = $pdo->prepare('SELECT name FROM plans WHERE id = ? LIMIT 1');
            $stP->execute([$planId]);
            $pRow = $stP->fetch();
            if ($pRow) $pName = (string)$pRow['name'];
          }
          $amt = max(0, (int)($body['amount'] ?? 0));
          $payMethod = (string)($body['payMethod'] ?? 'Tunai');
          $payNote = trim((string)($body['payNote'] ?? ''));
          record_payment_row($pdo, $savedId, $planId, $pName, $amt, $payMethod, 'new', $payNote, $user['name']);
          $auditDetail .= ' · Rp ' . number_format($amt, 0, ',', '.');
        }
        add_audit($pdo, $user['name'], 'Member baru', $auditDetail);
      }
      bump_rev($pdo);
      $pdo->commit();
      return ['memberId' => $savedId, 'data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'member_extend' && $method === 'POST') {
    $memberId = trim((string)($body['memberId'] ?? ''));
    $planId = trim((string)($body['planId'] ?? ''));
    $pdo->beginTransaction();
    try {
      $stM = $pdo->prepare('SELECT * FROM members WHERE id = ? LIMIT 1');
      $stM->execute([$memberId]);
      $m = $stM->fetch();
      if (!$m) throw new HttpException(404, 'Member tidak ditemukan.');

      $stP = $pdo->prepare('SELECT * FROM plans WHERE id = ? LIMIT 1');
      $stP->execute([$planId]);
      $p = $stP->fetch();
      if (!$p) throw new HttpException(404, 'Paket tidak ditemukan.');

      $nowTs = time();
      $today = date('Y-m-d', $nowTs);
      $state = membership_state($m, $today, $nowTs);
      $tz = new DateTimeZone('Asia/Jakarta');
      if ($state['ok'] && !empty($m['end_at'])) {
        $newStartAt = !empty($m['start_at']) ? (string)$m['start_at'] : ($m['start_date'] . 'T00:00:00+07:00');
        $newEndTs = strtotime((string)$m['end_at']) + (int)$p['days'] * 86400;
        $newEndAt = date('c', $newEndTs);
        $newStart = substr($newStartAt, 0, 10);
        $newEnd = date('Y-m-d', $newEndTs);
      } elseif ($state['ok'] && !empty($m['end_date'])) {
        $startDt = DateTimeImmutable::createFromFormat('Y-m-d', $m['end_date'], $tz)->modify('+1 day');
        $newStart = $m['start_date'];
        $newEnd = $startDt->modify('+' . ((int)$p['days'] - 1) . ' days')->format('Y-m-d');
        $newStartAt = null;
        $newEndAt = null;
      } else {
        $newStartAt = now_iso();
        $newEndTs = $nowTs + (int)$p['days'] * 86400;
        $newEndAt = date('c', $newEndTs);
        $newStart = substr($newStartAt, 0, 10);
        $newEnd = date('Y-m-d', $newEndTs);
      }
      $newStatus = $m['status'] === 'inactive' ? 'active' : $m['status'];

      $pdo->prepare('UPDATE members SET plan_id = ?, start_date = ?, end_date = ?, start_at = ?, end_at = ?, status = ? WHERE id = ?')
          ->execute([$p['id'], $newStart, $newEnd, $newStartAt, $newEndAt, $newStatus, $m['id']]);
      $endLabel = $newEndAt ? date('d/m/Y H:i', strtotime($newEndAt)) : date('d/m/Y', strtotime($newEnd));
      $auditDetail = "{$m['code']} {$m['name']} — {$p['name']} s.d. $endLabel";
      if (!empty($body['recordPayment'])) {
        $amt = max(0, (int)($body['amount'] ?? ($p['price'] ?? 0)));
        $payMethod = (string)($body['method'] ?? 'Tunai');
        $payNote = trim((string)($body['payNote'] ?? ''));
        record_payment_row($pdo, $m['id'], $p['id'], (string)$p['name'], $amt, $payMethod, 'extend', $payNote, $user['name']);
        $auditDetail .= ' · Rp ' . number_format($amt, 0, ',', '.');
      }
      add_audit($pdo, $user['name'], 'Perpanjang paket', $auditDetail);
      bump_rev($pdo);
      $pdo->commit();
      return ['end' => $newEnd, 'endAt' => $newEndAt, 'data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'member_delete' && $method === 'POST') {
    require_owner($pdo);
    $memberId = trim((string)($body['memberId'] ?? ''));
    $pdo->beginTransaction();
    try {
      $st = $pdo->prepare('SELECT id, code, name FROM members WHERE id = ? LIMIT 1');
      $st->execute([$memberId]);
      $m = $st->fetch();
      if (!$m) throw new HttpException(404, 'Member tidak ditemukan.');
      $pdo->prepare('DELETE FROM payments WHERE member_id = ?')->execute([$memberId]);
      $pdo->prepare('DELETE FROM sessions WHERE member_id = ?')->execute([$memberId]);
      $pdo->prepare('DELETE FROM denied WHERE member_id = ?')->execute([$memberId]);
      $pdo->prepare('DELETE FROM members WHERE id = ?')->execute([$memberId]);
      add_audit($pdo, $user['name'], 'Hapus member', "{$m['code']} {$m['name']}");
      bump_rev($pdo);
      $pdo->commit();
      return ['data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'member_rotate_qr' && $method === 'POST') {
    $memberId = trim((string)($body['memberId'] ?? ''));
    $pdo->beginTransaction();
    try {
      $st = $pdo->prepare('SELECT id, code, name FROM members WHERE id = ? LIMIT 1');
      $st->execute([$memberId]);
      $m = $st->fetch();
      if (!$m) throw new HttpException(404, 'Member tidak ditemukan.');
      $newToken = random_qr_token(20);
      $pdo->prepare('UPDATE members SET token = ? WHERE id = ?')->execute([$newToken, $memberId]);
      add_audit($pdo, $user['name'], 'Ganti QR', "{$m['code']} {$m['name']}");
      bump_rev($pdo);
      $pdo->commit();
      return ['token' => $newToken, 'data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'payment_save' && $method === 'POST') {
    $memberId = trim((string)($body['memberId'] ?? ''));
    $planId = ($body['planId'] ?? null) ? trim((string)$body['planId']) : null;
    $amount = (int)($body['amount'] ?? -1);
    $methodName = (string)($body['method'] ?? 'Tunai');
    $note = trim((string)($body['note'] ?? ''));
    if ($memberId === '' || $amount < 0) throw new HttpException(400, 'Member dan nominal pembayaran wajib valid.');
    $pdo->beginTransaction();
    try {
      $stM = $pdo->prepare('SELECT id, code, name FROM members WHERE id = ? LIMIT 1');
      $stM->execute([$memberId]);
      $m = $stM->fetch();
      if (!$m) throw new HttpException(404, 'Member tidak ditemukan.');
      $pName = trim((string)($body['planName'] ?? 'Pembayaran'));
      if ($planId) {
        $stP = $pdo->prepare('SELECT name FROM plans WHERE id = ? LIMIT 1');
        $stP->execute([$planId]);
        $pr = $stP->fetch();
        if ($pr) $pName = (string)$pr['name'];
      }
      record_payment_row($pdo, $memberId, $planId, $pName, $amount, $methodName, 'manual', $note, $user['name']);
      add_audit($pdo, $user['name'], 'Catat bayar', "{$m['code']} {$m['name']} — Rp " . number_format($amount, 0, ',', '.') . " ($methodName)");
      bump_rev($pdo);
      $pdo->commit();
      return ['data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'payment_delete' && $method === 'POST') {
    require_owner($pdo);
    $paymentId = trim((string)($body['paymentId'] ?? ''));
    $pdo->beginTransaction();
    try {
      $st = $pdo->prepare('SELECT p.id, p.amount, p.method, m.code, m.name FROM payments p LEFT JOIN members m ON m.id = p.member_id WHERE p.id = ? LIMIT 1');
      $st->execute([$paymentId]);
      $row = $st->fetch();
      if (!$row) throw new HttpException(404, 'Data pembayaran tidak ditemukan.');
      $pdo->prepare('DELETE FROM payments WHERE id = ?')->execute([$paymentId]);
      add_audit($pdo, $user['name'], 'Hapus pembayaran', ($row['code'] ?? '?') . ' ' . ($row['name'] ?? '') . ' — Rp ' . number_format((int)$row['amount'], 0, ',', '.'));
      bump_rev($pdo);
      $pdo->commit();
      return ['data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'verify_password' && $method === 'POST') {
    $pass = (string)($body['password'] ?? '');
    $st = $pdo->prepare('SELECT password_hash FROM users WHERE id = ? LIMIT 1');
    $st->execute([$user['id']]);
    $hash = $st->fetchColumn();
    if (!$hash || !password_verify($pass, (string)$hash)) {
      throw new HttpException(401, 'Password salah.');
    }
    return ['ok' => true];
  }

  if ($route === 'password_change' && $method === 'POST') {
    $cur = (string)($body['currentPassword'] ?? '');
    $next = (string)($body['newPassword'] ?? '');
    if (strlen($next) < 6) throw new HttpException(400, 'Password baru minimal 6 karakter.');
    $st = $pdo->prepare('SELECT password_hash FROM users WHERE id = ? LIMIT 1');
    $st->execute([$user['id']]);
    $hash = $st->fetchColumn();
    if (!$hash || !password_verify($cur, (string)$hash)) {
      throw new HttpException(401, 'Password saat ini tidak cocok.');
    }
    $pdo->prepare('UPDATE users SET password_hash = ? WHERE id = ?')->execute([password_hash($next, PASSWORD_DEFAULT), $user['id']]);
    add_audit($pdo, $user['name'], 'Ubah password', $user['email']);
    bump_rev($pdo);
    return ['ok' => true];
  }

  // Endpoint khusus Owner
  if ($route === 'settings_save' && $method === 'POST') {
    require_owner($pdo);
    $gymName = substr(trim((string)($body['gymName'] ?? '')), 0, 120);
    $openTime = (string)($body['openTime'] ?? '');
    $closeTime = (string)($body['closeTime'] ?? '');
    $capacity = (int)($body['capacity'] ?? 0);
    $debounceSec = (int)($body['debounceSec'] ?? -1);
    $forgetHours = (int)($body['forgetHours'] ?? 0);
    if ($gymName === '' || !preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $openTime) || !preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $closeTime)) {
      throw new HttpException(400, 'Jam buka/tutup atau nama gym tidak valid.');
    }
    if ($capacity < 1 || $debounceSec < 0 || $debounceSec > 600 || $forgetHours < 1 || $forgetHours > 24) {
      throw new HttpException(400, 'Angka kapasitas, jeda scan, atau batas lupa keluar tidak valid.');
    }
    $pdo->prepare('UPDATE settings SET gym_name=?, open_time=?, close_time=?, capacity=?, debounce_sec=?, forget_hours=?, updated_at=? WHERE id=1')
        ->execute([$gymName, $openTime, $closeTime, $capacity, $debounceSec, $forgetHours, now_iso()]);
    add_audit($pdo, $user['name'], 'Ubah pengaturan', "$gymName ({$openTime}–{$closeTime}, kap. $capacity)");
    bump_rev($pdo);
    return ['data' => build_snapshot($pdo, $user)];
  }

  if ($route === 'plans_save' && $method === 'POST') {
    require_owner($pdo);
    $plans = $body['plans'] ?? null;
    if (!is_array($plans) || count($plans) < 1) throw new HttpException(400, 'Minimal satu paket.');
    foreach ($plans as $p) {
      if (empty(trim((string)($p['name'] ?? ''))) || (int)($p['days'] ?? 0) < 1) {
        throw new HttpException(400, 'Nama paket dan durasi minimal 1 hari wajib diisi.');
      }
    }
    $pdo->beginTransaction();
    try {
      $used = $pdo->query('SELECT DISTINCT plan_id FROM members WHERE plan_id IS NOT NULL')->fetchAll(PDO::FETCH_COLUMN);
      $incomingIds = array_map(fn($p) => (string)$p['id'], $plans);
      foreach ($used as $uid) {
        if (!in_array($uid, $incomingIds, true)) {
          throw new HttpException(400, 'Paket yang sedang dipakai member tidak bisa dihapus.');
        }
      }
      $pdo->exec('DELETE FROM plans');
      $ins = $pdo->prepare('INSERT INTO plans (id, name, days, price, sort_order) VALUES (?, ?, ?, ?, ?)');
      foreach (array_values($plans) as $i => $p) {
        $price = ($p['price'] ?? null) === null || $p['price'] === '' ? null : max(0, (int)$p['price']);
        $ins->execute([substr((string)$p['id'], 0, 48), substr(trim((string)$p['name']), 0, 100), (int)$p['days'], $price, $i + 1]);
      }
      add_audit($pdo, $user['name'], 'Ubah paket', count($plans) . ' paket disimpan');
      bump_rev($pdo);
      $pdo->commit();
      return ['data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'products_save' && $method === 'POST') {
    require_owner($pdo);
    $products = $body['products'] ?? null;
    if (!is_array($products)) throw new HttpException(400, 'Daftar produk tidak valid.');
    foreach ($products as $pr) {
      if (empty(trim((string)($pr['name'] ?? '')))) {
        throw new HttpException(400, 'Nama setiap item minuman/suplemen wajib diisi.');
      }
    }
    $pdo->beginTransaction();
    try {
      $pdo->exec('DELETE FROM products');
      $ins = $pdo->prepare('INSERT INTO products (id, name, price, cost, sort_order) VALUES (?, ?, ?, ?, ?)');
      foreach (array_values($products) as $i => $pr) {
        $pid = substr(trim((string)($pr['id'] ?? '')) ?: uuid_v4(), 0, 48);
        $pname = substr(trim((string)$pr['name']), 0, 120);
        $pprice = max(0, (int)($pr['price'] ?? 0));
        $pcost = max(0, (int)($pr['cost'] ?? 0));
        $ins->execute([$pid, $pname, $pprice, $pcost, $i + 1]);
      }
      add_audit($pdo, $user['name'], 'Ubah produk minuman', count($products) . ' item disimpan');
      bump_rev($pdo);
      $pdo->commit();
      return ['data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'sale_create' && $method === 'POST') {
    $rawItems = $body['items'] ?? null;
    if (!is_array($rawItems) || !count($rawItems)) {
      throw new HttpException(400, 'Pilih minimal 1 pesanan.');
    }
    $methodName = (string)($body['method'] ?? 'Tunai');
    $allowedMethods = ['Tunai', 'QRIS', 'Transfer', 'Kartu', 'Gratis'];
    $cleanMethod = in_array($methodName, $allowedMethods, true) ? $methodName : 'Tunai';
    $note = substr(trim((string)($body['note'] ?? '')), 0, 255);
    $soldAt = now_iso();
    $saleId = uuid_v4();

    $prodMap = [];
    foreach ($pdo->query('SELECT * FROM products')->fetchAll() as $pr) {
      $prodMap[$pr['id']] = $pr;
    }
    $dailyPlanPrice = null;
    foreach ($pdo->query('SELECT id, days, price FROM plans ORDER BY sort_order ASC')->fetchAll() as $pl) {
      if ($pl['id'] === 'p-harian' || (int)$pl['days'] === 1) {
        if ($pl['price'] !== null) { $dailyPlanPrice = (int)$pl['price']; break; }
      }
    }

    $preparedItems = [];
    $totalAmount = 0;
    $totalCost = 0;
    $summaryParts = [];

    foreach ($rawItems as $it) {
      $qty = max(1, min(999, (int)($it['qty'] ?? 1)));
      $cat = ($it['category'] ?? 'drink') === 'visit' ? 'visit' : 'drink';
      $prodId = !empty($it['productId']) ? trim((string)$it['productId']) : null;

      if ($cat === 'drink') {
        if (!$prodId || !isset($prodMap[$prodId])) {
          throw new HttpException(400, 'Produk tidak ditemukan. Muat ulang halaman lalu coba lagi.');
        }
        $pr = $prodMap[$prodId];
        $itemName = (string)$pr['name'];
        $unitPrice = max(0, (int)$pr['price']);
        $unitCost = max(0, (int)$pr['cost']);
      } else {
        $prodId = null;
        $itemName = substr(trim((string)($it['itemName'] ?? 'Fisit / Visit Harian')), 0, 120) ?: 'Fisit / Visit Harian';
        $reqPrice = max(0, (int)($it['unitPrice'] ?? 0));
        $unitPrice = ($user['role'] !== 'owner' && $dailyPlanPrice !== null) ? $dailyPlanPrice : $reqPrice;
        $unitCost = 0;
      }

      $sub = $qty * $unitPrice;
      $cSub = $qty * $unitCost;
      $totalAmount += $sub;
      $totalCost += $cSub;
      $summaryParts[] = "{$itemName} x{$qty}";
      $preparedItems[] = [
        uuid_v4(), $saleId, $prodId, $itemName, $cat, $qty, $unitPrice, $unitCost, $sub, $cSub,
      ];
    }

    $pdo->beginTransaction();
    try {
      $pdo->prepare('INSERT INTO sales (id, sold_at, method, total_amount, total_cost, note, staff_name, demo) VALUES (?, ?, ?, ?, ?, ?, ?, 0)')
          ->execute([$saleId, $soldAt, $cleanMethod, $totalAmount, $totalCost, $note, substr($user['name'], 0, 120)]);
      $insIt = $pdo->prepare('INSERT INTO sale_items (id, sale_id, product_id, item_name, category, qty, unit_price, unit_cost, subtotal, cost_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      foreach ($preparedItems as $row) $insIt->execute($row);
      add_audit($pdo, $user['name'], 'Pesanan kasir', implode(', ', $summaryParts) . ' — Rp ' . number_format($totalAmount, 0, ',', '.') . " ($cleanMethod)");
      bump_rev($pdo);
      $pdo->commit();
      return ['saleId' => $saleId, 'data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'sale_delete' && $method === 'POST') {
    require_owner($pdo);
    $saleId = trim((string)($body['saleId'] ?? ''));
    $pdo->beginTransaction();
    try {
      $st = $pdo->prepare('SELECT id, total_amount, method, staff_name FROM sales WHERE id = ? LIMIT 1');
      $st->execute([$saleId]);
      $row = $st->fetch();
      if (!$row) throw new HttpException(404, 'Pesanan tidak ditemukan.');
      $pdo->prepare('DELETE FROM sale_items WHERE sale_id = ?')->execute([$saleId]);
      $pdo->prepare('DELETE FROM sales WHERE id = ?')->execute([$saleId]);
      add_audit($pdo, $user['name'], 'Hapus pesanan kasir', 'Rp ' . number_format((int)$row['total_amount'], 0, ',', '.') . " ({$row['method']}) · kasir {$row['staff_name']}");
      bump_rev($pdo);
      $pdo->commit();
      return ['data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'expense_save' && $method === 'POST') {
    require_owner($pdo);
    $title = substr(trim((string)($body['title'] ?? '')), 0, 160);
    $amount = (int)($body['amount'] ?? -1);
    $note = substr(trim((string)($body['note'] ?? '')), 0, 255);
    $spentRaw = trim((string)($body['spentAt'] ?? ''));
    $spentAt = $spentRaw !== '' ? (format_local_iso($spentRaw) ?: now_iso()) : now_iso();
    if ($title === '' || $amount < 0) {
      throw new HttpException(400, 'Keterangan modal dan nominal wajib valid.');
    }
    $exId = uuid_v4();
    $pdo->prepare('INSERT INTO expenses (id, spent_at, title, amount, note, staff_name, demo) VALUES (?, ?, ?, ?, ?, ?, 0)')
        ->execute([$exId, $spentAt, $title, $amount, $note, substr($user['name'], 0, 120)]);
    add_audit($pdo, $user['name'], 'Catat modal', "$title — Rp " . number_format($amount, 0, ',', '.'));
    bump_rev($pdo);
    return ['expenseId' => $exId, 'data' => build_snapshot($pdo, $user)];
  }

  if ($route === 'expense_delete' && $method === 'POST') {
    require_owner($pdo);
    $expenseId = trim((string)($body['expenseId'] ?? ''));
    $st = $pdo->prepare('SELECT id, title, amount FROM expenses WHERE id = ? LIMIT 1');
    $st->execute([$expenseId]);
    $row = $st->fetch();
    if (!$row) throw new HttpException(404, 'Catatan modal tidak ditemukan.');
    $pdo->prepare('DELETE FROM expenses WHERE id = ?')->execute([$expenseId]);
    add_audit($pdo, $user['name'], 'Hapus catatan modal', "{$row['title']} — Rp " . number_format((int)$row['amount'], 0, ',', '.'));
    bump_rev($pdo);
    return ['data' => build_snapshot($pdo, $user)];
  }

  if ($route === 'staff_create' && $method === 'POST') {
    require_owner($pdo);
    $name = substr(trim((string)($body['name'] ?? '')), 0, 120);
    $email = strtolower(trim((string)($body['email'] ?? '')));
    $pass = (string)($body['password'] ?? '');
    $role = ($body['role'] ?? 'staff') === 'owner' ? 'owner' : 'staff';
    if ($name === '' || !valid_login_id($email) || strlen($pass) < 6) {
      throw new HttpException(400, 'Nama, username/email valid, dan password minimal 6 karakter wajib diisi.');
    }
    $chk = $pdo->prepare('SELECT id FROM users WHERE email = ?');
    $chk->execute([$email]);
    if ($chk->fetch()) throw new HttpException(400, 'Username atau email sudah terdaftar.');
    $pdo->prepare('INSERT INTO users (id, name, email, password_hash, role, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
        ->execute([uuid_v4(), $name, $email, password_hash($pass, PASSWORD_DEFAULT), $role, now_iso()]);
    add_audit($pdo, $user['name'], 'Tambah akun staf', "$name ($email · $role)");
    bump_rev($pdo);
    return ['data' => build_snapshot($pdo, $user)];
  }

  if ($route === 'staff_toggle' && $method === 'POST') {
    require_owner($pdo);
    $uid = trim((string)($body['userId'] ?? ''));
    if ($uid === $user['id']) throw new HttpException(400, 'Tidak bisa menonaktifkan akun sendiri.');
    $st = $pdo->prepare('SELECT id, name, active FROM users WHERE id = ?');
    $st->execute([$uid]);
    $target = $st->fetch();
    if (!$target) throw new HttpException(404, 'Akun tidak ditemukan.');
    $next = (int)$target['active'] === 1 ? 0 : 1;
    $pdo->prepare('UPDATE users SET active = ? WHERE id = ?')->execute([$next, $uid]);
    if ($next === 0) $pdo->prepare('DELETE FROM user_sessions WHERE user_id = ?')->execute([$uid]);
    add_audit($pdo, $user['name'], $next ? 'Aktifkan akun' : 'Nonaktifkan akun', $target['name']);
    bump_rev($pdo);
    return ['data' => build_snapshot($pdo, $user)];
  }

  if ($route === 'staff_reset_password' && $method === 'POST') {
    require_owner($pdo);
    $uid = trim((string)($body['userId'] ?? ''));
    $pass = (string)($body['newPassword'] ?? '');
    if (strlen($pass) < 6) throw new HttpException(400, 'Password baru minimal 6 karakter.');
    $st = $pdo->prepare('SELECT id, name, email FROM users WHERE id = ? LIMIT 1');
    $st->execute([$uid]);
    $target = $st->fetch();
    if (!$target) throw new HttpException(404, 'Akun tidak ditemukan.');
    $pdo->prepare('UPDATE users SET password_hash = ? WHERE id = ?')->execute([password_hash($pass, PASSWORD_DEFAULT), $uid]);
    if ($uid !== $user['id']) {
      $pdo->prepare('DELETE FROM user_sessions WHERE user_id = ?')->execute([$uid]);
    }
    add_audit($pdo, $user['name'], 'Reset password akun', "{$target['name']} ({$target['email']})");
    bump_rev($pdo);
    return ['data' => build_snapshot($pdo, $user)];
  }

  if ($route === 'demo_clear' && $method === 'POST') {
    require_owner($pdo);
    $pdo->beginTransaction();
    try {
      $pdo->exec('DELETE FROM payments WHERE demo = 1 OR member_id IN (SELECT id FROM members WHERE demo = 1)');
      $pdo->exec('DELETE FROM sale_items WHERE sale_id IN (SELECT id FROM sales WHERE demo = 1)');
      $pdo->exec('DELETE FROM sales WHERE demo = 1');
      $pdo->exec('DELETE FROM expenses WHERE demo = 1');
      $pdo->exec('DELETE FROM sessions WHERE demo = 1 OR member_id IN (SELECT id FROM members WHERE demo = 1)');
      $pdo->exec('DELETE FROM denied WHERE demo = 1 OR member_id IN (SELECT id FROM members WHERE demo = 1)');
      $pdo->exec('DELETE FROM members WHERE demo = 1');
      add_audit($pdo, $user['name'], 'Hapus data demo', 'Data demo dibersihkan');
      bump_rev($pdo);
      $pdo->commit();
      return ['data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'demo_seed' && $method === 'POST') {
    require_owner($pdo);
    $members = $body['members'] ?? [];
    $sessions = $body['sessions'] ?? [];
    $denied = $body['denied'] ?? [];
    $payments = $body['payments'] ?? [];
    if (!is_array($members) || !count($members)) throw new HttpException(400, 'Payload demo kosong.');
    $pdo->beginTransaction();
    try {
      $insM = $pdo->prepare('INSERT INTO members (id, code, token, name, phone, gender, plan_id, start_date, end_date, start_at, end_at, status, note, photo, created_at, demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)');
      foreach ($members as $m) {
        $code = next_member_code($pdo);
        $insM->execute([
          (string)$m['id'], $code, (string)$m['token'], (string)$m['name'], (string)($m['phone'] ?? ''),
          (string)($m['gender'] ?? ''), $m['planId'] ?? null, $m['start'] ?? null, $m['end'] ?? null,
          $m['startAt'] ?? null, $m['endAt'] ?? null,
          (string)($m['status'] ?? 'active'), (string)($m['note'] ?? 'DATA DEMO'), null, (string)$m['createdAt'],
        ]);
      }
      $insS = $pdo->prepare('INSERT INTO sessions (id, member_id, in_at, out_at, out_type, door, staff_name, note, demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)');
      foreach ($sessions as $s) {
        $insS->execute([(string)$s['id'], (string)$s['memberId'], (string)$s['in'], $s['out'] ?? null, $s['outType'] ?? null, (string)($s['door'] ?? ''), (string)($s['staff'] ?? 'Demo'), (string)($s['note'] ?? '')]);
      }
      $insD = $pdo->prepare('INSERT INTO denied (id, member_id, raw_code, at, reason, door, demo) VALUES (?, ?, ?, ?, ?, ?, 1)');
      foreach ($denied as $x) {
        $insD->execute([(string)$x['id'], $x['memberId'] ?? null, (string)($x['raw'] ?? ''), (string)$x['at'], (string)$x['reason'], (string)($x['door'] ?? '')]);
      }
      $insPay = $pdo->prepare('INSERT INTO payments (id, member_id, plan_id, plan_name, amount, method, kind, note, staff_name, paid_at, demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)');
      foreach ($payments as $p) {
        $insPay->execute([
          (string)$p['id'], (string)$p['memberId'], $p['planId'] ?? null, (string)($p['planName'] ?? ''),
          max(0, (int)($p['amount'] ?? 0)), (string)($p['method'] ?? 'Tunai'), (string)($p['kind'] ?? 'new'),
          (string)($p['note'] ?? ''), (string)($p['staff'] ?? 'Demo'), (string)($p['paidAt'] ?? now_iso()),
        ]);
      }
      add_audit($pdo, $user['name'], 'Isi data demo', count($members) . ' member demo');
      bump_rev($pdo);
      $pdo->commit();
      return ['data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  if ($route === 'import_json' && $method === 'POST') {
    require_owner($pdo);
    $snap = $body['snapshot'] ?? null;
    if (!is_array($snap) || !is_array($snap['members'] ?? null) || !is_array($snap['sessions'] ?? null)) {
      throw new HttpException(400, 'Format cadangan JSON tidak valid.');
    }
    $pdo->beginTransaction();
    try {
      $pdo->exec('DELETE FROM payments');
      $pdo->exec('DELETE FROM sale_items');
      $pdo->exec('DELETE FROM sales');
      $pdo->exec('DELETE FROM expenses');
      $pdo->exec('DELETE FROM sessions');
      $pdo->exec('DELETE FROM denied');
      $pdo->exec('DELETE FROM members');
      if (is_array($snap['plans'] ?? null) && count($snap['plans'])) {
        $pdo->exec('DELETE FROM plans');
        $insP = $pdo->prepare('INSERT INTO plans (id, name, days, price, sort_order) VALUES (?, ?, ?, ?, ?)');
        foreach (array_values($snap['plans']) as $i => $p) {
          $insP->execute([(string)$p['id'], (string)$p['name'], max(1, (int)$p['days']), ($p['price'] ?? null) === null ? null : (int)$p['price'], $i + 1]);
        }
      }
      if (is_array($snap['products'] ?? null)) {
        $pdo->exec('DELETE FROM products');
        $insPr = $pdo->prepare('INSERT INTO products (id, name, price, cost, sort_order) VALUES (?, ?, ?, ?, ?)');
        foreach (array_values($snap['products']) as $i => $pr) {
          $insPr->execute([(string)$pr['id'], (string)$pr['name'], max(0, (int)($pr['price'] ?? 0)), max(0, (int)($pr['cost'] ?? 0)), $i + 1]);
        }
      }
      if (is_array($snap['settings'] ?? null)) {
        $st = $snap['settings'];
        $pdo->prepare('UPDATE settings SET gym_name=?, open_time=?, close_time=?, capacity=?, debounce_sec=?, forget_hours=?, updated_at=? WHERE id=1')
            ->execute([
              substr((string)($st['gymName'] ?? 'Vano Gym'), 0, 120),
              (string)($st['openTime'] ?? '06:00'),
              (string)($st['closeTime'] ?? '22:00'),
              max(1, (int)($st['capacity'] ?? 50)),
              max(0, (int)($st['debounceSec'] ?? 60)),
              max(1, (int)($st['forgetHours'] ?? 4)),
              now_iso(),
            ]);
      }
      $insM = $pdo->prepare('INSERT INTO members (id, code, token, name, phone, gender, plan_id, start_date, end_date, start_at, end_at, status, note, photo, created_at, demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      $maxSeq = (int)($snap['seq'] ?? 0);
      foreach ($snap['members'] as $m) {
        if (preg_match('/(\d+)$/', (string)($m['code'] ?? ''), $mm)) $maxSeq = max($maxSeq, (int)$mm[1]);
        $insM->execute([
          (string)$m['id'], (string)$m['code'], (string)$m['token'], (string)$m['name'], (string)($m['phone'] ?? ''),
          (string)($m['gender'] ?? ''), $m['planId'] ?? null, $m['start'] ?? null, $m['end'] ?? null,
          $m['startAt'] ?? null, $m['endAt'] ?? null,
          (string)($m['status'] ?? 'active'), (string)($m['note'] ?? ''), $m['photo'] ?? null, (string)($m['createdAt'] ?? now_iso()), !empty($m['demo']) ? 1 : 0,
        ]);
      }
      $pdo->prepare("UPDATE meta SET v = ? WHERE k = 'seq'")->execute([(string)$maxSeq]);

      $insS = $pdo->prepare('INSERT INTO sessions (id, member_id, in_at, out_at, out_type, door, staff_name, note, demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      foreach ($snap['sessions'] as $s) {
        $insS->execute([(string)$s['id'], (string)$s['memberId'], (string)$s['in'], $s['out'] ?? null, $s['outType'] ?? null, (string)($s['door'] ?? ''), (string)($s['staff'] ?? ''), (string)($s['note'] ?? ''), !empty($s['demo']) ? 1 : 0]);
      }
      $insD = $pdo->prepare('INSERT INTO denied (id, member_id, raw_code, at, reason, door, demo) VALUES (?, ?, ?, ?, ?, ?, ?)');
      foreach (($snap['denied'] ?? []) as $x) {
        $insD->execute([(string)$x['id'], $x['memberId'] ?? null, (string)($x['raw'] ?? ''), (string)$x['at'], (string)$x['reason'], (string)($x['door'] ?? ''), !empty($x['demo']) ? 1 : 0]);
      }
      $insPay = $pdo->prepare('INSERT INTO payments (id, member_id, plan_id, plan_name, amount, method, kind, note, staff_name, paid_at, demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      foreach (($snap['payments'] ?? []) as $p) {
        $insPay->execute([
          (string)$p['id'], (string)$p['memberId'], $p['planId'] ?? null, (string)($p['planName'] ?? ''),
          max(0, (int)($p['amount'] ?? 0)), (string)($p['method'] ?? 'Tunai'), (string)($p['kind'] ?? 'manual'),
          (string)($p['note'] ?? ''), (string)($p['staff'] ?? ''), (string)($p['paidAt'] ?? now_iso()), !empty($p['demo']) ? 1 : 0,
        ]);
      }
      $insSl = $pdo->prepare('INSERT INTO sales (id, sold_at, method, total_amount, total_cost, note, staff_name, demo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      $insSi = $pdo->prepare('INSERT INTO sale_items (id, sale_id, product_id, item_name, category, qty, unit_price, unit_cost, subtotal, cost_total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      foreach (($snap['sales'] ?? []) as $sl) {
        $sid = (string)$sl['id'];
        $insSl->execute([$sid, (string)($sl['soldAt'] ?? now_iso()), (string)($sl['method'] ?? 'Tunai'), max(0, (int)($sl['totalAmount'] ?? 0)), max(0, (int)($sl['totalCost'] ?? 0)), (string)($sl['note'] ?? ''), (string)($sl['staff'] ?? ''), !empty($sl['demo']) ? 1 : 0]);
        foreach (($sl['items'] ?? []) as $it) {
          $insSi->execute([(string)($it['id'] ?? uuid_v4()), $sid, $it['productId'] ?? null, (string)$it['itemName'], ($it['category'] ?? 'drink') === 'visit' ? 'visit' : 'drink', max(1, (int)($it['qty'] ?? 1)), max(0, (int)($it['unitPrice'] ?? 0)), max(0, (int)($it['unitCost'] ?? 0)), max(0, (int)($it['subtotal'] ?? 0)), max(0, (int)($it['costTotal'] ?? 0))]);
        }
      }
      $insEx = $pdo->prepare('INSERT INTO expenses (id, spent_at, title, amount, note, staff_name, demo) VALUES (?, ?, ?, ?, ?, ?, ?)');
      foreach (($snap['expenses'] ?? []) as $ex) {
        $insEx->execute([(string)$ex['id'], (string)($ex['spentAt'] ?? now_iso()), (string)$ex['title'], max(0, (int)($ex['amount'] ?? 0)), (string)($ex['note'] ?? ''), (string)($ex['staff'] ?? ''), !empty($ex['demo']) ? 1 : 0]);
      }
      add_audit($pdo, $user['name'], 'Pulihkan cadangan', count($snap['members']) . ' member, ' . count($snap['sessions']) . ' sesi');
      bump_rev($pdo);
      $pdo->commit();
      return ['data' => build_snapshot($pdo, $user)];
    } catch (Throwable $e) {
      if ($pdo->inTransaction()) $pdo->rollBack();
      throw $e;
    }
  }

  throw new HttpException(404, 'Endpoint tidak ditemukan.');
}

if (PHP_SAPI !== 'cli' && !defined('GYM_API_TEST')) {
  header('Content-Type: application/json; charset=utf-8');
  header('Cache-Control: no-store');
  try {
    $method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
    $route = (string)($_GET['route'] ?? '');
    $res = handle_api_request($method, $route);
    echo json_encode($res, JSON_UNESCAPED_UNICODE);
  } catch (HttpException $e) {
    http_response_code($e->status);
    echo json_encode(['error' => $e->getMessage()], JSON_UNESCAPED_UNICODE);
  } catch (Throwable $e) {
    error_log('Gym API error: ' . $e->getMessage());
    http_response_code(500);
    echo json_encode(['error' => 'Terjadi gangguan pada server. Coba lagi sebentar.'], JSON_UNESCAPED_UNICODE);
  }
}
