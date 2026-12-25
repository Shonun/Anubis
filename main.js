const { app, BrowserWindow, Tray, Menu, nativeImage, dialog, shell, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { execFile, spawn } = require('child_process');

const CHAT_URL = 'https://technic-solution.de:9119/voice/hud.html';
const CHAT_ORIGIN = new URL(CHAT_URL).origin;
const HELPER_URL = 'http://127.0.0.1:8765/status';
const HELPER_DIR = path.join(process.env.LOCALAPPDATA || '', 'AnubisClientHelper');
const MANIFEST_URL = 'https://technic-solution.de:9119/voice/install.json';
const UPDATE_SCRIPT = path.join(__dirname, 'update-desktop.ps1');

let mainWindow = null;
let searchWindow = null;
let tray = null;
let helperInfo = { ok: false, version: '-', pid: '-' };
let updateInfo = null;
let autoUpdate = false;
let isQuitting = false;

function checkHelper() {
  return new Promise((resolve) => {
    const req = http.get(HELPER_URL, { timeout: 2500 }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const info = JSON.parse(data);
          resolve({
            ok: info.ok === true,
            version: info.version || '-',
            pid: info.pid || '-'
          });
        } catch (err) {
          resolve({ ok: false, version: '-', pid: '-' });
        }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); resolve({ ok: false, version: '-', pid: '-' }); });
    req.on('error', () => resolve({ ok: false, version: '-', pid: '-' }));
  });
}

function compareVersions(a, b) {
  const pa = String(a).split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split('.').map((x) => parseInt(x, 10) || 0);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

async function getJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function checkForUpdates() {
  try {
    const manifest = await getJson(MANIFEST_URL);
    const desktop = manifest.desktop;
    const desktopNew = !!(desktop && desktop.version && compareVersions(desktop.version, app.getVersion()) > 0);
    const helperNew = !!(manifest.version && helperInfo.ok && compareVersions(String(manifest.version), String(helperInfo.version)) > 0);
    return { manifest, desktopNew, helperNew };
  } catch (err) {
    return null;
  }
}

function runUpdate() {
  const installDir = path.dirname(process.execPath);
  const script = path.join(installDir, 'update-desktop.ps1');
  try {
    const bundled = path.join(__dirname, 'update-desktop.ps1');
    if (fs.existsSync(bundled)) fs.writeFileSync(script, fs.readFileSync(bundled));
  } catch (err) {
    dialog.showErrorBox('Anubis', 'Update-Skript konnte nicht vorbereitet werden:\n' + err.message);
    return;
  }
  if (!fs.existsSync(script)) {
    dialog.showErrorBox('Anubis', 'Update-Skript nicht gefunden:\n' + script);
    return;
  }
  dialog.showMessageBoxSync({
    type: 'info',
    buttons: ['Starten'],
    defaultButton: 0,
    title: 'Anubis Update',
    message: 'Update wird installiert.\nDas Fenster schliesst sich kurz nach dem Start.'
  });
  const child = spawn('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-InstallDir', installDir,
    '-CurrentVersion', app.getVersion()
  ], { detached: true, stdio: 'ignore' });
  child.unref();
  isQuitting = true;
  app.quit();
}

function runRestart() {
  const installDir = path.dirname(process.execPath);
  const script = path.join(installDir, 'update-desktop.ps1');
  try {
    const bundled = path.join(__dirname, 'update-desktop.ps1');
    if (fs.existsSync(bundled)) fs.writeFileSync(script, fs.readFileSync(bundled));
  } catch (err) {
    dialog.showErrorBox('Anubis', 'Neustart konnte nicht vorbereitet werden:\n' + err.message);
    return;
  }
  if (!fs.existsSync(script)) {
    dialog.showErrorBox('Anubis', 'Update-Skript nicht gefunden:\n' + script);
    return;
  }
  dialog.showMessageBoxSync({
    type: 'info',
    buttons: ['Neu starten'],
    defaultButton: 0,
    title: 'Anubis',
    message: 'Programm wird neu gestartet.'
  });
  const child = spawn('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-InstallDir', installDir,
    '-CurrentVersion', app.getVersion(),
    '-RestartOnly'
  ], { detached: true, stdio: 'ignore' });
  child.unref();
  isQuitting = true;
  app.quit();
}

async function autoUpdateCheck() {
  const info = await checkForUpdates();
  if (!info) return;
  updateInfo = info;
  updateTray();
  if (autoUpdate && (info.desktopNew || info.helperNew)) runUpdate();
}

async function manualUpdate() {
  const info = await checkForUpdates();
  updateInfo = info;
  updateTray();
  if (info && (info.desktopNew || info.helperNew)) {
    runUpdate();
  } else {
    runRestart();
  }
}

