'use strict';
const {
  app, BrowserWindow, ipcMain, protocol, Notification, Tray, Menu, shell, dialog, nativeTheme, screen, net, globalShortcut,
} = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');

// Бета-сборка («Liser Beta») ставится рядом с обычной: своё имя, свой ID и своя папка данных
const BETA = /beta/i.test(app.getName());
const APP_ID = BETA ? 'com.liser.beta' : 'com.liser.notes';
const RENDERER = path.join(__dirname, 'renderer');
const ICON = path.join(__dirname, '..', 'assets', 'icon.png');
const TRAY_ICON = path.join(__dirname, '..', 'assets', 'tray.png');
const START_HIDDEN = process.argv.includes('--hidden');
// Хуки самопроверки (скриншот и выполнение кода в окне) работают только при запуске из исходников
const SELFTEST = !app.isPackaged && process.env.LISER_SHOT ? { shot: process.env.LISER_SHOT, eval: process.env.LISER_EVAL } : null;
const DATA_OVERRIDE = !app.isPackaged ? process.env.LISER_DATA : null;
if (SELFTEST && process.env.LISER_GC) app.commandLine.appendSwitch('js-flags', '--expose-gc');
// Инструменты замера скорости — только при запуске из исходников с LISER_PROFILE, в установленном Liser не грузятся
const DEV = !app.isPackaged && process.env.LISER_PROFILE ? require('./devprofile.js') : null;
// Тестовый запуск из исходников — со своим профилем, чтобы не упираться в уже открытый установленный Liser
if (DATA_OVERRIDE) app.setPath('userData', path.join(DATA_OVERRIDE, 'profile'));

const MIME = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon',
};
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'svg'];
const ID_RE = /^[a-z0-9]{6,32}$/;
const KEEP_AUTO_BACKUPS = 7;

/* ───────────── Тексты главного процесса ───────────── */

const TEXT = {
  ru: {
    open: 'Открыть Liser', newPage: 'Новая заметка', quit: 'Выход', untitled: 'Без названия', reminder: 'Напоминание',
    cut: 'Вырезать', copy: 'Копировать', paste: 'Вставить', selectAll: 'Выделить всё', copyImage: 'Копировать картинку',
    pickImages: 'Выберите картинки', images: 'Картинки', exportFolder: 'Куда сохранить экспорт', backupFolder: 'Куда сохранить резервную копию',
    restoreFolder: 'Выберите папку с резервной копией', exportName: 'Liser экспорт', backupName: 'Liser копия',
    widget: 'Виджет задач', widgetTitle: 'Задачи',
    bgTitle: 'Liser работает в фоне', bgText: 'Напоминания продолжат приходить. Выйти можно через значок в трее.',
  },
  en: {
    open: 'Open Liser', newPage: 'New note', quit: 'Quit', untitled: 'Untitled', reminder: 'Reminder',
    cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select all', copyImage: 'Copy image',
    pickImages: 'Choose images', images: 'Images', exportFolder: 'Where to save the export', backupFolder: 'Where to save the backup',
    restoreFolder: 'Choose a backup folder', exportName: 'Liser export', backupName: 'Liser backup',
    widget: 'Tasks widget', widgetTitle: 'Tasks',
    bgTitle: 'Liser is running in the background', bgText: 'Reminders will keep coming. Quit from the tray icon.',
  },
  he: {
    open: 'פתיחת Liser', newPage: 'פתק חדש', quit: 'יציאה', untitled: 'ללא כותרת', reminder: 'תזכורת',
    cut: 'גזירה', copy: 'העתקה', paste: 'הדבקה', selectAll: 'בחירת הכול', copyImage: 'העתקת התמונה',
    pickImages: 'בחירת תמונות', images: 'תמונות', exportFolder: 'היכן לשמור את הייצוא', backupFolder: 'היכן לשמור את הגיבוי',
    restoreFolder: 'בחירת תיקיית גיבוי', exportName: 'ייצוא Liser', backupName: 'גיבוי Liser',
    widget: 'וידג׳ט משימות', widgetTitle: 'משימות',
    bgTitle: 'Liser פועל ברקע', bgText: 'התזכורות ימשיכו להגיע. אפשר לצאת דרך הסמל במגש.',
  },
};

let systemLang = 'en';
const lang = () => (TEXT[settings.lang] ? settings.lang : systemLang);
const tr = (key) => TEXT[lang()][key] || TEXT.en[key];

