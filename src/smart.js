// Recherche intelligente : comprend une phrase libre (« exercices chimie 1re année », « DL 3 »,
// « sujets CCP proba depuis 2015 »…) et la transforme en critères, puis classe les fichiers.
//
// Ce qu'elle comprend :
//  - matières, catégories, énoncés / corrigés, années (MPSI = 1re année = sup…), lycées ;
//  - concours, sessions (2019, « depuis 2015 », « 2010-2015 », « récents ») et thèmes des annales ;
//  - abréviations (DL, DS, TD, ED, CCP, X…), sigles (« DL » retrouve « Devoir libre » et inversement),
//    mots raccourcis (« thermo », « algolin »), fautes de frappe, accents, pluriels ;
//  - numéros (« DL 3 », « td12 », « chapitre III », « troisième »), types de fichiers (pdf, photo…).
// Chaque morceau de la phrase devient un critère ; un fichier doit en remplir le plus possible.
// Si aucun fichier ne les remplit tous, on montre les plus proches et on dit ce qui manque.
// Tout se passe dans l'app : rien n'est envoyé ailleurs, et cela marche hors ligne.

import { CATEGORIES } from './config.js';
import { words, kindOf, baseOf } from './util.js';

// ----------------------------------------------------------------------
// Mots
// ----------------------------------------------------------------------
const STOP = new Set(('le la les l de du des d un une en et ou au aux a pour sur dans avec sans par mes mon ma tes ton ta '
  + 'ses son sa nos vos leur leurs ce cet cette ces tout tous toute toutes fichier fichiers document documents truc trucs '
  + 'chose choses je j veux voudrais cherche chercher recherche trouve trouver montre montrer affiche afficher donne donner '
  + 'moi me m qui que quoi quel quelle quels quelles il y ai as est sont the of and stp svp please ya avoir faire fait '
  + 'genre style type concernant niveau '
  // Mots de conversation : on peut écrire une phrase entière (« tu peux me trouver le DL de chimie stp »).
  + 'tu te t es etre suis sommes etes on nous vous ils elles lui leur ca cela ceci celui celle ceux celles ci la ici '
  + 'peux peut pourrais pourrait pourriez veut voulais aimerais aimer besoin faut falloir dois doit devrait devrais devoirs_ '
  + 'comprendre comprend compris lire lis lit lisant voir vois ouvrir ouvre aider aide merci bonjour salut coucou hey ok okay '
  + 'bon bien tres trop peu plus moins aussi encore deja juste seulement vraiment toujours rien quelque quelques chaque '
  + 'comme alors donc car mais si quand ou vers chez entre_ train entrain meme memes autre_ tel telle tels telles ameliore '
  + 'ameliorer message messages ecris ecrire ecrit_ dit dire dis sais savoir pense crois mettre mets met prendre prends '
  + 'stp svp please pls svpl oui voila voici est-ce estce comment pourquoi celuici celleci recherches entrain').split(' ').filter((w) => !w.endsWith('_')));

const SEQ_SKIP = new Set(['enonce', 'enonces', 'corrige', 'corriges', 'correction', 'sujet']);
// Mots sans intérêt dans les sigles (« Devoir de mathématiques » → DM, pas DDM).
const ACRO_SKIP = new Set('le la les l de du des d un une en et ou au aux a sur par pour dans'.split(' '));

// « dl3 » → « dl 3 », « 1ère » → « 1 ere ».
// Clavier inversé (AZERTY tapé en QWERTY ou l'inverse) : a↔q, z↔w, « , » ou « ; » à la place de « m ».
const SWAP = { q: 'a', a: 'q', w: 'z', z: 'w' };
const swapKeys = (w) => w.replace(/[qawz]/g, (c) => SWAP[c]);
// Touches doublées (« co,,e » → « comme » → « come ») et squelette sans voyelles (« chommimie » ≈ « chimie »).
const dedup = (w) => w.replace(/(.)\1+/g, '$1');
const skeleton = (w) => dedup(w.replace(/[aeiouy]/g, ''));

const split = (s) => words(s).replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2').split(' ').filter(Boolean);

// Racine grossière : pluriels, féminins, « -aux ». Appliquée des deux côtés, elle suffit.
function stem(w) {
  if (/^\d+$/.test(w)) return String(+w);
  if (w.length > 4 && w.endsWith('aux')) w = w.slice(0, -3) + 'al';
  if (w.length > 3 && (w.endsWith('s') || w.endsWith('x'))) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12, xiii: 13,
  xiv: 14, xv: 15, xvi: 16, xvii: 17, xviii: 18, xix: 19, xx: 20 };
const ORDINAL = { premier: 1, premiere: 1, deuxieme: 2, second: 2, seconde: 2, troisieme: 3, quatrieme: 4,
  cinquieme: 5, sixieme: 6, septieme: 7, huitieme: 8, neuvieme: 9, dixieme: 10, un: 1, deux: 2, trois: 3,
  quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10 };

// Distance d'édition (avec inversion de deux lettres), arrêtée dès qu'elle dépasse max.
function dist(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p2 = null, p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (p2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
      c.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    p2 = p; p = c;
  }
  return p[b.length];
}
const typoMax = (w) => (w.length >= 9 ? 2 : w.length >= 4 ? 1 : 0);

// ----------------------------------------------------------------------
// Vocabulaire
// ----------------------------------------------------------------------
const SUBJECT_ALIASES = {
  maths: ['math', 'maths', 'mathematique', 'mathematiques', 'mathe', 'mat', 'mths'],
  physique: ['phys', 'physique', 'phy', 'physic', 'physics'],
  chimie: ['chimie', 'chim', 'chem', 'chemistry', 'chimi'],
  si: ['si', 'sii', 'sciences de l ingenieur', 'science de l ingenieur', 'sciences industrielles', 'ingenieur'],
  info: ['info', 'informatique', 'inf', 'itc', 'ipt', 'prog', 'programmation', 'algorithmique'],
  anglais: ['anglais', 'english', 'ang', 'angl', 'lv 1', 'lv1'],
  francais: ['francais', 'fr', 'french', 'lettres', 'culture generale', 'cg', 'philo', 'philosophie'],
  tipe: ['tipe', 'mcot'],
  arabe: ['arabe', 'ar'],
  general: ['general', 'generale'],
};

