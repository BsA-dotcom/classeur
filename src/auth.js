import { APP } from './config.js';

// Connexion au compte Microsoft (bibliothèque officielle MSAL, chargée depuis vendor/).
export async function createAuth(clientId) {
  const msal = window.msal;
  if (!msal) throw new Error('Bibliothèque de connexion indisponible (hors ligne ?)');
  const base = new URL('./', location.href).href;
  const app = new msal.PublicClientApplication({
    auth: {
      clientId,
      authority: APP.authority,
      redirectUri: base + 'redirect.html',
      postLogoutRedirectUri: base,
    },
    cache: { cacheLocation: 'localStorage' },
  });
  await app.initialize();
  const res = await app.handleRedirectPromise().catch((e) => { console.warn(e); return null; });
  if (res && res.account) app.setActiveAccount(res.account);
  else if (!app.getActiveAccount()) {
    const all = app.getAllAccounts();
    if (all.length) app.setActiveAccount(all[0]);
  }

  return {
    account: () => app.getActiveAccount(),
    login: () => app.loginRedirect({ scopes: APP.scopes, prompt: 'select_account' }),
    logout: () => app.logoutRedirect({ account: app.getActiveAccount() }),
    async token() {
      const account = app.getActiveAccount();
      if (!account) throw Object.assign(new Error('Non connecté'), { status: 401 });
      try {
        const r = await app.acquireTokenSilent({ scopes: APP.scopes, account });
        return r.accessToken;
      } catch (e) {
        if (e instanceof msal.InteractionRequiredAuthError) {
          await app.acquireTokenRedirect({ scopes: APP.scopes, account });
        }
        throw e;
      }
    },
  };
}
