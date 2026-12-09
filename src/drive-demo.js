import { sleep, sameName, kindOf, baseOf, extOf } from './util.js';

// Faux OneDrive en mémoire, pour essayer l'app sans compte. Rien n'est enregistré.
// Annales d'exemple : dossier, concours, session, thèmes, fichiers.
const ANNALES = [
  ['Mathématiques/Annales/CCINP/2024 - Maths 1 - Séries entières et intégrales', 'CCINP', '2024', ['Séries entières', 'Intégrales à paramètre'], ['Énoncé.pdf', 'Corrigé - Florian Hatat.pdf']],
  ['Mathématiques/Annales/Mines-Ponts/2023 - Maths 2 - Matrices nilpotentes', 'Mines-Ponts', '2023', ['Réduction des endomorphismes'], ['Énoncé.pdf', 'Corrigé - Mathieu Lerouge.pdf']],
  ['Mathématiques/Annales/CNM (Maroc)/2022 - Maths 1 - Fonction zêta', 'CNM (Maroc)', '2022', ['Séries entières', 'Suites et séries de fonctions'], ['Énoncé.pdf']],
  ['Informatique/Annales/X-ENS/2024 - Info A - Graphes et flots', 'X-ENS', '2024', ['Graphes', 'Python'], ['Énoncé.pdf', 'Corrigé - Erik Jacob.pdf']],
];
const SAMPLE = [
  ['Mathématiques/Cours', ['Ch1 - Logique et ensembles.pdf', 'Ch2 - Nombres complexes.pdf', 'Ch3 - Suites réelles.pdf']],
  ['Mathématiques/TD/Énoncés', ['TD1 - Logique.pdf', 'TD2 - Complexes.pdf', 'TD3 - Suites.pdf', 'TD4 - Continuité.pdf']],
  ['Mathématiques/TD/Corrigés', ['TD1 - Corrigé.pdf', 'TD2 - Corrigé.pdf']],
  ['Mathématiques/DL/Énoncés', ['DL1 - Inégalités.pdf', 'DL2 - Suites récurrentes.pdf', 'DL4 - Continuité uniforme.pdf']],
  ['Mathématiques/DL/Corrigés', ['DL1 - Corrigé.pdf']],
  ['Mathématiques/DS/Énoncés', ['DS1 - Analyse.pdf']],
  ['Mathématiques/DS/Corrigés', ['DS1 - Corrigé.pdf']],
  ['Mathématiques/Livres', ['Analyse MPSI - Monier.pdf']],
  ['Physique/Cours', ['Optique géométrique.pdf', 'Mécanique du point.pdf']],
  ['Physique/TD/Énoncés', ['TD1 - Lentilles minces.pdf']],
  ['Physique/TP/Énoncés', ['TP1 - Focométrie.pdf']],
  ['Chimie/Cours', ['Atomistique.pdf', 'Cinétique.pdf']],
  ['Chimie/TD/Énoncés', ['TD1 - Configurations électroniques.pdf', 'TD2 - Cinétique.pdf']],
  ['Chimie/DL/Énoncés', ['DL1 - Cinétique.pdf']],
  ["Sciences de l'ingénieur/DL/Énoncés", ['DL1 - Bras manipulateur.pdf']],
  ["Sciences de l'ingénieur/Cours", ['Cinématique du solide.pdf']],
  ['Informatique/TP/Énoncés', ['TP1 - Introduction à Python.ipynb', 'TP2 - Listes.py']],
  ['Informatique/DS/Corrigés', ['DS1 - Corrigé.pdf']],
  ['Anglais/Cours', ['Vocabulary list.docx', 'Grammar review.pdf']],
  ['Anglais/Colles/Énoncés', ['Colle 1 - Press article.pdf']],
  ['TIPE/Autres', ['MCOT - Première version.docx', 'Bibliographie.pdf']],
  ['Orientation/Écoles', ['Classement des écoles.pdf']],
  ['Général/Autres', ['Emploi du temps S1.png', 'Calendrier des DS.pdf']],
  ['Général/Ressources externes', ['Annales concours 2024.zip']],
  ...ANNALES.map(([d, , , , files]) => [d, files]),
];