// [phrase, force] : la force dit à quel point le mot désigne cette catégorie.
const CAT_ALIASES = {
  cours: ['cours', 'chapitre', 'chap', 'poly', 'polycopie', 'polycop', 'lecon', 'resume', 'fiche de cours', 'synthese', 'notes de cours', 'theorie'],
  td: ['td', 'travaux diriges', 'exercice', 'exercices', 'exo', 'exos', 'feuille', 'feuille d exercices', 'fiche d exercices', 'entrainement', 'serie d exercices'],
  tp: ['tp', 'travaux pratiques', 'labo', 'laboratoire', 'manip', 'experience', 'pratique'],
  dl: ['dl', 'devoir libre', 'devoirs libres', 'dm', 'devoir maison', 'devoirs maison', 'devoir a la maison', 'homework', 'dns', 'devoir non surveille'],
  ds: ['ds', 'devoir surveille', 'devoirs surveilles', 'dst', 'controle', 'interro', 'interrogation ecrite', 'examen', 'exam', 'partiel', 'composition', 'concours blanc', 'cb', 'evaluation', 'eval'],
  colles: ['colle', 'colles', 'kholle', 'kholles', 'khole', 'kolle', 'khol', 'oral', 'oraux', 'interrogation orale', 'programme de colle'],
  annales: ['annale', 'annales', 'sujet de concours', 'sujets de concours', 'concours', 'epreuve', 'epreuves', 'ecrit'],
  livres: ['livre', 'livres', 'bouquin', 'bouquins', 'manuel', 'book', 'ouvrage'],
  ressources: ['ressource', 'ressources', 'site', 'lien', 'liens'],
  autres: ['autre', 'autres', 'divers'],
};
// « Exercices » : surtout des TD, mais aussi des colles, DL et DS.
const EXERCISE_WORDS = new Set(['exercice', 'exercices', 'exo', 'exos', 'entrainement']);

const PART_ALIASES = {
  corriges: ['corrige', 'corriges', 'corrigee', 'corrigees', 'correction', 'corrections', 'corr', 'cor', 'solution', 'solutions', 'sol', 'reponse', 'reponses', 'solutionnaire', 'correc'],
  enonces: ['enonce', 'enonces', 'sujet', 'sujets', 'enonc', 'questions'],
};
const PART_RX = { corriges: /\b(corrig\w*|correction\w*|solutions?|sol|corr)\b/, enonces: /\b(enonces?|sujets?)\b/ };

const YEAR_ALIASES = {
  MPSI: ['mpsi', 'sup', 'math sup', 'maths sup', 'mathsup', '1 ere annee', '1 re annee', '1 er annee', '1 annee', 'premiere annee', 'annee 1', '1 a', 'first year', 'prepa 1', 'premiere annee de prepa'],
  MP: ['mp', 'spe', 'math spe', 'maths spe', 'mathspe', '2 eme annee', '2 e annee', '2 nde annee', '2 annee', 'deuxieme annee', 'seconde annee', 'annee 2', '2 a', 'mp etoile', 'mpi', 'second year', 'prepa 2'],
};
const FIRST_YEAR_THEME = /premiere annee/;

const CONCOURS_ALIASES = {
  ccp: ['ccinp'], inp: ['ccinp'], ccinp: ['ccinp'],
  x: ['polytechnique', 'x ens'], polytechnique: ['polytechnique', 'x ens'], polytech: ['polytechnique', 'x ens'], 'l x': ['polytechnique', 'x ens'],
  mines: ['mines ponts'], 'mines ponts': ['mines ponts'], ponts: ['mines ponts'], mine: ['mines ponts'],
  centrale: ['centrale supelec'], supelec: ['centrale supelec'], ccs: ['centrale supelec'],
  ens: ['ens', 'x ens', 'ens de lyon', 'ens paris saclay', 'rue d ulm'], normale: ['ens', 'x ens', 'ens de lyon', 'ens paris saclay', 'rue d ulm'],
  'normale sup': ['ens', 'x ens', 'ens de lyon', 'ens paris saclay', 'rue d ulm'], ulm: ['rue d ulm'], 'ens ulm': ['rue d ulm'],
  lyon: ['ens de lyon'], saclay: ['ens paris saclay'], cachan: ['ens paris saclay'],
  maroc: ['cnm maroc'], cnm: ['cnm maroc'], cnc: ['cnm maroc'], marocain: ['cnm maroc'],
  e3a: ['e3a'], air: ['ecole de l air'], navale: ['ecole navale'], 'saint cyr': ['ecole speciale militaire de saint cyr'],
  'st cyr': ['ecole speciale militaire de saint cyr'], cyr: ['ecole speciale militaire de saint cyr'],
  meteo: ['ecole nationale de la meteorologie'], tunis: ['eni tunis'], tunisie: ['eni tunis'], ecrin: ['banque d epreuves ecrin'],
  icare: ['concours commun icare'], archimede: ['groupe archimede'],
};
const CONCOURS_GENERIC = new Set(['ecole', 'de', 'la', 'l', 'd', 'du', 'concours', 'commun', 'banque', 'epreuves', 'nationale', 'groupe', 'rue', 'speciale', 'militaire', 'saint', 'paris']);

