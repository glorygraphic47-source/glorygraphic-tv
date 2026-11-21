/**
 * Client public Famelack (licence MIT, CORS actif) : https://data.famelack.com/tv
 */
const BASE = 'https://data.famelack.com/tv';

export interface FamelackChannel {
  nanoid: string;
  name: string;
  logo?: string;
  sources: { streams?: string[]; youtube?: string[] };
  languages: string[];
  country: string;
  isGeoBlocked: boolean;
  provider?: 'famelack' | 'huhu';
  huhuPlayUrl?: string;
  backupHuhuPlayUrls?: string[];
  groupLabel?: string;
  spokenLang?: string;
  spokenLangLabel?: string;
  footCategory?: string;
  footCategoryLabel?: string;
  portalName?: string;
  mirrorCount?: number;
}

export interface FamelackCountry {
  code: string;
  country: string;
  capital: string;
  timeZone: string;
  channelCount: number;
}

export const FAMELACK_CATEGORIES = [
  'all',
  'sports',
  'news',
  'general',
  'entertainment',
  'movies',
  'music',
  'documentary',
  'kids',
  'education',
  'culture',
  'business',
  'public',
  'series',
  'comedy',
  'animation',
  'science',
  'travel',
  'weather',
  'religious',
] as const;

export type FamelackCategory = (typeof FAMELACK_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<FamelackCategory, string> = {
  all: 'Toutes catégories',
  sports: 'Sport',
  news: 'Info',
  general: 'Généraliste',
  entertainment: 'Divertissement',
  movies: 'Films',
  music: 'Musique',
  documentary: 'Documentaire',
  kids: 'Jeunesse',
  education: 'Éducation',
  culture: 'Culture',
  business: 'Économie',
  public: 'Service public',
  series: 'Séries',
  comedy: 'Comédie',
  animation: 'Animation',
  science: 'Science',
  travel: 'Voyage',
  weather: 'Météo',
  religious: 'Religion',
};

const cache = new Map<string, Promise<unknown>>();

function getJson<T>(path: string): Promise<T> {
  let pending = cache.get(path) as Promise<T> | undefined;
  if (!pending) {
    pending = fetch(`${BASE}/${path}`).then((r) => {
      if (!r.ok) throw new Error(`Famelack HTTP ${r.status}`);
      return r.json() as Promise<T>;
    });
    pending.catch(() => cache.delete(path));
    cache.set(path, pending);
  }
  return pending;
}

export async function fetchFamelackCountries(): Promise<FamelackCountry[]> {
  const raw = await getJson<
    Record<string, Omit<FamelackCountry, 'code'> & { hasChannels: boolean }>
  >('countries_metadata.json');

  return Object.entries(raw)
    .filter(([, c]) => c.hasChannels && c.channelCount > 0)
    .map(([code, c]) => ({
      code: code.toLowerCase(),
      country: c.country,
      capital: c.capital,
      timeZone: c.timeZone,
      channelCount: c.channelCount,
    }))
    .sort((a, b) => a.country.localeCompare(b.country, 'fr'));
}

export async function fetchFamelackChannels(
  country: string,
  category: FamelackCategory
): Promise<FamelackChannel[]> {
  if (country && category === 'all') {
    return getJson<FamelackChannel[]>(`countries/${country}.json`);
  }
  const list = await getJson<FamelackChannel[]>(`categories/${category}.json`);
  return country ? list.filter((c) => c.country.toLowerCase() === country.toLowerCase()) : list;
}

export async function fetchAllSportsChannels(): Promise<FamelackChannel[]> {
  return getJson<FamelackChannel[]>('categories/sports.json');
}

export async function fetchAllFamelackChannels(): Promise<FamelackChannel[]> {
  return getJson<FamelackChannel[]>('categories/all.json');
}

export function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const COUNTRY_FR_ALIASES: Record<string, string[]> = {
  fr: ['france', 'francais', 'francaise'],
  bj: ['benin', 'beninois', 'cotonou', 'porto novo'],
  ci: ['cote d ivoire', 'cote divoire', 'ivoire', 'abidjan'],
  sn: ['senegal', 'dakar'],
  cm: ['cameroun', 'cameroon', 'douala', 'yaounde'],
  ma: ['maroc', 'morocco', 'rabat', 'casablanca'],
  dz: ['algerie', 'algeria', 'alger'],
  tn: ['tunisie', 'tunisia', 'tunis'],
  cd: ['rdc', 'congo', 'kinshasa'],
  cg: ['congo', 'brazzaville'],
  ml: ['mali', 'bamako'],
  bf: ['burkina', 'burkina faso', 'ouagadougou'],
  tg: ['togo', 'lome'],
  ne: ['niger', 'niamey'],
  gn: ['guinee', 'conakry'],
  ga: ['gabon', 'libreville'],
  ng: ['nigeria', 'lagos', 'abuja'],
  gh: ['ghana', 'accra'],
  za: ['afrique du sud', 'south africa'],
  eg: ['egypte', 'egypt', 'caire'],
  sa: ['arabie saoudite', 'saudi', 'arabia', 'arabe'],
  qa: ['qatar', 'doha'],
  ae: ['emirats', 'uae', 'dubai'],
  gb: ['angleterre', 'royaume uni', 'united kingdom', 'uk', 'england', 'britain'],
  uk: ['angleterre', 'royaume uni', 'united kingdom', 'uk', 'england'],
  us: ['etats unis', 'united states', 'usa', 'amerique'],
  es: ['espagne', 'spain', 'espagnol'],
  pt: ['portugal', 'portugais'],
  br: ['bresil', 'brazil', 'bresilien'],
  it: ['italie', 'italy', 'italien'],
  de: ['allemagne', 'germany', 'allemand'],
  be: ['belgique', 'belgium', 'belge'],
  ch: ['suisse', 'switzerland'],
  nl: ['pays bas', 'netherlands', 'hollande'],
  tr: ['turquie', 'turkey', 'turkiye', 'turc'],
  pl: ['pologne', 'poland'],
  ro: ['roumanie', 'romania'],
  ru: ['russie', 'russia'],
  ar: ['argentine', 'argentina'],
  ca: ['canada'],
  au: ['australie', 'australia'],
};

export function matchesCountryQuery(
  countryCode: string,
  normalizedQuery: string,
  countryNameMap?: Map<string, string>
): boolean {
  if (!normalizedQuery) return false;
  const code = countryCode.toLowerCase();
  if (code === normalizedQuery) return true;
  const mappedName = countryNameMap?.get(code);
  if (mappedName && normalizeSearchText(mappedName).includes(normalizedQuery)) return true;
  const aliases = COUNTRY_FR_ALIASES[code];
  if (aliases && aliases.some((a) => a.includes(normalizedQuery) || normalizedQuery.includes(a))) {
    return true;
  }
  return false;
}

export function flagEmoji(code: string): string {
  if (!/^[a-z]{2}$/i.test(code)) return '🌐';
  return String.fromCodePoint(
    ...code
      .toUpperCase()
      .split('')
      .map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)
  );
}

const langNames =
  typeof Intl !== 'undefined' && 'DisplayNames' in Intl
    ? new Intl.DisplayNames(['fr'], { type: 'language' })
    : null;

export function languageLabel(code: string): string {
  if (!code) return 'Non précisée';
  try {
    return langNames?.of(code) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}
