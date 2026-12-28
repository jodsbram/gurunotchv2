const {
  app,
  BrowserWindow,
  ipcMain,
  screen,
  Tray,
  Menu,
  globalShortcut,
  nativeImage,
  shell,
  dialog,
  powerMonitor
} = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');

// ==================== KONFIGURASI & FLAG AMAN ====================
const WIN_WIDTH = 520;
const COLLAPSED_HEIGHT = 76;
const EXPANDED_MAX_HEIGHT = 620;
const MAX_LOG_BYTES = 1024 * 1024; // 1 MB

// Hindari konflik GPU / layar kosong pada driver VGA minimal (mis. Ghost Spectre) & dual-GPU Intel+NVIDIA
if (!process.argv.includes('--enable-gpu')) {
  app.disableHardwareAcceleration();
}
// Izinkan audio chime notifikasi berbunyi otomatis tanpa harus klik jendela terlebih dahulu
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

let mainWindow = null;
let tray = null;
let isExpanded = false;
let isQuitting = false;
let aggressiveTopmost = true;
let windowMode = 'transparent'; // 'transparent' | 'solid'
let customPos = null; // null = default tengah atas, atau { x, y }
let lockPosition = false;
let dragState = null; // { offsetX, offsetY, width, height, timer }
let topmostTimer = null;
let resizeDebounceTimer = null;
let blurCollapseTimer = null;
let lastBlurAt = 0;
let selectedDisplayIndex = 0;
let hasShownLaunchBalloon = false;
let logFilePath = null;

// ==================== PENCATAT LOG OTOMATIS ====================
function getDataDir() {
  const dir = path.join(app.getPath('userData'), 'GuruNotchData');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getDataFilePath() {
  return path.join(getDataDir(), 'guru-notch-data.json');
}

function getLogFilePath() {
  if (logFilePath) return logFilePath;
  const dir = path.join(app.getPath('userData'), 'logs');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  logFilePath = path.join(dir, 'gurunotch.log');
  return logFilePath;
}

function writeLog(level, msg, err) {
  try {
    const file = getLogFilePath();
    if (fs.existsSync(file) && fs.statSync(file).size > MAX_LOG_BYTES) {
      const bak = file + '.old';
      if (fs.existsSync(bak)) fs.unlinkSync(bak);
      fs.renameSync(file, bak);
    }
    const ts = new Date().toISOString();
    const detail = err ? ` | ${err.stack || err.message || String(err)}` : '';
    fs.appendFileSync(file, `[${ts}] [${level}] ${msg}${detail}\n`, 'utf-8');
  } catch (_) {
    // Abaikan error penulisan log agar aplikasi tidak crash
  }
}

process.on('uncaughtException', (err) => {
  writeLog('FATAL', 'uncaughtException', err);
});

process.on('unhandledRejection', (reason) => {
  writeLog('ERROR', 'unhandledRejection', reason);
});

// ==================== PENYIMPANAN DATA LOKAL ====================
function loadUserData() {
  try {
    const file = getDataFilePath();
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, 'utf-8');
      return JSON.parse(raw);
    }
  } catch (err) {
    writeLog('ERROR', 'Gagal membaca file data lokal', err);
  }
  return null;
}

function saveUserData(data) {
  const file = getDataFilePath();
  const tempFile = file + '.tmp';
  const payload = JSON.stringify(data, null, 2);
  try {
    fs.writeFileSync(tempFile, payload, 'utf-8');
    try {
      fs.renameSync(tempFile, file);
    } catch (_) {
      // Fallback Windows jika file sedang dikunci sementara oleh antivirus/indexer
      fs.writeFileSync(file, payload, 'utf-8');
      try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); } catch (_) {}
    }
    return { ok: true };
  } catch (err) {
    writeLog('ERROR', 'Gagal menyimpan file data lokal', err);
    return { ok: false, error: err.message };
  }
}

// ==================== AUTO-START WINDOWS (SHORTCUT STARTUP) ====================
function getStartupShortcutPath() {
  return path.join(
    app.getPath('appData'),
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup',
    'GuruNotch.lnk'
  );
}

