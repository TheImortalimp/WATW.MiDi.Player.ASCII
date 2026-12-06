'use strict';
// Electron main process: the app:// protocol, hardened windows, single instance, file opens, --smoke-test.
const { app, BrowserWindow, Menu, protocol, session, shell, screen, ipcMain, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const { APP_SCHEME, APP_URL, classifyWindowOpen, isAppUrl, isPermissionAllowed, popoutSize } = require('./urls.cjs');
const { getRoots } = require('./paths.cjs');
const { CSP, createAppHandler } = require('./protocol.cjs');
const { LIMITS, AllowList, readCapped, parseCli, filesFromArgv } = require('./files.cjs');
const { SettingsStore, RecentStore, sanitizeBounds, ensureDir, WINDOW_MIN } = require('./store.cjs');
const { OpenQueue } = require('./openqueue.cjs');
const { CHANNELS, registerIpc } = require('./ipc.cjs');
const { savedBackground } = require('./themes.cjs');

const APP_ID = 'nl.imortalimp.watwmidiplayerascii';
const APP_TITLE = 'WATW MiDi Player ASCII';
const SMOKE_TIMEOUT_MS = 180000;

const cli = parseCli(process.argv.slice(1));
const IS_DEV = cli.dev;
const APP_ROOT = path.resolve(__dirname, '..', '..');
const PRELOAD = path.join(__dirname, 'preload.cjs');
const ROOTS = getRoots({ appRoot: APP_ROOT, resourcesPath: process.resourcesPath, isPackaged: app.isPackaged });
const ICON_FILE = app.isPackaged ? path.join(process.resourcesPath, 'icon.ico') : path.join(APP_ROOT, 'build', 'icon.ico');
const WINDOW_ICON = fs.existsSync(ICON_FILE) ? ICON_FILE : undefined;

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);
app.enableSandbox();
app.setAppUserModelId(APP_ID);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Keep audio timers and the audio thread at full priority while the window is minimized or covered.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

// Source runs and smoke runs get their own profile so they can never touch the settings of an installed copy.
const BASE_USER_DATA = app.getPath('userData');
let PROFILE_DIR = BASE_USER_DATA;
if (!app.commandLine.hasSwitch('user-data-dir')) {
  PROFILE_DIR = app.isPackaged ? BASE_USER_DATA : BASE_USER_DATA + ' (dev)';
  const dir = cli.smoke ? path.join(PROFILE_DIR, 'smoke-run') : PROFILE_DIR;
  app.setPath('userData', dir);
  app.setPath('sessionData', dir);
}
const USER_DATA = app.getPath('userData');

const permissionLog = [];
let mainWindow = null;
let settings = null;
let recent = null;
let openQueue = null;
const allow = new AllowList();

function webPreferences() {
  return {
    preload: PRELOAD,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    backgroundThrottling: false,
    spellcheck: false,
    devTools: IS_DEV,
    additionalArguments: ['--watw-version=' + app.getVersion()]
  };
}

function openExternal(url) {
  if (cli.smoke) return;
  shell.openExternal(url).catch(() => {});
}

// The colour of the saved theme: the window shows it from the first frame and while it is resized.
function themeBackground() {
  try { return savedBackground(settings ? settings.get() : null); } catch (e) { return savedBackground(null); }
}

function paintWindows() {
  const color = themeBackground();
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.setBackgroundColor(color);
}

function guardNavigation(event, url, openLinks) {
  if (isAppUrl(url)) return;
  event.preventDefault();
  if (openLinks && classifyWindowOpen(url) === 'external') openExternal(url);
}

// Applies to every window and every frame, including pop-outs.
app.on('web-contents-created', (event, contents) => {
  if (contents.hostWebContents) return;
  contents.setWindowOpenHandler(({ url, features }) => {
    const kind = classifyWindowOpen(url);
    if (kind === 'popout') {
      const size = popoutSize(features);
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: size.width,
          height: size.height,
          useContentSize: true,
          minWidth: 200,
          minHeight: 150,
          autoHideMenuBar: true,
          backgroundColor: themeBackground(),
          title: APP_TITLE,
          icon: WINDOW_ICON,
          show: !cli.smoke,
          webPreferences: webPreferences()
        }
      };
    }
    if (kind === 'external') openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e, url) => guardNavigation(e, url, true));
  contents.on('will-redirect', (e, url) => guardNavigation(e, url, false));
  contents.on('will-frame-navigate', (e) => { if (!isAppUrl(e.url)) e.preventDefault(); });
  contents.on('will-attach-webview', (e) => e.preventDefault());
});

function logPermission(kind, permission, granted, origin) {
  permissionLog.push({ kind, permission, granted, origin: String(origin) });
  if (permissionLog.length > 200) permissionLog.shift();
}

function configureSession(ses) {
  ses.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    const origin = (details && details.requestingUrl) || requestingOrigin;
    const granted = isPermissionAllowed(permission, requestingOrigin) && isAppUrl(origin);
    logPermission('check', permission, granted, origin);
    return granted;
  });
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    const origin = (details && details.requestingUrl) || (contents && contents.getURL()) || '';
    const granted = isPermissionAllowed(permission, origin);
    logPermission('request', permission, granted, origin);
    callback(granted);
  });
  ses.setDevicePermissionHandler(() => false);
  // The CSP already forbids these; refusing them at the network layer too keeps the page offline even if a policy slips.
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'ftp://*/*', 'file:///*'] }, (details, callback) => callback({ cancel: true }));
}

