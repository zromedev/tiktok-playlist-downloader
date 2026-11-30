// Page logic: settings, starting jobs, and turning tiktok_dl.py events into the video list.
const $ = (id) => document.getElementById(id);

const els = {
  urls: $('urls'), outputPath: $('outputPath'), limit: $('limit'), noArchive: $('noArchive'),
  accountStatus: $('accountStatus'), btnLogin: $('btnLogin'),
  btnPreview: $('btnPreview'), btnDownload: $('btnDownload'), btnCancel: $('btnCancel'),
  btnChoose: $('btnChoose'), btnOpenOut: $('btnOpenOut'), btnUpdate: $('btnUpdate'),
  envStatus: $('envStatus'), message: $('message'),
  summary: $('summary'), sumTitle: $('sumTitle'), sumDetail: $('sumDetail'), sumPercent: $('sumPercent'), sumBar: $('sumBar'),
  playlists: $('playlists'), empty: $('empty'), log: $('log'), logCount: $('logCount'), logBox: $('logBox'),
  tplPlaylist: $('tplPlaylist'), tplVideo: $('tplVideo'),
};

const state = {
  output: '',
  envReady: false,
  running: false,
  mode: null,          // 'list' | 'download'
  cancelled: false,
  rows: new Map(),     // video id -> { el, video, state, file }
  logLines: 0,
  loggedIn: false,
  lastUrls: [],
};

const isShortDrama = (u) => /tiktok\.com\/shortdrama\//i.test(u);
const LOGIN_HINT = 'TikTok ne montre les short dramas qu\'aux comptes connectés : cliquez sur « Se connecter », puis relancez.';

const STATUS_TEXT = {
  pending: 'En attente',
  ready: 'Prête',
  downloading: 'Téléchargement',
  done: 'Terminée',
  skipped: 'Déjà téléchargée',
  error: 'Erreur',
};

// ---------------------------------------------------------------- helpers

