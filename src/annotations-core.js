// D01 · Annotations : logique pure.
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

// r : hauteur de la page divisée par sa largeur. Les points vont de 0 à 1 dans les deux sens ; les distances se comptent en largeurs de page.
const pageR = 1.414;
/** Lignes, taille et largeur d'un texte posé sur la page. */
export const lignesDe = (t) => String(t.texte || '').split('\n');
const largeurTexte = (t) => t.larg || Math.max(1, ...lignesDe(t).map((l) => l.length)) * (t.taille || 0.025) * 0.52;
/** Boîte englobante d'un trait (coordonnées 0–1). */
export function boite(t, r = 1) {
  const xs = t.points.map((p) => p[0]), ys = t.points.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys);
  if (t.type === 'texte') return { x0, y0, x1: x0 + largeurTexte(t), y1: y0 + (t.taille || 0.025) * 1.25 * lignesDe(t).length / r };
  const pad = (t.epaisseur || 2) / 2000;
  return { x0: x0 - pad, y0: y0 - pad / r, x1: Math.max(...xs) + pad, y1: Math.max(...ys) + pad / r };
}
/** Boîte de plusieurs traits. */
export const boiteGroupe = (l, r = 1) => l.map((t) => boite(t, r)).reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }));

/** Le trait tel qu'il est dessiné, en points : de quoi savoir si on le touche vraiment (et non sa boîte). */
export function contour(t) {
  const a = t.points[0], b = t.points[t.points.length - 1];
  if (t.type === 'rect') return [a, [b[0], a[1]], b, [a[0], b[1]], a];
  if (t.type === 'ellipse') { const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, rx = Math.abs(b[0] - a[0]) / 2, ry = Math.abs(b[1] - a[1]) / 2; return Array.from({ length: 33 }, (_, k) => [cx + rx * Math.cos(k * Math.PI / 16), cy + ry * Math.sin(k * Math.PI / 16)]); }
  return t.type === 'ligne' || t.type === 'fleche' ? [a, b] : t.points;
}
const auSegment = ([x, y], a, b, r) => { const dx = b[0] - a[0], dy = (b[1] - a[1]) * r, px = x - a[0], py = (y - a[1]) * r, l = dx * dx + dy * dy, k = l ? Math.max(0, Math.min(1, (px * dx + py * dy) / l)) : 0; return Math.hypot(px - k * dx, py - k * dy); };
/** Le point est-il sur ce trait, à tol près ? */
export function touche(t, p, tol = 0.012, r = pageR) {
  if (t.type === 'texte') { const b = boite(t, r); return p[0] >= b.x0 - tol && p[0] <= b.x1 + tol && p[1] >= b.y0 - tol / r && p[1] <= b.y1 + tol / r; }
  const l = contour(t), m = tol + (t.epaisseur || 2) / 2000 * (t.type === 'surligneur' ? 5 : 1);
  if (l.length === 1) return auSegment(p, l[0], l[0], r) <= m;
  for (let k = 1; k < l.length; k++) if (auSegment(p, l[k - 1], l[k], r) <= m) return true;
  return false;
}
/** Trait sous le point : d'abord celui dont on touche la ligne (le plus récent), sinon la forme ou le texte dont on touche l'intérieur. */
export function aPoint(traits, p, tol = 0.015, r = pageR) {
  for (let i = traits.length - 1; i >= 0; i--) if (touche(traits[i], p, tol, r)) return traits[i];
  for (let i = traits.length - 1; i >= 0; i--) { const t = traits[i], b = boite(t, r); if (['rect', 'ellipse', 'texte'].includes(t.type) && p[0] >= b.x0 && p[0] <= b.x1 && p[1] >= b.y0 && p[1] <= b.y1) return t; }
  return null;
}
const dedans = ([x, y], poly) => { let d = false; for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) { const [a, b] = poly[i], [e, f] = poly[k]; if ((b > y) !== (f > y) && x < (e - a) * (y - b) / (f - b) + a) d = !d; } return d; };
/** Ce qu'on a entouré : les traits dont la plus grande partie est à l'intérieur. */
export const entoures = (traits, poly, r = pageR) => traits.filter((t) => { const b = boite(t, r), l = t.type === 'texte' ? [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1], [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]] : contour(t); return l.filter((p) => dedans(p, poly)).length >= l.length * 0.6; });