const THEME_ALIASES = {
  proba: ['probabilites discretes'], probas: ['probabilites discretes'], probabilite: ['probabilites discretes'], probabilites: ['probabilites discretes'],
  'variable aleatoire': ['probabilites discretes'], 'variables aleatoires': ['probabilites discretes'], va: ['probabilites discretes'], denombrement: ['probabilites discretes'],
  ed: ['equations differentielles'], edo: ['equations differentielles'], 'equa diff': ['equations differentielles'], equadiff: ['equations differentielles'], 'equations diff': ['equations differentielles'],
  reduction: ['reduction des endomorphismes'], diagonalisation: ['reduction des endomorphismes'], diago: ['reduction des endomorphismes'], trigonalisation: ['reduction des endomorphismes'],
  'valeurs propres': ['reduction des endomorphismes'], vp: ['reduction des endomorphismes'], endomorphisme: ['reduction des endomorphismes', 'algebre lineaire sans reduction'],
  'algebre lineaire': ['algebre lineaire sans reduction', 'reduction des endomorphismes'], 'alg lin': ['algebre lineaire sans reduction', 'reduction des endomorphismes'], algolin: ['algebre lineaire sans reduction', 'reduction des endomorphismes'],
  matrice: ['algebre lineaire sans reduction', 'reduction des endomorphismes'], matrices: ['algebre lineaire sans reduction', 'reduction des endomorphismes'],
  integrale: ['integrales generalisees', 'integrales a parametre'], integrales: ['integrales generalisees', 'integrales a parametre'], integration: ['integrales generalisees', 'integrales a parametre'],
  topo: ['topologie'], evn: ['topologie'], 'espaces vectoriels normes': ['topologie'],
  ocaml: ['caml'], 'base de donnees': ['sql'], 'bases de donnees': ['sql'], bdd: ['sql'],
  'prog dyn': ['programmation dynamique'], dp: ['programmation dynamique'],
  ia: ['apprentissage supervise ou non'], 'machine learning': ['apprentissage supervise ou non'], ml: ['apprentissage supervise ou non'],
  pile: ['files et piles'], piles: ['files et piles'], dico: ['dictionnaires'], hachage: ['dictionnaires'], hash: ['dictionnaires'],
  recursif: ['recursivite et induction'], recursion: ['recursivite et induction'], tri: ['tris'],
  groupe: ['algebre generale'], groupes: ['algebre generale'], anneau: ['algebre generale'], anneaux: ['algebre generale'], arithmetique: ['algebre generale'],
  prehilbertien: ['espaces euclidiens'], 'langage c': ['langage c'], sommable: ['series familles sommables'],
};
const THEME_GENERIC = new Set(['parties', 'utilisables', 'en', 'ou', 'non', 'et', 'des', 'de', 'd', 'a', 'sans', 'autres', 'une', 'la', 'les', 'du', 'l']);

const KIND_ALIASES = {
  pdf: ['pdf'], image: ['image', 'images', 'photo', 'photos', 'scan', 'scans', 'png', 'jpg', 'jpeg', 'capture'],
  video: ['video', 'videos', 'film'], audio: ['audio', 'mp 3', 'enregistrement'],
  doc: ['word', 'docx', 'doc', 'texte'], sheet: ['excel', 'tableur', 'xlsx', 'csv'],
  slides: ['diapo', 'diapos', 'diaporama', 'powerpoint', 'ppt', 'pptx', 'slides', 'presentation'],
  code: ['code', 'script', 'notebook', 'ipynb', 'py', 'jupyter'],
};
const KIND_LABEL = { pdf: 'PDF', image: 'Images', video: 'Vidéos', audio: 'Audio', doc: 'Textes', sheet: 'Tableurs', slides: 'Diaporamas', code: 'Code' };

const RECENT = new Set(['recent', 'recents', 'recente', 'recentes', 'dernier', 'derniers', 'derniere', 'dernieres', 'nouveau', 'nouveaux', 'nouvelle', 'nouvelles']);
const AFTER = ['depuis', 'apres', 'a partir de', 'plus recent que', 'post'];
const BEFORE = ['avant', 'jusqu a', 'jusque', 'anterieur a'];

// « sans corrigés », « maths sauf annales », « pas de DS » : critère à exclure.
const NEG = new Set(['sans', 'sauf', 'hors', 'pas', 'except', 'excepte', 'exclure', 'exclu', 'non']);
// Fichiers ouverts (historique de l'appareil) / ajoutés, et quand.
const OPENED = new Set(['ouvert', 'ouverts', 'ouverte', 'ouvertes', 'consulte', 'consultes', 'consultee', 'consultees', 'lu', 'lus', 'vu', 'vus', 'regarde', 'regardes', 'historique']);
const ADDED = new Set(['ajoute', 'ajoutes', 'ajoutee', 'ajoutees', 'importe', 'importes', 'recu', 'recus', 'nouveaute', 'nouveautes']);
const OLD = new Set(['ancien', 'anciens', 'ancienne', 'anciennes', 'vieux', 'vieille', 'vieilles', 'premiers']);
const DAY = 864e5;
const WHEN = [
  ['avant hier', 2, 'avant-hier'], ['aujourd hui', 0, 'aujourd’hui'], ['ce matin', 0, 'aujourd’hui'], ['ce soir', 0, 'aujourd’hui'],
  ['hier', 1, 'depuis hier'], ['la semaine derniere', 14, 'ces 2 dernières semaines'], ['semaine derniere', 14, 'ces 2 dernières semaines'],
  ['cette semaine', 7, 'cette semaine'], ['ces derniers jours', 7, 'ces derniers jours'], ['le mois dernier', 62, 'ces 2 derniers mois'],
  ['mois dernier', 62, 'ces 2 derniers mois'], ['ce mois ci', 31, 'ce mois-ci'], ['ce mois', 31, 'ce mois-ci'], ['cette annee', 365, 'cette année'],
].map(([p, d, label]) => ({ p: p.split(' '), d, label }));

const STOP_LONG = [...STOP].filter((w) => w.length >= 5);
const SPECIAL = new Set([...NEG, ...OPENED, ...ADDED, ...OLD, ...RECENT, ...Object.keys(ORDINAL), ...Object.keys(ROMAN),
  ...WHEN.flatMap((x) => x.p), 'depuis', 'apres', 'avant', 'jusqu', 'jusque', 'entre', 'partir', 'er', 'ere', 're', 'e', 'eme', 'nd', 'nde']);

const key = (phrase) => split(phrase).map(stem).join(' ');

