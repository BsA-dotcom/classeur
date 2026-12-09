// Connecteur « Classeur » pour ChatGPT (serveur MCP, Cloudflare Worker).
//
// - Sans état, sans base de données, sans secret : ChatGPT se connecte avec le compte Microsoft
//   de l'utilisateur (OAuth), et Microsoft ne donne accès qu'au dossier de l'app
//   (Files.ReadWrite.AppFolder → OneDrive/Applications/Classeur). Le reste du OneDrive est inaccessible.
// - Ce serveur relaie l'OAuth vers Microsoft (en retirant les paramètres que Microsoft refuse)
//   puis traduit les outils MCP en appels Microsoft Graph avec le jeton reçu.

const CLIENT_ID = 'ffba5a2b-d5d9-491c-b5c7-bc704f2a99a8'; // inscription Azure « Classeur » (la même que l'app)
const MS = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const SCOPES = 'Files.ReadWrite.AppFolder User.Read offline_access';
const G = 'https://graph.microsoft.com/v1.0';
const ROOT = '/me/drive/special/approot';
const META = '.classeur/donnees.json';
const VERSION = '1.0.0';

const SUBJECTS = ['Mathématiques', 'Physique', 'Chimie', "Sciences de l'ingénieur", 'Anglais', 'Français', 'Informatique', 'TIPE', 'Arabe', 'Général'];
const CATS = ['Cours', 'TD', 'TP', 'DL', 'DS', 'Colles', 'Livres', 'Ressources externes', 'Autres'];

const RULES = `Tu gères le dossier « Classeur » (OneDrive/Applications/Classeur) d'un élève de prépa MPSI/MP.
L'app Classeur (PC + téléphone) affiche exactement cette arborescence : tout ce que tu fais y apparaît en moins d'une minute.

Arborescence : <Matière>/<Catégorie>/… avec
- Matières (noms exacts) : ${SUBJECTS.join(', ')}. Une nouvelle matière = un nouveau dossier à la racine.
- Catégories (noms exacts) : ${CATS.join(', ')}.
- Seuls TD, TP, DL, DS et Colles ont les sous-dossiers « Énoncés » et « Corrigés » (avec accents).
- Documents d'un autre professeur ou lycée : <Matière>/Ressources externes/<Nom du prof>/<Ch. NN Titre>/ (énoncé et corrigé côte à côte, corrigé nommé « Corrigé - <titre>.pdf »).
- Programme officiel : <Matière>/Ressources externes/Programme officiel/.
- Chapitres : « Ch. NN Titre » (deux chiffres). Noms de fichiers courts, numéro en premier : « DL4 - Continuité uniforme.pdf ».
- Pas de caractères " * : < > ? / \\ | # % dans les noms. Chemins de moins de 250 caractères.
- Ne touche jamais au dossier .classeur ni aux fichiers AGENTS.md et CLAUDE.md.

Chemins : toujours relatifs au dossier Classeur, séparés par « / » (ex. « Mathématiques/DL/Énoncés »). Chaîne vide = racine.
Avant de réorganiser, regarde l'arborescence. Pour un rangement important, propose le plan à l'utilisateur avant d'agir.
La suppression met à la corbeille OneDrive (récupérable 30 jours) : demande toujours confirmation avant.`;

