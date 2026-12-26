import { APP, SUBJECTS, CATEGORIES, PARTS, DEFAULT_YEARS, SUBJECT_COLORS, subjectColor } from './config.js';
import { esc, norm, words, sameName, sameSegs, fmtSize, fmtDate, fmtAgo, plural, extOf, baseOf, kindOf, kindLabel, hasThumb, cleanName, cmpName, debounce } from './util.js';
import { Tree, kvGet, kvSet, kvClear } from './store.js';
import { Meta } from './meta.js';
import { createAuth } from './auth.js';
import { GraphDrive } from './drive-graph.js';
import { DemoDrive } from './drive-demo.js';
import { I, toast, openSheet, closeSheet, sheetOpen, confirmSheet, promptSheet, choose, plein } from './ui.js';
import { attendre, enFond, echange } from './attente.js';
import { showViewer, closeViewer, viewerOpen, viewerFileId } from './viewer.js';
import { initImport, openImport, readZip, readDropped, fromDirInput, isZip } from './import.js';
import { subjectList, catList, applyFolderChange, movePathInfos, showSubject } from './layout.js';
import { Offline, LIMITS, persist, persisted } from './offline.js';
import { smartSearch, suggest } from './smart.js';

const $ = (s, el = document) => el.querySelector(s);
const LS = {
  get: (k, d = null) => localStorage.getItem('classeur.' + k) ?? d,
  set: (k, v) => (v == null || v === '' ? localStorage.removeItem('classeur.' + k) : localStorage.setItem('classeur.' + k, v)),
};

const S = {
  drive: null, auth: null, demo: false, tree: new Tree(), meta: null, cfg: null,
  cacheKey: null, syncing: null, error: null, lastSync: null, renderedVersion: -1,
  filters: { year: LS.get('year.filter', ''), lycee: LS.get('lycee.filter', ''),
    concours: LS.get('concours.filter', ''), session: LS.get('session.filter', ''), theme: LS.get('theme.filter', '') },
  search: { q: '' },
  scope: null, // recherche intelligente limitée au dossier affiché : { key, q }
  sort: LS.get('sort', 'name'),
  thumbs: new Map(), account: null, installEvt: null, upload: null, offline: null,
};

// ======================================================================
// Classement
// ======================================================================
// Matières = liste de config.js + matières ajoutées dans les réglages
// + tout dossier créé directement à la racine dans OneDrive (par toi, Claude, ChatGPT…).
function buildCfg() {
  const st = S.meta?.settings || {};
  const subjects = subjectList(st);
  const top = S.tree.children(S.tree.rootId).filter((it) => it.folder).sort((a, b) => cmpName(a.name, b.name));
  for (const it of top) {
    if (subjects.some((s) => sameName(s.name, it.name))) continue;
    const h = [...norm(it.name)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
    subjects.push({ id: 'dir:' + norm(it.name), name: it.name, short: it.name, abbr: it.name.slice(0, 2),
      color: SUBJECT_COLORS[h % SUBJECT_COLORS.length], auto: true });
  }
  return {
    subjects,
    lycees: st.lycees || [],
    years: st.years || DEFAULT_YEARS,
  };
}

// Lycée / année d'un fichier : saisis dans l'app (par identifiant) ou écrits par une IA
// dans donnees.json > "chemins" (par chemin, ex. "Mathématiques/DL/Énoncés/DL1.pdf").
let pathMetaCache = { src: null, m: new Map() };
function fmeta(f, pathOnly = false) {
  const byId = pathOnly ? {} : S.meta.file(f.id);
  const paths = S.meta.data.chemins;
  if (!paths || typeof paths !== 'object') return byId;
  if (pathMetaCache.src !== paths) {
    pathMetaCache = { src: paths, m: new Map(Object.entries(paths).map(([k, v]) => [k.split('/').map(norm).join('/'), v])) };
  }
  const p = pathMetaCache.m.get(S.tree.path(f.id).map(norm).join('/'));
  return p ? { ...p, ...byId } : byId;
}
const subj = (id) => S.cfg.subjects.find((s) => s.id === id);
// Catégorie (avec son nom dans la matière sid, s'il a été personnalisé).
const cat = (id, sid) => (sid ? catList(S.meta?.settings, sid) : CATEGORIES).find((c) => c.id === id);
const cats = (sid) => catList(S.meta?.settings, sid);
// Une matière ou catégorie prévue s'affiche sauf si elle a été supprimée (et que son dossier n'existe plus).
const shown = (s) => !s.hidden || !!S.tree.idAt([s.name]);
const catShown = (s, c) => !c.hidden || !!S.tree.idAt([s.name, c.name]);
const part = (id) => PARTS.find((p) => p.id === id);

// Lit un chemin de dossier : matière / catégorie / (énoncés|corrigés) / sous-dossiers…
function classify(dir) {
  const r = { subject: null, category: null, part: null, sub: [] };
  const s = dir.length ? S.cfg.subjects.find((x) => sameName(x.name, dir[0])) : null;
  if (!s) { r.sub = [...dir]; r.raw = dir.length > 0; return r; }
  r.subject = s.id;
  const c = dir.length > 1 ? cats(s.id).find((x) => sameName(x.name, dir[1])) : null;
  if (!c) { r.sub = dir.slice(1); return r; }
  r.category = c.id;
  let i = 2;
  if (c.split && dir.length > 2) {
    const p = PARTS.find((x) => sameName(x.name, dir[2]));
    if (p) { r.part = p.id; i = 3; }
  }
  r.sub = dir.slice(i);
  return r;
}

function destSegs(st) {
  if (!st.subject) return st.raw && st.sub.length ? [...st.sub] : null;
  const out = [subj(st.subject).name];
  if (st.category) {
    const c = cat(st.category, st.subject);
    out.push(c.name);
    if (c.split) out.push(part(st.part || 'enonces').name);
  }
  return [...out, ...(st.sub || [])];
}

const dirOf = (f) => S.tree.path(f.id).slice(0, -1);
let infoCache = { v: -1, m: new Map() };
function info(f) {
  if (infoCache.v !== S.tree.version) infoCache = { v: S.tree.version, m: new Map() };
  let r = infoCache.m.get(f.id);
  if (!r) { r = classify(dirOf(f)); infoCache.m.set(f.id, r); }
  return r;
}

function guess(name) {
  const w = ' ' + words(name) + ' ';
  const r = {};
  for (const s of S.cfg.subjects) if (s.match && shown(s) && new RegExp(s.match).test(w)) { r.subject = s.id; break; }
  for (const c of CATEGORIES) if (c.match && new RegExp(c.match).test(w)) { r.category = c.id; break; }
  if (/\b(corriges?|corrigee|correction|corr|solutions?|sol)\b/.test(w)) r.part = 'corriges';
  for (const y of [...S.cfg.years].sort((a, b) => b.length - a.length)) if (w.includes(' ' + words(y) + ' ')) { r.year = y; break; }
  for (const l of S.cfg.lycees) { const lw = words(l); if (lw.length > 2 && w.includes(' ' + lw + ' ')) { r.lycee = l; break; } }
  return r;
}

const visible = (f) => {
  const m = fmeta(f);
  const F = S.filters;
  return (!F.year || m.year === F.year) && (!F.lycee || m.lycee === F.lycee)
    && (!F.concours || m.concours === F.concours) && (!F.session || String(m.session || '') === F.session)
    && (!F.theme || (Array.isArray(m.themes) && m.themes.includes(F.theme)));
};

// Valeurs des filtres d'annales (concours, session, thème), avec le nombre de fichiers.
let annIdx = { src: null, files: -1, v: null };
function annalesIndex() {
  const ch = S.meta?.data?.chemins;
  if (annIdx.src === ch && annIdx.files === S.tree.version && annIdx.v) return annIdx.v;
  const c = new Map(), se = new Map(), th = new Map();
  const add = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (const f of S.tree.files()) {
    const m = fmeta(f);
    if (!m.concours && !m.session && !m.themes) continue;
    if (m.concours) add(c, m.concours);
    if (m.session) add(se, String(m.session));
    for (const t of m.themes || []) add(th, t);
  }
  const list = (m, sort) => [...m.entries()].sort(sort).map(([v, n]) => ({ v, l: v, hint: plural(n, 'fichier', 'fichiers') }));
  annIdx = { src: ch, files: S.tree.version, v: {
    concours: list(c, (a, b) => b[1] - a[1] || cmpName(a[0], b[0])),
    session: list(se, (a, b) => b[0].localeCompare(a[0])),
    theme: list(th, (a, b) => cmpName(a[0], b[0])),
  } };
  return annIdx.v;
}
const vis = (list) => list.filter(visible);

function sortFiles(list) {
  return [...list].sort(S.sort === 'date' ? (a, b) => (b.ctime || '').localeCompare(a.ctime || '') : (a, b) => cmpName(a.name, b.name));
}

function placeLabel(f) {
  const c = info(f);
  if (!c.subject) return dirOf(f).join(' › ') || APP.rootFolder;
  return [subj(c.subject).short, c.category && cat(c.category, c.subject).name, c.part && part(c.part).name, ...c.sub].filter(Boolean).join(' › ');
}

// Fichiers ouverts récemment (sur cet appareil) : [{ id, t }], le plus récent d'abord.
const OPENED_MAX = 100;
function openedList() {
  try { return JSON.parse(LS.get('opened', '[]')) || []; } catch { return []; }
}
function noteOpened(id) {
  const l = openedList().filter((x) => x.id !== id);
  l.unshift({ id, t: Date.now() });
  LS.set('opened', JSON.stringify(l.slice(0, OPENED_MAX)));
}
// Fichiers encore présents, dans l'ordre d'ouverture.
const openedAt = (id) => openedList().find((x) => x.id === id)?.t || 0;
const openedFiles = () => openedList().map((x) => ({ f: S.tree.get(x.id), t: x.t })).filter((x) => x.f && !x.f.folder && visible(x.f));

const hrefFor = (segs) => '#/b/' + segs.map(encodeURIComponent).join('/');

// ======================================================================
// Démarrage
// ======================================================================
// Dans Mizan (même adresse, cadre) : Mizan gère le geste Retour, la connexion et l'apparence.
export const INTEGRE = (() => { try { return window.top !== window && !!window.parent.mizanEspaceClasseur; } catch { return false; } })();
// Pile des pages parcourues dans ce cadre : le geste Retour remonte d'abord ici, puis rend la main à Mizan.
if (INTEGRE) { plein('lecture', false); plein('feuille', false); } // rechargé : rien d'ouvert, la barre de Mizan revient
const pile = (() => { try { return JSON.parse(sessionStorage.getItem('classeur.pile')) || []; } catch { return []; } })();
window.addEventListener('hashchange', () => {
  const h = location.hash || '#/'; if (h.startsWith('#/p/')) return; // un lien venu de Mizan n'est pas une page : il mène à une page
  if (pile.length > 1 && pile[pile.length - 2] === h) pile.pop(); else if (pile[pile.length - 1] !== h) pile.push(h);
  try { sessionStorage.setItem('classeur.pile', JSON.stringify(pile.slice(-60))); } catch {}
});
/** Appelé par Mizan au geste Retour : true si Classeur l'a traité (fenêtre fermée, visionneuse, dossier parent). */
// Adresse complète : appelé depuis Mizan, un « #/… » seul serait lu par rapport à l'adresse de Mizan.
const remplacer = (h) => location.replace(new URL(h, location.href).href);
// La page où un lien de Mizan nous a menés : de là, Retour ramène dans Mizan, exactement où l'on était. Gardé dans la session : Classeur se recharge une fois au premier affichage.
const VENU = 'classeur.venu', venuDe = () => { try { return sessionStorage.getItem(VENU) || ''; } catch { return ''; } }, venirDe = (h) => { try { if (h) sessionStorage.setItem(VENU, h); else sessionStorage.removeItem(VENU); } catch {} };
window.classeurRetour = (direct) => {
  // fenêtre ou menu ouvert : on le ferme comme son bouton (aucune entrée d'historique dans Mizan)
  const fermer = document.querySelector('.sheet-wrap [data-close], .popover [data-close]');
  if (fermer) { fermer.click(); return true; }
  if (document.querySelector('.sheet-wrap, .popover, .picker')) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; }
  if (document.querySelector('.viewer.annote')) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; } // d'abord sortir des annotations
  if (direct && venuDe() && location.hash === venuDe()) { venirDe(''); return false; }
  if (pile.length > 1) { remplacer(pile[pile.length - 2]); return true; }
  const h = location.hash || '#/';
  if (h !== '#/' && h !== '#') { remplacer('#/'); return true; }
  return false;
};
// Dans Mizan, Classeur ne crée aucune entrée dans l'historique commun : ses déplacements remplacent la page courante,
// et le geste Retour suit la pile ci-dessus (sinon Retour défairait le passage d'un espace à l'autre).
export const aller = (h) => (INTEGRE ? remplacer(h) : (location.hash = h));
if (INTEGRE) window.addEventListener('click', (e) => {
  const a = !e.defaultPrevented && e.button === 0 && e.target.closest?.('a[href^="#"]');
  if (a && !a.target) { e.preventDefault(); remplacer(a.getAttribute('href')); }
});
async function boot() {
  if (INTEGRE) { document.documentElement.classList.add('integre'); if (!pile.length && !location.hash.startsWith('#/p/')) pile.push(location.hash || '#/'); }
  applyTheme();
  registerSW();
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installEvt = e; });

  const params = new URLSearchParams(location.search);
  const shared = params.has('share');
  if (params.toString()) history.replaceState(null, '', location.pathname + location.hash);

  if (LS.get('mode') === 'demo') return start(new DemoDrive(APP.rootFolder), null, shared);

  const clientId = APP.clientId || LS.get('clientId');
  if (!clientId) return viewSetup();
  let auth;
  try { auth = await createAuth(clientId); } catch (e) { return viewGate(`<p class="err">${esc(e.message)}</p>`); }
  if (!auth.account()) return viewLogin(auth);
  S.auth = auth;
  start(new GraphDrive(auth, APP.rootFolder), auth.account().homeAccountId, shared);
}

