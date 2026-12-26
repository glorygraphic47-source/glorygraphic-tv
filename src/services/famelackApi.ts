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

interface IptvOrgCountryRaw {
  name: string;
  code: string;
  languages?: string[];
  flag?: string;
}

const NSFW_EXCLUDE_REGEX =
  /\b(xxx|porn|adult|erotic|18\+|penthouse|playboy|hustler|brazzers|redlight|dorcel|vivid|sex)\b/i;

function getText(url: string, forceRefresh = false): Promise<string | null> {
  const cacheKey = `txt:${url}`;
  if (forceRefresh) {
    cache.delete(cacheKey);
  }
  let pending = cache.get(cacheKey) as Promise<string | null> | undefined;
  if (!pending) {
    pending = fetch(url, {
      cache: forceRefresh ? 'no-store' : 'default',
    }).then((r) => {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    });
    pending.catch(() => cache.delete(cacheKey));
    cache.set(cacheKey, pending);
  }
  return pending;
}

function getOptionalJson<T>(path: string, forceRefresh = false): Promise<T | null> {
  const cacheKey = `opt:${path}`;
  if (forceRefresh) {
    cache.delete(cacheKey);
  }
  let pending = cache.get(cacheKey) as Promise<T | null> | undefined;
  if (!pending) {
    pending = fetch(`${BASE}/${path}`, {
      cache: forceRefresh ? 'no-store' : 'default',
    }).then((r) => {
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`Famelack HTTP ${r.status}`);
      return r.json() as Promise<T>;
    });
    pending.catch(() => cache.delete(cacheKey));
    cache.set(cacheKey, pending);
  }
  return pending;
}

function parseIptvOrgCountryM3u(text: string, countryCode: string): FamelackChannel[] {
  const lines = text.split(/\r?\n/);
  const out: FamelackChannel[] = [];
  let currentName = '';
  let currentGroup = '';
  let currentLogo = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      currentName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      currentGroup = groupMatch?.[1]?.trim() ?? '';
      currentLogo = logoMatch?.[1]?.trim() ?? '';
    } else if (!line.startsWith('#') && /^https?:\/\//i.test(line) && currentName) {
      if (
        !NSFW_EXCLUDE_REGEX.test(currentName) &&
        !NSFW_EXCLUDE_REGEX.test(currentGroup) &&
        !/example\.com|localhost|127\.0\.0\.1/i.test(line)
      ) {
        out.push({
          nanoid: `iptvorg_${countryCode}_${out.length}_${currentName.slice(0, 12).replace(/\W+/g, '')}`,
          name: currentName,
          ...(currentLogo && /^https?:\/\//i.test(currentLogo) ? { logo: currentLogo } : {}),
          sources: { streams: [line] },
          languages: [],
          country: countryCode,
          isGeoBlocked: /\[geo-blocked\]/i.test(currentName),
          provider: 'famelack',
          groupLabel: currentGroup || 'TV Direct',
          mirrorCount: 1,
        });
      }
      currentName = '';
      currentGroup = '';
      currentLogo = '';
    }
  }
  return out;
}

function normalizeChannelMergeKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(fhd|uhd|hd|sd|4k|1080p|720p|480p|live|stream)\b/gi, ' ')
    .replace(/[^a-z0-9+]+/g, ' ')
    .trim();
}

const regionNamesFr =
  typeof Intl !== 'undefined' && 'DisplayNames' in Intl
    ? new Intl.DisplayNames(['fr'], { type: 'region' })
    : null;

const regionNamesEn =
  typeof Intl !== 'undefined' && 'DisplayNames' in Intl
    ? new Intl.DisplayNames(['en'], { type: 'region' })
    : null;

const FRENCH_COUNTRY_OVERRIDES: Record<string, string> = {
  UK: 'Royaume-Uni',
  GB: 'Royaume-Uni',
  XC: 'Chypre du Nord',
  XS: 'Somaliland',
  XK: 'Kosovo',
  PS: 'Palestine',
  TW: 'Taïwan',
  CG: 'Congo-Brazzaville',
  CD: 'Congo-Kinshasa (RDC)',
  CI: 'Côte d’Ivoire',
};

