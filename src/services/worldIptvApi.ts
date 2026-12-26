import { normalizeSearchText, type FamelackChannel } from '@/src/services/famelackApi';

export type SpecialCategoryId =
  | 'cinema_series'
  | 'doc_science'
  | 'anime_jeunesse'
  | 'musique_culture'
  | 'fast_exclusif'
  | 'monde_sans_pays';

export interface WorldIptvResponse {
  channels: FamelackChannel[];
  stats: {
    totalUnique: number;
    rawCollected: number;
    duplicatesMerged: number;
    byCategory: Array<{ id: SpecialCategoryId; label: string; count: number }>;
    byLanguage: Array<{ code: string; label: string; count: number }>;
    collectedAt: number;
  };
}

export const SPECIAL_CATEGORY_SHORT_LABELS: Array<{
  id: 'all' | SpecialCategoryId;
  label: string;
}> = [
  { id: 'all', label: 'Tous' },
  { id: 'cinema_series', label: 'Cinéma & Séries' },
  { id: 'doc_science', label: 'Docs & Science' },
  { id: 'anime_jeunesse', label: 'Animés & Jeunesse' },
  { id: 'musique_culture', label: 'Musique & Culture' },
  { id: 'fast_exclusif', label: 'Bouquets FAST' },
  { id: 'monde_sans_pays', label: 'Monde (sans pays)' },
];

export const POPULAR_SPECIAL_QUERIES = [
  'OCS',
  'Ciné+',
  'Discovery',
  'Nat Geo',
  'Planète+',
  'Mangas',
  'MTV',
  'Trace',
  'Novelas',
];

export async function fetchWorldIptvChannels(forceRefresh = false): Promise<WorldIptvResponse> {
  const url = forceRefresh ? '/api/world-iptv?refresh=1' : '/api/world-iptv';
  const res = await fetch(url, { cache: forceRefresh ? 'no-store' : 'default' });
  if (!res.ok) {
    throw new Error(`Erreur catalogue IPTV Monde (${res.status})`);
  }
  const data = (await res.json()) as WorldIptvResponse;
  if (!Array.isArray(data.channels) || !data.stats) {
    throw new Error('Réponse invalide du catalogue IPTV Monde');
  }
  return data;
}

const searchHayCache = new WeakMap<FamelackChannel, string>();

function getSearchHay(ch: FamelackChannel, countryNameMap?: Map<string, string>): string {
  const cached = searchHayCache.get(ch);
  if (cached !== undefined) return cached;
  const cCode = ch.country?.toLowerCase() ?? '';
  const cName = cCode ? countryNameMap?.get(cCode) ?? '' : '';
  const normalized = normalizeSearchText(
    `${ch.name} ${ch.specialCategoryLabel ?? ''} ${ch.groupLabel ?? ''} ${ch.portalName ?? ''} ${ch.spokenLangLabel ?? ''} ${cName} ${cCode}`
  );
  if (countryNameMap && countryNameMap.size > 0) {
    searchHayCache.set(ch, normalized);
  }
  return normalized;
}

export function filterSpecialIptvChannels(
  channels: FamelackChannel[],
  rawQuery: string,
  category: 'all' | SpecialCategoryId,
  countryNameMap?: Map<string, string>
): FamelackChannel[] {
  const q = normalizeSearchText(rawQuery);
  const tokens = q ? q.split(' ').filter((t) => t.length >= 2) : [];

  return channels.filter((ch) => {
    if (category !== 'all' && ch.specialCategory !== category) {
      return false;
    }
    if (!q) return true;

    const hay = getSearchHay(ch, countryNameMap);
    if (hay.includes(q)) return true;
    return tokens.length > 0 && tokens.every((t) => hay.includes(t));
  });
}
