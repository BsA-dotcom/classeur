// Lecture des PDF et des photos par l'assistant : l'image de chaque page (schémas, formules, écriture à la main) et son texte.
//
// ChatGPT ne peut pas ouvrir un lien de téléchargement OneDrive. Un Worker gratuit n'a pas le temps de calcul pour dessiner un PDF :
// c'est le navigateur de Cloudflare (Browser Run, liaison BROWSER) qui ouvre la page /rendu de ce connecteur et y dessine les pages
// avec pdf.js, le moteur de l'app Classeur. Rien n'est enregistré ni recopié. Le lien temporaire du fichier est donné au navigateur
// hors de l'adresse (jamais dans une URL ni un journal), et n'est jamais montré à l'assistant.

export const PAR_APPEL = 5;           // pages par appel : images lisibles, réponse de taille raisonnable
const COTE = 1754;                    // grand côté en pixels : A4 à 150 points par pouce
const MAX = 60 * 1048576;             // au-delà, le navigateur n'aurait pas le temps de tout recevoir
export const IMAGES = ['jpg', 'jpeg', 'png', 'webp', 'gif'];

/** « 3 », « 2-4 », « 1,5-7 » → numéros croissants, sans doublon ; vide → null (depuis le début). */
export function lirePlage(t) {
  const s = String(t ?? '').replace(/\s/g, ''); if (!s) return null;
  const out = new Set();
  for (const m of s.split(/[,;]/).filter(Boolean)) {
    const r = /^(\d{1,5})(?:[-–](\d{1,5}))?$/.exec(m), a = r && +r[1], b = r && +(r[2] || r[1]);
    if (!r || a < 1 || b < a) throw new Error(`Pages incomprises : « ${t} ». Exemples : 3 ; 2-4 ; 1,5-7`);
    for (let i = a; i <= b && out.size < 500; i++) out.add(i);
  }
  return [...out].sort((x, y) => x - y);
}

