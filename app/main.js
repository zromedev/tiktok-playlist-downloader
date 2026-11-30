// Main process: window, Python environment setup and the download jobs (tiktok_dl.py --json).
//
// Two ways of running:
//  - development (npm start): uses ../.venv and ../tiktok_dl.py, yt-dlp is updated with pip;
//  - packaged .exe: uses resources/engine/tiktok_dl.exe (PyInstaller build, no Python needed),
//    yt-dlp is updated by downloading the latest wheel from PyPI into the user data folder.
const { app, BrowserWindow, ipcMain, dialog, shell, session, net } = require('electron');
const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const PACKAGED = app.isPackaged;
const ROOT = path.join(__dirname, '..');                 // tiktok-playlist-downloader/ (dev only)
const SCRIPT = path.join(ROOT, 'tiktok_dl.py');
const REQUIREMENTS = path.join(ROOT, 'requirements.txt');
const VENV = path.join(ROOT, '.venv');
const PY = process.platform === 'win32'
  ? path.join(VENV, 'Scripts', 'python.exe')
  : path.join(VENV, 'bin', 'python');
const ENGINE = path.join(process.resourcesPath, 'engine', 'tiktok_dl.exe');
const WHEEL = path.join(app.getPath('userData'), 'yt-dlp', 'yt_dlp.whl');   // updated yt-dlp (packaged)

function engineEnv(wheel = WHEEL) {
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' };
  if (PACKAGED && fs.existsSync(wheel)) env.TTDL_YTDLP_PATH = wheel;
  return env;
}
const PY_ENV = engineEnv();

// command + arguments that run tiktok_dl.py in either mode
function engineCommand(args) {
  return PACKAGED ? [ENGINE, args] : [PY, ['-u', SCRIPT, ...args]];
}

let win = null;
let job = null;      // the running tiktok_dl.py process
let busySetup = false;

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 860,
    minHeight: 600,
    backgroundColor: '#0f1014',
    title: 'TikTok Playlist Downloader',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // links clicked in the page open in the user's browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

app.whenReady().then(() => {
  // TikTok's CDN refuses thumbnails without a TikTok referer
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['https://*.tiktokcdn.com/*', 'https://*.tiktokcdn-us.com/*', 'https://*.tiktokcdn-eu.com/*'] },
    (details, callback) => {
      details.requestHeaders.Referer = 'https://www.tiktok.com/';
      callback({ requestHeaders: details.requestHeaders });
    });
  createWindow();
});

app.on('window-all-closed', () => {
  killJob();
  app.quit();
});

// ---------------------------------------------------------------- Python environment

