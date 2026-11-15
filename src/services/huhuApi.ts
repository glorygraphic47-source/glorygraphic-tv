import type { FamelackChannel } from '@/src/services/famelackApi';

export interface HuhuGroup {
  id: string;
  name: string;
}

interface HuhuCatalogItem {
  id: string;
  name: string;
  url: string;
  tags?: string[];
}

interface HuhuApiResponse {
  items: HuhuCatalogItem[];
  groups: HuhuGroup[];
  nextCursor: number | null;
  hasMore: boolean;
}

const GROUP_COUNTRY_MAP: Record<string, string> = {
  france: 'fr',
  'france sport': 'fr',
  'united kingdom': 'gb',
  spain: 'es',
  italy: 'it',
  germany: 'de',
  portugal: 'pt',
  turkey: 'tr',
  arabia: 'sa',
  russia: 'ru',
  poland: 'pl',
  romania: 'ro',
  netherlands: 'nl',
  croatia: 'hr',
  bulgaria: 'bg',
  albania: 'al',
  balkans: 'rs',
};

const GROUP_LANG_MAP: Record<string, string> = {
  france: 'fra',
  'france sport': 'fra',
  'united kingdom': 'eng',
  spain: 'spa',
  italy: 'ita',
  germany: 'deu',
  portugal: 'por',
  turkey: 'tur',
  arabia: 'ara',
  russia: 'rus',
  poland: 'pol',
  romania: 'ron',
  netherlands: 'nld',
};

function mapHuhuItem(item: HuhuCatalogItem): FamelackChannel {
  const tag = item.tags?.[0] || 'Huhu.to';
  const key = tag.toLowerCase();
  const country = GROUP_COUNTRY_MAP[key] ?? '';
  const lang = GROUP_LANG_MAP[key];

  return {
    nanoid: `huhu_${item.id}`,
    name: item.name,
    sources: {},
    languages: lang ? [lang] : [],
    country,
    isGeoBlocked: false,
    provider: 'huhu',
    huhuPlayUrl: item.url,
    groupLabel: tag,
  };
}

export async function fetchHuhuChannels(options?: {
  group?: string;
  search?: string;
  cursor?: number;
}): Promise<{
  channels: FamelackChannel[];
  groups: HuhuGroup[];
  nextCursor: number | null;
  hasMore: boolean;
}> {
  const qs = new URLSearchParams();
  if (options?.group && options.group !== 'all') qs.set('group', options.group);
  if (options?.search) qs.set('search', options.search);
  if (options?.cursor && options.cursor > 0) qs.set('cursor', String(options.cursor));

  const url = qs.toString() ? `/api/huhu-channels?${qs.toString()}` : '/api/huhu-channels';
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Huhu HTTP ${res.status}`);
  const data = (await res.json()) as HuhuApiResponse;

  return {
    channels: (data.items ?? []).map(mapHuhuItem),
    groups: data.groups ?? [],
    nextCursor: data.nextCursor ?? null,
    hasMore: Boolean(data.hasMore),
  };
}

export async function resolveHuhuStream(playUrl: string): Promise<{
  streamUrl: string;
  proxyUrl: string;
  name: string;
}> {
  const res = await fetch(`/api/huhu-resolve?url=${encodeURIComponent(playUrl)}`);
  const data = (await res.json()) as {
    streamUrl?: string;
    proxyUrl?: string;
    name?: string;
    error?: string;
  };
  if (!res.ok || !data.proxyUrl || !data.streamUrl) {
    throw new Error(data.error || 'Flux Huhu.to indisponible');
  }
  return {
    streamUrl: data.streamUrl,
    proxyUrl: data.proxyUrl,
    name: data.name ?? '',
  };
}
