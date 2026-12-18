import { esc, extOf, fmtSize, kindLabel, kindOf } from './util.js';
import { I, sheetOpen } from './ui.js';
import { OFFICE } from './offline.js';

// Visionneuse intégrée : les fichiers s'ouvrent dans Classeur, sans passer par OneDrive.
// PDF : bibliothèque PDF.js de Mozilla (vendor/pdfjs), chargée seulement au premier PDF ouvert.
// Word / PowerPoint / Excel : OneDrive les convertit en PDF, puis affichage comme un PDF.

const BASE = new URL('../vendor/pdfjs/', import.meta.url).href;
const TEXT = ['txt', 'md', 'tex', 'py', 'c', 'cpp', 'h', 'java', 'ml', 'sql', 'js', 'html', 'css', 'sh', 'csv', 'json', 'log'];
const IMAGE = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif'];
const VIDEO = ['mp4', 'webm', 'mov', 'm4v'];
const AUDIO = ['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac'];

let pdfjsP = null;
function pdfjs() {
  if (!pdfjsP) {
    pdfjsP = import('../vendor/pdfjs/pdf.min.mjs').then((m) => {
      m.GlobalWorkerOptions.workerSrc = BASE + 'pdf.worker.min.mjs';
      return m;
    }).catch((e) => { pdfjsP = null; throw e; });
  }
  return pdfjsP;
}

// Petit cache mémoire des derniers fichiers ouverts (réouverture instantanée).
const cache = new Map();
function remember(key, blob) {
  cache.delete(key);
  cache.set(key, blob);
  while (cache.size > 6) cache.delete(cache.keys().next().value);
}

let cur = null; // { el, f, cleanup[] , token }

export const viewerOpen = () => !!cur;
export const viewerFileId = () => cur?.f.id;

export function closeViewer() {
  if (!cur) return;
  const c = cur;
  cur = null;
  for (const fn of c.cleanup) { try { fn(); } catch {} }
  c.el.remove();
  document.body.classList.remove('viewing');
}

/**
 * ctx : { drive, offline, place(f), onMenu(f), onDownload(f), onClose() }
 */