function detectSystemLang() {
  const list = [...(app.getPreferredSystemLanguages?.() || []), app.getLocale()];
  for (const l of list) {
    const code = String(l).toLowerCase();
    if (code.startsWith('ru')) return 'ru';
    if (code.startsWith('he') || code.startsWith('iw')) return 'he';
    if (code.startsWith('en')) return 'en';
  }
  return 'en';
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'liser', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

let DATA, PAGES, ASSETS, BACKUPS, INDEX_FILE, SETTINGS_FILE;
let win = null;
// Последняя открытая страница читается с диска сразу при запуске, пока Electron поднимает окно
let prefetched = null;
let tray = null;
let quitting = false;
let rendererReady = false;
let index = null;
let settings = {
  theme: 'system', zoom: 1, lang: 'system', sidebarWidth: 260, sidebarCollapsed: false, sound: true,
  closeToTray: true, autostart: false, autoBackup: true, lastRoute: null, bounds: null, maximized: false,
  checkUpdates: true, updateNotified: null, widget: null,
};

/* ───────────── Хранилище: атомарная запись с очередью на файл ───────────── */

const latest = new Map();
const chains = new Map();
let pendingWrites = 0;

async function renameRetry(tmp, file) {
  for (let i = 0; ; i++) {
    try { return await fsp.rename(tmp, file); } catch (err) {
      if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      await new Promise((r) => setTimeout(r, 40 * (i + 1)));
    }
  }
}

function writeAtomic(file, text) {
  latest.set(file, text);
  if (chains.has(file) && chains.get(file).queued) return chains.get(file).promise;
  const prev = chains.get(file)?.promise || Promise.resolve();
  const entry = { queued: true };
  pendingWrites++;
  let data = null;
  entry.promise = prev.catch(() => {}).then(async () => {
    entry.queued = false;
    data = latest.get(file);
    if (data == null) return;
    const tmp = file + '.tmp';
    await fsp.writeFile(tmp, data);
    await renameRetry(tmp, file);
    // Пока шла запись, при закрытии окна могла пройти синхронная запись более новых данных,
    // и наше переименование легло поверх неё. Если новую версию не допишет следующая
    // запись в очереди — дописываем её сразу.
    const now = latest.get(file);
    const next = chains.get(file);
    if (now != null && now !== data && !(next && next !== entry && next.queued)) writeSync(file, now);
  }).catch((err) => console.error('write failed', file, err)).finally(() => {
    pendingWrites--;
    if (chains.get(file) !== entry) return;
    chains.delete(file);
    // Файл на диске совпадает с последней версией — держать её текст в памяти больше не нужно
    if (latest.get(file) === data) latest.delete(file);
  });
  chains.set(file, entry);
  return entry.promise;
}

function writeSync(file, text) {
  latest.set(file, text);
  const tmp = file + '.stmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

const drainWrites = () => Promise.allSettled([...chains.values()].map((c) => c.promise));

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function initStorage() {
  DATA = DATA_OVERRIDE || path.join(app.getPath('userData'), 'data');
  PAGES = path.join(DATA, 'pages');
  ASSETS = path.join(DATA, 'assets');
  BACKUPS = path.join(DATA, 'backups');
  INDEX_FILE = path.join(DATA, 'index.json');
  SETTINGS_FILE = path.join(DATA, 'settings.json');
  fs.mkdirSync(PAGES, { recursive: true });
  fs.mkdirSync(ASSETS, { recursive: true });

  Object.assign(settings, readJson(SETTINGS_FILE) || {});
  index = readJson(INDEX_FILE);
  const bak = INDEX_FILE + '.bak';
  if (index) {
    try { fs.copyFileSync(INDEX_FILE, bak); } catch {}
  } else if (fs.existsSync(bak)) {
    index = readJson(bak); // основной файл повреждён — берём резервную копию
  }
}

const pageFile = (id) => path.join(PAGES, id + '.json');
const saveSettings = () => writeAtomic(SETTINGS_FILE, JSON.stringify(settings));
const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}`;
};

/* ───────────── Резервные копии ───────────── */

async function snapshot(name) {
  await drainWrites();
  const dir = path.join(BACKUPS, name);
  await fsp.mkdir(dir, { recursive: true });
  if (fs.existsSync(INDEX_FILE)) await fsp.copyFile(INDEX_FILE, path.join(dir, 'index.json'));
  await fsp.cp(PAGES, path.join(dir, 'pages'), { recursive: true, filter: (src) => !src.endsWith('.tmp') && !src.endsWith('.stmp') });
  return dir;
}

async function autoBackup() {
  if (!settings.autoBackup || !index) return;
  try {
    const name = 'auto-' + stamp().slice(0, 10);
    if (fs.existsSync(path.join(BACKUPS, name))) return;
    await snapshot(name);
    const autos = (await fsp.readdir(BACKUPS)).filter((n) => n.startsWith('auto-')).sort();
    for (const old of autos.slice(0, -KEEP_AUTO_BACKUPS)) await fsp.rm(path.join(BACKUPS, old), { recursive: true, force: true });
  } catch (err) { console.error('auto backup failed', err); }
}

function isBackupDir(dir) {
  const idx = readJson(path.join(dir, 'index.json'));
  return !!(idx && idx.pages && Array.isArray(idx.root) && fs.existsSync(path.join(dir, 'pages')));
}

/* ───────────── Окно ───────────── */

function isDark() {
  return settings.theme === 'dark' || (settings.theme !== 'light' && nativeTheme.shouldUseDarkColors);
}

function overlay(dark, zoom = settings.zoom || 1) {
  return {
    color: dark ? '#191919' : '#ffffff',
    symbolColor: dark ? '#d4d4d4' : '#37352f',
    height: Math.round(44 * zoom),
  };
}

function validBounds(b) {
  if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return false;
  return screen.getAllDisplays().some(({ workArea: a }) =>
    b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80);
}

function createWindow() {
  const b = settings.bounds;
  const dark = isDark();
  win = new BrowserWindow({
    width: b?.width || 1180,
    height: b?.height || 780,
    ...(validBounds(b) ? { x: b.x, y: b.y } : {}),
    minWidth: 400,
    minHeight: 340,
    show: false,
    title: 'Liser',
    backgroundColor: dark ? '#191919' : '#ffffff',
    titleBarStyle: 'hidden',
    titleBarOverlay: overlay(dark),
    icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      v8CacheOptions: 'bypassHeatCheck',
      // Сохранённый масштаб — сразу, чтобы окно не мигало в 100 % при запуске
      zoomFactor: Math.min(2, Math.max(0.5, Number(settings.zoom) || 1)),
    },
  });

  win.once('ready-to-show', () => {
    if (SELFTEST) return;
    if (START_HIDDEN && settings.closeToTray && tray) return;
    if (settings.maximized) win.maximize();
    win.show();
  });

  let boundsTimer = null;
  const rememberBounds = () => {
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => {
      if (!win || win.isDestroyed()) return;
      settings.maximized = win.isMaximized();
      if (!win.isMaximized() && !win.isMinimized()) settings.bounds = win.getBounds();
      saveSettings();
    }, 400);
  };
  win.on('resize', rememberBounds);
  win.on('move', rememberBounds);

  win.on('close', (e) => {
    if (!quitting && settings.closeToTray && tray) {
      e.preventDefault();
      win.webContents.send('flush');
      win.hide();
      if (!settings.trayHintShown) {
        settings.trayHintShown = true;
        saveSettings();
        try { tray.displayBalloon({ title: tr('bgTitle'), content: tr('bgText'), iconType: 'info' }); } catch {}
      }
    }
  });
  win.on('closed', () => { win = null; if (widget && !widget.isDestroyed()) widget.destroy(); });

  const wc = win.webContents;
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  wc.on('context-menu', (_e, p) => {
    const items = [];
    if (p.isEditable) {
      items.push({ label: tr('cut'), role: 'cut', enabled: p.editFlags.canCut });
      items.push({ label: tr('copy'), role: 'copy', enabled: p.editFlags.canCopy });
      items.push({ label: tr('paste'), role: 'paste', enabled: p.editFlags.canPaste });
      items.push({ type: 'separator' }, { label: tr('selectAll'), role: 'selectAll' });
    } else if (p.mediaType === 'image') {
      items.push({ label: tr('copyImage'), click: () => wc.copyImageAt(p.x, p.y) });
    } else if (p.selectionText) {
      items.push({ label: tr('copy'), role: 'copy' });
    }
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });

  DEV?.startTrace(win);
  win.loadURL('liser://app/index.html');

  if (SELFTEST) {
    wc.once('did-finish-load', () => setTimeout(async () => {
      if (SELFTEST.eval) {
        try { fs.writeFileSync(SELFTEST.shot + '.json', JSON.stringify(await wc.executeJavaScript(SELFTEST.eval))); } catch (err) { fs.writeFileSync(SELFTEST.shot + '.json', String(err)); }
      }
      for (let i = 0; i < 4; i++) {
        try { fs.writeFileSync(SELFTEST.shot, (await wc.capturePage()).toPNG()); break; } catch { await new Promise((r) => setTimeout(r, 800)); }
      }
      if (widget && !widget.isDestroyed()) {
        if (process.env.LISER_WEVAL) {
          try { fs.writeFileSync(SELFTEST.shot + '.widget.json', JSON.stringify(await widget.webContents.executeJavaScript(process.env.LISER_WEVAL))); } catch (err) { fs.writeFileSync(SELFTEST.shot + '.widget.json', String(err)); }
          await new Promise((r) => setTimeout(r, 2500));
        }
        try { fs.writeFileSync(SELFTEST.shot.replace(/\.png$/i, '') + '-widget.png', (await widget.webContents.capturePage()).toPNG()); } catch {}
      }
      await DEV?.endTrace(win);
      quitting = true;
      app.quit();
    }, 2500));
    win.show();
  }
}

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/* ───────────── Обновления ───────────── */

// Liser спрашивает у GitHub только номер последнего релиза — ни заметки, ни что-либо о пользователе не отправляются
const REPO = 'polkakoch/liser';
const verParts = (v) => String(v).replace(/^v/, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
function isNewer(latest, current) {
  const a = verParts(latest), b = verParts(current);
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return String(current).includes('-') && !String(latest).includes('-'); // релиз новее своей беты
}
async function checkUpdate() {
  try {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'Liser' },
    });
    if (!res.ok) return { error: true };
    const rel = await res.json();
    const version = String(rel.tag_name || '').replace(/^v/, '');
    const url = String(rel.html_url || '').startsWith('https://github.com/') ? rel.html_url : `https://github.com/${REPO}/releases/latest`;
    return { available: !!version && isNewer(version, app.getVersion()), version, current: app.getVersion(), url };
  } catch {
    return { error: true };
  }
}
async function autoCheckUpdate() {
  if (!app.isPackaged || SELFTEST || settings.checkUpdates === false) return;
  const r = await checkUpdate();
  // О каждой версии напоминаем один раз; дальше она видна в «О программе»
  if (!r.available || settings.updateNotified === r.version || !win || win.isDestroyed()) return;
  settings.updateNotified = r.version;
  saveSettings();
  win.webContents.send('update', r);
}