function getTargetExecutableInfo() {
  if (app.isPackaged) {
    return {
      target: process.execPath,
      args: '',
      cwd: path.dirname(process.execPath)
    };
  }
  return {
    target: process.execPath,
    args: `"${app.getAppPath()}"`,
    cwd: app.getAppPath()
  };
}

function getAutoStartEnabled() {
  try {
    if (process.platform !== 'win32') {
      return !!app.getLoginItemSettings().openAtLogin;
    }
    const lnkPath = getStartupShortcutPath();
    if (!fs.existsSync(lnkPath)) return false;
    const info = shell.readShortcutLink(lnkPath);
    const expected = getTargetExecutableInfo().target;
    return info && info.target && info.target.toLowerCase() === expected.toLowerCase();
  } catch (err) {
    writeLog('WARN', 'Gagal membaca shortcut startup', err);
    return false;
  }
}

function setAutoStartEnabled(enabled) {
  try {
    if (process.platform !== 'win32') {
      app.setLoginItemSettings({ openAtLogin: !!enabled });
      return !!app.getLoginItemSettings().openAtLogin;
    }
    // Bersihkan entri registry lama yang mungkin menunjuk ke folder %TEMP%
    try {
      app.setLoginItemSettings({ openAtLogin: false });
    } catch (_) {}

    const lnkPath = getStartupShortcutPath();
    if (enabled) {
      const startupDir = path.dirname(lnkPath);
      if (!fs.existsSync(startupDir)) {
        fs.mkdirSync(startupDir, { recursive: true });
      }
      const { target, args, cwd } = getTargetExecutableInfo();
      const opts = {
        target,
        cwd,
        description: 'Guru Notch — Dynamic Island Always On Top'
      };
      if (args) opts.args = args;
      if (fs.existsSync(lnkPath)) {
        try { fs.unlinkSync(lnkPath); } catch (_) {}
      }
      const ok = shell.writeShortcutLink(lnkPath, 'create', opts);
      writeLog('INFO', `Set auto-start shortcut (${target}): ok=${ok}`);
      return ok;
    } else {
      if (fs.existsSync(lnkPath)) {
        fs.unlinkSync(lnkPath);
        writeLog('INFO', 'Auto-start shortcut dihapus');
      }
      return false;
    }
  } catch (err) {
    writeLog('ERROR', 'Gagal mengatur auto-start Windows', err);
    return getAutoStartEnabled();
  }
}

// ==================== RESOLUSI ASET IKON (ASAR-UNPACKED AMAN) ====================
function resolveAssetPath(filename) {
  const unpacked = path.join(__dirname.replace('app.asar', 'app.asar.unpacked'), 'assets', filename);
  if (fs.existsSync(unpacked)) return unpacked;
  const normal = path.join(__dirname, 'assets', filename);
  if (fs.existsSync(normal)) return normal;
  return null;
}

function createSafeTrayImage() {
  const candidates = ['tray-icon.png', 'icon.png'];
  for (const name of candidates) {
    const p = resolveAssetPath(name);
    if (p) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) return img;
    }
  }
  // Fallback PNG 16x16 titik biru-hijau agar ikon tray tidak pernah kosong
  const fallbackDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWElEQVQ4T2NkoBAwUqifYdQAhtEwCkbBKBgFo2AUMDIyMv7//z+Dqqoqv7a2Nj8DqeDx48f/GRgYGLS0tPgYGBj4iVHAxMT0/+/fvwwMDAwM5LqQ4YAAABs3F/yE+N3cAAAAAElFTkSuQmCC';
  return nativeImage.createFromDataURL(fallbackDataUrl);
}

// ==================== POSISI, UKURAN, GESER & TOPMOST ====================
function isValidPos(pos) {
  return !!(
    pos &&
    typeof pos.x === 'number' &&
    typeof pos.y === 'number' &&
    Number.isFinite(pos.x) &&
    Number.isFinite(pos.y)
  );
}

function clampNum(val, min, max) {
  if (max < min) return min;
  return Math.max(min, Math.min(max, val));
}

