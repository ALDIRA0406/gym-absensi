<?php
declare(strict_types=1);

date_default_timezone_set('Asia/Jakarta');

function load_config(): ?array {
  $envPath = getenv('GYM_CONFIG_PATH');
  $path = $envPath && is_string($envPath) ? $envPath : __DIR__ . '/config.php';
  if (!is_file($path)) return null;
  $cfg = require $path;
  if (!is_array($cfg)) return null;
  if (($cfg['db_driver'] ?? 'mysql') === 'mysql') {
    if (empty($cfg['db_host']) || empty($cfg['db_name']) || empty($cfg['db_user'])) return null;
  }
  return $cfg;
}

function get_pdo(): PDO {
  static $pdo = null;
  if ($pdo instanceof PDO) return $pdo;
  $cfg = load_config();
  if (!$cfg) throw new RuntimeException('Konfigurasi database belum diatur.');

  $driver = $cfg['db_driver'] ?? 'mysql';
  if ($driver === 'sqlite') {
    $dsn = 'sqlite:' . ($cfg['db_path'] ?? (__DIR__ . '/data/gym.sqlite'));
    $pdo = new PDO($dsn, null, null, [
      PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
      PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $pdo->exec('PRAGMA foreign_keys = ON;');
  } else {
    $dsn = sprintf('mysql:host=%s;dbname=%s;charset=utf8mb4', $cfg['db_host'], $cfg['db_name']);
    $pdo = new PDO($dsn, $cfg['db_user'], (string)($cfg['db_pass'] ?? ''), [
      PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
      PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
      PDO::ATTR_EMULATE_PREPARES => false,
    ]);
  }
  require_once __DIR__ . '/schema.php';
  ensure_schema($pdo);
  ensure_bootstrap_owner($pdo, $cfg);
  return $pdo;
}

function ensure_bootstrap_owner(PDO $pdo, array $cfg): void {
  $bo = $cfg['bootstrap_owner'] ?? null;
  if (!is_array($bo)) return;
  $login = strtolower(trim((string)($bo['login'] ?? '')));
  $name = trim((string)($bo['name'] ?? 'Owner')) ?: 'Owner';
  $hash = (string)($bo['password_hash'] ?? '');
  if ($login === '' || $hash === '') return;

  $ownerCnt = (int)$pdo->query("SELECT COUNT(*) FROM users WHERE role = 'owner'")->fetchColumn();
  if ($ownerCnt > 0) return;

  $chk = $pdo->prepare('SELECT id FROM users WHERE email = ? LIMIT 1');
  $chk->execute([$login]);
  if ($chk->fetch()) return;

  $pdo->prepare("INSERT INTO users (id, name, email, password_hash, role, active, created_at) VALUES (?, ?, ?, ?, 'owner', 1, ?)")
      ->execute([uuid_v4(), $name, $login, $hash, now_iso()]);
  $pdo->prepare('INSERT INTO audit_logs (id, at, staff_name, action, detail) VALUES (?, ?, ?, ?, ?)')
      ->execute([uuid_v4(), now_iso(), $name, 'Setup owner', "Akun owner awal disiapkan ($login)"]);
}

function db_is_sqlite(PDO $pdo): bool {
  return $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite';
}

function now_iso(): string {
  return (new DateTimeImmutable('now'))->format('Y-m-d\TH:i:s.vP');
}

function uuid_v4(): string {
  $b = random_bytes(16);
  $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
  $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
  return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
}

function random_qr_token(int $len = 20): string {
  $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  $max = strlen($alphabet) - 1;
  $out = '';
  for ($i = 0; $i < $len; $i++) {
    $out .= $alphabet[random_int(0, $max)];
  }
  return $out;
}
