// Connecteur « Classeur » pour ChatGPT (serveur MCP, Cloudflare Worker).
//
// - Sans état, sans base de données : ChatGPT se connecte avec le compte Microsoft
//   de l'utilisateur (OAuth), et Microsoft ne donne accès qu'au dossier de l'app
//   (Files.ReadWrite.AppFolder → OneDrive/Applications/Classeur). Le reste du OneDrive est inaccessible.
// - Ce serveur relaie l'OAuth vers Microsoft (en retirant les paramètres que Microsoft refuse)
//   puis traduit les outils MCP en appels Microsoft Graph avec le jeton reçu.

import { SUBJECTS, CATEGORIES, SUBJECT_COLORS } from '../src/config.js';
import { voieLibre, insister, OCCUPE } from './attente.js';
import { appAuth } from './app-auth.js';
import { lirePages, pageRendu, IMAGES } from './lecture.js';
import { subjectList, catList, applyFolderChange, showSubject, showCat, setSubjectName, setCatName, hideSubject, hideCat } from '../src/layout.js';

const CLIENT_ID = 'ffba5a2b-d5d9-491c-b5c7-bc704f2a99a8'; // inscription Azure « Classeur » (la même que l'app)
const MS = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const SCOPES = 'Files.ReadWrite.AppFolder User.Read offline_access';
const G = 'https://graph.microsoft.com/v1.0';
const ROOT = '/me/drive/special/approot';
const META = '.classeur/donnees.json';
const VERSION = '1.5.2';

const RULES = `Tu gères le dossier « Classeur » (OneDrive/Applications/Classeur) d'un élève de prépa MPSI/MP.
L'app Classeur (PC + téléphone) affiche exactement cette arborescence : tout ce que tu fais y apparaît en moins d'une minute.

L'arborescence est LIBRE : l'utilisateur (et toi à sa demande) peut créer, renommer, déplacer ou supprimer n'importe quel dossier, y compris les matières et catégories prévues. Les outils « renommer », « deplacer » et « mettre_a_la_corbeille » mettent l'app à jour toute seule (un renommage de matière garde sa couleur et ses catégories). L'outil « structure » donne les noms actuels.
Modèle de départ (à suivre sauf si l'utilisateur a changé la structure ou demande autre chose) : <Matière>/<Catégorie>/… avec
- Matières prévues : ${SUBJECTS.map((s) => s.name).join(', ')}. Tout dossier créé à la racine devient une carte dans l'app (matière ou autre sujet).
- Catégories prévues dans chaque matière : ${CATEGORIES.map((c) => c.name).join(', ')}.
- TD, TP, DL, DS et Colles ont les sous-dossiers « Énoncés » et « Corrigés » (avec accents).
- Documents d'un autre professeur ou lycée : <Matière>/Ressources externes/<Nom du prof>/<Ch. NN Titre>/ (énoncé et corrigé côte à côte, corrigé nommé « Corrigé - <titre>.pdf »).
- Programme officiel : <Matière>/Ressources externes/Programme officiel/.
- Annales de concours : <Matière>/Annales/<Concours>/<Session> - <Épreuve> - <Titre>/ avec « Énoncé.pdf » et « Corrigé - <Auteur>.pdf » côte à côte ; renseigne concours, session et thèmes avec « infos_fichier » (filtres de l'app).
- Chapitres : « Ch. NN Titre » (deux chiffres). Noms de fichiers courts, numéro en premier : « DL4 - Continuité uniforme.pdf ».
- Pas de caractères " * : < > ? / \\ | # % dans les noms. Chemins de moins de 250 caractères.
- Pages scannées reçues dans Mizan (lots) : décide leur rangement avec le connecteur Mizan (boite_lot_decider, avec « tourner » pour redresser une page) et laisse Mizan fusionner ; ne remplace pas toi-même le PDF d'un cours pour un lot. Si un outil répond que Mizan est en train de ranger, attends deux minutes et refais la même demande.
- Ne touche jamais aux dossiers .classeur et .mizan ni aux fichiers AGENTS.md et CLAUDE.md.

Chemins : toujours relatifs au dossier Classeur, séparés par « / » (ex. « Mathématiques/DL/Énoncés »). Chaîne vide = racine.
Avant de réorganiser, regarde l'arborescence. Pour un rangement important, propose le plan à l'utilisateur avant d'agir.
Fichiers : « ajouter_fichier » crée un nouveau fichier et refuse un nom déjà pris ; pour mettre à jour un fichier existant (ex. le PDF évolutif d'un chapitre, un seul par chapitre), utilise « remplacer_fichier » : même nom, même chemin, mêmes infos.
La suppression met à la corbeille OneDrive (récupérable 30 jours) : demande toujours confirmation avant.`;

// ---------------------------------------------------------------- HTTP
export default {
  async fetch(req, env = {}) {
    const url = new URL(req.url);
    const origin = url.origin;
    // Connexion longue durée de l'app (voir app-auth.js).
    if (url.pathname.startsWith('/auth/')) {
      try { return await appAuth(req, { ...env, CLIENT_ID }, url, MS); }
      catch (e) { console.log('app-auth ' + (e?.message || e)); return new Response('Erreur du serveur de connexion', { status: 500 }); }
    }
    if (req.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));
    try {
      switch (url.pathname) {
        case '/rendu': return pageRendu(); // ouverte par le navigateur de Cloudflare (voir lecture.js)
        case '/': return text(`Connecteur Classeur pour ChatGPT ${VERSION}. Adresse MCP : ${origin}/mcp`);
        case '/.well-known/oauth-protected-resource':
        case '/.well-known/oauth-protected-resource/mcp':
          return json({ resource: origin + '/mcp', authorization_servers: [origin], scopes_supported: SCOPES.split(' '), bearer_methods_supported: ['header'] });
        case '/.well-known/oauth-authorization-server':
        case '/.well-known/oauth-authorization-server/mcp':
        case '/.well-known/openid-configuration':
          return json({
            issuer: origin,
            authorization_endpoint: origin + '/authorize',
            token_endpoint: origin + '/token',
            registration_endpoint: origin + '/register',
            response_types_supported: ['code'],
            grant_types_supported: ['authorization_code', 'refresh_token'],
            code_challenge_methods_supported: ['S256'],
            token_endpoint_auth_methods_supported: ['none'],
            scopes_supported: SCOPES.split(' '),
          });
        case '/register': return register(req);
        case '/authorize': return authorize(url);
        case '/token': return token(req);
        case '/mcp': return mcp(req, origin, env);
        default: return cors(new Response('Introuvable', { status: 404 }));
      }
    } catch (e) {
      return json({ error: 'server_error', error_description: String(e?.message || e) }, 500);
    }
  },
};

const cors = (r) => {
  r.headers.set('Access-Control-Allow-Origin', '*');
  r.headers.set('Access-Control-Allow-Headers', '*');
  r.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  r.headers.set('Access-Control-Expose-Headers', 'WWW-Authenticate, Mcp-Session-Id');
  return r;
};
const json = (o, status = 200, headers = {}) => cors(new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...headers } }));
const text = (t) => cors(new Response(t, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));