export class DemoDrive {
  constructor(root) {
    this.root = root;
    this.rootId = 'root';
    this.items = new Map();
    this.blobs = new Map();
    this.json = new Map();
    this.n = 0;
    this.demo = true;
  }

  _mk(parentId, name, folder, extra = {}) {
    const id = 'd' + (++this.n);
    const now = new Date().toISOString();
    const it = { id, name, parentId, folder, size: folder ? 0 : 50_000 + ((this.n * 7919) % 900_000), mtime: now, ctime: now, webUrl: null, ...extra };
    this.items.set(id, it);
    return it;
  }

  _child(parentId, name) {
    for (const it of this.items.values()) if (it.parentId === parentId && sameName(it.name, name)) return it;
    return null;
  }

  _ensure(dir) {
    let pid = this.rootId;
    for (const seg of dir) pid = (this._child(pid, seg) || this._mk(pid, seg, true)).id;
    return pid;
  }

  _unique(pid, name) {
    if (!this._child(pid, name)) return name;
    for (let i = 1; ; i++) {
      const e = extOf(name);
      const n = `${baseOf(name)} ${i}${e ? '.' + e : ''}`;
      if (!this._child(pid, n)) return n;
    }
  }

  async init() {
    if (!this.items.size) {
      let day = 0;
      for (const [dir, names] of SAMPLE) {
        const pid = this._ensure(dir.split('/'));
        for (const n of names) {
          const d = new Date(Date.now() - (day++ * 37 % 90) * 86400000 - day * 3600000).toISOString();
          this._mk(pid, n, false, { ctime: d, mtime: d });
        }
      }
    }
    return this.rootId;
  }

  async me() { return { name: 'Mode démo', email: 'aucun compte', used: 3.4e9, total: 1.1e12 }; }

  async delta() {
    await sleep(150);
    return { items: [...this.items.values()].map((x) => ({ ...x })), deltaLink: 'demo', reset: true };
  }

  async upload(dir, name, file, onProgress) {
    const pid = this._ensure(dir);
    for (let p = 0.25; p <= 1; p += 0.25) { await sleep(120); onProgress?.(p); }
    const url = URL.createObjectURL(file);
    const it = this._mk(pid, this._unique(pid, name), false, { size: file.size, webUrl: url });
    this.blobs.set(it.id, { url, image: kindOf(name) === 'image' });
    return { ...it };
  }

  async ensureFolder(dir) { return this._ensure(dir); }

  async rename(id, name) {
    const it = this.items.get(id);
    const pid = it.parentId;
    it.parentId = null;
    it.name = this._unique(pid, name);
    it.parentId = pid;
  }

  async move(id, parentId, name) {
    const it = this.items.get(id);
    const n = name || it.name;
    it.parentId = null; // l'élément ne doit pas se gêner lui-même
    it.name = this._unique(parentId, n);
    it.parentId = parentId;
  }

  async remove(id) {
    for (const it of [...this.items.values()]) if (it.parentId === id) await this.remove(it.id);
    this.items.delete(id);
  }

  async thumbnail(id) { const b = this.blobs.get(id); return b && b.image ? b.url : null; }
  async downloadUrl(id) { return this.blobs.get(id)?.url || null; }
  async blob(id) { const u = this.blobs.get(id)?.url; return u ? (await fetch(u)).blob() : null; }

  async readJson(segs) {
    const k = segs.join('/');
    if (!this.json.has(k) && k === '.classeur/donnees.json') {
      const chemins = {};
      for (const [d, concours, session, themes, files] of ANNALES) for (const f of files) chemins[d + '/' + f] = { concours, session, themes };
      this.json.set(k, JSON.stringify({ version: 1, settings: {}, files: {}, chemins }));
    }
    return this.json.has(k) ? { data: JSON.parse(this.json.get(k)), etag: 'x' } : null;
  }

  async writeJson(segs, data) { this.json.set(segs.join('/'), JSON.stringify(data)); return 'x'; }
}