export function showViewer(f, ctx) {
  closeViewer();
  const e = extOf(f.name);
  const el = document.createElement('div');
  el.className = 'viewer';
  el.innerHTML = `
    <header class="vbar">
      <button class="icon-btn" data-v="close" aria-label="Fermer">${I.left}</button>
      <div class="vtitle"><b>${esc(f.name)}</b><span>${esc(ctx.place(f))} · ${fmtSize(f.size)}</span></div>
      <div class="vzoom" hidden>
        <button class="icon-btn" data-v="out" aria-label="Dézoomer">${I.minus}</button>
        <button class="vzoom-val" data-v="fit" title="Ajuster à la largeur">100 %</button>
        <button class="icon-btn" data-v="in" aria-label="Zoomer">${I.plus}</button>
      </div>
      ${ctx.onRecent ? `<button class="icon-btn" data-v="recent" title="Ouverts récemment" aria-label="Ouverts récemment">${I.clock}</button>` : ''}
      ${ctx.onPrint ? `<button class="icon-btn" data-v="print" title="Imprimer" aria-label="Imprimer">${I.print}</button>` : ''}
      <button class="icon-btn" data-v="download" title="Télécharger" aria-label="Télécharger">${I.download}</button>
      <button class="icon-btn" data-v="menu" title="Plus d'actions" aria-label="Plus d'actions">${I.more}</button>
    </header>
    <div class="vbody"><div class="vstate"><div class="vspin"></div><span>Chargement…</span></div></div>`;
  document.body.appendChild(el);
  document.body.classList.add('viewing');
  const token = {};
  cur = { el, f, cleanup: [], token, ctx };
  const alive = () => cur && cur.token === token;

  el.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-v]');
    if (!b) return;
    const v = b.dataset.v;
    if (v === 'close') ctx.onClose();
    if (v === 'download') ctx.onDownload(f);
    if (v === 'print') ctx.onPrint(f);
    if (v === 'menu') ctx.onMenu(f);
    if (v === 'recent') ctx.onRecent(b);
  });
  const onKey = (ev) => { if (ev.key === 'Escape' && !sheetOpen() && !document.querySelector('.picker')) ctx.onClose(); };
  document.addEventListener('keydown', onKey, true); // avant la fermeture des fenêtres
  cur.cleanup.push(() => document.removeEventListener('keydown', onKey, true));

  const body = el.querySelector('.vbody');
  const setState = (html) => { if (alive()) body.innerHTML = `<div class="vstate">${html}</div>`; };
  const progress = (p, label = 'Chargement') => {
    const s = body.querySelector('.vstate span');
    if (s) s.textContent = p == null ? `${label}…` : `${label}… ${Math.round(p * 100)} %`;
  };
  const fallback = (msg) => setState(`
    <div class="vfile k-${kindOf(f.name)}">${esc(kindLabel(f.name))}</div>
    <p>${esc(msg)}</p>
    <div class="btns"><button class="btn primary" data-v="download">${I.download}<span>Télécharger</span></button>
    ${f.webUrl && !ctx.drive.demo ? `<a class="btn" href="${esc(f.webUrl)}" target="_blank" rel="noopener">${I.open}<span>Ouvrir dans OneDrive</span></a>` : ''}</div>`);

  const getBlob = async (format) => {
    const key = f.id + '|' + (f.mtime || '') + '|' + (format || '');
    if (cache.has(key)) return cache.get(key);
    // Copie gardée sur l'appareil (hors ligne), sinon OneDrive.
    let b = await ctx.offline?.get(f, format || null);
    if (!b) {
      b = await ctx.drive.blob(f.id, format, (p) => alive() && progress(p, format ? 'Conversion' : 'Chargement'));
      if (b) ctx.offline?.put(f, format || null, b);
    }
    if (b) remember(key, b);
    return b;
  };

  (async () => {
    try {
      if (e === 'pdf' || OFFICE.includes(e)) {
        const blob = await getBlob(e === 'pdf' ? null : 'pdf');
        if (!alive()) return;
        if (!blob) return fallback('Fichier de démonstration : pas de contenu à afficher.');
        progress(null, 'Ouverture');
        await renderPdf(blob, body, el, alive, cur.cleanup);
      } else if (IMAGE.includes(e) || e === 'heic' || e === 'heif') {
        const blob = e === 'heic' || e === 'heif' ? null : await getBlob();
        let url = blob ? URL.createObjectURL(blob) : await ctx.drive.thumbnail(f.id, 'large');
        if (!alive()) return;
        if (!url) return fallback('Aperçu indisponible pour cette image.');
        if (blob) cur.cleanup.push(() => URL.revokeObjectURL(url));
        body.innerHTML = `<div class="vimg-wrap"><img class="vimg" src="${esc(url)}" alt="${esc(f.name)}"></div>`;
        const img = body.querySelector('.vimg');
        img.addEventListener('click', () => img.classList.toggle('full'));
      } else if (VIDEO.includes(e) || AUDIO.includes(e)) {
        const kept = await ctx.offline?.get(f, null);
        const url = kept ? URL.createObjectURL(kept) : await ctx.drive.downloadUrl(f.id);
        if (kept) cur.cleanup.push(() => URL.revokeObjectURL(url));
        if (!alive()) return;
        if (!url) return fallback('Fichier de démonstration : pas de contenu à afficher.');
        const tag = VIDEO.includes(e) ? 'video' : 'audio';
        body.innerHTML = `<div class="vmedia"><${tag} src="${esc(url)}" controls autoplay playsinline></${tag}></div>`;
      } else if (TEXT.includes(e) || e === 'ipynb') {
        if (f.size > 3 * 1024 * 1024) return fallback('Fichier texte trop volumineux pour l’aperçu.');
        const blob = await getBlob();
        if (!alive()) return;
        if (!blob) return fallback('Fichier de démonstration : pas de contenu à afficher.');
        const txt = await blob.text();
        body.innerHTML = e === 'ipynb' ? notebookHtml(txt) : `<pre class="vtext">${esc(txt)}</pre>`;
      } else {
        fallback('Ce type de fichier ne peut pas être affiché dans l’app.');
      }
    } catch (err) {
      console.error(err);
      if (!alive()) return;
      if (err?.offline || !navigator.onLine) return fallback('Ce fichier n’est pas encore sur cet appareil. Ouvre-le une fois avec internet, ou rends son dossier « Disponible hors ligne ».');
      fallback(OFFICE.includes(e) ? 'Conversion impossible pour ce document.' : 'Impossible d’afficher ce fichier.');
    }
  })();
}

