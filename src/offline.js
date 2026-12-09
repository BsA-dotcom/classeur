import { kvGet, kvSet } from './store.js';
import { extOf } from './util.js';

// Fichiers disponibles hors ligne, sans tout télécharger :
// - automatique : chaque fichier ouvert est gardé sur l'appareil (les plus anciens partent
//   quand la limite choisie est atteinte) ;
// - « Disponible hors ligne » : fichiers ou dossiers choisis, téléchargés et tenus à jour.
// Contenu : Cache Storage (« classeur-files ») ; index et choix : IndexedDB.

export const OFFICE = ['doc', 'docx', 'dot', 'dotx', 'odt', 'rtf', 'ppt', 'pptx', 'pps', 'ppsx', 'odp', 'xls', 'xlsx', 'xlsm', 'ods', 'epub', 'tif', 'tiff'];
export const MEDIA = ['mp4', 'webm', 'mov', 'm4v', 'mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac'];
// Format gardé : les documents Office sont gardés convertis en PDF (comme affichés).
export const formatFor = (name) => (OFFICE.includes(extOf(name)) ? 'pdf' : null);
const SKIP = ['heic', 'heif'];

export const LIMITS = [250e6, 500e6, 1e9, 2e9, 5e9];
const DEFAULT_LIMIT = 1e9;
const CACHE = 'classeur-files';
const keyOf = (id, fmt) => id + '|' + (fmt || '');
const urlOf = (k) => new URL('__hors-ligne__/' + encodeURIComponent(k), location.href.split('#')[0].replace(/[^/]*$/, '')).href;

export class Offline {
  constructor(drive, key, tree) {
    this.drive = drive;
    this.key = key ? 'offline:' + key : null;
    this.tree = tree; // () => Tree
    this.enabled = !!key && !drive.demo && 'caches' in window;
    this.idx = {};   // clé -> { id, fmt, mtime, size, at }
    this.pins = {};  // id (fichier ou dossier) -> date
    this.limit = DEFAULT_LIMIT;
    this.job = null; // téléchargement des fichiers choisis en cours
    this.progress = null; // { done, total }
    this.onChange = () => {};
    this._save = null;
  }

  async load() {
    if (!this.enabled) return;
    const s = await kvGet(this.key);
    if (s) { this.idx = s.idx || {}; this.pins = s.pins || {}; this.limit = s.limit || DEFAULT_LIMIT; }
  }

  save() {
    if (!this.enabled) return;
    clearTimeout(this._save);
    this._save = setTimeout(() => kvSet(this.key, { idx: this.idx, pins: this.pins, limit: this.limit }), 300);
  }

  // ---------- Choix « Disponible hors ligne » ----------
  // 'self' : choisi lui-même · { by: id } : par un dossier parent · null : non.
  pinState(id) {
    if (this.pins[id]) return 'self';
    const t = this.tree();
    let it = t.get(id);
    while (it && it.parentId && it.parentId !== t.rootId) {
      if (this.pins[it.parentId]) return { by: it.parentId };
      it = t.get(it.parentId);
    }
    return null;
  }
  isPinned(id) { return !!this.pinState(id); }

  pinnedFiles() {
    const t = this.tree();
    return t.files().filter((f) => this.isPinned(f.id) && !SKIP.includes(extOf(f.name)));
  }

  async pin(id) {
    this.pins[id] = Date.now();
    this.save();
    persist();
    return this.fetchPinned();
  }

  async unpin(id) {
    delete this.pins[id];
    this.save();
    await this.trim();
    this.onChange();
  }

  // ---------- Contenu ----------
  // Copie locale, seulement si elle correspond à la version actuelle du fichier.
  has(f, fmt = formatFor(f.name)) {
    const e = this.idx[keyOf(f.id, fmt)];
    return !!e && e.mtime === (f.mtime || '');
  }

