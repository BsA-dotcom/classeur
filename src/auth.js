import { APP } from './config.js';

// Connexion au compte Microsoft, par le serveur de l'app (connecteur-chatgpt/app-auth.js).
// Microsoft limite à 24 h la connexion d'une app 100 % navigateur ; passée par le serveur,
// elle dure tant que l'app sert régulièrement. L'app garde seulement un « jeton de session »
// chiffré, que seul le serveur sait utiliser, et le jeton d'accès du moment (en mémoire).

const SESSION = 'classeur.session';
const ACCOUNT = 'classeur.account';
const AFTER = 'classeur.afterLogin';

const unb64u = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))));

export async function createAuth() {
  const server = APP.authServer;
  const base = new URL('./', location.href).href;
  let error = null;

  // Retour de la page de connexion Microsoft (via le serveur).
  const h = location.hash;
  if (h.startsWith('#/connexion/') || h.startsWith('#/connexion-erreur/')) {
    if (h.startsWith('#/connexion/')) {
      const [session, acc] = h.slice('#/connexion/'.length).split('.');
      try {
        localStorage.setItem(ACCOUNT, unb64u(acc));
        localStorage.setItem(SESSION, session);
        // Ancienne connexion (bibliothèque MSAL) : plus utilisée.
        for (const k of Object.keys(localStorage)) if (k.startsWith('msal.')) localStorage.removeItem(k);
      } catch { error = 'Réponse de connexion illisible. Réessaie.'; }
    } else {
      error = decodeURIComponent(h.slice('#/connexion-erreur/'.length)) || 'Connexion refusée.';
    }
    const after = sessionStorage.getItem(AFTER) || '';
    sessionStorage.removeItem(AFTER);
    history.replaceState(null, '', location.pathname + location.search + after);
  }

  // Dans Mizan : même serveur de connexion, même application Microsoft, même dossier OneDrive.
  // La session de Mizan sert aussi à Classeur (copiée une fois ; chacune se renouvelle ensuite de son côté).
  const integre = (() => { try { return window.top !== window && !!window.parent.mizanEspaceClasseur; } catch { return false; } })();
  if (integre && !localStorage.getItem(SESSION) && localStorage.getItem('mizan.session')) {
    try { localStorage.setItem(SESSION, localStorage.getItem('mizan.session')); localStorage.setItem(ACCOUNT, localStorage.getItem('mizan.account')); } catch {}
  }
  let account = null;
  // Session finie : le compte reste connu, les documents gardés sur l'appareil s'ouvrent toujours ; seule la synchro attend la reconnexion.
  try { account = JSON.parse(localStorage.getItem(ACCOUNT)); } catch {}
  let tok = null;      // { v, exp }
  let pending = null;  // renouvellement en cours

  const clear = () => {
    localStorage.removeItem(SESSION);
    localStorage.removeItem(ACCOUNT);
    tok = null;
  };

  const aRefaire = () => Object.assign(new Error('Reconnecte-toi à OneDrive'), { status: 401, code: 'relogin', offline: true });
  /** Dans Mizan, sa session plus récente sert d'abord : se reconnecter une fois suffit pour les deux. */
  const reprendreMizan = (vieille) => { const s = integre && localStorage.getItem('mizan.session'); if (!s || s === vieille) return false; localStorage.setItem(SESSION, s); return true; };

  return {
    error,
    account: () => account,
    aReconnecter: () => !!account && !localStorage.getItem(SESSION) && !(integre && localStorage.getItem('mizan.session')),
    login() {
      // La page Microsoft refuse de s'afficher dans un cadre : Mizan s'en charge (connexion partagée).
      if (integre) { if (localStorage.getItem('mizan.session')) clear(); window.parent.mizanConnexionClasseur?.(); return; }
      sessionStorage.setItem(AFTER, location.hash.startsWith('#/connexion') ? '' : location.hash);
      const p = new URLSearchParams({ return: base });
      if (account?.username) p.set('login_hint', account.username);
      location.href = `${server}/auth/login?${p}`;
    },
    logout() {
      clear();
      for (const k of Object.keys(localStorage)) if (k.startsWith('msal.')) localStorage.removeItem(k);
      location.replace(base);
    },
    async token() {
      if (!account) throw Object.assign(new Error('Non connecté'), { status: 401 });
      if (tok && tok.exp - Date.now() > 5 * 60 * 1000) return tok.v;
      if (!localStorage.getItem(SESSION) && !reprendreMizan('')) throw aRefaire();
      pending ||= (async () => {
        let r;
        try {
          r = await fetch(`${server}/auth/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ session: localStorage.getItem(SESSION) }), // la plus récente (autres onglets)
            signal: AbortSignal.timeout?.(30e3), // jamais d'attente sans fin
          });
        } catch {
          throw Object.assign(new Error('Connexion impossible'), { offline: true });
        }
        const d = await r.json().catch(() => ({}));
        if (r.status === 401 && d.error === 'relogin') {
          const vieille = localStorage.getItem(SESSION); localStorage.removeItem(SESSION); tok = null; // connexion retirée (mot de passe changé, accès révoqué…)
          if (reprendreMizan(vieille)) { pending = null; return this.token(); }
          throw aRefaire();
        }
        if (!r.ok || !d.access_token) throw Object.assign(new Error('Serveur de connexion indisponible'), { status: r.status, offline: true });
        if (d.session) localStorage.setItem(SESSION, d.session);
        tok = { v: d.access_token, exp: Date.now() + (d.expires_in || 3600) * 1000 };
        return tok.v;
      })().finally(() => { pending = null; });
      return pending;
    },
  };
}