/* ───────────── Виджет задач на рабочем столе ───────────── */

// Отдельное крошечное окно: свой HTML без модулей приложения, перерисовка только когда список правда изменился.
// Данные считает окно Liser (у него в памяти все заметки) и присылает сюда; сам виджет ничего не читает с диска.
let widget = null;
let themeState = { dark: false, wall: false };
let widgetItems = null;          // последний список, уже отправленный виджету (JSON)
const WIDGET_W = 304;

const widgetSettings = () => (settings.widget ||= { open: false, onTop: false, bounds: null });
// Горячая клавиша вызывает виджет откуда угодно, даже когда Liser свёрнут в трей
const HOTKEYS = ['CommandOrControl+Alt+L', 'CommandOrControl+Alt+Space', 'Alt+Q'];
const hotkey = () => (settings.widgetHotkey === 'off' ? null : HOTKEYS.includes(settings.widgetHotkey) ? settings.widgetHotkey : HOTKEYS[0]);
const hotkeyLabel = (k) => (k ? k.replace('CommandOrControl', 'Ctrl') : '');
function widgetLook() {
  const w = widgetSettings();
  return {
    dark: themeState.dark, accent: settings.accent || 'blue', style: settings.style || 'classic', lang: lang(),
    onTop: !!w.onTop, collapsed: !!w.collapsed, title: tr('widgetTitle'), hotkey: hotkeyLabel(hotkey()),
  };
}

