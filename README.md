# Web Absensi Gym (Online — Vano Gym)

Aplikasi web absensi member gym berbasis QR lewat kamera HP (termasuk iPhone Safari), tablet, scanner USB, atau laptop, tersambung ke database online **MySQL** dengan sinkronisasi otomatis antar perangkat dan ekspor **Excel (`.xlsx`)**.

Alamat produksi: `https://vanogym.infinityfreeapp.com/`

## Fitur Utama

- **Database Online & Sinkron Otomatis:** seluruh data member, sesi keluar-masuk, penolakan, pengaturan, paket, dan audit log disimpan di MySQL dan tersinkron otomatis setiap 4 detik di semua HP/PC yang masuk. Jika koneksi internet terputus sebentar saat scan, hasil disimpan di antrean offline dan otomatis terkirim saat online kembali.
- **Login Email & Password (Owner & Staf):**
  - Pendaftaran pertama membuat akun **Owner**; setelah itu pendaftaran umum tertutup otomatis.
  - **Owner** dapat menambah atau menonaktifkan akun kasir/staf dari menu **Pengaturan**, mengatur jam operasional, paket harga, dan memulihkan cadangan `.json`.
- **Check-in & Check-out QR Otomatis:** satu QR per member; scan pertama dicatat **MASUK**, scan berikutnya **KELUAR** lengkap tanggal, jam sampai detik, dan durasi latihan.
- **Kamera HP/iPhone & Scan Foto QR:** mendukung kamera belakang otomatis (`facingMode: environment`), pergantian lensa, lampu senter, unggah/potret foto QR, input kode/nama manual, dan scanner USB.
- **Validasi Masuk & Auto Check-out:** menolak otomatis jika paket berakhir, belum ada paket, cuti, nonaktif, blacklist, di luar jam operasional, atau kapasitas penuh. Sesi lupa keluar ditutup otomatis saat jam tutup (`Otomatis (tutup)`).
- **Kartu Member QR:** token acak 20 karakter, siap cetak atau unduh `.png`.
- **Laporan Harian / Mingguan / Bulanan / Tahunan & Excel (`.xlsx`):** dilengkapi rumus Excel (`COUNTIFS`, `AVERAGEIFS`, `SUMIFS`).
- **Tema Terang & Tema Gelap**, responsif untuk HP dan desktop.

## Cara Update Otomatis (`deploy.bat`)

1. Klik dua kali **`deploy.bat`**.
2. Script menjalankan uji logika JS, membuat commit ke branch `main`, lalu mengirim ke GitHub.
3. GitHub Actions (`.github/workflows/deploy.yml`) otomatis:
   - Memeriksa sintaks JS & PHP serta menjalankan `tests/logic.test.mjs` dan `tests/api.test.php`.
   - Mengunggah file web terbaru ke `vanogym.infinityfreeapp.com` lewat FTP **tanpa menghapus atau mengubah isi database MySQL**.

## Menjalankan Mode Lokal (Pengembangan / Demo Offline)

```bat
node serve.mjs
```

Buka `http://localhost:5173`. Tanpa backend PHP, aplikasi berjalan otomatis di mode lokal (`localStorage`).

## Pengujian

```bat
node tests/logic.test.mjs
php tests/api.test.php
```
