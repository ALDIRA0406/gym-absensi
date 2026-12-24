# Web Absensi Gym (Demo Awal)

Aplikasi web absensi member gym berbasis QR lewat kamera HP, tablet, atau laptop, dengan rekap **harian, mingguan, bulanan, tahunan**, dan ekspor **Excel (`.xlsx`)**.

## Fitur Demo Awal

- **Check-in & Check-out QR otomatis:** satu QR per member; scan pertama dicatat **MASUK**, scan berikutnya **KELUAR** lengkap tanggal, jam sampai detik, dan durasi latihan.
- **Kamera HP/laptop & input manual:** mendukung kamera belakang/depan lewat `html5-qrcode`, input kode/nama manual, serta scanner USB.
- **Validasi masuk:** menolak otomatis bila paket berakhir, belum ada paket, cuti, nonaktif, blacklist, di luar jam operasional, atau kapasitas penuh. Semua penolakan tetap tercatat.
- **Jeda anti-dobel & auto check-out:** mencegah scan ganda dalam jeda tertentu (default 60 detik) dan menutup sesi lupa keluar saat jam tutup gym (ditandai `Otomatis (tutup)` dan tidak dihitung ke rata-rata durasi).
- **Kartu member ber-QR:** token acak 20 karakter (bukan nomor urut), siap cetak langsung dari halaman profil member.
- **Halaman Sedang di Dalam:** memantau siapa yang sedang berada di gym secara langsung beserta tombol keluarkan manual (wajib alasan, tercatat di audit log).
- **Laporan lengkap & Excel (`.xlsx`):**
  - Rekap periode **Hari / Minggu / Bulan / Tahun** di dalam web.
  - Unduh Excel berisi sheet: `Info`, `Log Kunjungan`, `Penolakan`, `Rekap Harian`, `Rekap Mingguan`, `Rekap Bulanan`, `Rekap Tahunan`, `Rekap Member`, `Jam Ramai`, dan `Member` — dengan rumus Excel (`COUNTIFS`, `AVERAGEIFS`, `SUMIFS`).
- **Tema terang & tema gelap**, responsif untuk HP, tablet, dan desktop.

## Cara Menjalankan di Komputer Sendiri

1. Pastikan **Node.js** sudah terinstal (`node --version`).
2. Jalankan **`jalankan-lokal.bat`** (klik dua kali), atau lewat terminal:
   ```bat
   node serve.mjs
   ```
3. Buka `http://localhost:5173`.

> **Catatan kamera:** Browser modern hanya mengizinkan kamera di `http://localhost` atau alamat **`https://`**. Untuk memakai kamera langsung di HP, deploy ke GitHub Pages (`https://...github.io/...`).

## Cara Deploy Otomatis lewat GitHub (`deploy.bat`)

1. Klik dua kali **`deploy.bat`**.
2. Pada pemakaian pertama, script otomatis menjalankan uji, menyiapkan repositori GitHub via `gh`, mendorong branch `main`, dan mengaktifkan GitHub Pages.
3. Pada pembaruan berikutnya, cukup jalankan **`deploy.bat`** lagi — workflow `.github/workflows/deploy.yml` otomatis menguji kode (`node tests/logic.test.mjs`) lalu memperbarui GitHub Pages tanpa langkah manual.

## Penyimpanan Data (Demo Awal vs Online Penuh)

- **Aman saat update aplikasi:** Memperbarui kode lewat `deploy.bat` dan GitHub Pages **tidak menghapus** data yang sudah tersimpan di browser Anda.
- **Batasan demo awal:** Pada versi demo awal ini, data disimpan di `localStorage` browser perangkat masing-masing (**belum sinkron otomatis antar perangkat/HP secara online**, dan **Google Sheets otomatis belum aktif**). Cadangan/pulihkan `.json` tersedia di menu **Pengaturan**.
- **Tahap berikutnya (jika demo disetujui):** Menyambungkan database online (mis. Firebase Firestore + login staf) agar semua HP/PC membaca dan menulis data yang sama secara real-time, serta sinkronisasi otomatis ke Google Sheets.

## Pengujian

```bat
node tests/logic.test.mjs
```
