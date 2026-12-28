@echo off
title Guru Notch v2.4 - Build Setup EXE
echo ============================================
echo   GURU NOTCH v2.4 - Build Windows Installer
echo ============================================
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] Node.js belum terpasang di Windows Anda.
  echo Unduh Node.js LTS di https://nodejs.org lalu coba lagi.
  pause
  exit /b 1
)
if not exist "node_modules" (
  echo [1/2] Mengunduh dependensi Electron & Builder...
  call npm install --no-audit --no-fund
)
echo [2/2] Membuat dist\GuruNotch-Setup.exe...
call npm run build
echo.
if exist "dist\GuruNotch-Setup.exe" (
  echo [BERHASIL] Installer siap di folder dist\GuruNotch-Setup.exe
  explorer dist
) else (
  echo [GAGAL] Cek pesan error di atas.
)
pause