// ----------------------------------------------------------------------
// Fichiers → jetons (mis en cache)
// ----------------------------------------------------------------------
const toks = new Map();
function fileTokens(f, ctx) {
  const m = ctx.meta(f);
  const path = ctx.path(f);
  const sig = f.name + '|' + path.join('/') + '|' + [m.year, m.lycee, m.concours, m.session, (m.themes || []).join(',')].join('|');
  const c = toks.get(f.id);
  if (c && c.sig === sig) return c;
  const field = (text, w) => {
    const raw = split(text);
    const out = [];
    for (const r of raw) {
      out.push(stem(r));
      if (ROMAN[r] && raw.length > 1) out.push(String(ROMAN[r]));
    }
    // Pour les sigles : mots qui se suivent dans un même morceau du nom (« Énoncé - Dominique Pageon »
    // ne doit pas donner « EDP »).
    const seqs = String(text).split(/\s[-–]\s|[/(),;:[\]]/).map((part) => split(part).filter((r) => !ACRO_SKIP.has(r) && !SEQ_SKIP.has(r) && !/^\d+$/.test(r))).filter((q) => q.length);
    return { w, t: out, seqs, text: ' ' + raw.join(' ') + ' ' };
  };
  const name = baseOf(f.name);
  const r = {
    sig,
    fields: [
      field(name, 1),
      field(path.slice(0, -1).join(' / '), 0.75),
      field([m.concours, m.lycee, m.year, ...(m.themes || [])].filter(Boolean).join(' / '), 0.8),
    ],
    nameText: ' ' + split(name).join(' ') + ' ',
    pathText: ' ' + split(path.slice(0, -1).join(' ')).join(' ') + ' ',
    themes: (m.themes || []).map(words),
    concours: m.concours ? words(m.concours) : '',
    session: m.session ? +m.session : null,
    year: m.year || '',
    lycee: m.lycee || '',
    kind: kindOf(f.name),
    memo: new Map(),
  };
  toks.set(f.id, r);
  return r;
}

// Le mot q (racine qs) apparaît-il dans le fichier ? Renvoie une force (0 = non).
// memo : force déjà calculée pour chaque jeton (les mêmes mots reviennent dans des milliers de fichiers).
function tokScore(qs, t, num) {
  if (t === qs) return 3;
  if (num) return 0;
  if (qs.length >= 3 && t.length > qs.length && t.startsWith(qs)) return 2.2;
  // Nom abrégé (« Méca », « Thermo ») et mot complet tapé (« mécanique »).
  if (t.length >= 4 && qs.length > t.length && qs.startsWith(t) && !/^\d/.test(t)) return 1.7;
  if (qs.length >= 4 && t.length >= 4 && qs[0] === t[0]) {
    const mx = typoMax(qs);
    if (mx && dist(qs, t, mx) <= mx) return mx === 1 ? 1.3 : 1.1;
  }
  return 0;
}
const memos = new Map();
const COLL = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });
function wordScore(q, qs, ft, loose = true) {
  let best = 0;
  const num = /^\d+$/.test(qs);
  let memo = memos.get(qs);
  if (!memo) memos.set(qs, (memo = new Map()));
  for (const fd of ft.fields) {
    let s = 0;
    for (const t of fd.t) {
      let v = memo.get(t);
      if (v === undefined) memo.set(t, (v = tokScore(qs, t, num)));
      if (v > s) { s = v; if (s >= 3) break; }
    }
    if (loose && s < 2.4 && !num && /^[a-z]{2,6}$/.test(q) && fd.seqs.some((sq) => acronym(q, sq))) s = Math.max(s, 2.4);
    if (loose && s < 1.8 && !num && /^[a-z]{5,}$/.test(q) && fd.seqs.some((sq) => prefixes(q, sq))) s = Math.max(s, 1.8);
    best = Math.max(best, s * fd.w);
  }
  return best;
}

// « dl » = initiales de mots qui se suivent (« Devoir Libre »).
function acronym(q, seq) {
  if (seq.length < q.length) return false;
  for (let i = 0; i + q.length <= seq.length; i++) {
    let ok = true;
    for (let k = 0; k < q.length; k++) if (seq[i + k][0] !== q[k]) { ok = false; break; }
    if (ok) return true;
  }
  return false;
}

// « algolin » = début de mots qui se suivent (« ALGèbre LINéaire »).
function prefixes(q, seq) {
  const go = (pos, i, n) => {
    if (pos === q.length) return n >= 2;
    if (i >= seq.length) return false;
    const t = seq[i];
    for (let l = Math.min(t.length, q.length - pos); l >= 2; l--) {
      if (t.startsWith(q.slice(pos, pos + l)) && go(pos + l, i + 1, n + 1)) return true;
    }
    return false;
  };
  for (let i = 0; i < seq.length - 1; i++) if (seq[i][0] === q[0] && go(0, i, 0)) return true;
  return false;
}

// ----------------------------------------------------------------------
// Lexique de la recherche (dépend des matières, concours, thèmes… du moment)
// ----------------------------------------------------------------------
let lexCache = { sig: null, v: null };
function lexicon(ctx) {
  const sig = [ctx.subjects.map((s) => s.id + ':' + s.name).join(','), CATEGORIES.map((c) => ctx.catNames(c.id).join('/')).join(','),
    ctx.years.join(','), ctx.lycees.join(','), ctx.concours.join(','), ctx.themes.join(',')].join('|');
  if (lexCache.sig !== sig) lexCache = { sig, v: buildLexicon(ctx) };
  return lexCache.v;
}