/** Déplacer (dx, dy) et redimensionner (facteur autour du coin haut gauche) : renvoie un nouveau trait. */
export const transformer = (t, o = {}) => transformerGroupe([t], o)[0];
/** Pareil pour plusieurs traits à la fois, autour du coin commun. */
export function transformerGroupe(l, { dx = 0, dy = 0, sx = 1, sy = 1 } = {}) {
  const x0 = Math.min(...l.flatMap((t) => t.points.map((p) => p[0]))), y0 = Math.min(...l.flatMap((t) => t.points.map((p) => p[1]))); // coin des points eux-mêmes
  return l.map((t) => ({ ...t, points: t.points.map(([x, y]) => [x0 + (x - x0) * sx + dx, y0 + (y - y0) * sy + dy]), ...(t.type === 'texte' && (sx !== 1 || sy !== 1) ? { taille: (t.taille || 0.025) * sy, ...(t.larg ? { larg: t.larg * sy } : {}) } : {}) }));
}

/** Gomme : retire le trait entier que le point touche. Rien de touché : la même liste, inchangée. */
export const gommer = (traits, pt, tol = 0.012, r = pageR) => { const l = traits.filter((t) => !touche(t, pt, tol, r)); return l.length === traits.length ? traits : l; };
/** Gomme précise : n'enlève que la partie du trait passée sous la gomme ; ce qui reste de part et d'autre devient des traits à part. */
export function gommerPrecis(traits, pt, rayon, r = pageR, neufId = () => Math.random().toString(36).slice(2, 10)) {
  let change = false;
  const out = traits.flatMap((t) => {
    if (!touche(t, pt, rayon, r)) return [t]; change = true; if (!['stylo', 'surligneur'].includes(t.type)) return [];
    const m = rayon + (t.epaisseur || 2) / 2000 * (t.type === 'surligneur' ? 5 : 1), morceaux = []; let c = [];
    const loin = (p) => Math.hypot(p[0] - pt[0], (p[1] - pt[1]) * r) > m, clore = () => { if (c.length > 1) morceaux.push(c); c = []; };
    t.points.forEach((p, k) => {
      if (k && auSegment(pt, t.points[k - 1], p, r) <= m) { // un long segment peut traverser la gomme sans qu'aucun de ses bouts soit dessous
        const q = t.points[k - 1], n = Math.min(64, Math.ceil(Math.hypot(p[0] - q[0], (p[1] - q[1]) * r) / (m / 2)));
        for (let u = 1; u < n; u++) { const x = [q[0] + (p[0] - q[0]) * u / n, q[1] + (p[1] - q[1]) * u / n]; if (loin(x)) c.push(x); else clore(); }
      }
      if (loin(p)) c.push(p); else clore();
    }); clore();
    return morceaux.map((points) => ({ ...t, id: neufId(), points }));
  });
  return change ? out : traits;
}

