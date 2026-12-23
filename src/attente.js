// « N'importe quoi qui va faire attendre doit avoir quelque chose qui indique que l'acte est en cours » (Hamza, 23/12/2026).
// Le bouton touché tourne et dit l'étape ; s'il n'est plus à l'écran, une pastille en haut le dit ; long : la pastille rassure.
// Filet : un échange avec OneDrive né d'un geste et oublié par l'écran montre la pastille. Fichier identique dans Classeur (src/attente.js).
const LENT = 8000, actifs = new Set();
let fond = 0, echanges = 0, geste = -1e9, horloge = null, pastille = null;
const vu = (el) => !!el?.isConnected && (el.checkVisibility ? el.checkVisibility() : true);
const rond = '<i class="att-rond" aria-hidden="true"></i>';

function style() {
  if (document.getElementById('att-style')) return;
  const s = document.createElement('style'); s.id = 'att-style';
  s.textContent = `.att-rond, .charge::before { content: ''; display: inline-block; flex: none; width: 1em; height: 1em; box-sizing: border-box; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: att-tour .8s linear infinite; vertical-align: -.15em; }
.charge::before { margin-right: .55em; } @keyframes att-tour { to { transform: rotate(360deg); } }
[aria-busy="true"].att { opacity: 1 !important; cursor: progress; } .att .att-t { margin-left: .5em; }
#attente { position: fixed; z-index: 1000; left: 50%; top: calc(10px + env(safe-area-inset-top)); transform: translateX(-50%); display: flex; align-items: center; gap: 10px; width: max-content; max-width: calc(100vw - 32px); box-sizing: border-box; padding: 9px 16px; border-radius: 22px; background: var(--text, #1c1a17); color: var(--bg, #fff); font-size: 14px; line-height: 1.3; box-shadow: 0 4px 18px rgb(0 0 0 / .22); pointer-events: none; }
#attente[hidden] { display: none; } #attente small { display: block; opacity: .75; font-size: 12px; }
@media (prefers-reduced-motion: reduce) { .att-rond, .charge::before { animation-duration: 2.4s; } }`;
  document.head.append(s);
}
function peindre() {
  const t = Date.now(), l = [...actifs].filter((a) => t - a.debut >= a.delai);
  for (const a of l) if (a.bouton && vu(a.el)) {
    if (!a.pose) { a.pose = document.createElement('span'); a.pose.className = 'att-t'; a.avant = [...a.el.childNodes]; const r = document.createElement('i'); r.className = 'att-rond'; a.el.classList.add('att'); a.el.replaceChildren(r, a.pose); }
    if (a.pose.textContent !== a.texte) a.pose.textContent = a.texte;
  }
  const a = l.filter((x) => !(x.bouton && vu(x.el)) || t - x.debut > LENT).pop();
  if (a && !pastille?.isConnected) { pastille = document.createElement('div'); pastille.id = 'attente'; pastille.setAttribute('role', 'status'); document.body.append(pastille); }
  if (pastille) {
    pastille.hidden = !a; document.body.classList.toggle('en-attente', !!a);
    const aide = a && t - a.debut > LENT ? (navigator.onLine === false ? 'Pas de réseau pour l’instant' : 'Plus long que d’habitude, mais ça continue') : '', cle = a ? a.texte + '|' + aide : '';
    if (pastille.cle !== cle) { pastille.cle = cle; pastille.innerHTML = a ? rond + '<span></span>' : ''; if (a) { const s = pastille.lastChild; s.textContent = a.texte; if (aide) { const p = document.createElement('small'); p.textContent = aide; s.append(p); } } }
  }
  if (!actifs.size) { clearInterval(horloge); horloge = null; }
}
function ouvrir(a) { style(); actifs.add(a); horloge ||= setInterval(peindre, 250); if (a.delai) setTimeout(peindre, a.delai); else peindre(); return a; }
function finir(a) {
  actifs.delete(a);
  if (a.pose && a.pose.isConnected && a.pose.parentNode === a.el) { a.el.classList.remove('att'); a.el.replaceChildren(...a.avant); }
  peindre();
}
/**
 * Fait fn(dire) en le montrant. el : le bouton touché (ou null : pastille). dire('2/3 · …') : l'étape suivante.
 * Un second toucher pendant ce temps ne relance rien. L'erreur de fn est rendue telle quelle à l'écran qui appelle.
 */
export async function attendre(el, texte, fn) {
  if (el?.getAttribute?.('aria-busy') === 'true') return undefined;
  const bouton = el?.tagName === 'BUTTON', a = ouvrir({ el, bouton, texte, debut: Date.now(), delai: bouton ? 120 : 300 });
  if (bouton) { a.off = el.disabled; el.disabled = true; el.setAttribute('aria-busy', 'true'); }
  try { return await fn((t) => { a.texte = t; if (Date.now() - a.debut >= a.delai) peindre(); }); }
  finally { finir(a); if (bouton) { el.disabled = a.off; el.removeAttribute('aria-busy'); } }
}
/** Travail que personne n'attend (synchro périodique, préchargements) : jamais montré par le filet. */
export async function enFond(fn) { fond++; try { return await fn(); } finally { fond--; } }
/** Filet, appelé au début de chaque échange avec OneDrive ; rend la fonction à appeler à la fin. */
let filet = null, fermeture = null;
export function echange() {
  const suivi = echanges > 0 || filet || Date.now() - geste < 3000;
  if (typeof document === 'undefined' || fond || !suivi || [...actifs].some((a) => a !== filet)) return () => {};
  echanges++; clearTimeout(fermeture); filet ||= ouvrir({ texte: 'Un instant…', debut: Date.now(), delai: 700 });
  let clos = false;
  return () => { if (clos) return; clos = true; if (--echanges) return; clearTimeout(fermeture); fermeture = setTimeout(() => { if (filet && !echanges) { finir(filet); filet = null; } }, 300); };
}
if (typeof addEventListener === 'function' && typeof document !== 'undefined') for (const t of ['pointerup', 'click', 'change', 'keydown']) addEventListener(t, (e) => { if (e.isTrusted && (t !== 'keydown' || e.key === 'Enter')) geste = Date.now(); }, true);