/** Page ouverte par le navigateur de Cloudflare. Sans demande, elle ne fait rien. */
export const pageRendu = () => new Response(`<!doctype html><html lang="fr"><meta charset="utf-8"><title>Rendu Classeur</title><body><script type="module">
const dire = (o) => { const s = document.createElement('script'); s.type = 'application/json'; s.id = 'resultat'; s.textContent = JSON.stringify(o).replace(/</g, '\\\\u003c'); document.body.append(s); };
const image = async (c) => { const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.82)); return (await new Promise((ok) => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(b); })).split(',')[1]; };
const toile = (l, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(l)); c.height = Math.max(1, Math.round(h)); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); return [c, x]; };
async function lire({ url, photo, pages, par, cote }) {
  const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new Error('téléchargement refusé par OneDrive (' + r.status + ')');
  if (photo) { const b = await createImageBitmap(await r.blob()), k = Math.min(1, cote / Math.max(b.width, b.height)), [c, x] = toile(b.width * k, b.height * k); x.drawImage(b, 0, 0, c.width, c.height); return { total: 1, pages: [{ n: 1, texte: '', image: await image(c) }] }; }
  const P = await import('/pdf.min.mjs'); P.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  const doc = await P.getDocument({ data: new Uint8Array(await r.arrayBuffer()), cMapUrl: '/cmaps/', cMapPacked: true, standardFontDataUrl: '/standard_fonts/', wasmUrl: '/wasm/', iccUrl: '/iccs/', isEvalSupported: false }).promise;
  const total = doc.numPages, voulues = (pages || Array.from({ length: total }, (_, i) => i + 1)).filter((n) => n <= total), out = [];
  for (const n of voulues.slice(0, par)) {
    const p = await doc.getPage(n), v1 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: cote / Math.max(v1.width, v1.height) }), [c, x] = toile(v.width, v.height);
    await p.render({ canvasContext: x, canvas: c, viewport: v }).promise;
    const t = (await p.getTextContent()).items.map((i) => (i.str || '') + (i.hasEOL ? '\\n' : '')).join('').replace(/\\u0000/g, '').trim();
    out.push({ n, texte: t, image: await image(c) }); p.cleanup();
  }
  return { total, pages: out, reste: voulues.slice(par) };
}
let fait = false; window.lancer = () => { if (fait || !window.DEMANDE) return; fait = true; lire(window.DEMANDE).then(dire, (e) => dire({ erreur: e?.name === 'PasswordException' ? 'PDF protégé par un mot de passe' : e?.name === 'InvalidPDFException' ? 'PDF abîmé ou vide' : String(e?.message || e).replace(/https?:\\S+/g, '(lien)') })); };
window.lancer();
</script></body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });

const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** Fait dessiner les pages : { total, pages: [{ n, texte, image }], reste }. */
export async function rendre(env, origin, demande, pause = 10500) {
  if (!env.BROWSER) throw new Error('Lecture des pages indisponible sur ce serveur');
  const js = `window.DEMANDE=${JSON.stringify(demande).replace(/</g, '\\u003c')};window.lancer&&window.lancer()`;
  for (let essai = 1; ; essai++) {
    const r = await env.BROWSER.quickAction('content', { url: origin + '/rendu', addScriptTag: [{ content: js }], waitForSelector: { selector: '#resultat', timeout: 45000 }, gotoOptions: { waitUntil: 'load', timeout: 20000 } });
    const t = await r.text();
    if (r.status === 429) { // offre gratuite : une lecture toutes les 10 s, 10 min par jour
      if (essai < 3) { await attendre(pause); continue; }
      throw new Error('Trop de lectures d’affilée, ou temps gratuit du jour épuisé (10 min, remis à zéro à 0 h UTC). Réessaie dans une minute ; sinon, plus tard.');
    }
    if (!r.ok) { if (essai < 2) continue; throw new Error(`Le rendu des pages a échoué (${r.status}). Réessaie ; si cela dure, demande moins de pages.`); }
    let html = t; if (t.trimStart().startsWith('{')) html = JSON.parse(t).result || '';
    const a = html.indexOf('id="resultat"'), d = html.indexOf('>', a) + 1, f = html.indexOf('</script>', d);
    if (a < 0 || f < 0) { if (essai < 2) continue; throw new Error('Le rendu des pages n’a rien rendu. Réessaie avec moins de pages.'); }
    const o = JSON.parse(html.slice(d, f)); if (o.erreur) throw new Error('Lecture impossible : ' + o.erreur);
    return o;
  }
}

const suite = (l) => { const p = []; for (const n of l) { const d = p.at(-1); if (d && d[1] === n - 1) d[1] = n; else p.push([n, n]); } return p.map(([a, b]) => (a === b ? a : `${a}-${b}`)).join(','); };
/** Contenu MCP : informations, puis pour chaque page son texte et son image. */
export async function lirePages({ env, origin }, it, info, { photo = false, pages } = {}) {
  if (it.size > MAX) throw new Error(`Fichier trop lourd pour être lu ici (${info.taille}, 60 Mo au plus)`);
  const voulues = photo ? null : lirePlage(pages);
  const o = await rendre(env, origin, { url: it['@microsoft.graph.downloadUrl'], photo, pages: voulues, par: PAR_APPEL, cote: COTE });
  if (!o.pages.length) throw new Error(`Ce PDF a ${o.total} page(s) : aucune ne correspond à « ${pages} »`);
  const lues = suite(o.pages.map((p) => p.n)), reste = suite(o.reste || []);
  const tete = { ...info, ...(photo ? {} : { pages_du_pdf: o.total, pages_lues: lues, ...(reste ? { pages_restantes: reste, pour_la_suite: `rappelle lire_fichier avec pages = « ${suite(o.reste.slice(0, PAR_APPEL))} »` } : {}) }),
    note: photo ? 'La photo suit.' : 'Chaque page suit : texte extrait, puis image. L’image fait foi pour les formules, schémas, figures et écritures à la main ; le texte peut être vide (scan) ou désordonné.' };
  return [{ type: 'text', text: JSON.stringify(tete, null, 1) }, ...o.pages.flatMap((p) => [
    ...(photo ? [] : [{ type: 'text', text: `--- Page ${p.n}/${o.total} ---\n${p.texte || '(aucun texte dans le fichier : page numérisée, lire l’image)'}` }]),
    { type: 'image', data: p.image, mimeType: 'image/jpeg' }])];
}