async function start(drive, key, shared) {
  S.drive = drive;
  S.demo = !!drive.demo;
  S.cacheKey = key ? 'tree:' + key : null;
  S.meta = new Meta(drive, key ? 'meta:' + key : null);
  S.offline = new Offline(drive, key, () => S.tree);
  await S.offline.load();
  S.offline.onChange = offlineChanged;
  if (Object.keys(S.offline.idx).length) persist();
  if (S.cacheKey) {
    S.tree = Tree.from(await kvGet(S.cacheKey));
    await S.meta.loadCached();
    if (S.tree.rootId) drive.rootId = S.tree.rootId;
  }
  S.cfg = buildCfg();
  initImport({ S, guess, subj, cat, cats, sync, hrefFor });
  mountShell();
  render();
  window.addEventListener('hashchange', () => {
    try { localStorage.setItem('classeur.dernier', location.hash); } catch {}
    if (route().name === 'file') return render();
    const wasViewing = viewerOpen();
    closeViewer();
    // Retour depuis la visionneuse : la page en dessous est intacte (même défilement).
    if (wasViewing && location.hash === S.viewHash) return;
    S.thumbQueue = []; render(); window.scrollTo(0, 0);
  });
  setupDragDrop();
  if (shared) openSharedInbox();
  await sync(true);
  drive.me().then((m) => { S.account = m; if (route().name === 'settings') render(); }).catch(() => {});
  setInterval(() => { if (document.visibilityState === 'visible' && !S.upload?.busy) sync(); }, 60_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
  window.addEventListener('online', () => sync());
}

GraphDrive.suivre = echange; // un geste qui attend OneDrive le montre toujours
function sync(full = false) {
  if (S.syncing) return S.syncing.then(() => sync(full));
  S.syncing = enFond(async () => {
    setSyncUI(true);
    const hadError = !!S.error;
    try {
      if (full || !S.drive.rootId) S.tree.setRoot(await S.drive.init());
      else if (!S.tree.rootId) S.tree.setRoot(S.drive.rootId);
      if (full) { await S.meta.load(); S.cfg = buildCfg(); }
      const d = await S.drive.delta(S.tree.deltaLink);
      S.tree.apply(d.items, d.reset);
      S.tree.deltaLink = d.deltaLink;
      if (S.cacheKey) kvSet(S.cacheKey, S.tree.toJSON());
      S.error = null;
      S.lastSync = Date.now();
      if (Object.keys(S.offline.pins).length) S.offline.fetchPinned();
      else S.offline.trim();
    } catch (e) {
      console.error(e);
      S.error = e;
    } finally {
      S.syncing = null;
      setSyncUI(false);
      if (INTEGRE && S.renderedVersion !== undefined && S.renderedVersion !== S.tree.version) M_('mizanArbreChange');
      if (full || hadError !== !!S.error || S.renderedVersion !== S.tree.version) render();
    }
  });
  return S.syncing;
}

// ======================================================================
// Écrans d'accueil (configuration, connexion)
// ======================================================================
function viewGate(inner) {
  const app = $('#app');
  app.className = 'gate';
  app.innerHTML = `<div class="gate-card"><div class="gate-brand"><img src="icons/icon.svg" alt=""><span>${APP.name}</span></div>${inner}</div>`;
  return app;
}

function viewSetup() {
  const app = viewGate(`
    <h1>Relier l'app à OneDrive</h1>
    <p class="muted">Colle l'« ID d'application (client) » obtenu sur le portail Azure. À faire une seule fois.</p>
    <form id="setup" class="stack">
      <label class="field"><span>ID d'application</span>
        <input name="id" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" autocomplete="off" required pattern="[0-9a-fA-F-]{36}"></label>
      <button class="btn primary block">Continuer</button>
    </form>
    <button class="btn ghost block" id="demo">Essayer sans compte (démo)</button>`);
  $('#setup', app).addEventListener('submit', (e) => {
    e.preventDefault();
    LS.set('clientId', e.target.id.value.trim());
    location.reload();
  });
  $('#demo', app).addEventListener('click', () => { LS.set('mode', 'demo'); location.reload(); });
}

function viewLogin(auth) {
  const app = viewGate(`
    <h1>Tes fichiers de prépa, rangés.</h1>
    <p class="muted">Connecte ton compte Microsoft : tout est rangé dans un seul dossier de ton OneDrive, « Applications/${esc(APP.rootFolder)} ». L’app n’a accès à rien d’autre.</p>
    ${auth.error ? `<p class="err">${esc(auth.error)}</p>` : ''}
    <button class="btn primary block" id="login">Se connecter avec Microsoft</button>
    <button class="btn ghost block" id="demo">Essayer sans compte (démo)</button>
    ${APP.clientId ? '' : '<button class="linkish" id="reset">Changer l’ID d’application</button>'}`);
  $('#login', app).addEventListener('click', () => auth.login());
  $('#demo', app).addEventListener('click', () => { LS.set('mode', 'demo'); location.reload(); });
  $('#reset', app)?.addEventListener('click', () => { LS.set('clientId', null); location.reload(); });
}

// ======================================================================
// Structure de la page
// ======================================================================
function mountShell() {
  const app = $('#app');
  app.className = 'shell';
  app.innerHTML = `
    <aside class="side">
      <a class="brand" href="#/"><img src="icons/icon.svg" alt=""><span>${APP.name}</span></a>
      <nav class="side-nav">
        <a data-nav="home" href="#/">${I.home}<span>Accueil</span></a>
        <a data-nav="recent" href="#/recent">${I.clock}<span>Récents</span></a>
        <a data-nav="search" href="#/search">${I.search}<span>Recherche</span></a>
      </nav>
      <div class="side-label">Matières</div>
      <nav class="side-subjects" id="side-subjects"></nav>
      <div class="side-foot">
        <a data-nav="settings" href="#/settings">${I.gear}<span>Réglages</span></a>
        <div class="sync-line" id="sync-line"></div>
      </div>
    </aside>
    <div class="main">
      <header class="top">
        <button class="icon-btn back" id="back" aria-label="Retour">${I.left}</button>
        <div class="top-fill"></div>
        <button class="icon-btn" id="sync-btn" title="Synchroniser" aria-label="Synchroniser">${I.sync}</button>
        <button class="btn primary add-btn" data-add>${I.plus}<span>Ajouter</span></button>
      </header>
      <div id="banner"></div>
      <main id="view" class="view"></main>
    </div>
    <nav class="bottom">
      <a data-nav="home" href="#/">${I.home}<span>Accueil</span></a>
      <a data-nav="recent" href="#/recent">${I.clock}<span>Récents</span></a>
      <button class="fab" data-add aria-label="Ajouter">${I.plus}</button>
      <a data-nav="search" href="#/search">${I.search}<span>Recherche</span></a>
      <a data-nav="settings" href="#/settings">${I.gear}<span>Réglages</span></a>
    </nav>`;

  $('#back').addEventListener('click', goUp);
  $('#sync-btn').addEventListener('click', () => sync(true));
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.target.closest('input, textarea, select') && $('#sq')) { e.preventDefault(); $('#sq').focus(); }
  });
  app.addEventListener('click', onClick);
  app.addEventListener('change', onChange);
}

function goUp() {
  const r = route();
  if (r.name === 'browse' && r.segs.length > 1) aller(hrefFor(r.segs.slice(0, -1)));
  else aller('#/');
}

function setSyncUI(busy) {
  const b = $('#sync-btn');
  if (b) b.classList.toggle('spin', !!busy);
  const l = $('#sync-line');
  if (l) {
    l.innerHTML = busy ? 'Synchronisation…'
      : S.error ? `<span class="err">Hors ligne · copie locale</span>`
      : S.demo ? 'Mode démo' : `Synchronisé ${fmtAgo(S.lastSync)}`;
  }
  const ban = $('#banner');
  if (ban) {
    ban.innerHTML = !busy && S.error
      ? `<div class="banner">${I.cloudOff}<span>${S.error.code === 'relogin' ? 'Microsoft redemande ta connexion. Tes documents gardés ici restent lisibles.' : S.error.offline || !navigator.onLine ? 'Hors ligne : affichage de la dernière copie.' : esc(S.error.message)}</span><button class="btn small" data-act="${S.error.code === 'relogin' ? 'relogin' : 'retry'}">${S.error.code === 'relogin' ? 'Se reconnecter' : 'Réessayer'}</button></div>`
      : '';
  }
}

function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [head, ...rest] = h.split('/');
  if (head === 'b') return { name: 'browse', segs: rest.filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } }) };
  if (['recent', 'search', 'settings'].includes(head)) return { name: head };
  if (head === 'f' && rest[0]) { try { return { name: 'file', id: decodeURIComponent(rest[0]) }; } catch {} }
  // #/p/<chemin>[?page=N] : ouvrir un dossier ou un fichier par son chemin (liens venus de Mizan), à la page voulue
  if (head === 'p') { const [ch, q] = rest.join('/').split('?'); const page = Number(new URLSearchParams(q || '').get('page')) || 0;
    return { name: 'path', page, segs: ch.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } }) }; }
  return { name: 'home' };
}

function render() {
  if (!S.cfg || !$('#view')) return;
  S.renderedVersion = S.tree.version;
  S.cfg = buildCfg();
  let r = route();
  if (r.name === 'path') {
    if (!S.tree.items.size || S.syncing) { if (!S.tree.items.size) return; } // pas encore chargé : réessayé après la synchro
    const cle = (a) => a.map(norm).join('/'), voulu = cle(r.segs);
    let it = null; for (const [id, x] of S.tree.items) if (cle(S.tree.path(id)) === voulu) { it = { ...x, id }; break; }
    if (it && !it.folder) {
      if (r.page > 0) { try { const t = JSON.parse(localStorage.getItem('classeur.pages')) || {}; t[it.id] = { p: r.page, t: Date.now() }; localStorage.setItem('classeur.pages', JSON.stringify(t)); } catch {} }
      const h = '#/f/' + encodeURIComponent(it.id); venirDe(h); return remplacer(h);
    }
    // dossier (ou fichier introuvable : son dossier existant le plus proche)
    let segs = it ? r.segs : r.segs.slice(0, -1);
    const existe = (sg) => !sg.length || [...S.tree.items.keys()].some((id) => S.tree.items.get(id).folder && cle(S.tree.path(id)) === cle(sg));
    while (segs.length && !existe(segs)) segs = segs.slice(0, -1);
    if (!it) toast('Introuvable dans Classeur : ' + r.segs.join('/') + ' — dossier le plus proche ouvert.');
    return remplacer(hrefFor(segs));
  }
  if (r.name === 'file') {
    openViewerFor(r.id);
    if ($('#view').childElementCount) return; // la page sous la visionneuse ne bouge pas
    r = { name: 'home' };
  } else S.viewHash = location.hash;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === r.name));
  $('#back').classList.toggle('show', r.name !== 'home');
  if (r.name !== 'search' && S.search.q) S.search.q = '';
  // Arrivée sur la page Recherche : le champ est prêt à taper.
  if (r.name === 'search' && S.lastRoute !== 'search' && !S.search.q && !matchMedia('(hover: none)').matches) S.focusSq = true;
  S.lastRoute = r.name;
  hidePop();
  if (S.scope && !(r.name === 'browse' && S.scope.key === r.segs.join('/'))) S.scope = null;
  renderSide(r);
  renderView(r);
  if (S.focusSq) {
    S.focusSq = false;
    const sq = $('#sq');
    if (sq) { sq.focus(); sq.setSelectionRange(sq.value.length, sq.value.length); }
  }
  setSyncUI(!!S.syncing);
}

function renderView(r = route(), keepBox = false) {
  const v = $('#view');
  io?.disconnect();
  S.thumbQueue = [];
  const html = r.name === 'browse' ? viewBrowse(r.segs)
    : r.name === 'recent' ? viewRecent()
    : r.name === 'search' ? viewSearch()
    : r.name === 'settings' ? (INTEGRE ? teteUn('Réglages des fichiers', '#/').replace(/<button[\s\S]*?<\/button>/, '') + viewSettings().replace(/<div class="page-head">[\s\S]*?<\/div>\s*<\/div>/, '') : viewSettings())
    : viewHome();
  if (keepBox) patchView(v, html); else v.innerHTML = html;
  hydrateThumbs(v);
}

// Remplace la page en gardant tel quel le champ de recherche intelligente (pendant la frappe) :
// le recréer ferait perdre le curseur et casserait la saisie du clavier du téléphone.
function patchView(view, html) {
  const keep = view.querySelector('.smartbox');
  const tpl = document.createElement('div');
  tpl.innerHTML = html;
  const neu = tpl.querySelector('.smartbox');
  const chain = (root, el) => { const c = []; for (let x = el; x && x !== root; x = x.parentElement) c.unshift(x); return c; };
  const oc = keep ? chain(view, keep) : [], nc = neu ? chain(tpl, neu) : [];
  if (!keep || !neu || oc.length !== nc.length || oc.some((x, i) => x.tagName !== nc[i].tagName)) { view.innerHTML = html; return; }
  let op = view, np = tpl;
  for (let d = 0; d < oc.length; d++) {
    const ok = oc[d], nk = nc[d];
    [...op.childNodes].forEach((n) => { if (n !== ok) n.remove(); });
    const kids = [...np.childNodes];
    const i = kids.indexOf(nk);
    ok.before(...kids.slice(0, i));
    ok.after(...kids.slice(i + 1));
    if (d < oc.length - 1) ok.className = nk.className;
    op = ok; np = nk;
  }
  keep.classList.toggle('on', neu.classList.contains('on'));
}

function renderSide(r) {
  const cur = r.name === 'browse' ? r.segs[0] : null;
  $('#side-subjects').innerHTML = S.cfg.subjects.filter(shown).map((s) => {
    const n = vis(S.tree.filesUnder([s.name])).length;
    return `<a href="${hrefFor([s.name])}" class="${cur && sameName(cur, s.name) ? 'on' : ''}">
      <i class="dot" ${tint(s)}></i><span>${esc(s.name)}</span><em>${n || ''}</em></a>`;
  }).join('');
}

// ======================================================================
// Morceaux d'interface
// ======================================================================
// Couleur d'une matière, posée sur un élément (dot, mono, carte).
const tint = (s) => `style="--c:${subjectColor(s)}"${s.color === 'paper' ? ' data-tint="paper"' : ''}`;
const mono = (s, size = '') => `<span class="mono ${size}" ${tint(s)}>${esc(s.abbr || s.name.slice(0, 2))}</span>`;

function thumb(f, cls = '') {
  return `<div class="thumb ${cls} k-${kindOf(f.name)}" ${hasThumb(f.name) ? `data-thumb="${f.id}"` : ''}><span>${esc(kindLabel(f.name))}</span></div>`;
}

// Met en évidence, dans un nom, les mots de la recherche.
function hlName(name, terms) {
  if (!terms?.length) return esc(name);
  return name.split(/([\p{L}\p{N}]+)/u).map((piece, i) => {
    if (i % 2 === 0) return esc(piece);
    const w = words(piece);
    const hit = w && terms.some((t) => w === t || (t.length >= 2 && w.startsWith(t)) || (w.length >= 3 && t.startsWith(w) && t.length - w.length <= 6));
    return hit ? `<mark>${esc(piece)}</mark>` : esc(piece);
  }).join('');
}

function fileRow(f, { place = false, badgePart = false, opened = 0, hl = null } = {}) {
  const m = fmeta(f);
  const c = info(f);
  if (INTEGRE) { const dit = M_('mizanDocument', S.tree.path(f.id).join('/')) || '', p = pageLueDe(f.id), s = [place ? placeLabel(f) : '', badgePart && c.part ? (c.part === 'corriges' ? 'Corrigé' : 'Énoncé') : '', m.concours, m.session, dit, p > 1 ? `page ${p}` : '', dit || p > 1 ? '' : fmtDate(f.ctime)].filter(Boolean).join(' · '), sc = c.subject && subj(c.subject);
    return `<div class="u-d"><button type="button" class="u-r" data-open="${f.id}"><span class="u-i"${sc ? ` style="--c:${M_('mizanMatiere', sc.name)?.c || subjectColor(sc)}"` : ''}>${/\.(?:png|jpe?g|webp|heic)$/i.test(f.name) ? I.camera : icPdf}</span><span class="u-t"><b>${hlName(f.name.replace(/\.pdf$/i, ''), hl)}</b><small>${S.offline?.has(f) ? '✓ ' : ''}${esc(s)}</small></span></button><button class="u-plus" data-act="menu" data-id="${f.id}" aria-label="Autres choix">···</button></div>`; }
  const bits = [
    place ? placeLabel(f) : null,
    m.concours, m.session, m.lycee, m.year, opened ? 'ouvert ' + fmtOpened(opened) : fmtDate(f.ctime), fmtSize(f.size),
  ].filter(Boolean).map(esc).join(' · ');
  const badge = badgePart && c.part ? `<span class="tag ${c.part}">${c.part === 'corriges' ? 'Corrigé' : 'Énoncé'}</span>` : '';
  return `<div class="row file" data-open="${f.id}">
    ${thumb(f)}
    <div class="row-main"><div class="row-title">${badge}<span>${hlName(f.name, hl)}</span></div><div class="row-meta">${S.offline?.has(f) ? `<span class="offmark" title="Disponible hors ligne">${I.check}</span>` : ''}${bits}</div></div>
    <div class="row-actions">
      <button class="icon-btn hide-sm" data-act="download" data-id="${f.id}" title="Télécharger">${I.download}</button>
      <button class="icon-btn" data-act="menu" data-id="${f.id}" title="Plus d'actions" aria-label="Plus d'actions">${I.more}</button>
    </div></div>`;
}

