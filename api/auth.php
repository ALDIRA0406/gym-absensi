<?php
declare(strict_types=1);

const SESS_COOKIE = 'gym_sess';
const SESS_DAYS = 14;

function is_https_req(): bool {
  if (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') return true;
  if (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https') return true;
  return (int)($_SERVER['SERVER_PORT'] ?? 0) === 443;
}

function set_session_cookie(string $token, int $expiresTs): void {
  if (PHP_SAPI === 'cli' || headers_sent()) return;
  setcookie(SESS_COOKIE, $token, [
    'expires' => $expiresTs,
    'path' => '/',
    'secure' => is_https_req(),
    'httponly' => true,
    'samesite' => 'Lax',
  ]);
}

function current_session_token(): string {
  return (string)($_COOKIE[SESS_COOKIE] ?? '');
}

function create_user_session(PDO $pdo, string $userId): string {
  $token = bin2hex(random_bytes(32));
  $hash = hash('sha256', $token);
  $expTs = time() + SESS_DAYS * 86400;
  $expIso = date('c', $expTs);
  $pdo->prepare('INSERT INTO user_sessions (id, token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
      ->execute([uuid_v4(), $hash, $userId, $expIso, now_iso()]);
  // Bersihkan sesi yang sudah kadaluarsa sesekali
  $pdo->prepare('DELETE FROM user_sessions WHERE expires_at <= ?')->execute([now_iso()]);
  set_session_cookie($token, $expTs);
  return $token;
}

function clear_user_session(PDO $pdo): void {
  $token = current_session_token();
  if ($token !== '') {
    $pdo->prepare('DELETE FROM user_sessions WHERE token_hash = ?')->execute([hash('sha256', $token)]);
  }
  set_session_cookie('', time() - 3600);
}

function current_user(PDO $pdo): ?array {
  $token = current_session_token();
  if ($token === '') return null;
  $hash = hash('sha256', $token);
  $st = $pdo->prepare(
    'SELECT u.id, u.name, u.email, u.role, u.active, s.expires_at
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
     LIMIT 1'
  );
  $st->execute([$hash]);
  $row = $st->fetch();
  if (!$row) return null;
  if (strtotime($row['expires_at']) <= time() || (int)$row['active'] !== 1) {
    $pdo->prepare('DELETE FROM user_sessions WHERE token_hash = ?')->execute([$hash]);
    return null;
  }
  return [
    'id' => $row['id'],
    'name' => $row['name'],
    'email' => $row['email'],
    'role' => $row['role'],
  ];
}

function require_auth(PDO $pdo): array {
  $u = current_user($pdo);
  if (!$u) throw new HttpException(401, 'Sesi berakhir atau belum masuk. Silakan login kembali.');
  return $u;
}

function require_owner(PDO $pdo): array {
  $u = require_auth($pdo);
  if ($u['role'] !== 'owner') throw new HttpException(403, 'Hanya Owner yang dapat melakukan tindakan ini.');
  return $u;
}

function throttle_key(string $email): string {
  $ip = (string)($_SERVER['REMOTE_ADDR'] ?? 'cli');
  return hash('sha256', $ip . '|' . strtolower(trim($email)));
}

function check_login_throttle(PDO $pdo, string $email): void {
  $k = throttle_key($email);
  $st = $pdo->prepare('SELECT fails, reset_at FROM login_attempts WHERE ip_key = ?');
  $st->execute([$k]);
  $row = $st->fetch();
  if ($row && strtotime($row['reset_at']) > time() && (int)$row['fails'] >= 8) {
    throw new HttpException(429, 'Terlalu banyak percobaan gagal. Tunggu 10 menit lalu coba lagi.');
  }
}

function record_login_fail(PDO $pdo, string $email): void {
  $k = throttle_key($email);
  $st = $pdo->prepare('SELECT fails, reset_at FROM login_attempts WHERE ip_key = ?');
  $st->execute([$k]);
  $row = $st->fetch();
  $now = time();
  if ($row && strtotime($row['reset_at']) > $now) {
    $pdo->prepare('UPDATE login_attempts SET fails = fails + 1 WHERE ip_key = ?')->execute([$k]);
  } else {
    $reset = date('c', $now + 600);
    $pdo->prepare('DELETE FROM login_attempts WHERE ip_key = ?')->execute([$k]);
    $pdo->prepare('INSERT INTO login_attempts (ip_key, fails, reset_at) VALUES (?, 1, ?)')->execute([$k, $reset]);
  }
}

function clear_login_fail(PDO $pdo, string $email): void {
  $pdo->prepare('DELETE FROM login_attempts WHERE ip_key = ?')->execute([throttle_key($email)]);
}
