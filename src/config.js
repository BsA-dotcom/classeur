// Configuration de l'application.
// Tout ce qui décrit le classement (matières, catégories…) est ici, sous forme de données :
// pour réutiliser l'app pour autre chose, on change ces listes, pas le code.

export const APP = {
  name: 'Classeur',
  version: '1.11.0',
  // Identifiant de l'application enregistrée sur Azure (portal.azure.com > App registrations).
  // Laisser vide : l'app le demandera au premier lancement.
  clientId: 'ffba5a2b-d5d9-491c-b5c7-bc704f2a99a8',
  authority: 'https://login.microsoftonline.com/consumers',
  // Serveur de connexion longue durée (et connecteur ChatGPT).
  authServer: 'https://classeur-chatgpt.connecteur-chatgpt.workers.dev',
  // Files.ReadWrite.AppFolder : Microsoft n'autorise l'app qu'à accéder à SON dossier
  // (OneDrive/Applications/<nom de l'app Azure>). Le reste du OneDrive lui est interdit.
  scopes: ['Files.ReadWrite.AppFolder', 'User.Read'],
  // Nom affiché pour le dossier racine (le vrai dossier est OneDrive/Applications/Classeur).
  rootFolder: 'Classeur',
  // Fichier de données de l'app (lycée, année de chaque fichier, réglages), stocké dans OneDrive.
  metaPath: ['.classeur', 'donnees.json'],
};

// Le nom sert aussi de nom de dossier dans OneDrive.
// Couleurs : code couleur personnel (à respecter). « ink » = noir (gris clair en mode sombre),
// « paper » = blanc (avec un contour pour rester visible sur fond clair).
export const SUBJECTS = [
  { id: 'maths',    name: 'Mathématiques',            short: 'Maths',    abbr: 'Ma', color: '#d6332b',
    match: '\\bmaths?\\b|mathematiques?|\\banalyse\\b|\\balgebre\\b|\\bprobas?\\b|\\bintegrales?\\b|\\bseries?\\b' },
  { id: 'physique', name: 'Physique',                 short: 'Physique', abbr: 'Ph', color: '#2563d4',
    match: '\\bphys(ique)?\\b|\\bmecanique\\b|\\boptique\\b|\\belectro|\\bondes?\\b|\\bthermodynamique\\b' },
  { id: 'chimie',   name: 'Chimie',                   short: 'Chimie',   abbr: 'Ch', color: '#22994a',
    match: '\\bchim(ie)?\\b|\\batomistique\\b|\\boxydo|\\bredox\\b|\\bcristallo' },
  { id: 'si',       name: "Sciences de l'ingénieur",  short: 'SI',       abbr: 'SI', color: 'ink',
    match: '\\bsii?\\b|sciences? (industrielles?|de l ingenieur)|\\bcinemati|\\basservi|\\bautomatique\\b' },
  { id: 'anglais',  name: 'Anglais',                  short: 'Anglais',  abbr: 'An', color: '#ef7d14',
    match: '\\banglais\\b|\\benglish\\b|\\bang\\b' },
  { id: 'francais', name: 'Français',                 short: 'Français', abbr: 'Fr', color: '#e0559b',
    match: '\\bfrancais\\b|\\bfr\\b|\\bdissertation\\b|\\bphilo' },
  { id: 'info',     name: 'Informatique',             short: 'Info',     abbr: 'In', color: '#8a5a32',
    match: '\\binfo(rmatique)?\\b|\\bpython\\b|\\bsql\\b|\\balgo|\\bitc\\b|\\bipt\\b' },
  { id: 'tipe',     name: 'TIPE',                     short: 'TIPE',     abbr: 'Ti', color: 'paper',
    match: '\\btipe\\b|\\bmcot\\b' },
  // Hors code couleur : gris neutre.
  { id: 'arabe',    name: 'Arabe',                    short: 'Arabe',    abbr: 'Ar', color: '#7d8590',
    match: '\\barabe?\\b' },
  { id: 'general',  name: 'Général',                  short: 'Général',  abbr: 'Gé', color: '#7d8590',
    match: '\\bconcours\\b|\\bemploi du temps\\b|\\bcalendrier\\b' },
];

// split : la catégorie est divisée en « Énoncés » / « Corrigés ».
export const CATEGORIES = [
  { id: 'cours',      name: 'Cours',               long: 'Cours et polycopiés',
    match: '\\bcours\\b|\\bchap(itre)?\\b|\\bch ?\\d+\\b|\\bpoly(copies?|s)?\\b' },
  { id: 'td',         name: 'TD',                  long: 'Travaux dirigés',     split: true,
    match: '\\btd ?\\d*\\b|travaux diriges|\\bfeuille\\b|\\bexercices?\\b' },
  { id: 'tp',         name: 'TP',                  long: 'Travaux pratiques',   split: true,
    match: '\\btp ?\\d*\\b|travaux pratiques' },
  { id: 'dl',         name: 'DL',                  long: 'Devoirs libres',      split: true,
    match: '\\b(dl|dm) ?\\d*\\b|devoirs? (libres?|maison)' },
  { id: 'ds',         name: 'DS',                  long: 'Devoirs surveillés',  split: true,
    match: '\\bdst? ?\\d*\\b|devoirs? surveilles?' },
  { id: 'colles',     name: 'Colles',              long: 'Colles (khôlles)',    split: true,
    match: '\\bk?h?olles?\\b|\\bcolles?\\b' },
  { id: 'annales',    name: 'Annales',             long: 'Sujets de concours et corrigés',
    match: '\\bannales?\\b|\\bsujets? (de )?concours\\b|\\bconcours\\b' },
  { id: 'livres',     name: 'Livres',              long: 'Livres et manuels',
    match: '\\blivres?\\b|\\bmanuel\\b|\\bbook\\b' },
  { id: 'ressources', name: 'Ressources externes', long: 'Sites, autres lycées, vidéos',
    match: '\\bressources?\\b|\\bprogrammes? (officiels?|de)\\b' },
  { id: 'autres',     name: 'Autres',              long: 'Tout le reste' },
];

export const PARTS = [
  { id: 'enonces',  name: 'Énoncés' },
  { id: 'corriges', name: 'Corrigés' },
];

export const DEFAULT_YEARS = ['MPSI', 'MP'];

// Couleurs pour les nouvelles matières (différentes de celles du code couleur).
export const SUBJECT_COLORS = ['#7a4fc4', '#0f8f8f', '#b08a1e', '#5b6b8a', '#a8326e', '#4f7a28'];

// Couleur CSS d'une matière (gère les cas « ink » et « paper »).
export const subjectColor = (s) => (s.color === 'ink' ? 'var(--ink)' : s.color === 'paper' ? 'var(--paper)' : s.color);
