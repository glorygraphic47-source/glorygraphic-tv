import type { IncomingMessage, ServerResponse } from 'node:http';

export type FootCategoryId =
  | 'football_clubs'
  | 'ligues_direct'
  | 'national_sport'
  | 'omni_autres';

export interface FootChannelItem {
  nanoid: string;
  name: string;
  sources: { streams?: string[]; youtube?: string[] };
  languages: string[];
  spokenLang: string;
  spokenLangLabel: string;
  country: string;
  isGeoBlocked: boolean;
  provider: 'famelack' | 'huhu';
  portalName: string;
  huhuPlayUrl?: string;
  backupHuhuPlayUrls?: string[];
  groupLabel: string;
  footCategory: FootCategoryId;
  footCategoryLabel: string;
  mirrorCount: number;
}

export interface FootPortalSummary {
  id: string;
  name: string;
  status: 'online' | 'unavailable';
  rawCount: number;
  uniqueCount: number;
  note: string;
}

export interface FootChannelsPayload {
  channels: FootChannelItem[];
  stats: {
    totalUnique: number;
    rawCollected: number;
    duplicatesMerged: number;
    byLanguage: Array<{ code: string; label: string; count: number }>;
    byCategory: Array<{ id: FootCategoryId; label: string; count: number }>;
    byPortal: FootPortalSummary[];
    collectedAt: number;
  };
}

interface HuhuCatalogItem {
  id: string;
  name: string;
  type?: string;
  url: string;
  tags?: string[];
}

interface HuhuCatalogResponse {
  items?: HuhuCatalogItem[];
  nextCursor?: string | null;
}

interface IptvOrgChannel {
  id: string;
  name: string;
  country?: string;
  categories?: string[];
  is_nsfw?: boolean;
  closed?: string | null;
}

interface IptvOrgStream {
  channel?: string | null;
  url?: string;
  title?: string;
  quality?: string | null;
}

interface FamelackRawChannel {
  nanoid: string;
  name: string;
  sources?: { streams?: string[]; youtube?: string[] };
  languages?: string[];
  country?: string;
  isGeoBlocked?: boolean;
}

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };
const CACHE_TTL_MS = 15 * 60_000;

let cachedPayload: { data: FootChannelsPayload; expiresAt: number } | null = null;
let inFlightBuild: Promise<FootChannelsPayload> | null = null;

const HUHU_CATALOG_HOSTS = ['huhu.to', 'kool.to', 'oha.to', 'www2.vavoo.to'] as const;

const SPORTS_SEARCH_QUERIES = [
  'sport', 'foot', 'bein', 'canal', 'dazn', 'sky', 'tnt', 'espn', 'fox', 'eleven',
  'arena', 'match', 'euro', 'gol', 'liga', 'premier', 'rmc', 'movistar', 'ziggo',
  'nova', 'cosmo', 'polsat', 'ssc', 'kass', 'supersport', 'viaplay', 'setanta',
  'mutv', 'real', 'barca', 'milan', 'inter', 'juve', 'club', 'fifa', 'uefa',
  'bundesliga', 'serie', 'ligue', 'equipe', 'sportdigital', 'sport1', 'trt spor',
  'a spor', 'tivibu', 'prima', 'digisport', 'orange sport', 'sportklub', 'tsn',
  'sportsnet', 'tyc', 'win', 'optus', 'stan', 'bt sport', 'diema', 'max sport',
  'telefoot', 'cbc sport', 'idman', 's sport', 'ad sport', 'dubai sport', 'alkass',
  'on time', 'riyadiya', 'arriadia', 'benfica', 'sporting', 'porto', 'tvp sport',
  'm4 sport', 'ct sport', 'rtl', 'tf1', 'm6', 'france 2', 'france 3', 'la1', 'rai',
  'zdf', 'ard', 'bbc', 'itv', 'tennis', 'nba', 'nfl', 'nhl', 'mlb', 'ufc', 'f1',
  'moto', 'racing', 'golf', 'cricket', 'rugby', 'boxing', 'wwe', 'fight', 'extrem',
];

const HUHU_GROUPS = [
  'France Sport', 'Arabia', 'United Kingdom', 'Spain', 'Germany', 'Italy',
  'France', 'Portugal', 'Turkey', 'Netherlands', 'Poland', 'Romania',
  'Bulgaria', 'Balkans', 'Russia', 'Albania', 'Croatia',
];

