import { sleep } from './util.js';

// Accès à OneDrive via l'API officielle Microsoft Graph.
const G = 'https://graph.microsoft.com/v1.0';
const SMALL = 4 * 1024 * 1024;   // en dessous : envoi en une fois
const CHUNK = 320 * 1024 * 16;   // morceaux de 5 Mo (multiple de 320 Kio exigé)

export const toItem = (g) => g.deleted
  ? { id: g.id, deleted: true }
  : {
      id: g.id,
      name: g.name,
      parentId: g.parentReference?.id,
      folder: !!g.folder,
      size: g.size || 0,
      mtime: g.lastModifiedDateTime,
      ctime: g.createdDateTime || g.lastModifiedDateTime,
      webUrl: g.webUrl,
      mime: g.file?.mimeType,
    };

export class GraphDrive {
  constructor(auth, rootName) {
    this.auth = auth;
    this.root = rootName;
    this.rootId = null;
    this.demo = false;
  }

  async req(method, url, { body, headers = {}, auth = true } = {}) {
    if (!url.startsWith('http')) url = G + url;
    let payload = body;
    const h = { ...headers };
    if (body && !(body instanceof Blob) && typeof body === 'object') {
      payload = JSON.stringify(body);
      h['Content-Type'] = 'application/json';
    }
    for (let attempt = 0; ; attempt++) {
      if (auth) h.Authorization = 'Bearer ' + (await this.auth.token());
      let r;
      try {
        r = await fetch(url, { method, headers: h, body: payload, cache: 'no-store' });
      } catch (e) {
        if (attempt < 2) { await sleep(1000 * (attempt + 1)); continue; }
        throw Object.assign(new Error('Connexion impossible. Vérifie ta connexion internet.'), { offline: true });
      }
      if ([429, 500, 502, 503, 504].includes(r.status) && attempt < 4) {
        await sleep((Number(r.headers.get('Retry-After')) || 2 ** attempt) * 1000);
        continue;
      }
      if (!r.ok) {
        const e = new Error(`Erreur OneDrive (${r.status})`);
        e.status = r.status;
        try { const j = await r.json(); e.code = j.error?.code; e.message = j.error?.message || e.message; } catch {}
        throw e;
      }
      if (r.status === 204) return null;
      const ct = r.headers.get('content-type') || '';
      return ct.includes('json') ? r.json() : r.text();
    }
  }

  // Tous les chemins sont relatifs au dossier de l'app (« approot »), le seul accessible.
  // segs[0] est le nom affiché de la racine : il est ignoré.
  pathUrl(segs) {
    const rel = segs.slice(1);
    return rel.length ? `/me/drive/special/approot:/${rel.map(encodeURIComponent).join('/')}:` : '/me/drive/special/approot';
  }

  async init() {
    // OneDrive crée le dossier de l'app (Applications/Classeur) au premier accès.
    this.rootId = (await this.req('GET', '/me/drive/special/approot')).id;
    return this.rootId;
  }

  async me() {
    const [u, d] = await Promise.all([this.req('GET', '/me'), this.req('GET', '/me/drive?$select=quota').catch(() => ({}))]);
    return { name: u.displayName, email: u.userPrincipalName || u.mail, used: d.quota?.used, total: d.quota?.total };
  }

  // Changements depuis la dernière synchro (tout, la première fois).
  async delta(link) {
    const first = `/me/drive/special/approot/delta`;
    let url = link || first;
    let reset = !link;
    const out = [];
    for (;;) {
      let page;
      try {
        page = await this.req('GET', url);
      } catch (e) {
        if (e.status === 410 && !reset) { url = first; reset = true; out.length = 0; continue; }
        throw e;
      }
      for (const g of page.value) out.push(toItem(g));
      if (page['@odata.nextLink']) url = page['@odata.nextLink'];
      else return { items: out, deltaLink: page['@odata.deltaLink'], reset };
    }
  }

