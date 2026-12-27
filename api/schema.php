<?php
declare(strict_types=1);

function ensure_schema(PDO $pdo): void {
  static $done = false;
  if ($done) return;
  $isSqlite = db_is_sqlite($pdo);
  $tail = $isSqlite ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
  $bigText = $isSqlite ? 'TEXT' : 'MEDIUMTEXT';

  $stmts = [
    "CREATE TABLE IF NOT EXISTS meta (
      k VARCHAR(64) PRIMARY KEY,
      v TEXT NOT NULL
    )$tail",
    "CREATE TABLE IF NOT EXISTS settings (
      id INT PRIMARY KEY,
      gym_name VARCHAR(120) NOT NULL,
      open_time VARCHAR(5) NOT NULL,
      close_time VARCHAR(5) NOT NULL,
      capacity INT NOT NULL,
      debounce_sec INT NOT NULL,
      forget_hours INT NOT NULL,
      updated_at VARCHAR(32) NOT NULL
    )$tail",
    "CREATE TABLE IF NOT EXISTS users (
      id VARCHAR(48) PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      email VARCHAR(160) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      role VARCHAR(16) NOT NULL,
      active TINYINT NOT NULL DEFAULT 1,
      created_at VARCHAR(32) NOT NULL
    )$tail",
    "CREATE TABLE IF NOT EXISTS user_sessions (
      id VARCHAR(48) PRIMARY KEY,
      token_hash VARCHAR(64) NOT NULL UNIQUE,
      user_id VARCHAR(48) NOT NULL,
      expires_at VARCHAR(32) NOT NULL,
      created_at VARCHAR(32) NOT NULL
    )$tail",
    "CREATE TABLE IF NOT EXISTS login_attempts (
      ip_key VARCHAR(128) PRIMARY KEY,
      fails INT NOT NULL,
      reset_at VARCHAR(32) NOT NULL
    )$tail",
    "CREATE TABLE IF NOT EXISTS plans (
      id VARCHAR(48) PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      days INT NOT NULL,
      price BIGINT NULL,
      sort_order INT NOT NULL DEFAULT 0
    )$tail",
    "CREATE TABLE IF NOT EXISTS members (
      id VARCHAR(48) PRIMARY KEY,
      code VARCHAR(24) NOT NULL UNIQUE,
      token VARCHAR(32) NOT NULL UNIQUE,
      name VARCHAR(140) NOT NULL,
      phone VARCHAR(40) NOT NULL DEFAULT '',
      gender VARCHAR(20) NOT NULL DEFAULT '',
      plan_id VARCHAR(48) NULL,
      start_date VARCHAR(10) NULL,
      end_date VARCHAR(10) NULL,
      start_at VARCHAR(32) NULL,
      end_at VARCHAR(32) NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'active',
      note TEXT NOT NULL,
      photo $bigText NULL,
      created_at VARCHAR(32) NOT NULL,
      demo TINYINT NOT NULL DEFAULT 0
    )$tail",
    $isSqlite
      ? "CREATE TABLE IF NOT EXISTS sessions (
          id VARCHAR(48) PRIMARY KEY,
          member_id VARCHAR(48) NOT NULL,
          in_at VARCHAR(32) NOT NULL,
          out_at VARCHAR(32) NULL,
          out_type VARCHAR(16) NULL,
          door VARCHAR(60) NOT NULL DEFAULT '',
          staff_name VARCHAR(120) NOT NULL DEFAULT '',
          note TEXT NOT NULL,
          demo TINYINT NOT NULL DEFAULT 0
        )"
      : "CREATE TABLE IF NOT EXISTS sessions (
          id VARCHAR(48) PRIMARY KEY,
          member_id VARCHAR(48) NOT NULL,
          in_at VARCHAR(32) NOT NULL,
          out_at VARCHAR(32) NULL,
          out_type VARCHAR(16) NULL,
          door VARCHAR(60) NOT NULL DEFAULT '',
          staff_name VARCHAR(120) NOT NULL DEFAULT '',
          note TEXT NOT NULL,
          demo TINYINT NOT NULL DEFAULT 0,
          INDEX idx_ses_member (member_id),
          INDEX idx_ses_in (in_at),
          INDEX idx_ses_out (out_at)
        )$tail",
    $isSqlite
      ? "CREATE TABLE IF NOT EXISTS denied (
          id VARCHAR(48) PRIMARY KEY,
          member_id VARCHAR(48) NULL,
          raw_code VARCHAR(80) NOT NULL DEFAULT '',
          at VARCHAR(32) NOT NULL,
          reason VARCHAR(160) NOT NULL,
          door VARCHAR(60) NOT NULL DEFAULT '',
          demo TINYINT NOT NULL DEFAULT 0
        )"
      : "CREATE TABLE IF NOT EXISTS denied (
          id VARCHAR(48) PRIMARY KEY,
          member_id VARCHAR(48) NULL,
          raw_code VARCHAR(80) NOT NULL DEFAULT '',
          at VARCHAR(32) NOT NULL,
          reason VARCHAR(160) NOT NULL,
          door VARCHAR(60) NOT NULL DEFAULT '',
          demo TINYINT NOT NULL DEFAULT 0,
          INDEX idx_den_at (at)
        )$tail",
    "CREATE TABLE IF NOT EXISTS audit_logs (
      id VARCHAR(48) PRIMARY KEY,
      at VARCHAR(32) NOT NULL,
      staff_name VARCHAR(120) NOT NULL,
      action VARCHAR(80) NOT NULL,
      detail TEXT NOT NULL
    )$tail",
    $isSqlite
      ? "CREATE TABLE IF NOT EXISTS payments (
          id VARCHAR(48) PRIMARY KEY,
          member_id VARCHAR(48) NOT NULL,
          plan_id VARCHAR(48) NULL,
          plan_name VARCHAR(100) NOT NULL DEFAULT '',
          amount BIGINT NOT NULL DEFAULT 0,
          method VARCHAR(24) NOT NULL DEFAULT 'Tunai',
          kind VARCHAR(20) NOT NULL DEFAULT 'extend',
          note VARCHAR(255) NOT NULL DEFAULT '',
          staff_name VARCHAR(120) NOT NULL DEFAULT '',
          paid_at VARCHAR(32) NOT NULL,
          demo TINYINT NOT NULL DEFAULT 0
        )"
      : "CREATE TABLE IF NOT EXISTS payments (
          id VARCHAR(48) PRIMARY KEY,
          member_id VARCHAR(48) NOT NULL,
          plan_id VARCHAR(48) NULL,
          plan_name VARCHAR(100) NOT NULL DEFAULT '',
          amount BIGINT NOT NULL DEFAULT 0,
          method VARCHAR(24) NOT NULL DEFAULT 'Tunai',
          kind VARCHAR(20) NOT NULL DEFAULT 'extend',
          note VARCHAR(255) NOT NULL DEFAULT '',
          staff_name VARCHAR(120) NOT NULL DEFAULT '',
          paid_at VARCHAR(32) NOT NULL,
          demo TINYINT NOT NULL DEFAULT 0,
          INDEX idx_pay_at (paid_at),
          INDEX idx_pay_member (member_id)
        )$tail",
    "CREATE TABLE IF NOT EXISTS products (
      id VARCHAR(48) PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      price BIGINT NOT NULL DEFAULT 0,
      cost BIGINT NOT NULL DEFAULT 0,
      sort_order INT NOT NULL DEFAULT 0
    )$tail",
    $isSqlite
      ? "CREATE TABLE IF NOT EXISTS sales (
          id VARCHAR(48) PRIMARY KEY,
          sold_at VARCHAR(32) NOT NULL,
          method VARCHAR(24) NOT NULL DEFAULT 'Tunai',
          total_amount BIGINT NOT NULL DEFAULT 0,
          total_cost BIGINT NOT NULL DEFAULT 0,
          note VARCHAR(255) NOT NULL DEFAULT '',
          staff_name VARCHAR(120) NOT NULL DEFAULT '',
          demo TINYINT NOT NULL DEFAULT 0
        )"
      : "CREATE TABLE IF NOT EXISTS sales (
          id VARCHAR(48) PRIMARY KEY,
          sold_at VARCHAR(32) NOT NULL,
          method VARCHAR(24) NOT NULL DEFAULT 'Tunai',
          total_amount BIGINT NOT NULL DEFAULT 0,
          total_cost BIGINT NOT NULL DEFAULT 0,
          note VARCHAR(255) NOT NULL DEFAULT '',
          staff_name VARCHAR(120) NOT NULL DEFAULT '',
          demo TINYINT NOT NULL DEFAULT 0,
          INDEX idx_sales_at (sold_at)
        )$tail",
    $isSqlite
      ? "CREATE TABLE IF NOT EXISTS sale_items (
          id VARCHAR(48) PRIMARY KEY,
          sale_id VARCHAR(48) NOT NULL,
          product_id VARCHAR(48) NULL,
          item_name VARCHAR(120) NOT NULL,
          category VARCHAR(24) NOT NULL DEFAULT 'drink',
          qty INT NOT NULL DEFAULT 1,
          unit_price BIGINT NOT NULL DEFAULT 0,
          unit_cost BIGINT NOT NULL DEFAULT 0,
          subtotal BIGINT NOT NULL DEFAULT 0,
          cost_total BIGINT NOT NULL DEFAULT 0
        )"
      : "CREATE TABLE IF NOT EXISTS sale_items (
          id VARCHAR(48) PRIMARY KEY,
          sale_id VARCHAR(48) NOT NULL,
          product_id VARCHAR(48) NULL,
          item_name VARCHAR(120) NOT NULL,
          category VARCHAR(24) NOT NULL DEFAULT 'drink',
          qty INT NOT NULL DEFAULT 1,
          unit_price BIGINT NOT NULL DEFAULT 0,
          unit_cost BIGINT NOT NULL DEFAULT 0,
          subtotal BIGINT NOT NULL DEFAULT 0,
          cost_total BIGINT NOT NULL DEFAULT 0,
          INDEX idx_sale_items_sale (sale_id)
        )$tail",
    $isSqlite
      ? "CREATE TABLE IF NOT EXISTS expenses (
          id VARCHAR(48) PRIMARY KEY,
          spent_at VARCHAR(32) NOT NULL,
          title VARCHAR(160) NOT NULL,
          amount BIGINT NOT NULL DEFAULT 0,
          note VARCHAR(255) NOT NULL DEFAULT '',
          staff_name VARCHAR(120) NOT NULL DEFAULT '',
          demo TINYINT NOT NULL DEFAULT 0
        )"
      : "CREATE TABLE IF NOT EXISTS expenses (
          id VARCHAR(48) PRIMARY KEY,
          spent_at VARCHAR(32) NOT NULL,
          title VARCHAR(160) NOT NULL,
          amount BIGINT NOT NULL DEFAULT 0,
          note VARCHAR(255) NOT NULL DEFAULT '',
          staff_name VARCHAR(120) NOT NULL DEFAULT '',
          demo TINYINT NOT NULL DEFAULT 0,
          INDEX idx_expenses_at (spent_at)
        )$tail",
  ];

  foreach ($stmts as $sql) {
    $pdo->exec($sql);
  }
  if ($isSqlite) {
    $pdo->exec('CREATE INDEX IF NOT EXISTS idx_ses_member ON sessions(member_id)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS idx_ses_in ON sessions(in_at)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS idx_ses_out ON sessions(out_at)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS idx_den_at ON denied(at)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS idx_pay_at ON payments(paid_at)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS idx_pay_member ON payments(member_id)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS idx_sales_at ON sales(sold_at)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id)');
    $pdo->exec('CREATE INDEX IF NOT EXISTS idx_expenses_at ON expenses(spent_at)');
  }

  $hasStartAt = false;
  if ($isSqlite) {
    $cols = $pdo->query('PRAGMA table_info(members)')->fetchAll();
    foreach ($cols as $col) {
      if (($col['name'] ?? '') === 'start_at') { $hasStartAt = true; break; }
    }
    if (!$hasStartAt) {
      $pdo->exec('ALTER TABLE members ADD COLUMN start_at VARCHAR(32) NULL');
      $pdo->exec('ALTER TABLE members ADD COLUMN end_at VARCHAR(32) NULL');
    }
  } else {
    $hasStartAt = (bool)$pdo->query("SHOW COLUMNS FROM members LIKE 'start_at'")->fetch();
    if (!$hasStartAt) {
      $pdo->exec('ALTER TABLE members ADD COLUMN start_at VARCHAR(32) NULL AFTER start_date, ADD COLUMN end_at VARCHAR(32) NULL AFTER end_date');
    }
  }

  if (!$hasStartAt) {
    // Migrasi satu kali untuk member yang sudah ada agar masa aktif dihitung presisi per jam daftar.
    $planDays = [];
    foreach ($pdo->query('SELECT id, days FROM plans')->fetchAll() as $pl) {
      $planDays[$pl['id']] = max(1, (int)$pl['days']);
    }
    $rows = $pdo->query('SELECT id, plan_id, start_date, end_date, created_at FROM members WHERE start_at IS NULL AND start_date IS NOT NULL AND end_date IS NOT NULL')->fetchAll();
    $upd = $pdo->prepare('UPDATE members SET start_at = ?, end_at = ?, end_date = ? WHERE id = ?');
    $bumped = false;
    foreach ($rows as $row) {
      $sd = (string)$row['start_date'];
      $ed = (string)$row['end_date'];
      $ca = (string)($row['created_at'] ?? '');
      $startAt = ($ca !== '' && substr($ca, 0, 10) === $sd) ? $ca : ($sd . 'T00:00:00+07:00');
      $sTs = strtotime($startAt);
      if ($sTs === false) { $startAt = $sd . 'T00:00:00+07:00'; $sTs = strtotime($startAt); }
      $days = isset($planDays[$row['plan_id'] ?? '']) ? $planDays[$row['plan_id']] : null;
      if ($days !== null && $ed === date('Y-m-d', strtotime($sd . ' +' . ($days - 1) . ' days'))) {
        $eTs = $sTs + $days * 86400;
        $endAt = date('c', $eTs);
        $ed = date('Y-m-d', $eTs);
      } else {
        $endAt = $ed . 'T23:59:59+07:00';
      }
      $upd->execute([$startAt, $endAt, $ed, $row['id']]);
      $bumped = true;
    }
    if ($bumped) {
      $curRev = (int)($pdo->query("SELECT v FROM meta WHERE k = 'rev'")->fetchColumn() ?: 1);
      $pdo->prepare('UPDATE meta SET v = ? WHERE k = ?')->execute([(string)($curRev + 1), 'rev']);
    }
  }

  $ign = $isSqlite ? 'INSERT OR IGNORE' : 'INSERT IGNORE';
  $pdo->prepare("$ign INTO meta (k, v) VALUES (?, ?)")->execute(['rev', '1']);
  $pdo->prepare("$ign INTO meta (k, v) VALUES (?, ?)")->execute(['seq', '0']);
  $pdo->prepare("$ign INTO settings (id, gym_name, open_time, close_time, capacity, debounce_sec, forget_hours, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?)")
      ->execute(['Vano Gym', '06:00', '22:00', 50, 60, 4, now_iso()]);

  $planCount = (int)$pdo->query('SELECT COUNT(*) FROM plans')->fetchColumn();
  if ($planCount === 0) {
    $defaults = [
      ['p-harian', 'Harian', 1, null, 1],
      ['p-mingguan', 'Mingguan', 7, null, 2],
      ['p-bulanan', 'Bulanan', 30, null, 3],
      ['p-3bulan', '3 Bulan', 90, null, 4],
      ['p-6bulan', '6 Bulan', 180, null, 5],
      ['p-tahunan', 'Tahunan', 365, null, 6],
    ];
    $ins = $pdo->prepare("$ign INTO plans (id, name, days, price, sort_order) VALUES (?, ?, ?, ?, ?)");
    foreach ($defaults as $p) $ins->execute($p);
  }

  $done = true;
}