function buildLexicon(ctx) {
  const lex = new Map(); // clé (racines) → liste d'interprétations
  const add = (phrase, it, weak = false) => {
    if (weak) it = { ...it, weak: true };
    const k = key(phrase);
    if (!k) return;
    const l = lex.get(k) || [];
    const j = l.findIndex((x) => x.type === it.type && x.id === it.id);
    if (j < 0) l.push(it);
    else if (l[j].weak && !it.weak) l[j] = it; // un surnom explicite l'emporte sur un mot tiré d'un nom
    lex.set(k, l);
  };

  for (const s of ctx.subjects) {
    const it = { type: 'subject', id: s.id, label: s.name, rx: s.match ? new RegExp(s.match) : null, subj: s };
    for (const p of [s.name, s.short, ...(SUBJECT_ALIASES[s.id] || [])]) add(p, it);
  }
  for (const c of CATEGORIES) {
    const names = [c.name, c.long, ...ctx.catNames(c.id), ...(CAT_ALIASES[c.id] || [])];
    for (const p of names) {
      const ex = EXERCISE_WORDS.has(words(p));
      add(p, { type: 'cat', id: c.id, label: c.long, rx: c.match ? new RegExp(c.match) : null, exercise: ex });
    }
  }
  for (const [id, al] of Object.entries(PART_ALIASES)) {
    for (const p of al) add(p, { type: 'part', id, label: id === 'corriges' ? 'Corrigés' : 'Énoncés' });
  }
  for (const y of ctx.years) {
    const al = YEAR_ALIASES[y.toUpperCase()] || [];
    const label = y.toUpperCase() === 'MPSI' ? 'MPSI (1re année)' : y.toUpperCase() === 'MP' ? 'MP (2e année)' : y;
    for (const p of [y, ...al]) add(p, { type: 'year', id: y, label, yw: ' ' + words(y) + ' ' });
  }
  for (const l of ctx.lycees) {
    const it = { type: 'lycee', id: l, label: l };
    add(l, it);
    for (const w of split(l)) if (w.length >= 4 && !['lycee', 'college', 'prive', 'public'].includes(w)) add(w, it, true);
  }

  // Concours : nom complet, mots significatifs, sigle, surnoms.
  const byWords = new Map(ctx.concours.map((c) => [split(c).join(' '), c]));
  const conc = (phrase, list, weak) => add(phrase, { type: 'concours', id: list.join('|'), set: new Set(list.map(words)), label: list.length > 2 ? list.slice(0, 2).join(', ') + '…' : list.join(' ou ') }, weak);
  const cWord = new Map();
  for (const c of ctx.concours) {
    const ws = split(c);
    conc(c, [c]);
    for (const w of ws) if (w.length >= 3 && !CONCOURS_GENERIC.has(w)) (cWord.get(w) || cWord.set(w, []).get(w)).push(c);
  }
  for (const [w, list] of cWord) conc(w, list, true);
  for (const [alias, targets] of Object.entries(CONCOURS_ALIASES)) {
    const list = targets.map((t) => byWords.get(t)).filter(Boolean);
    if (list.length) conc(alias, list);
  }

  // Thèmes des annales : nom complet, mots significatifs, surnoms.
  const byTheme = new Map(ctx.themes.map((t) => [split(t).join(' '), t]));
  const theme = (phrase, list, weak) => add(phrase, { type: 'theme', id: list.join('|'), list: list.map(words), label: list.length > 2 ? list.slice(0, 2).join(', ') + '…' : list.join(' ou ') }, weak);
  const tWord = new Map();
  for (const t of ctx.themes) {
    theme(t, [t]);
    for (const w of split(t)) if (w.length >= 4 && !THEME_GENERIC.has(w)) {
      const k = stem(w);
      (tWord.get(k) || tWord.set(k, []).get(k)).push(t);
    }
  }
  for (const [w, list] of tWord) theme(w, [...new Set(list)], true);
  for (const [alias, targets] of Object.entries(THEME_ALIASES)) {
    const list = targets.map((t) => byTheme.get(t)).filter(Boolean);
    if (list.length) theme(alias, list);
  }

  for (const [id, al] of Object.entries(KIND_ALIASES)) for (const p of al) add(p, { type: 'kind', id, label: KIND_LABEL[id] });

  // Clés d'un seul mot, pour la tolérance aux fautes de frappe.
  const singles = [...lex.keys()].filter((k) => !k.includes(' ') && k.length >= 4);
  const multi = [...lex.keys()].filter((k) => k.includes(' ')).map((k) => k.split(' '));
  return { lex, singles, multi };
}

// ----------------------------------------------------------------------
// Phrase → critères
// ----------------------------------------------------------------------
// Remet d'aplomb une phrase tapée avec le mauvais clavier ou avec des touches en trop.
// Un mot n'est changé que s'il est inconnu tel quel et connu une fois corrigé.
function fixQuery(query, lex, singles, vocab) {
  let changed = false;
  // « , » ou « ; » collé devant une lettre : c'est un « m » (« co,prendre », « ,essqge »).
  let q = query.replace(/(?<=\p{L})[,;]+(?=\p{L})|(?<=^|\s)[,;]+(?=\p{L})/gu, (m) => { changed = true; return 'm'.repeat(m.length); });
  // Guillemets devenus « 2 » : « 2dl de chimie2 ».
  if (changed) q = q.replace(/(^|\s)2(\S[^2]*?\S)2(?=\s|$)/g, '$1$2');
  const known = (w) => STOP.has(w) || SPECIAL.has(w) || /^\d+$/.test(w) || lex.has(stem(w)) || vocab.has(stem(w));
  const stopTypo = (w) => (w.length >= 5 ? STOP_LONG.find((x) => x[0] === w[0] && dist(w, x, 1) <= 1) : null);
  const out = split(q).map((w) => {
    if (STOP.has(w) || w.length < 2) return w;
    const cands = [swapKeys(w), dedup(w), dedup(swapKeys(w))];
    // D'abord les petits mots de liaison (« aue » → « que », « dess » → « des », « recherce » → « recherche »).
    for (const c of cands) if (STOP.has(c)) { changed = true; return c; }
    if (known(w)) return w;
    for (const c of [w, swapKeys(w)]) { const x = stopTypo(c); if (x) { changed = true; return x; } }
    for (const c of cands) if (c !== w && known(c)) { changed = true; return c; }
    if (w.length >= 4) {
      for (const v of [w, swapKeys(w)]) {
        const sk = skeleton(v);
        if (sk.length < 3) continue;
        const k = singles.find((x) => x[0] === v[0] && skeleton(x) === sk && Math.abs(x.length - dedup(v).length) <= 3);
        if (k) { changed = true; return k; }
      }
    }
    return w;
  });
  return { raw: out, changed };
}