function updateTray() {
  if (!tray) return;
  const status = helperInfo.ok
    ? `Helper: ${helperInfo.version} (PID ${helperInfo.pid})`
    : 'Helper: nicht erreichbar';
  tray.setToolTip(`Anubis Desktop ${app.getVersion()} – ${status}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Anubis öffnen', click: () => showWindow() },
    { label: 'Web-Suche', click: openSearchWindow },
    { label: 'Helper starten', click: startHelper },
    { label: 'Update jetzt', click: manualUpdate },
    { label: 'Neu starten', click: runRestart },
    { type: 'separator' },
    {
      label: updateInfo && (updateInfo.desktopNew || updateInfo.helperNew)
        ? 'Update verfügbar'
        : (updateInfo ? 'Update: aktuell' : 'Update: prüfe …'),
      enabled: false
    },
    {
      label: 'Auto-Update',
      type: 'checkbox',
      checked: autoUpdate,
      click: (menuItem) => {
        autoUpdate = menuItem.checked === true;
        updateTray();
      }
    },
    { type: 'separator' },
    { label: status, enabled: false },
    {
      label: 'Autostart',
      type: 'checkbox',
      checked: app.getLoginItemSettings().openAtLogin === true,
      click: (menuItem) => {
        app.setLoginItemSettings({ openAtLogin: menuItem.checked === true, openAsHidden: false });
        updateTray();
      }
    },
    { type: 'separator' },
    { label: `Anubis Desktop ${app.getVersion()}`, enabled: false },
    { label: 'Beenden', click: () => { isQuitting = true; app.quit(); } }
  ]));
}

function showWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Anubis',
    icon: path.join(__dirname, 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.loadURL(CHAT_URL);

  mainWindow.webContents.on('will-navigate', (event, url) => {
    let sameOrigin = false;
    try { sameOrigin = new URL(url).origin === CHAT_ORIGIN; } catch (err) { sameOrigin = false; }
    if (!sameOrigin) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    let sameOrigin = false;
    try { sameOrigin = new URL(url).origin === CHAT_ORIGIN; } catch (err) { sameOrigin = false; }
    if (sameOrigin) {
      mainWindow.loadURL(url);
    } else {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, description) => {
    if (errorCode === -3) return;
    const html = `<!doctype html><html lang="de"><meta charset="utf-8">
      <body style="font-family:system-ui,Segoe UI,sans-serif;background:#102a4a;color:#f0f8ff;padding:40px">
        <h1>Anubis</h1>
        <p>Der Chat konnte nicht geladen werden.</p>
        <p>${description} (${errorCode})</p>
        <p><a href="${CHAT_URL}" style="color:#8ed6ff">Chat erneut laden</a></p>
      </body></html>`;
    mainWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  });

  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    mainWindow.hide();
  });
}

ipcMain.handle('anubis-search', async (_event, query, limit = 5) => {
  const response = await fetch('http://127.0.0.1:8765/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, limit: Number(limit) || 5 })
  });
  if (!response.ok) throw new Error('Helper antwortete mit HTTP ' + response.status);
  return response.json();
});

function openSearchWindow() {
  if (searchWindow && !searchWindow.isDestroyed()) {
    if (searchWindow.isMinimized()) searchWindow.restore();
    searchWindow.show();
    searchWindow.focus();
    return;
  }
  searchWindow = new BrowserWindow({
    width: 920,
    height: 720,
    minWidth: 640,
    minHeight: 460,
    show: false,
    title: 'Anubis Web-Suche',
    icon: path.join(__dirname, 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: false
    }
  });
  searchWindow.once('ready-to-show', () => {
    searchWindow.show();
    searchWindow.focus();
  });
  searchWindow.on('closed', () => { searchWindow = null; });
  searchWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  searchWindow.loadFile('search.html');
}

function startHelper() {
  if (helperInfo.ok) {
    showWindow();
    return;
  }
  const vbs = path.join(HELPER_DIR, 'start_hidden.vbs');
  if (!require('fs').existsSync(vbs)) {
    dialog.showErrorBox('Anubis', 'Helper nicht gefunden:\n' + vbs + '\n\nBitte zuerst den Anubis Helper installieren.');
    return;
  }
  execFile('wscript.exe', [vbs], (err) => {
    if (err) {
      dialog.showErrorBox('Anubis', 'Helper konnte nicht gestartet werden:\n' + err.message);
      return;
    }
    setTimeout(async () => {
      helperInfo = await checkHelper();
      updateTray();
      if (helperInfo.ok) showWindow();
      else dialog.showErrorBox('Anubis', 'Der Helper startet, antwortet aber noch nicht.');
    }, 2500);
  });
}

function createTray() {
  try {
    const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png'));
    tray = new Tray(icon.isEmpty() ? path.join(__dirname, 'icon.ico') : icon);
    tray.setToolTip('Anubis Desktop');
    tray.on('click', showWindow);
    tray.on('right-click', () => tray.popupContextMenu());
    updateTray();
  } catch (err) {
    tray = null;
    console.error('Tray nicht verfügbar:', err);
  }
}

app.setName('Anubis');
app.setAppUserModelId('de.technic-solution.anubis-desktop');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());

  app.whenReady().then(() => {
    createWindow();
    createTray();

    const refresh = async () => {
      helperInfo = await checkHelper();
      updateTray();
    };
    refresh();
    setInterval(refresh, 30000);

    setTimeout(async () => {
      helperInfo = await checkHelper();
      updateTray();
      await autoUpdateCheck();
    }, 8000);
    setInterval(() => { autoUpdateCheck(); }, 30 * 60 * 1000);

    app.on('activate', showWindow);
    app.on('window-all-closed', () => {
      if (process.platform !== 'darwin' && !isQuitting) {
        if (tray) app.hide();
        else app.quit();
      }
    });
    app.on('before-quit', () => { isQuitting = true; });
  });
}