/** Points trop serrés retirés, coordonnées à quatre décimales : même dessin, fichier bien plus léger. */
export function alleger(points, pas = 0.0014, r = pageR) {
  const a4 = (v) => Math.round(v * 1e4) / 1e4, out = [];
  points.forEach((p, k) => { const d = out[out.length - 1]; if (!d || k === points.length - 1 || Math.hypot(p[0] - d[0], (p[1] - d[1]) * r) >= pas) out.push([a4(p[0]), a4(p[1])]); });
  return out;
}
/** Tracé lissé (courbes par les milieux) ; P : points déjà à l'échelle de la page. Un seul point : un point rond. */
export function lisse(P) {
  const f = (v) => Math.round(v * 1e5) / 1e5; if (P.length === 1) return `M${f(P[0][0])} ${f(P[0][1])}l.0001 0`; if (P.length === 2) return `M${f(P[0][0])} ${f(P[0][1])}L${f(P[1][0])} ${f(P[1][1])}`;
  let d = `M${f(P[0][0])} ${f(P[0][1])}`; for (let k = 1; k < P.length - 1; k++) d += `Q${f(P[k][0])} ${f(P[k][1])} ${f((P[k][0] + P[k + 1][0]) / 2)} ${f((P[k][1] + P[k + 1][1]) / 2)}`;
  const z = P[P.length - 1]; return d + `L${f(z[0])} ${f(z[1])}`;
}
/** Stylo gardé immobile en fin de tracé : le trait à main levée devient droit, rond ou rectangulaire, s'il y ressemble vraiment. Sinon null. */
export function redresser(points, r = pageR) {
  if (points.length < 4) return null; const a = points[0], z = points[points.length - 1], D = (p, q) => Math.hypot(p[0] - q[0], (p[1] - q[1]) * r);
  let tour = 0; for (let k = 1; k < points.length; k++) tour += D(points[k - 1], points[k]); if (tour < 0.03) return null;
  const corde = D(a, z); if (corde > tour * 0.9 && points.every((p) => auSegment(p, a, z, r) < corde * 0.07)) return { type: 'ligne', points: [a, z] };
  if (corde > tour * 0.22) return null; // pas refermé
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); if (x1 - x0 < 0.012 || (y1 - y0) * r < 0.012) return null;
  const moy = (t) => points.reduce((s, p) => { const c = contour({ type: t, points: [[x0, y0], [x1, y1]] }); let m = 9; for (let k = 1; k < c.length; k++) m = Math.min(m, auSegment(p, c[k - 1], c[k], r)); return s + m; }, 0) / points.length;
  const e = moy('ellipse'), c = moy('rect'), t = e <= c ? 'ellipse' : 'rect'; return Math.min(e, c) < Math.min(x1 - x0, (y1 - y0) * r) * 0.12 ? { type: t, points: [[x0, y0], [x1, y1]] } : null;
}

/** Défaire un geste sur une page : de l'état « de » vers l'état « vers », sans toucher à ce qui est arrivé entre-temps (autre appareil). */
export function defaire(etat, de, vers) {
  const D = new Map(de.map((t) => [t.id, t])), V = new Map(vers.map((t) => [t.id, t])), la = new Set(etat.map((t) => t.id));
  return [...etat.filter((t) => !D.has(t.id) || V.has(t.id)).map((t) => (V.has(t.id) && V.get(t.id) !== D.get(t.id) ? V.get(t.id) : t)), ...vers.filter((t) => !D.has(t.id) && !la.has(t.id))];
}

/** Document d'annotations d'un fichier, avec versions précédentes restaurables (les plus récentes, au plus VERSIONS_GARDEES). */
export function enregistrer(doc, calques, maintenant = new Date().toISOString(), ecart = 0) {
  const v = doc?.versions || [], trop = v.length && Date.parse(maintenant) - Date.parse(v[v.length - 1].le) < ecart; // une version toutes les « ecart » millisecondes au plus, pas une par trait
  const versions = [...v, ...(doc?.calques && !trop ? [{ le: doc.modifie || maintenant, calques: doc.calques }] : [])].slice(-VERSIONS_GARDEES);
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
    const x = out.get(cle(c)) || { empreinte: c.empreinte, rang: c.rang || 0, voisins: c.voisins, traits: [], supprimes: [] };
    x.voisins = x.voisins || c.voisins; x.supprimes = [...new Set([...x.supprimes, ...(c.supprimes || [])])];
    const ids = new Set(x.traits.map((t) => t.id)); x.traits.push(...c.traits.filter((t) => !ids.has(t.id)));
    out.set(cle(c), x);
  }
  for (const x of out.values()) x.traits = x.traits.filter((t) => !x.supprimes.includes(t.id));
  return [...out.values()];
}
