// D01 · Annotations dans le lecteur PDF (prototype, désactivé par défaut : Réglages › Annotations).
// Calque SVG par page, coordonnées 0–1, attaché à l'empreinte de la page (annotations-core.js). Le PDF n'est jamais réécrit.
// Rangement : .classeur/annotations/<id du fichier>.json (versions précédentes restaurables). Hors ligne : gardé sur
// l'appareil et renvoyé à la prochaine ouverture. Deux appareils : en cas d'écriture concurrente, union des traits (rien perdu).
import * as A from './annotations-core.js';
import { I, toast } from './ui.js';

const COULEURS = ['#1b2a6b', '#d7263d', '#1f9a52', '#f08a12', '#e0409a', '#7b4fd0', '#111111', '#ffd400'];
const NS = 'http://www.w3.org/2000/svg';
const chemin = (fid) => ['.classeur', 'annotations', fid + '.json'];
const attente = (fid) => 'classeur.annot.attente.' + fid;

export function brancherAnnotations({ doc, pages, body, el, f, drive, cleanup }) {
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
    let r = null; try { r = await drive.readJson(chemin(f.id)); } catch {}
    docAnnot = r?.data || null; etag = r?.etag || null;
    const local = localStorage.getItem(attente(f.id)); // modification hors ligne pas encore envoyée
    if (local) { try { docAnnot = JSON.parse(local); } catch {} }
    calques = docAnnot?.calques || [];
  }
  const calqueDe = (i) => { const { parPage } = A.reattribuer(calques, empreintes); return parPage.get(i) || null; };
  const traitsDe = (i) => calqueDe(i)?.traits || [];
  function poserTraits(i, traits) {
    const e = empreintes[i], rang = A.rangDe(empreintes, i), c = calqueDe(i);
    calques = c ? calques.map((x) => (x === c ? { ...x, traits } : x)) : [...calques, { empreinte: e, rang, traits }];
    dessiner(i); planifierEnvoi();
  }
  function historiqueDe(i) { if (!hist.has(i)) hist.set(i, A.historique(traitsDe(i))); return hist.get(i); }
  const faire = (i, traits) => { historiqueDe(i).faire(traits); poserTraits(i, traits); };

  // ---------- enregistrement (différé, sûr hors ligne, fusion si conflit) ----------
  let minuterie = 0;
  function planifierEnvoi() { clearTimeout(minuterie); const d = A.enregistrer(docAnnot, calques); localStorage.setItem(attente(f.id), JSON.stringify(d)); minuterie = setTimeout(envoyer, 1500); }
  async function envoyer() {
    const d = A.enregistrer(docAnnot, calques);
    try { etag = await drive.writeJson(chemin(f.id), d, etag); docAnnot = d; localStorage.removeItem(attente(f.id)); }
    catch (e) {
      if (e.status === 412) { // un autre appareil a écrit : union des traits par identifiant, rien n'est perdu
        const r = await drive.readJson(chemin(f.id)).catch(() => null), autre = r?.data?.calques || [];
        for (const c of autre) { const m = calques.find((x) => x.empreinte === c.empreinte && x.rang === c.rang); if (!m) calques.push(c); else { const ids = new Set(m.traits.map((t) => t.id)); m.traits.push(...c.traits.filter((t) => !ids.has(t.id))); } }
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
      if (outil === 'texte') { const txt = prompt('Texte'); if (txt && txt.trim()) faire(i, [...traitsDe(i), { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), type: 'texte', couleur, points: [p], texte: txt.trim(), taille: 0.012 + epaisseur * 0.004 }]); return; }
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
        <button class="va-b ${doigt ? 'on' : ''}" data-a="doigt">Au doigt</button><button class="va-b" data-a="versions">Versions</button>${sel ? '<button class="va-b" data-a="suppr">Supprimer</button>' : ''}<button class="va-b va-fin" data-a="fin">Terminé</button></div>`;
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
    if (a === 'versions') {
      const v = docAnnot?.versions || [];
      if (!v.length) toast('Aucune version précédente');
      else { const k = prompt(`Restaurer quelle version ? (1 = la plus ancienne, ${v.length} = la plus récente)\n${v.map((x, n) => `${n + 1} · ${new Date(x.le).toLocaleString('fr-FR')}`).join('\n')}`);
        const n = Number(k) - 1; if (v[n]) { docAnnot = A.restaurer(docAnnot, n); calques = docAnnot.calques; hist.clear(); toutDessiner(); planifierEnvoi(); toast('Version restaurée (l’actuelle reste dans les versions)'); } }
    }
    if (a === 'fin') return basculer(false);
    barreHtml();
  });
  barre.addEventListener('input', (e) => { if (e.target.dataset.ep != null) epaisseur = Number(e.target.value); });
  el.appendChild(barre);

  async function basculer(on) {
    actif = on; btn.classList.toggle('on', on); barre.hidden = !on; el.classList.toggle('annote', on);
    if (on && !empreintes) { toast('Préparation des annotations…'); [empreintes] = await Promise.all([calculerEmpreintes(), charger()]); }
    if (!on) { sel = null; if (localStorage.getItem(attente(f.id))) envoyer(); }
    barreHtml(); toutDessiner();
  }
  btn.onclick = () => basculer(!actif);
  // affichage des annotations existantes même hors mode annotation
  (async () => { await charger(); if (!calques.length) return; empreintes = await calculerEmpreintes(); toutDessiner(); })();
  return { redessiner: toutDessiner };
}