// ---------------------------------------------------------------- OAuth (relais vers Microsoft)
// Enregistrement dynamique : tout client reçoit l'identifiant de l'app Azure (client public, PKCE).
async function register(req) {
  const body = await req.json().catch(() => ({}));
  return json({
    client_id: CLIENT_ID,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    redirect_uris: body.redirect_uris || [],
    client_name: body.client_name || 'ChatGPT',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }, 201);
}

function authorize(url) {
  console.log('authorize redirect_uri=' + url.searchParams.get('redirect_uri'));
  const p = new URLSearchParams();
  for (const k of ['response_type', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'prompt', 'login_hint']) {
    const v = url.searchParams.get(k);
    if (v) p.set(k, v);
  }
  p.set('client_id', CLIENT_ID);
  p.set('scope', SCOPES);
  p.set('response_mode', 'query');
  if (!p.has('prompt')) p.set('prompt', 'select_account');
  return Response.redirect(`${MS}/authorize?${p}`, 302);
}

async function token(req) {
  const ct = req.headers.get('content-type') || '';
  const inp = ct.includes('json') ? new URLSearchParams(await req.json()) : new URLSearchParams(await req.text());
  const out = new URLSearchParams();
  for (const k of ['grant_type', 'code', 'redirect_uri', 'code_verifier', 'refresh_token']) {
    const v = inp.get(k);
    if (v) out.set(k, v);
  }
  out.set('client_id', CLIENT_ID);
  out.set('scope', SCOPES);
  const r = await fetch(`${MS}/token`, { method: 'POST', body: out, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const data = await r.json();
  if (!r.ok) console.log('token error ' + r.status + ' ' + (data.error || '') + ' ' + (data.error_description || '').slice(0, 160));
  // Pas d'id_token ni d'en-têtes Microsoft superflus vers le client.
  delete data.id_token;
  return json(data, r.status);
}

// ---------------------------------------------------------------- MCP (HTTP « streamable », sans session)
async function mcp(req, origin, env) {
  const auth = req.headers.get('authorization') || '';
  const challenge = { 'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"` };
  if (req.method !== 'POST') return cors(new Response('Méthode non prise en charge', { status: 405, headers: { Allow: 'POST' } }));
  if (!/^Bearer\s+\S+/i.test(auth)) return json({ error: 'unauthorized' }, 401, challenge);
  const tok = auth.replace(/^Bearer\s+/i, '');
  const msg = await req.json();
  const handle = async (m) => {
    if (m.id === undefined) return null; // notification
    try {
      return { jsonrpc: '2.0', id: m.id, result: await rpc(m, tok, { env, origin }) };
    } catch (e) {
      if (e.status === 401) throw e;
      return { jsonrpc: '2.0', id: m.id, error: { code: e.rpc || -32603, message: e.message } };
    }
  };
  try {
    if (Array.isArray(msg)) {
      const res = (await Promise.all(msg.map(handle))).filter(Boolean);
      return res.length ? json(res) : cors(new Response(null, { status: 202 }));
    }
    const res = await handle(msg);
    return res ? json(res) : cors(new Response(null, { status: 202 }));
  } catch (e) {
    if (e.status === 401) return json({ error: 'invalid_token' }, 401, challenge);
    throw e;
  }
}

async function rpc(m, tok, ici) {
  switch (m.method) {
    case 'initialize':
      return {
        protocolVersion: m.params?.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'classeur', title: 'Classeur', version: VERSION },
        instructions: RULES,
      };
    case 'ping': return {};
    case 'tools/list': return { tools: TOOLS.map(({ run, ...t }) => t) };
    case 'tools/call': {
      const t = TOOLS.find((x) => x.name === m.params?.name);
      if (!t) throw Object.assign(new Error('Outil inconnu : ' + m.params?.name), { rpc: -32602 });
      try {
        const g = new Graph(tok);
        if (t.annotations?.readOnlyHint === false && !(await voieLibre(g, ROOT))) return { content: [{ type: 'text', text: OCCUPE }] };
        const out = await t.run(g, m.params.arguments || {}, ici);
        if (out?.contenu) return { content: out.contenu }; // pages d'un PDF, photo : texte et images
        return { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out, null, 1) }], structuredContent: typeof out === 'string' ? undefined : out };
      } catch (e) {
        if (e.status === 401) throw e;
        return { isError: true, content: [{ type: 'text', text: 'Erreur : ' + e.message }] };
      }
    }
    default: throw Object.assign(new Error('Méthode inconnue : ' + m.method), { rpc: -32601 });
  }
}

