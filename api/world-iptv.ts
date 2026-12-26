import type { IncomingMessage, ServerResponse } from 'node:http';
import { gzipSync } from 'node:zlib';

export type SpecialCategoryId =
  | 'cinema_series'
  | 'doc_science'
  | 'anime_jeunesse'
  | 'musique_culture'
  | 'fast_exclusif'
  | 'monde_sans_pays';

export interface SpecialIptvChannelItem {
  nanoid: string;
  name: string;
  logo?: string;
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
  specialCategory: SpecialCategoryId;
  specialCategoryLabel: string;
  mirrorCount: number;
}

export interface SpecialIptvPayload {
  channels: SpecialIptvChannelItem[];
  stats: {
    totalUnique: number;
    rawCollected: number;
    duplicatesMerged: number;
    byCategory: Array<{ id: SpecialCategoryId; label: string; count: number }>;
    byLanguage: Array<{ code: string; label: string; count: number }>;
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

interface FamelackRawChannel {
  nanoid: string;
  name: string;
  logo?: string;
  sources?: { streams?: string[]; youtube?: string[] };
  languages?: string[];
  country?: string;
  isGeoBlocked?: boolean;
}

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };
const CACHE_TTL_MS = 15 * 60_000;

let cachedPayload: {
  data: SpecialIptvPayload;
  jsonStr: string;
  gzipped: Buffer;
  expiresAt: number;
} | null = null;
let inFlightBuild: Promise<SpecialIptvPayload> | null = null;

const HUHU_CATALOG_HOSTS = ['huhu.to', 'kool.to', 'oha.to', 'www2.vavoo.to'] as const;

// Requêtes ciblées de chaînes spéciales (cinéma, séries, docs, animés, musique, culture, découverte)
const SPECIAL_HUHU_QUERIES = [
  'cinema', 'cine', 'ocs', 'film', 'movie', 'action', 'serie', 'hbo', 'canal',
  'discovery', 'national', 'nat geo', 'planete', 'history', 'science', 'ushuaia',
  'animaux', 'manga', 'anime', 'cartoon', 'disney', 'nickelodeon', 'gulli',
  'boomerang', 'mtv', 'trace', 'mezzo', 'nrj', 'mcm', 'novelas', 'nollywood',
  'bollywood', 'teva', 'paris premiere', '13eme', 'syfy', 'warner', 'tcm',
  'paramount', 'comedy', 'polar', 'cuisine', 'voyage', 'crime', 'doc', 'arte',
  'euronews', 'africanews', 'tv5', 'france 24', 'cherie', 'tiji', 'piwi',
  'teletoon', 'j-one', 'game one', 'toonami', 'adult swim', 'rakuten', 'pluto',
];

const PURE_SPORT_REGEX =
  /\b(sport|sports|foot|football|futsal|calcio|bein\s*sport|dazn|eurosport|equipe|rmc\s*sport|sky\s*sport|tnt\s*sport|bt\s*sport|espn|fox\s*sport|eleven\s*sport|arena\s*sport|match\s*tv|ssc|alkass|supersport|setanta|mutv|sportdigital|sport1|trt\s*spor|a\s*spor|tivibu|digisport|sportklub|tsn|sportsnet|tyc\s*sport|golf|cricket|rugby|boxing|ufc|mma|f1|moto\s*gp|nba\s*tv|nfl\s*network|nhl|mlb)\b/i;

const NSFW_EXCLUDE_REGEX =
  /\b(xxx|porn|adult|erotic|18\+|penthouse|playboy|hustler|brazzers|redlight|dorcel|vivid|sex)\b/i;

const CINEMA_SERIES_REGEX =
  /\b(cin[eé]|cinema|cin[eé]ma|film|films|movie|movies|ocs|hbo|action|thriller|horror|sci-?fi|syfy|western|tcm|warner|paramount|polar|romance|drama|novelas|telenovela|nollywood|bollywood|serie|series|séries|13[eè]me rue|teva|téva|paris premi[eè]re|box office|hollywood|indie|classic|noir|rakuten|hallmark|amc|fx|fxx|showtime|starz|cinemax|universal)\b/i;

const DOC_SCIENCE_REGEX =
  /\b(doc|docs|documentaire|documentary|discovery|nat\s*geo|national geographic|plan[eè]te|planete|history|histoire|science|ushuaia|animaux|animal|nature|wild|espace|space|nasa|crime|investigat|enqu[eê]te|true crime|curiosity|earth|ocean|wildlife|smithsonian|voyage|travel|trek|auto|motor|moteur|cuisine|cooking|food|taste|hgtv)\b/i;

const ANIME_KIDS_REGEX =
  /\b(anime|anim[eé]|manga|mangas|cartoon|disney|nickelodeon|nick|gulli|boomerang|kids|jeunesse|enfant|children|tiji|piwi|teletoon|télétoon|j-?one|game one|toonami|crunchyroll|toei|animation|family|famille|jr|junior|baby)\b/i;

const MUSIC_CULTURE_REGEX =
  /\b(music|musique|mtv|trace|mezzo|nrj|mcm|vh1|vevo|concert|jazz|classique|classical|hip.?hop|rap|rock|pop|hits|radio|chanson|rfm|m6 music|cstar|arte|culture|fashion|mode|luxe|luxury|art|theater|opera)\b/i;

const MONDE_GLOBAL_REGEX =
  /\b(euronews|africanews|france\s*24|tv5\s*monde|al jazeera|bbc world|cnn|dw\b|nhk world|cgtn|rt\b|bloomberg|cnbc|world|global|international|int'|united nations)\b/i;

const CATEGORY_LABELS: Record<SpecialCategoryId, string> = {
  cinema_series: 'Cinéma & Séries',
  doc_science: 'Docs, Nature & Science',
  anime_jeunesse: 'Animés & Jeunesse',
  musique_culture: 'Musique, Arts & Culture',
  fast_exclusif: 'Bouquets Spéciaux & FAST',
  monde_sans_pays: 'IPTV Monde & Multi-pays',
};

const CATEGORY_ORDER: Record<SpecialCategoryId, number> = {
  cinema_series: 0,
  doc_science: 1,
  anime_jeunesse: 2,
  musique_culture: 3,
  fast_exclusif: 4,
  monde_sans_pays: 5,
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
  jpn: 'Japonais',
  kor: 'Coréen',
  hin: 'Hindi',
  pol: 'Polonais',
  nld: 'Néerlandais',
  rus: 'Russe',
  other: 'Multi / International',
};

const ISO_TO_LANG: Record<string, string> = {
  fra: 'fra', fre: 'fra', fr: 'fra',
  eng: 'eng', en: 'eng',
  spa: 'spa', esl: 'spa', es: 'spa',
  ara: 'ara', ar: 'ara',
  por: 'por', pt: 'por',
  ita: 'ita', it: 'ita',
  deu: 'deu', ger: 'deu', de: 'deu',
  tur: 'tur', tr: 'tur',
  jpn: 'jpn', ja: 'jpn', jp: 'jpn',
  kor: 'kor', ko: 'kor',
  hin: 'hin', hi: 'hin',
  pol: 'pol', pl: 'pol',
  nld: 'nld', dut: 'nld', nl: 'nld',
  rus: 'rus', ru: 'rus',
};

const COUNTRY_DEFAULT_LANG: Record<string, string> = {
  fr: 'fra', be: 'fra', ch: 'fra', bj: 'fra', ci: 'fra', sn: 'fra', cm: 'fra', ml: 'fra', bf: 'fra', cd: 'fra',
  gb: 'eng', uk: 'eng', us: 'eng', ca: 'eng', au: 'eng', ie: 'eng', za: 'eng', ng: 'eng', gh: 'eng',
  es: 'spa', mx: 'spa', ar: 'spa', co: 'spa', cl: 'spa',
  pt: 'por', br: 'por', ao: 'por',
  it: 'ita', de: 'deu', at: 'deu',
  sa: 'ara', ae: 'ara', qa: 'ara', eg: 'ara', ma: 'ara', dz: 'ara', tn: 'ara',
  tr: 'tur', jp: 'jpn', kr: 'kor', in: 'hin', pl: 'pol', nl: 'nld', ru: 'rus',
};

function inferCountryFromText(name: string, group?: string): string {
  const prefixMatch = name.trim().match(/^([A-Z]{2,3})\s*[:|\-]/);
  if (prefixMatch?.[1]) {
    const p = prefixMatch[1].toLowerCase();
    const prefixMap: Record<string, string> = {
      fr: 'fr', fra: 'fr', be: 'fr', ch: 'fr',
      uk: 'gb', gb: 'gb', en: 'gb', eng: 'gb', us: 'us', usa: 'us', ca: 'ca', au: 'au',
      es: 'es', esp: 'es', mx: 'mx', ar: 'ar',
      pt: 'pt', por: 'pt', br: 'br', bra: 'br',
      it: 'it', ita: 'it', de: 'de', deu: 'de', ger: 'de',
      tr: 'tr', tur: 'tr', sa: 'sa', ae: 'ae', ma: 'ma', dz: 'dz', tn: 'tn', ara: 'sa',
      pl: 'pl', nl: 'nl', ru: 'ru', jp: 'jp', kr: 'kr', in: 'in',
    };
    if (prefixMap[p]) return prefixMap[p];
  }
  const g = (group || '').toLowerCase();
  if (g.includes('france')) return 'fr';
  if (g.includes('united kingdom') || g === 'uk') return 'gb';
  if (g.includes('spain')) return 'es';
  if (g.includes('italy')) return 'it';
  if (g.includes('germany')) return 'de';
  if (g.includes('portugal')) return 'pt';
  if (g.includes('arab')) return 'sa';
  if (g.includes('turkey')) return 'tr';
  if (/\b(FR|FRA|OCS|CIN[EÉ]\+|CANAL\+|GULLI|USHUAIA|PLAN[EÈ]TE|T[EÉ]VA|PARIS PREMI[EÈ]RE|M6 MUSIC)\b|\(FR\)|\[FR\]/i.test(name)) {
    return 'fr';
  }
  return '';
}

function resolveSpokenLanguage(
  rawLangs: string[],
  country: string,
  name: string,
  groupLabel: string
): { code: string; label: string } {
  const hay = ` ${name} ${groupLabel} `.toLowerCase();
  if (/\b(french|français|francais|vf)\b|\(fr\)|\[fr\]|\b(ocs|cin[eé]\+|gulli|ushuaia|plan[eè]te\+|t[eé]va|paris premi[eè]re|mangas|j-one|game one)\b/i.test(hay)) {
    return { code: 'fra', label: 'Français' };
  }
  if (/\b(arabic|arabe|mena)\b|\(ar\)|\[ar\]/i.test(hay)) {
    return { code: 'ara', label: 'Arabe' };
  }
  if (/\b(spanish|espagnol|castellano|latino|telenovela)\b|\(es\)|\[es\]/i.test(hay)) {
    return { code: 'spa', label: 'Espagnol' };
  }
  if (/\b(portuguese|portugais|brasil)\b|\(pt\)|\(br\)|\[pt\]|\[br\]/i.test(hay)) {
    return { code: 'por', label: 'Portugais' };
  }
  if (/\b(italian|italien)\b|\(it\)|\[it\]/i.test(hay)) {
    return { code: 'ita', label: 'Italien' };
  }
  if (/\b(german|allemand|deutsch)\b|\(de\)|\[de\]/i.test(hay)) {
    return { code: 'deu', label: 'Allemand' };
  }
  if (/\b(turkish|turc)\b|\(tr\)|\[tr\]/i.test(hay)) {
    return { code: 'tur', label: 'Turc' };
  }

  for (const raw of rawLangs) {
    const mapped = ISO_TO_LANG[raw.trim().toLowerCase()];
    if (mapped && PRIMARY_LANG_LABELS[mapped]) {
      return { code: mapped, label: PRIMARY_LANG_LABELS[mapped] };
    }
  }

  const cLang = COUNTRY_DEFAULT_LANG[country.toLowerCase()];
  if (cLang && PRIMARY_LANG_LABELS[cLang]) {
    return { code: cLang, label: PRIMARY_LANG_LABELS[cLang] };
  }

  if (/\b(rakuten|lg|distro|tcl|xiaomi|plex|pluto|cinema|movie|film|action|doc|music|kids|anime)\b/i.test(hay)) {
    return { code: 'eng', label: 'Anglais' };
  }

  return { code: 'other', label: 'Multi / International' };
}

function classifySpecialCategory(
  name: string,
  group: string,
  portalHint: string,
  country: string,
  defaultCat?: SpecialCategoryId
): SpecialCategoryId {
  const hay = `${name} ${group}`;
  if (MONDE_GLOBAL_REGEX.test(hay)) return 'monde_sans_pays';
  if (ANIME_KIDS_REGEX.test(hay)) return 'anime_jeunesse';
  if (DOC_SCIENCE_REGEX.test(hay)) return 'doc_science';
  if (CINEMA_SERIES_REGEX.test(hay)) return 'cinema_series';
  if (MUSIC_CULTURE_REGEX.test(hay)) return 'musique_culture';
  if (portalHint.includes('FAST')) return 'fast_exclusif';
  if (!country) return 'monde_sans_pays';
  return defaultCat || 'fast_exclusif';
}

function isPlayableStreamUrl(url: string): boolean {
  const u = url.trim();
  if (!u || !/^https?:\/\//i.test(u)) return false;
  if (/example\.com|localhost|127\.0\.0\.1/i.test(u)) return false;
  return true;
}

function normalizeDedupKey(name: string, langCode: string): string {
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
  return `${langCode || 'int'}::${cleaned}`;
}

async function fetchTextWithTimeout(url: string, ms = 7500): Promise<string> {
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

async function fetchJsonWithTimeout<T>(url: string, ms = 7500): Promise<T> {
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

interface ParsedM3uEntry {
  name: string;
  url: string;
  group: string;
  countryHint: string;
  logo?: string;
}

const COUNTRY_NAME_TO_CODE: Map<string, string> = (() => {
  const map = new Map<string, string>();
  const enDisplay =
    typeof Intl !== 'undefined' && 'DisplayNames' in Intl
      ? new Intl.DisplayNames(['en'], { type: 'region' })
      : null;
  if (enDisplay) {
    for (let a = 65; a <= 90; a++) {
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        try {
          const name = enDisplay.of(code);
          if (name && name !== code) {
            map.set(name.toLowerCase(), code.toLowerCase());
          }
        } catch {
          // ignore
        }
      }
    }
  }
  const extra: Record<string, string> = {
    'ivory coast': 'ci',
    "cote d'ivoire": 'ci',
    'côte d’ivoire': 'ci',
    'czech republic': 'cz',
    czechia: 'cz',
    'united kingdom': 'gb',
    uk: 'gb',
    'united states': 'us',
    usa: 'us',
    russia: 'ru',
    'south korea': 'kr',
    'north korea': 'kp',
    taiwan: 'tw',
    iran: 'ir',
    turkey: 'tr',
    türkiye: 'tr',
    turkiye: 'tr',
    palestine: 'ps',
    'democratic republic of the congo': 'cd',
    'dr congo': 'cd',
    'republic of the congo': 'cg',
    'bosnia and herzegovina': 'ba',
    'north macedonia': 'mk',
    'cape verde': 'cv',
    eswatini: 'sz',
    myanmar: 'mm',
    laos: 'la',
    brunei: 'bn',
    syria: 'sy',
    venezuela: 've',
    bolivia: 'bo',
    tanzania: 'tz',
    vietnam: 'vn',
    moldova: 'md',
    kosovo: 'xk',
  };
  for (const [k, v] of Object.entries(extra)) {
    map.set(k, v);
  }
  return map;
})();

function resolveCountryFromGroup(group: string): string {
  const g = group.trim().toLowerCase();
  if (!g || g === 'undefined' || g === 'international') return '';
  const direct = COUNTRY_NAME_TO_CODE.get(g);
  if (direct) return direct;
  const cleaned = g.replace(/\s*\([^)]*\)\s*/g, '').trim();
  return COUNTRY_NAME_TO_CODE.get(cleaned) ?? '';
}

function parseM3U(text: string): ParsedM3uEntry[] {
  const lines = text.split(/\r?\n/);
  const out: ParsedM3uEntry[] = [];
  let currentName = '';
  let currentGroup = '';
  let currentTvgId = '';
  let currentLogo = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF:')) {
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const idMatch = line.match(/tvg-id="([^"]*)"/i);
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      currentName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      currentGroup = groupMatch?.[1]?.trim() ?? '';
      currentTvgId = idMatch?.[1]?.trim() ?? '';
      currentLogo = logoMatch?.[1]?.trim() ?? '';
    } else if (!line.startsWith('#') && isPlayableStreamUrl(line) && currentName) {
      const dotCountry = currentTvgId.match(/\.([a-z]{2})(?:@|$)/i)?.[1]?.toLowerCase() ?? '';
      out.push({
        name: currentName,
        url: line,
        group: currentGroup,
        countryHint: dotCountry,
        ...(currentLogo && /^https?:\/\//i.test(currentLogo) ? { logo: currentLogo } : {}),
      });
      currentName = '';
      currentGroup = '';
      currentTvgId = '';
      currentLogo = '';
    }
  }
  return out;
}

async function collectHuhuSpecials(): Promise<SpecialIptvChannelItem[]> {
  let workingHost = '';
  for (const host of HUHU_CATALOG_HOSTS) {
    try {
      const probe = await fetchJsonWithTimeout<HuhuCatalogResponse>(
        `https://${host}/live/catalog/live/channels.json?search=cinema`,
        4000
      );
      if (Array.isArray(probe.items) && probe.items.length > 0) {
        workingHost = host;
        break;
      }
    } catch {
      // try next portal mirror
    }
  }
  if (!workingHost) return [];

  const rawById = new Map<string, HuhuCatalogItem>();
  const batchSize = 14;
  for (let i = 0; i < SPECIAL_HUHU_QUERIES.length; i += batchSize) {
    const batch = SPECIAL_HUHU_QUERIES.slice(i, i + batchSize);
    await Promise.allSettled(
      batch.map(async (q) => {
        const d = await fetchJsonWithTimeout<HuhuCatalogResponse>(
          `https://${workingHost}/live/catalog/live/channels.json?search=${encodeURIComponent(q)}`,
          4200
        );
        for (const it of d.items ?? []) {
          if (it?.id && it?.name && it?.url) rawById.set(it.id, it);
        }
      })
    );
  }

  const items: SpecialIptvChannelItem[] = [];
  for (const it of rawById.values()) {
    const cleanName = it.name.trim();
    const tag = it.tags?.[0] || 'IPTV Spécial';
    if (NSFW_EXCLUDE_REGEX.test(cleanName) || NSFW_EXCLUDE_REGEX.test(tag)) continue;
    if (PURE_SPORT_REGEX.test(cleanName) && !CINEMA_SERIES_REGEX.test(cleanName)) continue;

    const country = inferCountryFromText(cleanName, tag);
    const spoken = resolveSpokenLanguage([], country, cleanName, tag);
    const cat = classifySpecialCategory(cleanName, tag, 'Huhu', country, 'cinema_series');

    items.push({
      nanoid: `sp_huhu_${it.id}`,
      name: cleanName,
      sources: {},
      languages: [spoken.code === 'other' ? 'und' : spoken.code],
      spokenLang: spoken.code,
      spokenLangLabel: spoken.label,
      country,
      isGeoBlocked: false,
      provider: 'huhu',
      portalName: 'Bouquet IPTV Spécial',
      huhuPlayUrl: `https://${workingHost}/live/play/${it.id}`,
      groupLabel: tag,
      specialCategory: cat,
      specialCategoryLabel: CATEGORY_LABELS[cat],
      mirrorCount: 1,
    });
  }

  return items;
}

async function collectFamelackSpecials(): Promise<SpecialIptvChannelItem[]> {
  const categorySpecs: Array<{ slug: string; defaultCat: SpecialCategoryId }> = [
    { slug: 'movies', defaultCat: 'cinema_series' },
    { slug: 'series', defaultCat: 'cinema_series' },
    { slug: 'comedy', defaultCat: 'cinema_series' },
    { slug: 'documentary', defaultCat: 'doc_science' },
    { slug: 'science', defaultCat: 'doc_science' },
    { slug: 'travel', defaultCat: 'doc_science' },
    { slug: 'animation', defaultCat: 'anime_jeunesse' },
    { slug: 'kids', defaultCat: 'anime_jeunesse' },
    { slug: 'music', defaultCat: 'musique_culture' },
    { slug: 'culture', defaultCat: 'musique_culture' },
  ];

  const results = await Promise.allSettled(
    categorySpecs.map(async (spec) => {
      const list = await fetchJsonWithTimeout<FamelackRawChannel[]>(
        `https://data.famelack.com/tv/categories/${spec.slug}.json`,
        6500
      );
      return { spec, list };
    })
  );

  const items: SpecialIptvChannelItem[] = [];
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    const { spec, list } = r.value;
    for (const ch of list) {
      if (!ch?.nanoid || !ch?.name) continue;
      if (NSFW_EXCLUDE_REGEX.test(ch.name)) continue;
      const streams = (ch.sources?.streams ?? []).filter(isPlayableStreamUrl);
      const youtube = (ch.sources?.youtube ?? []).filter((y) => /^https?:\/\//i.test(y));
      if (streams.length === 0 && youtube.length === 0) continue;

      const country = (ch.country || '').toLowerCase();
      const spoken = resolveSpokenLanguage(ch.languages ?? [], country, ch.name, spec.slug);
      const cat = classifySpecialCategory(ch.name, spec.slug, 'Famelack', country, spec.defaultCat);

      items.push({
        nanoid: ch.nanoid,
        name: ch.name.trim(),
        ...(ch.logo ? { logo: ch.logo } : {}),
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
        portalName: 'Famelack Thématique',
        groupLabel: CATEGORY_LABELS[cat],
        specialCategory: cat,
        specialCategoryLabel: CATEGORY_LABELS[cat],
        mirrorCount: streams.length + youtube.length,
      });
    }
  }
  return items;
}

async function collectIptvOrgThematics(): Promise<SpecialIptvChannelItem[]> {
  const playlists: Array<{ url: string; defaultCat: SpecialCategoryId; label: string }> = [
    { url: 'https://iptv-org.github.io/iptv/categories/movies.m3u', defaultCat: 'cinema_series', label: 'Cinéma' },
    { url: 'https://iptv-org.github.io/iptv/categories/series.m3u', defaultCat: 'cinema_series', label: 'Séries' },
    { url: 'https://iptv-org.github.io/iptv/categories/classic.m3u', defaultCat: 'cinema_series', label: 'Classiques' },
    { url: 'https://iptv-org.github.io/iptv/categories/comedy.m3u', defaultCat: 'cinema_series', label: 'Comédie' },
    { url: 'https://iptv-org.github.io/iptv/categories/documentary.m3u', defaultCat: 'doc_science', label: 'Documentaires' },
    { url: 'https://iptv-org.github.io/iptv/categories/science.m3u', defaultCat: 'doc_science', label: 'Science' },
    { url: 'https://iptv-org.github.io/iptv/categories/travel.m3u', defaultCat: 'doc_science', label: 'Voyage' },
    { url: 'https://iptv-org.github.io/iptv/categories/cooking.m3u', defaultCat: 'doc_science', label: 'Cuisine' },
    { url: 'https://iptv-org.github.io/iptv/categories/animation.m3u', defaultCat: 'anime_jeunesse', label: 'Animation' },
    { url: 'https://iptv-org.github.io/iptv/categories/kids.m3u', defaultCat: 'anime_jeunesse', label: 'Jeunesse' },
    { url: 'https://iptv-org.github.io/iptv/categories/music.m3u', defaultCat: 'musique_culture', label: 'Musique' },
    { url: 'https://iptv-org.github.io/iptv/categories/culture.m3u', defaultCat: 'musique_culture', label: 'Culture' },
    { url: 'https://iptv-org.github.io/iptv/categories/lifestyle.m3u', defaultCat: 'musique_culture', label: 'Art de vivre' },
    { url: 'https://iptv-org.github.io/iptv/categories/auto.m3u', defaultCat: 'fast_exclusif', label: 'Auto & Moteurs' },
  ];

  const settled = await Promise.allSettled(
    playlists.map(async (pl) => {
      const txt = await fetchTextWithTimeout(pl.url, 7000);
      return { pl, entries: parseM3U(txt) };
    })
  );

  const items: SpecialIptvChannelItem[] = [];
  for (const r of settled) {
    if (r.status !== 'fulfilled') continue;
    const { pl, entries } = r.value;
    entries.forEach((entry, idx) => {
      if (NSFW_EXCLUDE_REGEX.test(entry.name) || NSFW_EXCLUDE_REGEX.test(entry.group)) return;
      if (PURE_SPORT_REGEX.test(entry.name)) return;

      const country = entry.countryHint || inferCountryFromText(entry.name, entry.group);
      const spoken = resolveSpokenLanguage([], country, entry.name, entry.group || pl.label);
      const cat = classifySpecialCategory(entry.name, entry.group || pl.label, 'iptv-org', country, pl.defaultCat);

      items.push({
        nanoid: `sp_iptvorg_${pl.defaultCat}_${idx}_${entry.name.slice(0, 10).replace(/\W+/g, '')}`,
        name: entry.name,
        ...(entry.logo ? { logo: entry.logo } : {}),
        sources: { streams: [entry.url] },
        languages: [spoken.code === 'other' ? 'und' : spoken.code],
        spokenLang: spoken.code,
        spokenLangLabel: spoken.label,
        country,
        isGeoBlocked: false,
        provider: 'famelack',
        portalName: `IPTV Monde · ${pl.label}`,
        groupLabel: entry.group || pl.label,
        specialCategory: cat,
        specialCategoryLabel: CATEGORY_LABELS[cat],
        mirrorCount: 1,
      });
    });
  }
  return items;
}

async function collectFastGlobalBouquets(): Promise<SpecialIptvChannelItem[]> {
  const feeds: Array<{ url: string; portal: string }> = [
    { url: 'https://apsattv.com/distro.m3u', portal: 'DistroTV FAST' },
    { url: 'https://apsattv.com/lg.m3u', portal: 'LG Channels FAST' },
    { url: 'https://apsattv.com/tcl.m3u', portal: 'TCL Channel FAST' },
    { url: 'https://apsattv.com/xiaomi.m3u', portal: 'Xiaomi TV+ FAST' },
  ];

  const settled = await Promise.allSettled(
    feeds.map(async (f) => {
      const txt = await fetchTextWithTimeout(f.url, 7000);
      return { f, entries: parseM3U(txt) };
    })
  );

  const items: SpecialIptvChannelItem[] = [];
  for (const r of settled) {
    if (r.status !== 'fulfilled') continue;
    const { f, entries } = r.value;
    entries.forEach((entry, idx) => {
      if (NSFW_EXCLUDE_REGEX.test(entry.name) || NSFW_EXCLUDE_REGEX.test(entry.group)) return;
      if (PURE_SPORT_REGEX.test(entry.name) || /\bsport/i.test(entry.group)) return;

      const country = entry.countryHint || inferCountryFromText(entry.name, entry.group);
      const spoken = resolveSpokenLanguage([], country, entry.name, entry.group || f.portal);
      const cat = classifySpecialCategory(entry.name, entry.group || f.portal, 'FAST', country, 'fast_exclusif');

      items.push({
        nanoid: `sp_fast_${f.portal.slice(0, 4).toLowerCase()}_${idx}_${entry.name.slice(0, 10).replace(/\W+/g, '')}`,
        name: entry.name,
        ...(entry.logo ? { logo: entry.logo } : {}),
        sources: { streams: [entry.url] },
        languages: [spoken.code === 'other' ? 'und' : spoken.code],
        spokenLang: spoken.code,
        spokenLangLabel: spoken.label,
        country,
        isGeoBlocked: false,
        provider: 'famelack',
        portalName: f.portal,
        groupLabel: entry.group || f.portal,
        specialCategory: cat,
        specialCategoryLabel: CATEGORY_LABELS[cat],
        mirrorCount: 1,
      });
    });
  }
  return items;
}

async function collectIptvOrgCountryIndex(): Promise<SpecialIptvChannelItem[]> {
  try {
    const txt = await fetchTextWithTimeout(
      'https://iptv-org.github.io/iptv/index.country.m3u',
      12_000
    );
    const entries = parseM3U(txt);
    const items: SpecialIptvChannelItem[] = [];

    entries.forEach((entry, idx) => {
      if (NSFW_EXCLUDE_REGEX.test(entry.name) || NSFW_EXCLUDE_REGEX.test(entry.group)) return;
      const country =
        resolveCountryFromGroup(entry.group) ||
        entry.countryHint ||
        inferCountryFromText(entry.name, entry.group);
      const spoken = resolveSpokenLanguage([], country, entry.name, entry.group || 'IPTV Monde');
      const cat = classifySpecialCategory(
        entry.name,
        entry.group || 'IPTV Monde',
        'iptv-org-index',
        country,
        'monde_sans_pays'
      );

      items.push({
        nanoid: `sp_idx_${idx}_${entry.name.slice(0, 10).replace(/\W+/g, '')}`,
        name: entry.name,
        ...(entry.logo ? { logo: entry.logo } : {}),
        sources: { streams: [entry.url] },
        languages: [spoken.code === 'other' ? 'und' : spoken.code],
        spokenLang: spoken.code,
        spokenLangLabel: spoken.label,
        country,
        isGeoBlocked: /\[geo-blocked\]/i.test(entry.name),
        provider: 'famelack',
        portalName: 'iptv-org Monde',
        groupLabel: entry.group || 'IPTV Monde',
        specialCategory: cat,
        specialCategoryLabel: CATEGORY_LABELS[cat],
        mirrorCount: 1,
      });
    });

    return items;
  } catch {
    return [];
  }
}

async function buildWorldIptvPayload(): Promise<SpecialIptvPayload> {
  const [huhuItems, famelackItems, iptvOrgItems, fastItems, countryIndexItems] = await Promise.all([
    collectHuhuSpecials(),
    collectFamelackSpecials(),
    collectIptvOrgThematics(),
    collectFastGlobalBouquets(),
    collectIptvOrgCountryIndex(),
  ]);

  const allRaw: SpecialIptvChannelItem[] = [
    ...huhuItems,
    ...famelackItems,
    ...iptvOrgItems,
    ...fastItems,
    ...countryIndexItems,
  ];

  const mergedMap = new Map<string, SpecialIptvChannelItem>();

  for (const ch of allRaw) {
    const key = normalizeDedupKey(ch.name, ch.spokenLang);
    if (!key || key.endsWith('::')) continue;

    const existing = mergedMap.get(key);
    if (!existing) {
      mergedMap.set(key, {
        ...ch,
        backupHuhuPlayUrls: ch.huhuPlayUrl ? [ch.huhuPlayUrl] : undefined,
      });
      continue;
    }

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

    mergedMap.set(key, {
      ...existing,
      logo: existing.logo || ch.logo,
      country: existing.country || ch.country,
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

  const langPriority: Record<string, number> = {
    fra: 0,
    eng: 1,
    spa: 2,
    ara: 3,
    por: 4,
    ita: 5,
    deu: 6,
    tur: 7,
    other: 8,
  };

  const uniqueList = Array.from(mergedMap.values()).sort((a, b) => {
    const la = langPriority[a.spokenLang] ?? 99;
    const lb = langPriority[b.spokenLang] ?? 99;
    if (la !== lb) return la - lb;
    const ca = CATEGORY_ORDER[a.specialCategory];
    const cb = CATEGORY_ORDER[b.specialCategory];
    if (ca !== cb) return ca - cb;
    return a.name.localeCompare(b.name, 'fr');
  });

  const catCounter = new Map<SpecialCategoryId, number>();
  const langCounter = new Map<string, { code: string; label: string; count: number }>();

  for (const ch of uniqueList) {
    catCounter.set(ch.specialCategory, (catCounter.get(ch.specialCategory) ?? 0) + 1);
    const prevL = langCounter.get(ch.spokenLang);
    if (prevL) prevL.count += 1;
    else langCounter.set(ch.spokenLang, { code: ch.spokenLang, label: ch.spokenLangLabel, count: 1 });
  }

  const byCategory = (Object.keys(CATEGORY_LABELS) as SpecialCategoryId[])
    .map((id) => ({
      id,
      label: CATEGORY_LABELS[id],
      count: catCounter.get(id) ?? 0,
    }))
    .filter((c) => c.count > 0)
    .sort((a, b) => CATEGORY_ORDER[a.id] - CATEGORY_ORDER[b.id]);

  const byLanguage = Array.from(langCounter.values()).sort((a, b) => b.count - a.count);

  return {
    channels: uniqueList,
    stats: {
      totalUnique: uniqueList.length,
      rawCollected: allRaw.length,
      duplicatesMerged: Math.max(0, allRaw.length - uniqueList.length),
      byCategory,
      byLanguage,
      collectedAt: Date.now(),
    },
  };
}

function sendCachedOrBuilt(
  req: IncomingMessage,
  res: ServerResponse,
  entry: { jsonStr: string; gzipped: Buffer }
) {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  res.statusCode = 200;
  if (acceptEncoding.includes('gzip')) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.end(entry.gzipped);
  } else {
    res.end(entry.jsonStr);
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');

  try {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const forceRefresh = urlObj.searchParams.get('refresh') === '1';

    if (!forceRefresh && cachedPayload && cachedPayload.expiresAt > Date.now()) {
      sendCachedOrBuilt(req, res, cachedPayload);
      return;
    }

    if (!inFlightBuild || forceRefresh) {
      inFlightBuild = buildWorldIptvPayload().finally(() => {
        inFlightBuild = null;
      });
    }

    const data = await inFlightBuild;
    const jsonStr = JSON.stringify(data);
    const gzipped = gzipSync(Buffer.from(jsonStr, 'utf-8'));
    cachedPayload = { data, jsonStr, gzipped, expiresAt: Date.now() + CACHE_TTL_MS };

    sendCachedOrBuilt(req, res, cachedPayload);
  } catch (err) {
    if (cachedPayload) {
      sendCachedOrBuilt(req, res, cachedPayload);
      return;
    }
    res.statusCode = 502;
    res.end(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Erreur de collecte IPTV Monde & Spéciales',
        channels: [],
        stats: null,
      })
    );
  }
}