function parse(query, ctx) {
  const { lex, singles, multi } = lexicon(ctx);
  const fx = fixQuery(query, lex, singles, ctx.vocab || new Set());
  const raw = fx.raw;
  const st = raw.map(stem);
  const groups = [];
  const flags = { recent: false, old: false, opened: false, keyboard: fx.changed, fixed: fx.changed ? raw.filter((w) => !STOP.has(w)).join(' ') : '' };
  let neg = false;
  const now = new Date().getFullYear();
  const isYear = (w) => /^\d{4}$/.test(w) && +w >= 1950 && +w <= now + 1;
  const phraseAt = (i, list) => {
    for (const p of list) {
      const ps = split(p);
      if (ps.every((w, k) => raw[i + k] === w)) return ps.length;
    }
    return 0;
  };
  const pushGroup = (g) => {
    // Deux critères du même genre (« DL et DS », « CCP ou Mines ») : l'un OU l'autre.
    const t = g.alts[0]?.type;
    const same = ['subject', 'cat', 'part', 'year', 'concours', 'kind', 'lycee'].includes(t) && g.alts.every((a) => a.type === t || a.type === 'word')
      && groups.find((x) => x.alts[0]?.type === t && x.alts.every((a) => a.type === t || a.type === 'word'));
    if (neg) { g.neg = true; neg = false; groups.push(g); return; }
    if (same && !same.neg) { same.alts.push(...g.alts.filter((a) => a.type !== 'word')); same.text += ' ' + g.text; return; }
    groups.push(g);
  };

  for (let i = 0; i < raw.length;) {
    const w = raw[i];

    // Négation : le critère suivant est à exclure.
    if (NEG.has(w) && i + 1 < raw.length) {
      neg = true; i++;
      while (i < raw.length - 1 && ['de', 'd', 'les', 'le', 'la', 'l', 'des', 'du', 'mes'].includes(raw[i])) i++;
      continue;
    }
    // Quand : « aujourd'hui », « hier », « cette semaine »…
    const wh = WHEN.find((x) => x.p.every((p, k) => raw[i + k] === p));
    if (wh) {
      const since = new Date(); since.setHours(0, 0, 0, 0);
      pushGroup({ text: wh.p.join(' '), alts: [{ type: 'when', since: since.getTime() - wh.d * DAY, label: wh.label }] });
      i += wh.p.length;
      continue;
    }
    if (OPENED.has(w)) { flags.opened = true; i++; continue; }
    if (ADDED.has(w)) { flags.added = true; i++; continue; }
    if (OLD.has(w)) { flags.old = true; i++; continue; }
    if (w === 'plus' && (OLD.has(raw[i + 1]) || RECENT.has(raw[i + 1]))) { i++; continue; }

    // Sessions : « depuis 2015 », « avant 2000 », « 2010 2015 », « entre 2010 et 2015 », « 2019 ».
    let n = phraseAt(i, AFTER);
    if (n && isYear(raw[i + n])) { pushGroup({ text: raw.slice(i, i + n + 1).join(' '), alts: [{ type: 'session', min: +raw[i + n], max: 9999, label: 'Depuis ' + raw[i + n] }] }); i += n + 1; continue; }
    n = phraseAt(i, BEFORE);
    if (n && isYear(raw[i + n])) { pushGroup({ text: raw.slice(i, i + n + 1).join(' '), alts: [{ type: 'session', min: 0, max: +raw[i + n], label: "Jusqu'à " + raw[i + n] }] }); i += n + 1; continue; }
    if (w === 'entre' && isYear(raw[i + 1]) && raw[i + 2] === 'et' && isYear(raw[i + 3])) {
      const a = Math.min(+raw[i + 1], +raw[i + 3]), b = Math.max(+raw[i + 1], +raw[i + 3]);
      pushGroup({ text: raw.slice(i, i + 4).join(' '), alts: [{ type: 'session', min: a, max: b, label: `${a} – ${b}` }] }); i += 4; continue;
    }
    if (isYear(w)) {
      let j = i + 1;
      if (['a', 'au'].includes(raw[j])) j++;
      if (isYear(raw[j]) && +raw[j] > +w) {
        pushGroup({ text: raw.slice(i, j + 1).join(' '), alts: [{ type: 'session', min: +w, max: +raw[j], label: `${w} – ${raw[j]}` }] }); i = j + 1; continue;
      }
      pushGroup({ text: w, alts: [{ type: 'session', min: +w, max: +w, label: 'Session ' + w }, { type: 'word', q: w, qs: w }] }); i++; continue;
    }
    if (RECENT.has(w)) { flags.recent = true; i++; continue; }

    // Expressions connues, de la plus longue à la plus courte.
    let hit = null;
    for (let L = Math.min(6, raw.length - i); L >= 1 && !hit; L--) {
      const k = st.slice(i, i + L).join(' ');
      if (lex.has(k)) hit = { L, its: lex.get(k) };
      else if (L > 1) {
        // Expression de plusieurs mots, avec au plus une faute par mot long.
        const ws = st.slice(i, i + L);
        const m = multi.find((p) => p.length === L && p.every((x, j) => x === ws[j] || (x.length >= 5 && dist(x, ws[j], 1) <= 1)));
        if (m) hit = { L, its: lex.get(m.join(' ')) };
      }
    }
    if (!hit && st[i].length >= 4 && !/^\d+$/.test(st[i])) {
      // Un mot mal tapé (« chimei », « kholes »).
      const mx = typoMax(st[i]);
      let bestK = null, bestD = mx + 1;
      for (const k of singles) {
        if (k[0] !== st[i][0]) continue;
        const d = dist(st[i], k, mx);
        if (d < bestD) { bestD = d; bestK = k; }
      }
      if (bestK) hit = { L: 1, its: lex.get(bestK), fuzzy: true };
    }
    if (hit) {
      const text = raw.slice(i, i + hit.L).join(' ');
      // Un sens « fort » (matière, catégorie…) l'emporte sur un mot pris dans un nom de concours ou de thème
      // (« physique » = la matière, pas « ENSI Physique »).
      const its = hit.its.some((x) => !x.weak) ? hit.its.filter((x) => !x.weak) : hit.its;
      const alts = its.map((it) => ({ ...it }));
      // Le mot lui-même peut aussi être dans le nom d'un fichier (« intégrales », « python »).
      // (sans sigles : « dl » ne doit pas trouver « Dérivée Logarithmique »).
      if (hit.L === 1 && raw[i].length >= 2) alts.push({ type: 'word', q: raw[i], qs: st[i], strict: true });
      if (hit.L > 1) alts.push({ type: 'words', qs: st.slice(i, i + hit.L).filter((x, j) => !STOP.has(raw[i + j])), q: raw.slice(i, i + hit.L) });
      pushGroup({ text, alts, fuzzy: hit.fuzzy });
      i += hit.L;
      continue;
    }

    // Numéros : « DL 3 », « chapitre III », « troisième ».
    const num = /^\d+$/.test(w) ? String(+w) : ORDINAL[w] ? String(ORDINAL[w]) : (ROMAN[w] && w.length > 1) ? String(ROMAN[w]) : null;
    if (num) {
      let j = i + 1;
      if (/^(er|ere|re|e|eme|nd|nde)$/.test(raw[j])) j++;
      pushGroup({ text: raw.slice(i, j).join(' '), alts: [{ type: 'num', n: num, label: 'n° ' + num }] });
      i = j;
      continue;
    }

    if (STOP.has(w) || w.length < 2) { i++; neg = neg && i < raw.length; continue; }
    pushGroup({ text: w, alts: [{ type: 'word', q: w, qs: st[i] }] });
    i++;
  }
  return { groups, flags };
}