function getTargetDisplay() {
  const displays = screen.getAllDisplays();
  if (!displays || displays.length === 0) return screen.getPrimaryDisplay();
  if (selectedDisplayIndex >= displays.length) selectedDisplayIndex = 0;
  return displays[selectedDisplayIndex];
}

function syncSelectedDisplayIndex(displayId) {
  const displays = screen.getAllDisplays();
  const idx = displays.findIndex((d) => d.id === displayId);
  if (idx >= 0 && idx !== selectedDisplayIndex) {
    selectedDisplayIndex = idx;
    rebuildTrayMenu();
  }
}

function getDesiredBounds(expanded) {
  let display = getTargetDisplay();
  if (isValidPos(customPos)) {
    display = screen.getDisplayNearestPoint({
      x: Math.round(customPos.x),
      y: Math.round(customPos.y)
    }) || display;
  }

  const { x, y, width, height } = display.bounds;
  const targetW = Math.min(WIN_WIDTH, width);
  const targetH = expanded
    ? Math.max(360, Math.min(EXPANDED_MAX_HEIGHT, height - 16))
    : COLLAPSED_HEIGHT;

  if (isValidPos(customPos)) {
    const clampedX = Math.round(clampNum(customPos.x, x, x + width - targetW));
    const maxY = y + height - targetH;
    const clampedY = Math.round(clampNum(customPos.y, y, maxY));
    return { x: clampedX, y: clampedY, width: targetW, height: targetH };
  }

  const targetX = Math.round(x + (width - targetW) / 2);
  const targetY = Math.round(y);
  return { x: targetX, y: targetY, width: targetW, height: targetH };
}

function applyWindowBounds(expanded) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const bounds = getDesiredBounds(expanded);
    mainWindow.setResizable(true);
    mainWindow.setBounds(bounds, false);
    mainWindow.setResizable(false);
  } catch (err) {
    writeLog('WARN', 'Gagal mengatur ukuran/posisi jendela', err);
  }
}

function persistPositionToDisk() {
  try {
    const saved = loadUserData() || { settings: {} };
    saved.settings = {
      ...(saved.settings || {}),
      customPos,
      lockPosition
    };
    saveUserData(saved);
  } catch (err) {
    writeLog('WARN', 'Gagal menyimpan posisi kustom', err);
  }
}

function stepDrag() {
  if (!dragState || !mainWindow || mainWindow.isDestroyed()) {
    stopDrag(false);
    return;
  }
  try {
    const cursor = screen.getCursorScreenPoint();
    const displays = screen.getAllDisplays();
    const nearest = screen.getDisplayNearestPoint(cursor) || getTargetDisplay();

    // Izinkan geser antar-monitor secara horizontal, tetap aman di batas vertikal monitor aktif
    let minX = nearest.bounds.x;
    let maxX = nearest.bounds.x + nearest.bounds.width - dragState.width;
    if (displays && displays.length > 1) {
      minX = Math.min(...displays.map((d) => d.bounds.x));
      maxX = Math.max(...displays.map((d) => d.bounds.x + d.bounds.width)) - dragState.width;
    }

    const minY = nearest.bounds.y;
    const maxY = nearest.bounds.y + nearest.bounds.height - dragState.height;
    const nx = Math.round(clampNum(cursor.x - dragState.offsetX, minX, maxX));
    const ny = Math.round(clampNum(cursor.y - dragState.offsetY, minY, maxY));

    // Gunakan setBounds dengan width & height tetap agar bebas drift pada DPI scaling Windows
    mainWindow.setBounds(
      { x: nx, y: ny, width: dragState.width, height: dragState.height },
      false
    );
  } catch (_) {}
}

function startDrag() {
  if (!mainWindow || mainWindow.isDestroyed() || lockPosition) return;
  stopDrag(false);
  try {
    const cursor = screen.getCursorScreenPoint();
    const currentBounds = mainWindow.getBounds();
    const desired = getDesiredBounds(isExpanded);
    const wasExpanded = isExpanded;
    dragState = {
      offsetX: cursor.x - currentBounds.x,
      offsetY: cursor.y - currentBounds.y,
      width: desired.width,
      height: desired.height,
      startedAt: Date.now(),
      tempFocused: !wasExpanded,
      timer: null
    };
    setClickThrough(mainWindow, false);
    if (!wasExpanded) {
      // Aktifkan fokus sementara agar Win32 SetCapture menangkap pointerup di mana pun di layar
      mainWindow.setFocusable(true);
      mainWindow.focus();
    }
    stepDrag();
    dragState.timer = setInterval(stepDrag, 16);
  } catch (err) {
    writeLog('WARN', 'Gagal memulai drag jendela', err);
    stopDrag(false);
  }
}

