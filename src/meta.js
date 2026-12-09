import { APP } from './config.js';
import { kvGet, kvSet } from './store.js';

// Données propres à l'app, stockées dans OneDrive (CPGE/.classeur/donnees.json) :
// réglages partagés entre appareils + infos par fichier (lycée, année).
const blank = () => ({ version: 1, settings: {}, files: {} });

export class Meta {
  constructor(drive, cacheKey) {
    this.drive = drive;
    this.cacheKey = cacheKey;
    this.data = blank();
    this.etag = null;
  }

  async loadCached() {
    if (!this.cacheKey) return;
    const c = await kvGet(this.cacheKey);
    if (c) { this.data = c.data; this.etag = c.etag; }
  }

  async load() {
    const r = await this.drive.readJson(APP.metaPath);
    if (r) {
      this.data = { ...blank(), ...r.data };
      this.etag = r.etag;
    }
    this._cache();
  }

  _cache() { if (this.cacheKey) kvSet(this.cacheKey, { data: this.data, etag: this.etag }); }

  get settings() { return this.data.settings; }
  file(id) { return this.data.files[id] || {}; }

  // fn modifie les données ; en cas de modification concurrente depuis un autre appareil,
  // on relit la version la plus récente et on rejoue fn dessus.
  async update(fn) {
    for (let i = 0; i < 4; i++) {
      fn(this.data);
      try {
        this.etag = await this.drive.writeJson(APP.metaPath, this.data, this.etag);
        this._cache();
        return;
      } catch (e) {
        if (e.status !== 412 && e.status !== 409) throw e;
        await this.load();
      }
    }
    throw new Error('Conflit de synchronisation, réessaie.');
  }
}