// ----------------------------------------------------------------------
// Critère × fichier → force (0 = non rempli)
// ----------------------------------------------------------------------
// Les critères fixes (matière, catégorie, partie, année) sont mémorisés par fichier : la frappe suivante est instantanée.
const CACHED = new Set(['subject', 'cat', 'part', 'year', 'lycee']);
function altScore(a, f, ft, ctx) {
  if (!CACHED.has(a.type)) return altScore0(a, f, ft, ctx);
  const k = a.type + ':' + a.id + (a.exercise ? '!' : '');
  let v = ft.memo.get(k);
  if (v === undefined) ft.memo.set(k, (v = altScore0(a, f, ft, ctx)));
  return v;
}

function altScore0(a, f, ft, ctx) {
  switch (a.type) {
    case 'subject': {
      if (ctx.info(f).subject === a.id) return 3;
      if (a.rx && (a.rx.test(ft.nameText) || a.rx.test(ft.pathText))) return 2;
      return 0;
    }
    case 'cat': {
      const c = ctx.info(f).category;
      if (c === a.id) return 3;
      if (a.rx && a.rx.test(ft.nameText)) return 2.6;
      if (a.rx && a.rx.test(ft.pathText)) return 2;
      if (a.exercise && ['colles', 'dl', 'ds'].includes(c)) return 1.2;
      return 0;
    }
    case 'part': {
      if (ctx.info(f).part === a.id) return 3;
      if (PART_RX[a.id].test(ft.nameText)) return 2.6;
      return 0;
    }
    case 'year': {
      if (ft.year === a.id) return 3;
      const yw = a.yw;
      if (ft.nameText.includes(yw)) return 2.6;
      if (ft.pathText.includes(yw)) return 2.2;
      const first = a.id.toUpperCase() === 'MPSI';
      if (first && ft.themes.some((t) => FIRST_YEAR_THEME.test(t))) return 2;
      if (first && / (sup|1 ere annee|premiere annee) /.test(ft.pathText + ft.nameText)) return 2;
      if (!first && a.id.toUpperCase() === 'MP' && / (spe|2 eme annee|deuxieme annee) /.test(ft.pathText + ft.nameText)) return 2;
      // Les sujets de concours sont du niveau de 2e année.
      if (!first && ft.concours && !ft.themes.some((t) => FIRST_YEAR_THEME.test(t))) return 1;
      return 0;
    }
    case 'concours': return ft.concours && a.set.has(ft.concours) ? 3 : 0;
    case 'theme': return ft.themes.some((t) => a.list.includes(t)) ? 3 : 0;
    case 'lycee': {
      if (ft.lycee === a.id) return 3;
      const lw = ' ' + split(a.id).join(' ') + ' ';
      return ft.pathText.includes(lw) || ft.nameText.includes(lw) ? 2 : 0;
    }
    case 'session': {
      if (ft.session != null) return ft.session >= a.min && ft.session <= a.max ? 3 : 0;
      for (const fd of ft.fields) for (const t of fd.t) if (/^\d{4}$/.test(t) && +t >= a.min && +t <= a.max) return 2 * fd.w;
      return 0;
    }
    case 'kind': return ft.kind === a.id ? 3 : 0;
    case 'when': {
      const t = ctx.flags?.opened ? ctx.opened?.get(f.id) : Date.parse(f.ctime || '');
      return t && t >= a.since ? 3 : 0;
    }
    case 'num': {
      let best = 0;
      for (const fd of ft.fields) if (fd.t.includes(a.n)) best = Math.max(best, 3 * fd.w);
      return best;
    }
    case 'word': return wordScore(a.q, a.qs, ft, !a.strict);
    case 'words': {
      let s = Infinity;
      for (let k = 0; k < a.qs.length; k++) s = Math.min(s, wordScore(a.qs[k], a.qs[k], ft, false));
      return s === Infinity ? 0 : s;
    }
  }
  return 0;
}

// ----------------------------------------------------------------------
// Recherche
// ----------------------------------------------------------------------
// ctx : { info(f), meta(f), path(f), subjects, catNames(cid), years, lycees, concours, themes }
// Mots présents dans les fichiers (pour savoir si un mot tapé existe tel quel).
let vocabCache = { k: null, v: null };
function vocabOf(files, ctx) {
  const k = files.length + ':' + (files[0]?.id || '') + ':' + (files[files.length - 1]?.id || '');
  if (vocabCache.k === k) return vocabCache.v;
  const v = new Set();
  for (const f of files) for (const fd of fileTokens(f, ctx).fields) for (const t of fd.t) v.add(t);
  vocabCache = { k, v };
  return v;
}