function stopDrag(commit = true, notifyCancel = false) {
  if (!dragState) return;
  if (dragState.timer) clearInterval(dragState.timer);
  const fixedW = dragState.width;
  const fixedH = dragState.height;
  const restoreNonFocusable = dragState.tempFocused && !isExpanded;
  dragState = null;

  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      if (commit) {
        const b = mainWindow.getBounds();
        const centerPt = {
          x: Math.round(b.x + fixedW / 2),
          y: Math.round(b.y + fixedH / 2)
        };
        const disp = screen.getDisplayNearestPoint(centerPt) || getTargetDisplay();
        const finalX = Math.round(clampNum(b.x, disp.bounds.x, disp.bounds.x + disp.bounds.width - fixedW));
        const finalY = Math.round(clampNum(b.y, disp.bounds.y, disp.bounds.y + disp.bounds.height - fixedH));

        mainWindow.setBounds({ x: finalX, y: finalY, width: fixedW, height: fixedH }, false);
        customPos = { x: finalX, y: finalY };
        syncSelectedDisplayIndex(disp.id);
        persistPositionToDisk();
        mainWindow.webContents.send('position-changed', customPos);
      }

      if (restoreNonFocusable) {
        if (mainWindow.isFocused()) mainWindow.blur();
        mainWindow.setFocusable(false);
        setClickThrough(mainWindow, true);
      }
      if (notifyCancel) {
        mainWindow.webContents.send('drag-cancelled');
      }
      enforceTopmost();
    } catch (err) {
      writeLog('WARN', 'Gagal menyelesaikan drag jendela', err);
    }
  }
}

function resetToTopCenter() {
  stopDrag(false);
  customPos = null;
  persistPositionToDisk();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  applyWindowBounds(isExpanded);
  if (!mainWindow.isVisible()) mainWindow.showInactive();
  enforceTopmost();
  mainWindow.webContents.send('position-changed', null);
}

function enforceTopmost() {
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
  try {
    // Tingkat 'screen-saver' + level 1 adalah lapisan topmost tertinggi di Windows
    mainWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    if (process.platform !== 'win32') {
      mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }
    if (!isExpanded) {
      mainWindow.moveTop();
    }
  } catch (_) {}
}

function startTopmostWatcher() {
  if (topmostTimer) clearInterval(topmostTimer);
  topmostTimer = setInterval(() => {
    if (aggressiveTopmost && !dragState && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
      enforceTopmost();
    }
  }, 1500);
}

function setClickThrough(win, ignore) {
  if (!win || win.isDestroyed()) return;
  try {
    if (ignore && windowMode === 'transparent' && !isExpanded && !dragState) {
      win.setIgnoreMouseEvents(true, { forward: true });
    } else {
      win.setIgnoreMouseEvents(false);
    }
  } catch (_) {}
}

function collapseWindow(sendEvent = true) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  isExpanded = false;
  try {
    if (mainWindow.isFocused()) mainWindow.blur();
    mainWindow.setFocusable(false);
    applyWindowBounds(false);
    setClickThrough(mainWindow, true);
    enforceTopmost();
    if (sendEvent) {
      mainWindow.webContents.send('force-collapse');
    }
  } catch (err) {
    writeLog('WARN', 'Gagal menutup panel detail', err);
  }
}

function expandWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (blurCollapseTimer) {
    clearTimeout(blurCollapseTimer);
    blurCollapseTimer = null;
  }
  isExpanded = true;
  try {
    applyWindowBounds(true);
    setClickThrough(mainWindow, false);
    mainWindow.setFocusable(true);
    mainWindow.show();
    mainWindow.focus();
    enforceTopmost();
  } catch (err) {
    writeLog('WARN', 'Gagal membuka panel detail', err);
  }
}