function notebookHtml(txt) {
  try {
    const nb = JSON.parse(txt);
    const cells = (nb.cells || []).map((c) => {
      const src = Array.isArray(c.source) ? c.source.join('') : String(c.source || '');
      return c.cell_type === 'code'
        ? `<pre class="vtext code">${esc(src)}</pre>`
        : `<div class="vnote">${esc(src).replace(/\n/g, '<br>')}</div>`;
    }).join('');
    return `<div class="vnb">${cells || '<p class="muted">Carnet vide.</p>'}</div>`;
  } catch {
    return `<pre class="vtext">${esc(txt)}</pre>`;
  }
}

// ---------- PDF ----------
async function renderPdf(blob, body, el, alive, cleanup) {
  const lib = await pdfjs();
  const task = lib.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    cMapUrl: BASE + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: BASE + 'standard_fonts/',
    wasmUrl: BASE + 'wasm/', iccUrl: BASE + 'iccs/',
    isEvalSupported: false,
  });
  cleanup.push(() => task.destroy());
  const doc = await task.promise;
  if (!alive()) return;

  const first = await doc.getPage(1);
  const base = first.getViewport({ scale: 1 });
  const sizes = new Map([[1, { w: base.width, h: base.height }]]);
  let zoom = 1;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  body.innerHTML = `<div class="vpages"></div><div class="vpageno"></div>`;
  const wrap = body.querySelector('.vpages');
  const pageno = body.querySelector('.vpageno');
  const zoomBox = el.querySelector('.vzoom');
  const zoomVal = el.querySelector('.vzoom-val');
  zoomBox.hidden = false;

  // « 100 % » = largeur de l'écran sur téléphone, page de lecture confortable (900 px max) sur PC.
  const fitScale = () => Math.max(0.2, Math.min(900, body.clientWidth - (body.clientWidth < 700 ? 12 : 48)) / base.width);
  const scale = () => Math.min(fitScale() * zoom, 6);

  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const d = document.createElement('div');
    d.className = 'vpage';
    d.dataset.n = i;
    wrap.appendChild(d);
    pages.push(d);
  }

  const rendered = new Map(); // n -> { canvas, task }
  const layout = () => {
    const s = scale();
    for (const d of pages) {
      const sz = sizes.get(+d.dataset.n) || sizes.get(1);
      d.style.width = Math.floor(sz.w * s) + 'px';
      d.style.height = Math.floor(sz.h * s) + 'px';
    }
    zoomVal.textContent = Math.round(zoom * 100) + ' %';
  };

  const unrender = (n) => {
    const r = rendered.get(n);
    if (!r) return;
    r.task?.cancel();
    r.canvas.width = 0; r.canvas.height = 0;
    r.canvas.remove();
    rendered.delete(n);
  };

  const renderPage = async (n) => {
    if (rendered.has(n) || !alive()) return;
    const canvas = document.createElement('canvas');
    const entry = { canvas, task: null };
    rendered.set(n, entry);
    try {
      const page = n === 1 ? first : await doc.getPage(n);
      const vp1 = page.getViewport({ scale: 1 });
      if (!sizes.has(n)) { sizes.set(n, { w: vp1.width, h: vp1.height }); layout(); }
      const s = scale();
      const vp = page.getViewport({ scale: s * dpr });
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      entry.task = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp });
      await entry.task.promise;
      if (rendered.get(n) === entry) pages[n - 1].appendChild(canvas);
    } catch (e) {
      if (e?.name !== 'RenderingCancelledException') console.warn(e);
      if (rendered.get(n) === entry) rendered.delete(n);
    }
    // Limite mémoire : on libère les pages éloignées.
    if (rendered.size > 10) {
      const far = [...rendered.keys()].sort((a, b) => Math.abs(b - current) - Math.abs(a - current));
      for (const k of far.slice(0, rendered.size - 10)) unrender(k);
    }
  };

  let current = 1;
  const visible = new Set();
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      const n = +en.target.dataset.n;
      if (en.isIntersecting) { visible.add(n); renderPage(n); } else visible.delete(n);
    }
  }, { root: body, rootMargin: '800px 0px' });
  pages.forEach((d) => io.observe(d));
  cleanup.push(() => io.disconnect());
  // D01 · annotations (prototype, désactivé par défaut)
  let annot = null;
  if (localStorage.getItem('classeur.annoter') === '1' && cur?.ctx?.drive) {
    import('./annotations.js').then((m) => { if (alive()) annot = m.brancherAnnotations({ doc, pages, body, el, f: cur.f, drive: cur.ctx.drive, cleanup, dossier: cur.ctx.dossier || [], rafraichir: cur.ctx.rafraichir || (() => {}) }); }).catch((e) => console.warn(e));
  }
  // Reprendre à la page laissée (gardée par fichier, même après fermeture de l'app ou hors connexion)
  const fid = cur?.f.id, PAGES = 'classeur.pages';
  const lirePages = () => { try { return JSON.parse(localStorage.getItem(PAGES)) || {}; } catch { return {}; } };
  const reprise = fid ? Number(lirePages()[fid]?.p) || 1 : 1;
  const retenir = (n) => { if (!fid) return; const t = lirePages(); if (n > 1) t[fid] = { p: n, t: Date.now() }; else delete t[fid];
    const cles = Object.keys(t).sort((x, y) => t[y].t - t[x].t); for (const k of cles.slice(300)) delete t[k]; // 300 fichiers au plus
    try { localStorage.setItem(PAGES, JSON.stringify(t)); } catch {} };

  const onScroll = () => {
    const top = body.scrollTop + body.clientHeight / 3;
    let n = 1;
    for (const d of pages) { if (d.offsetTop <= top) n = +d.dataset.n; else break; }
    current = n;
    pageno.textContent = `${n} / ${doc.numPages}`;
    pageno.classList.add('show');
    clearTimeout(onScroll.t);
    onScroll.t = setTimeout(() => { pageno.classList.remove('show'); retenir(current); }, 1200);
  };
  body.addEventListener('scroll', onScroll, { passive: true });
  cleanup.push(() => retenir(current));

  const setZoom = (z) => {
    const ratio = body.scrollTop / Math.max(1, body.scrollHeight);
    zoom = Math.min(4, Math.max(0.5, z));
    for (const k of [...rendered.keys()]) unrender(k);
    layout();
    body.scrollTop = ratio * body.scrollHeight;
    // Le zoom vide les pages : on redemande le rendu de celles qui sont à l'écran.
    pages.forEach((d) => { io.unobserve(d); io.observe(d); });
  };
  const onZoomClick = (ev) => {
    const v = ev.target.closest('[data-v]')?.dataset.v;
    if (v === 'in') setZoom(zoom * 1.25);
    if (v === 'out') setZoom(zoom / 1.25);
    if (v === 'fit') setZoom(1);
  };
  zoomBox.addEventListener('click', onZoomClick);
  const onWheel = (ev) => {
    if (!ev.ctrlKey) return;
    ev.preventDefault();
    setZoom(zoom * (ev.deltaY < 0 ? 1.1 : 1 / 1.1));
  };
  body.addEventListener('wheel', onWheel, { passive: false });

  let rw = body.clientWidth;
  const ro = new ResizeObserver(() => {
    if (Math.abs(body.clientWidth - rw) < 8) return;
    rw = body.clientWidth;
    setZoom(zoom);
  });
  ro.observe(body);
  cleanup.push(() => ro.disconnect());

  layout();
  if (reprise > 1) { const d = pages[reprise - 1]; if (d) { body.scrollTop = d.offsetTop - 8; requestAnimationFrame(() => { body.scrollTop = d.offsetTop - 8; }); } }
  onScroll();
}