// ---------------------------------------------------------------- Microsoft Graph
class Graph {
  constructor(tok) { this.tok = tok; }
  async req(method, path, { body, headers = {}, raw = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(path.startsWith('http') ? path : G + path, {
        method,
        headers: { Authorization: 'Bearer ' + this.tok, ...(body && !(body instanceof Blob) && !(body instanceof ArrayBuffer) && typeof body !== 'string' ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body && !(body instanceof Blob) && !(body instanceof ArrayBuffer) && typeof body !== 'string' ? JSON.stringify(body) : body,
      });
      if ((r.status === 429 || r.status >= 500) && attempt < 3) { await new Promise((ok) => setTimeout(ok, 800 * (attempt + 1))); continue; }
      if (raw) return r;
      if (r.status === 204) return null;
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        const msg = data?.error?.message || r.statusText;
        throw Object.assign(new Error(r.status === 404 ? 'Introuvable (vérifie le chemin)' : r.status === 409 && (!data?.error?.code || data.error.code === 'nameAlreadyExists') ? 'Un élément porte déjà ce nom à cet endroit' : [409, 423].includes(r.status) ? 'Ce fichier est en cours d’écriture ailleurs : rien n’a été modifié. Refais la même demande dans deux minutes.' : msg), { status: r.status, code: data?.error?.code });
      }
      return data;
    }
  }
  url(path) {
    const segs = split(path);
    return segs.length ? `${ROOT}:/${segs.map(encodeURIComponent).join('/')}:` : ROOT;
  }
  item(path) { return this.req('GET', this.url(path)); }
  async ensureFolder(path) {
    const segs = split(path);
    let parent = ROOT;
    let cur = await this.req('GET', ROOT);
    for (let i = 0; i < segs.length; i++) {
      const sub = segs.slice(0, i + 1).join('/');
      try { cur = await this.item(sub); } catch (e) {
        if (e.status !== 404) throw e;
        cur = await this.req('POST', `/me/drive/items/${cur.id}/children`, { body: { name: segs[i], folder: {}, '@microsoft.graph.conflictBehavior': 'fail' } })
          .catch(async (err) => { if (err.status === 409) return this.item(sub); throw err; });
      }
      if (!cur.folder) throw new Error(`« ${sub} » est un fichier, pas un dossier`);
      parent = cur.id;
    }
    return cur;
  }
  async all() {
    const items = [];
    let next = `${ROOT}/delta?$select=id,name,folder,file,size,parentReference,lastModifiedDateTime,deleted,root`;
    while (next) {
      const d = await this.req('GET', next);
      items.push(...d.value);
      next = d['@odata.nextLink'];
    }
    // le flux delta répète le dossier de départ en tête de chaque page et peut renvoyer un élément plusieurs fois : un seul exemplaire par id (le plus récent)
    const parId = new Map(); for (const x of items) parId.set(x.id, x);
    return [...parId.values()].filter((x) => !x.deleted);
  }
}

const split = (p) => String(p || '').replace(/\\/g, '/').split('/').map((s) => s.trim()).filter((s) => s && s !== '.');
const join = (...a) => a.flatMap(split).join('/');
const PROTECTED = (p) => { const s = split(p); return s[0] === '.classeur' || s[0] === '.mizan' || (s.length === 1 && /^(AGENTS|CLAUDE)\.md$/i.test(s[0])); };
const BAD = /["*:<>?\\|#%]/;
function checkName(n) {
  if (!n || BAD.test(n) || n.startsWith('.') || n.length > 200) throw new Error(`Nom invalide : « ${n} » (caractères interdits : " * : < > ? \\ | # %)`);
  return n;
}
function guard(p, what = 'modifier') {
  if (!split(p).length) throw new Error('Impossible de ' + what + ' la racine du Classeur');
  if (PROTECTED(p)) throw new Error('Élément protégé (utilisé par l\'app) : impossible de le ' + what);
}
const fmt = (b) => (b < 1024 ? b + ' o' : b < 1048576 ? (b / 1024).toFixed(0) + ' Ko' : (b / 1048576).toFixed(1) + ' Mo');

// Construit les chemins relatifs à partir de la liste complète (delta).
function withPaths(items) {
  const byId = new Map(items.map((x) => [x.id, x]));
  const root = items.find((x) => x.root) || items.find((x) => !byId.has(x.parentReference?.id));
  const estRacine = (x) => x === root || x.root || x.id === root?.id;
  const cache = new Map();
  const pathOf = (x) => {
    if (!x || estRacine(x)) return '';
    if (cache.has(x.id)) return cache.get(x.id);
    const parent = byId.get(x.parentReference?.id);
    const p = parent && !estRacine(parent) ? pathOf(parent) + '/' + x.name : x.name;
    cache.set(x.id, p);
    return p;
  };
  return items.filter((x) => !estRacine(x)).map((x) => ({ ...x, path: pathOf(x) }));
}

async function readMeta(g) {
  try {
    const it = await g.item(META);
    const r = await fetch(it['@microsoft.graph.downloadUrl']);
    return { data: await r.json(), etag: it.eTag };
  } catch (e) {
    if (e.status === 404) return { data: { version: 1, settings: {}, files: {}, chemins: {} }, etag: null };
    throw e;
  }
}
async function updateMeta(g, fn) {
  for (let i = 0; i < 4; i++) {
    const { data, etag } = await readMeta(g);
    data.chemins ||= {};
    data.settings ||= {};
    fn(data);
    const r = await g.req('PUT', g.url(META) + '/content', {
      body: JSON.stringify(data, null, 1), raw: true,
      headers: { 'Content-Type': 'application/json', ...(etag ? { 'If-Match': etag } : {}) },
    });
    if (r.ok) return;
    if (r.status !== 412 && r.status !== 409) throw new Error('Écriture des infos impossible (' + r.status + ')');
  }
  throw new Error('Conflit d\'écriture, réessaie');
}
// Garde les infos (lycée/année) attachées aux chemins quand on déplace ou renomme.
async function movePathMeta(g, from, to) {
  const { data } = await readMeta(g);
  const keys = Object.keys(data.chemins || {}).filter((k) => k === from || k.startsWith(from + '/'));
  if (!keys.length) return;
  await updateMeta(g, (d) => {
    for (const k of keys) { if (d.chemins[k]) { d.chemins[to + k.slice(from.length)] = d.chemins[k]; delete d.chemins[k]; } }
  });
}

// ---------------------------------------------------------------- Fichiers : téléchargement, contrôle, envoi
// Récupère le fichier joint par l'utilisateur (ChatGPT) ou l'adresse web, en vérifiant qu'il est arrivé en entier.
async function fetchSource(a) {
  const src = a.fichier?.download_url || a.fichier?.url || (typeof a.fichier === 'string' ? a.fichier : null) || a.url;
  if (!src || !/^https:\/\//i.test(src)) throw new Error('Il faut un fichier joint ou une adresse https');
  const r = await fetch(src);
  if (!r.ok) throw new Error('Téléchargement du fichier impossible (' + r.status + ')');
  const buf = await r.arrayBuffer();
  const len = Number(r.headers.get('content-length'));
  if (len && !r.headers.get('content-encoding') && len !== buf.byteLength) throw new Error(`Fichier reçu incomplet (${fmt(buf.byteLength)} sur ${fmt(len)})`);
  const cd = r.headers.get('content-disposition') || '';
  const m = cd.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
  const name = m ? decodeURIComponent(m[1] || m[2]) : decodeURIComponent(new URL(src).pathname.split('/').pop() || 'Fichier');
  return { buf, name, type: r.headers.get('content-type') || 'application/octet-stream' };
}

// Empreintes du contenu, comparables à celles que OneDrive donne pour ses fichiers
// (quickXorHash sur OneDrive personnel, sha1Hash parfois).
async function hashOf(buf) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-1', buf));
  return { sha1: [...h].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase(), qx: quickXor(buf) };
}
function quickXor(buf) {
  const u = new Uint8Array(buf), D = 1760, data = new Uint8Array(D);
  for (let i = 0, j = 0; i < u.length; i++) { data[j] ^= u[i]; if (++j === D) j = 0; }
  const h = new Uint8Array(20);
  for (let i = 0; i < D; i++) {
    const sh = (i * 11) % 160, sb = sh >> 3, sv = data[i] << (sh & 7);
    h[sb] ^= sv & 255; h[(sb + 1) % 20] ^= (sv >> 8) & 255;
  }
  let n = BigInt(u.length);
  for (let i = 0; i < 8; i++) { h[12 + i] ^= Number(n & 255n); n >>= 8n; }
  return btoa(String.fromCharCode(...h));
}
// true / false si OneDrive donne une empreinte comparable, null sinon.
function sameContent(item, h) {
  const x = item?.file?.hashes || {};
  if (x.quickXorHash) return x.quickXorHash === h.qx;
  if (x.sha1Hash) return x.sha1Hash.toUpperCase() === h.sha1;
  return null;
}

const latin1 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return s; };
const extOf = (n) => (/\.([a-z0-9]+)$/i.exec(n || '')?.[1] || '').toLowerCase();
const MAGIC = {
  pdf: (u) => latin1(u.subarray(0, 1024)).includes('%PDF-'),
  png: (u) => u[0] === 0x89 && u[1] === 0x50 && u[2] === 0x4e && u[3] === 0x47,
  jpg: (u) => u[0] === 0xff && u[1] === 0xd8,
  zip: (u) => u[0] === 0x50 && u[1] === 0x4b,
};
MAGIC.jpeg = MAGIC.jpg;
for (const e of ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'ipynb_zip']) MAGIC[e] = MAGIC.zip;

