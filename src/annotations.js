// D01 · Annotations dans le lecteur PDF (refait le 25/12/2026, actif d'office).
// Calque SVG par page, coordonnées 0–1, attaché à l'empreinte de la page (annotations-core.js). Le PDF n'est jamais réécrit.
// Rangement : .classeur/annotations/<id du fichier>.json (versions précédentes restaurables). Hors ligne : gardé sur
// l'appareil et renvoyé dès que possible. Deux appareils : union des traits (rien perdu).
// À l'écran : six outils en bas, rien d'autre. Retoucher l'outil choisi le règle ; retoucher une couleur la change. Deux doigts : la page bouge.
import * as A from './annotations-core.js';
import { I, toast, openSheet, closeSheet } from './ui.js';
import { attendre, enFond } from './attente.js';

const NS = 'http://www.w3.org/2000/svg', svg = (d) => `<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const chemin = (fid) => ['.classeur', 'annotations', fid + '.json'], attente = (fid) => 'classeur.annot.attente.' + fid, provisoire = (fid) => 'classeur.annot.debut.' + fid;
const IC = {
  stylo: svg('<path d="M5 19l1-4L16.2 4.8a1.9 1.9 0 0 1 2.7 0l.3.3a1.9 1.9 0 0 1 0 2.7L9 18z"/><path class="c" d="M12.5 20.5h7.5"/>'),
  surligneur: svg('<path d="M9 14.5 6.5 12 14 4.5a1.7 1.7 0 0 1 2.4 0l2.1 2.1a1.7 1.7 0 0 1 0 2.4L11 16.5z"/><path d="m6.5 12-1 4 1.5 1.5 4-1"/><path class="c l" d="M5 21h14"/>'),
  gomme: svg('<path d="m8.6 18.5-4-4a1.8 1.8 0 0 1 0-2.6L12.4 4a1.8 1.8 0 0 1 2.6 0l4.5 4.5a1.8 1.8 0 0 1 0 2.6l-7.4 7.4z"/><path d="m8.8 7.6 7.1 7.1M8.6 18.5H20"/>'),
  ligne: svg('<path class="t" d="M5 19 19 5"/>'), fleche: svg('<path class="t" d="M5 19 19 5m0 0h-7.5M19 5v7.5"/>'), rect: svg('<rect class="t" x="4" y="6" width="16" height="12" rx="1.5"/>'), ellipse: svg('<ellipse class="t" cx="12" cy="12" rx="8.5" ry="6.5"/>'),
  texte: svg('<path d="M5.5 7V5h13v2M12 5v12M9.5 17h5"/><path class="c" d="M7 21h10"/>'),
  selection: svg('<path stroke-dasharray="2.6 3" d="M12 4.5c4.7 0 8.5 2.5 8.5 5.7s-3.8 5.7-8.5 5.7-8.5-2.5-8.5-5.7S7.300 4.500 12 4.500z"/><path d="M8.300 15.500c-1.800 1.200-1.600 3.400.2 3.700 1.600.200 2-1.700.500-2.300-1.500-.600-3.800.400-4 3.100"/>'),
  annuler: svg('<path d="M9 7 4.500 11.500 9 16"/><path d="M5 11.500h9a5 5 0 0 1 0 10h-2"/>'), retablir: svg('<path d="m15 7 4.500 4.500L15 16"/><path d="M19 11.500h-9a5 5 0 0 0 0 10h2"/>'),
  copier: svg('<rect x="8.500" y="8.500" width="11" height="11" rx="2"/><path d="M15.500 8.500V6a1.500 1.500 0 0 0-1.500-1.500H6A1.500 1.500 0 0 0 4.500 6v8A1.500 1.500 0 0 0 6 15.500h2.500"/>'),
};
const OUTILS = [['stylo', 'Stylo'], ['surligneur', 'Surligneur'], ['gomme', 'Gomme'], ['forme', 'Formes'], ['texte', 'Texte'], ['selection', 'Sélection']], FORMES = [['ligne', 'Trait'], ['fleche', 'Flèche'], ['rect', 'Cadre'], ['ellipse', 'Cercle']];
const ORIGINE = { outil: 'stylo', palette: ['#1b2a6b', '#111111', '#d7263d', '#e0409a', '#f08a12', '#ffd400', '#1f9a52', '#7b4fd0'], stylo: { couleur: '#1b2a6b', epaisseur: 3 }, surligneur: { couleur: '#ffd400', epaisseur: 4, droit: false }, gomme: { entier: true, epaisseur: 4 }, forme: { genre: 'rect', couleur: '#d7263d', epaisseur: 3 }, texte: { couleur: '#1b2a6b', epaisseur: 6 }, doigt: 'auto', redresse: true, stylet: true };
const REG = 'classeur.annot.reglages', lireJson = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const garder = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const neufId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const hsl = (h, s, l) => { const a = s * Math.min(l, 1 - l), f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); }; return `#${f(0)}${f(8)}${f(4)}`; };
const versHsl = (x) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16) / 255), M = Math.max(r, g, b), m = Math.min(r, g, b), d = M - m, l = (M + m) / 2; return { h: !d ? 220 : Math.round(60 * (M === r ? ((g - b) / d + 6) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4)), s: !d ? 0 : d / (1 - Math.abs(2 * l - 1)), l }; };