  // dir : chemin relatif au dossier racine. Les dossiers manquants sont créés par OneDrive.
  async upload(dir, name, file, onProgress) {
    const segs = [this.root, ...dir, name];
    if (file.size <= SMALL) {
      const it = await this.req('PUT', this.pathUrl(segs) + '/content?@microsoft.graph.conflictBehavior=rename', {
        body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' },
      });
      onProgress?.(1);
      return toItem(it);
    }
    const s = await this.req('POST', this.pathUrl(segs) + '/createUploadSession', {
      body: { item: { '@microsoft.graph.conflictBehavior': 'rename' } },
    });
    let off = 0, res;
    while (off < file.size) {
      const end = Math.min(off + CHUNK, file.size);
      res = await this.req('PUT', s.uploadUrl, {
        auth: false, body: file.slice(off, end),
        headers: { 'Content-Range': `bytes ${off}-${end - 1}/${file.size}` },
      });
      off = end;
      onProgress?.(off / file.size);
    }
    return toItem(res);
  }

  async ensureFolder(dir) {
    if (!dir.length) return this.rootId;
    try {
      return (await this.req('GET', this.pathUrl([this.root, ...dir]))).id;
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    const parentId = await this.ensureFolder(dir.slice(0, -1));
    try {
      const it = await this.req('POST', `/me/drive/items/${parentId}/children`, {
        body: { name: dir[dir.length - 1], folder: {}, '@microsoft.graph.conflictBehavior': 'fail' },
      });
      return it.id;
    } catch (e) {
      if (e.status !== 409) throw e;
      return (await this.req('GET', this.pathUrl([this.root, ...dir]))).id;
    }
  }

  rename(id, name) {
    return this.req('PATCH', `/me/drive/items/${id}?@microsoft.graph.conflictBehavior=rename`, { body: { name } });
  }

  move(id, parentId, name) {
    const body = { parentReference: { id: parentId } };
    if (name) body.name = name;
    return this.req('PATCH', `/me/drive/items/${id}?@microsoft.graph.conflictBehavior=rename`, { body });
  }

  remove(id) { return this.req('DELETE', `/me/drive/items/${id}`); }

  async thumbnail(id, size = 'medium') {
    try {
      const t = await this.req('GET', `/me/drive/items/${id}/thumbnails/0/${size}`);
      return t.url || null;
    } catch { return null; }
  }

  async downloadUrl(id) {
    const it = await this.req('GET', `/me/drive/items/${id}`);
    return it['@microsoft.graph.downloadUrl'];
  }

  // Contenu du fichier, pour l'afficher dans l'app. format = 'pdf' : conversion par OneDrive
  // (Word, PowerPoint, Excel…).
  async blob(id, format, onProgress) {
    let r;
    try {
      if (format) {
        r = await fetch(`${G}/me/drive/items/${id}/content?format=${format}`, {
          headers: { Authorization: 'Bearer ' + (await this.auth.token()) },
        });
      } else {
        r = await fetch(await this.downloadUrl(id));
      }
    } catch (e) {
      if (e.status) throw e;
      throw Object.assign(new Error('Connexion impossible'), { offline: true });
    }
    if (!r.ok) throw Object.assign(new Error(`Erreur OneDrive (${r.status})`), { status: r.status });
    const total = Number(r.headers.get('content-length')) || 0;
    if (!r.body || !total || !onProgress) return r.blob();
    const reader = r.body.getReader();
    const parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      onProgress(got / total);
    }
    return new Blob(parts, { type: r.headers.get('content-type') || '' });
  }

  async readJson(segs) {
    let it;
    try {
      it = await this.req('GET', this.pathUrl([this.root, ...segs]));
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
    const r = await fetch(it['@microsoft.graph.downloadUrl'], { cache: 'no-store' });
    return { data: await r.json(), etag: it.eTag };
  }

  // etag : version lue ; si quelqu'un a écrit entre-temps (autre appareil), erreur 412.
  async writeJson(segs, data, etag) {
    const headers = { 'Content-Type': 'application/json' };
    let q = '';
    if (etag) headers['If-Match'] = etag;
    else q = '?@microsoft.graph.conflictBehavior=fail';
    const it = await this.req('PUT', this.pathUrl([this.root, ...segs]) + '/content' + q, {
      body: new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), headers,
    });
    return it.eTag;
  }
}