function fmtOpened(t) {
  const d = new Date(t), now = new Date();
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return 'à ' + time;
  if (d.toDateString() === new Date(now - 864e5).toDateString()) return 'hier à ' + time;
  return 'le ' + fmtDate(d.toISOString());
}

function folderRow(it, segs) {
  if (INTEGRE) return `<div class="u-d">${ligneUn({ href: hrefFor([...segs, it.name]), ic: I.folder, t: it.name, s: plural(S.tree.filesUnder([...segs, it.name]).length, 'fichier', 'fichiers') })}<button class="u-plus" data-act="fmenu" data-id="${it.id}" aria-label="Actions du dossier">···</button></div>`;
  const n = S.tree.filesUnder([...segs, it.name]).length;
  return `<div class="row folder">
    <a class="row-link" href="${hrefFor([...segs, it.name])}">
      <div class="thumb fold">${I.folder}</div>
      <div class="row-main"><div class="row-title"><span>${esc(it.name)}</span></div><div class="row-meta">${plural(n, 'fichier', 'fichiers')}</div></div>
    </a>
    <div class="row-actions"><button class="icon-btn" data-act="fmenu" data-id="${it.id}" aria-label="Actions du dossier">${I.more}</button></div>
  </div>`;
}

// Petite carte (fichiers ouverts récemment) : miniature, nom, matière.
function miniCard(f) {
  const c = info(f);
  const s = c.subject && subj(c.subject);
  return `<div class="mcard" data-open="${f.id}" title="${esc(f.name)}">
    ${thumb(f, 'small')}
    <div class="mbody"><div class="mtitle">${esc(f.name)}</div>
      <div class="rmeta">${s ? `<i class="dot" ${tint(s)}></i>` : ''}<span>${esc(placeLabel(f))}</span></div></div>
  </div>`;
}

function recentCard(f) {
  const c = info(f);
  const s = c.subject && subj(c.subject);
  return `<div class="rcard" data-open="${f.id}">
    ${thumb(f, 'big')}
    <div class="rbody">
      <div class="rtitle">${esc(f.name)}</div>
      <div class="rmeta">${s ? `<i class="dot" ${tint(s)}></i>` : ''}<span>${esc(placeLabel(f))}</span></div>
    </div>
    <button class="icon-btn rmore" data-act="menu" data-id="${f.id}" aria-label="Plus d'actions">${I.more}</button>
  </div>`;
}

// Bouton de filtre : ouvre le sélecteur maison (plus lisible que la liste native sur téléphone).
const pickers = new Map();
function selectBox(key, all, opts, val) {
  const list = [{ v: '', l: all }, ...opts.map((o) => (typeof o === 'string' ? { v: o, l: o } : o))];
  pickers.set(key, { title: all, list });
  const cur = list.find((o) => o.v === (val || '')) || list[0];
  return `<button type="button" class="pickbtn${val ? ' on' : ''}" data-pick="${key}" aria-haspopup="listbox">
    ${cur.dot ? `<i class="dot" style="--c:${cur.dot}"${cur.paper ? ' data-tint="paper"' : ''}></i>` : ''}<span>${esc(cur.l)}</span>${I.down}</button>`;
}
async function pickFilter(btn) {
  const k = btn.dataset.pick;
  const p = pickers.get(k);
  if (!p) return;
  const cur = k.startsWith('s:') ? S.search[k.slice(2)] : S.filters[k];
  const v = await choose({ title: p.title, options: p.list, value: cur || '', anchor: btn });
  if (v === undefined || v === (cur || '')) return;
  if (k.startsWith('s:')) S.search[k.slice(2)] = v;
  else { S.filters[k] = v; LS.set(k + '.filter', v); }
  render();
}

// segs : dossier affiché. Les filtres d'annales n'apparaissent que là où il y a des annales
// (ou s'ils sont déjà actifs), pour ne pas encombrer le reste de l'app.
// Champ de recherche intelligente. Sur la page Recherche : tout le Classeur ; dans un dossier : ce dossier ;
// ailleurs (accueil, récents) : il emmène à la page Recherche.
function smartBox(segs) {
  if (INTEGRE) return `<button type="button" class="smartbox u-f" data-act="finder" data-dossier="${esc(Array.isArray(segs) ? segs[0] || '' : '')}">${I.search}<span>Chercher</span></button>`; // dans Mizan : une seule recherche, la sienne
  const q = segs === 'all' ? S.search.q : Array.isArray(segs) && S.scope?.key === segs.join('/') ? S.scope.q : '';
  const where = Array.isArray(segs) && segs.length ? `dans ${segs[segs.length - 1]}` : 'partout';
  return `<label class="smartbox${q ? ' on' : ''}">
    ${INTEGRE ? I.search : I.spark}<input id="sq" type="search" value="${esc(q)}" placeholder="${INTEGRE ? (where === 'partout' ? 'Chercher dans tes documents' : `Chercher dans ${esc(M_('mizanMatiere', segs.at(-1))?.nom || segs.at(-1))}`) : `Recherche intelligente ${esc(where)}…`}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"></label>`;
}
const scopeQ = (segs) => (S.scope?.key === segs.join('/') ? S.scope.q.trim() : '');

function filterBar(extra = '', segs = null) {
  const F = S.filters;
  const y = S.cfg.years.length ? selectBox('year', 'Toutes les années', S.cfg.years, F.year) : '';
  const l = S.cfg.lycees.length ? selectBox('lycee', 'Tous les lycées', S.cfg.lycees, F.lycee) : '';
  let a = '';
  const idx = annalesIndex();
  if (idx.concours.length || idx.session.length || idx.theme.length) {
    const here = segs === 'all' || F.concours || F.session || F.theme
      || (Array.isArray(segs) && segs.length && S.tree.filesUnder(segs).some((f) => { const m = fmeta(f); return m.concours || m.session; }));
    if (here) {
      a = (idx.concours.length ? selectBox('concours', 'Tous les concours', idx.concours, F.concours) : '')
        + (idx.session.length ? selectBox('session', 'Toutes les sessions', idx.session, F.session) : '')
        + (idx.theme.length ? selectBox('theme', 'Tous les thèmes', idx.theme, F.theme) : '');
    }
  }
  return `<div class="filters">${smartBox(segs)}${extra}${y}${l}${a}</div>`;
}

const empty = (title, text, btn = true) => `<div class="empty">
  <div class="empty-icon">${I.folder}</div><h3>${esc(title)}</h3><p class="muted">${esc(text)}</p>
  ${btn ? `<button class="btn primary" data-add>${I.plus}<span>Ajouter des fichiers</span></button>` : ''}</div>`;

function crumbs(segs) {
  const parts = [`<a href="#/">${esc(APP.rootFolder)}</a>`];
  segs.forEach((s, i) => {
    parts.push(i === segs.length - 1 ? `<span>${esc(s)}</span>` : `<a href="${hrefFor(segs.slice(0, i + 1))}">${esc(s)}</a>`);
  });
  return `<nav class="crumbs">${parts.join(`<i>${I.right}</i>`)}</nav>`;
}

