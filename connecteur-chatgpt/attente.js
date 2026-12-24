// Un seul à la fois sur un PDF (24/12/2026 : l'appli, le téléphone et un assistant écrivaient le même cours en même temps → « 409 »).
// Mizan pose un verrou dans .mizan/verrous pendant qu'il range ; les outils qui écrivent attendent qu'il ait fini, et si c'est long,
// ils le disent clairement, sans rien modifier. Un fichier tenu par un autre envoi (409, 423) se libère : on réessaie avant d'échouer.
export const ATTENTES = { verrou: [2000, 4000, 6000, 8000], occupe: [1500, 4000, 9000] };
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** Rangements de Mizan en cours : [secondes restantes au plus]. Illisible ou absent : aucun (jamais de blocage pour un doute). */
export async function verrousMizan(g, racine, maintenant = Date.now()) {
  const l = await g.req('GET', `${racine}:/.mizan/verrous:/children?$select=name,file,@microsoft.graph.downloadUrl&$top=50`).catch(() => null), out = [];
  for (const x of l?.value || []) { const v = await fetch(x['@microsoft.graph.downloadUrl']).then((r) => (r.ok ? r.json() : null)).catch(() => null); if (v?.jusqua > maintenant) out.push(Math.ceil((v.jusqua - maintenant) / 1000)); }
  return out;
}
/** Attend la fin d'un rangement (20 s au plus). true : la voie est libre. */
export async function voieLibre(g, racine) { for (const ms of [0, ...ATTENTES.verrou]) { if (ms) await dormir(ms); if (!(await verrousMizan(g, racine)).length) return true; } return false; }
export const OCCUPE = 'Mizan est en train de ranger un PDF dans Classeur (le téléphone envoie un gros fichier). Rien n’a été modifié et rien n’est en panne. Attends deux minutes, puis refais exactement la même demande ; pour un lot scanné, laisse Mizan faire la fusion (boite_lot_decider) au lieu de remplacer le PDF toi-même.';
/** Réessaie tant que le fichier est tenu par un autre envoi. */
export async function insister(fn) { for (let n = 0; ; n++) { try { return await fn(); } catch (e) { if (!([409, 423].includes(e?.status)) || e?.code === 'nameAlreadyExists' || n >= ATTENTES.occupe.length) throw e; await dormir(ATTENTES.occupe[n]); } } }
