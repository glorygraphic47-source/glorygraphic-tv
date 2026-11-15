/**
 * Client public Famelack (licence MIT, CORS actif) : https://data.famelack.com/tv
 */
const BASE = 'https://data.famelack.com/tv';

export interface FamelackChannel {
  nanoid: string;
  name: string;
  sources: { streams?: string[]; youtube?: string[] };
  languages: string[];
  country: string;
  isGeoBlocked: boolean;
  provider?: 'famelack' | 'huhu';
  huhuPlayUrl?: string;
  groupLabel?: string;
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
