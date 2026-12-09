import { norm } from './util.js';

// ---------- Petit stockage clé/valeur local (IndexedDB) ----------
let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('classeur', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}
function tx(mode, fn) {
  return db().then((d) => new Promise((res, rej) => {
    const t = d.transaction('kv', mode);
    const req = fn(t.objectStore('kv'));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  }));
}
export const kvGet = (k) => tx('readonly', (s) => s.get(k)).catch(() => undefined);
export const kvSet = (k, v) => tx('readwrite', (s) => s.put(v, k)).catch(() => {});
export const kvClear = () => tx('readwrite', (s) => s.clear()).catch(() => {});

// ---------- Arborescence des fichiers (copie locale de OneDrive) ----------
// Chaque élément : { id, name, parentId, folder, size, mtime, ctime, webUrl, mime }
export class Tree {
  constructor() {
    this.rootId = null;
    this.deltaLink = null;
    this.items = new Map();
    this._index();
  }

  static from(snap) {
    const t = new Tree();
    if (snap && snap.rootId) {
      t.rootId = snap.rootId;
      t.deltaLink = snap.deltaLink;
      for (const it of snap.items) t.items.set(it.id, it);
      t._index();
    }
    return t;
  }

  toJSON() {
    return { rootId: this.rootId, deltaLink: this.deltaLink, items: [...this.items.values()] };
  }

  setRoot(id) {
    if (id !== this.rootId) {
      this.rootId = id;
      this.deltaLink = null;
      this.items.clear();
      this._index();
    }
  }

  apply(changes, reset) {
    if (reset) this.items.clear();
    for (const c of changes) {
      if (c.id === this.rootId) continue;
      if (c.deleted) this.items.delete(c.id);
      else this.items.set(c.id, c);
    }
    this._index();
  }

  _index() {
    this.version = (this.version || 0) + 1;
    this.kids = new Map();
    this.paths = new Map();
    this.byKey = new Map();
    const pathOf = (id, depth) => {
      if (id === this.rootId) return [];
      if (this.paths.has(id)) return this.paths.get(id);
      const it = this.items.get(id);
      if (!it || depth > 64) return null;
      const pp = pathOf(it.parentId, depth + 1);
      const p = pp ? [...pp, it.name] : null;
      this.paths.set(id, p);
      return p;
    };
    for (const it of [...this.items.values()]) {
      const p = pathOf(it.id, 0);
      if (!p) { this.items.delete(it.id); continue; } // orphelin (dossier parent supprimé)
      if (!this.kids.has(it.parentId)) this.kids.set(it.parentId, []);
      this.kids.get(it.parentId).push(it);
      this.byKey.set(p.map(norm).join('/'), it.id);
    }
    this._files = null;
  }

  get(id) { return this.items.get(id); }
  path(id) { return this.paths.get(id) || []; }
  idAt(segs) { return segs.length ? this.byKey.get(segs.map(norm).join('/')) : this.rootId; }
  // Cachés : dossiers/fichiers commençant par « . » et consignes pour les IA à la racine.
  hidden(it) { return it.name.startsWith('.') || (it.parentId === this.rootId && /^(agents|claude)\.md$/i.test(it.name)); }
  children(id) { return (this.kids.get(id) || []).filter((x) => !this.hidden(x)); }

  // Tous les fichiers visibles (hors dossiers cachés comme .classeur).
  files() {
    if (!this._files) {
      this._files = [];
      for (const it of this.items.values()) {
        if (it.folder) continue;
        const p = this.path(it.id);
        if (p.some((s) => s.startsWith('.')) || this.hidden(it)) continue;
        this._files.push(it);
      }
    }
    return this._files;
  }

  // Fichiers dont le chemin commence par segs (récursif).
  filesUnder(segs) {
    if (!segs.length) return this.files();
    const pre = segs.map(norm);
    return this.files().filter((f) => {
      const p = this.path(f.id);
      if (p.length <= pre.length) return false;
      for (let i = 0; i < pre.length; i++) if (norm(p[i]) !== pre[i]) return false;
      return true;
    });
  }
}