// ======================================================================
// Vues
// ======================================================================
// Dans Mizan : la même recherche que « + », jusque dans les pages. Les réponses d'abord, les fichiers ensuite. Seul, Classeur ne montre que ses fichiers.
let trouve = { q: '', l: [] };
function pagesTrouvees(q) {
  const M = window.parent !== window && window.parent.mizanChercher; if (!M || !q.trim()) return '<div id="pages-trouvees"></div>';
  if (trouve.q !== q) { trouve = { q, l: trouve.l }; M(q).then((l) => { if (trouve.q !== q) return; trouve.l = l; const z = $('#pages-trouvees'); if (z) z.outerHTML = pagesHtml(l); document.body.classList.toggle('pages-la', !!l.length); }).catch(() => {}); }
  return pagesHtml(trouve.l);
}
const pagesHtml = (l) => `<div id="pages-trouvees">${l.map((x, i) => `<button type="button" class="ptrouve" data-trouve="${i}" ${x.c ? `style="--c:${esc(x.c)}"` : ''}><i></i><span><b>${esc(x.t)}</b><small>${x.s || esc(x.brut)}</small></span>${I.right}</button>`).join('')}</div>`;
document.addEventListener('click', (e) => { const b = e.target.closest('[data-trouve]'); if (b) { e.preventDefault(); window.parent.mizanOuvrir?.(+b.dataset.trouve); } });
// Résultats de la recherche intelligente : ce qu'elle a compris, puis les fichiers.
function smartResults(files, q) {
  const S2 = S.cfg.subjects;
  const st = S.meta?.settings;
  const idx = annalesIndex();
  const r = smartSearch(files, q, {
    info, meta: (f) => fmeta(f), path: (f) => S.tree.path(f.id),
    opened: new Map(openedList().map((x) => [x.id, x.t])),
    subjects: S2,
    catNames: (cid) => S2.map((s) => catList(st, s.id).find((c) => c.id === cid)?.name).filter(Boolean),
    years: S.cfg.years, lycees: S.cfg.lycees,
    concours: idx.concours.map((o) => o.v), themes: idx.theme.map((o) => o.v),
  });
  const sugg = suggest(q, { subjects: S2, years: S.cfg.years, lycees: S.cfg.lycees, concours: idx.concours.map((o) => o.v), themes: idx.theme.map((o) => o.v) });
  const suggHtml = sugg.length ? `<div class="understood sugg"><span>Compléter :</span>${sugg.map((x) => `<button type="button" class="uchip link" data-sqset="${esc(x.q)}" title="${esc(x.kind)}">${esc(x.label)}</button>`).join('')}</div>` : '';
  if (r.empty) return { count: 0, html: pagesTrouvees(q) + suggHtml };
  const row = (f) => fileRow(f, { place: true, hl: r.terms, opened: r.flags.opened ? openedAt(f.id) : 0 });
  const chip = (g) => `<span class="uchip${g.known ? '' : ' off'}${g.neg ? ' neg' : ''}" title="${esc(g.known ? `Tu as écrit « ${g.text} »` : `Rien ne correspond à « ${g.text} » : ignoré`)}">${g.subj ? `<i class="dot" ${tint(g.subj)}></i>` : ''}${esc(g.label)}</span>`;
  const chips = r.groups.map(chip).join('')
    + (r.flags.keyboard ? '<span class="uchip kb" title="Fautes de clavier corrigées (AZERTY / QWERTY, touches doublées)">Clavier corrigé</span>' : '')
    + (r.flags.opened ? '<span class="uchip">Fichiers ouverts</span>' : '')
    + (r.flags.recent ? '<span class="uchip">Plus récents d’abord</span>' : r.flags.old ? '<span class="uchip">Plus anciens d’abord</span>' : '');
  let html = `${pagesTrouvees(q)}<div class="understood"><span>Compris :</span>${chips}</div>${suggHtml}`;
  // Affiner : matières et catégories présentes dans les résultats (un toucher les ajoute à la recherche).
  if (r.results.length > 6) {
    const cnt = (key) => { const m = new Map(); for (const f of r.results) { const k = key(f); if (k) m.set(k, (m.get(k) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };
    const bySubj = cnt((f) => info(f).subject), byCat = cnt((f) => info(f).category), byPart = cnt((f) => info(f).part);
    const add = (label) => `${q.trim()} ${label}`;
    const facets = [
      ...(bySubj.length > 1 ? bySubj.slice(0, 5).map(([id, n]) => { const s = subj(id); return `<button type="button" class="facet" data-sqset="${esc(add(s.short))}"><i class="dot" ${tint(s)}></i>${esc(s.short)} <em>${n}</em></button>`; }) : []),
      ...(byCat.length > 1 ? byCat.slice(0, 5).map(([id, n]) => `<button type="button" class="facet" data-sqset="${esc(add(cat(id).name))}">${esc(cat(id).name)} <em>${n}</em></button>`) : []),
      ...(byPart.length > 1 ? byPart.map(([id, n]) => `<button type="button" class="facet" data-sqset="${esc(add(part(id).name))}">${esc(part(id).name)} <em>${n}</em></button>`) : []),
    ];
    if (facets.length) html += `<div class="facets"><span>Affiner :</span>${facets.join('')}</div>`;
  }
  if (r.results.length) html += `<div class="list">${r.results.map(row).join('')}</div>`;
  if (r.partial.length) {
    const by = new Map();
    for (const p of r.partial) { const k = p.lack.join(' · '); (by.get(k) || by.set(k, []).get(k)).push(p.f); }
    html += `<section><h2 class="sec">${r.results.length ? 'Résultats proches' : 'Rien ne correspond à tout. Les plus proches'}</h2>
      ${[...by].map(([k, fs]) => `<p class="muted small lack">Sans « ${esc(k)} »</p><div class="list">${fs.map(row).join('')}</div>`).join('')}</section>`;
  }
  if (!r.results.length && !r.partial.length) html += empty('Aucun résultat', 'Essaie d’autres mots, ou retire un filtre.', false);
  return { count: r.results.length, html };
}

function viewHome() {
  if (INTEGRE) return accueilUn();
  const files = vis(S.tree.files());
  const total = files.reduce((a, f) => a + f.size, 0);
  const cards = S.cfg.subjects.filter(shown).map((s) => {
    const fs = vis(S.tree.filesUnder([s.name]));
    const by = {};
    for (const f of fs) { const c = info(f).category; if (c) by[c] = (by[c] || 0) + 1; }
    const summary = cats(s.id).filter((c) => by[c.id]).map((c) => `<span>${esc(c.name)} <b>${by[c.id]}</b></span>`).join('');
    return `<a class="subj" href="${hrefFor([s.name])}" ${tint(s)}>
      <div class="subj-head">${mono(s)}<div class="subj-txt"><div class="subj-name">${esc(s.name)}</div>
      <div class="subj-meta">${fs.length ? plural(fs.length, 'fichier', 'fichiers') : 'Vide'}</div></div>
      <button class="icon-btn subj-more" data-act="smenu" data-sid="${esc(s.id)}" aria-label="Actions sur ${esc(s.name)}">${I.more}</button></div>
      ${summary ? `<div class="subj-cats">${summary}</div>` : ''}
    </a>`;
  }).join('');

  const others = S.tree.children(S.tree.rootId).filter((it) => it.folder && !S.cfg.subjects.some((s) => sameName(s.name, it.name)));
  const loose = vis(S.tree.children(S.tree.rootId).filter((it) => !it.folder));
  const recents = [...files].sort((a, b) => (b.ctime || '').localeCompare(a.ctime || '')).slice(0, 10);
  const opened = openedFiles().slice(0, 10).map((x) => x.f);

  return `
    ${filterBar()}
    <div class="page-head"><div><h1>Mes fichiers</h1>
      <p class="muted">${plural(files.length, 'fichier', 'fichiers')} · ${fmtSize(total)}</p></div>
      <button class="btn small ghost" data-act="newfolder">${I.folderPlus}<span>Nouveau dossier</span></button></div>
    ${opened.length ? `<section><div class="sec-row"><h2 class="sec">Ouverts récemment</h2></div>
      <div class="strip mini">${opened.map(miniCard).join('')}</div></section>` : ''}
    ${files.length || others.length ? '' : empty('Aucun fichier pour l’instant', 'Ajoute tes cours, TD, DL… Ils seront rangés automatiquement dans ton OneDrive.')}
    ${recents.length ? `<section><div class="sec-row"><h2 class="sec">Ajouts récents</h2><a class="more-link" href="#/recent">Tout voir</a></div>
      <div class="strip">${recents.map(recentCard).join('')}</div></section>` : ''}
    <section><h2 class="sec">Matières et dossiers</h2><div class="subj-grid">${cards}</div></section>
    ${others.length || loose.length ? `<section><h2 class="sec">Autres dossiers</h2><div class="list">
      ${others.map((it) => folderRow(it, [])).join('')}${sortFiles(loose).map((f) => fileRow(f)).join('')}</div></section>` : ''}`;
}

function viewSubject(s) {
  if (INTEGRE) return matiereUn(s);
  const all = vis(S.tree.filesUnder([s.name]));
  const size = all.reduce((a, f) => a + f.size, 0);
  const cnt = {};
  for (const f of all) {
    const c = info(f);
    if (!c.category) continue;
    cnt[c.category] = (cnt[c.category] || 0) + 1;
    if (c.part) cnt[c.category + '|' + c.part] = (cnt[c.category + '|' + c.part] || 0) + 1;
  }
  const cell = (n, href) => `<a class="cell ${n ? '' : 'zero'}" href="${href}">${n || '0'}</a>`;
  const rows = cats(s.id).filter((c) => catShown(s, c)).map((c) => {
    const base = [s.name, c.name];
    const t = cnt[c.id] || 0;
    const parts = c.split
      ? PARTS.map((p) => `<td>${cell(cnt[c.id + '|' + p.id] || 0, hrefFor([...base, p.name]))}</td>`).join('')
      : `<td class="na" colspan="2"></td>`;
    return `<tr class="${t ? '' : 'dim'}">
      <th><div class="cat-cell"><a href="${hrefFor(base)}"><span class="cat-name">${esc(c.name)}</span>${sameName(c.name, CATEGORIES.find((d) => d.id === c.id).name) ? `<span class="cat-long">${esc(c.long)}</span>` : ''}</a>
        <button class="icon-btn small cat-more" data-act="cmenu" data-sid="${esc(s.id)}" data-cid="${c.id}" aria-label="Actions sur ${esc(c.name)}">${I.more}</button></div></th>
      ${parts}<td class="tot">${cell(t, hrefFor(base))}</td></tr>`;
  }).join('');

  const sid = S.tree.idAt([s.name]);
  const extraFolders = sid ? S.tree.children(sid).filter((it) => it.folder && !cats(s.id).some((c) => sameName(c.name, it.name))).sort((a, b) => cmpName(a.name, b.name)) : [];
  const loose = sid ? vis(S.tree.children(sid).filter((it) => !it.folder)) : [];
  const recents = [...all].sort((a, b) => (b.ctime || '').localeCompare(a.ctime || '')).slice(0, 5);

  return `
    <div class="page-head">
      <div class="title-with-mono">${mono(s, 'lg')}<div><h1>${esc(s.name)}</h1>
      <p class="muted">${plural(all.length, 'fichier', 'fichiers')} · ${fmtSize(size)}</p></div></div>
      <button class="btn add-here" data-add>${I.plus}<span>Ajouter ici</span></button>
    </div>
    <div class="toolbar">${filterBar('', [s.name])}<div class="toolbar-right">
      <button class="btn small ghost" data-act="newfolder">${I.folderPlus}<span>Nouveau dossier</span></button></div></div>
    ${scopeQ([s.name]) ? smartResults(all, scopeQ([s.name])).html : `${rows ? `<div class="card"><table class="matrix">
      <thead><tr><th></th><th>Énoncés</th><th>Corrigés</th><th>Total</th></tr></thead>
      <tbody>${rows}</tbody></table></div>` : ''}
    ${extraFolders.length || loose.length ? `<section><h2 class="sec">${rows ? 'Autres dossiers' : 'Dossiers'}</h2><div class="list">
      ${extraFolders.map((it) => folderRow(it, [s.name])).join('')}${sortFiles(loose).map((f) => fileRow(f)).join('')}</div></section>` : ''}
    ${recents.length ? `<section><h2 class="sec">Derniers ajouts</h2><div class="list">${recents.map((f) => fileRow(f, { place: true })).join('')}</div></section>` : ''}`}`;
}

function viewBrowse(segs) {
  if (!segs.length) return viewHome();
  const cls = classify(segs);
  const s = cls.subject && subj(cls.subject);
  if (s && segs.length === 1 && (!s.auto || (INTEGRE && M_('mizanMatiere', s.name)))) return viewSubject(s);

  const c = cls.category && cat(cls.category, cls.subject);
  const atCat = c && !cls.part && !cls.sub.length;
  const atPart = c && cls.part && !cls.sub.length;
  const catSegs = c ? [s.name, c.name] : null;

  let title = segs[segs.length - 1];
  if (atCat) title = c.long;
  if (atPart) title = `${c.long} · ${part(cls.part).name}`;

  let tabs = '';
  if (c && c.split && (atCat || atPart) && PARTS.some((p) => S.tree.idAt([...catSegs, p.name]))) {
    const all = vis(S.tree.filesUnder(catSegs));
    const n = (pid) => all.filter((f) => info(f).part === pid).length;
    tabs = `<div class="tabs">
      <a class="${atCat ? 'on' : ''}" href="${hrefFor(catSegs)}">Tout <em>${all.length}</em></a>
      ${PARTS.map((p) => `<a class="${cls.part === p.id ? 'on' : ''}" href="${hrefFor([...catSegs, p.name])}">${esc(p.name)} <em>${n(p.id)}</em></a>`).join('')}
    </div>`;
  }

  const id = S.tree.idAt(segs);
  let folders = [], files = [];
  if (atCat && c.split) {
    // « Tout » : tous les fichiers de la catégorie, énoncés et corrigés mélangés.
    files = vis(S.tree.filesUnder(segs));
    folders = id ? S.tree.children(id).filter((it) => it.folder && !PARTS.some((p) => sameName(p.name, it.name))) : [];
    const inFolders = new Set(folders.flatMap((fo) => S.tree.filesUnder([...segs, fo.name]).map((f) => f.id)));
    files = files.filter((f) => !inFolders.has(f.id));
  } else if (id) {
    const kids = S.tree.children(id);
    folders = kids.filter((it) => it.folder).sort((a, b) => cmpName(a.name, b.name));
    files = vis(kids.filter((it) => !it.folder));
  }

  if (INTEGRE) { const q1 = scopeQ(segs); return teteUn(segs.at(-1), hrefFor(segs.slice(0, -1)).replace(/^#\/b\/$/, '#/'), s) + `<div class="filters">${smartBox(segs)}</div>${tabs}` + (q1 ? smartResults(vis(S.tree.filesUnder(segs)), q1).html : folders.length || files.length ? `<div class="list">${folders.map((it) => folderRow(it, segs)).join('')}${sortFiles(files).map((f) => fileRow(f, { badgePart: atCat })).join('')}</div>` : '<p class="u-rien">Rien ici.</p>'); }
  const sortBtn = `<button class="btn small ghost" data-act="sort">${I.sort}<span>${S.sort === 'date' ? 'Par date' : 'Par nom'}</span></button>`;
  const sq = scopeQ(segs);
  const body = sq ? smartResults(vis(S.tree.filesUnder(segs)), sq).html
    : folders.length || files.length
    ? `<div class="list">${folders.map((it) => folderRow(it, segs)).join('')}${sortFiles(files).map((f) => fileRow(f, { badgePart: atCat })).join('')}</div>`
    : empty('Rien ici pour l’instant', 'Ajoute un fichier : il sera rangé dans ce dossier.');

  return `
    ${crumbs(segs)}
    <div class="page-head">
      <div class="title-with-mono">${s ? mono(s) : ''}<div><h1>${esc(title)}</h1>
        <p class="muted">${plural(files.length, 'fichier', 'fichiers')}${folders.length ? ' · ' + plural(folders.length, 'dossier', 'dossiers') : ''}</p></div></div>
      <button class="btn add-here" data-add>${I.plus}<span>Ajouter ici</span></button>
    </div>
    ${tabs}
    <div class="toolbar">${filterBar('', segs)}<div class="toolbar-right">${sortBtn}
      <button class="btn small ghost" data-act="newfolder">${I.folderPlus}<span>Nouveau dossier</span></button></div></div>
    ${body}`;
}

function viewRecent() {
  if (INTEGRE) return teteUn('Derniers ajouts', '#/') + `<div class="list">${vis(S.tree.files()).sort((a, b) => (b.ctime || '').localeCompare(a.ctime || '')).slice(0, 60).map((f) => fileRow(f, { place: true })).join('')}</div>`;
  const files = vis(S.tree.files()).sort((a, b) => (b.ctime || '').localeCompare(a.ctime || '')).slice(0, 150);
  return `
    <div class="page-head"><div><h1>Récents</h1><p class="muted">Les derniers fichiers ajoutés</p></div></div>
    ${filterBar()}
    ${files.length ? `<div class="list">${files.map((f) => fileRow(f, { place: true })).join('')}</div>` : empty('Aucun fichier', 'Les fichiers que tu ajoutes apparaîtront ici.')}`;
}

// ---------- dans Mizan : une page de Mizan comme les autres (Hamza, 26/12/2026 : « comme s'il ne faisait qu'un ») ----------
const M_ = (f, ...a) => { try { return window.parent[f]?.(...a) ?? null; } catch { return null; } };
/** Le même titre, à la même place, que partout dans Mizan ; ce qui sert rarement est derrière « ··· ». */
const teteUn = (titre, haut = '', s = null) => `<div class="u-tete">${haut ? `<a class="u-haut" href="${haut}" aria-label="Dossier parent">${I.left}</a>` : ''}<h1>${s ? `<i class="dot" style="--c:${M_('mizanMatiere', s.name)?.c || subjectColor(s)}"></i>` : ''}${esc(titre)}</h1><button type="button" class="u-plus" data-act="un" aria-label="Autres choix">···</button></div>`;
const ligneUn = ({ href = '', attr = '', c = '', ic = '', t, s = '' }) => `<${href ? `a href="${href}"` : `button type="button" ${attr}`} class="u-r"><span class="u-i"${c ? ` style="--c:${c}"` : ''}>${ic || '<i></i>'}</span><span class="u-t"><b>${esc(t)}</b>${s ? `<small>${esc(s)}</small>` : ''}</span></${href ? 'a' : 'button'}>`;
const parChemin = (chemin) => { const v = String(chemin || '').split('/').map(norm).join('/'); for (const [id, x] of S.tree.items) if (!x.folder && S.tree.path(id).map(norm).join('/') === v) return id; return ''; };
const pageLueDe = (id) => { try { return JSON.parse(localStorage.getItem('classeur.pages'))?.[id]?.p || 0; } catch { return 0; } };
function accueilUn() {
  const q = S.cfg.subjects.filter(shown), reste = S.tree.children(S.tree.rootId).filter((it) => it.folder && !S.cfg.subjects.some((s) => sameName(s.name, it.name))), seuls = vis(S.tree.children(S.tree.rootId).filter((it) => !it.folder)), lus = openedFiles().slice(0, 3);
  const mats = q.map((s) => ({ s, m: M_('mizanMatiere', s.name), n: vis(S.tree.filesUnder([s.name])).length })).filter((x) => x.n || x.m?.vit).sort((a, b) => (a.m?.rang ?? 99) - (b.m?.rang ?? 99) || b.n - a.n).filter((x, i, l) => !x.m || l.findIndex((y) => y.m?.rang === x.m.rang) === i || x.n); // « Maths » et « Mathématiques » : une seule ligne, celle qui a des fichiers
  return teteUn('Classeur') + `<div class="filters">${smartBox('all')}</div>
    ${lus.length ? `<section><h2 class="u-k">Reprendre</h2>${lus.map(({ f, t }) => ligneUn({ attr: `data-open="${f.id}"`, ic: I.open && icPdf, c: info(f).subject ? subjectColor(subj(info(f).subject)) : '', t: f.name.replace(/\.pdf$/i, ''), s: [pageLueDe(f.id) > 1 ? `page ${pageLueDe(f.id)}` : '', fmtOpened(t)].filter(Boolean).join(', ') })).join('')}</section>` : ''}
    <section><h2 class="u-k">Matières</h2>${mats.map(({ s, m }) => ligneUn({ href: hrefFor([s.name]), c: m?.c || subjectColor(s), t: m?.nom || s.name, s: m?.dit || '' })).join('') || '<p class="u-rien">Vide pour l’instant.</p>'}</section>
    ${reste.length || seuls.length ? `<section><h2 class="u-k">Autres dossiers</h2>${reste.map((it) => ligneUn({ href: hrefFor([it.name]), ic: I.folder, t: it.name })).join('')}${sortFiles(seuls).map((f) => fileRow(f)).join('')}</section>` : ''}`;
}
const icPdf = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5h8l4 4V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.500a1 1 0 0 1 1-1z"/><path d="M14 3.500V8h4M8.500 12.500h7M8.500 16h5"/></svg>';
function matiereUn(s) {
  const m = M_('mizanMatiere', s.name), tous = vis(S.tree.filesUnder([s.name])), sid = S.tree.idAt([s.name]), q = scopeQ([s.name]), n = {}; for (const f of tous) { const c = info(f); if (c.category) { n[c.category] = (n[c.category] || 0) + 1; if (c.part) n[c.category + '|' + c.part] = (n[c.category + '|' + c.part] || 0) + 1; } }
  const la = (m?.chapitres || []).map((c) => ({ ...c, id: parChemin(c.doc) })).filter((c, i, l) => c.id && l.findIndex((x) => x.id === c.id) === i), libres = sid ? S.tree.children(sid).filter((it) => it.folder && !cats(s.id).some((c) => sameName(c.name, it.name))).sort((a, b) => cmpName(a.name, b.name)) : [], seuls = sid ? vis(S.tree.children(sid).filter((it) => !it.folder)) : [];
  const doss = `${cats(s.id).filter((c) => n[c.id]).map((c) => { const e = n[c.id + '|enonces'] || 0, k = n[c.id + '|corriges'] || 0; return ligneUn({ href: hrefFor([s.name, c.name]), ic: I.folder, t: c.name, s: e && k ? `${plural(e, 'énoncé', 'énoncés')}, ${plural(k, 'corrigé', 'corrigés')}` : plural(n[c.id], 'fichier', 'fichiers') }); }).join('')}${libres.map((it) => ligneUn({ href: hrefFor([s.name, it.name]), ic: I.folder, t: it.name, s: plural(S.tree.filesUnder([s.name, it.name]).length, 'fichier', 'fichiers') })).join('')}${sortFiles(seuls).map((f) => fileRow(f)).join('')}`;
  return teteUn(m?.nom || s.name, '#/', s) + `<div class="filters">${smartBox([s.name])}</div>` + (q ? smartResults(tous, q).html : `
    ${la.length || m?.travaux?.length ? `<section><h2 class="u-k">En ce moment</h2>${la.map((c) => ligneUn({ attr: `data-open="${c.id}"`, ic: icPdf, c: m.c, t: c.t, s: pageLueDe(c.id) > 1 ? `Le cours, page ${pageLueDe(c.id)}` : 'Le cours' })).join('')}${(m?.travaux || []).map((w) => ligneUn({ attr: `data-travail="${esc(w.cle)}"`, ic: I.edit, c: m.c, t: w.nom, s: w.quand })).join('')}</section>` : ''}
    ${doss ? `<section><h2 class="u-k">Dossiers</h2>${doss}</section>` : '<p class="u-rien">Aucun document. « + » range le premier.</p>'}`);
}
/** Ce qui sert rarement, au même endroit partout. */
function menuUn() {
  const r = route(), segs = r.segs || [], ici = r.name === 'browse', F = S.filters, an = S.cfg.years.length > 1, fid = ici && S.tree.idAt(segs), ce = fid && S.tree.get(fid);
  const el = openSheet(`<div class="sheet-head"><h3>${esc(ici ? segs.at(-1) : 'Classeur')}</h3><button class="icon-btn" data-close aria-label="Fermer">${I.x}</button></div><div class="menu">
    <button data-m="importer">${I.upload}<span>Importer des fichiers</span></button><button data-m="dossier">${I.folderPlus}<span>Nouveau dossier</span></button>${ici ? `<button data-m="trier">${I.sort}<span>${S.sort === 'date' ? 'Trier par nom' : 'Trier par date'}</span></button>` : ''}${an ? `<button data-m="annee">${I.filter}<span>${F.year ? `Année ${esc(F.year)}` : 'Toutes les années'}</span></button>` : ''}
    ${ce ? `${offlineBtn(fid)}<button data-m="ce">${I.edit}<span>Renommer ou supprimer</span></button>` : ''}<button data-m="ajouts">${I.clock}<span>Derniers ajouts</span></button><button data-m="reglages">${I.gear}<span>Réglages des fichiers</span></button></div>`);
  el.addEventListener('click', async (e) => { const b = e.target.closest('[data-m]'); if (!b) return; const m = b.dataset.m; if (m === 'annee') { const y = await choose({ title: 'Quelle année ?', value: F.year || '', options: [{ v: '', l: 'Toutes' }, ...S.cfg.years.map((x) => ({ v: x, l: x }))] }); if (y !== null && y !== undefined) { S.filters.year = y; closeSheet(); renderView(); } return; } closeSheet();
    if (m === 'offline') return toggleOffline(fid); if (m === 'ce') { const s = S.cfg.subjects.find((x) => sameName(x.name, segs[0])), c = s && segs.length === 2 && cats(s.id).find((x) => sameName(x.name, segs[1])); return segs.length === 1 && s ? subjectMenu(s) : c ? catMenu(s, c) : folderMenu(ce); }
    if (m === 'importer') openUpload([], ici ? segs : null); else if (m === 'dossier') newFolder(segs); else if (m === 'trier') { S.sort = S.sort === 'date' ? 'name' : 'date'; LS.set('sort', S.sort); renderView(); } else aller(m === 'ajouts' ? '#/recent' : '#/settings'); });
}
/** Où il se trouve : le « + » de Mizan range au bon endroit. */
window.classeurDossier = () => { const r = route(); return r.name === 'browse' ? r.segs : []; };
/** Mizan a modifié le document ouvert : la nouvelle version s'affiche. */
window.classeurRecharger = async () => { const id = viewerFileId(); if (!id) return; await sync(); closeViewer(); openViewerFor(id); };
/** Mizan vient de ranger ou de retirer quelque chose : la liste se relit tout de suite. */
window.classeurRafraichir = () => { if (!S.syncing && S.drive) sync().catch(() => {}); };

function viewSearch() {
  const q = S.search.q.trim();
  const active = q || S.filters.year || S.filters.lycee || S.filters.concours || S.filters.session || S.filters.theme;
  let count = 0, body = '';
  if (active) {
    const pool = vis(S.tree.files());
    if (q) ({ count, html: body } = smartResults(pool, q));
    else {
      const res = sortFiles(pool).slice(0, 300);
      count = res.length;
      body = res.length ? `<div class="list">${res.map((f) => fileRow(f, { place: true })).join('')}</div>` : empty('Aucun résultat', 'Retire un filtre.', false);
    }
  }
  if (!active) {
    const rs = searches();
    body = `${rs.length ? `<section><div class="sec-row"><h2 class="sec">Recherches récentes</h2><button class="more-link linkish" data-set="clear-searches">Effacer</button></div>
      <div class="facets">${rs.map((x) => `<button type="button" class="facet" data-sqset="${esc(x)}">${I.search}${esc(x)}</button>`).join('')}</div></section>` : ''}`;
  }
  return `
    <div class="page-head"><div><h1>Recherche</h1>
      <p class="muted">${active ? plural(count, 'fichier', 'fichiers') : 'Cherche dans tout ton Classeur.'}</p></div></div>
    ${filterBar('', 'all')}
    ${body}`;
}

function viewSettings() {
  const a = S.account;
  const pct = a && a.total ? Math.min(100, (a.used / a.total) * 100) : 0;
  const theme = LS.get('theme', 'auto');
  const chipList = (items, kind) => items.map((x, i) => `<span class="chip static">${esc(x)}<button data-set="rm-${kind}" data-i="${i}" aria-label="Retirer">${I.x}</button></span>`).join('');
  const extra = S.meta.settings.extraSubjects || [];
  return `
    <div class="page-head"><div><h1>Réglages</h1></div></div>

    <section class="card pad"><h2 class="sec">Compte</h2>
      ${a ? `<div class="acct"><div><b>${esc(a.name || '')}</b><div class="muted">${esc(a.email || '')}</div></div></div>
        ${a.total ? `<div class="quota"><div class="quota-bar"><i style="width:${pct.toFixed(1)}%"></i></div>
        <div class="muted small">${fmtSize(a.used)} utilisés sur ${fmtSize(a.total)}</div></div>` : ''}` : '<p class="muted">Chargement…</p>'}
      <div class="btns">${S.demo ? '<button class="btn" data-set="leave-demo">Quitter la démo</button>' : '<button class="btn" data-set="logout">Se déconnecter</button>'}</div>
    </section>

    <section class="card pad"><h2 class="sec">Lycées</h2>
      <p class="muted small">Pour indiquer d'où vient un document (ton lycée, un autre lycée…).</p>
      <div class="chips">${chipList(S.cfg.lycees, 'lycee')}</div>
      <form class="inline-add" data-form="lycee"><input name="v" placeholder="Ajouter un lycée" autocomplete="off"><button class="btn">Ajouter</button></form>
    </section>

    <section class="card pad"><h2 class="sec">Années</h2>
      <div class="chips">${chipList(S.cfg.years, 'year')}</div>
      <form class="inline-add" data-form="year"><input name="v" placeholder="Ajouter une année (ex. MP*)" autocomplete="off"><button class="btn">Ajouter</button></form>
    </section>

    <section class="card pad"><h2 class="sec">Matières</h2>
      <div class="subj-list">${S.cfg.subjects.filter(shown).map((s) => `<div class="subj-li">${mono(s, 'sm')}<span>${esc(s.name)}</span>
        ${extra.some((x) => x.id === s.id) ? `<button class="icon-btn small" data-set="rm-subject" data-id="${s.id}" aria-label="Retirer">${I.x}</button>` : ''}</div>`).join('')}</div>
      ${S.cfg.subjects.some((s) => !shown(s)) ? `<p class="muted small">Supprimées : ${S.cfg.subjects.filter((s) => !shown(s)).map((s) => `<button class="linkish" data-set="restore-subject" data-id="${esc(s.id)}">${esc(s.name)}</button>`).join(', ')} (toucher pour rétablir)</p>` : ''}
      <form class="inline-add" data-form="subject"><input name="v" placeholder="Nouvelle matière" autocomplete="off"><button class="btn">Ajouter</button></form>
    </section>

    <section class="card pad"><h2 class="sec">Affichage</h2>
      <div class="seg">${[['auto', 'Automatique'], ['light', 'Clair'], ['dark', 'Sombre']].map(([v, l]) => `<button data-set="theme" data-v="${v}" class="${theme === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    </section>

    <section class="card pad"><h2 class="sec">Annotations</h2>
      <p class="muted small">Écrire sur un PDF avec le crayon du lecteur. Les traits sont gardés à part : l’original n’est jamais modifié. Chaque outil se règle en le touchant une deuxième fois.</p>
      <div class="seg">${[['0', 'Désactivées'], ['1', 'Activées']].map(([v, l]) => `<button data-set="annoter" data-v="${v}" class="${(LS.get('annoter', '1') === v) ? 'on' : ''}">${l}</button>`).join('')}</div>
    </section>

    ${offlineSection()}

    <section class="card pad"><h2 class="sec">Synchronisation</h2>
      <p class="muted small">Dossier OneDrive : <b>Applications/${esc(APP.rootFolder)}</b> (le seul accessible à l’app) ·${S.demo ? 'mode démo' : 'dernière synchro ' + fmtAgo(S.lastSync)}</p>
      <div class="btns"><button class="btn" data-set="sync">${I.sync}<span>Synchroniser</span></button>
      <button class="btn ghost" data-set="clear">Vider le cache local</button></div>
    </section>

    <section class="card pad"><h2 class="sec">Application</h2>
      <p class="muted small">${APP.name} ${APP.version}</p>
      ${S.installEvt ? '<div class="btns"><button class="btn primary" data-set="install">Installer l’application</button></div>' : ''}
    </section>`;
}

// ======================================================================
// Événements
// ======================================================================
async function onClick(e) {
  const t = e.target;
  if (t.closest('[data-add]')) { const r = route(); return openUpload([], r.name === 'browse' ? r.segs : null); }
  const pk = t.closest('[data-pick]');
  if (pk) return pickFilter(pk);

  const act = t.closest('[data-act]');
  if (act) {
    e.stopPropagation();
    e.preventDefault();
    const f = act.dataset.id && S.tree.get(act.dataset.id);
    switch (act.dataset.act) {
      case 'menu': return f && fileMenu(f);
      case 'fmenu': return f && folderMenu(f);
      case 'download': return f && download(f);
      case 'retry': return sync(true);
      case 'relogin': return S.auth.login();
      case 'un': return menuUn();
      case 'finder': return M_('mizanFinder', act.dataset.dossier);
      case 'sort': S.sort = S.sort === 'date' ? 'name' : 'date'; LS.set('sort', S.sort); return renderView();
      case 'newfolder': return newFolder(route().segs || []);
      case 'smenu': { const s = subj(act.dataset.sid); return s && subjectMenu(s); }
      case 'cmenu': { const s = subj(act.dataset.sid); const c = s && cat(act.dataset.cid, s.id); return c && catMenu(s, c); }
    }
    return;
  }

  const set = t.closest('[data-set]');
  if (set) return onSetting(set);

  const tw = t.closest('[data-travail]'); if (tw) return M_('mizanTravail', tw.dataset.travail);
  const open = t.closest('[data-open]');
  if (open) { const f = S.tree.get(open.dataset.open); if (f) openFile(f); }
}

function onChange(e) {
  const sel = e.target.closest('[data-filter]');
  if (!sel) return;
  const k = sel.dataset.filter;
  if (k.startsWith('s:')) S.search[k.slice(2)] = sel.value;
  else { S.filters[k] = sel.value; LS.set(k + '.filter', sel.value); }
  render();
}

// Recherche intelligente (champ #sq de la barre de filtres).
const smartRefresh = debounce(() => renderView(route(), true), 140);
document.addEventListener('input', (e) => {
  if (e.target.id !== 'sq') return;
  const v = e.target.value;
  const r = route();
  setSq(v, e.target);
});
function setSq(v, input = $('#sq')) {
  const r = route();
  if (input && input.value !== v) input.value = v;
  if (v.trim()) hidePop(); else showPop(input);
  if (r.name === 'search') { S.search.q = v; smartRefresh(); }
  else if (r.name === 'browse' && r.segs.length) { S.scope = { key: r.segs.join('/'), q: v }; smartRefresh(); }
  else if (v.trim()) { S.search.q = v; S.focusSq = true; aller('#/search'); }
}
document.addEventListener('keydown', (e) => {
  if (e.target.id !== 'sq') return;
  if (e.key === 'Enter') { saveSearch(e.target.value); e.target.blur(); }
  if (e.key === 'Escape') { if (e.target.value) setSq(''); else { hidePop(); e.target.blur(); } }
});
document.addEventListener('focusin', (e) => { if (e.target.id === 'sq' && !e.target.value.trim()) showPop(e.target); });
document.addEventListener('focusout', (e) => {
  if (e.target.id !== 'sq') return;
  saveSearch(e.target.value);
  setTimeout(() => { if (document.activeElement?.id !== 'sq') hidePop(); }, 150);
});

// Recherches récentes (sur cet appareil).
const searches = () => { try { return JSON.parse(LS.get('searches', '[]')) || []; } catch { return []; } };
function saveSearch(q) {
  q = (q || '').trim();
  if (q.length < 2) return;
  const l = [q, ...searches().filter((x) => words(x) !== words(q))].slice(0, 12);
  LS.set('searches', JSON.stringify(l));
}

// Petite fenêtre sous le champ vide : recherches récentes et derniers fichiers ouverts.
function showPop(input) {
  if (!input) return;
  const rs = searches().slice(0, 6);
  const op = openedFiles().slice(0, 5);
  if (!rs.length && !op.length) return hidePop();
  let el = $('#sq-pop');
  if (!el) { el = document.createElement('div'); el.id = 'sq-pop'; el.className = 'sq-pop'; document.body.appendChild(el); }
  el.innerHTML = (rs.length ? `<div class="sq-h">Recherches récentes</div>${rs.map((q) => `<button type="button" data-sq="${esc(q)}">${I.search}<span>${esc(q)}</span></button>`).join('')}` : '')
    + (op.length ? `<div class="sq-h">Ouverts récemment</div>${op.map((x) => `<button type="button" data-sqopen="${esc(x.f.id)}">${I.clock}<span>${esc(x.f.name)}</span><small>${esc(placeLabel(x.f))}</small></button>`).join('')}` : '');
  const r = input.closest('.smartbox').getBoundingClientRect();
  el.style.left = r.left + 'px';
  el.style.top = (r.bottom + 6) + 'px';
  el.style.width = Math.max(r.width, Math.min(360, innerWidth - 16 - r.left)) + 'px';
}
function hidePop() { $('#sq-pop')?.remove(); }
document.addEventListener('mousedown', (e) => { if (e.target.closest('#sq-pop')) e.preventDefault(); });
document.addEventListener('click', (e) => {
  const b = e.target.closest('#sq-pop [data-sq], #sq-pop [data-sqopen], [data-sqset]');
  if (!b) return;
  e.preventDefault();
  hidePop();
  if (b.dataset.sqopen) { const f = S.tree.get(b.dataset.sqopen); if (f) openFile(f); return; }
  const v = b.dataset.sq ?? b.dataset.sqset;
  setSq(v);
  const sq = $('#sq');
  if (sq && b.dataset.sqset != null && !matchMedia('(hover: none)').matches) { sq.focus(); sq.setSelectionRange(v.length, v.length); }
});
window.addEventListener('resize', hidePop);

document.addEventListener('submit', async (e) => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  const v = form.v.value.trim();
  if (!v) return;
  const kind = form.dataset.form;
  try {
    await S.meta.update((d) => {
      const st = d.settings;
      if (kind === 'lycee') st.lycees = uniq([...(st.lycees || []), v]);
      if (kind === 'year') st.years = uniq([...(st.years || DEFAULT_YEARS), v]);
      if (kind === 'subject') {
        const list = st.extraSubjects || [];
        if (!subjectList(st).some((s) => sameName(s.name, v))) {
          list.push({ id: 'x-' + words(v).replace(/ /g, '-') + '-' + Date.now().toString(36), name: cleanName(v), short: cleanName(v),
            abbr: v.slice(0, 2), color: SUBJECT_COLORS[(SUBJECTS.length + list.length) % SUBJECT_COLORS.length] });
        }
        st.extraSubjects = list;
      }
    });
    S.cfg = buildCfg();
    render();
    toast('Ajouté');
  } catch (err) { toast(err.message, { error: true }); }
});

const uniq = (a) => a.filter((x, i) => a.findIndex((y) => sameName(x, y)) === i);

async function onSetting(el) {
  const k = el.dataset.set;
  try {
    if (k === 'annoter') { LS.set('annoter', el.dataset.v === '1' ? null : '0'); return render(); }
    if (k === 'theme') { LS.set('theme', el.dataset.v === 'auto' ? null : el.dataset.v); applyTheme(); return render(); }
    if (k === 'sync') return attendre(el, 'Synchronisation…', () => sync(true));
    if (k === 'install' && S.installEvt) { S.installEvt.prompt(); S.installEvt = null; return; }
    if (k === 'leave-demo') { LS.set('mode', null); return location.reload(); }
    if (k === 'logout') {
      if (!(await confirmSheet({ title: 'Se déconnecter ?', text: 'Tes fichiers restent dans OneDrive. Ils seront de nouveau visibles à la prochaine connexion.', ok: 'Se déconnecter' }))) return;
      await S.offline.clear();
      await kvClear();
      LS.set('opened', null);
      LS.set('searches', null);
      return S.auth.logout();
    }
    if (k === 'clear') { await S.offline.clear(); await kvClear(); return location.reload(); }
    if (k === 'clear-searches') { LS.set('searches', null); return renderView(); }
    if (k === 'off-limit') { await S.offline.setLimit(+el.dataset.v); return render(); }
    if (k === 'off-unpin') { await S.offline.unpin(el.dataset.id); return render(); }
    if (k === 'off-clear') {
      if (!(await confirmSheet({ title: 'Effacer les copies hors ligne ?', text: 'Les fichiers gardés sur cet appareil seront effacés et tes choix « Disponible hors ligne » retirés. Rien n’est supprimé de OneDrive.', ok: 'Effacer' }))) return;
      await S.offline.clear();
      return render();
    }
    if (k === 'rm-lycee' || k === 'rm-year') {
      const list = k === 'rm-lycee' ? S.cfg.lycees : S.cfg.years;
      const v = list[+el.dataset.i];
      await S.meta.update((d) => {
        const key = k === 'rm-lycee' ? 'lycees' : 'years';
        d.settings[key] = (d.settings[key] || (key === 'years' ? DEFAULT_YEARS : [])).filter((x) => x !== v);
      });
      S.cfg = buildCfg();
      return render();
    }
    if (k === 'restore-subject') {
      await S.meta.update((d) => { showSubject(d.settings, el.dataset.id); });
      S.cfg = buildCfg();
      return render();
    }
    if (k === 'rm-subject') {
      const s = subj(el.dataset.id);
      if (S.tree.filesUnder([s.name]).length) return toast('Cette matière contient des fichiers : déplace-les d’abord.', { error: true });
      await S.meta.update((d) => { d.settings.extraSubjects = (d.settings.extraSubjects || []).filter((x) => x.id !== s.id); });
      S.cfg = buildCfg();
      return render();
    }
  } catch (err) { toast(err.message, { error: true }); }
}

// ======================================================================
// Actions sur les fichiers
// ======================================================================
// Les fichiers s'ouvrent dans l'app (visionneuse intégrée), pas dans OneDrive.
function openFile(f) {
  aller('#/f/' + encodeURIComponent(f.id));
}

// Bouton 🕒 de la visionneuse : passer directement à un autre fichier ouvert récemment.
async function recentPicker(f, btn) {
  const list = openedFiles().filter((x) => x.f.id !== f.id).slice(0, 15);
  if (!list.length) return toast('Aucun autre fichier ouvert récemment.');
  const id = await choose({ title: 'Ouverts récemment', anchor: btn,
    options: list.map((x) => ({ v: x.f.id, l: x.f.name, hint: placeLabel(x.f) + ' · ' + fmtOpened(x.t) })) });
  if (id) location.replace('#/f/' + encodeURIComponent(id));
}

function openViewerFor(id) {
  const f = S.tree.get(id);
  if (!f || f.folder) {
    if (!S.tree.items.size || S.syncing) return; // pas encore chargé : réessayé après la synchro
    // Fichier supprimé ou introuvable : on revient à la page précédente.
    if (viewerOpen()) return leaveViewer();
    return location.replace('#/');
  }
  if (viewerFileId() === id) return;
  noteOpened(id);
  showViewer(f, { dossier: dirOf(f), rafraichir: () => Promise.resolve().then(() => sync()).catch(() => {}), drive: S.drive, offline: S.offline, place: placeLabel, onMenu: fileMenu, onDownload: download, onPrint: imprimable(f) ? imprimer : null, onClose: leaveViewer, onRecent: (btn) => recentPicker(f, btn) });
}

function leaveViewer() {
  if (S.viewHash !== undefined) { if (INTEGRE) remplacer(S.viewHash || '#/'); else history.back(); }
  else aller('#/');
}

// Le fichier lui-même (copie hors ligne d'abord) : un lien vers OneDrive ne se télécharge pas depuis un cadre ni dans l'appli Android.
async function octets(f, format = null, surPart) {
  const b = (await S.offline?.get(f, format).catch(() => null)) || (await S.drive.blob(f.id, format, surPart));
  if (!b) throw new Error('Fichier de démonstration : pas de contenu.');
  return b;
}
async function download(f) {
  try {
    const blob = await attendre(null, 'Préparation du fichier…', (dire) => octets(f, null, (p) => dire(`Préparation du fichier · ${Math.round(p * 100)} %`)));
    const natif = await window.parent?.mizanFichier?.({ action: 'enregistrer', nom: f.name, blob });
    if (natif != null) return natif && toast(natif);
    const u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60e3);
  } catch (e) { toast(e.message, { error: true }); }
}
// Impression : PDF et images tels quels ; documents Office convertis en PDF par OneDrive.
const IMPRIMABLE = /\.(pdf|jpe?g|png|gif|webp|bmp)$/i, CONVERTIBLE = /\.(docx?|pptx?|xlsx?|odt|odp|ods|rtf)$/i;
export const imprimable = (f) => IMPRIMABLE.test(f.name) || CONVERTIBLE.test(f.name);
async function imprimer(f) {
  try {
    const blob = await attendre(null, 'Préparation de l’impression…', () => octets(f, CONVERTIBLE.test(f.name) ? 'pdf' : null));
    const natif = await window.parent?.mizanFichier?.({ action: 'imprimer', nom: f.name, blob });
    if (natif != null) return natif && toast(natif, { error: true });
    const u = URL.createObjectURL(blob), fr = document.createElement('iframe');
    fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    fr.onload = () => { setTimeout(() => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch { open(u); } }, 300); };
    fr.src = u; document.body.appendChild(fr);
    setTimeout(() => { fr.remove(); URL.revokeObjectURL(u); }, 10 * 60e3);
  } catch (e) { toast(e.message, { error: true }); }
}

/** Dans Mizan : la page qu'on lit, si ce PDF est ouvert (Mizan sait la retirer sans toucher aux autres). */
function pageLue(f) { try { const m = window.parent !== window && viewerFileId() === f.id && /\.pdf$/i.test(f.name) && window.parent.mizanPage; return m && m.total() > 1 ? { n: m.page(), retirer: (n) => m.retirer(n, async () => { await sync(); closeViewer(); openViewerFor(f.id); }) } : null; } catch { return null; } }

function fileMenu(f) {
  const lue = pageLue(f);
  const s = openSheet(`
    <div class="sheet-head"><div class="menu-title">${thumb(f, 'small')}<div><h3>${esc(f.name)}</h3>
      <p class="muted small">${esc(placeLabel(f))} · ${fmtSize(f.size)}</p></div></div>
      <button class="icon-btn" data-close aria-label="Fermer">${I.x}</button></div>
    <div class="menu">
      ${viewerFileId() === f.id ? '' : `<button data-m="open">${I.eye}<span>Ouvrir</span></button>`}
      ${f.webUrl && !S.demo ? `<button data-m="onedrive">${I.open}<span>Ouvrir dans OneDrive</span></button>` : ''}
      <button data-m="download">${I.download}<span>Télécharger</span></button>
      ${imprimable(f) ? `<button data-m="print">${I.print}<span>Imprimer</span></button>` : ''}
      ${offlineBtn(f.id)}
      <button data-m="link">${I.link}<span>Copier le lien OneDrive</span></button>
      <button data-m="edit">${I.edit}<span>Renommer, classer, infos</span></button>
      <button data-m="move">${I.folder}<span>Déplacer vers un dossier…</span></button>
      ${lue ? `<button data-m="page">${I.minus}<span>Retirer la page ${lue.n}</span></button>` : ''}
      <button data-m="delete" class="danger">${I.trash}<span>Supprimer</span></button>
    </div>`);
  hydrateThumbs(s);
  s.addEventListener('click', async (e) => {
    const m = e.target.closest('[data-m]')?.dataset.m;
    if (!m) return;
    if (m === 'open') { closeSheet(); setTimeout(() => openFile(f), 50); }
    if (m === 'onedrive') { closeSheet(); window.open(f.webUrl, '_blank', 'noopener'); }
    if (m === 'page') { closeSheet(); return lue.retirer(lue.n); }
    if (m === 'download') { closeSheet(); download(f); }
    if (m === 'print') { closeSheet(); imprimer(f); }
    if (m === 'link') {
      closeSheet();
      if (!f.webUrl) return toast('Pas de lien en mode démo.');
      try { await navigator.clipboard.writeText(f.webUrl); toast('Lien copié (accessible à toi seul)'); }
      catch { toast('Copie impossible', { error: true }); }
    }
    if (m === 'offline') toggleOffline(f.id);
    if (m === 'edit') openEdit(f);
    if (m === 'move') moveItem(f);
    if (m === 'delete') deleteItem(f);
  });
}

function folderMenu(it) {
  const s = openSheet(`
    <div class="sheet-head"><div class="menu-title"><div class="thumb small fold">${I.folder}</div><div><h3>${esc(it.name)}</h3>
      <p class="muted small">${plural(S.tree.filesUnder(S.tree.path(it.id)).length, 'fichier', 'fichiers')}</p></div></div>
      <button class="icon-btn" data-close aria-label="Fermer">${I.x}</button></div>
    <div class="menu">
      ${it.webUrl ? `<button data-m="open">${I.open}<span>Ouvrir dans OneDrive</span></button>` : ''}
      ${offlineBtn(it.id)}
      <button data-m="rename">${I.edit}<span>Renommer</span></button>
      <button data-m="move">${I.folder}<span>Déplacer…</span></button>
      <button data-m="delete" class="danger">${I.trash}<span>Supprimer</span></button>
    </div>`);
  s.addEventListener('click', async (e) => {
    const m = e.target.closest('[data-m]')?.dataset.m;
    if (m === 'open') { closeSheet(); window.open(it.webUrl, '_blank', 'noopener'); }
    if (m === 'offline') toggleOffline(it.id);
    if (m === 'rename') renameAt(S.tree.path(it.id), 'le dossier');
    if (m === 'move') moveItem(it);
    if (m === 'delete') deleteAt(S.tree.path(it.id));
  });
}

// ---------- Hors ligne ----------
function offlineBtn(id) {
  if (!S.offline?.enabled || !id) return '';
  const st = S.offline.pinState(id);
  if (st === 'self') return `<button data-m="offline">${I.cloudOff}<span>Ne plus garder hors ligne</span></button>`;
  if (st) return `<button disabled>${I.check}<span>Hors ligne (via « ${esc(S.tree.get(st.by)?.name || 'dossier')} »)</span></button>`;
  return `<button data-m="offline">${I.download}<span>Disponible hors ligne</span></button>`;
}

async function toggleOffline(id) {
  closeSheet();
  const it = S.tree.get(id);
  if (!it) return;
  if (S.offline.pinState(id) === 'self') {
    await S.offline.unpin(id);
    return toast(`« ${it.name} » n’est plus gardé hors ligne`);
  }
  const files = it.folder ? S.tree.filesUnder(S.tree.path(id)) : [it];
  const size = files.reduce((s, f) => s + (f.size || 0), 0);
  if (it.folder && size > 300e6 && !(await confirmSheet({ title: 'Garder ce dossier hors ligne ?',
    text: `${plural(files.length, 'fichier', 'fichiers')}, environ ${fmtSize(size)} à télécharger sur cet appareil.`, ok: 'Télécharger' }))) return;
  await attendre(null, `Téléchargement pour le hors ligne : ${plural(files.length, 'fichier', 'fichiers')}…`, async (dire) => {
    const t = setInterval(() => { const p = S.offline.progress; if (p) dire(`Téléchargement pour le hors ligne · ${p.done}/${p.total}`); }, 400);
    try { await S.offline.pin(id); } finally { clearInterval(t); }
  });
  const left = files.filter((f) => !S.offline.has(f)).length;
  toast(left ? `${plural(files.length - left, 'fichier disponible', 'fichiers disponibles')} hors ligne, ${left} restant(s) (connexion ?)` : `« ${it.name} » est disponible hors ligne`);
}

let offTimer = null;
function offlineChanged() {
  clearTimeout(offTimer);
  offTimer = setTimeout(() => {
    // Pas de nouveau rendu sous la visionneuse (la page en dessous garde son défilement).
    if (viewerOpen()) return;
    if (route().name === 'settings' || !S.offline.job) renderView();
  }, 600);
}

function offlineSection() {
  const o = S.offline;
  if (!o?.enabled) return '';
  const st = o.stats();
  const pins = Object.keys(o.pins).map((id) => S.tree.get(id)).filter(Boolean);
  persisted().then((p) => { const el = $('#off-persist'); if (el) el.textContent = p ? 'protégées par le navigateur' : 'peuvent être effacées par le navigateur si l’appareil manque de place'; });
  return `<section class="card pad"><h2 class="sec">Hors ligne</h2>
      <p class="muted small">Les fichiers ouverts sont gardés sur cet appareil et restent lisibles sans internet. Pour un dossier entier : menu ⋯ › « Disponible hors ligne ».</p>
      <p class="small"><b>Fichiers récents</b> : ${fmtSize(st.auto)} (${st.nAuto}) · limite</p>
      <div class="seg">${LIMITS.map((v) => `<button data-set="off-limit" data-v="${v}" class="${o.limit === v ? 'on' : ''}">${v >= 1e9 ? v / 1e9 + ' Go' : v / 1e6 + ' Mo'}</button>`).join('')}</div>
      <p class="small"><b>Choisis</b> : ${fmtSize(st.pinned)} (${st.nPinned})${o.progress ? ` · téléchargement ${o.progress.done}/${o.progress.total}…` : ''}</p>
      ${pins.length ? `<div class="chips">${pins.map((it) => `<span class="chip static">${esc(it.name)}<button data-set="off-unpin" data-id="${esc(it.id)}" aria-label="Retirer">${I.x}</button></span>`).join('')}</div>` : ''}
      <p class="muted small">Copies <span id="off-persist">…</span>.</p>
      <div class="btns"><button class="btn ghost" data-set="off-clear">Effacer les copies de cet appareil</button></div>
    </section>`;
}

// Actions sur une matière (carte de l'accueil) ou une catégorie (tableau d'une matière).
function menuSheet(title, sub, color, folderId) {
  return openSheet(`
    <div class="sheet-head"><div class="menu-title">${color ? mono(color) : `<div class="thumb small fold">${I.folder}</div>`}<div><h3>${esc(title)}</h3>
      <p class="muted small">${esc(sub)}</p></div></div>
      <button class="icon-btn" data-close aria-label="Fermer">${I.x}</button></div>
    <div class="menu">
      ${folderId ? offlineBtn(folderId) : ''}
      <button data-m="rename">${I.edit}<span>Renommer</span></button>
      <button data-m="delete" class="danger">${I.trash}<span>Supprimer</span></button>
    </div>`);
}
function subjectMenu(s) {
  const n = S.tree.filesUnder([s.name]).length;
  const fid = S.tree.idAt([s.name]);
  const el = menuSheet(s.name, plural(n, 'fichier', 'fichiers'), s, fid);
  el.addEventListener('click', (e) => {
    const m = e.target.closest('[data-m]')?.dataset.m;
    if (m === 'offline') toggleOffline(fid);
    if (m === 'rename') renameAt([s.name], 'la matière');
    if (m === 'delete') deleteAt([s.name]);
  });
}
function catMenu(s, c) {
  const n = S.tree.filesUnder([s.name, c.name]).length;
  const fid = S.tree.idAt([s.name, c.name]);
  const el = menuSheet(c.name, `${s.name} · ${plural(n, 'fichier', 'fichiers')}`, null, fid);
  el.addEventListener('click', (e) => {
    const m = e.target.closest('[data-m]')?.dataset.m;
    if (m === 'offline') toggleOffline(fid);
    if (m === 'rename') renameAt([s.name, c.name], 'la catégorie');
    if (m === 'delete') deleteAt([s.name, c.name]);
  });
}

// Si la page affichée est dans le dossier qui change de chemin, on la suit.
function followPath(from, to) {
  const r = route();
  if (r.name !== 'browse' || r.segs.length < from.length || !sameSegs(r.segs.slice(0, from.length), from)) return;
  aller(to ? hrefFor([...to, ...r.segs.slice(from.length)]) : hrefFor(from.slice(0, -1)));
}

// Renomme un dossier (matière, catégorie ou dossier quelconque). Pour une matière ou catégorie
// prévue dont le dossier n'existe pas encore, seul le nom affiché change.
/** Mizan garde des liens par chemin (feuilles rangées, énoncés, cours d'un chapitre) : ils suivent aussi un simple changement de nom. */
const prevenirMizan = (de, vers, dossier) => { try { if (de.join('/') !== vers.join('/')) window.parent?.mizanClasseurDeplace?.(de.join('/'), vers.join('/'), dossier); } catch {} };
async function renameAt(segs, what) {
  const old = segs[segs.length - 1];
  const v = await promptSheet({ title: `Renommer ${what}`, label: 'Nom', value: old, ok: 'Renommer' });
  if (!v) return;
  const name = cleanName(v);
  if (!name || name === old) return;
  const to = [...segs.slice(0, -1), name];
  const id = S.tree.idAt(segs);
  const other = S.tree.idAt(to);
  if (other && other !== id) return toast(`« ${name} » existe déjà à cet endroit.`, { error: true });
  run(async () => {
    if (id) await S.drive.rename(id, name);
    await S.meta.update((d) => { applyFolderChange(d.settings, segs, to); movePathInfos(d, segs, to); });
    S.cfg = buildCfg();
    followPath(segs, to); prevenirMizan(segs, to, true);
  }, 'Renommé', 'Renommage…');
}

// Supprime un dossier (corbeille OneDrive). Une matière ou catégorie prévue disparaît aussi de l'affichage.
async function deleteAt(segs) {
  const id = S.tree.idAt(segs);
  const n = S.tree.filesUnder(segs).length;
  const name = segs[segs.length - 1];
  const ok = await confirmSheet({
    title: `Supprimer « ${name} » ?`,
    text: (n ? `Ce dossier contient ${plural(n, 'fichier', 'fichiers')}. ` : '') + (id ? 'Tout part dans la corbeille OneDrive, récupérable pendant 30 jours.' : 'Il ne sera plus affiché. Pour le retrouver, crée un dossier du même nom.'),
    ok: 'Supprimer', danger: true,
  });
  if (!ok) return;
  run(async () => {
    if (id) await S.drive.remove(id);
    await S.meta.update((d) => { applyFolderChange(d.settings, segs, null); });
    S.cfg = buildCfg();
    followPath(segs, null);
  }, id ? 'Supprimé (corbeille OneDrive)' : 'Supprimé', 'Suppression…');
}

// Tous les dossiers visibles, pour choisir une destination.
function allFolders() {
  const out = [];
  for (const it of S.tree.items.values()) {
    if (!it.folder || it.id === S.tree.rootId) continue;
    const p = S.tree.path(it.id);
    if (!p.length || p.some((x) => x.startsWith('.'))) continue;
    out.push({ it, p });
  }
  return out.sort((a, b) => cmpName(a.p.join('/'), b.p.join('/')));
}

// Déplace un fichier ou un dossier dans n'importe quel dossier (ou à la racine).
/**
 * D02 · Déplacer : source et destination toujours visibles, navigation par dossiers en grandes lignes (ou recherche),
 * nom déjà pris → nom libre proposé, « Annuler » remet le fichier à sa place. Même fichier (même id) : la page de
 * lecture retenue et les métadonnées suivent ; Mizan est prévenu pour mettre à jour ses liens.
 */
function naviguerDossier({ titre, depuis, exclure }) {
  return new Promise((resolve) => {
    let cur = depuis.slice(0, -1), q = '', fini = false;
    const tous = allFolders().map(({ p }) => p).filter((p) => !(exclure && p.length >= exclure.length && sameSegs(p.slice(0, exclure.length), exclure)));
    const sheet = openSheet(`<div class="sheet-head"><h3>${esc(titre)}</h3><button class="icon-btn" data-close aria-label="Fermer">${I.x}</button></div>
      <p class="muted small dep-src">Depuis : ${esc([APP.rootFolder, ...depuis.slice(0, -1)].join(' › '))}</p>
      <input type="search" class="dep-q" placeholder="Chercher un dossier" aria-label="Chercher un dossier">
      <div class="dep-fil"></div><div class="dep-liste"></div>
      <div class="dep-bas"><button class="btn primary dep-ici">Déplacer ici</button></div>`, { onClose: () => { if (!fini) resolve(null); } });
    const dessiner = () => {
      sheet.querySelector('.dep-fil').innerHTML = [APP.rootFolder, ...cur].map((n, i) => `<button class="link" data-va="${i - 1}">${esc(n)}</button>`).join(' › ');
      const l = q ? tous.filter((p) => p[p.length - 1].toLowerCase().includes(q)) : tous.filter((p) => p.length === cur.length + 1 && sameSegs(p.slice(0, cur.length), cur));
      sheet.querySelector('.dep-liste').innerHTML = l.sort((a, b) => a.join('/').localeCompare(b.join('/'), 'fr', { numeric: true })).map((p) => `<button class="dep-dos" data-p="${esc(p.join('/'))}">${I.folder}<span>${esc(p[p.length - 1])}${q ? `<small>${esc(p.slice(0, -1).join(' › '))}</small>` : ''}</span></button>`).join('') || '<p class="muted small">Aucun sous-dossier.</p>';
      const ici = sheet.querySelector('.dep-ici'); ici.disabled = sameSegs(cur, depuis.slice(0, -1)); ici.textContent = ici.disabled ? 'Déjà dans ce dossier' : `Déplacer dans « ${cur[cur.length - 1] || APP.rootFolder} »`;
    };
    sheet.querySelector('.dep-q').oninput = (e) => { q = e.target.value.trim().toLowerCase(); dessiner(); };
    sheet.addEventListener('click', (e) => {
      const d = e.target.closest('[data-p]'), v = e.target.closest('[data-va]');
      if (d) { cur = d.dataset.p.split('/'); q = ''; sheet.querySelector('.dep-q').value = ''; dessiner(); }
      if (v) { cur = cur.slice(0, Number(v.dataset.va) + 1); dessiner(); }
      if (e.target.closest('.dep-ici')) { fini = true; closeSheet(); resolve(cur); }
    });
    dessiner();
  });
}
const nomLibre = (dest, nom) => { if (!S.tree.idAt([...dest, nom])) return nom; const m = nom.match(/^(.*?)(\.[^.]*)?$/); for (let k = 2; ; k++) { const n = `${m[1]} (${k})${m[2] || ''}`; if (!S.tree.idAt([...dest, n])) return n; } };

async function moveItem(it, { vers = null, nom = null, annulable = true } = {}) {
  // Le menu se ferme d'abord (retour dans l'historique) ; sinon ce retour fermerait aussi le sélecteur.
  if (sheetOpen()) { closeSheet(); await new Promise((r) => setTimeout(r, 250)); }
  const from = S.tree.path(it.id);
  const parent = from.slice(0, -1);
  const dest = vers || await naviguerDossier({ titre: `Déplacer « ${it.name} »`, depuis: from, exclure: it.folder ? from : null });
  if (!dest || sameSegs(dest, parent)) return;
  let n = nom || it.name;
  if (S.tree.idAt([...dest, n])) {
    const libre = nomLibre(dest, n);
    const ok = await confirmSheet({ title: 'Nom déjà pris', text: `« ${n} » existe déjà dans ce dossier. Le déplacer sous le nom « ${libre} » ? Rien n’est écrasé.`, ok: 'Renommer et déplacer' });
    if (!ok) return; n = libre;
  }
  const to = [...dest, n];
  try {
    await attendre(null, 'Déplacement…', async () => {
    await S.drive.move(it.id, S.tree.idAt(dest), n === it.name ? undefined : n);
    await S.meta.update((d) => { if (it.folder) applyFolderChange(d.settings, from, to); movePathInfos(d, from, to); });
    S.cfg = buildCfg();
    followPath(from, to);
    prevenirMizan(from, to, !!it.folder);
    await sync();
    });
    toast(`Déplacé dans « ${dest[dest.length - 1] || APP.rootFolder} »`, annulable ? { action: 'Annuler', onAction: () => moveItem(S.tree.items.get(it.id) || it, { vers: parent, nom: it.name, annulable: false }) } : {});
  } catch (e) { toast(e.offline || /hors ligne|network|fetch/i.test(e.message) ? 'Pas de réseau : rien n’a été déplacé. Réessaie une fois connecté.' : e.message, { error: true }); }
}

async function deleteItem(it) {
  if (it.folder) return deleteAt(S.tree.path(it.id));
  const n = it.folder ? S.tree.filesUnder(S.tree.path(it.id)).length : 0;
  const ok = await confirmSheet({
    title: `Supprimer « ${it.name} » ?`,
    text: (it.folder && n ? `Ce dossier contient ${plural(n, 'fichier', 'fichiers')}. ` : '') + 'Tout part dans la corbeille OneDrive, récupérable pendant 30 jours.',
    ok: 'Supprimer', danger: true,
  });
  if (ok) run(() => S.drive.remove(it.id), 'Supprimé (corbeille OneDrive)', 'Suppression…');
}

async function newFolder(segs) {
  const name = await promptSheet({ title: 'Nouveau dossier', label: 'Nom du dossier', placeholder: 'ex. Chapitre 3 – Suites', ok: 'Créer' });
  if (!name) return;
  const n = cleanName(name);
  if (S.tree.idAt([...segs, n])) return toast(`« ${n} » existe déjà ici.`, { error: true });
  run(async () => { await S.drive.ensureFolder([...segs, n]); S.cfg = buildCfg(); }, 'Dossier créé', 'Création du dossier…');
}

async function run(fn, okMsg, enCours = 'Un instant…') {
  try {
    await attendre(null, enCours, async () => { await fn(); await sync(); });
    if (okMsg) toast(okMsg);
  } catch (e) {
    toast(e.message, { error: true });
  }
}

// ======================================================================
// Formulaire de classement (ajout et modification)
// ======================================================================
const chip = (f, v, on, label) => `<button type="button" class="chip${on ? ' on' : ''}" data-f="${f}" data-v="${esc(v)}">${label}</button>`;

function classFormHtml(st) {
  const c = st.category && cat(st.category, st.subject);
  const s0 = st.subject && subj(st.subject);
  const catOpts = s0 ? cats(s0.id).filter((x) => catShown(s0, x) || x.id === st.category) : CATEGORIES;
  const row = (label, html) => `<div class="frow"><div class="flabel">${label}</div><div class="chips">${html}</div></div>`;
  return [
    row('Matière', S.cfg.subjects.filter((s) => shown(s) || s.id === st.subject).map((s) => chip('subject', s.id, st.subject === s.id, `<i class="dot" ${tint(s)}></i>${esc(s.short)}`)).join('')),
    row('Catégorie', catOpts.map((x) => chip('category', x.id, st.category === x.id, esc(x.name))).join('')),
    c && c.split ? row('Type', PARTS.map((p) => chip('part', p.id, (st.part || 'enonces') === p.id, esc(p.name))).join('')) : '',
    row('Lycée', [chip('lycee', '', !st.lycee, 'Non précisé'), ...S.cfg.lycees.map((l) => chip('lycee', l, st.lycee === l, esc(l))),
      `<button type="button" class="chip add" data-addlycee>${I.plus}<span>Lycée</span></button>`].join('')),
    row('Année', [chip('year', '', !st.year, 'Non précisée'), ...S.cfg.years.map((y) => chip('year', y, st.year === y, esc(y)))].join('')),
    st.sub.length ? `<div class="subpath">${I.folder}<span>Sous-dossier : <b>${esc(st.sub.join(' / '))}</b></span><button type="button" class="linkish" data-clearsub>Retirer</button></div>` : '',
  ].join('');
}

function bindClassForm(el, st, onChange) {
  el.addEventListener('click', (e) => {
    const ch = e.target.closest('[data-f]');
    if (ch) {
      const f = ch.dataset.f;
      const v = ch.dataset.v || null;
      if (f === 'subject' || f === 'category' || f === 'part') {
        st[f] = st[f] === v && f !== 'part' ? null : v;
        st.sub = [];
        st.raw = false;
        const c = st.category && cat(st.category);
        st.part = c && c.split ? st.part || 'enonces' : null;
      } else st[f] = v || '';
      st.touched = true;
      return onChange();
    }
    if (e.target.closest('[data-clearsub]')) { st.sub = []; st.raw = false; return onChange(); }
    const add = e.target.closest('[data-addlycee]');
    if (add) {
      const input = document.createElement('input');
      input.className = 'chip-input';
      input.placeholder = 'Nom du lycée, puis Entrée';
      add.replaceWith(input);
      input.focus();
      input.addEventListener('keydown', async (ev) => {
        if (ev.key === 'Escape') { ev.stopPropagation(); return onChange(); }
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        const v = input.value.trim();
        if (!v) return onChange();
        input.disabled = true;
        try {
          await S.meta.update((d) => { d.settings.lycees = uniq([...(d.settings.lycees || []), v]); });
          S.cfg = buildCfg();
          st.lycee = S.cfg.lycees.find((l) => sameName(l, v)) || v;
        } catch (err) { toast(err.message, { error: true }); }
        onChange();
      });
      input.addEventListener('blur', () => { if (!input.value.trim()) setTimeout(onChange, 100); });
    }
  });
}

async function saveFileMeta(ids, st) {
  const changed = ids.filter((id) => {
    const m = fmeta(S.tree.get(id) || { id });
    return (m.lycee || '') !== (st.lycee || '') || (m.year || '') !== (st.year || '');
  });
  if (!changed.length) return;
  await S.meta.update((d) => {
    for (const id of changed) {
      const x = { ...(d.files[id] || {}) };
      // Vide explicite ('') si la valeur venait de « chemins », pour pouvoir l'effacer.
      const inherited = fmeta({ id }, true);
      if (st.lycee) x.lycee = st.lycee; else if (inherited.lycee) x.lycee = ''; else delete x.lycee;
      if (st.year) x.year = st.year; else if (inherited.year) x.year = ''; else delete x.year;
      if (Object.keys(x).length) d.files[id] = x; else delete d.files[id];
    }
  });
}

// ======================================================================
// Ajout de fichiers
// ======================================================================
function openUpload(files = [], ctxSegs = null) {
  if (!S.drive) return;
  const ctx = ctxSegs && ctxSegs.length ? classify(ctxSegs) : { sub: [] };
  const lastL = LS.get('last.lycee', '');
  const lastY = LS.get('last.year', '');
  const up = {
    files: [], busy: false, fromCtx: !!(ctx.subject || ctx.raw),
    st: {
      subject: ctx.subject || null, category: ctx.category || null, part: ctx.part || null,
      sub: ctx.sub || [], raw: !!ctx.raw,
      lycee: S.cfg.lycees.includes(lastL) ? lastL : '', year: S.cfg.years.includes(lastY) ? lastY : '',
    },
  };
  if (up.st.category && cat(up.st.category).split && !up.st.part) up.st.part = 'enonces';
  S.upload = up;

  const touch = matchMedia('(pointer: coarse)').matches;
  const s = openSheet(`
    <div class="sheet-head"><h3>Ajouter des fichiers</h3><button class="icon-btn" data-close aria-label="Fermer">${I.x}</button></div>
    <div class="sheet-body">
      <div class="pick" id="up-pick">
        <div class="pick-txt">${I.upload}<span>${touch ? 'Choisis des fichiers ou prends une photo' : 'Glisse tes fichiers ici, ou'}</span></div>
        <div class="btns">
          <button type="button" class="btn" data-up="pick">Choisir des fichiers</button>
          ${'webkitdirectory' in document.createElement('input') ? `<button type="button" class="btn" data-up="dir">${I.folder}<span>Un dossier</span></button>` : ''}
          ${touch ? `<button type="button" class="btn" data-up="camera">${I.camera}<span>Photo</span></button>` : ''}
        </div>
        <input type="file" multiple hidden id="up-input">
        <input type="file" webkitdirectory hidden id="up-dir">
        <input type="file" accept="image/*" capture="environment" hidden id="up-cam">
        <p class="pick-hint muted small">Un dossier ou un .zip entier ? Il sera rangé automatiquement, fichier par fichier.</p>
      </div>
      <ul class="up-list" id="up-files"></ul>
      <div class="form-grid" id="up-form"></div>
    </div>
    <div class="sheet-foot" id="up-foot"></div>`, { wide: true, onClose: () => { if (S.upload === up) S.upload = null; } });

  const renderFiles = () => {
    $('#up-files', s).innerHTML = up.files.map((f, i) => {
      const e = extOf(f.name);
      const state = f.status === 'done' ? `<span class="ok">${I.check}</span>`
        : f.status === 'error' ? `<span class="err" title="${esc(f.err)}">Échec</span>`
        : f.status === 'up' ? `<span class="bar"><i style="width:${Math.round(f.progress * 100)}%"></i></span>`
        : `<button type="button" class="icon-btn small" data-rm="${i}" aria-label="Retirer">${I.x}</button>`;
      return `<li class="up-item ${f.status}">
        <span class="kind k-${kindOf(f.name)}">${esc(kindLabel(f.name))}</span>
        <span class="up-namebox"><input class="up-name" data-i="${i}" value="${esc(baseOf(f.name))}" ${f.status === 'wait' || f.status === 'error' ? '' : 'disabled'} aria-label="Nom du fichier">${e ? `<span class="up-ext">.${esc(e)}</span>` : ''}</span>
        <span class="up-size">${fmtSize(f.file.size)}</span>
        <span class="up-state">${state}</span></li>`;
    }).join('');
    $('#up-pick', s).classList.toggle('compact', up.files.length > 0);
  };
  const renderForm = () => { $('#up-form', s).innerHTML = classFormHtml(up.st); };
  const renderFoot = () => {
    const dest = destSegs(up.st);
    const n = up.files.filter((f) => f.status === 'wait' || f.status === 'error').length;
    const ready = n && dest && (up.st.category || up.st.raw);
    $('#up-foot', s).innerHTML = `
      <div class="dest">${dest ? `${I.folder}<span>${esc([APP.rootFolder, ...dest].join(' › '))}</span>` : '<span class="muted">Choisis une matière et une catégorie</span>'}</div>
      <div class="btns"><button type="button" class="btn" data-close>Annuler</button>
      <button type="button" class="btn primary" data-up="send" ${ready && !up.busy ? '' : 'disabled'}>${up.busy ? 'Envoi…' : 'Envoyer' + (n ? ` (${n})` : '')}</button></div>`;
  };
  const renderAll = () => { renderFiles(); renderForm(); renderFoot(); };

  up.add = (list) => {
    // Un .zip : on ouvre son contenu et on le range automatiquement.
    const zips = [...list].filter(isZip);
    if (zips.length) {
      startImport(Promise.all(zips.map(readZip)).then((a) => a.flat()), ctxSegs);
      return;
    }
    const first = !up.files.length;
    for (const file of list) up.files.push({ file, name: cleanName(file.name || 'Photo.jpg'), status: 'wait', progress: 0 });
    if (first && up.files.length && !up.st.touched) {
      const g = guess(up.files[0].name);
      const st = up.st;
      if (!up.fromCtx) {
        if (g.subject) st.subject = g.subject;
        if (g.category) st.category = g.category;
      }
      const c = st.category && cat(st.category);
      if (c && c.split && g.part && !(up.fromCtx && st.part && ctx.part)) st.part = g.part;
      if (c && !c.split) st.part = null;
      if (g.year) st.year = g.year;
      if (g.lycee) st.lycee = g.lycee;
    }
    renderAll();
  };

  bindClassForm($('#up-form', s), up.st, () => { renderForm(); renderFoot(); });

  s.addEventListener('click', (e) => {
    const b = e.target.closest('[data-up]');
    if (b?.dataset.up === 'pick') $('#up-input', s).click();
    if (b?.dataset.up === 'dir') $('#up-dir', s).click();
    if (b?.dataset.up === 'camera') $('#up-cam', s).click();
    if (b?.dataset.up === 'send') sendUpload(up, renderFiles, renderFoot);
    const rm = e.target.closest('[data-rm]');
    if (rm) { up.files.splice(+rm.dataset.rm, 1); renderFiles(); renderFoot(); }
  });
  s.addEventListener('input', (e) => {
    if (!e.target.classList.contains('up-name')) return;
    const f = up.files[+e.target.dataset.i];
    const ext = extOf(f.name);
    f.name = cleanName(e.target.value) + (ext ? '.' + ext : '');
  });
  $('#up-dir', s).addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) startImport(Promise.resolve(fromDirInput(files)));
  });
  for (const id of ['#up-input', '#up-cam']) {
    $(id, s).addEventListener('change', (e) => { up.add([...e.target.files]); e.target.value = ''; });
  }

  renderAll();
  if (files.length) up.add(files);
}

async function sendUpload(up, renderFiles, renderFoot) {
  const dir = destSegs(up.st);
  if (!dir || up.busy) return;
  up.busy = true;
  renderFoot();
  const ids = [];
  for (const f of up.files) {
    if (f.status === 'done') continue;
    f.status = 'up'; f.progress = 0;
    renderFiles();
    try {
      const it = await S.drive.upload(dir, f.name, f.file, (p) => {
        f.progress = p;
        const bar = document.querySelectorAll('#up-files .up-item')[up.files.indexOf(f)]?.querySelector('.bar i');
        if (bar) bar.style.width = Math.round(p * 100) + '%';
      });
      f.status = 'done';
      ids.push(it.id);
    } catch (e) {
      f.status = 'error';
      f.err = e.message;
    }
    renderFiles();
  }
  LS.set('last.lycee', up.st.lycee);
  LS.set('last.year', up.st.year);
  try { await saveFileMeta(ids, up.st); } catch (e) { toast('Fichiers envoyés, mais lycée/année non enregistrés : ' + e.message, { error: true }); }
  await sync();
  up.busy = false;
  const failed = up.files.filter((f) => f.status === 'error').length;
  if (!failed) {
    closeSheet();
    toast(`${plural(ids.length, 'fichier ajouté', 'fichiers ajoutés')}`, { action: 'Voir', onAction: () => { aller(hrefFor(dir)); } });
  } else {
    renderFoot();
    toast(`${plural(failed, 'fichier n’a pas pu être envoyé', 'fichiers n’ont pas pu être envoyés')}. Réessaie.`, { error: true });
  }
}

// ======================================================================
// Import d'un dossier ou d'un .zip (voir import.js)
function startImport(source, ctxSegs = null) {
  const c = ctxSegs && ctxSegs.length ? classify(ctxSegs) : {};
  const wasOpen = !!S.upload;
  if (wasOpen) closeSheet();
  // Laisse la fenêtre d'ajout se fermer (retour d'historique) avant d'ouvrir l'import.
  setTimeout(() => openImport(source, { subject: c.subject || null }), wasOpen ? 120 : 0);
}

// ======================================================================
// Modification d'un fichier
// ======================================================================
function openEdit(f) {
  const c = classify(dirOf(f));
  const m = fmeta(f);
  const st = { ...c, lycee: m.lycee || '', year: m.year || '' };
  const ext = extOf(f.name);
  const s = openSheet(`
    <form id="edit-form">
      <div class="sheet-head"><h3>Modifier</h3><button type="button" class="icon-btn" data-close aria-label="Fermer">${I.x}</button></div>
      <div class="sheet-body">
        <label class="field"><span>Nom</span><span class="namebox"><input name="name" value="${esc(ext ? baseOf(f.name) : f.name)}" required autocomplete="off">${ext ? `<span class="up-ext">.${esc(ext)}</span>` : ''}</span></label>
        <div class="form-grid" id="ed-form"></div>
      </div>
      <div class="sheet-foot" id="ed-foot"></div>
    </form>`, { wide: true });
  let busy = false;
  const renderForm = () => { $('#ed-form', s).innerHTML = classFormHtml(st); };
  const renderFoot = () => {
    const dest = destSegs(st) || dirOf(f);
    $('#ed-foot', s).innerHTML = `<div class="dest">${I.folder}<span>${esc([APP.rootFolder, ...dest].join(' › '))}</span></div>
      <div class="btns"><button type="button" class="btn" data-close>Annuler</button><button class="btn primary" ${busy ? 'disabled' : ''}>${busy ? 'Enregistrement…' : 'Enregistrer'}</button></div>`;
  };
  bindClassForm($('#ed-form', s), st, () => { renderForm(); renderFoot(); });
  renderForm();
  renderFoot();
  $('#edit-form', s).addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    renderFoot();
    const name = cleanName(e.target.name.value) + (ext ? '.' + ext : '');
    const oldDir = dirOf(f);
    const newDir = destSegs(st) || oldDir;
    try {
      await attendre(null, 'Enregistrement…', async () => {
      if (!sameSegs(newDir, oldDir)) {
        const pid = await S.drive.ensureFolder(newDir);
        await S.drive.move(f.id, pid, name !== f.name ? name : undefined);
      } else if (name !== f.name) {
        await S.drive.rename(f.id, name);
      }
      prevenirMizan([...oldDir, f.name], [...newDir, name], false);
      await saveFileMeta([f.id], st);
      closeSheet();
      await sync();
      });
      toast('Modifications enregistrées');
    } catch (err) {
      busy = false;
      renderFoot();
      toast(err.message, { error: true });
    }
  });
}

// ======================================================================
// Miniatures (chargées à la demande, quand elles deviennent visibles)
// ======================================================================
let thumbActive = 0;
S.thumbQueue = [];
const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) { io.unobserve(en.target); S.thumbQueue.push(en.target.dataset.thumb); }
  pumpThumbs();
}, { rootMargin: '300px' }) : null;

function setThumb(el, url) {
  if (!url) return;
  el.style.backgroundImage = `url("${url}")`;
  el.classList.add('has-img');
}

function hydrateThumbs(root) {
  root.querySelectorAll('[data-thumb]').forEach((el) => {
    const id = el.dataset.thumb;
    if (S.thumbs.has(id)) setThumb(el, S.thumbs.get(id));
    else if (io) io.observe(el);
  });
}

function pumpThumbs() {
  while (thumbActive < 4 && S.thumbQueue.length) {
    const id = S.thumbQueue.shift();
    if (S.thumbs.has(id)) { document.querySelectorAll(`[data-thumb="${id}"]`).forEach((el) => setThumb(el, S.thumbs.get(id))); continue; }
    thumbActive++;
    S.drive.thumbnail(id)
      .then((u) => { S.thumbs.set(id, u); document.querySelectorAll(`[data-thumb="${id}"]`).forEach((el) => setThumb(el, u)); })
      .catch(() => S.thumbs.set(id, null))
      .finally(() => { thumbActive--; pumpThumbs(); });
  }
}

// ======================================================================
// Glisser-déposer, partage depuis Android, thème, mise à jour
// ======================================================================
function setupDragDrop() {
  const dz = $('#dropzone');
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; depth++; dz.hidden = false; });
  window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; if (--depth <= 0) { depth = 0; dz.hidden = true; } });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    dz.hidden = true;
    // Dossier glissé : import avec rangement automatique.
    const entries = [...(e.dataTransfer.items || [])].map((it) => it.webkitGetAsEntry?.()).filter(Boolean);
    if (entries.some((x) => x.isDirectory) && !S.upload?.busy) {
      const r = route();
      return startImport(readDropped(entries), r.name === 'browse' ? r.segs : null);
    }
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    if (S.upload && !S.upload.busy) S.upload.add(files);
    else if (!S.upload) { const r = route(); openUpload(files, r.name === 'browse' ? r.segs : null); }
  });
}

async function openSharedInbox() {
  try {
    const cache = await caches.open('share-inbox');
    const files = [];
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      const blob = await res.blob();
      const name = decodeURIComponent(res.headers.get('x-name') || 'Fichier');
      files.push(new File([blob], name, { type: blob.type }));
      await cache.delete(req);
    }
    if (files.length) openUpload(files);
  } catch (e) { console.error(e); }
}

function applyTheme() {
  const t = LS.get('theme', 'auto');
  if (t === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) {
          if (INTEGRE) { const f = () => { if (viewerOpen() || sheetOpen()) return setTimeout(f, 5000); try { w.postMessage('skip'); } catch {} }; f(); return; } // dans Mizan : pas une seconde annonce ; la nouvelle version prend sa place dès qu'aucun document n'est ouvert
          toast('Nouvelle version disponible', { action: 'Mettre à jour', ms: 15000, onAction: () => w.postMessage('skip') });
        }
      });
    });
  }).catch((e) => console.warn('SW', e));
  // Recharger seulement lors d'une mise à jour (pas à la toute première installation).
  let reloaded = !navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}

boot();
