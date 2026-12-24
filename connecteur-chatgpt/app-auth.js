// Connexion longue durée pour l'app Classeur.
//
// Microsoft limite à 24 h la connexion d'une app qui tourne entièrement dans le navigateur.
// Ici, c'est ce serveur (client « confidentiel », avec un secret) qui obtient le jeton de
// renouvellement : il reste valable tant que l'app sert régulièrement.
//
// Sans base de données : le jeton de renouvellement est chiffré (AES-GCM, clé SESSION_KEY)
// et c'est l'app qui garde ce « jeton de session » chiffré. Seul ce serveur peut l'utiliser.
// Secrets (wrangler secret put) : MS_CLIENT_SECRET (Azure), SESSION_KEY (32 octets en base64).
//
// Deux voies (25/12/2026). MS_CLIENT_SECRET expire (24 mois au plus) et couperait alors toute la synchro. La voie « durable » n'a pas de clé :
// client public avec PKCE, comme pour ChatGPT et Claude. Elle demande une seule chose, une fois : que l'adresse <serveur>/auth/retour soit
// ajoutée dans Azure (Authentification › Applications de bureau et mobiles). Le serveur s'en aperçoit seul et la préfère dès qu'elle existe ;
// tant qu'elle n'existe pas, ou si elle échoue, l'ancienne voie sert comme avant. Une session se renouvelle par la voie qui l'a créée.

const ALLOWED = [
  'https://bsa-dotcom.github.io/classeur/',
  'https://mizan.connecteur-chatgpt.workers.dev/', // Mizan (même compte, données séparées)
  'https://app.mizan.prepa/', // appli Android Mizan (origine interne de l'appli, servie par l'appli elle-même)
  'http://127.0.0.1:5173/',
  'http://localhost:5173/',
];
const SCOPES = 'Files.ReadWrite.AppFolder User.Read offline_access openid profile';
const STATE_TTL = 15 * 60 * 1000;
const AVEC_CLE = '/auth/callback', DURABLE = '/auth/retour';
let connue = null; // { ok, t } : l'adresse durable est-elle enregistrée ? (gardé une heure)
/** Demande muette à Microsoft : une adresse enregistrée ramène chez nous avec « login_required » ; une adresse inconnue reste sur une page d'erreur. */
export async function voieDurable(env, ms, origin, lire = fetch) {
  if (connue && Date.now() - connue.t < 3600e3) return connue.ok; let ok = false;
  try {
    let u = `${ms}/authorize?${new URLSearchParams({ client_id: env.CLIENT_ID, response_type: 'code', response_mode: 'query', scope: 'openid', prompt: 'none', state: 'essai', redirect_uri: origin + DURABLE, code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256' })}`;
    for (let n = 0; n < 4; n++) { const r = await lire(u, { redirect: 'manual', signal: AbortSignal.timeout?.(4000) }), l = r.headers.get('location'); if (!l) break; u = new URL(l, u).href; if (u.startsWith(origin + DURABLE)) { ok = /[?&]error=(login|interaction|consent|account_selection)_required/.test(u); break; } if (!/^https:\/\/login\.(live|microsoftonline)\.com\//.test(u)) break; }
    connue = { ok, t: Date.now() };
  } catch { return false; } // réseau : on ne conclut rien, l'ancienne voie sert cette fois
  return ok;
}
export const oublierVoie = () => { connue = null; };

const allowedOrigin = (o) => ALLOWED.some((a) => new URL(a).origin === o);
const allowedReturn = (u) => ALLOWED.some((a) => u.startsWith(a));

function corsFor(req, r) {
  const o = req.headers.get('origin');
  if (o && allowedOrigin(o)) {
    r.headers.set('Access-Control-Allow-Origin', o);
    r.headers.set('Access-Control-Allow-Headers', 'Content-Type');
    r.headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    r.headers.set('Vary', 'Origin');
  }
  r.headers.set('Cache-Control', 'no-store');
  return r;
}
const jsonFor = (req, o, status = 200) => corsFor(req, new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } }));

// ---------- chiffrement ----------
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
let keyP = null;
function key(env) {
  if (!env.SESSION_KEY) throw new Error('SESSION_KEY manquant');
  keyP ||= crypto.subtle.importKey('raw', unb64u(env.SESSION_KEY.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return keyP;
}
async function seal(env, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), new TextEncoder().encode(JSON.stringify(obj)));
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv); out.set(new Uint8Array(ct), 12);
  return b64u(out);
}
async function open(env, s) {
  try {
    const b = unb64u(String(s || ''));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, await key(env), b.slice(12));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch { return null; }
}

// ---------- compte (même identifiant que la bibliothèque MSAL utilisée avant) ----------
function accountFrom(data) {
  const dec = (s) => { try { return JSON.parse(new TextDecoder().decode(unb64u(s))); } catch { return {}; } };
  const ci = data.client_info ? dec(data.client_info) : {};
  const id = data.id_token ? dec(data.id_token.split('.')[1] || '') : {};
  const uid = ci.uid || id.oid || id.sub;
  const utid = ci.utid || id.tid;
  return { homeAccountId: `${uid}.${utid}`, name: id.name || '', username: id.preferred_username || id.email || '' };
}

