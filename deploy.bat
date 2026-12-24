@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"

echo ==================================================
echo   Deploy Otomatis Web Absensi Gym (InfinityFree)
echo ==================================================
echo.

where git >nul 2>nul
if errorlevel 1 (
  echo [GAGAL] Git belum terinstal.
  echo Unduh di: https://git-scm.com/download/win
  goto :fail
)

where node >nul 2>nul
if not errorlevel 1 (
  echo [1/4] Menjalankan uji logika sebelum deploy...
  node tests\logic.test.mjs
  if errorlevel 1 (
    echo.
    echo [GAGAL] Ada pengujian yang gagal. Deploy dibatalkan agar web online tetap aman.
    goto :fail
  )
  echo.
) else (
  echo [Info] Node.js tidak ditemukan di PC ini. Uji logika akan dijalankan otomatis di GitHub Actions.
  echo.
)

if not exist ".git" (
  echo [2/4] Menyiapkan repositori Git lokal...
  git init -b main
  if errorlevel 1 goto :fail
)

for /f "delims=" %%A in ('git config user.name 2^>nul') do set "GIT_NAME=%%A"
for /f "delims=" %%A in ('git config user.email 2^>nul') do set "GIT_EMAIL=%%A"

if not defined GIT_NAME (
  where gh >nul 2>nul
  if not errorlevel 1 (
    for /f "delims=" %%A in ('gh api user --jq ".login" 2^>nul') do set "GIT_NAME=%%A"
  )
)
if not defined GIT_EMAIL (
  where gh >nul 2>nul
  if not errorlevel 1 (
    set "GH_ID="
    set "GH_LG="
    for /f "delims=" %%A in ('gh api user --jq ".id,.login" 2^>nul') do (
      if not defined GH_ID (set "GH_ID=%%A") else set "GH_LG=%%A"
    )
    if defined GH_ID if defined GH_LG set "GIT_EMAIL=!GH_ID!+!GH_LG!@users.noreply.github.com"
  )
)

if not defined GIT_NAME set /p "GIT_NAME=Masukkan nama Anda untuk Git: "
if not defined GIT_EMAIL set /p "GIT_EMAIL=Masukkan email GitHub Anda: "
if not defined GIT_NAME goto :fail
if not defined GIT_EMAIL goto :fail

git config user.name "!GIT_NAME!"
git config user.email "!GIT_EMAIL!"
git config http.sslBackend openssl
git branch -M main

git remote get-url origin >nul 2>nul
if errorlevel 1 goto :first_setup

echo [3/4] Memeriksa perubahan lokal...
git add -A
git diff --cached --quiet
if errorlevel 1 (
  set "COMMIT_MSG="
  set /p "COMMIT_MSG=Catatan pembaruan (tekan Enter untuk otomatis): "
  if not defined COMMIT_MSG (
    for /f "delims=" %%T in ('powershell -NoProfile -Command "Get-Date -Format 'yyyy-MM-dd HH:mm'"') do set "NOW_TS=%%T"
    set "COMMIT_MSG=Pembaruan web !NOW_TS!"
  )
  git commit -m "!COMMIT_MSG!"
  if errorlevel 1 goto :fail
) else (
  echo Tidak ada file baru yang berubah. Tetap memastikan branch main sudah terkirim...
)

echo.
echo [4/4] Mengirim ke GitHub ^(otomatis diuji lalu di-deploy ke vanogym.infinityfreeapp.com^)...
git push -u origin main
if errorlevel 1 (
  echo.
  echo [GAGAL] Push ke GitHub gagal. Periksa koneksi internet atau akses GitHub Anda.
  goto :fail
)
goto :done

:first_setup
echo [3/4] Remote GitHub belum terhubung. Menyiapkan untuk pertama kali...
where gh >nul 2>nul
if errorlevel 1 goto :manual_remote
gh auth status >nul 2>nul
if errorlevel 1 goto :manual_remote

set "GH_USER="
for /f "delims=" %%U in ('gh api user --jq ".login" 2^>nul') do set "GH_USER=%%U"
set "REPO_NAME=gym-absensi"
echo Akun GitHub aktif: !GH_USER!
set /p "REPO_INPUT=Nama repositori GitHub [Enter = gym-absensi]: "
if defined REPO_INPUT set "REPO_NAME=!REPO_INPUT!"

git add -A
git diff --cached --quiet
if errorlevel 1 (
  git commit -m "Demo awal web absensi gym"
  if errorlevel 1 goto :fail
)

echo Membuat repositori !GH_USER!/!REPO_NAME! dan mengirim kode...
gh repo create "!REPO_NAME!" --private --source=. --remote=origin --push
if errorlevel 1 goto :fail
goto :done

:manual_remote
echo.
echo Remote GitHub ^(origin^) belum diatur dan GitHub CLI belum login.
echo Langkah sekali saja:
echo   1. Buat repositori kosong di https://github.com/new
echo   2. Jalankan perintah berikut di folder ini:
echo      git remote add origin https://github.com/USERNAME/NAMA-REPO.git
echo   3. Jalankan ulang deploy.bat ini.
goto :fail

:done
echo.
echo ==================================================
echo   SELESAI! Kode sudah dikirim ke GitHub.
echo ==================================================
where gh >nul 2>nul
if not errorlevel 1 (
  for /f "delims=" %%P in ('gh repo view --json nameWithOwner --jq ".nameWithOwner" 2^>nul') do set "FULL_REPO=%%P"
  if defined FULL_REPO (
    echo Repositori  : https://github.com/!FULL_REPO!
    echo Status build: https://github.com/!FULL_REPO!/actions
    echo Alamat web  : https://vanogym.infinityfreeapp.com/
  )
)
echo.
echo Info penting:
echo - GitHub Actions sedang menguji ^(Node + PHP^) dan mengunggah web ke InfinityFree.
echo - Buka https://vanogym.infinityfreeapp.com/ di HP agar kamera QR bisa digunakan.
echo - Pembaruan kode TIDAK menghapus atau mengubah database MySQL yang sudah ada.
echo.
pause
exit /b 0

:fail
echo.
echo Proses berhenti. Perbaiki pesan di atas lalu jalankan ulang deploy.bat.
pause
exit /b 1
