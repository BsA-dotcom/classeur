// Import d'un dossier entier (ou d'un .zip) : chaque fichier est rangé automatiquement
// d'après son chemin (matière, catégorie, énoncé/corrigé), puis l'utilisateur vérifie
// l'aperçu par dossier, décoche ce qu'il ne veut pas, et envoie.
import { CATEGORIES, PARTS, subjectColor } from './config.js';
import { esc, fmtSize, plural, sameName, words, cleanName, cmpName } from './util.js';
import { I, toast, openSheet, closeSheet, choose } from './ui.js';

let D = null; // dépendances fournies par main.js
export function initImport(deps) { D = deps; }

const JUNK = /^(__macosx|\.ds_store|thumbs\.db|desktop\.ini|\._.*|~\$.*)$/i;
// Dossiers « fourre-tout » sans information de classement : on ne les recrée pas.
const GENERIC = new Set(['document', 'documents', 'fichiers', 'fichier', 'files', 'divers', 'nouveau dossier', 'new folder', 'pdf', 'pdfs']);
const CHAPTER = /^(ch|chap|chapitre|chapter|lecon|partie|seq|sequence) ?\d+\b/;
const PART_ONLY = /^(enonces?|sujets?|corriges?|corrections?|solutions?)$/;
const CORR = /\b(corriges?|corrigee?s?|corrections?|corr|solutions?|indications?|elements de correction)\b/;

// ---------- Lecture des sources ----------

// Fichier .zip lu directement dans le navigateur (DecompressionStream), sans bibliothèque.
const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
function decodeName(bytes, utf8) {
  if (utf8) return new TextDecoder().decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {}
  let s = '';
  for (const b of bytes) s += b < 128 ? String.fromCharCode(b) : CP437[b - 128];
  return s;
}

export async function readZip(file) {
  const size = file.size;
  const tailLen = Math.min(size, 65536 + 22);
  const tail = new DataView(await file.slice(size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Fichier .zip illisible');
  const count = tail.getUint16(eocd + 10, true);
  const cdSize = tail.getUint32(eocd + 12, true);
  const cdOff = tail.getUint32(eocd + 16, true);
  if (cdOff === 0xffffffff) throw new Error('Archive .zip trop volumineuse (format ZIP64 non pris en charge)');
  const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const out = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (cd.getUint32(p, true) !== 0x02014b50) break;
    const flags = cd.getUint16(p + 8, true);
    const method = cd.getUint16(p + 10, true);
    const csize = cd.getUint32(p + 20, true);
    const usize = cd.getUint32(p + 24, true);
    const nlen = cd.getUint16(p + 28, true);
    const elen = cd.getUint16(p + 30, true);
    const clen = cd.getUint16(p + 32, true);
    const lho = cd.getUint32(p + 42, true);
    const name = decodeName(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen), flags & 0x800).normalize('NFC');
    p += 46 + nlen + elen + clen;
    if (name.endsWith('/') || flags & 1) continue; // dossier, ou fichier chiffré
    out.push({
      path: name, size: usize,
      blob: async () => {
        const h = new DataView(await file.slice(lho, lho + 30).arrayBuffer());
        const start = lho + 30 + h.getUint16(26, true) + h.getUint16(28, true);
        const raw = file.slice(start, start + csize);
        if (method === 0) return raw;
        if (method !== 8) throw new Error('Compression non prise en charge');
        return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      },
    });
  }
  return out;
}

// Dossier glissé-déposé (API « entries » du navigateur).
export async function readDropped(items) {
  const out = [];
  const walk = async (entry, prefix) => {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      out.push({ path: prefix + file.name, size: file.size, blob: async () => file });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e, prefix + entry.name + '/');
      }
    }
  };
  for (const e of items) await walk(e, '');
  return out;
}

// Fichiers venant d'un <input webkitdirectory>.
export const fromDirInput = (files) => files.map((f) => ({ path: f.webkitRelativePath || f.name, size: f.size, blob: async () => f }));

