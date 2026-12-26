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
  specialCategory?: string;
  specialCategoryLabel?: string;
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

function getJson<T>(path: string, forceRefresh = false): Promise<T> {
  if (forceRefresh) {
    cache.delete(path);
  }
  let pending = cache.get(path) as Promise<T> | undefined;
  if (!pending) {
    pending = fetch(`${BASE}/${path}`, {
      cache: forceRefresh ? 'no-store' : 'default',
    }).then((r) => {
      if (!r.ok) throw new Error(`Famelack HTTP ${r.status}`);
      return r.json() as Promise<T>;
    });
    pending.catch(() => cache.delete(path));
    cache.set(path, pending);
  }
  return pending;
}

const regionNamesFr =
  typeof Intl !== 'undefined' && 'DisplayNames' in Intl
    ? new Intl.DisplayNames(['fr'], { type: 'region' })
    : null;

const regionNamesEn =
  typeof Intl !== 'undefined' && 'DisplayNames' in Intl
    ? new Intl.DisplayNames(['en'], { type: 'region' })
    : null;

export function getCountryFrenchName(code: string, fallbackName?: string): string {
  const upper = code.trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(upper)) {
    const normalizedUpper = upper === 'UK' ? 'GB' : upper;
    try {
      const fr = regionNamesFr?.of(normalizedUpper);
      if (fr && fr !== normalizedUpper) return fr;
    } catch {
      // ignore unsupported region code
    }
  }
  return fallbackName || upper || 'International';
}

export async function fetchFamelackCountries(): Promise<FamelackCountry[]> {
  const raw = await getJson<
    Record<string, Omit<FamelackCountry, 'code'> & { hasChannels: boolean }>
  >('countries_metadata.json');

  return Object.entries(raw)
    .filter(([, c]) => c.hasChannels && c.channelCount > 0)
    .map(([code, c]) => {
      const lowerCode = code.toLowerCase();
      return {
        code: lowerCode,
        country: getCountryFrenchName(lowerCode, c.country),
        capital: c.capital,
        timeZone: c.timeZone,
        channelCount: c.channelCount,
      };
    })
    .sort((a, b) => a.country.localeCompare(b.country, 'fr'));
}

export async function fetchFamelackChannels(
  country: string,
  category: FamelackCategory,
  forceRefresh = false
): Promise<FamelackChannel[]> {
  const normalizedCountry = country.toLowerCase() === 'gb' ? 'uk' : country.toLowerCase();
  if (normalizedCountry && category === 'all') {
    return getJson<FamelackChannel[]>(`countries/${normalizedCountry}.json`, forceRefresh);
  }
  const list = await getJson<FamelackChannel[]>(`categories/${category}.json`, forceRefresh);
  return normalizedCountry
    ? list.filter((c) => {
        const cc = c.country.toLowerCase();
        return cc === normalizedCountry || (normalizedCountry === 'uk' && cc === 'gb');
      })
    : list;
}

export async function fetchAllSportsChannels(forceRefresh = false): Promise<FamelackChannel[]> {
  return getJson<FamelackChannel[]>('categories/sports.json', forceRefresh);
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
  fr: ['france', 'francais', 'francaise', 'paris'],
  bj: ['benin', 'beninois', 'beninoise', 'cotonou', 'porto novo'],
  ci: ['cote d ivoire', 'cote divoire', 'ivoire', 'ivory coast', 'abidjan'],
  sn: ['senegal', 'senegalais', 'dakar'],
  cm: ['cameroun', 'cameroon', 'camerounais', 'douala', 'yaounde'],
  ma: ['maroc', 'morocco', 'marocain', 'rabat', 'casablanca'],
  dz: ['algerie', 'algeria', 'algerien', 'alger'],
  tn: ['tunisie', 'tunisia', 'tunisien', 'tunis'],
  cd: ['rdc', 'congo rd', 'republique democratique du congo', 'dr congo', 'kinshasa'],
  cg: ['congo', 'congo brazzaville', 'republique du congo', 'brazzaville'],
  ml: ['mali', 'malien', 'bamako'],
  bf: ['burkina', 'burkina faso', 'burkinabe', 'ouagadougou'],
  tg: ['togo', 'togolais', 'lome'],
  ne: ['niger', 'nigerien', 'niamey'],
  gn: ['guinee', 'guinea', 'conakry'],
  gw: ['guinee bissau', 'guinea bissau'],
  gq: ['guinee equatoriale', 'equatorial guinea'],
  ga: ['gabon', 'gabonais', 'libreville'],
  td: ['tchad', 'chad', 'ndjamena'],
  cf: ['centrafrique', 'republique centrafricaine', 'bangui'],
  mg: ['madagascar', 'antananarivo'],
  ng: ['nigeria', 'nigerian', 'lagos', 'abuja'],
  gh: ['ghana', 'ghanaeen', 'accra'],
  ke: ['kenya', 'nairobi'],
  et: ['ethiopie', 'ethiopia'],
  za: ['afrique du sud', 'south africa', 'johannesburg'],
  ao: ['angola', 'luanda'],
  mz: ['mozambique', 'maputo'],
  eg: ['egypte', 'egypt', 'egyptien', 'le caire', 'caire'],
  sa: ['arabie saoudite', 'saudi arabia', 'saudi', 'riyad'],
  qa: ['qatar', 'doha'],
  ae: ['emirats', 'emirats arabes unis', 'uae', 'united arab emirates', 'dubai'],
  gb: ['angleterre', 'royaume uni', 'grande bretagne', 'united kingdom', 'uk', 'england', 'britain', 'londres'],
  uk: ['angleterre', 'royaume uni', 'grande bretagne', 'united kingdom', 'uk', 'england', 'londres'],
  us: ['etats unis', 'usa', 'united states', 'amerique', 'new york'],
  es: ['espagne', 'spain', 'espagnol', 'madrid', 'barcelone'],
  pt: ['portugal', 'portugais', 'lisbonne'],
  br: ['bresil', 'brazil', 'bresilien', 'brasil'],
  it: ['italie', 'italy', 'italien', 'rome'],
  de: ['allemagne', 'germany', 'allemand', 'deutschland', 'berlin'],
  be: ['belgique', 'belgium', 'belge', 'bruxelles'],
  ch: ['suisse', 'switzerland', 'geneve'],
  nl: ['pays bas', 'netherlands', 'hollande', 'amsterdam'],
  tr: ['turquie', 'turkey', 'turkiye', 'turc', 'istanbul'],
  pl: ['pologne', 'poland', 'polonais'],
  ro: ['roumanie', 'romania', 'roumain'],
  ru: ['russie', 'russia', 'russe'],
  gr: ['grece', 'greece', 'grec'],
  ar: ['argentine', 'argentina', 'argentin'],
  co: ['colombie', 'colombia'],
  mx: ['mexique', 'mexico'],
  cl: ['chili', 'chile'],
  ca: ['canada', 'canadien', 'quebec', 'montreal'],
  au: ['australie', 'australia'],
  jp: ['japon', 'japan', 'japonais'],
  kr: ['coree du sud', 'south korea', 'coree'],
  cn: ['chine', 'china', 'chinois'],
  in: ['inde', 'india', 'indien'],
  ht: ['haiti', 'port au prince'],
};