function widgetBounds() {
  const b = widgetSettings().bounds;
  if (b && validBounds({ ...b, width: WIDGET_W, height: b.height || 320 })) return { x: b.x, y: b.y, height: b.height || 320 };
  const area = screen.getPrimaryDisplay().workArea;
  return { x: area.x + area.width - WIDGET_W - 24, y: area.y + 80, height: 320 };
}

function openWidget(focus) {
  if (widget && !widget.isDestroyed()) { if (focus) focusWidget(); else widget.showInactive(); return; }
  const w = widgetSettings();
  const b = widgetBounds();
  widget = new BrowserWindow({
    x: b.x, y: b.y, width: WIDGET_W, height: b.height,
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, thickFrame: false,
    resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: !!w.onTop, show: false, title: tr('widget'), icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, 'widget-preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false,
      spellcheck: false, backgroundThrottling: true, devTools: !app.isPackaged,
    },
  });
  widget.setMenu(null);
  widget.loadURL('liser://app/widget.html');
  widget.once('ready-to-show', () => { if (focus) focusWidget(); else widget?.showInactive(); });
  widget.webContents.on('will-navigate', (e) => e.preventDefault());
  widget.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const save = () => {
    if (!widget || widget.isDestroyed()) return;
    const r = widget.getBounds();
    widgetSettings().bounds = { x: r.x, y: r.y, height: r.height };
    saveSettings();
  };
  widget.on('moved', save);
  widget.on('show', buildTrayMenu);
  widget.on('hide', buildTrayMenu);
  widget.on('closed', () => {
    widget = null;
    widgetItems = null;
    if (!quitting) { widgetSettings().open = false; saveSettings(); }
    win?.webContents.send('widget-state', false);
    buildTrayMenu();
  });
  w.open = true;
  saveSettings();
  win?.webContents.send('widget-state', true);
  buildTrayMenu();
}

// Показать поверх всего и сразу дать писать задачу
function focusWidget() {
  if (!widget || widget.isDestroyed()) return;
  widget.show();
  widget.moveTop();
  widget.focus();
  widget.webContents.send('focus');
}