export const isZip = (f) => /\.zip$/i.test(f.name) || f.type === 'application/zip' || f.type === 'application/x-zip-compressed';

// ---------- Classement automatique ----------

export function analyze(dirs, name, fallbackSubject, forced) {
  const subjects = D.S.cfg.subjects;
  const r = { subject: null, category: null, part: null, sub: [] };
  const used = new Set();
  // Matière : un dossier qui porte son nom, sinon un mot-clé dans le chemin ou le nom.
  let si = dirs.findIndex((d) => subjects.some((s) => sameName(s.name, d) || sameName(s.short, d)));
  if (si >= 0) r.subject = subjects.find((s) => sameName(s.name, dirs[si]) || sameName(s.short, dirs[si])).id;
  else {
    for (let i = 0; i < dirs.length && !r.subject; i++) {
      const w = ' ' + words(dirs[i]) + ' ';
      const s = subjects.find((x) => x.match && new RegExp(x.match).test(w));
      if (s) { r.subject = s.id; si = i; }
    }
  }
  if (si >= 0) used.add(si);
  if (!r.subject) r.subject = D.guess(name).subject || fallbackSubject || null;

  // Catégorie : premier dossier (après la matière) qui en désigne une.
  if (forced) r.category = forced;
  else {
    for (let i = si + 1; i < dirs.length && !r.category; i++) {
      if (CHAPTER.test(words(dirs[i]))) continue; // « Ch. 3 Suites » : un chapitre, pas une catégorie
      const w = ' ' + words(dirs[i]) + ' ';
      const c = (r.subject ? D.cats(r.subject) : CATEGORIES).find((x) => sameName(x.name, dirs[i])) || CATEGORIES.find((x) => sameName(x.name, dirs[i]) || (x.match && new RegExp(x.match).test(w)));
      if (c) { r.category = c.id; used.add(i); }
    }
    if (!r.category) r.category = D.guess(name).category || 'autres';
  }
  const c = CATEGORIES.find((x) => x.id === r.category);
  if (c.split) {
    const hay = ' ' + [...dirs.slice(si + 1), name].map(words).join(' ') + ' ';
    r.part = CORR.test(hay) ? 'corriges' : 'enonces';
  }
  // Le reste du chemin devient des sous-dossiers (sauf dossiers sans information).
  r.sub = dirs.filter((d, i) => !used.has(i) && i > si && !GENERIC.has(words(d)) && !PART_ONLY.test(words(d)));
  return r;
}

function destOf(r) {
  const s = D.subj(r.subject);
  if (!s) return null;
  const c = D.cat(r.category, r.subject);
  const out = [s.name, c.name];
  if (c.split) out.push(PARTS.find((p) => p.id === (r.part || 'enonces')).name);
  return [...out, ...r.sub.map(cleanName)];
}

// ---------- Fenêtre d'import ----------