export function smartSearch(files, query, ctx, limit = 300) {
  const { groups, flags } = parse(query, { ...ctx, vocab: vocabOf(ctx.allFiles || files, ctx) });
  ctx = { ...ctx, flags };
  if (memos.size > 200) memos.clear();
  const terms = [...new Set(groups.filter((g) => !g.neg).flatMap((g) => split(g.text)).filter((w) => w.length >= 2 && !STOP.has(w)).map(stem))];
  if (flags.opened) files = files.filter((f) => ctx.opened?.has(f.id));
  // Date pour trier : ouverture, sinon session (annales), sinon ajout.
  const dateOf = (f) => {
    if (flags.opened) return ctx.opened.get(f.id) || 0;
    const ft = fileTokens(f, ctx);
    return ft.session && (flags.old || !flags.recent) ? Date.UTC(ft.session, 6) : Date.parse(f.ctime || '') || 0;
  };
  const dated = flags.recent || flags.old || flags.opened;
  const dir = flags.old ? -1 : 1;
  const desc0 = (rows) => rows.sort((a, b) => dir * (dateOf(b.f) - dateOf(a.f)));
  const pos = groups.filter((g) => !g.neg);
  if (!pos.length) {
    if (!dated) return { groups: describe(groups, groups.map(() => true)), results: [], partial: [], missing: [], flags, terms, empty: !groups.length };
    // Rien que « ouverts », « les plus récents »… : tous les fichiers dans cet ordre.
    let rows = files.map((f) => ({ f }));
    rows = rows.filter((r) => !groups.some((g) => g.neg && g.alts.some((a) => altScore(a, r.f, fileTokens(r.f, ctx), ctx) >= 2)));
    return { groups: describe(groups, groups.map(() => true)), results: desc0(rows).slice(0, limit).map((r) => r.f), partial: [], missing: [], flags, terms };
  }

  const rows = [];
  const hits = groups.map(() => 0);
  for (const f of files) {
    const ft = fileTokens(f, ctx);
    let count = 0, score = 0, out = false;
    const got = [];
    for (let g = 0; g < groups.length; g++) {
      let s = 0;
      for (const a of groups[g].alts) { const v = altScore(a, f, ft, ctx); if (v > s) s = v; if (s >= 3) break; }
      got.push(groups[g].neg ? 0 : s);
      if (groups[g].neg) { if (s >= 2) { out = true; hits[g]++; } continue; }
      if (s > 0) { count++; score += s; hits[g]++; }
    }
    if (count && !out) rows.push({ f, count, score, got });
  }

  // Un critère que rien ne remplit est ignoré (et signalé).
  const known = groups.map((_, g) => hits[g] > 0);
  const need = groups.filter((g, i) => known[i] && !g.neg).length;
  const missing = groups.filter((_, g) => !known[g]).map((g) => g.text);
  if (!need) return { groups: describe(groups, known), results: [], partial: [], missing, flags };

  // Poids : un critère « fort » (matière, catégorie, concours…) compte double par rapport à un numéro,
  // une année, une session ou un mot libre ; c'est lui qu'on garde en priorité dans les résultats proches.
  const weight = groups.map((g, i) => (!known[i] || g.neg ? 0 : ['num', 'year', 'session', 'kind'].includes(g.alts[0].type) ? 1 : 2));
  const total = weight.reduce((a, b) => a + b, 0);
  for (const r of rows) r.w = r.got.reduce((a, s, i) => a + (s > 0 ? weight[i] : 0), 0);
  const cmp = (a, b) => b.w - a.w || (dated ? dir * (dateOf(b.f) - dateOf(a.f)) : b.score - a.score || COLL.compare(a.f.name, b.f.name));
  rows.sort(cmp);
  const full = rows.filter((r) => r.w === total);
  let partial = [];
  if (full.length < 5 && need > 1) {
    // Pas (ou peu) de fichiers qui remplissent tout : les plus proches, en disant ce qui leur manque.
    // S'il y a déjà des résultats, seulement ceux à qui il ne manque qu'un petit critère.
    const best = Math.max(0, ...rows.filter((r) => r.w < total).map((r) => r.w));
    const min = full.length ? total - 1 : Math.ceil(total / 2);
    if (best > 0 && best >= min) partial = rows.filter((r) => r.w === best).slice(0, 60);
  }
  const desc = describe(groups, known);
  const lack = (r) => groups.map((g, i) => (known[i] && !g.neg && !r.got[i] ? desc[i].label.replace(/^« (.*) »$/, '$1') : null)).filter(Boolean);
  return {
    groups: desc,
    results: full.slice(0, limit).map((r) => r.f),
    partial: partial.map((r) => ({ f: r.f, lack: lack(r) })),
    missing,
    flags,
    terms,
  };
}

// Ce que la recherche a compris, pour l'afficher.
function describe(groups, known) {
  return groups.map((g, i) => {
    // Un mot seulement trouvé dans un nom de thème (« suites ») s'affiche tel quel.
    let typed = g.alts.filter((a) => !['word', 'words'].includes(a.type));
    if (typed.length && typed.every((a) => a.weak) && g.alts.some((a) => a.type === 'word')) typed = [];
    const labels = [...new Set(typed.map((a) => a.label))];
    const subj = typed.find((a) => a.type === 'subject')?.subj;
    const label = labels.length ? labels.slice(0, 2).join(' ou ') + (labels.length > 2 ? '…' : '') : '« ' + g.text + ' »';
    return {
      text: g.text,
      label: (g.neg ? 'Sans ' : '') + label,
      neg: !!g.neg,
      subj,
      fuzzy: !!g.fuzzy,
      known: known[i],
    };
  });
}

// ----------------------------------------------------------------------
// Suggestions pour compléter le dernier mot tapé (« séri » → Séries entières…)
// ----------------------------------------------------------------------
export function suggest(query, ctx, max = 6) {
  if (!query || /\s$/.test(query)) return [];
  const m = query.match(/^(.*?)(\S+)$/);
  const w = words(m[2]);
  if (w.length < 2 || /^\d+$/.test(w)) return [];
  const before = m[1];
  const seen = new Set();
  const out = [];
  const add = (label, kind) => {
    const lw = words(label);
    if (seen.has(lw) || lw === w) return;
    const parts = lw.split(' ');
    const rank = lw.startsWith(w) ? 0 : parts.some((p) => p.startsWith(w)) ? 1 : -1;
    if (rank < 0) return;
    seen.add(lw);
    out.push({ label, kind, rank, q: before + label + ' ' });
  };
  for (const s of ctx.subjects) add(s.name, 'Matière');
  for (const c of CATEGORIES) add(c.long, 'Catégorie');
  for (const y of ctx.years) add(y, 'Année');
  for (const c of ctx.concours) add(c, 'Concours');
  for (const t of ctx.themes) add(t.replace(/\s*\[.*?\]/, ''), 'Thème');
  for (const l of ctx.lycees) add(l, 'Lycée');
  add('Corrigés', 'Partie'); add('Énoncés', 'Partie');
  return out.sort((a, b) => a.rank - b.rank || a.label.length - b.label.length).slice(0, max);
}