function envReady(wheel) {
  if (!fs.existsSync(PACKAGED ? ENGINE : PY)) return false;
  const [cmd, args] = engineCommand(['--ytdlp-version']);
  const r = spawnSync(cmd, args, { env: engineEnv(wheel), encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout.trim() : false;
}

// Packaged app: fetch the latest yt-dlp wheel from PyPI, check its hash, test it, then switch to it.
async function updateFromPyPI() {
  const current = envReady();
  send('setup:log', '> Recherche de la dernière version de yt-dlp sur PyPI');
  const res = await net.fetch('https://pypi.org/pypi/yt-dlp/json');
  if (!res.ok) throw new Error(`PyPI a répondu ${res.status}`);
  const meta = await res.json();
  const latest = meta.info.version;
  if (latest === current) {
    send('setup:log', `yt-dlp ${current} est déjà la dernière version`);
    return current;
  }
  const file = (meta.urls || []).find((f) => f.packagetype === 'bdist_wheel' && f.filename.endsWith('-none-any.whl'));
  if (!file) throw new Error('Aucun fichier wheel trouvé pour cette version');

  send('setup:log', `> Téléchargement de yt-dlp ${latest} (${(file.size / 1048576).toFixed(1)} Mo)`);
  const dl = await net.fetch(file.url);
  if (!dl.ok) throw new Error(`Téléchargement refusé (${dl.status})`);
  const data = Buffer.from(await dl.arrayBuffer());
  const sha = crypto.createHash('sha256').update(data).digest('hex');
  if (sha !== file.digests.sha256) throw new Error('Le fichier téléchargé est corrompu (empreinte SHA-256 différente)');

  fs.mkdirSync(path.dirname(WHEEL), { recursive: true });
  const tmp = `${WHEEL}.new`;
  fs.writeFileSync(tmp, data);
  const tested = envReady(tmp);
  if (tested !== latest) {
    fs.rmSync(tmp, { force: true });
    throw new Error(`La nouvelle version ne démarre pas, la version ${current} est conservée`);
  }
  fs.renameSync(tmp, WHEEL);
  Object.assign(PY_ENV, engineEnv());
  send('setup:log', `yt-dlp mis à jour : ${current} → ${latest}`);
  return latest;
}

function run(cmd, args, label) {
  return new Promise((resolve) => {
    send('setup:log', `> ${label}`);
    const p = spawn(cmd, args, { cwd: ROOT, env: PY_ENV, windowsHide: true });
    const forward = (buf) => buf.toString().split(/\r?\n/).filter(Boolean).forEach((l) => send('setup:log', l));
    p.stdout.on('data', forward);
    p.stderr.on('data', forward);
    p.on('error', (err) => { send('setup:log', String(err)); resolve(false); });
    p.on('close', (code) => resolve(code === 0));
  });
}

async function findSystemPython() {
  const candidates = process.platform === 'win32'
    ? [['py', ['-3']], ['python', []], ['python3', []]]
    : [['python3', []], ['python', []]];
  for (const [cmd, pre] of candidates) {
    const r = spawnSync(cmd, [...pre, '--version'], { encoding: 'utf8', windowsHide: true });
    if (r.status === 0) return [cmd, pre];
  }
  return null;
}

ipcMain.handle('env:check', () => {
  const version = envReady();
  return { ready: Boolean(version), ytdlp: version || null };
});

ipcMain.handle('env:install', async (_e, { upgrade } = {}) => {
  if (busySetup) return { ok: false, error: 'Installation déjà en cours' };
  busySetup = true;
  try {
    if (PACKAGED) {
      if (!upgrade) {
        const version = envReady();
        return version ? { ok: true, ytdlp: version } : { ok: false, error: 'Le moteur de téléchargement est introuvable. Réinstallez l\'application.' };
      }
      try {
        return { ok: true, ytdlp: await updateFromPyPI() };
      } catch (err) {
        send('setup:log', String(err.message || err));
        return { ok: false, error: `Mise à jour impossible : ${err.message || err}` };
      }
    }
    if (!fs.existsSync(PY)) {
      const sys = await findSystemPython();
      if (!sys) return { ok: false, error: 'Python est introuvable. Installez-le depuis python.org puis relancez.' };
      const [cmd, pre] = sys;
      if (!(await run(cmd, [...pre, '-m', 'venv', VENV], 'Création de l\'environnement Python'))) {
        return { ok: false, error: 'Impossible de créer l\'environnement Python' };
      }
    }
    const args = ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', REQUIREMENTS];
    if (upgrade) args.splice(3, 0, '--upgrade');
    const ok = await run(PY, args, upgrade ? 'Mise à jour de yt-dlp' : 'Installation de yt-dlp');
    const version = envReady();
    return ok && version ? { ok: true, ytdlp: version } : { ok: false, error: 'L\'installation a échoué (voir le journal)' };
  } finally {
    busySetup = false;
  }
});

// ---------------------------------------------------------------- TikTok account
// The user signs in on tiktok.com in a window of its own (persistent session, kept between launches).
// Before each download its cookies are written to a cookies.txt that yt-dlp reads: no need to read
// Chrome's cookies, which Chrome locks while open and encrypts.

const TT_PARTITION = 'persist:tiktok';
const COOKIES_FILE = path.join(app.getPath('userData'), 'tiktok_cookies.txt');
const CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
let loginWin = null;

const ttSession = () => session.fromPartition(TT_PARTITION);

async function ttCookies() {
  const all = await ttSession().cookies.get({});
  return all.filter((c) => /(^|\.)tiktok\.com$/.test(c.domain.replace(/^\./, '')) || c.domain.endsWith('tiktok.com'));
}

async function authStatus() {
  const cookies = await ttCookies();
  const loggedIn = cookies.some((c) => c.name === 'sessionid' && c.value);
  let username = null;
  if (loggedIn) {
    try {
      const r = await ttSession().fetch('https://www.tiktok.com/passport/web/account/info/?aid=1988',
        { headers: { 'User-Agent': CHROME_UA } });
      const j = await r.json();
      username = j?.data?.username || j?.data?.screen_name || null;
    } catch { /* name is only cosmetic */ }
  }
  return { loggedIn, username };
}

async function exportCookies() {
  const cookies = await ttCookies();
  const lines = ['# Netscape HTTP Cookie File', '# Written by TikTok Playlist Downloader', ''];
  for (const c of cookies) {
    const domain = c.hostOnly ? c.domain.replace(/^\./, '') : (c.domain.startsWith('.') ? c.domain : `.${c.domain}`);
    lines.push([domain, c.hostOnly ? 'FALSE' : 'TRUE', c.path || '/', c.secure ? 'TRUE' : 'FALSE',
      c.expirationDate ? Math.floor(c.expirationDate) : 0, c.name, c.value].join('\t'));
  }
  fs.writeFileSync(COOKIES_FILE, lines.join('\n') + '\n', { mode: 0o600 });
  return COOKIES_FILE;
}

async function notifyAuth() {
  send('auth:changed', await authStatus());
}

ipcMain.handle('auth:status', () => authStatus());

ipcMain.handle('auth:login', () => {
  if (loginWin && !loginWin.isDestroyed()) { loginWin.focus(); return; }
  ttSession().setUserAgent(CHROME_UA);
  loginWin = new BrowserWindow({
    width: 520, height: 760, parent: win, title: 'Connexion à TikTok', autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    webPreferences: { partition: TT_PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  loginWin.removeMenu();
  loginWin.webContents.setWindowOpenHandler(({ url }) => {
    // sign-in providers (Google, Apple, ...) open popups: keep them in the same session
    if (/^https:\/\//.test(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { parent: loginWin, autoHideMenuBar: true, webPreferences: { partition: TT_PARTITION } } };
    }
    return { action: 'deny' };
  });
  loginWin.loadURL('https://www.tiktok.com/login');

  const timer = setInterval(async () => {
    if (!loginWin || loginWin.isDestroyed()) return clearInterval(timer);
    const { loggedIn } = await authStatus();
    if (loggedIn) {
      clearInterval(timer);
      await notifyAuth();
      setTimeout(() => loginWin && !loginWin.isDestroyed() && loginWin.close(), 1500);
    }
  }, 1500);
  loginWin.on('closed', () => { clearInterval(timer); loginWin = null; notifyAuth(); });
});

ipcMain.handle('auth:logout', async () => {
  await ttSession().clearStorageData();
  fs.rmSync(COOKIES_FILE, { force: true });
  await notifyAuth();
  return true;
});

// ---------------------------------------------------------------- download jobs

function killJob() {
  if (!job) return;
  const pid = job.pid;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
  } else {
    job.kill('SIGTERM');
  }
}

ipcMain.handle('job:start', async (_e, opts) => {
  if (job) return { ok: false, error: 'Un téléchargement est déjà en cours' };
  const account = (await authStatus()).loggedIn;
  const urls = (opts.urls || []).map((u) => u.trim()).filter((u) => /^https?:\/\//i.test(u));
  if (!urls.length) return { ok: false, error: 'Ajoutez au moins un lien TikTok valide' };

  const args = ['--json', '-o', opts.output];
  if (opts.list) args.push('--list');
  if (opts.limit > 0) args.push('-n', String(Math.floor(opts.limit)));
  if (opts.noArchive) args.push('--no-archive');
  if (account) args.push('--cookies', await exportCookies());
  else if (opts.browser) args.push('--cookies-from-browser', opts.browser);
  if (opts.sleep >= 0) args.push('--sleep', String(opts.sleep));
  args.push(...urls);

  const [cmd, cmdArgs] = engineCommand(args);
  job = spawn(cmd, cmdArgs, { cwd: PACKAGED ? app.getPath('userData') : ROOT, env: PY_ENV, windowsHide: true });

  let buffer = '';
  job.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        send('job:event', JSON.parse(line));
      } catch {
        send('job:event', { event: 'log', level: 'info', message: line });
      }
    }
  });
  job.stderr.on('data', (chunk) => {
    chunk.toString('utf8').split(/\r?\n/).filter(Boolean)
      .forEach((message) => send('job:event', { event: 'log', level: 'error', message }));
  });
  job.on('error', (err) => send('job:event', { event: 'log', level: 'error', message: String(err) }));
  job.on('close', (code) => {
    job = null;
    send('job:exit', { code });
  });
  return { ok: true };
});

ipcMain.handle('job:cancel', () => {
  killJob();
  return true;
});

// ---------------------------------------------------------------- small helpers for the page

ipcMain.handle('app:defaults', () => ({
  output: path.join(app.getPath('videos'), 'TikTok'),
}));

ipcMain.handle('dialog:folder', async (_e, current) => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Dossier de destination',
    defaultPath: current || app.getPath('videos'),
    properties: ['openDirectory', 'createDirectory'],
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('shell:openFolder', async (_e, dir) => {
  fs.mkdirSync(dir, { recursive: true });
  return shell.openPath(dir);
});

ipcMain.handle('shell:showFile', (_e, file) => {
  if (file && fs.existsSync(file)) shell.showItemInFolder(file);
});

ipcMain.handle('shell:openFile', (_e, file) => {
  if (file && fs.existsSync(file)) return shell.openPath(file);
});

ipcMain.handle('shell:openUrl', (_e, url) => {
  if (/^https:\/\/(www\.|vm\.|vt\.)?tiktok\.com\//.test(url)) shell.openExternal(url);
});
