// D01 · Annotations (prototype, désactivé par défaut) : logique pure.
// L'original n'est jamais modifié : les traits forment un calque à part, attaché à l'EMPREINTE de chaque page (jamais à
// son numéro). Après insertion, suppression, déplacement ou duplication de pages, chaque calque retrouve sa page ;
// deux pages identiques (même empreinte) sont départagées par leur ordre d'apparition. Un calque sans page reste
// « orphelin » (gardé, jamais perdu). Coordonnées relatives à la page (0–1) : justes à tout zoom et toute rotation d'affichage.

export const OUTILS = ['stylo', 'surligneur', 'ligne', 'fleche', 'rect', 'ellipse', 'texte'];
export const VERSIONS_GARDEES = 20;

/** Empreinte d'une page à partir de ce qui la caractérise (dimensions, texte, vignette quantifiée). */
export function empreintePage({ w, h, texte = '', vignette = [] }) {
  let x = 2166136261 >>> 0;
  const mix = (s) => { for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; } };
  mix(`${Math.round(w)}x${Math.round(h)}|`); mix(texte.replace(/\s+/g, ' ').trim()); mix('|' + vignette.map((v) => (v >> 5).toString(16)).join(''));
  return x.toString(36);
}

/**
 * Réattribue les calques aux pages actuelles.
 * calques : [{ empreinte, rang, traits }] (rang = k-ième occurrence de cette empreinte quand le calque a été posé)
 * pages : [empreinte] dans l'ordre actuel du PDF
 * → { parPage: Map(index 0-based → calque), orphelins: [calque] }
 */
export function reattribuer(calques, pages) {
  const occ = new Map(); // empreinte → [indices de pages]
  pages.forEach((e, i) => occ.set(e, [...(occ.get(e) || []), i]));
  const parPage = new Map(), orphelins = [];
  // pages identiques : départage par les pages voisines mémorisées (avant / après), puis par l'ordre d'apparition
  const score = (c, i) => (c.voisins ? (c.voisins[0] === (pages[i - 1] ?? null) ? 1 : 0) + (c.voisins[1] === (pages[i + 1] ?? null) ? 1 : 0) : 0);
  for (const c of calques) {
    const libres = (occ.get(c.empreinte) || []).filter((i) => !parPage.has(i));
    if (!libres.length) { orphelins.push(c); continue; }
    let i;
    if (libres.length === 1 && (occ.get(c.empreinte) || []).length === 1) i = libres[0];
    else {
      const best = Math.max(...libres.map((k) => score(c, k)));
      const candidats = libres.filter((k) => score(c, k) === best);
      i = best > 0 ? candidats[0] : (occ.get(c.empreinte)[c.rang || 0] !== undefined && !parPage.has(occ.get(c.empreinte)[c.rang || 0]) ? occ.get(c.empreinte)[c.rang || 0] : undefined);
    }
    if (i === undefined) orphelins.push(c); else parPage.set(i, c);
  }
  return { parPage, orphelins };
}

/** Voisins d'une page (empreintes avant / après), mémorisés dans le calque pour départager des pages identiques. */
export const voisinsDe = (pages, i) => [pages[i - 1] ?? null, pages[i + 1] ?? null];

/** Rang d'une page parmi les pages de même empreinte (0 pour la première). */
export const rangDe = (pages, i) => pages.slice(0, i).filter((e) => e === pages[i]).length;

/** Boîte englobante d'un trait (coordonnées 0–1). */
export function boite(t) {
  const xs = t.points.map((p) => p[0]), ys = t.points.map((p) => p[1]);
  const pad = t.type === 'texte' ? 0 : (t.epaisseur || 2) / 2000;
  return { x0: Math.min(...xs) - pad, y0: Math.min(...ys) - pad, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + (t.type === 'texte' ? (t.taille || 0.025) : pad) };
}

