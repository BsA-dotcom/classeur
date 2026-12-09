// Structure personnalisable du Classeur, partagée par l'app et le connecteur ChatGPT.
//
// Les matières et catégories prévues (config.js) ne sont qu'un modèle de départ : on peut les
// renommer ou les supprimer, et ajouter n'importe quel dossier où l'on veut. Les changements sont
// enregistrés dans donnees.json > settings.layout :
//   layout.subjects[idMatière]          = { name?, hidden? }
//   layout.cats[idMatière][idCatégorie]  = { name?, hidden? }
// Les matières ajoutées par l'utilisateur sont dans settings.extraSubjects.
// Règle d'affichage : un élément prévu s'affiche s'il n'est pas supprimé OU si son dossier existe.
// Ce module est sans dépendance au navigateur (il est aussi utilisé par le serveur du connecteur).

import { SUBJECTS, CATEGORIES } from './config.js';

const norm = (s) => String(s ?? '').replace(/[‘’ʼ]/g, "'").normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const same = (a, b) => norm(a) === norm(b);

const lay = (st) => {
  st.layout ||= {};
  st.layout.subjects ||= {};
  st.layout.cats ||= {};
  return st.layout;
};

// Matières prévues + ajoutées, avec leur nom actuel. `hidden` : supprimée par l'utilisateur.
export function subjectList(st = {}) {
  const L = st.layout || {};
  const base = SUBJECTS.map((s) => {
    const o = L.subjects?.[s.id] || {};
    const name = o.name || s.name;
    return { ...s, name, short: o.name ? o.name : s.short, abbr: o.name ? o.name.slice(0, 2) : s.abbr, hidden: !!o.hidden, builtin: true };
  });
  const extra = (st.extraSubjects || []).map((s) => ({ ...s, extra: true }));
  return [...base, ...extra];
}

// Catégories d'une matière, avec leur nom actuel dans cette matière.
export function catList(st = {}, sid) {
  const o = st.layout?.cats?.[sid] || {};
  return CATEGORIES.map((c) => ({ ...c, name: o[c.id]?.name || c.name, hidden: !!o[c.id]?.hidden }));
}

export function setSubjectName(st, s, name) {
  if (s.extra) {
    const x = (st.extraSubjects || []).find((e) => e.id === s.id);
    if (x) { x.name = name; x.short = name; x.abbr = name.slice(0, 2); }
    return;
  }
  const def = SUBJECTS.find((d) => d.id === s.id);
  const L = lay(st);
  const o = { ...(L.subjects[s.id] || {}) };
  delete o.hidden;
  if (def && same(def.name, name)) delete o.name; else o.name = name;
  if (Object.keys(o).length) L.subjects[s.id] = o; else delete L.subjects[s.id];
}

export function hideSubject(st, s) {
  if (s.extra) {
    st.extraSubjects = (st.extraSubjects || []).filter((e) => e.id !== s.id);
    if (st.layout?.cats) delete st.layout.cats[s.id];
    return;
  }
  const L = lay(st);
  L.subjects[s.id] = { ...(L.subjects[s.id] || {}), hidden: true };
}

export function showSubject(st, id) {
  const o = st.layout?.subjects?.[id];
  if (o) { delete o.hidden; if (!Object.keys(o).length) delete st.layout.subjects[id]; }
}

export function setCatName(st, sid, cid, name) {
  const def = CATEGORIES.find((c) => c.id === cid);
  const L = lay(st);
  const m = (L.cats[sid] ||= {});
  const o = { ...(m[cid] || {}) };
  delete o.hidden;
  if (def && same(def.name, name)) delete o.name; else o.name = name;
  if (Object.keys(o).length) m[cid] = o; else delete m[cid];
  if (!Object.keys(m).length) delete L.cats[sid];
}

export function hideCat(st, sid, cid) {
  const L = lay(st);
  const m = (L.cats[sid] ||= {});
  m[cid] = { ...(m[cid] || {}), hidden: true };
}

export function showCat(st, sid, cid) {
  const o = st.layout?.cats?.[sid]?.[cid];
  if (o) { delete o.hidden; if (!Object.keys(o).length) delete st.layout.cats[sid][cid]; }
}

// À appeler quand un dossier est renommé, déplacé (toSegs) ou supprimé (toSegs = null),
// pour que la structure suive : renommer « Physique » garde la couleur et les catégories ;
// supprimer « TP » le retire du tableau de la matière. Renvoie true si quelque chose a changé.
export function applyFolderChange(st, fromSegs, toSegs) {
  const subs = subjectList(st);
  if (fromSegs.length === 1) {
    const s = subs.find((x) => same(x.name, fromSegs[0]));
    if (!s) return false;
    if (toSegs && toSegs.length === 1) setSubjectName(st, s, toSegs[0]);
    else hideSubject(st, s);
    return true;
  }
  if (fromSegs.length === 2) {
    const s = subs.find((x) => same(x.name, fromSegs[0]));
    if (!s) return false;
    const c = catList(st, s.id).find((x) => same(x.name, fromSegs[1]));
    if (!c) return false;
    if (toSegs && toSegs.length === 2 && same(toSegs[0], fromSegs[0])) setCatName(st, s.id, c.id, toSegs[1]);
    else hideCat(st, s.id, c.id);
    return true;
  }
  return false;
}

// Garde les infos (lycée, année) attachées aux chemins quand un dossier ou fichier change de chemin.
export function movePathInfos(data, fromSegs, toSegs) {
  const ch = data.chemins;
  if (!ch || typeof ch !== 'object') return false;
  const from = fromSegs.join('/');
  const to = toSegs ? toSegs.join('/') : null;
  let changed = false;
  for (const k of Object.keys(ch)) {
    if (!(same(k, from) || norm(k).startsWith(norm(from) + '/'))) continue;
    if (to) ch[to + k.slice(from.length)] = ch[k];
    delete ch[k];
    changed = true;
  }
  return changed;
}