export function getCountryFrenchName(code: string, fallbackName?: string): string {
  const upper = code.trim().toUpperCase();
  if (FRENCH_COUNTRY_OVERRIDES[upper]) {
    return FRENCH_COUNTRY_OVERRIDES[upper];
  }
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
  const [famRes, iptvRes] = await Promise.allSettled([
    getJson<Record<string, Omit<FamelackCountry, 'code'> & { hasChannels?: boolean }>>(
      'countries_metadata.json'
    ),
    fetch('https://iptv-org.github.io/api/countries.json').then((r) => {
      if (!r.ok) throw new Error(`iptv-org HTTP ${r.status}`);
      return r.json() as Promise<IptvOrgCountryRaw[]>;
    }),
  ]);

  const byCode = new Map<string, FamelackCountry>();

  if (famRes.status === 'fulfilled') {
    for (const [rawCode, c] of Object.entries(famRes.value)) {
      const lower = rawCode.trim().toLowerCase();
      const code = lower === 'gb' ? 'uk' : lower;
      if (!/^[a-z]{2}$/.test(code)) continue;
      byCode.set(code, {
        code,
        country: getCountryFrenchName(code, c.country),
        capital: c.capital || '',
        timeZone: c.timeZone || '',
        channelCount: Number(c.channelCount) || 0,
      });
    }
  }

  if (iptvRes.status === 'fulfilled') {
    for (const c of iptvRes.value) {
      const lower = (c.code || '').trim().toLowerCase();
      const code = lower === 'gb' ? 'uk' : lower;
      if (!/^[a-z]{2}$/.test(code)) continue;
      if (!byCode.has(code)) {
        byCode.set(code, {
          code,
          country: getCountryFrenchName(code, c.name),
          capital: '',
          timeZone: '',
          channelCount: 0,
        });
      }
    }
  }

  if (byCode.size === 0) {
    throw new Error('Impossible de charger la liste mondiale des pays');
  }

  return Array.from(byCode.values()).sort((a, b) => a.country.localeCompare(b.country, 'fr'));
}

