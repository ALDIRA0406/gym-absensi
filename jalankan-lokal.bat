@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js belum terinstal. Unduh di https://nodejs.org/
  pause
  exit /b 1
)
echo Membuka Absensi Gym di http://localhost:5173 ...
start "" "http://localhost:5173"
node serve.mjs
pause