const SPORT_CHANNEL_REGEX =
  /\b(sport|sports|foot|football|fut|futbol|futebol|calcio|bein|canal\+|canal \+|dazn|rmc|eurosport|equipe|l'equipe|ligue|sky sport|sky calcio|tnt sport|bt sport|espn|fox sport|fs1|fs2|eleven|arena|match tv|gol|laliga|la liga|premier|movistar|ziggo|nova sport|cosmo|polsat sport|ssc|kass|alkass|supersport|viaplay|setanta|mutv|real madrid|barca|fcb|milan|inter tv|juve|fifa|uefa|bundesliga|serie a|sportdigital|sport1|trt spor|a spor|tivibu|digisport|digi sport|orange sport|sportklub|tsn|sportsnet|tyc|optus|diema|max sport|s sport|ad sport|dubai sport|on time|ontime|arriadia|riyadiya|benfica|sporting|porto canal|tvp sport|m4 sport|ct sport|telefoot|cbc sport|idman|varzesh|nba|nfl|nhl|mlb|ufc|f1|formula|moto|racing|golf|cricket|rugby|boxing|wwe|fight|tennis|extreme|fuel|red bull|willow|cazé|caze|sportv|premieres|combate|tudn|univision|azteca|teledeporte|rai sport|rtl|tf1|france 2|france 3|france 4|m6|zdf|ard|das erste|bbc one|bbc two|itv|la 1|rtp 1|trt 1)\b/i;

const FOOT_SPECIFIC_REGEX =
  /\b(foot|football|fut|futbol|futebol|calcio|bein|canal\+|canal \+|dazn|rmc|equipe|ligue|laliga|la liga|premier|movistar|ziggo|ssc|alkass|kass|supersport|mutv|real madrid|barca|milan|inter|juve|fifa|uefa|bundesliga|serie|gol|benfica|sporting|porto|telefoot|arriadia|riyadiya|on time|ontime|digisport|orange sport|arena sport|s sport|trt spor|a spor|tivibu|cbc sport|idman|varzesh|tudn|cazé|caze|sportv|win sport|tyc|espn|sky sport|tnt sport|bt sport|eleven|polsat sport|sport tv|nova sport|diema|max sport)\b/i;

const NATIONAL_BROADCAST_REGEX =
  /\b(tf1|france 2|france 3|france 4|m6|w9|tmc|bmc|bbc|itv|channel 4|ard|zdf|das erste|rtl|sat\.?1|prosieben|rai 1|rai 2|rai 3|canale 5|italia 1|la 1|tve|cuatro|telecinco|rtp 1|rtp 2|sic|tvi|trt 1|atv|tvp 1|tvp 2|nos|npo|vrt|rtbf|rts|srf|orf|ortb|rti|rts 1|crtsv|2m|al aoula|snrt|entv|algerie|al wataniya|tv5|arte)\b/i;

const OMNI_SPORT_REGEX =
  /\b(nba|nfl|nhl|mlb|ufc|mma|f1|formula|moto|racing|nascar|golf|cricket|willow|rugby|boxing|wwe|fight|tennis|extreme|fuel|horse|equestrian|fishing|outdoor|billiard|snooker|poker|esport|e-sport)\b/i;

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

const COUNTRY_DEFAULT_LANG: Record<string, string> = {
  fr: 'fra', be: 'fra', ch: 'fra', ca: 'eng',
  bj: 'fra', ci: 'fra', sn: 'fra', cm: 'fra', ml: 'fra', bf: 'fra', cd: 'fra', ma: 'ara', dz: 'ara', tn: 'ara',
  gb: 'eng', uk: 'eng', us: 'eng', au: 'eng', ie: 'eng', za: 'eng', ng: 'eng', gh: 'eng', ke: 'eng', in: 'eng', nz: 'eng',
  es: 'spa', mx: 'spa', ar: 'spa', co: 'spa', cl: 'spa', pe: 'spa', ve: 'spa', uy: 'spa', ec: 'spa',
  pt: 'por', br: 'por', ao: 'por', mz: 'por',
  it: 'ita',
  de: 'deu', at: 'deu',
  sa: 'ara', ae: 'ara', qa: 'ara', eg: 'ara', kw: 'ara', jo: 'ara', lb: 'ara', iq: 'ara', om: 'ara', bh: 'ara',
  tr: 'tur', az: 'tur',
  nl: 'nld',
  pl: 'pol',
  ro: 'ron',
  ru: 'rus',
  hr: 'hrv', rs: 'srp', bg: 'bul', al: 'sqi', gr: 'ell',
};

const PRIMARY_LANG_LABELS: Record<string, string> = {
  fra: 'Français',
  eng: 'Anglais',
  spa: 'Espagnol',
  ara: 'Arabe',
  por: 'Portugais',
  ita: 'Italien',
  deu: 'Allemand',
  tur: 'Turc',
  pol: 'Polonais',
  nld: 'Néerlandais',
  rus: 'Russe',
  ron: 'Roumain',
  bul: 'Bulgare',
  sqi: 'Albanais',
  srp: 'Serbo-Croate',
  ell: 'Grec',
  other: 'Autres langues',
};

const ISO_TO_GROUPED_LANG: Record<string, string> = {
  fra: 'fra', fre: 'fra', fr: 'fra',
  eng: 'eng', en: 'eng',
  spa: 'spa', esl: 'spa', es: 'spa',
  ara: 'ara', ar: 'ara',
  por: 'por', pt: 'por',
  ita: 'ita', it: 'ita',
  deu: 'deu', ger: 'deu', de: 'deu',
  tur: 'tur', tr: 'tur',
  pol: 'pol', pl: 'pol',
  nld: 'nld', dut: 'nld', nl: 'nld',
  rus: 'rus', ru: 'rus',
  ron: 'ron', rum: 'ron', ro: 'ron',
  bul: 'bul', bg: 'bul',
  sqi: 'sqi', alb: 'sqi', al: 'sqi',
  srp: 'srp', hrv: 'srp', bos: 'srp', scc: 'srp', scr: 'srp',
  ell: 'ell', gre: 'ell', el: 'ell',
};

function inferCountryFromText(name: string, group?: string): string {
  const prefixMatch = name.trim().match(/^([A-Z]{2,3})\s*[:|\-]/);
  if (prefixMatch?.[1]) {
    const p = prefixMatch[1].toLowerCase();
    const prefixMap: Record<string, string> = {
      fr: 'fr', fra: 'fr', be: 'fr', ch: 'fr',
      uk: 'gb', gb: 'gb', en: 'gb', eng: 'gb', us: 'us', usa: 'us', ca: 'ca', au: 'au', ie: 'ie', za: 'za',
      es: 'es', esp: 'es', mx: 'mx', ar: 'ar', co: 'co', cl: 'cl',
      pt: 'pt', por: 'pt', br: 'br', bra: 'br',
      it: 'it', ita: 'it',
      de: 'de', deu: 'de', ger: 'de', at: 'de',
      tr: 'tr', tur: 'tr',
      sa: 'sa', ksa: 'sa', ae: 'ae', qa: 'qa', eg: 'eg', ma: 'ma', dz: 'dz', tn: 'tn', ara: 'sa', mena: 'sa',
      pl: 'pl', pol: 'pl', nl: 'nl', nld: 'nl', ro: 'ro', ron: 'ro', ru: 'ru', rus: 'ru',
      bg: 'bg', al: 'al', gr: 'gr', hr: 'hr', rs: 'rs',
    };
    if (prefixMap[p]) return prefixMap[p];
  }
  const g = (group || '').toLowerCase();
  if (GROUP_COUNTRY_MAP[g]) return GROUP_COUNTRY_MAP[g];
  const upper = ` ${name.toUpperCase()} `;
  if (/\b(FR|FRA|FRANCE|EQUIP|RMC|CANAL\+ FOOT|TELEFOOT|TF1|FRANCE 2|FRANCE 3|M6)\b|\(FR\)|\[FR\]/.test(upper)) return 'fr';
  if (/\b(UK|GB|ENG|TNT SPORTS|BT SPORT|SKY SPORTS|BBC|ITV|PREMIER SPORTS)\b|\(UK\)|\[UK\]/.test(upper)) return 'gb';
  if (/\b(US|USA|ESPN|FS1|FS2|NBA TV|NFL|MLB|NHL|FOX SPORTS|CBS SPORTS|BEIN SPORTS USA|TUDN)\b|\(US\)|\[US\]/.test(upper)) return 'us';
  if (/\b(ES|ESP|MOVISTAR|LALIGA|LA LIGA|TELEDEPORTE|DAZN LA LIGA|GOL PLAY)\b|\(ES\)|\[ES\]/.test(upper)) return 'es';
  if (/\b(IT|ITA|SKY SPORT CALCIO|RAI SPORT|DAZN ITALIA|INTER TV|MILAN TV)\b|\(IT\)|\[IT\]/.test(upper)) return 'it';
  if (/\b(DE|DEU|GER|SKY SPORT BUNDESLIGA|SPORT1|SPORTDIGITAL|MAGENTA SPORT|ZDF|ARD)\b|\(DE\)|\[DE\]/.test(upper)) return 'de';
  if (/\b(PT|POR|SPORT TV|BENFICA TV|BTV|ELEVEN SPORTS PT|CANAL 11)\b|\(PT\)|\[PT\]/.test(upper)) return 'pt';
  if (/\b(BR|BRA|SPORTV|CAZE|CAZÉ|PREMIERE|COMBATE|BAND SPORTS)\b|\(BR\)|\[BR\]/.test(upper)) return 'br';
  if (/\b(ARAB|MENA|ALKASS|AL KASS|SSC|AD SPORTS|DUBAI SPORTS|ON TIME|ONTIME|ARRIADIA|RIYADIYA)\b|\(AR\)|\[AR\]/.test(upper)) return 'sa';
  if (/\b(TR|TUR|TRT SPOR|A SPOR|TIVIBU|S SPORT|BEIN SPORTS TR|FB TV|GS TV|BJK)\b|\(TR\)|\[TR\]/.test(upper)) return 'tr';
  if (/\b(NL|NLD|ZIGGO SPORT|ESPN NL)\b|\(NL\)|\[NL\]/.test(upper)) return 'nl';
  if (/\b(PL|POL|POLSAT SPORT|TVP SPORT|CANAL\+ SPORT PL|ELEVEN SPORTS PL)\b|\(PL\)|\[PL\]/.test(upper)) return 'pl';
  if (/\b(RO|RON|DIGI SPORT|PRIMA SPORT|ORANGE SPORT)\b|\(RO\)|\[RO\]/.test(upper)) return 'ro';
  if (/\b(RU|RUS|MATCH TV|MATCH PREMIER|MATCH FUTBOL)\b|\(RU\)|\[RU\]/.test(upper)) return 'ru';
  if (/\b(ARG|TYC SPORTS|TNT SPORTS AR|FOX SPORTS AR)\b/.test(upper)) return 'ar';
  if (/\b(CA|CAN|TSN|SPORTSNET|RDS|TVA SPORTS)\b/.test(upper)) return 'ca';
  if (/\b(AU|AUS|OPTUS SPORT|STAN SPORT|FOX SPORTS AU|KAYO)\b/.test(upper)) return 'au';
  if (/\b(ZA|SUPERSPORT)\b/.test(upper)) return 'za';
  return '';
}

function resolveSpokenLanguage(
  rawLangs: string[],
  country: string,
  name: string,
  groupLabel: string
): { code: string; label: string } {
  const hay = ` ${name} ${groupLabel} `.toLowerCase();

  // Check explicit name hints first for multi-lingual networks like beIN / DAZN / Eurosport
  if (/\b(french|français|francais|vf)\b|\(fr\)|\[fr\]|\bbein sports [1-3] max|\bcanal\+ foot|\brmc sport|\bl['’]equipe/i.test(hay)) {
    return { code: 'fra', label: 'Français' };
  }
  if (/\b(arabic|arabe|mena)\b|\(ar\)|\[ar\]|\balkass|\bssc |\bad sports|\bon ?time sport|\barriadia|\briyadiya/i.test(hay)) {
    return { code: 'ara', label: 'Arabe' };
  }
  if (/\b(spanish|espagnol|castellano|latino)\b|\(es\)|\[es\]|\bmovistar|\btudn|\btyc sports|\bteledeporte/i.test(hay)) {
    return { code: 'spa', label: 'Espagnol' };
  }
  if (/\b(portuguese|portugais|brasil)\b|\(pt\)|\(br\)|\[pt\]|\[br\]|\bsport tv|\bsportv|\bcaz[eé]tv|\bbenfica/i.test(hay)) {
    return { code: 'por', label: 'Portugais' };
  }
  if (/\b(italian|italien)\b|\(it\)|\[it\]|\bsky sport calcio|\brai sport/i.test(hay)) {
    return { code: 'ita', label: 'Italien' };
  }
  if (/\b(german|allemand|deutsch)\b|\(de\)|\[de\]|\bsky sport bundesliga|\bsportdigital|\bsport1/i.test(hay)) {
    return { code: 'deu', label: 'Allemand' };
  }
  if (/\b(turkish|turc|türk)\b|\(tr\)|\[tr\]|\btrt spor|\ba spor|\btivibu|\bs sport/i.test(hay)) {
    return { code: 'tur', label: 'Turc' };
  }
  if (/\b(english|anglais)\b|\(uk\)|\(us\)|\[en\]|\bsky sports|\btnt sports|\bbt sport|\bespn |\btsn |\bsportsnet|\bsupersport/i.test(hay)) {
    return { code: 'eng', label: 'Anglais' };
  }

  for (const raw of rawLangs) {
    const k = raw.trim().toLowerCase();
    const mapped = ISO_TO_GROUPED_LANG[k];
    if (mapped && PRIMARY_LANG_LABELS[mapped]) {
      return { code: mapped, label: PRIMARY_LANG_LABELS[mapped] };
    }
  }

  const grpCode = GROUP_LANG_MAP[groupLabel.toLowerCase()];
  if (grpCode) {
    const mapped = ISO_TO_GROUPED_LANG[grpCode] || 'other';
    return { code: mapped, label: PRIMARY_LANG_LABELS[mapped] ?? 'Autres langues' };
  }

  const cLang = COUNTRY_DEFAULT_LANG[country.toLowerCase()];
  if (cLang) {
    const mapped = ISO_TO_GROUPED_LANG[cLang] || 'other';
    return { code: mapped, label: PRIMARY_LANG_LABELS[mapped] ?? 'Autres langues' };
  }

  return { code: 'other', label: 'Autres langues' };
}

function classifyFootCategory(name: string, groupLabel: string): {
  id: FootCategoryId;
  label: string;
} {
  if (OMNI_SPORT_REGEX.test(name) && !/\b(foot|soccer|calcio|liga|fifa|uefa|premier)\b/i.test(name)) {
    return { id: 'omni_autres', label: 'Auto, Combat, Basket, Tennis & Omni' };
  }
  if (NATIONAL_BROADCAST_REGEX.test(name) && !FOOT_SPECIFIC_REGEX.test(name)) {
    return { id: 'national_sport', label: 'Chaînes Nationales Sport' };
  }
  if (FOOT_SPECIFIC_REGEX.test(name) || groupLabel.toLowerCase() === 'france sport') {
    return { id: 'football_clubs', label: 'Football & Clubs' };
  }
  return { id: 'ligues_direct', label: 'Ligues & Bouquets Sport' };
}

function normalizeDedupKey(name: string, country: string, langCode: string): string {
  const cleaned = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(fhd|uhd|hd|sd|4k|8k|1080p|720p|480p|raw|backup|vip|h265|hevc|alt|feed|stream|live)\b/gi, ' ')
    .replace(/[^a-z0-9+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cKey = (country || langCode || 'int').toLowerCase();
  return `${cKey}::${cleaned}`;
}

function isPlayableStreamUrl(url: string): boolean {
  const u = url.trim();
  if (!u) return false;
  if (!/^https?:\/\//i.test(u)) return false;
  if (/example\.com|localhost|127\.0\.0\.1/i.test(u)) return false;
  return true;
}

async function fetchTextWithTimeout(url: string, ms = 8000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { headers: UA, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJsonWithTimeout<T>(url: string, ms = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, { headers: UA, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function parseM3U(text: string): Array<{ name: string; url: string; group: string; countryHint: string }> {
  const lines = text.split(/\r?\n/);
  const out: Array<{ name: string; url: string; group: string; countryHint: string }> = [];
  let currentName = '';
  let currentGroup = '';
  let currentTvgId = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const idMatch = line.match(/tvg-id="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      currentName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      currentGroup = groupMatch?.[1]?.trim() ?? '';
      currentTvgId = idMatch?.[1]?.trim() ?? '';
    } else if (!line.startsWith('#') && isPlayableStreamUrl(line) && currentName) {
      const dotCountry = currentTvgId.match(/\.([a-z]{2})$/i)?.[1]?.toLowerCase() ?? '';
      out.push({
        name: currentName,
        url: line,
        group: currentGroup,
        countryHint: dotCountry,
      });
      currentName = '';
      currentGroup = '';
      currentTvgId = '';
    }
  }
  return out;
}

async function collectHuhuPortalBundle(): Promise<{
  items: FootChannelItem[];
  rawCount: number;
  online: boolean;
  activeHost: string;
}> {
  let workingHost = '';
  for (const host of HUHU_CATALOG_HOSTS) {
    try {
      const probe = await fetchJsonWithTimeout<HuhuCatalogResponse>(
        `https://${host}/live/catalog/live/channels.json?filter%5Bgroup%5D=France+Sport`,
        4000
      );
      if (Array.isArray(probe.items) && probe.items.length > 0) {
        workingHost = host;
        break;
      }
    } catch {
      // try next connected portal
    }
  }

  if (!workingHost) {
    return { items: [], rawCount: 0, online: false, activeHost: 'Huhu.to' };
  }

  const rawById = new Map<string, HuhuCatalogItem>();
  const batchSize = 14;
  for (let i = 0; i < SPORTS_SEARCH_QUERIES.length; i += batchSize) {
    const batch = SPORTS_SEARCH_QUERIES.slice(i, i + batchSize);
    await Promise.allSettled(
      batch.map(async (q) => {
        const d = await fetchJsonWithTimeout<HuhuCatalogResponse>(
          `https://${workingHost}/live/catalog/live/channels.json?search=${encodeURIComponent(q)}`,
          4500
        );
        for (const it of d.items ?? []) {
          if (it?.id && it?.name && it?.url) rawById.set(it.id, it);
        }
        if (d.nextCursor) {
          const d2 = await fetchJsonWithTimeout<HuhuCatalogResponse>(
            `https://${workingHost}/live/catalog/live/channels.json?search=${encodeURIComponent(q)}&cursor=${encodeURIComponent(d.nextCursor)}`,
            4500
          );
          for (const it of d2.items ?? []) {
            if (it?.id && it?.name && it?.url) rawById.set(it.id, it);
          }
        }
      })
    );
  }

  // Also sweep core country groups for sports/football & national broadcasters
  await Promise.allSettled(
    HUHU_GROUPS.map(async (group) => {
      let cursor = '';
      for (let page = 0; page < 3; page++) {
        const u = `https://${workingHost}/live/catalog/live/channels.json?filter%5Bgroup%5D=${encodeURIComponent(group)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        const d = await fetchJsonWithTimeout<HuhuCatalogResponse>(u, 4500);
        for (const it of d.items ?? []) {
          if (!it?.id || !it?.name || !it?.url) continue;
          if (group === 'France Sport' || SPORT_CHANNEL_REGEX.test(it.name)) {
            rawById.set(it.id, it);
          }
        }
        cursor = d.nextCursor ?? '';
        if (!cursor) break;
      }
    })
  );

  const items: FootChannelItem[] = [];
  for (const it of rawById.values()) {
    const cleanName = it.name.trim();
    const tag = it.tags?.[0] || 'Huhu.to';
    // Keep strictly sports/football/national sports-airing broadcasters
    if (
      tag.toLowerCase() !== 'france sport' &&
      !SPORT_CHANNEL_REGEX.test(cleanName) &&
      !NATIONAL_BROADCAST_REGEX.test(cleanName)
    ) {
      continue;
    }

    const country = inferCountryFromText(cleanName, tag);
    const spoken = resolveSpokenLanguage([], country, cleanName, tag);
    const cat = classifyFootCategory(cleanName, tag);

    items.push({
      nanoid: `huhu_${it.id}`,
      name: cleanName,
      sources: {},
      languages: [spoken.code === 'other' ? 'und' : spoken.code],
      spokenLang: spoken.code,
      spokenLangLabel: spoken.label,
      country,
      isGeoBlocked: false,
      provider: 'huhu',
      portalName: 'Huhu / Kool / Oha / Vavoo',
      huhuPlayUrl: `https://${workingHost}/live/play/${it.id}`,
      groupLabel: tag,
      footCategory: cat.id,
      footCategoryLabel: cat.label,
      mirrorCount: 1,
    });
  }

  return {
    items,
    rawCount: rawById.size,
    online: true,
    activeHost: workingHost,
  };
}

async function collectIptvOrgSports(): Promise<{
  items: FootChannelItem[];
  rawCount: number;
  online: boolean;
}> {
  try {
    const [channels, streams, feeds, sportsM3u] = await Promise.all([
      fetchJsonWithTimeout<IptvOrgChannel[]>('https://iptv-org.github.io/api/channels.json', 9000),
      fetchJsonWithTimeout<IptvOrgStream[]>('https://iptv-org.github.io/api/streams.json', 9000),
      fetchJsonWithTimeout<Array<{ channel?: string; languages?: string[] }>>(
        'https://iptv-org.github.io/api/feeds.json',
        9000
      ).catch(() => []),
      fetchTextWithTimeout('https://iptv-org.github.io/iptv/categories/sports.m3u', 9000).catch(() => ''),
    ]);

    const langsByChannel = new Map<string, string[]>();
    for (const f of feeds) {
      if (!f.channel || !Array.isArray(f.languages) || f.languages.length === 0) continue;
      const existing = langsByChannel.get(f.channel) ?? [];
      for (const l of f.languages) {
        if (l && !existing.includes(l)) existing.push(l);
      }
      langsByChannel.set(f.channel, existing);
    }

    const streamsByChannel = new Map<string, string[]>();
    for (const s of streams) {
      if (!s.channel || !s.url || !isPlayableStreamUrl(s.url)) continue;
      const list = streamsByChannel.get(s.channel) ?? [];
      if (!list.includes(s.url) && list.length < 4) list.push(s.url);
      streamsByChannel.set(s.channel, list);
    }

    const items: FootChannelItem[] = [];
    for (const ch of channels) {
      if (ch.is_nsfw || ch.closed) continue;
      const chStreams = streamsByChannel.get(ch.id);
      if (!chStreams || chStreams.length === 0) continue;

      const isSportsCat = (ch.categories ?? []).includes('sports');
      if (!isSportsCat && !SPORT_CHANNEL_REGEX.test(ch.name)) continue;

      const country = (ch.country || '').toLowerCase() || inferCountryFromText(ch.name);
      const rawLangs = langsByChannel.get(ch.id) ?? [];
      const spoken = resolveSpokenLanguage(rawLangs, country, ch.name, 'iptv-org');
      const cat = classifyFootCategory(ch.name, 'iptv-org');

      items.push({
        nanoid: `iptvorg_${ch.id}`,
        name: ch.name.trim(),
        sources: { streams: chStreams },
        languages: rawLangs.length > 0 ? rawLangs : [spoken.code === 'other' ? 'und' : spoken.code],
        spokenLang: spoken.code,
        spokenLangLabel: spoken.label,
        country,
        isGeoBlocked: false,
        provider: 'famelack',
        portalName: 'iptv-org Sports',
        groupLabel: 'iptv-org',
        footCategory: cat.id,
        footCategoryLabel: cat.label,
        mirrorCount: chStreams.length,
      });
    }

    if (sportsM3u) {
      const parsed = parseM3U(sportsM3u);
      parsed.forEach((entry, idx) => {
        const country = entry.countryHint || inferCountryFromText(entry.name, entry.group);
        const spoken = resolveSpokenLanguage([], country, entry.name, entry.group || 'iptv-org');
        const cat = classifyFootCategory(entry.name, entry.group || 'iptv-org');
        items.push({
          nanoid: `iptvorg_m3u_${idx}_${entry.name.slice(0, 12).replace(/\W+/g, '')}`,
          name: entry.name,
          sources: { streams: [entry.url] },
          languages: [spoken.code === 'other' ? 'und' : spoken.code],
          spokenLang: spoken.code,
          spokenLangLabel: spoken.label,
          country,
          isGeoBlocked: false,
          provider: 'famelack',
          portalName: 'iptv-org Sports',
          groupLabel: entry.group || 'iptv-org',
          footCategory: cat.id,
          footCategoryLabel: cat.label,
          mirrorCount: 1,
        });
      });
    }

    return { items, rawCount: items.length, online: true };
  } catch {
    return { items: [], rawCount: 0, online: false };
  }
}

async function collectFreeTvSports(): Promise<{
  items: FootChannelItem[];
  rawCount: number;
  online: boolean;
}> {
  try {
    const rawM3u = await fetchTextWithTimeout(
      'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8',
      9000
    );
    const parsed = parseM3U(rawM3u);
    const items: FootChannelItem[] = [];

    parsed.forEach((entry, idx) => {
      if (!SPORT_CHANNEL_REGEX.test(entry.name) && !NATIONAL_BROADCAST_REGEX.test(entry.name)) {
        return;
      }
      const country = entry.countryHint || inferCountryFromText(entry.name, entry.group);
      const spoken = resolveSpokenLanguage([], country, entry.name, entry.group || 'Free-TV');
      const cat = classifyFootCategory(entry.name, entry.group || 'Free-TV');

      items.push({
        nanoid: `freetv_${idx}_${entry.name.slice(0, 12).replace(/\W+/g, '')}`,
        name: entry.name,
        sources: { streams: [entry.url] },
        languages: [spoken.code === 'other' ? 'und' : spoken.code],
        spokenLang: spoken.code,
        spokenLangLabel: spoken.label,
        country,
        isGeoBlocked: false,
        provider: 'famelack',
        portalName: 'Free-TV IPTV',
        groupLabel: entry.group || 'Free-TV',
        footCategory: cat.id,
        footCategoryLabel: cat.label,
        mirrorCount: 1,
      });
    });

    return { items, rawCount: items.length, online: true };
  } catch {
    return { items: [], rawCount: 0, online: false };
  }
}

async function collectFamelackSports(): Promise<{
  items: FootChannelItem[];
  rawCount: number;
  online: boolean;
}> {
  try {
    const raw = await fetchJsonWithTimeout<FamelackRawChannel[]>(
      'https://data.famelack.com/tv/categories/sports.json',
      8000
    );
    const items: FootChannelItem[] = [];
    for (const ch of raw) {
      const streams = (ch.sources?.streams ?? []).filter(isPlayableStreamUrl);
      const youtube = (ch.sources?.youtube ?? []).filter((y) => /^https?:\/\//i.test(y));
      if (streams.length === 0 && youtube.length === 0) continue;

      const country = (ch.country || '').toLowerCase() || inferCountryFromText(ch.name);
      const spoken = resolveSpokenLanguage(ch.languages ?? [], country, ch.name, 'Famelack');
      const cat = classifyFootCategory(ch.name, 'Famelack');

      items.push({
        nanoid: ch.nanoid,
        name: ch.name.trim(),
        sources: {
          ...(streams.length > 0 ? { streams } : {}),
          ...(youtube.length > 0 ? { youtube } : {}),
        },
        languages: ch.languages?.length ? ch.languages : [spoken.code === 'other' ? 'und' : spoken.code],
        spokenLang: spoken.code,
        spokenLangLabel: spoken.label,
        country,
        isGeoBlocked: Boolean(ch.isGeoBlocked),
        provider: 'famelack',
        portalName: 'Famelack TV',
        groupLabel: 'Famelack Sport',
        footCategory: cat.id,
        footCategoryLabel: cat.label,
        mirrorCount: streams.length + youtube.length,
      });
    }
    return { items, rawCount: raw.length, online: true };
  } catch {
    return { items: [], rawCount: 0, online: false };
  }
}

async function collectApsattvFastSports(): Promise<{
  items: FootChannelItem[];
  rawCount: number;
  online: boolean;
}> {
  try {
    const [distro, tcl] = await Promise.all([
      fetchTextWithTimeout('https://apsattv.com/distro.m3u', 6500).catch(() => ''),
      fetchTextWithTimeout('https://apsattv.com/tcl.m3u', 6500).catch(() => ''),
    ]);
    const parsed = [...parseM3U(distro), ...parseM3U(tcl)];
    if (parsed.length === 0) return { items: [], rawCount: 0, online: false };

    const items: FootChannelItem[] = [];
    parsed.forEach((entry, idx) => {
      if (!/sport/i.test(entry.group) && !SPORT_CHANNEL_REGEX.test(entry.name)) return;
      const country = entry.countryHint || inferCountryFromText(entry.name, entry.group) || 'us';
      const spoken = resolveSpokenLanguage([], country, entry.name, entry.group || 'FAST TV');
      const cat = classifyFootCategory(entry.name, entry.group || 'FAST TV');

      items.push({
        nanoid: `apsat_${idx}_${entry.name.slice(0, 12).replace(/\W+/g, '')}`,
        name: entry.name,
        sources: { streams: [entry.url] },
        languages: [spoken.code === 'other' ? 'und' : spoken.code],
        spokenLang: spoken.code,
        spokenLangLabel: spoken.label,
        country,
        isGeoBlocked: false,
        provider: 'famelack',
        portalName: 'DistroTV / TCL FAST',
        groupLabel: entry.group || 'FAST Sports',
        footCategory: cat.id,
        footCategoryLabel: cat.label,
        mirrorCount: 1,
      });
    });
    return { items, rawCount: items.length, online: true };
  } catch {
    return { items: [], rawCount: 0, online: false };
  }
}

async function buildFootChannelsPayload(): Promise<FootChannelsPayload> {
  const [huhuRes, iptvOrgRes, freeTvRes, famelackRes, apsatRes] = await Promise.all([
    collectHuhuPortalBundle(),
    collectIptvOrgSports(),
    collectFreeTvSports(),
    collectFamelackSports(),
    collectApsattvFastSports(),
  ]);

  // Order prioritizes direct verified HLS sources (Famelack, iptv-org, Free-TV, Distro) and Huhu/Kool/Oha/Vavoo portal channels
  const allRaw: FootChannelItem[] = [
    ...huhuRes.items,
    ...iptvOrgRes.items,
    ...famelackRes.items,
    ...freeTvRes.items,
    ...apsatRes.items,
  ];

  const mergedMap = new Map<string, FootChannelItem>();
  const portalUniqueSets: Record<string, Set<string>> = {
    huhu_bundle: new Set(),
    iptv_org: new Set(),
    famelack: new Set(),
    free_tv: new Set(),
    apsattv: new Set(),
  };

  const tagPortalUnique = (item: FootChannelItem, key: string) => {
    if (item.portalName.startsWith('Huhu')) portalUniqueSets.huhu_bundle.add(key);
    else if (item.portalName === 'iptv-org Sports') portalUniqueSets.iptv_org.add(key);
    else if (item.portalName === 'Famelack TV') portalUniqueSets.famelack.add(key);
    else if (item.portalName === 'Free-TV IPTV') portalUniqueSets.free_tv.add(key);
    else portalUniqueSets.apsattv.add(key);
  };

  for (const ch of allRaw) {
    const key = normalizeDedupKey(ch.name, ch.country, ch.spokenLang);
    if (!key || key.endsWith('::')) continue;
    tagPortalUnique(ch, key);

    const existing = mergedMap.get(key);
    if (!existing) {
      mergedMap.set(key, {
        ...ch,
        backupHuhuPlayUrls: ch.huhuPlayUrl ? [ch.huhuPlayUrl] : undefined,
      });
      continue;
    }

    // Merge backup streams / playUrls into the existing unique channel card (zero duplicate cards!)
    const mergedStreams = new Set<string>(existing.sources.streams ?? []);
    for (const s of ch.sources.streams ?? []) {
      if (mergedStreams.size < 4) mergedStreams.add(s);
    }
    const mergedYoutube = new Set<string>(existing.sources.youtube ?? []);
    for (const y of ch.sources.youtube ?? []) {
      if (mergedYoutube.size < 2) mergedYoutube.add(y);
    }
    const mergedPlayUrls = new Set<string>(existing.backupHuhuPlayUrls ?? []);
    if (ch.huhuPlayUrl && mergedPlayUrls.size < 4) mergedPlayUrls.add(ch.huhuPlayUrl);

    // Prefer clean HD/FHD name or non-parenthesized name
    const existingCleanliness = /\(\d+\)/.test(existing.name) ? 0 : 10;
    const candidateCleanliness = /\(\d+\)/.test(ch.name) ? 0 : 10;

    mergedMap.set(key, {
      ...existing,
      name: candidateCleanliness > existingCleanliness ? ch.name : existing.name,
      sources: {
        ...(mergedStreams.size > 0 ? { streams: Array.from(mergedStreams) } : {}),
        ...(mergedYoutube.size > 0 ? { youtube: Array.from(mergedYoutube) } : {}),
      },
      huhuPlayUrl: existing.huhuPlayUrl || ch.huhuPlayUrl,
      backupHuhuPlayUrls:
        mergedPlayUrls.size > 0 ? Array.from(mergedPlayUrls) : existing.backupHuhuPlayUrls,
      mirrorCount: existing.mirrorCount + 1,
    });
  }

  // Sort deterministically: Football & Clubs first, then Ligues, then National, then Omni; Français & major langs cleanly ordered
  const catOrder: Record<FootCategoryId, number> = {
    football_clubs: 0,
    ligues_direct: 1,
    national_sport: 2,
    omni_autres: 3,
  };
  const langOrder: Record<string, number> = {
    fra: 0,
    eng: 1,
    spa: 2,
    ara: 3,
    por: 4,
    ita: 5,
    deu: 6,
    tur: 7,
  };

  const uniqueList = Array.from(mergedMap.values()).sort((a, b) => {
    const cDiff = catOrder[a.footCategory] - catOrder[b.footCategory];
    if (cDiff !== 0) return cDiff;
    const la = langOrder[a.spokenLang] ?? 99;
    const lb = langOrder[b.spokenLang] ?? 99;
    if (la !== lb) return la - lb;
    return a.name.localeCompare(b.name, 'fr');
  });

  const langCounter = new Map<string, { code: string; label: string; count: number }>();
  const catCounter = new Map<FootCategoryId, { id: FootCategoryId; label: string; count: number }>();

  for (const ch of uniqueList) {
    const lPrev = langCounter.get(ch.spokenLang);
    if (lPrev) lPrev.count += 1;
    else langCounter.set(ch.spokenLang, { code: ch.spokenLang, label: ch.spokenLangLabel, count: 1 });

    const cPrev = catCounter.get(ch.footCategory);
    if (cPrev) cPrev.count += 1;
    else catCounter.set(ch.footCategory, { id: ch.footCategory, label: ch.footCategoryLabel, count: 1 });
  }

  const byLanguage = Array.from(langCounter.values()).sort((a, b) => b.count - a.count);
  const byCategory = Array.from(catCounter.values()).sort(
    (a, b) => catOrder[a.id] - catOrder[b.id]
  );

  const byPortal: FootPortalSummary[] = [
    {
      id: 'huhu_bundle',
      name: 'Huhu.to · Kool.to · Oha.to · Vavoo.to',
      status: huhuRes.online ? 'online' : 'unavailable',
      rawCount: huhuRes.items.length,
      uniqueCount: portalUniqueSets.huhu_bundle.size,
      note: huhuRes.online
        ? `Portail principal ${huhuRes.activeHost} + 3 miroirs de secours automatiques`
        : 'Portails temporairement inaccessibles',
    },
    {
      id: 'iptv_org',
      name: 'iptv-org Sports',
      status: iptvOrgRes.online ? 'online' : 'unavailable',
      rawCount: iptvOrgRes.rawCount,
      uniqueCount: portalUniqueSets.iptv_org.size,
      note: 'Flux publics mondiaux vérifiés par langue et pays',
    },
    {
      id: 'famelack',
      name: 'Famelack TV Sport',
      status: famelackRes.online ? 'online' : 'unavailable',
      rawCount: famelackRes.items.length,
      uniqueCount: portalUniqueSets.famelack.size,
      note: 'Flux HLS & YouTube Live officiels',
    },
    {
      id: 'free_tv',
      name: 'Free-TV IPTV',
      status: freeTvRes.online ? 'online' : 'unavailable',
      rawCount: freeTvRes.rawCount,
      uniqueCount: portalUniqueSets.free_tv.size,
      note: 'Chaînes nationales & sportives gratuites',
    },
    {
      id: 'apsattv',
      name: 'DistroTV / TCL FAST',
      status: apsatRes.online ? 'online' : 'unavailable',
      rawCount: apsatRes.rawCount,
      uniqueCount: portalUniqueSets.apsattv.size,
      note: 'Chaînes FAST FIFA+, beIN XTRA, NFL, Tennis',
    },
    {
      id: 'ruru_fctv33',
      name: 'ruru.to · FCTV33',
      status: 'unavailable',
      rawCount: 0,
      uniqueCount: 0,
      note: 'ruru.to injoignable côté serveur · FCTV33 en référence externe uniquement',
    },
  ];

  return {
    channels: uniqueList,
    stats: {
      totalUnique: uniqueList.length,
      rawCollected: allRaw.length,
      duplicatesMerged: Math.max(0, allRaw.length - uniqueList.length),
      byLanguage,
      byCategory,
      byPortal,
      collectedAt: Date.now(),
    },
  };
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

  try {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const forceRefresh = urlObj.searchParams.get('refresh') === '1';

    if (!forceRefresh && cachedPayload && cachedPayload.expiresAt > Date.now()) {
      res.statusCode = 200;
      res.end(JSON.stringify(cachedPayload.data));
      return;
    }

    if (!inFlightBuild || forceRefresh) {
      inFlightBuild = buildFootChannelsPayload().finally(() => {
        inFlightBuild = null;
      });
    }

    const data = await inFlightBuild;
    cachedPayload = { data, expiresAt: Date.now() + CACHE_TTL_MS };

    res.statusCode = 200;
    res.end(JSON.stringify(data));
  } catch (err) {
    if (cachedPayload) {
      res.statusCode = 200;
      res.end(JSON.stringify(cachedPayload.data));
      return;
    }
    res.statusCode = 502;
    res.end(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Erreur de collecte des chaînes Foot & Sport',
        channels: [],
        stats: null,
      })
    );
  }
}
