// D01 · Annotations dans le lecteur PDF (prototype, désactivé par défaut : Réglages › Annotations).
// Calque SVG par page, coordonnées 0–1, attaché à l'empreinte de la page (annotations-core.js). Le PDF n'est jamais réécrit.
// Rangement : .classeur/annotations/<id du fichier>.json (versions précédentes restaurables). Hors ligne : gardé sur
// l'appareil et renvoyé à la prochaine ouverture. Deux appareils : en cas d'écriture concurrente, union des traits (rien perdu).
import * as A from './annotations-core.js';
import { I, toast, openSheet, closeSheet } from './ui.js';
import { attendre, enFond } from './attente.js';

const COULEURS = ['#1b2a6b', '#d7263d', '#1f9a52', '#f08a12', '#e0409a', '#7b4fd0', '#111111', '#ffd400'];
const NS = 'http://www.w3.org/2000/svg';
const chemin = (fid) => ['.classeur', 'annotations', fid + '.json'];
const attente = (fid) => 'classeur.annot.attente.' + fid;

export function brancherAnnotations({ doc, pages, body, el, f, drive, cleanup, dossier = [], rafraichir = () => {} }) {
  const bar = el.querySelector('.vbar');
  const btn = document.createElement('button');
  btn.className = 'icon-btn'; btn.title = 'Annoter'; btn.setAttribute('aria-label', 'Annoter'); btn.innerHTML = I.edit;
  bar.insertBefore(btn, bar.querySelector('[data-v="download"]'));
  let actif = false, visibles = true, empreintes = null, docAnnot = null, etag = null, calques = [], outil = 'stylo', couleur = COULEURS[0], epaisseur = 3, doigt = false, penVu = 0, sel = null;
  const hist = new Map(); // index de page → historique
  const layers = new Map();

  // ---------- empreintes des pages (texte + vignette) ----------
  async function calculerEmpreintes() {
    const out = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const p = await doc.getPage(n), v = p.getViewport({ scale: 1 }), tc = await p.getTextContent().catch(() => ({ items: [] }));
      const vs = p.getViewport({ scale: 16 / v.width }), cv = document.createElement('canvas'); cv.width = 16; cv.height = Math.max(1, Math.round(vs.height));
      await p.render({ canvasContext: cv.getContext('2d'), viewport: vs }).promise.catch(() => {});
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, vig = [];
      for (let i = 0; i < d.length; i += 4) vig.push(Math.round((d[i] + d[i + 1] + d[i + 2]) / 3));
      out.push(A.empreintePage({ w: v.width, h: v.height, texte: tc.items.map((x) => x.str).join(' '), vignette: vig }));
    }
    return out;
  }
  async function charger() {
    let r = null; try { r = await enFond(() => drive.readJson(chemin(f.id))); } catch {}
    docAnnot = r?.data || null; etag = r?.etag || null;
    const local = localStorage.getItem(attente(f.id)); // modification hors ligne pas encore envoyée
    if (local) { try { docAnnot = JSON.parse(local); } catch {} }
    calques = docAnnot?.calques || [];
  }
  const calqueDe = (i) => { const { parPage } = A.reattribuer(calques, empreintes); return parPage.get(i) || null; };
  const traitsDe = (i) => calqueDe(i)?.traits || [];
  function poserTraits(i, traits) {
    const e = empreintes[i], rang = A.rangDe(empreintes, i), c = calqueDe(i);
    // pierres tombales : un trait effacé ne revient pas par la fusion avec un autre appareil ; « Annuler » le rétablit
    const avant = new Set((c?.traits || []).map((t) => t.id)), apres = new Set(traits.map((t) => t.id));
    const supprimes = [...new Set([...(c?.supprimes || []), ...[...avant].filter((x) => !apres.has(x))])].filter((x) => !apres.has(x));
    calques = c ? calques.map((x) => (x === c ? { ...x, traits, supprimes, voisins: A.voisinsDe(empreintes, i) } : x)) : [...calques, { empreinte: e, rang, voisins: A.voisinsDe(empreintes, i), traits, supprimes }];
    dessiner(i); planifierEnvoi();
  }
  function historiqueDe(i) { if (!hist.has(i)) hist.set(i, A.historique(traitsDe(i))); return hist.get(i); }
  const faire = (i, traits) => { historiqueDe(i).faire(traits); poserTraits(i, traits); };

  // ---------- enregistrement (différé, sûr hors ligne, fusion si conflit) ----------
  let minuterie = 0;
  function planifierEnvoi() { clearTimeout(minuterie); const d = A.enregistrer(docAnnot, calques); localStorage.setItem(attente(f.id), JSON.stringify(d)); minuterie = setTimeout(envoyer, 1500); }
  async function envoyer() {
    const d = A.enregistrer(docAnnot, calques);
    try { etag = await enFond(() => drive.writeJson(chemin(f.id), d, etag)); docAnnot = d; localStorage.removeItem(attente(f.id)); }
    catch (e) {
      if (e.status === 412) { // un autre appareil a écrit : union des traits par identifiant, rien n'est perdu
        const r = await enFond(() => drive.readJson(chemin(f.id))).catch(() => null);
        calques = A.fusionnerCalques(calques, r?.data?.calques || []); hist.clear(); toutDessiner();
        etag = r?.etag || null; docAnnot = r?.data || docAnnot; toast('Annotations fusionnées avec celles d’un autre appareil'); return envoyer();
      }
      // hors ligne : reste dans le stockage local, renvoyé à la prochaine ouverture
    }
  }
  cleanup.push(() => { clearTimeout(minuterie); if (localStorage.getItem(attente(f.id))) envoyer(); });

  // ---------- rendu SVG ----------
  function layer(i) {
    let s = layers.get(i); if (s?.isConnected) return s;
    const d = pages[i], ratio = (d.offsetHeight || 1) / (d.offsetWidth || 1);
    s = document.createElementNS(NS, 'svg'); s.setAttribute('class', 'vannot'); s.setAttribute('viewBox', `0 0 1 ${ratio}`); s.setAttribute('preserveAspectRatio', 'none');
    s.dataset.ratio = ratio; d.appendChild(s); layers.set(i, s); brancherGestes(s, i); return s;
  }
  function forme(t, r) {
    const P = t.points.map(([x, y]) => [x, y * r]), w = (t.epaisseur || 3) / 1000, g = document.createElementNS(NS, t.type === 'texte' ? 'text' : t.type === 'rect' ? 'rect' : t.type === 'ellipse' ? 'ellipse' : 'path');
    const st = (k, v) => g.setAttribute(k, v);
    if (t.type === 'texte') { st('x', P[0][0]); st('y', P[0][1]); st('font-size', (t.taille || 0.025) * r / r); st('fill', t.couleur); g.textContent = t.texte; }
    else if (t.type === 'rect') { const [a, b] = [P[0], P[P.length - 1]]; st('x', Math.min(a[0], b[0])); st('y', Math.min(a[1], b[1])); st('width', Math.abs(b[0] - a[0])); st('height', Math.abs(b[1] - a[1])); }
    else if (t.type === 'ellipse') { const [a, b] = [P[0], P[P.length - 1]]; st('cx', (a[0] + b[0]) / 2); st('cy', (a[1] + b[1]) / 2); st('rx', Math.abs(b[0] - a[0]) / 2); st('ry', Math.abs(b[1] - a[1]) / 2); }
    else if (t.type === 'ligne' || t.type === 'fleche') { const [a, b] = [P[0], P[P.length - 1]]; let dd = `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`;
      if (t.type === 'fleche') { const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), L = 0.025; dd += `M${b[0]} ${b[1]}L${b[0] - L * Math.cos(ang - 0.45)} ${b[1] - L * Math.sin(ang - 0.45)}M${b[0]} ${b[1]}L${b[0] - L * Math.cos(ang + 0.45)} ${b[1] - L * Math.sin(ang + 0.45)}`; } st('d', dd); }
    else st('d', P.map(([x, y], k) => `${k ? 'L' : 'M'}${x} ${y}`).join(''));
    if (t.type !== 'texte') { st('fill', 'none'); st('stroke', t.couleur); st('stroke-width', t.type === 'surligneur' ? w * 5 : w); st('stroke-linecap', 'round'); st('stroke-linejoin', 'round'); if (t.type === 'surligneur') st('stroke-opacity', '0.35'); }
    if (sel && sel.id === t.id) { st('class', 'vannot-sel'); }
    return g;
  }
  function dessiner(i) {
    const s = layer(i), r = Number(s.dataset.ratio); s.innerHTML = '';
    if (!visibles) return;
    for (const t of traitsDe(i)) s.appendChild(forme(t, r));
    if (sel?.page === i) { const b = A.boite(sel.t), h = document.createElementNS(NS, 'rect');
      for (const [k, v] of [['x', b.x1 - 0.012], ['y', b.y1 * r - 0.012], ['width', 0.024], ['height', 0.024], ['class', 'vannot-poignee']]) h.setAttribute(k, v); s.appendChild(h); }
  }
  const toutDessiner = () => pages.forEach((_, i) => { if (pages[i].offsetParent !== null) dessiner(i); });

  // ---------- texte : éditeur intégré à la page (Entrée valide, Échap annule ; jamais de boîte système) ----------
  function saisirTexte(i, p) {
    const d = pages[i], ta = document.createElement('textarea'); ta.className = 'vannot-texte'; ta.rows = 1;
    Object.assign(ta.style, { left: p[0] * 100 + '%', top: p[1] * 100 + '%', color: couleur });
    d.appendChild(ta); setTimeout(() => ta.focus(), 0);
    let fini = false;
    const valider = (garder) => { if (fini) return; fini = true; const v = ta.value.trim(); ta.remove();
      if (garder && v) faire(i, [...traitsDe(i), { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), type: 'texte', couleur, points: [p], texte: v, taille: 0.012 + epaisseur * 0.004 }]); };
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); valider(true); } if (e.key === 'Escape') valider(false); };
    ta.onblur = () => valider(true);
  }

  // ---------- export : copie annotée (nouveau fichier), l'original n'est jamais réécrit ----------
  const exporter = () => attendre(null, 'Préparation de la copie annotée…', async (dire) => {
    try {
      const { PDFDocument, StandardFonts, rgb } = await import('../vendor/pdf-lib.mjs');
      const src = await drive.blob(f.id); if (!src) throw new Error('PDF indisponible hors connexion');
      const pdf = await PDFDocument.load(await src.arrayBuffer(), { ignoreEncryption: true }), font = await pdf.embedFont(StandardFonts.Helvetica);
      const coul = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
      const { parPage } = A.reattribuer(calques, empreintes);
      for (const [i, c] of parPage) {
        const pg = pdf.getPage(i), { width: W, height: H } = pg.getSize(), rot = pg.getRotation().angle, P = (pt) => A.versPdf(pt, W, H, rot);
        const vu = rot % 180 ? H : W; // largeur affichée, pour l'épaisseur et la taille du texte
        for (const t of c.traits) {
          const col = coul(t.couleur || '#111111'), ep = Math.max(0.5, (t.epaisseur || 3) / 1000 * vu * (t.type === 'surligneur' ? 5 : 1)), op = t.type === 'surligneur' ? 0.35 : 1;
          const ligne = (a, b) => { const [x1, y1] = P(a), [x2, y2] = P(b); pg.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: ep, color: col, opacity: op, lineCap: 1 }); };
          const [a, b] = [t.points[0], t.points[t.points.length - 1]];
          if (t.type === 'texte') { const [x, y] = P(t.points[0]); const sz = (t.taille || 0.025) * vu; pg.drawText(String(t.texte).replace(/[^\u0020-\u00ff\u0152\u0153\u2019\u2026]/g, '?'), { x, y: y - sz, size: sz, font, color: col, rotate: { type: 'degrees', angle: rot } }); }
          else if (t.type === 'rect') { const c4 = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]]; c4.forEach((q, k) => ligne(q, c4[(k + 1) % 4])); }
          else if (t.type === 'ellipse') { const n = 48, cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, rx = Math.abs(b[0] - a[0]) / 2, ry = Math.abs(b[1] - a[1]) / 2;
            for (let k = 0; k < n; k++) ligne([cx + rx * Math.cos(2 * Math.PI * k / n), cy + ry * Math.sin(2 * Math.PI * k / n)], [cx + rx * Math.cos(2 * Math.PI * (k + 1) / n), cy + ry * Math.sin(2 * Math.PI * (k + 1) / n)]); }
          else if (t.type === 'ligne' || t.type === 'fleche') { ligne(a, b); if (t.type === 'fleche') { const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), L = 0.025; for (const s of [-0.45, 0.45]) ligne(b, [b[0] - L * Math.cos(ang + s), b[1] - L * Math.sin(ang + s)]); } }
          else for (let k = 1; k < t.points.length; k++) ligne(t.points[k - 1], t.points[k]);
        }
      }
      const nom = f.name.replace(/\.pdf$/i, '') + ' (annoté).pdf';
      dire('Enregistrement de la copie…'); await drive.upload(dossier, nom, new Blob([await pdf.save()], { type: 'application/pdf' }));
      toast(`Copie enregistrée : « ${nom} » (l’original n’a pas changé)`); rafraichir();
    } catch (e) { toast('Export impossible : ' + e.message, { error: true }); }
  });

  // ---------- versions : choisir dans une feuille ----------
  function choisirVersion() {
    const v = docAnnot?.versions || [];
    if (!v.length) return toast('Aucune version précédente');
    const sh = openSheet(`<div class="sheet-head"><h3>Versions des annotations</h3><button class="icon-btn" data-close aria-label="Fermer">${I.x}</button></div>
      <p class="muted small">Restaurer remplace les annotations actuelles, qui restent elles-mêmes restaurables.</p>
      <div class="menu">${v.map((x, n) => `<button data-n="${n}"><span>${new Date(x.le).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${x.calques.reduce((s, c) => s + c.traits.length, 0)} trait(s)</span></button>`).reverse().join('')}</div>`);
    sh.addEventListener('click', (e) => { const b = e.target.closest('[data-n]'); if (!b) return; const n = Number(b.dataset.n);
      docAnnot = A.restaurer(docAnnot, n); calques = docAnnot.calques; hist.clear(); closeSheet(); toutDessiner(); planifierEnvoi(); toast('Version restaurée'); });
  }

  // ---------- gestes ----------
  function brancherGestes(s, i) {
    let encours = null, glisse = null, defile = null;
    const pt = (e) => { const b = s.getBoundingClientRect(); return [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height]; };
    s.addEventListener('pointerdown', (e) => {
      if (!actif) return;
      if (e.pointerType === 'pen') penVu = Date.now();
      // protection de la paume : stylet vu → le doigt fait défiler ; sinon il dessine seulement si « au doigt » est choisi
      if (e.pointerType === 'touch' && (!doigt || Date.now() - penVu < 3000)) { defile = { y: e.clientY, top: body.scrollTop }; s.setPointerCapture(e.pointerId); return; }
      e.preventDefault(); s.setPointerCapture(e.pointerId);
      const p = pt(e);
      if (outil === 'gomme') { const tr = traitsDe(i), n = A.gommer(tr, p); if (n !== tr) faire(i, n); return; }
      if (outil === 'selection') {
        const t = A.aPoint(traitsDe(i), p);
        if (sel?.page === i) { const b = A.boite(sel.t); if (Math.abs(p[0] - b.x1) < 0.03 && Math.abs(p[1] - b.y1) < 0.03) { glisse = { mode: 'taille', p0: p, t0: sel.t, b }; return; } }
        sel = t ? { page: i, id: t.id, t } : null; dessiner(i); if (t) glisse = { mode: 'deplacer', p0: p, t0: t }; return;
      }
      if (outil === 'texte') { saisirTexte(i, p); return; }
      encours = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), type: outil, couleur, epaisseur, points: [p] };
    });
    s.addEventListener('pointermove', (e) => {
      if (defile) { body.scrollTop = defile.top - (e.clientY - defile.y); return; }
      const p = pt(e);
      if (glisse) { const dx = p[0] - glisse.p0[0], dy = p[1] - glisse.p0[1];
        const t = glisse.mode === 'deplacer' ? A.transformer(glisse.t0, { dx, dy }) : A.transformer(glisse.t0, { sx: Math.max(0.1, (glisse.b.x1 - glisse.b.x0 + dx) / (glisse.b.x1 - glisse.b.x0)), sy: Math.max(0.1, (glisse.b.y1 - glisse.b.y0 + dy) / (glisse.b.y1 - glisse.b.y0)) });
        sel = { page: i, id: t.id, t }; const tr = traitsDe(i).map((x) => (x.id === t.id ? t : x)); calques = calques.map((c) => (c === calqueDe(i) ? { ...c, traits: tr } : c)); dessiner(i); return; }
      if (!encours) return;
      if (['stylo', 'surligneur'].includes(encours.type)) encours.points.push(p); else encours.points = [encours.points[0], p];
      const s2 = layer(i), r = Number(s2.dataset.ratio); s2.querySelector('.vannot-tmp')?.remove(); const g = forme(encours, r); g.classList.add('vannot-tmp'); s2.appendChild(g);
    });
    const fin = () => {
      if (defile) { defile = null; return; }
      if (glisse) { const t = sel?.t; glisse = null; if (t) faire(i, traitsDe(i)); return; }
      if (!encours) return; const t = encours; encours = null;
      if (t.points.length > 1 || ['stylo', 'surligneur'].includes(t.type)) faire(i, [...traitsDe(i), t]); else dessiner(i);
    };
    s.addEventListener('pointerup', fin); s.addEventListener('pointercancel', fin);
  }

  // ---------- barre d'outils ----------
  const barre = document.createElement('div'); barre.className = 'vannot-barre'; barre.hidden = true;
  const outils = [['stylo', 'Stylo'], ['surligneur', 'Surligneur'], ['gomme', 'Gomme'], ['ligne', 'Trait'], ['fleche', 'Flèche'], ['rect', 'Rectangle'], ['ellipse', 'Ellipse'], ['texte', 'Texte'], ['selection', 'Sélection']];
  const page = () => { const top = body.scrollTop + body.clientHeight / 3; let n = 0; pages.forEach((d, k) => { if (d.offsetTop <= top) n = k; }); return n; };
  function barreHtml() {
    barre.innerHTML = `<div class="va-l">${outils.map(([k, l]) => `<button class="va-b ${outil === k ? 'on' : ''}" data-o="${k}">${l}</button>`).join('')}</div>
      <div class="va-l">${COULEURS.map((c) => `<button class="va-c ${couleur === c ? 'on' : ''}" style="background:${c}" data-c="${c}" aria-label="Couleur ${c}"></button>`).join('')}
        <input type="range" min="1" max="12" value="${epaisseur}" data-ep aria-label="Épaisseur"></div>
      <div class="va-l"><button class="va-b" data-a="annuler">Annuler</button><button class="va-b" data-a="retablir">Rétablir</button><button class="va-b" data-a="voir">${visibles ? 'Masquer' : 'Afficher'}</button>
        <button class="va-b ${doigt ? 'on' : ''}" data-a="doigt">Au doigt</button><button class="va-b" data-a="versions">Versions</button><button class="va-b" data-a="exporter">Exporter une copie</button>${sel ? '<button class="va-b" data-a="suppr">Supprimer</button>' : ''}<button class="va-b va-fin" data-a="fin">Terminé</button></div>`;
  }
  barre.addEventListener('click', (e) => {
    const o = e.target.closest('[data-o]'), c = e.target.closest('[data-c]'), a = e.target.closest('[data-a]')?.dataset.a;
    if (o) { outil = o.dataset.o; if (outil !== 'selection') { sel = null; toutDessiner(); } }
    if (c) couleur = c.dataset.c;
    const i = page();
    if (a === 'annuler') poserTraits(i, historiqueDe(i).annuler());
    if (a === 'retablir') poserTraits(i, historiqueDe(i).retablir());
    if (a === 'voir') { visibles = !visibles; toutDessiner(); }
    if (a === 'doigt') doigt = !doigt;
    if (a === 'suppr' && sel) { const p = sel.page; faire(p, traitsDe(p).filter((t) => t.id !== sel.id)); sel = null; }
    if (a === 'versions') choisirVersion();
    if (a === 'exporter') exporter();
    if (a === 'fin') return basculer(false);
    barreHtml();
  });
  barre.addEventListener('input', (e) => { if (e.target.dataset.ep != null) epaisseur = Number(e.target.value); });
  el.appendChild(barre);

  async function basculer(on) {
    actif = on; btn.classList.toggle('on', on); barre.hidden = !on; el.classList.toggle('annote', on);
    if (on && !empreintes) [empreintes] = await attendre(null, 'Préparation des annotations…', () => Promise.all([calculerEmpreintes(), charger()]));
    if (!on) { sel = null; if (localStorage.getItem(attente(f.id))) envoyer(); }
    barreHtml(); toutDessiner();
  }
  btn.onclick = () => basculer(!actif);
  // affichage des annotations existantes même hors mode annotation
  // annotations dont la page est indiscernable (pages identiques réorganisées) : jamais placées au hasard, gardées, signalées
  const signalerAmbigus = () => { const { ambigus, orphelins } = A.reattribuer(calques, empreintes); const n = ambigus.length + orphelins.length;
    if (n) toast(`${n > 1 ? `Les annotations de ${n} pages` : 'Les annotations d’une page'} n’ont pas retrouvé leur place. Elles sont gardées.`, { ms: 9000, action: 'Les replacer', onAction: placer }); };
  /** Une page annotée à la fois : ses traits posés sur chaque page possible ; toucher la bonne suffit. */
  async function placer() {
    const { ambigus, orphelins } = A.reattribuer(calques, empreintes), c = [...ambigus, ...orphelins].find((x) => x.traits?.length); if (!c) return closeSheet();
    const l = A.candidates(c, empreintes), s = openSheet(`<div class="sheet-head"><h3>Sur quelle page étaient ces traits ?</h3><button class="icon-btn" data-close aria-label="Plus tard">${I.x}</button></div><div class="va-pages">${l.map((i) => `<button type="button" data-i="${i}"><span class="va-vue"></span><b>Page ${i + 1}</b></button>`).join('')}</div>`, { wide: true });
    s.querySelector('.va-pages').onclick = (e) => { const b = e.target.closest('[data-i]'); if (!b) return; const i = Number(b.dataset.i); calques = A.replacer(calques, c, empreintes, i); hist.delete(i); planifierEnvoi(); toutDessiner(); closeSheet(); pages[i].scrollIntoView({ block: 'center' }); const r = A.reattribuer(calques, empreintes), reste = [...r.ambigus, ...r.orphelins].filter((x) => x.traits?.length).length; if (reste) setTimeout(placer, 400); else toast('Tout a retrouvé sa place'); };
    for (const b of s.querySelectorAll('[data-i]')) { const p = await doc.getPage(Number(b.dataset.i) + 1); if (!b.isConnected) return; const v0 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: 260 / v0.width }), cv = document.createElement('canvas'), r = v0.height / v0.width, g = document.createElementNS(NS, 'svg'); cv.width = Math.round(v.width); cv.height = Math.round(v.height); g.setAttribute('viewBox', `0 0 1 ${r}`); g.setAttribute('preserveAspectRatio', 'none'); for (const t of c.traits) g.appendChild(forme(t, r)); b.querySelector('.va-vue').append(cv, g); await p.render({ canvasContext: cv.getContext('2d'), viewport: v }).promise.catch(() => {}); }
  }
  (async () => { await charger(); if (!calques.length) return; empreintes = await calculerEmpreintes(); toutDessiner(); signalerAmbigus(); })();
  return { redessiner: toutDessiner };
}