async function msToken(env, ms, params, publique = false) {
  const body = new URLSearchParams({ ...params, client_id: env.CLIENT_ID, ...(publique ? {} : { client_secret: env.MS_CLIENT_SECRET || '' }), scope: SCOPES, client_info: '1' });
  const r = await fetch(`${ms}/token`, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) console.log('app-auth token ' + r.status + ' ' + (data.error || '') + ' ' + (data.error_description || '').slice(0, 200));
  return { ok: r.ok, data };
}

// ---------- routes ----------
export async function appAuth(req, env, url, ms) {
  if (req.method === 'OPTIONS') return corsFor(req, new Response(null, { status: 204 }));

  if (url.pathname === '/auth/login') {
    const ret = url.searchParams.get('return') || '';
    if (!allowedReturn(ret)) return new Response('Adresse de retour non autorisée', { status: 400 });
    const verifier = b64u(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const pub = url.searchParams.get('voie') !== 'cle' && await voieDurable(env, ms, url.origin);
    const state = await seal(env, { ret, verifier, t: Date.now(), ...(pub ? { pub: 1 } : {}) });
    const p = new URLSearchParams({
      client_id: env.CLIENT_ID, response_type: 'code', redirect_uri: url.origin + (pub ? DURABLE : AVEC_CLE), response_mode: 'query',
      scope: SCOPES, state, code_challenge: challenge, code_challenge_method: 'S256',
    });
    const hint = url.searchParams.get('login_hint');
    if (hint) p.set('login_hint', hint); else p.set('prompt', 'select_account');
    return Response.redirect(`${ms}/authorize?${p}`, 302);
  }

  if (url.pathname === AVEC_CLE || url.pathname === DURABLE) {
    const pub = url.pathname === DURABLE;
    const st = await open(env, url.searchParams.get('state'));
    if (!st || !allowedReturn(st.ret) || Date.now() - st.t > STATE_TTL) return new Response('Connexion expirée : recommence depuis l’app.', { status: 400 });
    const back = (frag) => {
      const dest = st.ret.split('#')[0] + '#/' + frag;
      // Appli Android : WebView ne sert pas une redirection HTTP vers l'adresse interne de l'appli ; une navigation par la page, si.
      if (!dest.startsWith('https://app.mizan.prepa/')) return Response.redirect(dest, 302);
      return new Response(`<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Mizan</title><script>location.replace(${JSON.stringify(dest).replace(/</g, '\\u003c')})</script>`,
        { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    };
    const err = url.searchParams.get('error');
    if (err) return back('connexion-erreur/' + encodeURIComponent(url.searchParams.get('error_description')?.split('\n')[0] || err));
    const { ok, data } = await msToken(env, ms, { grant_type: 'authorization_code', code: url.searchParams.get('code') || '', redirect_uri: url.origin + url.pathname, code_verifier: st.verifier }, pub);
    // adresse ajoutée dans Azure sous le mauvais type (« Web » au lieu de « bureau et mobiles ») : Microsoft réclame une clé ; on repasse par l'ancienne voie
    if (!ok && pub && /invalid_client|unauthorized_client|invalid_request/.test(data.error || '')) { connue = { ok: false, t: Date.now() }; return Response.redirect(`${url.origin}/auth/login?${new URLSearchParams({ return: st.ret, voie: 'cle' })}`, 302); }
    if (!ok || !data.refresh_token) return back('connexion-erreur/' + encodeURIComponent(data.error_description?.split('\n')[0] || data.error || 'Connexion refusée'));
    const acc = accountFrom(data);
    const session = await seal(env, { rt: data.refresh_token, acc, t: Date.now(), ...(pub ? { pub: 1 } : {}) });
    return back('connexion/' + session + '.' + b64u(new TextEncoder().encode(JSON.stringify(acc))));
  }

  if (url.pathname === '/auth/token' && req.method === 'POST') {
    const o = req.headers.get('origin');
    if (o && !allowedOrigin(o)) return jsonFor(req, { error: 'origin' }, 403);
    const body = await req.json().catch(() => ({}));
    const s = await open(env, body.session);
    if (!s?.rt) return jsonFor(req, { error: 'relogin' }, 401);
    const { ok, data } = await msToken(env, ms, { grant_type: 'refresh_token', refresh_token: s.rt }, !!s.pub);
    if (!ok) {
      let relogin = ['invalid_grant', 'interaction_required', 'consent_required', 'login_required'].includes(data.error);
      if (!relogin && !s.pub && data.error === 'invalid_client' && await voieDurable(env, ms, url.origin)) relogin = true; // clé expirée, mais la voie durable est prête : se reconnecter une fois suffit
      return jsonFor(req, { error: relogin ? 'relogin' : 'microsoft', detail: data.error || '' }, relogin ? 401 : 502);
    }
    const session = await seal(env, { rt: data.refresh_token || s.rt, acc: s.acc, t: Date.now(), ...(s.pub ? { pub: 1 } : {}) });
    return jsonFor(req, { access_token: data.access_token, expires_in: data.expires_in, session, account: s.acc, durable: !!s.pub });
  }

  if (url.pathname === '/auth/etat' && url.searchParams.has('neuf') && connue && Date.now() - connue.t > 15e3) connue = null; // « Vérifier » : on redemande vraiment
  if (url.pathname === '/auth/etat') return jsonFor(req, { durable: await voieDurable(env, ms, url.origin) }); // lu par Mizan (Réglages › Est-ce que tout marche)
  return corsFor(req, new Response('Introuvable', { status: 404 }));
}
