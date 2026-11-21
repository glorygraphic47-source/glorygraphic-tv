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
  croatia: 'hrv',
  bulgaria: 'bul',
  albania: 'sqi',
  balkans: 'srp',
};

function inferCountryFromName(name: string): string {
  const upper = ` ${name.toUpperCase()} `;
  if (/\b(FR|FRA|FRANCE)\b|\(FR\)/.test(upper)) return 'fr';
  if (/\b(UK|GB|ENG|TNT SPORTS|SKY SPORTS|ITV|BBC)\b/.test(upper)) return 'gb';
  if (/\b(ES|ESP|MOVISTAR|LA LIGA TV|LALIGA TV)\b/.test(upper)) return 'es';
  if (/\b(IT|ITA|SKY SPORT CALCIO|RAI SPORT)\b/.test(upper)) return 'it';
  if (/\b(DE|DEU|GER|SKY SPORT BUNDESLIGA|SPORT1)\b/.test(upper)) return 'de';
  if (/\b(PT|POR|SPORT TV|ELEVEN SPORTS PT)\b/.test(upper)) return 'pt';
  if (/\b(NL|NLD|ZIGGO SPORT)\b/.test(upper)) return 'nl';
  if (/\b(AR|ARA|MENA|AL KASS|SSC|AD SPORTS)\b/.test(upper)) return 'sa';
  if (/\b(US|USA|ESPN|FS1|FS2|NBATV|NBA TV|CBS|NBC|PEACOCK)\b/.test(upper)) return 'us';
  if (/\b(TR|TUR|BEIN SPORTS TR|S SPORT|TIVIBU)\b/.test(upper)) return 'tr';
  if (/\b(PL|POL|CANAL\+ SPORT PL|POLSAT SPORT)\b/.test(upper)) return 'pl';
  return '';
}

const COUNTRY_DEFAULT_LANG: Record<string, string> = {
  fr: 'fra',
  gb: 'eng',
  us: 'eng',
  es: 'spa',
  it: 'ita',
  de: 'deu',
  pt: 'por',
  nl: 'nld',
  sa: 'ara',
  tr: 'tur',
  pl: 'pol',
  ro: 'ron',
  ru: 'rus',
};

function mapHuhuItem(item: HuhuCatalogItem): FamelackChannel {
  const tag = item.tags?.[0] || 'Huhu.to';
  const key = tag.toLowerCase();
  const country = GROUP_COUNTRY_MAP[key] || inferCountryFromName(item.name);
  const lang = GROUP_LANG_MAP[key] || (country ? COUNTRY_DEFAULT_LANG[country] : undefined);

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

export async function resolveHuhuStream(
  playUrl: string,
  vpnProxy?: string
): Promise<{
  streamUrl: string;
  proxyUrl: string;
  backupProxyUrls: string[];
  name: string;
  format: string;
}> {
  const qs = new URLSearchParams({ url: playUrl });
  if (vpnProxy) qs.set('vpnProxy', vpnProxy);
  const res = await fetch(`/api/huhu-resolve?${qs.toString()}`);
  const data = (await res.json()) as {
    streamUrl?: string;
    proxyUrl?: string;
    backupProxyUrls?: string[];
    name?: string;
    format?: string;
    error?: string;
  };
  if (!res.ok || !data.proxyUrl || !data.streamUrl) {
    throw new Error(data.error || 'Flux Huhu.to indisponible');
  }
  return {
    streamUrl: data.streamUrl,
    proxyUrl: data.proxyUrl,
    backupProxyUrls: Array.isArray(data.backupProxyUrls) ? data.backupProxyUrls : [],
    name: data.name ?? '',
    format: data.format ?? 'hls',
  };
}