function toggleVisibility() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible()) {
    collapseWindow(true);
    mainWindow.hide();
  } else {
    applyWindowBounds(false);
    mainWindow.showInactive();
    setClickThrough(mainWindow, true);
    enforceTopmost();
  }
}

// ==================== PEMBUATAN JENDELA UTAMA ====================
function createWindow() {
  const saved = loadUserData();
  if (saved && saved.settings) {
    if (typeof saved.settings.aggressiveTopmost === 'boolean') {
      aggressiveTopmost = saved.settings.aggressiveTopmost;
    }
    if (saved.settings.windowMode === 'solid' || saved.settings.windowMode === 'transparent') {
      windowMode = saved.settings.windowMode;
    }
    if (isValidPos(saved.settings.customPos)) {
      customPos = { x: Math.round(saved.settings.customPos.x), y: Math.round(saved.settings.customPos.y) };
    }
    if (typeof saved.settings.lockPosition === 'boolean') {
      lockPosition = saved.settings.lockPosition;
    }
  }

  // Argumen CLI darurat jika user ingin memaksa mode solid
  if (process.argv.includes('--solid')) {
    windowMode = 'solid';
  }

  const isTransparent = windowMode === 'transparent';
  const initialBounds = getDesiredBounds(false);
  const winIconPath = resolveAssetPath('icon.png') || resolveAssetPath('icon.ico');

  mainWindow = new BrowserWindow({
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    transparent: isTransparent,
    backgroundColor: isTransparent ? '#00000000' : '#0b0f19',
    frame: false,
    thickFrame: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    focusable: false,
    show: false,
    icon: winIconPath || undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      sandbox: true
    }
  });

  mainWindow.setSkipTaskbar(true);

  let revealed = false;
  function revealWindow(reason) {
    if (revealed || !mainWindow || mainWindow.isDestroyed() || isQuitting) return;
    revealed = true;
    writeLog('INFO', `Menampilkan jendela Guru Notch (trigger=${reason}, mode=${windowMode})`);
    applyWindowBounds(false);
    mainWindow.showInactive();
    setClickThrough(mainWindow, true);
    enforceTopmost();
    startTopmostWatcher();
    mainWindow.webContents.send('window-mode-changed', windowMode);

    if (tray && process.platform === 'win32' && !hasShownLaunchBalloon) {
      hasShownLaunchBalloon = true;
      try {
        tray.displayBalloon({
          title: 'Guru Notch Aktif',
          content: 'Kapsul aktif! Tahan & geser untuk pindah posisi, atau tekan Ctrl+Shift+G untuk sembunyi/tampil.',
          iconType: 'info'
        });
      } catch (_) {}
    }
  }

  mainWindow.once('ready-to-show', () => revealWindow('ready-to-show'));
  mainWindow.webContents.once('did-finish-load', () => {
    setTimeout(() => revealWindow('did-finish-load'), 120);
  });
  // Failsafe: tetap tampilkan jika ready-to-show tidak terpicu pada driver tertentu
  setTimeout(() => revealWindow('failsafe-timeout'), 1800);

  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    writeLog('ERROR', `Gagal memuat UI (${code}): ${desc} @ ${url}`);
  });

  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    writeLog('ERROR', `Renderer process berhenti: ${details.reason} (exitCode=${details.exitCode})`);
    if (!isQuitting && details.reason !== 'clean-exit') {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.reload();
        }
      }, 1000);
    }
  });

  mainWindow.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    if (level >= 3) {
      writeLog('RENDERER_ERR', `${message} (${path.basename(sourceId || '')}:${line})`);
    }
  });

  mainWindow.on('show', () => {
    enforceTopmost();
  });

  mainWindow.on('blur', () => {
    if (dragState) {
      if (Date.now() - dragState.startedAt < 250) return;
      stopDrag(true, true);
    }
    if (!isExpanded || !mainWindow || mainWindow.isDestroyed()) return;
    lastBlurAt = Date.now();
    if (blurCollapseTimer) clearTimeout(blurCollapseTimer);
    blurCollapseTimer = setTimeout(() => {
      if (isExpanded && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) {
        collapseWindow(true);
      }
    }, 120);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const htmlFile = path.join(__dirname, 'renderer', 'index.html');
  mainWindow.loadFile(htmlFile).catch((err) => {
    writeLog('FATAL', 'Gagal menjalankan loadFile index.html', err);
    dialog.showErrorBox('Guru Notch Error', `Gagal memuat antarmuka:\n${err.message}`);
  });
}

function recreateWindowWithMode(newMode) {
  if (newMode !== 'transparent' && newMode !== 'solid') return;
  if (windowMode === newMode && mainWindow && !mainWindow.isDestroyed()) return;
  stopDrag(false);
  windowMode = newMode;
  isExpanded = false;
  try {
    const saved = loadUserData() || { settings: {} };
    saved.settings = { ...(saved.settings || {}), windowMode: newMode };
    saveUserData(saved);
  } catch (_) {}
  writeLog('INFO', `Mengganti mode jendela ke: ${windowMode}`);
  const old = mainWindow;
  mainWindow = null;
  if (old && !old.isDestroyed()) {
    old.removeAllListeners('closed');
    old.destroy();
  }
  createWindow();
  rebuildTrayMenu();
}

// ==================== SYSTEM TRAY ====================
function createTray() {
  const trayIcon = createSafeTrayImage();
  tray = new Tray(trayIcon);
  tray.setToolTip('Guru Notch v2.4 — Always On Top');
  rebuildTrayMenu();

  tray.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!mainWindow.isVisible()) {
      applyWindowBounds(false);
      mainWindow.showInactive();
      setClickThrough(mainWindow, true);
      enforceTopmost();
      return;
    }
    // Cegah re-open langsung jika barusan tertutup akibat klik ikon tray
    if (Date.now() - lastBlurAt < 350) return;
    mainWindow.webContents.send('toggle-expand');
  });
}