// ---------------------------------------------------------------- HTTP
export default {
  async fetch(req) {
    const url = new URL(req.url);
    const origin = url.origin;
    if (req.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));
    try {
      switch (url.pathname) {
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
        case '/mcp': return mcp(req, origin);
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
async function mcp(req, origin) {
  const auth = req.headers.get('authorization') || '';
  const challenge = { 'WWW-Authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"` };
  if (req.method !== 'POST') return cors(new Response('Méthode non prise en charge', { status: 405, headers: { Allow: 'POST' } }));
  if (!/^Bearer\s+\S+/i.test(auth)) return json({ error: 'unauthorized' }, 401, challenge);
  const tok = auth.replace(/^Bearer\s+/i, '');
  const msg = await req.json();
  const handle = async (m) => {
    if (m.id === undefined) return null; // notification
    try {
      return { jsonrpc: '2.0', id: m.id, result: await rpc(m, tok) };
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

async function rpc(m, tok) {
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
        const out = await t.run(new Graph(tok), m.params.arguments || {});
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
        throw Object.assign(new Error(r.status === 404 ? 'Introuvable (vérifie le chemin)' : r.status === 409 ? 'Un élément porte déjà ce nom à cet endroit' : msg), { status: r.status, code: data?.error?.code });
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
    return items.filter((x) => !x.deleted);
  }
}

const split = (p) => String(p || '').replace(/\\/g, '/').split('/').map((s) => s.trim()).filter((s) => s && s !== '.');
const join = (...a) => a.flatMap(split).join('/');
const PROTECTED = (p) => { const s = split(p); return s[0] === '.classeur' || (s.length === 1 && /^(AGENTS|CLAUDE)\.md$/i.test(s[0])); };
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
  const cache = new Map();
  const pathOf = (x) => {
    if (!x || x === root || x.root) return '';
    if (cache.has(x.id)) return cache.get(x.id);
    const parent = byId.get(x.parentReference?.id);
    const p = parent && parent !== root && !parent.root ? pathOf(parent) + '/' + x.name : x.name;
    cache.set(x.id, p);
    return p;
  };
  return items.filter((x) => x !== root && !x.root).map((x) => ({ ...x, path: pathOf(x) }));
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
    description: 'Lit le contenu d\'un fichier texte (txt, md, tex, py, csv, json…) ou renvoie les informations d\'un autre fichier (PDF, image…) avec un lien de téléchargement temporaire.',
    inputSchema: { type: 'object', required: ['chemin'], properties: { chemin: pathProp('Chemin du fichier, ex. « Mathématiques/Cours/Ch. 01 Logique/Résumé.md ».') } },
    annotations: RO,
    async run(g, a) {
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
      return `Déplacé : ${from} → ${to}`;
    },
  },
  {
    name: 'renommer',
    title: 'Renommer',
    description: 'Renomme un fichier ou un dossier sur place.',
    inputSchema: { type: 'object', required: ['chemin', 'nouveau_nom'], properties: { chemin: pathProp('Élément à renommer.'), nouveau_nom: { type: 'string', description: 'Nouveau nom (avec l\'extension pour un fichier).' } } },
    annotations: WR,
    async run(g, a) {
      guard(a.chemin, 'renommer');
      checkName(a.nouveau_nom);
      const it = await g.item(a.chemin);
      await g.req('PATCH', `/me/drive/items/${it.id}`, { body: { name: a.nouveau_nom, '@microsoft.graph.conflictBehavior': 'fail' } });
      const from = split(a.chemin).join('/');
      const to = [...split(a.chemin).slice(0, -1), a.nouveau_nom].join('/');
      await movePathMeta(g, from, to).catch(() => {});
      return `Renommé : ${from} → ${to}`;
    },
  },
  {
    name: 'mettre_a_la_corbeille',
    title: 'Mettre à la corbeille',
    description: 'Met un fichier ou un dossier dans la corbeille OneDrive (récupérable pendant 30 jours). Demande toujours confirmation à l\'utilisateur avant.',
    inputSchema: { type: 'object', required: ['chemin'], properties: { chemin: pathProp('Élément à mettre à la corbeille.') } },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    async run(g, a) {
      guard(a.chemin, 'supprimer');
      const it = await g.item(a.chemin);
      await g.req('DELETE', `/me/drive/items/${it.id}`);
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
    description: 'Ajoute dans le Classeur un fichier envoyé par l\'utilisateur dans la conversation (PDF, image, Word…) ou un fichier accessible par une adresse web. Range-le directement au bon endroit.',
    inputSchema: { type: 'object', required: ['dossier'], properties: {
      fichier: { type: 'object', description: 'Fichier joint par l\'utilisateur dans la conversation.', properties: { download_url: { type: 'string' }, file_id: { type: 'string' } } },
      url: { type: 'string', description: 'Ou : adresse web (https) du fichier à récupérer.' },
      dossier: pathProp('Dossier de destination, ex. « Mathématiques/DL/Énoncés » (créé si besoin).'),
      nom: { type: 'string', description: 'Nom du fichier avec extension, ex. « DL5 - Séries.pdf ».' },
    } },
    _meta: { 'openai/fileParams': ['fichier'] },
    annotations: { ...WR, openWorldHint: true },
    async run(g, a) {
      const src = a.fichier?.download_url || a.fichier?.url || (typeof a.fichier === 'string' ? a.fichier : null) || a.url;
      if (!src || !/^https:\/\//i.test(src)) throw new Error('Il faut un fichier joint ou une adresse https');
      if (PROTECTED(a.dossier)) throw new Error('Destination protégée');
      split(a.dossier).forEach(checkName);
      const r = await fetch(src);
      if (!r.ok) throw new Error('Téléchargement du fichier impossible (' + r.status + ')');
      let name = a.nom;
      if (!name) {
        const cd = r.headers.get('content-disposition') || '';
        const m = cd.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
        name = m ? decodeURIComponent(m[1] || m[2]) : decodeURIComponent(new URL(src).pathname.split('/').pop() || 'Fichier');
      }
      name = checkName(name.replace(BAD, ' ').trim());
      const buf = await r.arrayBuffer();
      if (split(a.dossier).length) await g.ensureFolder(a.dossier);
      const target = join(a.dossier, name);
      let it;
      if (buf.byteLength <= 4_000_000) {
        it = await g.req('PUT', g.url(target) + '/content?@microsoft.graph.conflictBehavior=rename', { body: buf, headers: { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream' } });
      } else {
        const s = await g.req('POST', g.url(target) + '/createUploadSession', { body: { item: { '@microsoft.graph.conflictBehavior': 'rename' } } });
        const CH = 320 * 1024 * 20;
        for (let off = 0; off < buf.byteLength; off += CH) {
          const end = Math.min(off + CH, buf.byteLength);
          const res = await fetch(s.uploadUrl, { method: 'PUT', body: buf.slice(off, end), headers: { 'Content-Range': `bytes ${off}-${end - 1}/${buf.byteLength}` } });
          if (!res.ok && res.status !== 202) throw new Error('Envoi interrompu (' + res.status + ')');
          if (end === buf.byteLength) it = await res.json();
        }
      }
      return `Fichier ajouté : ${join(a.dossier, it.name)} (${fmt(it.size)})`;
    },
  },
  {
    name: 'infos_fichier',
    title: 'Lycée et année',
    description: 'Renseigne le lycée d\'origine et/ou l\'année (MPSI, MP…) d\'un fichier ou de tous les fichiers d\'un dossier. Affichés et filtrables dans l\'app.',
    inputSchema: { type: 'object', required: ['chemin'], properties: {
      chemin: pathProp('Fichier ou dossier (toutes ses fichiers sont concernés).'),
      lycee: { type: 'string', description: 'Nom du lycée (ajouté à la liste des lycées s\'il est nouveau). Chaîne vide pour effacer.' },
      annee: { type: 'string', description: 'Année, ex. « MPSI » ou « MP ». Chaîne vide pour effacer.' },
    } },
    annotations: WR,
    async run(g, a) {
      if (a.lycee === undefined && a.annee === undefined) throw new Error('Indique « lycee » et/ou « annee »');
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
          d.chemins[p] = cur;
        }
      });
      return `Infos mises à jour pour ${paths.length} fichier(s).`;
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