/** Trait sous le point (sélection) : le plus récent dont la boîte contient le point, à tolérance près. */
export function aPoint(traits, [x, y], tol = 0.015) {
  for (let i = traits.length - 1; i >= 0; i--) { const b = boite(traits[i]); if (x >= b.x0 - tol && x <= b.x1 + tol && y >= b.y0 - tol && y <= b.y1 + tol) return traits[i]; }
  return null;
}

/** Déplacer (dx, dy) et redimensionner (facteur autour du coin haut gauche) : renvoie un nouveau trait. */
export function transformer(t, { dx = 0, dy = 0, sx = 1, sy = 1 } = {}) {
  const x0 = Math.min(...t.points.map((p) => p[0])), y0 = Math.min(...t.points.map((p) => p[1])); // coin des points eux-mêmes
  return { ...t, points: t.points.map(([x, y]) => [x0 + (x - x0) * sx + dx, y0 + (y - y0) * sy + dy]), ...(t.type === 'texte' ? { taille: (t.taille || 0.025) * sy } : {}) };
}

/** Gomme : retire les traits touchés par le point. */
export const gommer = (traits, pt, tol = 0.02) => { const t = aPoint(traits, pt, tol); return t ? traits.filter((x) => x !== t) : traits; };

/**
 * Historique local d'édition (annuler / rétablir) sur l'état complet d'une page : simple et sûr.
 */
export function historique(initial) {
  const passe = [], futur = []; let etat = initial;
  return {
    get etat() { return etat; },
    faire(nouveau) { passe.push(etat); futur.length = 0; etat = nouveau; return etat; },
    annuler() { if (passe.length) { futur.push(etat); etat = passe.pop(); } return etat; },
    retablir() { if (futur.length) { passe.push(etat); etat = futur.pop(); } return etat; },
    get peutAnnuler() { return passe.length > 0; }, get peutRetablir() { return futur.length > 0; },
  };
}

/** Document d'annotations d'un fichier, avec versions précédentes restaurables (les plus récentes, au plus VERSIONS_GARDEES). */
export function enregistrer(doc, calques, maintenant = new Date().toISOString()) {
  const versions = [...(doc?.versions || []), ...(doc?.calques ? [{ le: doc.modifie || maintenant, calques: doc.calques }] : [])].slice(-VERSIONS_GARDEES);
  return { format: 1, calques, modifie: maintenant, versions };
}
export function restaurer(doc, i, maintenant) { const v = doc.versions?.[i]; if (!v) return doc; return enregistrer(doc, v.calques, maintenant); }

/**
 * Coordonnées affichées (0–1, origine en haut à gauche de la page telle qu'elle est vue) → points PDF de la page non pivotée
 * (origine en bas à gauche). W, H : MediaBox non pivotée ; rot : 0, 90, 180, 270 (sens horaire, comme /Rotate).
 */
export function versPdf([u, v], W, H, rot = 0) {
  switch (((rot % 360) + 360) % 360) {
    case 90: return [v * W, u * H];
    case 180: return [(1 - u) * W, v * H];
    case 270: return [(1 - v) * W, (1 - u) * H];
    default: return [u * W, (1 - v) * H];
  }
}

/** Fusion de deux états venus de deux appareils : union des traits, sauf ceux effacés d'un côté (pierres tombales). */
export function fusionnerCalques(a = [], b = []) {
  const cle = (c) => c.empreinte + '#' + (c.rang || 0), out = new Map();
  for (const c of [...a, ...b]) {
    const x = out.get(cle(c)) || { empreinte: c.empreinte, rang: c.rang || 0, traits: [], supprimes: [] };
    x.supprimes = [...new Set([...x.supprimes, ...(c.supprimes || [])])];
    const ids = new Set(x.traits.map((t) => t.id)); x.traits.push(...c.traits.filter((t) => !ids.has(t.id)));
    out.set(cle(c), x);
  }
  for (const x of out.values()) x.traits = x.traits.filter((t) => !x.supprimes.includes(t.id));
  return [...out.values()];
}