function rebuildTrayMenu() {
  if (!tray) return;
  const displays = screen.getAllDisplays();
  const primaryId = screen.getPrimaryDisplay().id;
  const displaySubmenu = displays.map((d, idx) => ({
    label: `Monitor ${idx + 1} (${d.bounds.width}×${d.bounds.height})${d.id === primaryId ? ' — Utama' : ''}`,
    type: 'radio',
    checked: idx === selectedDisplayIndex,
    click: () => {
      selectedDisplayIndex = idx;
      resetToTopCenter();
    }
  }));

  const menu = Menu.buildFromTemplate([
    { label: 'Guru Notch v2.4', enabled: false },
    { type: 'separator' },
    {
      label: 'Buka / Tutup Panel Detail (Ctrl+Shift+N)',
      click: () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (!mainWindow.isVisible()) {
          mainWindow.showInactive();
        }
        mainWindow.webContents.send('toggle-expand');
      }
    },
    {
      label: 'Tampilkan / Sembunyikan Notch (Ctrl+Shift+G)',
      click: () => toggleVisibility()
    },
    {
      label: 'Reset Posisi Tengah Atas',
      click: () => resetToTopCenter()
    },
    {
      label: 'Kunci Posisi Notch',
      type: 'checkbox',
      checked: lockPosition,
      click: (item) => {
        lockPosition = !!item.checked;
        if (lockPosition) stopDrag(false);
        persistPositionToDisk();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('lock-position-changed', lockPosition);
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Mode Game Fullscreen (Topmost Agresif)',
      type: 'checkbox',
      checked: aggressiveTopmost,
      click: (item) => {
        aggressiveTopmost = item.checked;
        if (aggressiveTopmost) enforceTopmost();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('topmost-changed', aggressiveTopmost);
        }
      }
    },
    {
      label: 'Mode Latar Solid (Jika Transparan Blank)',
      type: 'checkbox',
      checked: windowMode === 'solid',
      click: (item) => {
        const nextMode = item.checked ? 'solid' : 'transparent';
        recreateWindowWithMode(nextMode);
      }
    },
    { label: 'Pilih Monitor', submenu: displaySubmenu },
    {
      label: 'Jalankan Otomatis Saat Windows Menyala',
      type: 'checkbox',
      checked: getAutoStartEnabled(),
      click: (item) => {
        const result = setAutoStartEnabled(item.checked);
        rebuildTrayMenu();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('autostart-changed', result);
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Buka Folder Data',
      click: () => { shell.openPath(getDataDir()); }
    },
    {
      label: 'Buka File Log',
      click: () => { shell.openPath(getLogFilePath()); }
    },
    { type: 'separator' },
    {
      label: 'Keluar Guru Notch',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);

  tray.setContextMenu(menu);
}

// ==================== FETCH JADWAL SHOLAT (DENGAN REDIRECT) ====================
function httpGetJson(url, hopsLeft = 3) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 12000 }, (res) => {
      if (
        res.statusCode >= 300 &&
        res.statusCode < 400 &&
        res.headers.location &&
        hopsLeft > 0
      ) {
        res.resume();
        const nextUrl = new URL(res.headers.location, url).toString();
        return httpGetJson(nextUrl, hopsLeft - 1).then(resolve, reject);
      }

      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          return reject(new Error(`Server merespons status ${res.statusCode}`));
        }
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(new Error('Format respons bukan JSON yang valid'));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('Koneksi timeout (cek internet Anda)'));
    });
    req.on('error', (err) => reject(err));
  });
}