  async get(f, fmt) {
    if (!this.enabled) return null;
    const k = keyOf(f.id, fmt);
    const e = this.idx[k];
    if (!e || e.mtime !== (f.mtime || '')) return null;
    try {
      const r = await (await caches.open(CACHE)).match(urlOf(k));
      if (!r) { delete this.idx[k]; this.save(); return null; }
      e.at = Date.now();
      this.save();
      return await r.blob();
    } catch { return null; }
  }

  async put(f, fmt, blob, { auto = true } = {}) {
    if (!this.enabled || !blob) return;
    // En automatique, on ne garde pas un fichier qui prendrait plus du quart de la place.
    if (auto && !this.isPinned(f.id) && blob.size > this.limit / 4) return;
    const k = keyOf(f.id, fmt);
    try {
      await (await caches.open(CACHE)).put(urlOf(k), new Response(blob, { headers: { 'content-type': blob.type || 'application/octet-stream' } }));
    } catch (e) { console.warn('Hors ligne : stockage impossible', e); return; }
    this.idx[k] = { id: f.id, fmt: fmt || null, mtime: f.mtime || '', size: blob.size, at: Date.now() };
    this.save();
    if (auto) await this.trim();
    this.onChange();
  }

  async remove(k) {
    delete this.idx[k];
    try { await (await caches.open(CACHE)).delete(urlOf(k)); } catch {}
  }

  // Fichiers supprimés de OneDrive et fichiers automatiques au-delà de la limite (les plus anciens).
  async trim() {
    if (!this.enabled) return;
    const t = this.tree();
    const autos = [];
    for (const [k, e] of Object.entries(this.idx)) {
      const f = t.get(e.id);
      if (!f || f.folder) { if (t.items.size) await this.remove(k); continue; }
      if (!this.isPinned(e.id)) autos.push([k, e]);
    }
    let total = autos.reduce((s, [, e]) => s + e.size, 0);
    autos.sort((a, b) => a[1].at - b[1].at);
    for (const [k, e] of autos) {
      if (total <= this.limit) break;
      await this.remove(k);
      total -= e.size;
    }
    this.save();
  }

  // Télécharge les fichiers choisis qui manquent ou ont changé. Une seule tâche à la fois.
  fetchPinned() {
    if (!this.enabled) return Promise.resolve();
    if (this.job) { this.again = true; return this.job; }
    this.job = (async () => {
      do {
        this.again = false;
        const todo = this.pinnedFiles().filter((f) => !this.has(f));
        this.progress = todo.length ? { done: 0, total: todo.length } : null;
        this.onChange();
        for (const f of todo) {
          if (!navigator.onLine) break;
          try {
            const fmt = formatFor(f.name);
            const b = await this.drive.blob(f.id, fmt);
            if (b && this.isPinned(f.id)) await this.put(f, fmt, b, { auto: false });
          } catch (e) {
            if (e.offline) break;
            console.warn('Hors ligne : échec pour', f.name, e);
          }
          this.progress.done++;
          this.onChange();
        }
        await this.trim();
      } while (this.again && navigator.onLine);
      this.progress = null;
      this.job = null;
      this.onChange();
    })();
    return this.job;
  }

  stats() {
    let auto = 0, pinned = 0, nAuto = 0, nPinned = 0;
    for (const e of Object.values(this.idx)) {
      if (this.isPinned(e.id)) { pinned += e.size; nPinned++; } else { auto += e.size; nAuto++; }
    }
    return { auto, pinned, nAuto, nPinned };
  }

  async setLimit(v) {
    this.limit = v;
    this.save();
    await this.trim();
    this.onChange();
  }

  async clear() {
    this.idx = {};
    this.pins = {};
    this.save();
    try { await caches.delete(CACHE); } catch {}
    this.onChange();
  }
}

// Demande au navigateur de ne pas effacer ces copies quand l'appareil manque de place.
export async function persist() {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch { return false; }
}
export async function persisted() {
  try { return !!(await navigator.storage?.persisted?.()); } catch { return false; }
}