function fmtBytes(n) {
  if (!n && n !== 0) return '';
  const units = ['o', 'Ko', 'Mo', 'Go'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0).replace('.', ',')} ${units[i]}`;
}

function fmtDuration(s) {
  if (!s) return '';
  s = Math.round(s);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function setMessage(text, info = false) {
  els.message.textContent = text || '';
  els.message.classList.toggle('info', info);
}

function log(message, level = 'info') {
  const line = document.createElement('span');
  if (level === 'error') line.className = 'err';
  if (level === 'warning') line.className = 'warn';
  line.textContent = message + '\n';
  els.log.appendChild(line);
  while (els.log.childNodes.length > 1500) els.log.firstChild.remove();
  els.log.scrollTop = els.log.scrollHeight;
  state.logLines++;
  els.logCount.textContent = `(${state.logLines})`;
}

function saveSettings() {
  localStorage.setItem('settings', JSON.stringify({
    output: state.output, limit: els.limit.value,
    noArchive: els.noArchive.checked, urls: els.urls.value,
  }));
}

function setOutput(dir) {
  state.output = dir;
  els.outputPath.textContent = dir;
  els.outputPath.title = dir;
}

function updateButtons() {
  const busy = state.running || !state.envReady;
  els.btnPreview.disabled = busy;
  els.btnDownload.disabled = busy;
  els.btnUpdate.disabled = state.running;
  els.btnChoose.disabled = state.running;
  els.btnLogin.disabled = state.running;
  els.btnCancel.hidden = !state.running;
  els.btnPreview.hidden = state.running;
  els.btnDownload.hidden = state.running;
}

// ---------------------------------------------------------------- environment

async function checkEnv() {
  const env = await window.api.checkEnv();
  if (env.ready) {
    state.envReady = true;
    els.envStatus.className = 'pill pill-ok';
    els.envStatus.textContent = `yt-dlp ${env.ytdlp}`;
  } else {
    await install(false);
  }
  updateButtons();
}

async function install(upgrade) {
  state.envReady = false;
  updateButtons();
  els.envStatus.className = 'pill pill-warn';
  els.envStatus.textContent = upgrade ? 'Mise à jour…' : 'Installation de yt-dlp…';
  setMessage(upgrade ? '' : 'Première utilisation : installation des outils (une minute environ)…', true);
  const r = await window.api.installEnv(upgrade);
  if (r.ok) {
    state.envReady = true;
    els.envStatus.className = 'pill pill-ok';
    els.envStatus.textContent = `yt-dlp ${r.ytdlp}`;
    setMessage(upgrade ? 'yt-dlp est à jour.' : '', true);
  } else {
    els.envStatus.className = 'pill pill-err';
    els.envStatus.textContent = 'Installation échouée';
    setMessage(r.error);
    els.logBox.open = true;
    // keep the buttons usable if a previous install still works
    state.envReady = (await window.api.checkEnv()).ready;
  }
  updateButtons();
}

// ---------------------------------------------------------------- TikTok account

function showAuth({ loggedIn, username }) {
  state.loggedIn = loggedIn;
  els.accountStatus.classList.toggle('on', loggedIn);
  els.accountStatus.textContent = loggedIn ? (username ? `@${username}` : 'Connecté') : 'Non connecté';
  els.accountStatus.title = loggedIn
    ? 'Votre session TikTok est utilisée pour les contenus réservés aux comptes connectés (short dramas, vidéos privées)'
    : 'Nécessaire pour les short dramas et les contenus privés';
  els.btnLogin.textContent = loggedIn ? 'Se déconnecter' : 'Se connecter';
  if (loggedIn && els.message.textContent === LOGIN_HINT) setMessage('Connecté à TikTok. Vous pouvez relancer le téléchargement.', true);
}

els.btnLogin.addEventListener('click', async () => {
  if (state.loggedIn) {
    await window.api.logout();
    setMessage('Déconnecté de TikTok.', true);
  } else {
    setMessage('Connectez-vous dans la fenêtre TikTok qui vient de s\'ouvrir. Elle se fermera toute seule.', true);
    await window.api.login();
  }
});
window.api.onAuthChanged(showAuth);

// ---------------------------------------------------------------- rendering

function resetResults() {
  state.rows.clear();
  els.playlists.innerHTML = '';
  els.summary.hidden = true;
}

function setRow(row, newState, detail) {
  row.state = newState;
  row.el.dataset.state = newState;
  row.el.querySelector('.status').textContent = STATUS_TEXT[newState];
  if (detail !== undefined) row.el.querySelector('.detail').textContent = detail;
  const hasFile = Boolean(row.file);
  row.el.querySelector('.act-play').hidden = !hasFile;
  row.el.querySelector('.act-folder').hidden = !hasFile;
}

function renderPlaylist(ev) {
  els.empty.hidden = true;
  const node = els.tplPlaylist.content.firstElementChild.cloneNode(true);
  node.querySelector('.pl-title').textContent = ev.title;
  const archived = ev.videos.filter((v) => v.archived).length;
  node.querySelector('.pl-count').textContent =
    `${ev.count} vidéo${ev.count > 1 ? 's' : ''}` + (archived ? ` · ${archived} déjà téléchargée${archived > 1 ? 's' : ''}` : '');

  const list = node.querySelector('.videos');
  for (const v of ev.videos) {
    const li = els.tplVideo.content.firstElementChild.cloneNode(true);
    li.querySelector('.idx').textContent = v.index;
    li.querySelector('.title').textContent = v.title;
    li.querySelector('.title').title = v.title;
    const img = li.querySelector('img');
    if (v.thumbnail) {
      img.src = v.thumbnail;
      img.addEventListener('error', () => img.classList.add('broken'));
    } else {
      img.classList.add('broken');
    }
    const row = { el: li, video: v, state: 'pending', file: null };
    li.querySelector('.act-web').addEventListener('click', () => window.api.openUrl(v.url));
    li.querySelector('.act-folder').addEventListener('click', () => window.api.showFile(row.file));
    li.querySelector('.act-play').addEventListener('click', () => window.api.openFile(row.file));

    const initial = v.archived ? 'skipped' : (state.mode === 'list' ? 'ready' : 'pending');
    setRow(row, initial, [fmtDuration(v.duration), v.uploader ? '@' + v.uploader : ''].filter(Boolean).join(' · '));
    state.rows.set(v.id, row);
    list.appendChild(li);
  }
  els.playlists.appendChild(node);
  updateSummary();
}

function updateSummary(currentProgress = 0) {
  const rows = [...state.rows.values()];
  if (!rows.length) return;
  els.summary.hidden = false;
  const total = rows.length;
  const count = (s) => rows.filter((r) => r.state === s).length;
  const done = count('done'), skipped = count('skipped'), errors = count('error');

  if (state.mode === 'list') {
    els.sumTitle.textContent = `${total} vidéo${total > 1 ? 's' : ''} trouvée${total > 1 ? 's' : ''}`;
    els.sumDetail.textContent = skipped ? `${total - skipped} à télécharger · ${skipped} déjà dans le dossier` : 'prêtes à être téléchargées';
    els.sumPercent.textContent = '';
    els.sumBar.style.width = '0';
    return;
  }

  const finished = done + skipped + errors;
  const pct = Math.min(100, ((finished + currentProgress) / total) * 100);
  els.sumTitle.textContent = state.running ? 'Téléchargement en cours' : (state.cancelled ? 'Arrêté' : 'Terminé');
  const parts = [`${done} téléchargée${done > 1 ? 's' : ''}`];
  if (skipped) parts.push(`${skipped} ignorée${skipped > 1 ? 's' : ''}`);
  if (errors) parts.push(`${errors} erreur${errors > 1 ? 's' : ''}`);
  els.sumDetail.textContent = `${finished} / ${total} · ${parts.join(' · ')}`;
  els.sumPercent.textContent = `${Math.floor(pct)} %`;
  els.sumBar.style.width = `${pct}%`;
}

// ---------------------------------------------------------------- job events

window.api.onEvent((ev) => {
  const row = ev.id ? state.rows.get(String(ev.id)) : null;
  switch (ev.event) {
    case 'playlist':
      renderPlaylist(ev);
      break;
    case 'playlist_error':
      log(`Lien impossible à lire : ${ev.url}\n  ${ev.message}`, 'error');
      setMessage('Un lien n\'a pas pu être lu (voir le journal).');
      break;
    case 'video_start':
      if (row) {
        setRow(row, 'downloading', 'Préparation…');
        row.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
      break;
    case 'progress':
      if (row) {
        const pct = ev.total ? ev.downloaded / ev.total : 0;
        row.el.querySelector('.bar-fill').style.width = `${pct * 100}%`;
        const bits = [];
        if (ev.total) bits.push(`${Math.floor(pct * 100)} % de ${fmtBytes(ev.total)}`);
        else if (ev.downloaded) bits.push(fmtBytes(ev.downloaded));
        if (ev.speed) bits.push(`${fmtBytes(ev.speed)}/s`);
        row.el.querySelector('.detail').textContent = bits.join(' · ');
        updateSummary(pct);
      }
      break;
    case 'video_done':
      if (row) {
        row.file = ev.file;
        setRow(row, 'done', ev.file ? ev.file.split(/[\\/]/).pop() : '');
      }
      updateSummary();
      break;
    case 'video_skipped':
      if (row) setRow(row, 'skipped');
      updateSummary();
      break;
    case 'video_error':
      if (row) {
        let msg = (ev.message || '').replace(/^ERROR:\s*/, '');
        if (/No video formats found/i.test(msg)) {
          msg = state.loggedIn ? 'Vidéo non disponible pour votre compte (épisode payant ?)' : 'Connexion TikTok nécessaire';
        }
        setRow(row, 'error', msg);
      }
      updateSummary();
      break;
    case 'log':
      log(ev.message, ev.level);
      break;
    case 'done':
      break;
  }
});

window.api.onExit(({ code }) => {
  state.running = false;
  // anything still waiting was interrupted
  for (const row of state.rows.values()) {
    if (row.state === 'downloading' || (row.state === 'pending' && state.cancelled)) setRow(row, 'pending', state.cancelled ? 'Arrêté' : '');
  }
  if (state.cancelled) setMessage('Téléchargement arrêté. Relancez pour reprendre là où il s\'est arrêté.', true);
  else if (!state.rows.size && code !== 0) setMessage('Aucune vidéo trouvée. Vérifiez le lien (voir le journal).');
  else if (!state.loggedIn && state.lastUrls.some(isShortDrama)) setMessage(LOGIN_HINT, state.mode === 'list');
  else if (state.mode === 'download') setMessage('');
  updateSummary();
  updateButtons();
});

// ---------------------------------------------------------------- actions

async function start(mode) {
  const urls = els.urls.value.split(/\s+/).filter(Boolean);
  if (!urls.length) {
    setMessage('Collez d\'abord le lien d\'une playlist TikTok.');
    els.urls.focus();
    return;
  }
  const bad = urls.filter((u) => !/^https?:\/\/([\w-]+\.)?tiktok\.com\//i.test(u));
  if (bad.length) {
    setMessage(`Lien non TikTok : ${bad[0]}`);
    return;
  }
  if (mode === 'download' && !state.loggedIn && urls.some(isShortDrama)) {
    setMessage(LOGIN_HINT);
    return;
  }
  state.lastUrls = urls;
  saveSettings();
  resetResults();
  setMessage(mode === 'list' ? 'Lecture de la playlist…' : 'Lecture de la playlist puis téléchargement…', true);
  state.mode = mode;
  state.cancelled = false;
  state.running = true;
  updateButtons();

  const r = await window.api.start({
    urls,
    list: mode === 'list',
    output: state.output,
    limit: Number(els.limit.value) || 0,
    noArchive: els.noArchive.checked,
    sleep: 1,
  });
  if (!r.ok) {
    state.running = false;
    setMessage(r.error);
    updateButtons();
  }
}

els.btnPreview.addEventListener('click', () => start('list'));
els.btnDownload.addEventListener('click', () => start('download'));
els.btnCancel.addEventListener('click', () => {
  state.cancelled = true;
  window.api.cancel();
});
els.btnUpdate.addEventListener('click', () => install(true));
els.btnChoose.addEventListener('click', async () => {
  const dir = await window.api.chooseFolder(state.output);
  if (dir) { setOutput(dir); saveSettings(); }
});
els.btnOpenOut.addEventListener('click', () => window.api.openFolder(state.output));
els.urls.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) start('download');
});
for (const el of [els.limit, els.noArchive, els.urls]) el.addEventListener('change', saveSettings);

window.api.onSetupLog((line) => log(line));

// ---------------------------------------------------------------- init

(async function init() {
  const defaults = await window.api.defaults();
  const saved = JSON.parse(localStorage.getItem('settings') || '{}');
  setOutput(saved.output || defaults.output);
  els.limit.value = saved.limit || '';
  els.noArchive.checked = Boolean(saved.noArchive);
  els.urls.value = saved.urls || '';
  showAuth(await window.api.authStatus());
  updateButtons();
  await checkEnv();
})();