function trackWindowState(win) {
  let timer = null;
  const save = () => {
    timer = null;
    if (win.isDestroyed() || cli.smoke || win.isMinimized() || win.isFullScreen()) return;
    const b = win.getNormalBounds();
    try { settings.setMain('window', { x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() }); } catch (e) { /* the profile may be read-only */ }
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, 500);
  };
  for (const name of ['resize', 'move', 'maximize', 'unmaximize']) win.on(name, schedule);
  win.on('close', () => {
    if (timer) clearTimeout(timer);
    save();
  });
}

function createMainWindow() {
  const { bounds, maximized } = sanitizeBounds(settings.getMain('window'), screen.getAllDisplays().map((d) => d.workArea));
  const win = new BrowserWindow(Object.assign({}, bounds, {
    minWidth: WINDOW_MIN.width,
    minHeight: WINDOW_MIN.height,
    show: false,
    backgroundColor: themeBackground(),
    title: APP_TITLE,
    icon: WINDOW_ICON,
    webPreferences: webPreferences()
  }));
  if (maximized && !cli.smoke) win.maximize();

  const reveal = () => { if (!cli.smoke && !win.isDestroyed() && !win.isVisible()) win.show(); };
  win.once('ready-to-show', reveal);
  setTimeout(reveal, 8000);

  win.webContents.on('did-start-navigation', (e) => {
    if (e.isMainFrame && !e.isSameDocument) openQueue.reset();
  });
  win.webContents.on('render-process-gone', () => openQueue.reset());
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
    openQueue.reset();
    // Pop-outs only mirror the main window; without it they have nothing to show.
    for (const other of BrowserWindow.getAllWindows()) if (!other.isDestroyed()) other.close();
  });
  trackWindowState(win);
  return win;
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

async function loadForPush(file) {
  allow.add(file);
  const bytes = await readCapped(file, LIMITS.midi);
  recent.add(file);
  return { name: path.basename(file), path: file, bytes };
}

function setupState() {
  settings = new SettingsStore(path.join(USER_DATA, 'settings.json'));
  recent = new RecentStore(path.join(USER_DATA, 'recent.json'));
  openQueue = new OpenQueue({
    load: loadForPush,
    send: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(CHANNELS.openPush, payload);
    },
    onError: (err, file) => {
      const message = (err && err.message) || String(err);
      console.error('[watw] could not open ' + file + ': ' + message);
      if (!cli.smoke) dialog.showErrorBox('Could not open the file', message);
    }
  });
}

function startSmoke(win) {
  const { runSmokeTest } = require('./smoke.cjs');
  const outFile = path.resolve(cli.smokeOut || path.join(PROFILE_DIR, 'smoke-result.json'));
  let finished = false;
  const finish = (result) => {
    if (finished) return;
    finished = true;
    try {
      ensureDir(path.dirname(outFile));
      fs.writeFileSync(outFile, JSON.stringify(result, null, 2));
    } catch (e) {
      console.error('[smoke] could not write ' + outFile + ': ' + e.message);
    }
    const failed = result.failed && result.failed.length ? ' failed: ' + result.failed.join(' | ') : '';
    console.log('[smoke] ' + (result.ok ? 'OK' : 'FAILED') + ' (' + Object.keys(result.checks || {}).length + ' checks) -> ' + outFile + failed);
    app.exit(result.ok ? 0 : 1);
  };
  setTimeout(() => finish({ ok: false, checks: {}, failed: ['timeout'], errors: ['the smoke test did not finish within ' + SMOKE_TIMEOUT_MS / 1000 + ' s'], info: {} }), SMOKE_TIMEOUT_MS);

  runSmokeTest({ app, BrowserWindow, win, roots: ROOTS, csp: CSP, appVersion: app.getVersion(), isPackaged: app.isPackaged, permissionLog })
    .then(finish, (err) => finish({ ok: false, checks: {}, failed: ['runner: ' + err.message], errors: [String(err && err.stack)], info: {} }));
}

function main() {
  app.on('second-instance', (event, argv, workingDirectory) => {
    focusMainWindow();
    if (openQueue) openQueue.push(filesFromArgv(argv.slice(1), workingDirectory));
  });
  app.on('open-file', (event, file) => {
    event.preventDefault();
    if (openQueue) openQueue.push(filesFromArgv([file]));
  });
  app.on('window-all-closed', () => app.quit());

  app.whenReady().then(() => {
    setupState();
    if (!IS_DEV) Menu.setApplicationMenu(null);
    configureSession(session.defaultSession);
    protocol.handle(APP_SCHEME, createAppHandler({ roots: ROOTS, dev: IS_DEV }));
    registerIpc({
      ipcMain, dialog, BrowserWindow, app, allow, recent, settings, queue: openQueue,
      onSettings: paintWindows,
      getPrimaryContents: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null)
    });

    mainWindow = createMainWindow();
    if (cli.smoke) {
      startSmoke(mainWindow);
      return;
    }
    mainWindow.loadURL(APP_URL).catch((err) => console.error('[watw] could not load ' + APP_URL + ': ' + err.message));
    openQueue.push(filesFromArgv(process.argv.slice(1), process.cwd()));
  });
}

if (cli.smoke || app.requestSingleInstanceLock()) main();
else app.quit();