async function fetchPrayerMonth(city, year, month) {
  const safeCity = String(city || 'Tangerang Selatan').trim() || 'Tangerang Selatan';
  const safeYear = Number(year);
  const safeMonth = Number(month);
  if (!safeYear || safeMonth < 1 || safeMonth > 12) {
    throw new Error('Bulan atau tahun tidak valid');
  }

  const url = `https://api.aladhan.com/v1/calendarByCity/${safeYear}/${safeMonth}?city=${encodeURIComponent(safeCity)}&country=Indonesia&method=20`;
  const json = await httpGetJson(url);

  if (!json || json.code !== 200 || !Array.isArray(json.data)) {
    throw new Error('Format data jadwal sholat tidak valid');
  }

  const daysMap = {};
  const cleanTime = (str) => String(str || '00:00').split(' ')[0].trim();

  for (const item of json.data) {
    const gDate = item && item.date && item.date.gregorian;
    const hDate = item && item.date && item.date.hijri;
    if (!gDate || !gDate.date || !item.timings) continue;

    const parts = gDate.date.split('-'); // DD-MM-YYYY
    if (parts.length !== 3) continue;
    const key = `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;

    daysMap[key] = {
      Subuh: cleanTime(item.timings.Fajr),
      Dzuhur: cleanTime(item.timings.Dhuhr),
      Ashar: cleanTime(item.timings.Asr),
      Maghrib: cleanTime(item.timings.Maghrib),
      Isya: cleanTime(item.timings.Isha),
      hijri: hDate && hDate.month ? `${hDate.day} ${hDate.month.en} ${hDate.year} H` : ''
    };
  }

  if (Object.keys(daysMap).length === 0) {
    throw new Error('Data jadwal sholat kosong untuk kota tersebut');
  }

  return {
    ok: true,
    city: safeCity,
    monthKey: `${safeYear}-${String(safeMonth).padStart(2, '0')}`,
    fetchedAt: new Date().toISOString(),
    days: daysMap
  };
}

// ==================== KUNCI INSTANSI TUNGGAL & LIFECYCLE ====================
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    writeLog('INFO', 'second-instance terdeteksi, memunculkan jendela aktif');
    if (mainWindow && !mainWindow.isDestroyed()) {
      applyWindowBounds(isExpanded);
      if (!mainWindow.isVisible()) mainWindow.showInactive();
      setClickThrough(mainWindow, !isExpanded);
      enforceTopmost();
      mainWindow.webContents.send('ping-visible');
    } else {
      createWindow();
    }
  });

  app.on('child-process-gone', (_e, details) => {
    writeLog('WARN', `Child process berhenti: type=${details.type}, reason=${details.reason}`);
  });

  // IPC Handlers
  ipcMain.on('set-ignore-mouse', (_event, ignore) => {
    setClickThrough(mainWindow, !!ignore);
  });

  ipcMain.on('set-expanded', (_event, expanded) => {
    if (expanded) expandWindow();
    else collapseWindow(false);
  });

  ipcMain.on('set-topmost-aggressive', (_event, enabled) => {
    aggressiveTopmost = !!enabled;
    if (aggressiveTopmost) enforceTopmost();
    rebuildTrayMenu();
  });

  ipcMain.on('set-window-mode', (_event, mode) => {
    recreateWindowWithMode(mode);
  });

  ipcMain.handle('load-data', () => loadUserData());
  ipcMain.handle('save-data', (_event, data) => {
    const safeData = data && typeof data === 'object' ? data : {};
    safeData.settings = {
      ...(safeData.settings || {}),
      customPos,
      lockPosition
    };
    return saveUserData(safeData);
  });

  ipcMain.on('drag-start', () => startDrag());
  ipcMain.on('drag-move', () => stepDrag());
  ipcMain.on('drag-end', () => stopDrag(true));
  ipcMain.on('set-lock-position', (_event, locked) => {
    lockPosition = !!locked;
    if (lockPosition) stopDrag(false);
    persistPositionToDisk();
    rebuildTrayMenu();
  });

  ipcMain.handle('fetch-prayer-month', async (_event, payload) => {
    try {
      const { city, year, month } = payload || {};
      return await fetchPrayerMonth(city, year, month);
    } catch (err) {
      writeLog('WARN', 'Gagal fetch jadwal sholat', err);
      return { ok: false, error: err.message || 'Gagal mengambil jadwal sholat' };
    }
  });

  ipcMain.handle('get-autostart', () => getAutoStartEnabled());
  ipcMain.handle('set-autostart', (_event, enabled) => {
    const result = setAutoStartEnabled(enabled);
    rebuildTrayMenu();
    return result;
  });

  ipcMain.handle('get-window-mode', () => windowMode);
  ipcMain.on('open-log', () => { shell.openPath(getLogFilePath()); });
  ipcMain.on('reset-position', () => resetToTopCenter());
  ipcMain.on('hide-app', () => toggleVisibility());
  ipcMain.on('quit-app', () => {
    isQuitting = true;
    app.quit();
  });

  app.whenReady().then(() => {
    writeLog('INFO', `Memulai Guru Notch v2.4.0 (packaged=${app.isPackaged}, gpuEnabled=${process.argv.includes('--enable-gpu')})`);
    createTray();
    createWindow();

    const debouncedReposition = () => {
      if (resizeDebounceTimer) clearTimeout(resizeDebounceTimer);
      resizeDebounceTimer = setTimeout(() => {
        applyWindowBounds(isExpanded);
        enforceTopmost();
      }, 220);
    };

    screen.on('display-metrics-changed', debouncedReposition);
    screen.on('display-added', () => { debouncedReposition(); rebuildTrayMenu(); });
    screen.on('display-removed', () => { debouncedReposition(); rebuildTrayMenu(); });

    powerMonitor.on('resume', () => {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
          applyWindowBounds(isExpanded);
          enforceTopmost();
        }
      }, 800);
    });

    try {
      globalShortcut.register('CommandOrControl+Shift+G', () => toggleVisibility());
      globalShortcut.register('CommandOrControl+Shift+N', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (!mainWindow.isVisible()) {
          mainWindow.showInactive();
        }
        mainWindow.webContents.send('toggle-expand');
      });
    } catch (err) {
      writeLog('WARN', 'Gagal mendaftarkan shortcut global', err);
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('will-quit', () => {
    stopDrag(false);
    if (topmostTimer) clearInterval(topmostTimer);
    if (resizeDebounceTimer) clearTimeout(resizeDebounceTimer);
    if (blurCollapseTimer) clearTimeout(blurCollapseTimer);
    try { globalShortcut.unregisterAll(); } catch (_) {}
  });

  app.on('window-all-closed', () => {
    // Tetap hidup di System Tray kecuali ditutup eksplisit
  });
}