function getAllCountrySearchTerms(countryCode: string, countryName?: string, capital?: string): string[] {
  const code = countryCode.toLowerCase();
  const normalizedCode = code === 'uk' ? 'gb' : code;
  const terms = new Set<string>([code]);

  if (countryName) terms.add(normalizeSearchText(countryName));
  if (capital) terms.add(normalizeSearchText(capital));

  try {
    const frName = regionNamesFr?.of(normalizedCode.toUpperCase());
    if (frName) terms.add(normalizeSearchText(frName));
    const enName = regionNamesEn?.of(normalizedCode.toUpperCase());
    if (enName) terms.add(normalizeSearchText(enName));
  } catch {
    // ignore invalid ISO codes
  }

  const aliases = COUNTRY_FR_ALIASES[code] || COUNTRY_FR_ALIASES[normalizedCode];
  if (aliases) {
    aliases.forEach((a) => terms.add(normalizeSearchText(a)));
  }

  return Array.from(terms).filter(Boolean);
}

export function scoreCountryMatch(country: FamelackCountry, rawQuery: string): number {
  const q = normalizeSearchText(rawQuery);
  if (!q) return 0;

  const terms = getAllCountrySearchTerms(country.code, country.country, country.capital);
  let best = 0;

  for (const term of terms) {
    if (term === q) {
      best = Math.max(best, 100);
    } else if (term.startsWith(q) && q.length >= 2) {
      best = Math.max(best, 80);
    } else if (
      q.length >= 3 &&
      term.split(' ').some((word) => word.startsWith(q))
    ) {
      best = Math.max(best, 65);
    } else if (q.length >= 3 && term.includes(q)) {
      best = Math.max(best, 45);
    } else if (term.length >= 4 && q.includes(term)) {
      best = Math.max(best, 35);
    }
  }

  return best;
}

export function findMatchingCountries(
  countries: FamelackCountry[],
  rawQuery: string
): FamelackCountry[] {
  const q = normalizeSearchText(rawQuery);
  if (!q) return [];

  return countries
    .map((c) => ({ country: c, score: scoreCountryMatch(c, q) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.country.channelCount - a.country.channelCount;
    })
    .map((entry) => entry.country);
}

export function matchesCountryQuery(
  countryCode: string,
  normalizedQuery: string,
  countryNameMap?: Map<string, string>
): boolean {
  if (!normalizedQuery) return false;
  const code = countryCode.toLowerCase();
  if (code === normalizedQuery) return true;
  const mappedName = countryNameMap?.get(code);
  const terms = getAllCountrySearchTerms(code, mappedName);
  return terms.some(
    (term) =>
      term === normalizedQuery ||
      term.includes(normalizedQuery) ||
      (term.length >= 4 && normalizedQuery.includes(term))
  );
}

export function flagEmoji(code: string): string {
  const upper = code.trim().toUpperCase();
  const normalized = upper === 'UK' ? 'GB' : upper;
  if (!/^[A-Z]{2}$/.test(normalized)) return '🌐';
  return String.fromCodePoint(
    ...normalized.split('').map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)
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
