# Guru Notch v2.4 (Windows Installer)

Aplikasi **Dynamic Island** bergaya *Dark Modern* yang ringkas, penuh warna, bisa digeser bebas ke mana saja, dan selalu tampil di lapisan paling atas (*Always On Top*). Proyek ini fokus hanya membangun **Windows Installer (`GuruNotch-Setup.exe`)** agar tampil rapi di **Installed apps**, cepat dibuka, dan bersih saat di-uninstall.

## Fitur & Perbaikan Final (v2.4)
- **Geser Bebas Anti-Nempel & Anti-Putus:** Tahan lalu geser langsung pada kapsul (atau *header* panel detail) untuk memindahkan posisi ke mana saja — termasuk lintas monitor. Saat digeser, jendela mengaktifkan fokus sementara agar Windows menangkap pelepasan mouse (*mouse release*) dengan akurat, lalu otomatis kembali *non-focusable* begitu dilepas.
- **Posisi Tersimpan, Kunci Posisi & Smart Expand:** Posisi terakhir tersimpan otomatis; tersedia opsi **Kunci Posisi Notch** dan **Reset Posisi Tengah Atas**. Jika kapsul di dekat tepi bawah layar lalu diklik, panel otomatis menyesuaikan agar tidak terpotong.
- **Khusus Installer (`GuruNotch-Setup.exe`) + Uninstall Bersih:** Konfigurasi `package.json` dan GitHub Actions fokus pada 1 target NSIS (`--publish never`), dilengkapi skrip `build/installer.nsh` yang otomatis menghapus shortcut *Startup* `GuruNotch.lnk` bila aplikasi di-uninstall.
- **Tahan Sleep/Wake & Pengingat Lebih Akurat:** Menggunakan `powerMonitor` agar otomatis kembali *Always On Top* setelah laptop bangun dari *sleep*, lebar kapsul diperluas ke `500px` agar 4 lencana tetap muat nyaman, dan pengingat sebelum sholat/selesai kelas tetap berbunyi meski laptop baru dibuka di dalam rentang pengingat.
- **Anti-Blank pada Ghost Spectre & Dual-GPU:** Akselerasi GPU dimatikan secara default (bisa diaktifkan dengan `--enable-gpu`), bebas `backdrop-filter`, tersedia **Mode Latar Solid**, penyimpanan file tahan kunci antivirus Windows, serta log otomatis (`%APPDATA%\guru-notch\logs\gurunotch.log`).

## Cara Build di GitHub Actions
1. Timpa seluruh isi repositori GitHub dengan isi folder `GuruNotch-Desktop` v2.4 (pastikan folder `.github/workflows/build-windows.yml` dan `build/installer.nsh` ikut terunggah).
2. Setelah di-*push*, GitHub Actions otomatis membangun **`GuruNotch-Setup.exe`**.
3. Buka tab **Actions** → pilih run terbaru → unduh artefak **`GuruNotch-Setup-v2.4`** → jalankan `GuruNotch-Setup.exe`.

## Shortcut Cepat
- `Ctrl + Shift + G` — Sembunyikan / Tampilkan Notch
- `Ctrl + Shift + N` — Buka / Tutup Panel Detail
- `Esc` — Tutup Panel Detail / Batalkan Geser
