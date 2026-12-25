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
  const parPage = new Map(), orphelins = [], ambigus = [];
  const sig = (i) => `${pages[i - 1] ?? '∅'}|${pages[i + 1] ?? '∅'}`;
  // 1. empreinte unique de part et d'autre : rattachement direct
  // 2. pages identiques : groupe de calques de même empreinte et mêmes voisins ↔ pages de même empreinte et mêmes voisins.
  //    Même nombre des deux côtés → rattachement dans l'ordre (rien n'a bougé dans ce groupe). Nombre différent
  //    (page identique insérée ou retirée au milieu d'une suite indiscernable) → AMBIGU : aucun rattachement arbitraire,
  //    les calques sont gardés intacts et signalés « à replacer ».
  const groupes = new Map();
  for (const c of calques) {
    const l = occ.get(c.empreinte) || [];
    if (!l.length) { orphelins.push(c); continue; }
    if (l.length === 1 && calques.filter((x) => x.empreinte === c.empreinte).length === 1) { parPage.set(l[0], c); continue; }
    const k = c.empreinte + '#' + (c.voisins ? `${c.voisins[0] ?? '∅'}|${c.voisins[1] ?? '∅'}` : '?');
    groupes.set(k, [...(groupes.get(k) || []), c]);
  }
  const reste = [];
  // passe 1 : voisins identiques des deux côtés
  for (const [k, g] of groupes) {
    const [empreinte, s0] = k.split('#');
    g.sort((a, b) => (a.rang || 0) - (b.rang || 0));
    if (s0 === '?') { // anciens calques sans voisins : ordre d'apparition, si la page existe encore à ce rang
      for (const c of g) { const i = occ.get(empreinte)[c.rang || 0]; if (i !== undefined && !parPage.has(i)) parPage.set(i, c); else orphelins.push(c); }
      continue;
    }
    const exactes = occ.get(empreinte).filter((i) => !parPage.has(i) && sig(i) === s0);
    if (exactes.length === g.length) g.forEach((c, n) => parPage.set(exactes[n], c)); else reste.push([empreinte, s0, g]);
  }
  // passe 2 : un seul voisin concordant (page insérée ou retirée juste à côté) — seulement si la correspondance est unique
  for (const [empreinte, s0, g] of reste) {
    const [av, ap] = s0.split('|'), libres = occ.get(empreinte).filter((i) => !parPage.has(i));
    const partielles = libres.filter((i) => (pages[i - 1] ?? '∅') === av || (pages[i + 1] ?? '∅') === ap);
    if (partielles.length === g.length) g.forEach((c, n) => parPage.set(partielles[n], c));
    else ambigus.push(...g); // indiscernable : signalé, jamais rattaché au hasard ; calques gardés intacts
  }
  return { parPage, orphelins, ambigus };
}

/** Pages où un calque sans place pourrait aller : celles qui lui ressemblent exactement, sinon toutes. */
export const candidates = (calque, pages) => { const l = pages.map((e, i) => [e, i]).filter(([e]) => e === calque.empreinte).map(([, i]) => i); return l.length ? l : pages.map((_, i) => i); };
/** Hamza montre la bonne page : le calque y va ; s'il y en avait déjà un, leurs traits se rejoignent. Rien n'est perdu. */
export function replacer(calques, calque, pages, i) {
  const la = reattribuer(calques.filter((c) => c !== calque), pages).parPage.get(i), pose = { empreinte: pages[i], rang: rangDe(pages, i), voisins: voisinsDe(pages, i) };
  if (!la) return calques.map((c) => (c === calque ? { ...c, ...pose } : c)); const ids = new Set(la.traits.map((t) => t.id)); return calques.filter((c) => c !== calque).map((c) => (c === la ? { ...c, ...pose, traits: [...c.traits, ...calque.traits.filter((t) => !ids.has(t.id))], supprimes: (c.supprimes || []).filter((x) => !calque.traits.some((t) => t.id === x)) } : c));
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