// Нажатие клавиши: нет виджета — открыть; виден и в фокусе — спрятать; иначе — достать наверх
function summonWidget() {
  if (!widget || widget.isDestroyed()) return openWidget(true);
  if (widget.isVisible() && widget.isFocused()) widget.hide();
  else focusWidget();
}

let hotkeyOk = true;
function registerHotkey() {
  globalShortcut.unregisterAll();
  const k = hotkey();
  hotkeyOk = true;
  if (k) { try { hotkeyOk = globalShortcut.register(k, summonWidget); } catch { hotkeyOk = false; } }
  buildTrayMenu();
  if (widget && !widget.isDestroyed()) widget.webContents.send('look', widgetLook());
  return hotkeyOk;
}

function toggleWidget(force) {
  const on = force ?? !(widget && !widget.isDestroyed() && widget.isVisible());
  if (on) openWidget(); else widget?.close();
  return on;
}

function sendWidgetItems(data) {
  const json = JSON.stringify(data);
  if (json === widgetItems || !widget || widget.isDestroyed()) return;
  widgetItems = json;
  widget.webContents.send('items', data);
}

function registerWidgetIpc() {
  const fromWidget = (e) => widget && !widget.isDestroyed() && e.sender === widget.webContents;
  ipcMain.handle('widget:toggle', (_e, force) => toggleWidget(force));
  ipcMain.on('widget:data', (e, data) => { if (win && e.sender === win.webContents) sendWidgetItems(data); });
  ipcMain.on('widget:ready', (e) => {
    if (!fromWidget(e)) return;
    widgetItems = null;
    widget.webContents.send('look', widgetLook());
    win?.webContents.send('widget-state', true); // окно Liser пришлёт свежий список
  });
  ipcMain.on('widget:check', (e, { pageId, blockId, checked }) => {
    if (fromWidget(e)) win?.webContents.send('widget-check', { pageId: String(pageId), blockId: String(blockId), checked: !!checked });
  });
  ipcMain.on('widget:add', (e, text) => {
    const v = String(text || '').trim().slice(0, 500);
    if (fromWidget(e) && v) win?.webContents.send('widget-add', v);
  });
  ipcMain.on('widget:open', (e, { pageId, blockId }) => {
    if (!fromWidget(e)) return;
    showWindow();
    win?.webContents.send('navigate', { pageId: String(pageId), blockId: blockId ? String(blockId) : undefined });
  });
  ipcMain.on('widget:height', (e, h) => {
    if (!fromWidget(e)) return;
    const height = Math.round(Math.min(Math.max(+h || 0, 56), 640));
    const r = widget.getBounds();
    if (r.height !== height) widget.setBounds({ x: r.x, y: r.y, width: WIDGET_W, height });
  });
  ipcMain.on('widget:pin', (e) => {
    if (!fromWidget(e)) return;
    const w = widgetSettings();
    w.onTop = !w.onTop;
    widget.setAlwaysOnTop(w.onTop);
    saveSettings();
    widget.webContents.send('look', widgetLook());
  });
  ipcMain.on('widget:close', (e) => { if (fromWidget(e)) widget.close(); });
  ipcMain.on('widget:hide', (e) => { if (fromWidget(e)) widget.hide(); });
  ipcMain.on('widget:collapse', (e, on) => {
    if (!fromWidget(e)) return;
    widgetSettings().collapsed = !!on;
    saveSettings();
  });
  // Смена клавиши из настроек: отвечаем, удалось ли её занять (её может держать другая программа)
  ipcMain.handle('widget:hotkey', (_e, key) => {
    settings.widgetHotkey = key === 'off' || HOTKEYS.includes(key) ? key : HOTKEYS[0];
    saveSettings();
    return { ok: registerHotkey(), keys: HOTKEYS.map(hotkeyLabel), current: settings.widgetHotkey || HOTKEYS[0] };
  });
  ipcMain.handle('widget:hotkeys', () => ({ ok: hotkeyOk, keys: HOTKEYS, labels: HOTKEYS.map(hotkeyLabel), current: hotkey() || 'off' }));
}

function openExternal(url) {
  if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url);
}

function buildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: tr('open'), click: showWindow },
    { label: tr('newPage'), click: () => { showWindow(); win.webContents.send('new-page'); } },
    { label: tr('widget'), type: 'checkbox', checked: !!(widget && !widget.isDestroyed() && widget.isVisible()), click: () => toggleWidget(), ...(hotkey() && { accelerator: hotkey(), registerAccelerator: false }) },
    { type: 'separator' },
    { label: tr('quit'), click: () => { quitting = true; app.quit(); } },
  ]));
}