export async function fetchFamelackChannels(
  country: string,
  category: FamelackCategory,
  forceRefresh = false
): Promise<FamelackChannel[]> {
  const normalizedCountry = country.toLowerCase() === 'gb' ? 'uk' : country.toLowerCase();
  if (normalizedCountry && category === 'all') {
    const [famRes, iptvRes] = await Promise.allSettled([
      getOptionalJson<FamelackChannel[]>(`countries/${normalizedCountry}.json`, forceRefresh),
      getText(
        `https://iptv-org.github.io/iptv/countries/${normalizedCountry}.m3u`,
        forceRefresh
      ),
    ]);

    if (famRes.status === 'rejected' && iptvRes.status === 'rejected') {
      throw famRes.reason instanceof Error
        ? famRes.reason
        : new Error('Impossible de charger les chaînes du pays');
    }

    const famList =
      famRes.status === 'fulfilled' && Array.isArray(famRes.value) ? famRes.value : [];
    const iptvList =
      iptvRes.status === 'fulfilled' && typeof iptvRes.value === 'string'
        ? parseIptvOrgCountryM3u(iptvRes.value, normalizedCountry)
        : [];

    const result: FamelackChannel[] = [];
    const byKey = new Map<string, number>();

    for (const ch of famList) {
      if (!ch?.name || NSFW_EXCLUDE_REGEX.test(ch.name)) continue;
      const copy: FamelackChannel = {
        ...ch,
        sources: {
          ...(ch.sources?.streams ? { streams: [...ch.sources.streams] } : {}),
          ...(ch.sources?.youtube ? { youtube: [...ch.sources.youtube] } : {}),
        },
      };
      const idx = result.length;
      result.push(copy);
      const key = normalizeChannelMergeKey(ch.name) || ch.nanoid;
      if (!byKey.has(key)) {
        byKey.set(key, idx);
      }
    }

    for (const ch of iptvList) {
      const key = normalizeChannelMergeKey(ch.name) || ch.nanoid;
      const existingIdx = byKey.get(key);
      if (existingIdx === undefined) {
        byKey.set(key, result.length);
        result.push(ch);
        continue;
      }
      const existing = result[existingIdx];
      const streamSet = new Set<string>(existing.sources.streams ?? []);
      for (const s of ch.sources.streams ?? []) {
        if (streamSet.size < 4) streamSet.add(s);
      }
      result[existingIdx] = {
        ...existing,
        logo: existing.logo || ch.logo,
        sources: {
          ...existing.sources,
          ...(streamSet.size > 0 ? { streams: Array.from(streamSet) } : {}),
        },
        mirrorCount: Math.max(
          existing.mirrorCount ?? 1,
          streamSet.size + (existing.sources.youtube?.length ?? 0)
        ),
      };
    }

    return result;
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
  cd: ['rdc', 'congo rd', 'congo kinshasa', 'republique democratique du congo', 'dr congo', 'kinshasa'],
  cg: ['congo', 'congo brazzaville', 'republique du congo', 'brazzaville'],
  ml: ['mali', 'malien', 'bamako'],
  bf: ['burkina', 'burkina faso', 'burkinabe', 'ouagadougou'],
  tg: ['togo', 'togolais', 'lome'],
  ne: ['niger', 'nigerien', 'niamey'],
  gn: ['guinee', 'guinea', 'conakry'],
  gw: ['guinee bissau', 'guinea bissau'],
  gq: ['guinee equatoriale', 'equatorial guinea', 'malabo'],
  ga: ['gabon', 'gabonais', 'libreville'],
  td: ['tchad', 'chad', 'ndjamena'],
  cf: ['centrafrique', 'republique centrafricaine', 'bangui'],
  mg: ['madagascar', 'malgache', 'antananarivo', 'tana'],
  mu: ['maurice', 'ile maurice', 'mauritius', 'port louis'],
  km: ['comores', 'comoros', 'moroni'],
  sc: ['seychelles', 'victoria'],
  dj: ['djibouti'],
  mr: ['mauritanie', 'mauritania', 'nouakchott'],
  cv: ['cap vert', 'cabo verde', 'cape verde', 'praia'],
  gm: ['gambie', 'gambia', 'banjul'],
  sl: ['sierra leone', 'freetown'],
  lr: ['liberia', 'monrovia'],
  rw: ['rwanda', 'kigali'],
  bi: ['burundi', 'bujumbura'],
  ug: ['ouganda', 'uganda', 'kampala'],
  tz: ['tanzanie', 'tanzania', 'dar es salaam'],
  zm: ['zambie', 'zambia', 'lusaka'],
  zw: ['zimbabwe', 'harare'],
  mw: ['malawi', 'lilongwe'],
  na: ['namibie', 'namibia', 'windhoek'],
  bw: ['botswana', 'gaborone'],
  sz: ['eswatini', 'swaziland'],
  ls: ['lesotho', 'maseru'],
  sd: ['soudan', 'sudan', 'khartoum'],
  ss: ['soudan du sud', 'south sudan', 'djouba'],
  so: ['somalie', 'somalia', 'mogadiscio'],
  er: ['erythree', 'eritrea', 'asmara'],
  ly: ['libye', 'libya', 'tripoli'],
  ng: ['nigeria', 'nigerian', 'lagos', 'abuja'],
  gh: ['ghana', 'ghanaeen', 'accra'],
  ke: ['kenya', 'nairobi'],
  et: ['ethiopie', 'ethiopia', 'addis abeba'],
  za: ['afrique du sud', 'south africa', 'johannesburg'],
  ao: ['angola', 'luanda'],
  mz: ['mozambique', 'maputo'],
  eg: ['egypte', 'egypt', 'egyptien', 'le caire', 'caire'],
  sa: ['arabie saoudite', 'saudi arabia', 'saudi', 'riyad'],
  qa: ['qatar', 'doha'],
  ae: ['emirats', 'emirats arabes unis', 'uae', 'united arab emirates', 'dubai'],
  lb: ['liban', 'lebanon', 'beyrouth'],
  sy: ['syrie', 'syria', 'damas'],
  jo: ['jordanie', 'jordan', 'amman'],
  iq: ['irak', 'iraq', 'bagdad'],
  ir: ['iran', 'teheran'],
  ps: ['palestine', 'gaza', 'ramallah'],
  il: ['israel', 'tel aviv', 'jerusalem'],
  ye: ['yemen', 'sanaa'],
  om: ['oman', 'mascate'],
  kw: ['koweit', 'kuwait'],
  bh: ['bahrein', 'bahrain'],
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
  lu: ['luxembourg'],
  mc: ['monaco', 'monte carlo'],
  ad: ['andorre', 'andorra'],
  mt: ['malte', 'malta'],
  cy: ['chypre', 'cyprus'],
  ie: ['irlande', 'ireland', 'dublin'],
  at: ['autriche', 'austria', 'vienne'],
  no: ['norvege', 'norway', 'oslo'],
  se: ['suede', 'sweden', 'stockholm'],
  dk: ['danemark', 'denmark', 'copenhague'],
  fi: ['finlande', 'finland', 'helsinki'],
  is: ['islande', 'iceland', 'reykjavik'],
  cz: ['tchequie', 'republique tcheque', 'czechia', 'czech republic', 'prague'],
  hu: ['hongrie', 'hungary', 'budapest'],
  bg: ['bulgarie', 'bulgaria', 'sofia'],
  rs: ['serbie', 'serbia', 'belgrade'],
  hr: ['croatie', 'croatia', 'zagreb'],
  ba: ['bosnie', 'bosnia', 'sarajevo'],
  al: ['albanie', 'albania', 'tirana'],
  ua: ['ukraine', 'kiev', 'kyiv'],
  tr: ['turquie', 'turkey', 'turkiye', 'turc', 'istanbul'],
  pl: ['pologne', 'poland', 'polonais'],
  ro: ['roumanie', 'romania', 'roumain'],
  ru: ['russie', 'russia', 'russe'],
  gr: ['grece', 'greece', 'grec'],
  ar: ['argentine', 'argentina', 'argentin'],
  co: ['colombie', 'colombia'],
  mx: ['mexique', 'mexico'],
  cl: ['chili', 'chile'],
  pe: ['perou', 'peru', 'lima'],
  ec: ['equateur', 'ecuador', 'quito'],
  ve: ['venezuela', 'caracas'],
  bo: ['bolivie', 'bolivia'],
  py: ['paraguay', 'asuncion'],
  uy: ['uruguay', 'montevideo'],
  cu: ['cuba', 'la havane'],
  do: ['republique dominicaine', 'dominican republic'],
  jm: ['jamaique', 'jamaica'],
  ca: ['canada', 'canadien', 'quebec', 'montreal'],
  au: ['australie', 'australia'],
  nz: ['nouvelle zelande', 'new zealand'],
  jp: ['japon', 'japan', 'japonais'],
  kr: ['coree du sud', 'south korea', 'coree'],
  cn: ['chine', 'china', 'chinois'],
  tw: ['taiwan', 'taipei'],
  in: ['inde', 'india', 'indien'],
  pk: ['pakistan', 'islamabad', 'karachi'],
  bd: ['bangladesh', 'dhaka'],
  lk: ['sri lanka', 'colombo'],
  th: ['thailande', 'thailand', 'bangkok'],
  vn: ['vietnam', 'viet nam', 'hanoi'],
  id: ['indonesie', 'indonesia', 'jakarta'],
  ph: ['philippines', 'manille'],
  my: ['malaisie', 'malaysia', 'kuala lumpur'],
  mm: ['birmanie', 'myanmar'],
  ht: ['haiti', 'port au prince'],
  gp: ['guadeloupe', 'antilles'],
  mq: ['martinique', 'antilles'],
  gf: ['guyane', 'guyane francaise'],
  re: ['reunion', 'la reunion'],
  yt: ['mayotte'],
  pf: ['polynesie', 'polynesie francaise', 'tahiti'],
  nc: ['nouvelle caledonie', 'noumea'],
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