// Structure d'un PDF : en-tête, fin de fichier (%%EOF), table des objets à l'endroit annoncé.
// Repère les fichiers tronqués ou corrompus. Renvoie le nombre de pages quand il est lisible.
function checkPdf(u) {
  const name = 'Le nouveau PDF';
  if (u.length < 64) throw new Error(`${name} est vide ou presque (${u.length} o)`);
  if (!MAGIC.pdf(u)) throw new Error(`${name} n'est pas un PDF (en-tête %PDF absent)`);
  const tail = latin1(u.subarray(Math.max(0, u.length - 4096)));
  if (!tail.includes('%%EOF')) throw new Error(`${name} est tronqué (fin de fichier %%EOF absente)`);
  const sx = /startxref\s+(\d+)\s+%%EOF[^]*$/.exec(tail);
  if (!sx) throw new Error(`${name} est corrompu (startxref absent)`);
  const off = Number(sx[1]);
  if (!(off > 0 && off < u.length)) throw new Error(`${name} est corrompu (table des objets hors du fichier)`);
  const at = latin1(u.subarray(off, off + 64));
  if (!/^\s*(xref|\d+\s+\d+\s+obj)/.test(at)) throw new Error(`${name} est corrompu (table des objets introuvable à l'endroit annoncé)`);
  let pages = null;
  if (u.length <= 30_000_000) {
    const s = latin1(u);
    const n = (s.match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length;
    if (n) pages = n;
    else { const c = /\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)/.exec(s) || /\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/.exec(s); if (c) pages = Number(c[1]); }
    if (/\/Encrypt\b/.test(tail)) return { pages, chiffre: true };
  }
  return { pages };
}

// Contrôle le contenu avant tout envoi. `name` = nom final dans le Classeur.
function checkContent(name, buf) {
  const u = new Uint8Array(buf);
  if (!u.length) throw new Error('Le fichier reçu est vide');
  const ext = extOf(name);
  if (ext === 'pdf') return checkPdf(u);
  if (MAGIC[ext] && !MAGIC[ext](u)) throw new Error(`Le nouveau fichier ne correspond pas à un .${ext} (contenu d'un autre type ou corrompu)`);
  return {};
}

// Nouveau fichier : échoue si le nom existe déjà (jamais de doublon « nom 1.pdf »).
async function uploadNew(g, target, buf, type) {
  if (buf.byteLength <= 4_000_000) {
    return g.req('PUT', g.url(target) + '/content?@microsoft.graph.conflictBehavior=fail', { body: buf, headers: { 'Content-Type': type } });
  }
  const s = await g.req('POST', g.url(target) + '/createUploadSession', { body: { item: { '@microsoft.graph.conflictBehavior': 'fail' } } });
  return sendChunks(s.uploadUrl, buf);
}

// Remplace le contenu d'un élément existant (même identifiant). Avec `ifMatch`, échoue (412)
// si le fichier a changé depuis sa lecture. Le contenu n'est modifié qu'une fois l'envoi complet.
async function uploadInto(g, id, buf, type, ifMatch) {
  const cond = ifMatch ? { 'If-Match': ifMatch } : {};
  if (buf.byteLength <= 4_000_000) {
    return insister(() => g.req('PUT', `/me/drive/items/${id}/content`, { body: buf, headers: { 'Content-Type': type || 'application/octet-stream', ...cond } }));
  }
  const s = await insister(() => g.req('POST', `/me/drive/items/${id}/createUploadSession`, { body: { item: { '@microsoft.graph.conflictBehavior': 'replace' } }, headers: cond }));
  return sendChunks(s.uploadUrl, buf);
}

async function sendChunks(uploadUrl, buf) {
  const CH = 320 * 1024 * 20;
  let it;
  try {
    for (let off = 0; off < buf.byteLength; off += CH) {
      const end = Math.min(off + CH, buf.byteLength);
      const res = await insister(async () => { const r = await fetch(uploadUrl, { method: 'PUT', body: buf.slice(off, end), headers: { 'Content-Range': `bytes ${off}-${end - 1}/${buf.byteLength}` } });
        if (!r.ok && r.status !== 202) throw Object.assign(new Error('Envoi interrompu (' + r.status + ')'), { status: [409, 412, 423].includes(r.status) ? r.status : undefined, code: r.status === 409 ? (await r.json().catch(() => null))?.error?.code : undefined }); return r; });
      if (end === buf.byteLength) it = await res.json();
    }
  } catch (e) {
    await fetch(uploadUrl, { method: 'DELETE' }).catch(() => {}); // abandon : rien n'est écrit
    throw e;
  }
  return it;
}

// Dernier recours : remet la version précédente depuis l'historique OneDrive.
async function restorePrevious(g, id) {
  const v = await g.req('GET', `/me/drive/items/${id}/versions`);
  const prev = v.value?.[1];
  if (!prev) throw new Error('Aucune version précédente');
  await g.req('POST', `/me/drive/items/${id}/versions/${prev.id}/restoreVersion`);
}

// La structure affichée par l'app (noms des matières/catégories, éléments supprimés) suit les dossiers.
async function layoutChange(g, from, to) {
  const { data } = await readMeta(g);
  const probe = structuredClone(data.settings || {});
  if (!applyFolderChange(probe, split(from), to == null ? null : split(to))) return false;
  await updateMeta(g, (d) => { applyFolderChange(d.settings, split(from), to == null ? null : split(to)); });
  return true;
}
// Élément prévu (matière ou catégorie) désigné par un chemin, même sans dossier.
function layoutTarget(settings, path) {
  const segs = split(path);
  const n = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const s = subjectList(settings).find((x) => n(x.name) === n(segs[0] || ''));
  if (!s) return null;
  if (segs.length === 1) return { s };
  const c = segs.length === 2 && catList(settings, s.id).find((x) => n(x.name) === n(segs[1]));
  return c ? { s, c } : null;
}

// ---------------------------------------------------------------- Outils
const pathProp = (desc) => ({ type: 'string', description: desc });
const RO = { readOnlyHint: true, openWorldHint: false };
const WR = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