export function brancherAnnotations({ doc, pages, body, el, f, drive, cleanup, dossier = [], rafraichir = () => {} }) {
  const bar = el.querySelector('.vbar'), btn = document.createElement('button'); let vivant = true; cleanup.push(() => { vivant = false; });
  btn.className = 'icon-btn'; btn.title = 'Annoter'; btn.setAttribute('aria-label', 'Annoter'); btn.innerHTML = I.edit; bar.insertBefore(btn, bar.querySelector('[data-v="download"]'));
  const lu = lireJson(REG) || {}, O = Object.fromEntries(Object.entries(ORIGINE).map(([k, v]) => [k, Array.isArray(v) ? lu[k]?.slice?.() || v.slice() : v && typeof v === 'object' ? { ...v, ...lu[k] } : lu[k] ?? v]));
  const retenir = () => garder(REG, O), outil = () => O[O.outil] || {};
  let actif = false, visibles = true, empreintes = null, docAnnot = null, etag = null, calques = [], sel = null, regle = false, nuance = -1, brouillon = null;
  const layers = new Map(), debut = new Map(), passe = [], futur = [];

  // ---------- empreintes des pages (texte + vignette) : calculées une fois par version du fichier, pendant qu'on écrit déjà ----------
  const EMP = 'classeur.empreintes', version = `${f.mtime || ''}|${f.size || ''}|${doc.numPages}`;
  async function calculerEmpreintes() {
    const la = lireJson(EMP)?.[f.id]; if (la?.v === version && la.e?.length === doc.numPages) return la.e;
    const out = [];
    for (let n = 1; n <= doc.numPages; n++) {
      if (!vivant) throw new Error('fermé');
      const p = await doc.getPage(n), v = p.getViewport({ scale: 1 }), tc = await p.getTextContent().catch(() => ({ items: [] }));
      const vs = p.getViewport({ scale: 16 / v.width }), cv = document.createElement('canvas'); cv.width = 16; cv.height = Math.max(1, Math.round(vs.height));
      await p.render({ canvasContext: cv.getContext('2d'), viewport: vs }).promise.catch(() => {});
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, vig = [];
      for (let i = 0; i < d.length; i += 4) vig.push(Math.round((d[i] + d[i + 1] + d[i + 2]) / 3));
      out.push(A.empreintePage({ w: v.width, h: v.height, texte: tc.items.map((x) => x.str).join(' '), vignette: vig }));
      await new Promise((r) => setTimeout(r, 4)); // la main d'abord
    }
    const t = lireJson(EMP) || {}; t[f.id] = { v: version, e: out, t: Date.now() }; for (const k of Object.keys(t).sort((a, b) => t[b].t - t[a].t).slice(60)) delete t[k]; garder(EMP, t);
    return out;
  }
  let pret = null;
  /** Les pages reconnues, ce qui a été écrit en attendant y prend sa place. */
  const preparer = () => pret || (pret = (async () => {
    const e = await calculerEmpreintes(); if (!vivant) return; empreintes = e;
    if (debut.size) { const l = [...debut]; debut.clear(); for (const [i, t] of l) { const la = traitsDe(i), ids = new Set(la.map((x) => x.id)); mettre(i, [...la, ...t.filter((x) => !ids.has(x.id))], false); } localStorage.removeItem(provisoire(f.id)); planifierEnvoi(); }
    toutDessiner();
  })().catch((e) => { pret = null; if (vivant) console.warn(e); }));
  async function charger() {
    let r = null; try { r = await enFond(() => drive.readJson(chemin(f.id))); } catch {}
    docAnnot = r?.data || null; etag = r?.etag || null; const local = lireJson(attente(f.id)); // écrit hors ligne, pas encore envoyé : réuni avec ce qu'un autre appareil a pu écrire depuis
    if (local) docAnnot = { ...local, calques: r?.data ? A.fusionnerCalques(local.calques, r.data.calques || []) : local.calques, versions: local.versions?.length ? local.versions : r?.data?.versions || [] };
    calques = docAnnot?.calques || [];
    const d = lireJson(provisoire(f.id)); if (d && d.n === doc.numPages) for (const [i, t] of d.l) if (!debut.has(i)) debut.set(i, t); // lecteur fermé avant que les pages soient reconnues
    if (local) envoyer();
  }
  const calqueDe = (i) => (empreintes ? A.reattribuer(calques, empreintes).parPage.get(i) || null : null);
  const traitsDe = (i) => (brouillon?.i === i ? brouillon.traits : empreintes ? calqueDe(i)?.traits || [] : debut.get(i) || []);
  function mettre(i, traits, envoi = true) {
    if (!empreintes) { debut.set(i, traits); garder(provisoire(f.id), { n: doc.numPages, l: [...debut] }); dessiner(i); return; }
    const c = calqueDe(i);
    // pierres tombales : un trait effacé ne revient pas par la fusion avec un autre appareil ; « Annuler » le rétablit
    const avant = new Set((c?.traits || []).map((t) => t.id)), apres = new Set(traits.map((t) => t.id)), supprimes = [...new Set([...(c?.supprimes || []), ...[...avant].filter((x) => !apres.has(x))])].filter((x) => !apres.has(x));
    calques = c ? calques.map((x) => (x === c ? { ...x, traits, supprimes, voisins: A.voisinsDe(empreintes, i) } : x)) : [...calques, { empreinte: empreintes[i], rang: A.rangDe(empreintes, i), voisins: A.voisinsDe(empreintes, i), traits, supprimes }];
    dessiner(i); if (envoi) planifierEnvoi();
  }
  /** Un geste fini : gardé, et annulable (un seul fil pour tout le document, dans l'ordre où Hamza a écrit). */
  const faire = (i, traits) => { const avant = traitsDe(i); if (traits === avant) return; passe.push({ i, avant, apres: traits }); if (passe.length > 200) passe.shift(); futur.length = 0; mettre(i, traits); haut(); };
  const remonter = (de, vers, sens) => { const o = de.pop(); if (!o) return; vers.push(o); sel = null; mettre(o.i, sens < 0 ? A.defaire(traitsDe(o.i), o.apres, o.avant) : A.defaire(traitsDe(o.i), o.avant, o.apres)); const b = pages[o.i].getBoundingClientRect(), v = body.getBoundingClientRect(); if (b.bottom < v.top + 40 || b.top > v.bottom - 40) pages[o.i].scrollIntoView({ block: 'center' }); barreSel(); haut(); };

  // ---------- enregistrement (différé, sûr hors ligne, fusion si conflit, un envoi à la fois) ----------
  let minuterie = 0, enCours = false, encore = false; const DIX = 6e5;
  function planifierEnvoi(ms = 1500) { clearTimeout(minuterie); const d = A.enregistrer(docAnnot, calques, undefined, DIX); if (!garder(attente(f.id), d)) garder(attente(f.id), { ...d, versions: [] }); minuterie = setTimeout(envoyer, ms); }
  async function envoyer() {
    if (enCours) { encore = true; return; } enCours = true; const d = A.enregistrer(docAnnot, calques, undefined, DIX);
    try { etag = await enFond(() => drive.writeJson(chemin(f.id), d, etag)); docAnnot = d; if (d.calques === calques) localStorage.removeItem(attente(f.id)); }
    catch (e) {
      if (e.status === 412 || e.status === 409) { // un autre appareil a écrit : union des traits par identifiant, rien n'est perdu
        const r = await enFond(() => drive.readJson(chemin(f.id))).catch(() => null);
        if (r?.data) { calques = A.fusionnerCalques(calques, r.data.calques || []); etag = r.etag; docAnnot = r.data; if (vivant) { toutDessiner(); toast('Annotations réunies avec celles de ton autre appareil'); } encore = true; }
      } // hors ligne : gardé sur l'appareil, renvoyé au retour du réseau ou à la prochaine ouverture
    } finally { enCours = false; if (encore) { encore = false; envoyer(); } }
  }
  const auRetour = () => { if (localStorage.getItem(attente(f.id))) envoyer(); }; addEventListener('online', auRetour);
  cleanup.push(() => { removeEventListener('online', auRetour); clearTimeout(minuterie); auRetour(); });

  // ---------- rendu SVG ----------
  const ratioDe = (i) => (pages[i].offsetHeight || 1) / (pages[i].offsetWidth || 1);
  const taille = new ResizeObserver((l) => { for (const x of l) { const i = pages.indexOf(x.target), s = layers.get(i); if (s && Math.abs(ratioDe(i) - s.r) > .002) dessiner(i, true); } }); cleanup.push(() => taille.disconnect()); // la vraie forme d'une page n'est connue qu'une fois affichée
  function layer(i) {
    let s = layers.get(i); if (s?.isConnected) return s; const d = pages[i];
    s = document.createElementNS(NS, 'svg'); s.setAttribute('class', 'vannot'); s.setAttribute('preserveAspectRatio', 'none'); s.vus = new Map(); d.appendChild(s); layers.set(i, s); taille.observe(d); brancherGestes(s, i); return s;
  }
  function forme(t, r) {
    const P = t.points.map(([x, y]) => [x, y * r]), w = (t.epaisseur || 3) / 1000, g = document.createElementNS(NS, { texte: 'text', rect: 'rect', ellipse: 'ellipse' }[t.type] || 'path'), st = (k, v) => g.setAttribute(k, v), [a, b] = [P[0], P[P.length - 1]];
    if (t.type === 'texte') { const z = t.taille || 0.025; st('font-size', z); st('fill', t.couleur); A.lignesDe(t).forEach((l, k) => { const s = document.createElementNS(NS, 'tspan'); s.setAttribute('x', a[0]); s.setAttribute('y', a[1] + z * (.95 + k * 1.25)); s.textContent = l || ' '; g.appendChild(s); }); return g; }
    if (t.type === 'rect') { st('x', Math.min(a[0], b[0])); st('y', Math.min(a[1], b[1])); st('width', Math.abs(b[0] - a[0])); st('height', Math.abs(b[1] - a[1])); st('rx', .004); }
    else if (t.type === 'ellipse') { st('cx', (a[0] + b[0]) / 2); st('cy', (a[1] + b[1]) / 2); st('rx', Math.abs(b[0] - a[0]) / 2); st('ry', Math.abs(b[1] - a[1]) / 2); }
    else if (t.type === 'ligne' || t.type === 'fleche') { let dd = `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`;
      if (t.type === 'fleche') { const g2 = Math.atan2(b[1] - a[1], b[0] - a[0]), L = 0.018 + w * 2.5; dd += `M${b[0] - L * Math.cos(g2 - 0.5)} ${b[1] - L * Math.sin(g2 - 0.5)}L${b[0]} ${b[1]}L${b[0] - L * Math.cos(g2 + 0.5)} ${b[1] - L * Math.sin(g2 + 0.5)}`; } st('d', dd); }
    else st('d', A.lisse(P));
    st('fill', 'none'); st('stroke', t.couleur); st('stroke-width', t.type === 'surligneur' ? w * 5 : w); st('stroke-linecap', 'round'); st('stroke-linejoin', 'round'); if (t.type === 'surligneur') st('stroke-opacity', '0.35');
    return g;
  }
  /** Seul ce qui a changé est redessiné : écrire reste fluide sur une page déjà couverte. */
  function dessiner(i, tout = false) {
    const s = layer(i), r = ratioDe(i); if (tout || !s.r || Math.abs(r - s.r) > .002) { s.r = r; s.setAttribute('viewBox', `0 0 1 ${r}`); s.vus.clear(); s.innerHTML = ''; }
    for (const x of s.querySelectorAll('.va-tmp, .va-cadre')) x.remove(); const l = visibles ? traitsDe(i) : [], ici = new Set(l); for (const [t, g] of s.vus) if (!ici.has(t)) { g.remove(); s.vus.delete(t); }
    let av = null; for (const t of l) { let g = s.vus.get(t); if (!g) { g = forme(t, r); s.vus.set(t, g); } if (g.previousSibling !== av || !g.parentNode) s.insertBefore(g, av ? av.nextSibling : s.firstChild); av = g; }
    if (sel?.i === i) { const c = choisis(); if (!c.length) { sel = null; return; } const b = A.boiteGroupe(c, r), m = .008, q = document.createElementNS(NS, 'g'); q.setAttribute('class', 'va-cadre');
      q.innerHTML = `<rect x="${b.x0 - m}" y="${b.y0 * r - m}" width="${b.x1 - b.x0 + 2 * m}" height="${(b.y1 - b.y0) * r + 2 * m}" rx=".006"/><path d="M${b.x1 + m} ${b.y1 * r + m}l.0001 0"/><path class="p" d="M${b.x1 + m} ${b.y1 * r + m}l.0001 0"/>`; s.appendChild(q); }
  }
  const toutDessiner = () => pages.forEach((d, i) => { if (d.offsetParent !== null) dessiner(i); });
  const choisis = () => (sel ? traitsDe(sel.i).filter((t) => sel.ids.has(t.id)) : []);

  // ---------- texte : écrit directement sur la page, à sa taille (Entrée : à la ligne ; toucher ailleurs : gardé ; Échap : comme avant) ----------
  function saisirTexte(i, p, t0 = null) {
    const d = pages[i], ta = document.createElement('textarea'), z = t0?.taille || .012 + O.texte.epaisseur * .004, coul = t0?.couleur || O.texte.couleur, q = t0?.points[0] || p; ta.className = 'va-saisie'; ta.rows = 1; ta.dataset.sansMicro = ''; ta.setAttribute('aria-label', 'Texte sur la page'); ta.value = t0?.texte || '';
    const caler = () => { const l = d.offsetWidth; Object.assign(ta.style, { left: q[0] * 100 + '%', top: q[1] * 100 + '%', color: coul, fontSize: z * l + 'px', maxWidth: (1 - q[0]) * 100 + '%' }); ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
    if (t0) { brouillon = { i, traits: traitsDe(i).filter((x) => x !== t0) }; dessiner(i); } d.appendChild(ta); caler(); ta.focus(); ta.oninput = caler;
    let fini = false; const valider = (oui) => { if (fini) return; fini = true; const v = ta.value.replace(/\s+$/, ''); brouillon = null; let larg = 0; if (v) { const cx = document.createElement('canvas').getContext('2d'); cx.font = '100px system-ui, sans-serif'; larg = Math.max(...v.split('\n').map((l) => cx.measureText(l).width)) / 100 * z; } ta.remove();
      const l = traitsDe(i); if (oui && (v || t0) && v !== t0?.texte) faire(i, v ? (t0 ? l.map((x) => (x.id === t0.id ? { ...x, texte: v, larg } : x)) : [...l, { id: neufId(), type: 'texte', couleur: coul, points: [q.map((x) => Math.round(x * 1e4) / 1e4)], texte: v, taille: z, larg }]) : l.filter((x) => x.id !== t0.id)); else dessiner(i); };
    ta.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') valider(false); }; ta.onblur = () => valider(true);
  }

  // ---------- export : copie annotée (nouveau fichier), l'original n'est jamais réécrit ----------
  const exporter = () => attendre(null, 'Préparation de la copie annotée…', async (dire) => {
    try {
      await preparer(); const { PDFDocument, StandardFonts, rgb } = await import('../vendor/pdf-lib.mjs');
      const src = await drive.blob(f.id); if (!src) throw new Error('PDF indisponible hors connexion');
      const pdf = await PDFDocument.load(await src.arrayBuffer(), { ignoreEncryption: true }), font = await pdf.embedFont(StandardFonts.Helvetica);
      const coul = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
      const { parPage } = A.reattribuer(calques, empreintes);
      for (const [i, c] of parPage) {
        const pg = pdf.getPage(i), { width: W, height: H } = pg.getSize(), rot = pg.getRotation().angle, P = (pt) => A.versPdf(pt, W, H, rot);
        const vu = rot % 180 ? H : W, r = rot % 180 ? W / H : H / W; // largeur affichée, pour l'épaisseur et la taille du texte
        for (const t of c.traits) {
          const col = coul(t.couleur || '#111111'), ep = Math.max(0.5, (t.epaisseur || 3) / 1000 * vu * (t.type === 'surligneur' ? 5 : 1)), op = t.type === 'surligneur' ? 0.35 : 1;
          const ligne = (a, b) => { const [x1, y1] = P(a), [x2, y2] = P(b); pg.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: ep, color: col, opacity: op, lineCap: 1 }); };
          if (t.type === 'texte') { const z = t.taille || 0.025;
            for (const [k, l] of A.lignesDe(t).entries()) { if (!l.trim()) continue; const base = [t.points[0][0], t.points[0][1] + z * (.95 + k * 1.25) / r];
              if (!/[^\u0020-\u00ff\u0152\u0153\u2019\u2026]/.test(l)) { const [x, y] = P(base); pg.drawText(l, { x, y, size: z * vu, font, color: col, rotate: { type: 'degrees', angle: rot } }); continue; }
              const cv = document.createElement('canvas'), cx = cv.getContext('2d'), px = 64; cx.font = `${px}px system-ui, sans-serif`; cv.width = Math.ceil(cx.measureText(l).width) + 4; cv.height = Math.ceil(px * 1.4); cx.font = `${px}px system-ui, sans-serif`; cx.fillStyle = t.couleur; cx.fillText(l, 2, px); // grec, symboles, arabe : la police du PDF ne les a pas, le texte est posé en image
              const im = await pdf.embedPng(cv.toDataURL('image/png')), e = z * vu / px, [x, y] = P([base[0] - 2 * z / px, base[1] + (cv.height - px) * z / px / r]); pg.drawImage(im, { x, y, width: cv.width * e, height: cv.height * e, rotate: { type: 'degrees', angle: rot } }); } }
          else if (t.type === 'surligneur' && t.points.length > 1) pg.drawSvgPath(t.points.map((q, k) => { const [x, y] = P(q); return `${k ? 'L' : 'M'}${x} ${-y}`; }).join(''), { x: 0, y: 0, borderColor: col, borderWidth: ep, borderOpacity: op, borderLineCap: 1 }); // d'un seul tenant : pas de taches là où deux morceaux se recouvrent
          else if (t.type === 'fleche') { const [a, b] = t.points, g2 = Math.atan2((b[1] - a[1]) * r, b[0] - a[0]), L = 0.018 + (t.epaisseur || 3) / 400; ligne(a, b); for (const s of [-0.5, 0.5]) ligne(b, [b[0] - L * Math.cos(g2 + s), b[1] - L * Math.sin(g2 + s) / r]); }
          else { const l = A.contour(t); if (l.length === 1) ligne(l[0], [l[0][0] + .0004, l[0][1]]); for (let k = 1; k < l.length; k++) ligne(l[k - 1], l[k]); }
        }
      }
      const nom = f.name.replace(/\.pdf$/i, '') + ' (annoté).pdf';
      dire('Enregistrement de la copie…'); await drive.upload(dossier, nom, new Blob([await pdf.save()], { type: 'application/pdf' }));
      toast(`Copie enregistrée : « ${nom} » (l’original n’a pas changé)`); rafraichir();
    } catch (e) { toast('Copie impossible : ' + e.message, { error: true }); }
  });

  // ---------- versions, et le reste des choix ----------
  function choisirVersion() {
    const v = docAnnot?.versions || []; if (!v.length) return toast('Aucune version précédente');
    const sh = openSheet(`<div class="sheet-head"><h3>Versions des annotations</h3><button class="icon-btn" data-close aria-label="Fermer">${I.x}</button></div>
      <p class="muted small va-aide">Celle d’aujourd’hui restera restaurable.</p>
      <div class="menu">${v.map((x, n) => { const k = x.calques.reduce((s, c) => s + c.traits.length, 0); return `<button data-n="${n}"><span>${new Date(x.le).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${k} trait${k > 1 ? 's' : ''}</span></button>`; }).reverse().join('')}</div>`);
    sh.addEventListener('click', (e) => { const b = e.target.closest('[data-n]'); if (!b) return; docAnnot = A.restaurer(docAnnot, Number(b.dataset.n)); calques = docAnnot.calques; passe.length = futur.length = 0; sel = null; closeSheet(); toutDessiner(); planifierEnvoi(); haut(); toast('Version restaurée'); });
  }
  function autres() {
    const i = page(), bascule = (k, t, on) => `<button type="button" data-k="${k}" role="switch" aria-checked="${on}"><span class="grow">${t}</span><i class="va-sw"></i></button>`;
    const sh = openSheet(`<div class="sheet-head"><h3>Annotations</h3><button class="icon-btn" data-close aria-label="Fermer">${I.x}</button></div><div class="menu va-menu">
      ${bascule('voir', 'Montrer mes traits', visibles)}
      <div class="va-doigt"><span>Écrire au doigt<small>Auto : tant que tu n’as pas de stylet</small></span><div class="seg">${[['auto', 'Auto'], ['oui', 'Toujours'], ['non', 'Jamais']].map(([v, t]) => `<button type="button" data-doigt="${v}" class="${O.doigt === v ? 'on' : ''}">${t}</button>`).join('')}</div></div>
      ${bascule('redresse', 'Tenir la pointe redresse le trait', O.redresse)}${bascule('stylet', 'Le stylet écrit sans passer par le bouton', O.stylet)}
      ${traitsDe(i).length ? `<button type="button" data-k="vider">${I.trash}<span>Effacer les traits de la page ${i + 1}</span></button>` : ''}
      <button type="button" data-k="versions">${I.clock}<span>Versions précédentes</span></button><button type="button" data-k="exporter">${I.download}<span>Enregistrer une copie annotée</span></button><button type="button" data-k="origine">${I.sync}<span>Remettre les outils d’origine</span></button></div>`);
    sh.addEventListener('click', (e) => { const d = e.target.closest('[data-doigt]'), k = e.target.closest('[data-k]')?.dataset.k; if (d) { O.doigt = d.dataset.doigt; retenir(); for (const x of sh.querySelectorAll('[data-doigt]')) x.classList.toggle('on', x === d); return; } if (!k) return;
      if (k === 'voir') visibles = !visibles, toutDessiner(); else if (k === 'redresse' || k === 'stylet') O[k] = !O[k], retenir(); else { closeSheet(); if (k === 'vider') faire(i, []); if (k === 'versions') setTimeout(choisirVersion, 60); if (k === 'exporter') exporter(); if (k === 'origine') { for (const x of Object.keys(ORIGINE)) if (x !== 'outil') O[x] = structuredClone(ORIGINE[x]); retenir(); regle = false; dessinerBarre(); } return; }
      e.target.closest('[data-k]').setAttribute('aria-checked', String(k === 'voir' ? visibles : O[k])); });
  }

  // ---------- gestes ----------
  const doigts = new Map(); let penBas = 0, penFin = 0, elan = 0, vide = false; const stylet = () => !!localStorage.getItem('classeur.stylet');
  const ecritAuDoigt = () => (O.doigt === 'auto' ? !stylet() : O.doigt === 'oui');
  function brancherGestes(s, i) {
    let trait = null, gomme = null, glisse = null, lasso = null, defile = null, tape = null, peint = 0, garde = 0, main = 0; // main : le doigt ou la pointe qui mène le geste ; les autres (la paume) ne comptent pas
    const pt = (e) => { const b = s.getBoundingClientRect(); return [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height]; }, loin = (a, b) => Math.hypot(a[0] - b[0], (a[1] - b[1]) * s.r);
    const tmp = (t) => { cancelAnimationFrame(peint); peint = requestAnimationFrame(() => { s.querySelector('.va-tmp')?.remove(); if (!t()) return; const g = t(); g.classList.add('va-tmp'); s.appendChild(g); }); };
    const montrer = () => tmp(() => trait && forme(trait, s.r)), rond = (e) => { const b = s.getBoundingClientRect(), z = rayonGomme() * 2 * b.width; Object.assign(cercle.style, { display: 'block', width: z + 'px', height: z + 'px', left: e.clientX - el.getBoundingClientRect().left - z / 2 + 'px', top: e.clientY - el.getBoundingClientRect().top - z / 2 + 'px' }); };
    const lacherTout = () => { clearTimeout(garde); cancelAnimationFrame(peint); main = 0; trait = gomme = glisse = lasso = tape = null; cercle.style.display = 'none'; el.classList.remove('trace'); if (brouillon) brouillon = null; dessiner(i); };
    const effacer = (p) => { const l = brouillon.traits, n = O.gomme.entier ? A.gommer(l, p, rayonGomme(), s.r) : A.gommerPrecis(l, p, rayonGomme(), s.r, neufId); if (n !== l) { brouillon.traits = n; dessiner(i); } };
    /** La pointe reste en place en fin de tracé : le trait se redresse, un frémissement le dit. */
    const tenir = () => { clearTimeout(garde); if (!O.redresse || trait?.type !== 'stylo') return; garde = setTimeout(() => { const f2 = trait && A.redresser(trait.points, s.r); if (!f2) return; trait = { ...trait, ...f2, points: f2.points.map((p) => p.slice()) }; try { navigator.vibrate?.(8); } catch {} montrer(); }, 520); };
    s.addEventListener('pointerdown', (e) => {
      if (!actif || (e.pointerType === 'mouse' && e.button !== 0)) return; cancelAnimationFrame(elan); const p = pt(e);
      if (e.pointerType === 'pen') { penBas = e.pointerId; if (!stylet()) localStorage.setItem('classeur.stylet', '1'); }
      if (e.pointerType === 'touch') { if (penBas || Date.now() - penFin < 350) return; /* la paume */ doigts.set(e.pointerId, 1); if (doigts.size > 1) { vide = true; defile = null; lacherTout(); return; } vide = false; }
      main = e.pointerId; s.setPointerCapture(main); if (regle) { regle = false; nuance = -1; dessinerBarre(); }
      if (e.pointerType === 'touch' && !ecritAuDoigt() && O.outil !== 'selection' && O.outil !== 'texte') { defile = { x: e.clientX, y: e.clientY, t: performance.now(), vx: 0, vy: 0 }; return; }
      e.preventDefault(); const bout = e.pointerType === 'pen' && (e.buttons & 34), o = bout ? 'gomme' : O.outil; // bouton du stylet, ou son bout-gomme
      if (o === 'texte') { tape = p; return; }
      if (o === 'selection') {
        if (sel?.i === i) { const c = choisis(), b = A.boiteGroupe(c, s.r); if (loin(p, [b.x1 + .008, b.y1 + .008 / s.r]) < .045) { glisse = { taille: true, p, b, t: c }; brouillon = { i, traits: traitsDe(i) }; return; } if (p[0] > b.x0 - .01 && p[0] < b.x1 + .01 && p[1] > b.y0 - .01 && p[1] < b.y1 + .01) { glisse = { p, b, t: c }; brouillon = { i, traits: traitsDe(i) }; return; } }
        if (sel) { const k = sel.i; sel = null; dessiner(k); barreSel(); } lasso = [p]; return;
      }
      el.classList.add('trace'); if (o === 'gomme') { gomme = { avant: traitsDe(i) }; brouillon = { i, traits: gomme.avant }; rond(e); effacer(p); return; }
      const c = O[o]; trait = { id: neufId(), type: o === 'forme' ? O.forme.genre : o, couleur: c.couleur, epaisseur: c.epaisseur, points: [p] }; montrer(); tenir();
    });
    s.addEventListener('pointermove', (e) => {
      if (e.pointerId !== main) return;
      if (defile) { const n = performance.now(), dt = Math.max(1, n - defile.t), dx = e.clientX - defile.x, dy = e.clientY - defile.y; body.scrollTop -= dy; body.scrollLeft -= dx; Object.assign(defile, { x: e.clientX, y: e.clientY, t: n, vx: .6 * dx / dt + .4 * defile.vx, vy: .6 * dy / dt + .4 * defile.vy }); return; }
      const p = pt(e), serie = () => { const l = e.getCoalescedEvents?.() || []; return (l.length ? l : [e]).map(pt); };
      if (gomme) { rond(e); for (const q of serie()) effacer(q); return; }
      if (lasso) { lasso.push(...serie()); tmp(() => { if (!lasso) return null; const g = document.createElementNS(NS, 'path'); g.setAttribute('d', A.lisse(lasso.map(([x, y]) => [x, y * s.r]))); g.setAttribute('class', 'va-lasso'); return g; }); return; }
      if (glisse) { const dx = p[0] - glisse.p[0], dy = p[1] - glisse.p[1], b = glisse.b, k = Math.max(.12, ((b.x1 - b.x0 + dx) / (b.x1 - b.x0 || .01) + (b.y1 - b.y0 + dy) / (b.y1 - b.y0 || .01)) / 2), n = new Map(A.transformerGroupe(glisse.t, glisse.taille ? { sx: k, sy: k } : { dx, dy }).map((t) => [t.id, t])); if (!glisse.va && loin(p, glisse.p) < .004) return; glisse.va = true; brouillon.traits = brouillon.traits.map((t) => n.get(t.id) || t); dessiner(i); barreSel(true); return; }
      if (!trait) return;
      if (trait.type === 'stylo' || (trait.type === 'surligneur' && !O.surligneur.droit)) { const l = trait.points, d = l[l.length - 1]; for (const q of serie()) l.push(q); if (loin(p, trait.la || d) > .005) { trait.la = p; tenir(); } }
      else { let q = p; if (trait.type === 'surligneur' || trait.type === 'ligne') { const a = trait.points[0]; if (Math.abs(p[1] - a[1]) * s.r < Math.abs(p[0] - a[0]) * .09) q = [p[0], a[1]]; } trait.points = [trait.points[0], q]; } montrer();
    });
    const fin = (e) => {
      if (e.pointerType === 'pen') { penBas = 0; penFin = Date.now(); } if (doigts.delete(e.pointerId) && vide) { if (!doigts.size) vide = false; return; } if (e.pointerId !== main) return; main = 0; const perdu = e.type === 'pointercancel';
      if (defile) { let { vx, vy } = defile, t = performance.now(); if (t - defile.t > 60) vx = vy = 0; defile = null; const suite = (n) => { const dt = Math.min(40, n - t); t = n; body.scrollTop -= vy * dt; body.scrollLeft -= vx * dt; vx *= .994 ** dt; vy *= .994 ** dt; if (Math.hypot(vx, vy) > .03) elan = requestAnimationFrame(suite); }; elan = requestAnimationFrame(suite); return; }
      clearTimeout(garde); el.classList.remove('trace'); cercle.style.display = 'none'; cancelAnimationFrame(peint);
      if (perdu) return lacherTout();
      if (tape) { const p = tape; tape = null; const t = traitsDe(i).filter((x) => x.type === 'texte').findLast((x) => A.touche(x, p, .01, s.r)); saisirTexte(i, p, t); return; }
      if (gomme) { const n = brouillon.traits, a = gomme.avant; gomme = brouillon = null; if (n !== a) faire(i, n); return; }
      if (glisse) { const n = brouillon.traits, va = glisse.va; glisse = brouillon = null; if (va) faire(i, n); barreSel(); return; }
      if (lasso) { const l = lasso, tot = l.reduce((a, p) => Math.max(a, loin(p, l[0])), 0); lasso = null; const t = tot < .012 ? [A.aPoint(traitsDe(i), l[0], .02, s.r)].filter(Boolean) : A.entoures(traitsDe(i), l, s.r); sel = t.length ? { i, ids: new Set(t.map((x) => x.id)) } : null; dessiner(i); barreSel(); return; }
      if (!trait) return; const { la, ...t } = trait; trait = null; void la;
      if (['stylo', 'surligneur'].includes(t.type)) t.points = A.alleger(t.points, .0014, s.r); else { if (loin(t.points[0], t.points[t.points.length - 1]) < .008) return dessiner(i); t.points = t.points.map((p) => p.map((x) => Math.round(x * 1e4) / 1e4)); }
      faire(i, [...traitsDe(i), t]);
    };
    s.addEventListener('pointerup', fin); s.addEventListener('pointercancel', fin);
  }

  // ---------- à l'écran : en haut, terminer, annuler, rétablir ; en bas, les outils ----------
  const rayonGomme = () => .004 + O.gomme.epaisseur * .003, cercle = document.createElement('div'), enHaut = document.createElement('div'), barre = document.createElement('div'), bSel = document.createElement('div'); cercle.className = 'va-rond'; enHaut.className = 'va-haut'; barre.className = 'va-bas'; barre.hidden = true; bSel.className = 'va-sel';
  const page = () => { const top = body.scrollTop + body.clientHeight / 3; let n = 0; pages.forEach((d, k) => { if (d.offsetTop <= top) n = k; }); return n; };
  enHaut.innerHTML = `<button type="button" class="va-fin" data-a="fin">${I.check}<span>Terminé</span></button><span class="grow"></span><button type="button" class="icon-btn" data-a="annuler" aria-label="Annuler" title="Annuler (Ctrl+Z)">${IC.annuler}</button><button type="button" class="icon-btn" data-a="retablir" aria-label="Rétablir" title="Rétablir (Ctrl+Y)">${IC.retablir}</button><button type="button" class="icon-btn" data-a="plus" aria-label="Plus de choix" title="Plus de choix">${I.more}</button>`;
  const haut = () => { enHaut.querySelector('[data-a=annuler]').disabled = !passe.length; enHaut.querySelector('[data-a=retablir]').disabled = !futur.length; };
  const icone = (k) => (k === 'forme' ? IC[O.forme.genre] : IC[k]);
  /** Ce que règle le panneau : l'outil choisi, ou les traits sélectionnés. */
  const cible = () => (sel ? (() => { const c = choisis(); return { couleur: c[0]?.couleur, epaisseur: c[0]?.epaisseur || 3, type: c[0]?.type }; })() : outil());
  const reglage = () => {
    const o = O.outil, c = cible(), dessin = sel ? c.type : o === 'forme' ? O.forme.genre : o; if (nuance >= 0) { const { h, s, l } = versHsl(O.palette[nuance]);
      return `<div class="va-n"><i style="background:${O.palette[nuance]}"></i><label>Teinte<input type="range" data-n="h" min="0" max="359" value="${h}" class="arc"></label><label>Vivacité<input type="range" data-n="s" min="0" max="100" value="${Math.round(s * 100)}"></label><label>Clarté<input type="range" data-n="l" min="8" max="92" value="${Math.round(l * 100)}"></label></div>`; }
    if (o === 'gomme' && !sel) return `<div class="seg">${[[1, 'Le trait entier'], [0, 'Là où je passe']].map(([v, t]) => `<button type="button" data-entier="${v}" class="${O.gomme.entier === !!v ? 'on' : ''}">${t}</button>`).join('')}</div><div class="va-ep"><input type="range" min="1" max="12" step="0.5" value="${c.epaisseur}" data-ep aria-label="Taille de la gomme"><span class="va-ap"></span></div>`;
    return `${o === 'forme' && !sel ? `<div class="va-f">${FORMES.map(([k, t]) => `<button type="button" data-f="${k}" class="${O.forme.genre === k ? 'on' : ''}" aria-label="${t}" title="${t}">${IC[k]}</button>`).join('')}</div>` : ''}
      <div class="va-coul">${O.palette.map((x, n) => `<button type="button" data-c="${n}" class="${x === c.couleur ? 'on' : ''}" style="--c:${x}" aria-label="Couleur ${n + 1}${x === c.couleur ? ', la retoucher pour la changer' : ''}"></button>`).join('')}</div>
      ${dessin === 'texte' && sel ? '' : `<div class="va-ep"><input type="range" min="1" max="12" step="0.5" value="${c.epaisseur}" data-ep aria-label="${dessin === 'texte' ? 'Taille du texte' : 'Épaisseur'}"><span class="va-ap"></span></div>`}${o === 'surligneur' && !sel ? `<button type="button" class="va-dr" data-droit role="switch" aria-checked="${O.surligneur.droit}"><span class="grow">Toujours bien droit</span><i class="va-sw"></i></button>` : ''}`;
  };
  /** L'aperçu à la vraie taille : ce qu'on voit là est ce qui se posera sur la page. */
  const apercu = () => { const z = barre.querySelector('.va-ap'); if (!z) return; const l = pages[page()].offsetWidth, c = cible(), t = sel ? c.type : O.outil; if (t === 'texte') { z.innerHTML = `<b style="color:${c.couleur};font-size:${Math.min(34, (.012 + c.epaisseur * .004) * l)}px">Aa</b>`; return; } const e = t === 'gomme' ? rayonGomme() * 2 * l : c.epaisseur / 1000 * l * (t === 'surligneur' ? 5 : 1); z.innerHTML = `<i style="height:${Math.min(40, e)}px;${t === 'gomme' ? `width:${Math.min(40, e)}px;border:1.5px solid var(--muted)` : `background:${c.couleur}${t === 'surligneur' ? ';opacity:.35' : ''}`}"></i>`; };
  function dessinerBarre() {
    barre.innerHTML = `${regle ? `<div class="va-regl">${reglage()}</div>` : ''}<div class="va-outils" role="toolbar" aria-label="Outils">${OUTILS.map(([k, t]) => `<button type="button" data-o="${k}" class="${O.outil === k ? 'on' : ''}" style="--c:${O[k]?.couleur || 'currentColor'}" aria-pressed="${O.outil === k}" aria-label="${t}" title="${t}">${icone(k)}</button>`).join('')}</div>`; apercu();
  }
  const surTraits = (ch) => { const ids = sel.ids; faire(sel.i, traitsDe(sel.i).map((t) => (ids.has(t.id) ? { ...t, ...ch } : t))); };
  /** Les gestes sur ce qu'on a sélectionné, posés juste au-dessus. */
  function barreSel(bouge = false) {
    if (!sel) { bSel.remove(); if (regle && O.outil === 'selection') { regle = false; dessinerBarre(); } return; } const d = pages[sel.i], b = A.boiteGroupe(choisis(), ratioDe(sel.i)); if (bouge) { bSel.style.visibility = 'hidden'; return; }
    bSel.style.visibility = ''; bSel.innerHTML = `<button type="button" data-s="regler" aria-label="Couleur et épaisseur" title="Couleur et épaisseur"><i style="background:${cible().couleur}"></i></button><button type="button" data-s="copier" aria-label="Dupliquer" title="Dupliquer">${IC.copier}</button><button type="button" data-s="suppr" aria-label="Supprimer" title="Supprimer">${I.trash}</button>`; if (bSel.parentNode !== d) d.appendChild(bSel);
    const h = d.offsetHeight, y = b.y0 * h - 62; Object.assign(bSel.style, { left: Math.max(4, Math.min(d.offsetWidth - bSel.offsetWidth - 4, (b.x0 + b.x1) / 2 * d.offsetWidth - bSel.offsetWidth / 2)) + 'px', top: (y > 4 ? y : Math.min(h - 54, b.y1 * h + 16)) + 'px' });
  }
  bSel.addEventListener('pointerdown', (e) => e.stopPropagation());
  bSel.addEventListener('click', (e) => { const s = e.target.closest('[data-s]')?.dataset.s; if (!s || !sel) return; const { i, ids } = sel;
    if (s === 'suppr') { sel = null; faire(i, traitsDe(i).filter((t) => !ids.has(t.id))); return barreSel(); }
    if (s === 'copier') { const c = A.transformerGroupe(choisis(), { dx: .03, dy: .03 / ratioDe(i) }).map((t) => ({ ...t, id: neufId() })); faire(i, [...traitsDe(i), ...c]); sel = { i, ids: new Set(c.map((t) => t.id)) }; dessiner(i); return barreSel(); }
    regle = !regle; nuance = -1; dessinerBarre(); });
  enHaut.addEventListener('click', (e) => { const a = e.target.closest('[data-a]')?.dataset.a; if (a === 'fin') basculer(false); if (a === 'annuler') remonter(passe, futur, -1); if (a === 'retablir') remonter(futur, passe, 1); if (a === 'plus') autres(); });
  /** Pendant qu'on glisse un curseur, on voit ; un seul geste à annuler quand on lâche. */
  const essayer = (ch) => { const ids = sel.ids, i = sel.i; brouillon = { i, traits: traitsDe(i).map((t) => (ids.has(t.id) ? { ...t, ...ch } : t)) }; dessiner(i); }, poserCouleur = (x) => { if (sel) surTraits({ couleur: x }); else outil().couleur = x; retenir(); };
  barre.addEventListener('change', () => { if (sel && brouillon) { const n = brouillon.traits; brouillon = null; faire(sel.i, n); barreSel(); } });
  barre.addEventListener('click', (e) => {
    const q = (k) => e.target.closest(`[data-${k}]`), o = q('o'), c = q('c'), g = q('f'), n = q('entier');
    if (o) { const k = o.dataset.o, meme = k === O.outil; if (!meme && sel) { const i = sel.i; sel = null; dessiner(i); barreSel(); } O.outil = k; nuance = -1; regle = meme ? !regle && k !== 'selection' : false; }
    else if (c) { const x = O.palette[c.dataset.c]; if (x === cible().couleur) nuance = Number(c.dataset.c); else poserCouleur(x); }
    else if (g) O.forme.genre = g.dataset.f; else if (n) O.gomme.entier = n.dataset.entier === '1'; else if (q('droit')) O.surligneur.droit = !O.surligneur.droit; else return;
    retenir(); dessinerBarre(); if (sel) barreSel();
  });
  barre.addEventListener('input', (e) => { const d = e.target.dataset, v = Number(e.target.value);
    if (d.ep != null) { if (sel) essayer({ epaisseur: v }); else outil().epaisseur = v; retenir(); apercu(); }
    if (d.n) { const z = Object.fromEntries([...barre.querySelectorAll('[data-n]')].map((x) => [x.dataset.n, Number(x.value)])), x = hsl(z.h, z.s / 100, z.l / 100); O.palette[nuance] = x; if (sel) essayer({ couleur: x }); else outil().couleur = x; retenir(); barre.querySelector('.va-n i').style.background = x; if (!sel) barre.querySelector(`[data-o="${O.outil}"]`).style.setProperty('--c', x); } });
  bar.appendChild(enHaut); el.append(barre, cercle);

  async function basculer(on) {
    if (on === actif) return; actif = on; el.classList.toggle('annote', on); barre.hidden = !on; regle = false; nuance = -1;
    if (!on) { const i = sel?.i; sel = null; if (i != null) dessiner(i); barreSel(); clearTimeout(minuterie); auRetour(); return; }
    if (!visibles) visibles = true; dessinerBarre(); haut(); pages.forEach((_, i) => layer(i)); toutDessiner(); await lecture; preparer();
  }
  btn.onclick = () => basculer(true);
  const touches = (e) => { if (!actif || e.target.closest?.('textarea, input')) return; const k = e.key.toLowerCase(), m = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') { if (document.querySelector('.sheet-wrap')) return; e.stopImmediatePropagation(); if (regle) { regle = false; dessinerBarre(); } else if (sel) { const i = sel.i; sel = null; dessiner(i); barreSel(); } else basculer(false); }
    else if (m && k === 'z' && !e.shiftKey) { e.preventDefault(); remonter(passe, futur, -1); } else if (m && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); remonter(futur, passe, 1); } else if (sel && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); bSel.querySelector('[data-s=suppr]').click(); } };
  addEventListener('keydown', touches, true); cleanup.push(() => removeEventListener('keydown', touches, true));
  const auStylet = (e) => { if (!actif && O.stylet && e.pointerType === 'pen' && e.target.closest?.('.vpage')) basculer(true); }; body.addEventListener('pointerdown', auStylet);

  // annotations dont la page est indiscernable (pages identiques réorganisées) : jamais placées au hasard, gardées, signalées
  const signalerAmbigus = () => { const { ambigus, orphelins } = A.reattribuer(calques, empreintes); const n = [...ambigus, ...orphelins].filter((c) => c.traits?.length).length;
    if (n) toast(`${n > 1 ? `Les annotations de ${n} pages` : 'Les annotations d’une page'} n’ont pas retrouvé leur place. Elles sont gardées.`, { ms: 9000, action: 'Les replacer', onAction: placer }); };
  /** Une page annotée à la fois : ses traits posés sur chaque page possible ; toucher la bonne suffit. */
  async function placer() {
    const { ambigus, orphelins } = A.reattribuer(calques, empreintes), c = [...ambigus, ...orphelins].find((x) => x.traits?.length); if (!c) return closeSheet();
    const l = A.candidates(c, empreintes), s = openSheet(`<div class="sheet-head"><h3>Sur quelle page étaient ces traits ?</h3><button class="icon-btn" data-close aria-label="Plus tard">${I.x}</button></div><div class="va-pages">${l.map((i) => `<button type="button" data-i="${i}"><span class="va-vue"></span><b>Page ${i + 1}</b></button>`).join('')}</div>`, { wide: true });
    s.querySelector('.va-pages').onclick = (e) => { const b = e.target.closest('[data-i]'); if (!b) return; const i = Number(b.dataset.i); calques = A.replacer(calques, c, empreintes, i); passe.length = futur.length = 0; haut(); planifierEnvoi(); toutDessiner(); closeSheet(); pages[i].scrollIntoView({ block: 'center' }); const r = A.reattribuer(calques, empreintes), reste = [...r.ambigus, ...r.orphelins].filter((x) => x.traits?.length).length; if (reste) setTimeout(placer, 400); else toast('Tout a retrouvé sa place'); };
    for (const b of s.querySelectorAll('[data-i]')) { const p = await doc.getPage(Number(b.dataset.i) + 1); if (!b.isConnected) return; const v0 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: 260 / v0.width }), cv = document.createElement('canvas'), r = v0.height / v0.width, g = document.createElementNS(NS, 'svg'); cv.width = Math.round(v.width); cv.height = Math.round(v.height); g.setAttribute('viewBox', `0 0 1 ${r}`); g.setAttribute('preserveAspectRatio', 'none'); for (const t of c.traits) g.appendChild(forme(t, r)); b.querySelector('.va-vue').append(cv, g); await p.render({ canvasContext: cv.getContext('2d'), viewport: v }).promise.catch(() => {}); }
  }
  // ce qui est déjà écrit se voit sans rien toucher
  const lecture = (async () => { await charger(); if (!vivant || !(calques.some((c) => c.traits?.length) || debut.size)) return; await preparer(); if (vivant && empreintes) signalerAmbigus(); })();
  return { redessiner: toutDessiner, basculer };
}