function createTray() {
  try { tray = new Tray(TRAY_ICON); } catch { tray = null; return; }
  tray.setToolTip(BETA ? 'Liser Beta' : 'Liser');
  tray.on('click', showWindow);
  buildTrayMenu();
}

/* ───────────── Напоминания ───────────── */

const liveNotifications = new Set();
const firedKeys = new Set(); // защита от повторов, пока окно ещё не записало отметку

function fireNotification(r) {
  if (!Notification.isSupported()) return;
  const page = index?.pages?.[r.pageId];
  const time = new Date(r.at).toLocaleTimeString(lang() === 'he' ? 'he-IL' : lang() === 'ru' ? 'ru-RU' : 'en-US', { hour: 'numeric', minute: '2-digit' });
  const n = new Notification({
    title: r.text || tr('reminder'),
    body: `${page?.title || tr('untitled')} · ${time}`,
    icon: ICON,
    silent: settings.sound === false,
  });
  liveNotifications.add(n);
  n.on('click', () => {
    showWindow();
    win.webContents.send('navigate', { pageId: r.pageId, blockId: r.id });
  });
  n.on('close', () => liveNotifications.delete(n));
  n.show();
}

function reminderTick() {
  if (!index || !rendererReady || !win) return;
  const now = Date.now();
  const due = [];
  for (const r of index.reminders || []) {
    const key = r.id + ':' + r.at;
    if (!r.fired && !r.done && r.at <= now && !firedKeys.has(key) && index.pages?.[r.pageId] && !index.pages[r.pageId].trashed) {
      firedKeys.add(key);
      due.push(r);
    }
  }
  if (!due.length) return;
  due.slice(0, 4).forEach(fireNotification);
  if (!win.isFocused()) win.flashFrame(true);
  win.webContents.send('reminder', due.map((r) => r.id));
}

/* ───────────── Экспорт ───────────── */