const TOOLS = [
  {
    name: 'arborescence',
    title: 'Voir l\'arborescence',
    description: 'Liste les dossiers et fichiers du Classeur (ou d\'un sous-dossier), avec taille et date. À utiliser avant tout rangement.',
    inputSchema: { type: 'object', properties: {
      chemin: pathProp('Dossier de départ, relatif au Classeur (vide = tout le Classeur). Ex. « Mathématiques/TD ».'),
      profondeur: { type: 'integer', description: 'Nombre de niveaux à afficher (défaut 4, max 10).' },
      dossiers_seulement: { type: 'boolean', description: 'N\'afficher que les dossiers (avec le nombre de fichiers).' },
    } },
    annotations: RO,
    async run(g, a) {
      const base = split(a.chemin).join('/');
      const depth = Math.min(Math.max(a.profondeur || 4, 1), 10);
      const all = withPaths(await g.all()).filter((x) => !PROTECTED(x.path));
      const under = all.filter((x) => !base || x.path.startsWith(base + '/'));
      if (base && !all.some((x) => x.path === base && x.folder)) throw new Error('Dossier introuvable : ' + base);
      const rel = (x) => (base ? x.path.slice(base.length + 1) : x.path);
      const lines = [];
      const count = new Map();
      for (const x of under) if (x.file) { const segs = rel(x).split('/'); for (let i = 1; i < segs.length; i++) { const k = segs.slice(0, i).join('/'); count.set(k, (count.get(k) || 0) + 1); } }
      const shown = under.filter((x) => rel(x).split('/').length <= depth && (!a.dossiers_seulement || x.folder))
        .sort((x, y) => rel(x).localeCompare(rel(y), 'fr', { numeric: true }));
      for (const x of shown) {
        const r = rel(x); const d = r.split('/').length - 1;
        lines.push('  '.repeat(d) + (x.folder ? `📁 ${x.name}/  (${count.get(r) || 0} fichiers)` : `${x.name}  · ${fmt(x.size)} · ${x.lastModifiedDateTime?.slice(0, 10)}`));
      }
      const nf = under.filter((x) => x.file).length;
      return `${base || 'Classeur'} : ${nf} fichiers, ${under.filter((x) => x.folder).length} dossiers.\n` + (lines.join('\n') || '(vide)') + (shown.length < under.length && !a.dossiers_seulement ? `\n… (augmente « profondeur » pour voir plus)` : '');
    },
  },
  {
    name: 'rechercher',
    title: 'Rechercher',
    description: 'Cherche des fichiers ou dossiers du Classeur dont le nom ou le chemin contient tous les mots donnés (sans tenir compte des accents ni des majuscules).',
    inputSchema: { type: 'object', required: ['texte'], properties: { texte: { type: 'string', description: 'Mots à chercher, ex. « DL corrigé suites ».' } } },
    annotations: RO,
    async run(g, a) {
      const n = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const words = n(a.texte || '').split(/\s+/).filter(Boolean);
      const all = withPaths(await g.all()).filter((x) => !PROTECTED(x.path));
      const hits = all.filter((x) => words.every((w) => n(x.path).includes(w))).slice(0, 100);
      return hits.length ? hits.map((x) => (x.folder ? '📁 ' : '') + x.path + (x.file ? ` · ${fmt(x.size)}` : '')).join('\n') : 'Aucun résultat.';
    },
  },
  {
    name: 'lire_fichier',
    title: 'Lire un fichier',
    description: 'Lit un fichier. Texte (txt, md, tex, py, csv, json…) : son contenu. PDF, même numérisé ou manuscrit : pour chaque page, le texte et l\'IMAGE de la page (formules, schémas, figures), 5 pages par appel ; « pages » donne la suite. Photo (jpg, png, webp) : l\'image. Autre format : informations et lien temporaire.',
    inputSchema: { type: 'object', required: ['chemin'], properties: { chemin: pathProp('Chemin du fichier, ex. « Mathématiques/Cours/Ch. 01 Logique/Résumé.md ».'), pages: { type: 'string', description: 'PDF seulement, facultatif : « 3 », « 6-10 », « 1,4-6 ». Sans rien : les 5 premières.' } } },
    annotations: RO,
    async run(g, a, ici) {
      const it = await g.item(a.chemin);
      if (it.folder) throw new Error('C\'est un dossier : utilise « arborescence »');
      const ext = (it.name.split('.').pop() || '').toLowerCase();
      const isText = ['txt', 'md', 'tex', 'py', 'c', 'cpp', 'h', 'java', 'ml', 'sql', 'csv', 'json', 'js', 'html', 'css', 'sh', 'log', 'ipynb'].includes(ext);
      const meta = (await readMeta(g)).data;
      const info = { nom: it.name, chemin: split(a.chemin).join('/'), taille: fmt(it.size), modifie: it.lastModifiedDateTime, ...(meta.files?.[it.id] || {}), ...(meta.chemins?.[split(a.chemin).join('/')] || {}) };
      if (isText && it.size < 2_000_000) {
        const txt = await (await fetch(it['@microsoft.graph.downloadUrl'])).text();
        return `${JSON.stringify(info)}\n\n${txt}`;
      }
      if (ext === 'pdf' || IMAGES.includes(ext)) return { contenu: await lirePages(ici, it, info, { photo: ext !== 'pdf', pages: a.pages }) };
      return { ...info, lien_telechargement_temporaire: it['@microsoft.graph.downloadUrl'], note: 'Contenu non textuel : lien valable environ 1 heure.' };
    },
  },
  {
    name: 'creer_dossier',
    title: 'Créer un dossier',
    description: 'Crée un dossier (et les dossiers parents manquants). Ex. « Physique/TD/Énoncés/Ch. 03 Optique ».',
    inputSchema: { type: 'object', required: ['chemin'], properties: { chemin: pathProp('Chemin du dossier à créer.') } },
    annotations: WR,
    async run(g, a) {
      guard(a.chemin, 'créer');
      split(a.chemin).forEach(checkName);
      const f = await g.ensureFolder(a.chemin);
      return `Dossier prêt : ${split(a.chemin).join('/')} (${f.folder?.childCount ?? 0} éléments)`;
    },
  },
  {
    name: 'deplacer',
    title: 'Déplacer',
    description: 'Déplace un fichier ou un dossier vers un autre dossier (créé si besoin), en le renommant éventuellement. Garde ses infos lycée/année.',
    inputSchema: { type: 'object', required: ['chemin', 'destination'], properties: {
      chemin: pathProp('Élément à déplacer.'),
      destination: pathProp('Dossier de destination (vide = racine du Classeur).'),
      nouveau_nom: { type: 'string', description: 'Nouveau nom (facultatif, garde l\'extension).' },
    } },
    annotations: WR,
    async run(g, a) {
      guard(a.chemin, 'déplacer');
      if (PROTECTED(a.destination)) throw new Error('Destination protégée');
      const it = await g.item(a.chemin);
      const name = a.nouveau_nom ? checkName(a.nouveau_nom) : it.name;
      split(a.destination).forEach(checkName);
      const dest = split(a.destination).length ? await g.ensureFolder(a.destination) : await g.req('GET', ROOT);
      const from = split(a.chemin).join('/');
      const to = join(a.destination, name);
      if (it.folder && (to + '/').startsWith(from + '/')) throw new Error('Impossible de déplacer un dossier dans lui-même');
      await g.req('PATCH', `/me/drive/items/${it.id}`, { body: { parentReference: { id: dest.id }, name, '@microsoft.graph.conflictBehavior': 'fail' } });
      await movePathMeta(g, from, to).catch(() => {});
      const lay = it.folder && await layoutChange(g, from, to).catch(() => false);
      return `Déplacé : ${from} → ${to}${lay ? ' (affichage de l\'app mis à jour)' : ''}`;
    },
  },
  {
    name: 'renommer',
    title: 'Renommer',
    description: 'Renomme un fichier ou un dossier sur place, y compris une matière ou une catégorie (l\'app suit : couleur et catégories conservées). Marche aussi pour une matière/catégorie prévue qui n\'a pas encore de dossier.',
    inputSchema: { type: 'object', required: ['chemin', 'nouveau_nom'], properties: { chemin: pathProp('Élément à renommer.'), nouveau_nom: { type: 'string', description: 'Nouveau nom (avec l\'extension pour un fichier).' } } },
    annotations: WR,
    async run(g, a) {
      guard(a.chemin, 'renommer');
      checkName(a.nouveau_nom);
      const from = split(a.chemin).join('/');
      const to = [...split(a.chemin).slice(0, -1), a.nouveau_nom].join('/');
      const it = await g.item(a.chemin).catch((e) => { if (e.status === 404) return null; throw e; });
      if (!it) {
        const t = layoutTarget((await readMeta(g)).data.settings || {}, from);
        if (!t) throw new Error('Introuvable (vérifie le chemin)');
        await updateMeta(g, (d) => { if (t.c) setCatName(d.settings, t.s.id, t.c.id, a.nouveau_nom); else setSubjectName(d.settings, t.s, a.nouveau_nom); });
        return `Renommé dans l'app : ${from} → ${to} (pas encore de dossier ; il sera créé sous ce nom au premier fichier).`;
      }
      await g.req('PATCH', `/me/drive/items/${it.id}`, { body: { name: a.nouveau_nom, '@microsoft.graph.conflictBehavior': 'fail' } });
      await movePathMeta(g, from, to).catch(() => {});
      const lay = it.folder && await layoutChange(g, from, to).catch(() => false);
      return `Renommé : ${from} → ${to}${lay ? ' (affichage de l\'app mis à jour)' : ''}`;
    },
  },
  {
    name: 'mettre_a_la_corbeille',
    title: 'Mettre à la corbeille',
    description: 'Met un fichier ou un dossier dans la corbeille OneDrive (récupérable pendant 30 jours), y compris une matière ou une catégorie prévue (elle disparaît aussi de l\'app ; si elle n\'a pas de dossier, elle est seulement retirée de l\'affichage). Demande toujours confirmation à l\'utilisateur avant.',
    inputSchema: { type: 'object', required: ['chemin'], properties: { chemin: pathProp('Élément à mettre à la corbeille.') } },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    async run(g, a) {
      guard(a.chemin, 'supprimer');
      const it = await g.item(a.chemin).catch((e) => { if (e.status === 404) return null; throw e; });
      if (!it) {
        const t = layoutTarget((await readMeta(g)).data.settings || {}, a.chemin);
        if (!t) throw new Error('Introuvable (vérifie le chemin)');
        await updateMeta(g, (d) => { if (t.c) hideCat(d.settings, t.s.id, t.c.id); else hideSubject(d.settings, t.s); });
        return `Retiré de l'app : ${split(a.chemin).join('/')} (il n'avait pas de dossier). Pour le rétablir : outil « reglages », action « retablir ».`;
      }
      await g.req('DELETE', `/me/drive/items/${it.id}`);
      if (it.folder) await layoutChange(g, split(a.chemin).join('/'), null).catch(() => {});
      return `Mis à la corbeille : ${split(a.chemin).join('/')}${it.folder ? ` (${it.folder.childCount} éléments)` : ''}. Récupérable depuis la corbeille OneDrive.`;
    },
  },
  {
    name: 'ecrire_fichier_texte',
    title: 'Écrire un fichier texte',
    description: 'Crée ou remplace un fichier texte (fiche de révision .md, notes .txt, code .py, LaTeX .tex…) dans le Classeur.',
    inputSchema: { type: 'object', required: ['chemin', 'contenu'], properties: {
      chemin: pathProp('Chemin complet du fichier avec son extension, ex. « Mathématiques/Cours/Ch. 06 Suites réelles/Fiche - Suites.md ».'),
      contenu: { type: 'string', description: 'Contenu du fichier (UTF-8).' },
      remplacer: { type: 'boolean', description: 'Remplacer le fichier s\'il existe déjà (sinon un nouveau nom est choisi).' },
    } },
    annotations: WR,
    async run(g, a) {
      guard(a.chemin, 'écrire');
      split(a.chemin).forEach(checkName);
      const segs = split(a.chemin);
      if (segs.length > 1) await g.ensureFolder(segs.slice(0, -1).join('/'));
      const bytes = new TextEncoder().encode(a.contenu ?? '');
      if (bytes.length > 4_000_000) throw new Error('Fichier trop gros (4 Mo max)');
      const it = await g.req('PUT', g.url(a.chemin) + `/content?@microsoft.graph.conflictBehavior=${a.remplacer ? 'replace' : 'rename'}`, { body: bytes.buffer, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      return `Fichier écrit : ${[...segs.slice(0, -1), it.name].join('/')} (${fmt(it.size)})`;
    },
  },
  {
    name: 'ajouter_fichier',
    title: 'Ajouter un fichier',
    description: 'Ajoute dans le Classeur un NOUVEAU fichier envoyé par l\'utilisateur dans la conversation (PDF, image, Word…) ou accessible par une adresse web. Si un fichier du même nom existe déjà à cet endroit, rien n\'est créé (pas de doublon) : pour mettre à jour ce fichier, utilise « remplacer_fichier » ; sinon choisis un autre nom.',
    inputSchema: { type: 'object', required: ['dossier'], properties: {
      fichier: { type: 'object', description: 'Fichier joint par l\'utilisateur dans la conversation.', properties: { download_url: { type: 'string' }, file_id: { type: 'string' } } },
      url: { type: 'string', description: 'Ou : adresse web (https) du fichier à récupérer.' },
      dossier: pathProp('Dossier de destination, ex. « Mathématiques/DL/Énoncés » (créé si besoin).'),
      nom: { type: 'string', description: 'Nom du fichier avec extension, ex. « DL5 - Séries.pdf ».' },
    } },
    _meta: { 'openai/fileParams': ['fichier'] },
    annotations: { ...WR, openWorldHint: true },
    async run(g, a) {
      if (PROTECTED(a.dossier)) throw new Error('Destination protégée');
      split(a.dossier).forEach(checkName);
      const src = await fetchSource(a);
      const name = checkName((a.nom || src.name).replace(BAD, ' ').trim());
      const target = join(a.dossier, name);
      const existing = await g.item(target).catch((e) => { if (e.status === 404) return null; throw e; });
      if (existing) {
        if (existing.folder) throw new Error(`« ${target} » est un dossier`);
        const same = sameContent(existing, await hashOf(src.buf)) === true;
        throw new Error(same
          ? `Ce fichier est déjà dans le Classeur, identique : ${target}. Rien à faire.`
          : `Un fichier « ${name} » existe déjà dans ${split(a.dossier).join('/') || 'la racine'}. Rien n'a été créé. Pour le mettre à jour en gardant son nom et ses infos, utilise « remplacer_fichier » avec le chemin « ${target} ». Sinon, choisis un autre nom.`);
      }
      const chk = checkContent(name, src.buf);
      if (split(a.dossier).length) await g.ensureFolder(a.dossier);
      const it = await uploadNew(g, target, src.buf, src.type).catch((e) => {
        if (e.status === 409) throw new Error(`Un fichier « ${name} » vient d'apparaître à cet endroit. Rien n'a été créé : utilise « remplacer_fichier ».`);
        throw e;
      });
      return `Fichier ajouté : ${target} (${fmt(it.size)}${chk.pages ? `, ${chk.pages} pages` : ''})`;
    },
  },
  {
    name: 'remplacer_fichier',
    title: 'Remplacer un fichier',
    description: 'Met à jour un fichier EXISTANT du Classeur (ex. le PDF évolutif d\'un chapitre) avec une nouvelle version jointe ou accessible par une adresse web, en gardant exactement son chemin, son nom et ses infos (lycée, année). La nouvelle version est vérifiée avant (fichier complet, même type, PDF lisible) ; en cas de problème, l\'ancienne version est conservée ou restaurée. L\'historique des versions OneDrive garde aussi les anciennes versions.',
    inputSchema: { type: 'object', required: ['chemin'], properties: {
      chemin: pathProp('Chemin du fichier existant à mettre à jour, ex. « Mathématiques/Cours/Ch. 06 Suites réelles/Ch. 06 - Suites réelles.pdf ».'),
      fichier: { type: 'object', description: 'Nouvelle version, jointe par l\'utilisateur dans la conversation.', properties: { download_url: { type: 'string' }, file_id: { type: 'string' } } },
      url: { type: 'string', description: 'Ou : adresse web (https) de la nouvelle version.' },
    } },
    _meta: { 'openai/fileParams': ['fichier'] },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    async run(g, a) {
      guard(a.chemin, 'remplacer');
      const path = split(a.chemin).join('/');
      const old = await g.item(path);
      if (old.folder) throw new Error('C\'est un dossier, pas un fichier');
      const src = await fetchSource(a);

      // 1. Vérification de la nouvelle version, avant de toucher à quoi que ce soit.
      const chk = checkContent(old.name, src.buf);
      const newHash = await hashOf(src.buf);
      if (sameContent(old, newHash) === true) return `Aucun changement : la nouvelle version est identique à ${path}.`;

      // 2. Copie de l'ancienne version (filet de sécurité, en plus de l'historique OneDrive).
      let backup = null;
      let oldPages = null;
      if (old.size <= 60_000_000) {
        const r = await fetch(old['@microsoft.graph.downloadUrl']);
        if (!r.ok) throw new Error('Lecture de l\'ancienne version impossible : remplacement annulé, rien n\'a changé');
        backup = await r.arrayBuffer();
        if (backup.byteLength !== old.size) throw new Error('Ancienne version lue incomplète : remplacement annulé, rien n\'a changé');
        if (extOf(old.name) === 'pdf') { try { oldPages = checkPdf(new Uint8Array(backup)).pages; } catch {} }
      }

      // 3. Remplacement du contenu du même élément : même identifiant, donc même nom, même chemin, mêmes infos.
      let after;
      try {
        await uploadInto(g, old.id, src.buf, old.file?.mimeType || src.type, old.eTag);
        after = await g.req('GET', `/me/drive/items/${old.id}`);
        if (after.size !== src.buf.byteLength || sameContent(after, newHash) === false) throw new Error('contrôle après envoi échoué (taille ou empreinte différente)');
        if (after.name !== old.name || after.parentReference?.id !== old.parentReference?.id) throw new Error('nom ou emplacement modifié de façon inattendue');
      } catch (err) {
        if (err.status === 412) throw new Error('Le fichier a été modifié entre-temps (dans l\'app ou ailleurs) : remplacement annulé, rien n\'a changé. Relis-le puis réessaie.');
        const now = await g.req('GET', `/me/drive/items/${old.id}`).catch(() => null);
        const oh = old.file?.hashes || {}, nh = now?.file?.hashes || {};
        const changed = !now || now.size !== old.size || (oh.quickXorHash ? nh.quickXorHash !== oh.quickXorHash : oh.sha1Hash ? nh.sha1Hash !== oh.sha1Hash : now.eTag !== old.eTag);
        if (!changed) throw new Error(`Échec du remplacement (${err.message}). L'ancienne version est intacte.`);
        try {
          if (backup) await uploadInto(g, old.id, backup, old.file?.mimeType);
          else await restorePrevious(g, old.id);
        } catch {
          throw new Error(`Échec du remplacement (${err.message}) et de la restauration automatique. L'ancienne version reste récupérable dans l'historique des versions OneDrive de « ${path} ».`);
        }
        throw new Error(`Échec du remplacement (${err.message}). L'ancienne version a été restaurée.`);
      }
      const lines = [
        `Remplacé : ${path}`,
        `- ancienne version : ${fmt(old.size)}${oldPages ? `, ${oldPages} pages` : ''} → nouvelle : ${fmt(after.size)}${chk.pages ? `, ${chk.pages} pages` : ''}`,
        '- nom, emplacement et infos (lycée, année) conservés',
        '- l\'ancienne version reste dans l\'historique des versions OneDrive',
      ];
      if (oldPages && chk.pages && chk.pages < oldPages) lines.push(`Attention : la nouvelle version a moins de pages (${chk.pages} au lieu de ${oldPages}). Si ce n'est pas voulu, préviens l'utilisateur.`);
      if (chk.chiffre) lines.push('Note : ce PDF est protégé par mot de passe.');
      return lines.join('\n');
    },
  },
  {
    name: 'infos_fichier',
    title: 'Infos d\'un fichier',
    description: 'Renseigne les infos d\'un fichier ou de tous les fichiers d\'un dossier, affichées et filtrables dans l\'app : lycée d\'origine, année (MPSI, MP…) et, pour les annales, concours, session (année du concours) et thèmes.',
    inputSchema: { type: 'object', required: ['chemin'], properties: {
      chemin: pathProp('Fichier ou dossier (toutes ses fichiers sont concernés).'),
      lycee: { type: 'string', description: 'Nom du lycée (ajouté à la liste des lycées s\'il est nouveau). Chaîne vide pour effacer.' },
      annee: { type: 'string', description: 'Année, ex. « MPSI » ou « MP ». Chaîne vide pour effacer.' },
      concours: { type: 'string', description: 'Annales : concours, ex. « CCINP », « Mines-Ponts », « Centrale-Supélec », « X-ENS », « CNM (Maroc) ». Chaîne vide pour effacer.' },
      session: { type: 'string', description: 'Annales : année du concours, ex. « 2024 ». Chaîne vide pour effacer.' },
      themes: { type: 'array', items: { type: 'string' }, description: 'Annales : thèmes/chapitres, ex. [« Séries entières », « Algèbre linéaire »]. Liste vide pour effacer.' },
    } },
    annotations: WR,
    async run(g, a) {
      if ([a.lycee, a.annee, a.concours, a.session, a.themes].every((x) => x === undefined)) throw new Error('Indique au moins une info (lycee, annee, concours, session, themes)');
      const base = split(a.chemin).join('/');
      const it = await g.item(base);
      let paths = [base];
      if (it.folder) paths = withPaths(await g.all()).filter((x) => x.file && x.path.startsWith(base + '/')).map((x) => x.path);
      await updateMeta(g, (d) => {
        d.settings.lycees ||= [];
        d.settings.years ||= ['MPSI', 'MP'];
        if (a.lycee && !d.settings.lycees.some((l) => l.toLowerCase() === a.lycee.toLowerCase())) d.settings.lycees.push(a.lycee);
        if (a.annee && !d.settings.years.includes(a.annee)) d.settings.years.push(a.annee);
        for (const p of paths) {
          const cur = { ...(d.chemins[p] || {}) };
          if (a.lycee !== undefined) cur.lycee = a.lycee;
          if (a.annee !== undefined) cur.year = a.annee;
          if (a.concours !== undefined) { if (a.concours) cur.concours = a.concours; else delete cur.concours; }
          if (a.session !== undefined) { if (a.session) cur.session = String(a.session); else delete cur.session; }
          if (a.themes !== undefined) { if (a.themes?.length) cur.themes = a.themes; else delete cur.themes; }
          d.chemins[p] = cur;
        }
      });
      return `Infos mises à jour pour ${paths.length} fichier(s).`;
    },
  },
  {
    name: 'structure',
    title: 'Structure de l\'app',
    description: 'Montre comment l\'app organise le Classeur : matières affichées (noms actuels), matières et catégories supprimées ou renommées, lycées et années disponibles. À lire avant de réorganiser.',
    inputSchema: { type: 'object', properties: {} },
    annotations: RO,
    async run(g) {
      const st = (await readMeta(g)).data.settings || {};
      const all = withPaths(await g.all());
      const exists = (p) => all.some((x) => x.folder && x.path.toLowerCase() === p.toLowerCase());
      const subs = subjectList(st);
      const roots = all.filter((x) => x.folder && !x.path.includes('/') && !PROTECTED(x.path));
      const lines = ['Matières et dossiers affichés à l\'accueil :'];
      for (const s of subs) {
        if (s.hidden && !exists(s.name)) continue;
        const cs = catList(st, s.id);
        const renamed = cs.filter((c) => c.name !== CATEGORIES.find((d) => d.id === c.id).name).map((c) => `${CATEGORIES.find((d) => d.id === c.id).name} → ${c.name}`);
        const gone = cs.filter((c) => c.hidden && !exists(s.name + '/' + c.name)).map((c) => c.name);
        lines.push(`- ${s.name}${s.extra ? ' (matière ajoutée)' : ''}${exists(s.name) ? '' : ' (pas encore de dossier)'}${renamed.length ? ` ; catégories renommées : ${renamed.join(', ')}` : ''}${gone.length ? ` ; catégories supprimées : ${gone.join(', ')}` : ''}`);
      }
      for (const r of roots) if (!subs.some((s) => s.name.toLowerCase() === r.name.toLowerCase())) lines.push(`- ${r.name} (dossier libre)`);
      const del = subs.filter((s) => s.hidden && !exists(s.name)).map((s) => s.name);
      if (del.length) lines.push('Matières supprimées (rétablir avec « reglages ») : ' + del.join(', '));
      lines.push('Catégories prévues par matière : ' + CATEGORIES.map((c) => c.name).join(', ') + ' (sauf renommées/supprimées ci-dessus).');
      lines.push('Lycées : ' + ((st.lycees || []).join(', ') || 'aucun'));
      lines.push('Années : ' + (st.years || ['MPSI', 'MP']).join(', '));
      return lines.join('\n');
    },
  },
  {
    name: 'reglages',
    title: 'Réglages de l\'app',
    description: 'Modifie les réglages de l\'app, comme dans son écran Réglages : listes des lycées et des années, ajout d\'une matière (carte colorée avec catégories), rétablissement d\'une matière ou catégorie supprimée.',
    inputSchema: { type: 'object', required: ['action'], properties: {
      action: { type: 'string', enum: ['ajouter_lycee', 'retirer_lycee', 'ajouter_annee', 'retirer_annee', 'ajouter_matiere', 'retablir'], description: 'Action à faire.' },
      valeur: { type: 'string', description: 'Nom du lycée, de l\'année (ex. « MP* ») ou de la matière ; pour « retablir », chemin de la matière ou catégorie supprimée (ex. « Physique » ou « Physique/TP »).' },
    } },
    annotations: WR,
    async run(g, a) {
      const v = String(a.valeur || '').trim();
      if (!v) throw new Error('Indique « valeur »');
      const same = (x, y) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === y.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      let msg = '';
      if (a.action === 'ajouter_matiere') {
        checkName(v);
        await updateMeta(g, (d) => {
          const st = d.settings;
          if (subjectList(st).some((s) => same(s.name, v))) { msg = `La matière « ${v} » existe déjà.`; return; }
          const list = (st.extraSubjects ||= []);
          const id = 'x-' + v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now().toString(36);
          list.push({ id, name: v, short: v, abbr: v.slice(0, 2), color: SUBJECT_COLORS[(SUBJECTS.length + list.length) % SUBJECT_COLORS.length] });
        });
        await g.ensureFolder(subjectList((await readMeta(g)).data.settings || {}).find((s) => same(s.name, v))?.name || v);
        return msg ? msg + ' Son dossier est prêt.' : `Matière ajoutée : ${v} (dossier créé, catégories proposées dans l'app).`;
      }
      if (a.action === 'retablir') {
        const segs = split(v);
        await updateMeta(g, (d) => {
          const s = subjectList(d.settings).find((x) => same(x.name, segs[0] || ''));
          if (!s) { msg = 'Matière inconnue : ' + segs[0]; return; }
          if (segs.length === 1) { showSubject(d.settings, s.id); msg = `Matière rétablie : ${s.name}`; return; }
          const c = catList(d.settings, s.id).find((x) => same(x.name, segs[1]));
          if (!c) { msg = 'Catégorie inconnue : ' + segs[1]; return; }
          showCat(d.settings, s.id, c.id); msg = `Catégorie rétablie : ${s.name}/${c.name}`;
        });
        return msg;
      }
      const key = a.action.endsWith('lycee') ? 'lycees' : 'years';
      await updateMeta(g, (d) => {
        const cur = d.settings[key] || (key === 'years' ? ['MPSI', 'MP'] : []);
        d.settings[key] = a.action.startsWith('ajouter') ? (cur.some((x) => same(x, v)) ? cur : [...cur, v]) : cur.filter((x) => !same(x, v));
      });
      return `${key === 'lycees' ? 'Lycées' : 'Années'} mis à jour.`;
    },
  },
  {
    name: 'consignes',
    title: 'Règles de rangement',
    description: 'Rappelle les règles de rangement du Classeur (matières, catégories, noms). À lire avant une réorganisation.',
    inputSchema: { type: 'object', properties: {} },
    annotations: RO,
    async run() { return RULES; },
  },
];
