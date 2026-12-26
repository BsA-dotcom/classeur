import { esc } from './util.js';

// ---------- Icônes (traits simples, 24×24) ----------
const svg = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const I = {
  home: svg('<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  minus: svg('<path d="M5 12h14"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M4.2 7.5l2.1 1.2M17.7 15.3l2.1 1.2M4.2 16.5l2.1-1.2M17.7 8.7l2.1-1.2"/>'),
  clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  folder: svg('<path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/>'),
  folderPlus: svg('<path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M12 11v5M9.5 13.5h5"/>'),
  left: svg('<path d="m14.5 6-6 6 6 6"/>'),
  right: svg('<path d="m9.5 6 6 6-6 6"/>'),
  down: svg('<path d="m6 9.5 6 6 6-6"/>'),
  more: svg('<circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/>'),
  download: svg('<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14"/>'),
  print: svg('<path d="M7 9V4h10v5M7 17H5a1.5 1.5 0 0 1-1.5-1.5v-5A1.5 1.5 0 0 1 5 9h14a1.5 1.5 0 0 1 1.5 1.5v5A1.5 1.5 0 0 1 19 17h-2"/><path d="M7 14h10v6H7z"/>'),
  eye: svg('<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>'),
  open: svg('<path d="M14 4.5h5.5V10M19.5 4.5 11 13M18 14v4.5a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1H10"/>'),
  link: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  edit: svg('<path d="M4.5 19.5 5.3 16 15.8 5.5a1.8 1.8 0 0 1 2.6 0l.1.1a1.8 1.8 0 0 1 0 2.6L8 18.7z"/><path d="m14 7.3 2.7 2.7"/>'),
  trash: svg('<path d="M4.5 7h15M10 4h4M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12M10 11v5.5M14 11v5.5"/>'),
  x: svg('<path d="m6.5 6.5 11 11m0-11-11 11"/>'),
  check: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  sync: svg('<path d="M19.5 12a7.5 7.5 0 0 1-13.3 4.8M4.5 12a7.5 7.5 0 0 1 13.3-4.8"/><path d="M18.5 3.5v4h-4M5.5 20.5v-4h4"/>'),
  upload: svg('<path d="M12 15.5V4.5m0 0L7.5 9M12 4.5 16.5 9M5 19.5h14"/>'),
  camera: svg('<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="12.5" r="3.5"/>'),
  cloudOff: svg('<path d="M7 18.5h10.5a3.5 3.5 0 0 0 .6-7A6 6 0 0 0 7.2 9.6 4.5 4.5 0 0 0 7 18.5z"/><path d="m4 4 16 16"/>'),
  sort: svg('<path d="M7 5v14m0 0-3-3m3 3 3-3M17 19V5m0 0-3 3m3-3 3 3"/>'),
  spark: svg('<path d="M10 4.5 11.6 9a2 2 0 0 0 1.4 1.4l4.5 1.6-4.5 1.6a2 2 0 0 0-1.4 1.4L10 19.5 8.4 15a2 2 0 0 0-1.4-1.4L2.5 12 7 10.4A2 2 0 0 0 8.4 9z"/><path d="M18 3v4M16 5h4"/>'),
  filter: svg('<path d="M4 6h16M7 12h10M10 18h4"/>'),
};

// ---------- Notifications ----------
export function toast(msg, { action, onAction, error, ms = 3800 } = {}) {
  try { if (window.parent !== window && window.parent.mizanToast) return window.parent.mizanToast(msg, { action, onAction, ms }); } catch {} // dans Mizan : son message, à sa place
  const root = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' error' : '');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button class="toast-act">${esc(action)}</button>` : ''}`;
  root.appendChild(el);
  const kill = () => { el.classList.add('out'); setTimeout(() => el.remove(), 200); };
  el.querySelector('.toast-act')?.addEventListener('click', () => { kill(); onAction?.(); });
  setTimeout(kill, ms);
}

// ---------- Panneaux (fenêtre au centre sur PC, tiroir en bas sur téléphone) ----------
let current = null;
/** Une feuille ou un document prend tout l'écran de Mizan, barre du bas comprise. */
export const plein = (quoi, oui) => { try { if (window.parent !== window) window.parent.mizanPlein?.(quoi, oui); } catch {} };

