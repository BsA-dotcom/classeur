export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Minuscules sans accents.
export const norm = (s) => String(s ?? '').replace(/[\u2018\u2019\u02bc]/g, "'").normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// Texte normalisé réduit à des mots séparés par des espaces (pour les recherches et la détection).
export const words = (s) => norm(s).replace(/[^a-z0-9]+/g, ' ').trim();

export const sameName = (a, b) => norm(a) === norm(b);

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function fmtSize(b) {
  if (b == null) return '';
  const u = ['o', 'Ko', 'Mo', 'Go', 'To'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  const n = i === 0 ? String(b) : b.toFixed(b < 10 ? 1 : 0);
  return n.replace('.', ',') + ' ' + u[i];
}

export function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const opts = { day: 'numeric', month: 'short' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString('fr-FR', opts);
}

export function fmtAgo(ts) {
  if (!ts) return 'jamais';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'à l’instant';
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  return new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

export const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

export const extOf = (n) => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i + 1).toLowerCase() : ''; };
export const baseOf = (n) => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(0, i) : n; };

const KINDS = {
  pdf: ['pdf'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'bmp', 'svg'],
  doc: ['doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'tex'],
  sheet: ['xls', 'xlsx', 'ods', 'csv'],
  slides: ['ppt', 'pptx', 'odp', 'key'],
  code: ['py', 'ipynb', 'c', 'cpp', 'h', 'java', 'ml', 'sql', 'js', 'html', 'sh'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz'],
  video: ['mp4', 'mkv', 'mov', 'webm', 'avi'],
  audio: ['mp3', 'wav', 'm4a', 'ogg', 'flac'],
};
export function kindOf(name) {
  const e = extOf(name);
  for (const k in KINDS) if (KINDS[k].includes(e)) return k;
  return 'other';
}
export const kindLabel = (name) => (extOf(name) || 'fich').toUpperCase().slice(0, 4);
export const hasThumb = (name) => ['pdf', 'image', 'doc', 'slides', 'sheet', 'video'].includes(kindOf(name));

// Noms acceptés par OneDrive.
export function cleanName(n) {
  const s = String(n ?? '').replace(/["*:<>?/\\|#%]/g, '-').replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
  return s.slice(0, 200) || 'Sans titre';
}

export const cmpName = (a, b) => a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' });

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export const sameSegs = (a, b) => a.length === b.length && a.every((x, i) => sameName(x, b[i]));