function safeRel(rel) {
  const parts = String(rel).split('/').map((s) => s.replace(/[\\:*?"<>|\u0000-\u001f]/g, ' ').trim()).filter((s) => s && s !== '.' && s !== '..');
  return parts.length ? path.join(...parts) : null;
}

async function pickFolder(title) {
  const res = await dialog.showOpenDialog(win, { title, properties: ['openDirectory', 'createDirectory'] });
  return res.canceled || !res.filePaths[0] ? null : res.filePaths[0];
}

async function uniqueDir(parent, name) {
  let dir = path.join(parent, name);
  for (let k = 2; fs.existsSync(dir); k++) dir = path.join(parent, `${name} (${k})`);
  await fsp.mkdir(dir, { recursive: true });
  return dir;
}

/* ───────────── IPC ───────────── */

function savePageData(id, data, sync) {
  if (!ID_RE.test(id)) return;
  const text = JSON.stringify(data);
  return sync ? writeSync(pageFile(id), text) : writeAtomic(pageFile(id), text);
}

async function saveAssetBuffer(buf, ext) {
  ext = String(ext || 'png').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!IMAGE_EXT.includes(ext)) ext = 'png';
  const name = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20) + '.' + ext;
  const file = path.join(ASSETS, name);
  if (!fs.existsSync(file)) await fsp.writeFile(file, buf);
  return name;
}

function registerIpc() {
  ipcMain.handle('data:load', async () => {
    rendererReady = true;
    // Последнюю открытую страницу отдаём сразу здесь: отдельный запрос попадал бы на момент показа окна и ждал ~0,1 с
    let lastPage = null;
    if (prefetched) {
      const { id, text } = prefetched;
      prefetched = null;
      const file = pageFile(id);
      const body = latest.has(file) ? latest.get(file) : await text;
      if (body) lastPage = { id, text: body };
    }
    return { index, settings, dataDir: DATA, version: app.getVersion(), packaged: app.isPackaged, systemLang, lastPage };
  });

  ipcMain.handle('index:save', (_e, data) => {
    index = data;
    return writeAtomic(INDEX_FILE, JSON.stringify(data));
  });

  // Страница уходит в окно строкой: главный процесс её не разбирает, окно разбирает один раз (так быстрее, чем пересылать объект)
  ipcMain.handle('page:load', async (_e, id) => {
    if (!ID_RE.test(id)) return null;
    const file = pageFile(id);
    if (latest.has(file)) return latest.get(file);
    try { return await fsp.readFile(file, 'utf8'); } catch { return null; }
  });

  ipcMain.handle('page:save', (_e, id, data) => savePageData(id, data, false));

  ipcMain.handle('page:delete', async (_e, id) => {
    if (!ID_RE.test(id)) return;
    await chains.get(pageFile(id))?.promise;
    latest.delete(pageFile(id));
    await fsp.rm(pageFile(id), { force: true });
  });

  // Лёгкая выжимка всех страниц для поиска и списка задач
  ipcMain.handle('pages:all', async () => {
    const ids = Object.keys(index?.pages || {}).filter((id) => ID_RE.test(id));
    const read = async (id) => {
      try {
        const file = pageFile(id);
        const page = JSON.parse(latest.has(file) ? latest.get(file) : await fsp.readFile(file, 'utf8'));
        return {
          id,
          blocks: (page.blocks || []).map((b) => ({
            id: b.id, type: b.type, html: b.html, checked: b.checked, remind: b.remind, caption: b.caption, rows: b.rows, page: b.page,
          })),
        };
      } catch { return null; }
    };
    // Файлы читаются пачками параллельно — на сотнях заметок это в разы быстрее, чем по одному
    const out = [];
    for (let i = 0; i < ids.length; i += 24) out.push(...(await Promise.all(ids.slice(i, i + 24).map(read))));
    return out.filter(Boolean);
  });

  ipcMain.on('sync:save', (e, data) => {
    try {
      for (const p of data.pages || []) savePageData(p.id, p.data, true);
      if (data.index) { index = data.index; writeSync(INDEX_FILE, JSON.stringify(index)); }
    } catch (err) { console.error(err); }
    e.returnValue = true;
  });

  ipcMain.handle('asset:save', (_e, bytes, ext) => saveAssetBuffer(Buffer.from(bytes), ext));

  ipcMain.handle('asset:pick', async (_e, multi) => {
    const res = await dialog.showOpenDialog(win, {
      title: tr('pickImages'),
      properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [{ name: tr('images'), extensions: IMAGE_EXT }],
    });
    if (res.canceled) return [];
    const names = [];
    for (const f of res.filePaths) {
      try { names.push(await saveAssetBuffer(await fsp.readFile(f), path.extname(f).slice(1))); } catch {}
    }
    return names;
  });

  ipcMain.handle('settings:set', (_e, patch) => {
    const langChanged = 'lang' in patch && patch.lang !== settings.lang;
    Object.assign(settings, patch);
    if ('autostart' in patch && app.isPackaged) {
      app.setLoginItemSettings({ openAtLogin: !!settings.autostart, args: ['--hidden'] });
    }
    if (langChanged) buildTrayMenu();
    if (['style', 'lang', 'accent'].some((k) => k in patch) && widget && !widget.isDestroyed()) widget.webContents.send('look', widgetLook());
    if (patch.autoBackup) autoBackup();
    return saveSettings();
  });

  ipcMain.handle('win:theme', (_e, { dark, zoom, wall }) => {
    themeState = { dark: !!dark, wall: !!wall };
    if (widget && !widget.isDestroyed()) widget.webContents.send('look', widgetLook());
    if (!win) return;
    nativeTheme.themeSource = settings.theme === 'system' ? 'system' : settings.theme;
    win.setBackgroundColor(dark ? '#191919' : '#ffffff');
    // Поверх обоев кнопки окна — на прозрачном фоне, чтобы не было сплошной плашки
    try { win.setTitleBarOverlay({ ...overlay(dark, zoom), ...(wall && { color: '#00000000' }) }); } catch {}
  });

  ipcMain.handle('file:save', async (_e, { name, content }) => {
    const res = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('documents'), path.basename(name)),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (res.canceled || !res.filePath) return false;
    await fsp.writeFile(res.filePath, content, 'utf8');
    return true;
  });

  ipcMain.handle('file:pdf', async (_e, name) => {
    const res = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('documents'), path.basename(name)),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return false;
    const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 } });
    await fsp.writeFile(res.filePath, pdf);
    return true;
  });

  ipcMain.handle('export:all', async (_e, { files, assets }) => {
    const parent = await pickFolder(tr('exportFolder'));
    if (!parent) return false;
    const root = await uniqueDir(parent, `${tr('exportName')} ${stamp()}`);
    for (const f of files || []) {
      const rel = safeRel(f.path);
      if (!rel) continue;
      const target = path.join(root, rel);
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.writeFile(target, String(f.content), 'utf8');
    }
    if (assets?.length) {
      await fsp.mkdir(path.join(root, 'assets'), { recursive: true });
      for (const a of assets) {
        const name = path.basename(String(a));
        try { await fsp.copyFile(path.join(ASSETS, name), path.join(root, 'assets', name)); } catch {}
      }
    }
    shell.openPath(root);
    return true;
  });

  ipcMain.handle('backup:create', async () => {
    const parent = await pickFolder(tr('backupFolder'));
    if (!parent || path.resolve(parent).toLowerCase().startsWith(path.resolve(DATA).toLowerCase())) return false;
    await drainWrites();
    const root = await uniqueDir(parent, `${tr('backupName')} ${stamp()}`);
    await fsp.cp(DATA, root, {
      recursive: true,
      filter: (src) => !src.startsWith(BACKUPS) && !src.endsWith('.tmp') && !src.endsWith('.stmp'),
    });
    shell.openPath(root);
    return true;
  });

  ipcMain.handle('backup:pick', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: tr('restoreFolder'),
      defaultPath: fs.existsSync(BACKUPS) ? BACKUPS : undefined,
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const dir = res.filePaths[0];
    return isBackupDir(dir) ? { path: dir } : { error: 'bad' };
  });

  ipcMain.handle('backup:restore', async (_e, dir) => {
    if (!dir || !isBackupDir(dir) || path.resolve(dir) === path.resolve(DATA)) return false;
    await drainWrites();
    await snapshot('before-restore ' + stamp());
    // Копия может лежать внутри папки данных — сначала забираем её во временную папку
    const tmp = path.join(app.getPath('temp'), 'liser-restore-' + Date.now());
    await fsp.cp(dir, tmp, { recursive: true });
    // Новые страницы сначала целиком копируются рядом, и только потом подменяют старые:
    // если копирование сорвётся, текущие заметки останутся на месте
    const fresh = PAGES + '.restore';
    await fsp.rm(fresh, { recursive: true, force: true });
    await fsp.cp(path.join(tmp, 'pages'), fresh, { recursive: true });
    latest.clear();
    await fsp.rm(PAGES, { recursive: true, force: true });
    await renameRetry(fresh, PAGES);
    await fsp.copyFile(path.join(tmp, 'index.json'), INDEX_FILE);
    if (fs.existsSync(path.join(tmp, 'assets'))) await fsp.cp(path.join(tmp, 'assets'), ASSETS, { recursive: true, force: false });
    await fsp.rm(tmp, { recursive: true, force: true });
    index = readJson(INDEX_FILE);
    firedKeys.clear();
    win?.webContents.reload();
    return true;
  });

  ipcMain.handle('open:external', (_e, url) => openExternal(String(url)));
  ipcMain.handle('open:datadir', () => shell.openPath(DATA));
  ipcMain.handle('update:check', () => checkUpdate());
  registerWidgetIpc();
}