export function openSheet(html, { onClose, wide } = {}) {
  closeSheet(true);
  const root = document.getElementById('sheet-root');
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `<div class="sheet-backdrop" data-close></div><div class="sheet${wide ? ' wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  root.appendChild(wrap);
  plein('feuille', true); requestAnimationFrame(() => wrap.classList.add('in'));
  const sheet = wrap.querySelector('.sheet');
  current = { wrap, onClose };
  if (!history.state?.sheet && !document.documentElement.classList.contains('integre')) history.pushState({ sheet: true }, ''); // dans Mizan : Retour passe par classeurRetour
  wrap.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });
  return sheet;
}

// keepHistory : on enchaîne sur un autre panneau, on garde l'entrée d'historique.
export function closeSheet(keepHistory) {
  if (!current) return;
  const c = current;
  current = null;
  c.wrap.classList.remove('in');
  setTimeout(() => { c.wrap.remove(); if (!current) plein('feuille', false); }, 180);
  if (!keepHistory && history.state?.sheet) history.back();
  c.onClose?.();
}

export const sheetOpen = () => !!current;

// Le bouton « retour » d'Android ferme le panneau au lieu de quitter la page.
window.addEventListener('popstate', () => { if (current) closeSheet(true); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && current) closeSheet(); });

export function confirmSheet({ title, text, ok = 'Confirmer', danger }) {
  return new Promise((resolve) => {
    let done = false;
    const s = openSheet(`
      <div class="sheet-head"><h3>${esc(title)}</h3></div>
      <div class="sheet-body"><p class="muted">${esc(text)}</p></div>
      <div class="sheet-foot"><span></span><div class="btns">
        <button class="btn" data-close>Annuler</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(ok)}</button>
      </div></div>`, { onClose: () => { if (!done) resolve(false); } });
    s.querySelector('[data-ok]').addEventListener('click', () => { done = true; resolve(true); closeSheet(); });
  });
}

export function promptSheet({ title, label, value = '', ok = 'Valider', placeholder = '' }) {
  return new Promise((resolve) => {
    let done = false;
    const s = openSheet(`
      <form class="prompt-form">
        <div class="sheet-head"><h3>${esc(title)}</h3></div>
        <div class="sheet-body"><label class="field"><span>${esc(label)}</span>
          <input name="v" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" required></label></div>
        <div class="sheet-foot"><span></span><div class="btns">
          <button type="button" class="btn" data-close>Annuler</button>
          <button class="btn primary">${esc(ok)}</button></div></div>
      </form>`, { onClose: () => { if (!done) resolve(null); } });
    const input = s.querySelector('input');
    setTimeout(() => { input.focus(); input.select(); }, 50);
    s.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      done = true;
      resolve(input.value.trim() || null);
      closeSheet();
    });
  });
}

// ---------- Sélecteur (remplace les listes déroulantes natives) ----------
// Téléphone : panneau en bas d'écran, grandes lignes lisibles. PC : menu sous le bouton.
// options : [{ v, l, dot?, hint? }]  →  Promise<valeur choisie | undefined>
let picker = null;
export function closePicker(v) {
  if (!picker) return;
  const p = picker;
  picker = null;
  p.el.classList.remove('in');
  setTimeout(() => p.el.remove(), 160);
  document.removeEventListener('keydown', p.onKey, true);
  window.removeEventListener('popstate', p.onPop);
  window.removeEventListener('resize', p.onPop);
  p.resolve(v);
}
export function choose({ title = '', options, value, anchor }) {
  closePicker();
  return new Promise((resolve) => {
    const mobile = matchMedia('(max-width: 860px)').matches;
    const el = document.createElement('div');
    el.className = 'picker' + (mobile ? ' bottom' : anchor ? '' : ' center');
    el.innerHTML = `<div class="picker-backdrop"></div>
      <div class="picker-panel" role="listbox" aria-label="${title.replace(/"/g, '&quot;')}">
        ${(mobile || !anchor) && title ? `<div class="picker-title">${title.replace(/</g, '&lt;')}</div>` : ''}
        <div class="picker-list">${options.map((o, i) => `
          <button type="button" class="picker-opt${o.v === value ? ' on' : ''}" data-i="${i}" role="option" aria-selected="${o.v === value}">
            ${o.dot ? `<i class="dot" style="--c:${o.dot}"${o.paper ? ' data-tint="paper"' : ''}></i>` : ''}
            <span class="picker-l">${String(o.l).replace(/</g, '&lt;')}${o.hint ? `<small>${String(o.hint).replace(/</g, '&lt;')}</small>` : ''}</span>
            ${o.v === value ? `<span class="picker-check">${I.check}</span>` : ''}
          </button>`).join('')}</div>
      </div>`;
    document.body.appendChild(el);
    const panel = el.querySelector('.picker-panel');
    if (!mobile && anchor) {
      const r = anchor.getBoundingClientRect();
      const w = Math.max(r.width, 220);
      panel.style.minWidth = w + 'px';
      const left = Math.min(r.left, innerWidth - w - 8);
      panel.style.left = Math.max(8, left) + 'px';
      const below = innerHeight - r.bottom - 12;
      if (below < 240 && r.top > below) { panel.style.bottom = (innerHeight - r.top + 6) + 'px'; panel.style.maxHeight = (r.top - 16) + 'px'; }
      else { panel.style.top = (r.bottom + 6) + 'px'; panel.style.maxHeight = below + 'px'; }
    }
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePicker(); } };
    const onPop = () => closePicker();
    picker = { el, resolve, onKey, onPop };
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('popstate', onPop);
    if (!mobile) window.addEventListener('resize', onPop);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (b) return closePicker(options[+b.dataset.i].v);
      if (e.target.classList.contains('picker-backdrop')) closePicker();
    });
    requestAnimationFrame(() => {
      el.classList.add('in');
      (panel.querySelector('.picker-opt.on') || panel.querySelector('.picker-opt'))?.focus({ preventScroll: false });
    });
  });
}