export async function openImport(sourcePromise, ctx = {}) {
  const S = D.S;
  const s = openSheet(`
    <div class="sheet-head"><h3>Importer un dossier</h3><button class="icon-btn" data-close aria-label="Fermer">${I.x}</button></div>
    <div class="sheet-body" id="im-body"><div class="vstate"><div class="vspin"></div><span>Lecture du dossier…</span></div></div>
    <div class="sheet-foot" id="im-foot"></div>`, { wide: true });

  let entries;
  try { entries = await sourcePromise; } catch (e) {
    s.querySelector('#im-body').innerHTML = `<p class="err">${esc(e.message)}</p>`;
    return;
  }
  entries = entries.filter((e) => !e.path.split('/').some((seg) => JUNK.test(seg)) && e.size > 0);
  if (!entries.length) { s.querySelector('#im-body').innerHTML = '<p class="muted">Aucun fichier trouvé.</p>'; return; }

  // Groupes : sous-dossiers du dossier racine commun (ex. « DL - Énoncé », « Cours »…).
  const split = entries.map((e) => e.path.split('/').filter(Boolean));
  const common = split.every((p) => p.length > 1 && sameName(p[0], split[0][0])) ? 1 : 0;
  const rootName = common ? split[0][0] : '';
  const groups = new Map();
  entries.forEach((e, i) => {
    const p = split[i];
    const key = p.length - common > 1 ? p[common] : '';
    if (!groups.has(key)) groups.set(key, { key, items: [], on: true, forced: null });
    groups.get(key).items.push({ e, dirs: p.slice(0, -1), name: cleanName(p[p.length - 1]) });
  });
  const list = [...groups.values()].sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : cmpName(a.key, b.key)));
  const st = { fallback: ctx.subject || null, busy: false, done: 0, failed: 0, skipped: 0 };

  const compute = () => {
    for (const g of list) for (const it of g.items) {
      it.r = analyze(it.dirs, it.name, st.fallback, g.forced);
      it.dest = destOf(it.r);
    }
  };
  const needsSubject = () => list.some((g) => g.on && g.items.some((it) => !it.dest));
  const summary = (g) => {
    const m = new Map();
    for (const it of g.items) {
      const d = it.dest ? it.dest.slice(0, D.cat(it.r.category).split ? 3 : 2) : null;
      const k = d ? d.join(' › ') : '?';
      m.set(k, (m.get(k) || 0) + 1);
    }
    return [...m.entries()];
  };
  const subjectDot = (g) => {
    const s0 = D.subj(g.items[0].r.subject);
    return s0 ? `<i class="dot" style="--c:${subjectColor(s0)}"${s0.color === 'paper' ? ' data-tint="paper"' : ''}></i>` : '';
  };

  const render = () => {
    compute();
    const body = s.querySelector('#im-body');
    const sel = list.filter((g) => g.on);
    const nFiles = sel.reduce((a, g) => a + g.items.length, 0);
    const size = sel.reduce((a, g) => a + g.items.reduce((b, it) => b + it.e.size, 0), 0);
    body.innerHTML = `
      <p class="muted small im-intro">${rootName ? `<b>${esc(rootName)}</b> · ` : ''}${plural(entries.length, 'fichier', 'fichiers')}. Chaque fichier est rangé automatiquement d'après son dossier et son nom. Décoche ce que tu ne veux pas importer.</p>
      ${needsSubject() || st.fallback ? `<div class="frow"><div class="flabel">Matière si non reconnue</div><div class="chips">${S.cfg.subjects.map((x) => `<button type="button" class="chip${st.fallback === x.id ? ' on' : ''}" data-fb="${x.id}"><i class="dot" style="--c:${subjectColor(x)}"${x.color === 'paper' ? ' data-tint="paper"' : ''}></i>${esc(x.short)}</button>`).join('')}</div></div>` : ''}
      <ul class="im-list">${list.map((g, gi) => `
        <li class="im-group${g.on ? '' : ' off'}">
          <label class="im-check"><input type="checkbox" data-g="${gi}" ${g.on ? 'checked' : ''} ${st.busy ? 'disabled' : ''}>
            <span class="im-name">${I.folder}<b>${esc(g.key || 'Fichiers à la racine')}</b><span class="muted small">${plural(g.items.length, 'fichier', 'fichiers')}</span></span></label>
          <div class="im-dest">${summary(g).map(([k, n]) => `<span>${subjectDot(g)}${k === '?' ? '<span class="err">Matière à choisir</span>' : esc(k)}${summary(g).length > 1 ? ` <span class="muted">(${n})</span>` : ''}</span>`).join('')}</div>
          <button type="button" class="pickbtn im-cat${g.forced ? ' on' : ''}" data-cat="${gi}" ${g.on && !st.busy ? '' : 'disabled'} aria-haspopup="listbox">
            <span>${g.forced ? esc(CATEGORIES.find((c) => c.id === g.forced).name) : 'Catégorie : auto'}</span>${I.down}</button>
        </li>`).join('')}</ul>`;
    const ready = nFiles && !needsSubject();
    s.querySelector('#im-foot').innerHTML = st.busy || st.done
      ? `<div class="dest"><span class="bar wide"><i style="width:${Math.round((st.done + st.failed + st.skipped) / Math.max(1, st.total) * 100)}%"></i></span><span>${st.done + st.skipped} / ${st.total}${st.failed ? ` · <span class="err">${st.failed} échec(s)</span>` : ''}</span></div>
         <div class="btns"><button type="button" class="btn" data-close>${st.busy ? 'Masquer' : 'Fermer'}</button>${!st.busy && st.failed ? '<button type="button" class="btn primary" data-im="send">Réessayer</button>' : ''}</div>`
      : `<div class="dest"><span>${plural(nFiles, 'fichier', 'fichiers')} · ${fmtSize(size)}</span></div>
         <div class="btns"><button type="button" class="btn" data-close>Annuler</button>
         <button type="button" class="btn primary" data-im="send" ${ready ? '' : 'disabled'}>Importer</button></div>`;
  };

  s.addEventListener('change', (e) => {
    const g = e.target.dataset.g;
    if (g != null) { list[+g].on = e.target.checked; render(); }
  });
  s.addEventListener('click', (e) => {
    const fb = e.target.closest('[data-fb]');
    if (fb && !st.busy) { st.fallback = st.fallback === fb.dataset.fb ? null : fb.dataset.fb; render(); }
    if (e.target.closest('[data-im="send"]')) send();
    const cb = e.target.closest('[data-cat]');
    if (cb && !st.busy) {
      const g = list[+cb.dataset.cat];
      choose({
        title: 'Catégorie pour « ' + (g.key || 'Fichiers à la racine') + ' »', anchor: cb, value: g.forced || '',
        options: [{ v: '', l: 'Automatique', hint: "D’après le nom des dossiers et fichiers" }, ...CATEGORIES.map((c) => ({ v: c.id, l: c.name, hint: c.long }))],
      }).then((v) => { if (v !== undefined) { g.forced = v || null; render(); } });
    }
  });

  async function send() {
    if (st.busy) return;
    compute();
    const todo = list.filter((g) => g.on).flatMap((g) => g.items).filter((it) => it.dest && it.status !== 'done');
    if (!todo.length) return;
    st.busy = true; st.total = todo.length + st.done + st.skipped; st.failed = 0;
    render();
    try {
      // Dossiers créés un par un d'abord (évite les conflits), puis envoi en parallèle.
      const dirs = [...new Map(todo.map((it) => [it.dest.join('/'), it.dest])).values()];
      for (const d of dirs) await S.drive.ensureFolder(d);
      let i = 0;
      const worker = async () => {
        while (i < todo.length) {
          const it = todo[i++];
          try {
            const existing = S.tree.get(S.tree.idAt([...it.dest, it.name]) || '');
            if (existing && !existing.folder && existing.size === it.e.size) { it.status = 'done'; st.skipped++; }
            else { await S.drive.upload(it.dest, it.name, await it.e.blob()); it.status = 'done'; st.done++; }
          } catch (err) { it.status = 'error'; it.err = err.message; st.failed++; }
          if (s.isConnected) render();
        }
      };
      await Promise.all([worker(), worker(), worker()]);
    } catch (err) {
      toast(err.message, { error: true });
    }
    st.busy = false;
    await D.sync();
    if (s.isConnected) render();
    const msg = `${plural(st.done, 'fichier importé', 'fichiers importés')}` + (st.skipped ? ` (${st.skipped} déjà présents)` : '');
    if (!st.failed) {
      if (s.isConnected) closeSheet();
      toast(msg, { action: 'Voir', onAction: () => { const h = D.hrefFor(todo[0].dest.slice(0, 1)); if (document.documentElement.classList.contains('integre')) location.replace(new URL(h, location.href).href); else location.hash = h; } });
    } else toast(`${msg}. ${plural(st.failed, 'échec', 'échecs')} : réessaie.`, { error: true });
  }

  render();
}