/* ───────────── Запуск ───────────── */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId(app.isPackaged ? APP_ID : process.execPath);
  if (SELFTEST && !process.env.LISER_GPU) app.disableHardwareAcceleration();
  app.on('second-instance', showWindow);

  app.whenReady().then(() => {
    initStorage();
    systemLang = detectSystemLang();
    Menu.setApplicationMenu(null);

    // Замер запуска (только из исходников, LISER_PROFILE): метки времени из окна, затем выход
    if (DEV && !SELFTEST) DEV.profileStartup(() => win, () => { quitting = true; app.quit(); });
    protocol.handle('liser', async (req) => {
      try {
        const u = new URL(req.url);
        const rel = decodeURIComponent(u.pathname);
        let file;
        const headers = {};
        if (u.host === 'asset') {
          file = path.join(ASSETS, path.basename(rel));
          headers['cache-control'] = 'max-age=31536000, immutable';
          // Окно приложения (liser://app) читает пиксели картинок — для распознавания текста и рисования поверх
          headers['access-control-allow-origin'] = 'liser://app';
        } else if (u.host === 'app') {
          file = path.normalize(path.join(RENDERER, rel === '/' ? 'index.html' : rel));
          if (!file.startsWith(RENDERER)) return new Response('Forbidden', { status: 403 });
        } else {
          return new Response('Not found', { status: 404 });
        }
        const buf = await fsp.readFile(file);
        headers['content-type'] = MIME[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream';
        return new Response(buf, { headers });
      } catch {
        return new Response('Not found', { status: 404 });
      }
    });

    registerIpc();
    if (!SELFTEST || process.env.LISER_HOTKEYTEST) registerHotkey();
    if (!SELFTEST) createTray();
    const lr = settings.lastRoute;
    if (lr?.type === 'page' && ID_RE.test(String(lr.id))) prefetched = { id: lr.id, text: fsp.readFile(pageFile(lr.id), 'utf8').catch(() => null) };
    createWindow();
    if (settings.widget?.open && !SELFTEST) win.webContents.once('did-finish-load', () => setTimeout(openWidget, 600));
    setInterval(reminderTick, 15000);
    setTimeout(reminderTick, 4000);
    setTimeout(autoBackup, 20000);
    setTimeout(autoCheckUpdate, 30000);
    setInterval(autoCheckUpdate, 24 * 3600 * 1000);
    setInterval(autoBackup, 3 * 3600 * 1000);
  });

  app.on('window-all-closed', () => { quitting = true; app.quit(); });
  app.on('will-quit', () => globalShortcut.unregisterAll());

  let drained = false;
  app.on('before-quit', (e) => {
    quitting = true;
    if (drained || pendingWrites === 0) return;
    e.preventDefault();
    drainWrites().then(() => { drained = true; app.quit(); });
  });
}
