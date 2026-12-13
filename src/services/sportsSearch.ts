import { normalizeSearchText, type FamelackChannel } from '@/src/services/famelackApi';

const STRICT_SPORT_NAME_REGEX =
  /\b(sport|sports|spor|spora|foot|football|fut|futbol|futebol|soccer|calcio|bein|be in|canal\s*\+|dazn|rmc\s*sport|eurosport|equipe|ligue\s*1|sky\s*sport|sky\s*calcio|tnt\s*sport|bt\s*sport|espn|fox\s*sport|fs1|fs2|eleven|arena\s*sport|match\s*tv|match\s*premier|match\s*futbol|gol\s*play|gol\s*tv|laliga|la\s*liga|premier\s*sport|movistar|m\+\s*liga|ziggo\s*sport|nova\s*sport|cosmo\s*sport|polsat\s*sport|ssc|kass|alkass|al\s*kass|supersport|viaplay|setanta|mutv|real\s*madrid|barca|fcb\s*tv|milan\s*tv|inter\s*tv|juventus|juve|fifa|uefa|bundesliga|serie\s*a|sportdigital|sport1|trt\s*spor|a\s*spor|tivibu\s*spor|digisport|digi\s*sport|prima\s*sport|orange\s*sport|sportklub|tsn|sportsnet|tyc|win\s*sport|optus\s*sport|stan\s*sport|diema\s*sport|max\s*sport|s\s*sport|ad\s*sport|dubai\s*sport|sharjah\s*sport|kuwait\s*sport|on\s*time|ontime|arriadia|aryadia|riyadiya|benfica|btv|sporting\s*tv|porto\s*canal|tvp\s*sport|m4\s*sport|ct\s*sport|telefoot|cbc\s*sport|idman|varzesh|nba|nfl|nhl|mlb|ufc|mma|f1|formula|moto|racing|nascar|golf|cricket|willow|rugby|boxing|wwe|fight|tennis|extreme|fuel|red\s*bull|caze|sportv|premiere\s*fc|combate|tudn|teledeporte|rai\s*sport|sportitalia|rds|tva\s*sport|kayo|band\s*sport|fanatiz|star\s*sports|sony\s*ten|sony\s*sports)\b/i;

const GENERIC_TOKENS = new Set([
  'tv', 'hd', 'fhd', 'uhd', 'sd', '4k', '8k', '1080p', '720p', 'live', 'direct',
  'channel', 'chaine', 'ch', 'network', 'raw', 'vip', 'backup', 'alt', 'feed', 'stream',
  'plus', 'extra', 'max', 'one', 'two', 'three', 'fr', 'uk', 'us', 'es', 'it', 'de',
  'pt', 'br', 'ar', 'tr', 'nl', 'pl', 'ro', 'ru', 'sa', 'mena', 'en', 'fra', 'eng',
  'la', 'le', 'les', 'de', 'du', 'el', 'the', 'and',
]);

const SIMILARITY_CLUSTERS: string[][] = [
  // Foot France & Francophonie
  ['bein', 'canal', 'dazn', 'rmc', 'equipe', 'telefoot', 'eurosport', 'ligue'],
  // Foot UK & Afrique anglophone & International
  ['sky', 'tnt', 'bt', 'supersport', 'premier', 'optus', 'setanta', 'viaplay', 'espn', 'fox'],
  // Foot Arabe / MENA
  ['bein', 'ssc', 'alkass', 'kass', 'ad sports', 'dubai', 'arriadia', 'riyadiya', 'ontime', 'on time'],
  // Foot Espagne & Amérique latine
  ['movistar', 'dazn', 'laliga', 'gol', 'teledeporte', 'tudn', 'espn', 'tyc', 'win'],
  // Foot Portugal & Brésil
  ['sport tv', 'sportv', 'eleven', 'dazn', 'caze', 'premiere', 'benfica', 'sporting', 'porto'],
  // Foot Italie
  ['sky', 'dazn', 'rai sport', 'sportitalia', 'inter', 'milan', 'juve'],
  // Foot Allemagne
  ['sky', 'dazn', 'sport1', 'sportdigital', 'magenta'],
  // Foot Europe centrale / Balkans / Turquie
  ['arena', 'sportklub', 'digi', 'orange', 'prima', 'polsat', 'eleven', 'diema', 'max sport', 'match', 'trt spor', 'a spor', 's sport', 'tivibu'],
  // Clubs
  ['real madrid', 'barca', 'mutv', 'liverpool', 'chelsea', 'arsenal', 'city', 'psg', 'bayern', 'juve', 'milan', 'inter', 'benfica'],
  // Sports US / Combat / Moteur / Tennis
  ['espn', 'fox', 'fs1', 'fs2', 'tsn', 'sportsnet', 'nba', 'nfl', 'nhl', 'mlb', 'ufc', 'wwe', 'fight', 'boxing', 'f1', 'moto', 'tennis', 'golf', 'eurosport', 'red bull'],
];

export function isStrictSportsChannel(ch: FamelackChannel): boolean {
  if (ch.groupLabel === 'Famelack Sport' || ch.groupLabel === 'FAST Sports') return true;
  if (ch.portalName === 'iptv-org Sports') return true;
  if (ch.footCategory && ch.footCategory !== 'national_sport') return true;
  return STRICT_SPORT_NAME_REGEX.test(ch.name);
}

function normalizeSportIdentity(name: string): string {
  return normalizeSearchText(name)
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(fhd|uhd|hd|sd|4k|8k|1080p|720p|480p|raw|backup|vip|hevc|h265|alt|feed|stream|live)\b/g, ' ')
    .replace(/[^a-z0-9+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function mergeSportsPools(
  footChannels: FamelackChannel[],
  famelackSports: FamelackChannel[]
): FamelackChannel[] {
  const map = new Map<string, FamelackChannel>();

  const ingest = (ch: FamelackChannel, isFamelackSport: boolean) => {
    if (!isFamelackSport && !isStrictSportsChannel(ch)) return;
    const normName = normalizeSportIdentity(ch.name);
    if (!normName) return;
    const key = `${(ch.country || 'int').toLowerCase()}::${normName}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(
        key,
        isFamelackSport
          ? {
              ...ch,
              groupLabel: ch.groupLabel || 'Famelack Sport',
              footCategory: ch.footCategory || 'ligues_direct',
              footCategoryLabel: ch.footCategoryLabel || 'Ligues & Bouquets Sport',
              portalName: ch.portalName || 'Famelack TV',
            }
          : ch
      );
      return;
    }

    const mergedStreams = Array.from(
      new Set([...(existing.sources.streams ?? []), ...(ch.sources.streams ?? [])])
    ).slice(0, 4);
    const mergedYoutube = Array.from(
      new Set([...(existing.sources.youtube ?? []), ...(ch.sources.youtube ?? [])])
    ).slice(0, 2);

    map.set(key, {
      ...existing,
      logo: existing.logo || ch.logo,
      sources: {
        ...(mergedStreams.length > 0 ? { streams: mergedStreams } : {}),
        ...(mergedYoutube.length > 0 ? { youtube: mergedYoutube } : {}),
      },
      huhuPlayUrl: existing.huhuPlayUrl || ch.huhuPlayUrl,
      mirrorCount: Math.max(existing.mirrorCount ?? 1, (existing.mirrorCount ?? 1) + (isFamelackSport ? 1 : 0)),
    });
  };

  footChannels.forEach((ch) => ingest(ch, false));
  famelackSports.forEach((ch) => ingest(ch, true));

  return Array.from(map.values());
}

function expandQueryText(raw: string): string {
  return normalizeSearchText(raw)
    .replace(/\bbe\s+in\b/g, 'bein')
    .replace(/\bcanal\s*plus\b/g, 'canal+')
    .replace(/\bc\s*\+\b/g, 'canal+')
    .replace(/\bal\s+kass\b/g, 'alkass')
    .replace(/\bon\s+time\b/g, 'ontime')
    .replace(/\bl\s*equipe\b/g, 'equipe');
}

function extractBrandTokens(normalizedName: string): string[] {
  return normalizedName
    .split(/[^a-z0-9+]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t) && !GENERIC_TOKENS.has(t));
}

function findMatchedClusters(text: string): string[] {
  const related = new Set<string>();
  for (const cluster of SIMILARITY_CLUSTERS) {
    const hit = cluster.some((kw) => text.includes(kw));
    if (hit) {
      cluster.forEach((kw) => related.add(kw));
    }
  }
  return Array.from(related);
}

export interface SportsSearchResult {
  direct: FamelackChannel[];
  similar: FamelackChannel[];
}

export function searchSportsChannelsWithSimilar(
  channels: FamelackChannel[],
  rawQuery: string,
  countryNameMap?: Map<string, string>
): SportsSearchResult {
  const expanded = expandQueryText(rawQuery);
  if (!expanded) {
    return { direct: channels, similar: [] };
  }

  const queryTokens = expanded
    .split(/\s+/)
    .filter((t) => t.length >= 1);

  const meaningfulTokens = extractBrandTokens(expanded);

  const directScored: Array<{ ch: FamelackChannel; score: number }> = [];
  const directIds = new Set<string>();

  for (const ch of channels) {
    const normName = expandQueryText(ch.name);
    const normClean = normalizeSportIdentity(ch.name);

    const allTokensMatch =
      queryTokens.length > 0 &&
      queryTokens.every((tok) => normName.includes(tok) || normClean.includes(tok));

    if (allTokensMatch) {
      let score = 50;
      if (normClean === expanded || normName === expanded) score = 120;
      else if (normClean.startsWith(expanded) || normName.startsWith(expanded)) score = 100;
      else if (normName.includes(expanded)) score = 80;
      if (ch.spokenLang === 'fra') score += 8;
      if ((ch.mirrorCount ?? 1) > 1) score += 4;
      directScored.push({ ch, score });
      directIds.add(ch.nanoid);
    }
  }

  directScored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.ch.name.localeCompare(b.ch.name, 'fr');
  });

  const direct = directScored.map((entry) => entry.ch);

  // Build similarity signals from query + top direct matches
  const seedBrandTokens = new Set<string>(meaningfulTokens);
  const seedCategories = new Set<string>();
  const seedLangs = new Set<string>();

  direct.slice(0, 6).forEach((ch) => {
    extractBrandTokens(expandQueryText(ch.name)).forEach((t) => seedBrandTokens.add(t));
    if (ch.footCategory) seedCategories.add(ch.footCategory);
    if (ch.spokenLang && ch.spokenLang !== 'other') seedLangs.add(ch.spokenLang);
  });

  const clusterKeywords = findMatchedClusters(
    [expanded, ...direct.slice(0, 5).map((c) => expandQueryText(c.name))].join(' ')
  );

  const similarScored: Array<{ ch: FamelackChannel; score: number }> = [];

  for (const ch of channels) {
    if (directIds.has(ch.nanoid)) continue;

    const normName = expandQueryText(ch.name);
    const chBrandTokens = extractBrandTokens(normName);
    let simScore = 0;

    // 1. Brand sibling (ex: query "beIN Sports 1" -> "beIN Sports 2", "beIN Sports MAX", "beIN Sports EN")
    for (const tok of seedBrandTokens) {
      if (tok.length >= 3 && (chBrandTokens.includes(tok) || normName.includes(tok))) {
        simScore += tok.length >= 4 ? 45 : 30;
      }
    }

    // 2. Broadcaster equivalence cluster (ex: Canal+ Foot -> RMC Sport, DAZN, beIN Sports)
    for (const kw of clusterKeywords) {
      if (normName.includes(kw)) {
        simScore += 22;
        break;
      }
    }

    // 3. Country match if user included a country hint in sports query
    if (ch.country) {
      const cName = normalizeSearchText(countryNameMap?.get(ch.country.toLowerCase()) || '');
      if (cName && meaningfulTokens.some((t) => t.length >= 3 && cName.includes(t))) {
        simScore += 18;
      }
    }

    // 4. Category + Language reinforcement when already partially related or as fallback
    if (simScore > 0) {
      if (ch.footCategory && seedCategories.has(ch.footCategory)) simScore += 8;
      if (ch.spokenLang && seedLangs.has(ch.spokenLang)) simScore += 6;
      if (ch.spokenLang === 'fra') simScore += 4;
      if ((ch.mirrorCount ?? 1) > 1) simScore += 3;
      similarScored.push({ ch, score: simScore });
    }
  }

  // Fallback: if neither direct nor cluster matched well, suggest top Football & Sport channels matching category/lang or popular feeds
  if (similarScored.length < 6) {
    const already = new Set([...directIds, ...similarScored.map((s) => s.ch.nanoid)]);
    for (const ch of channels) {
      if (already.has(ch.nanoid)) continue;
      if (ch.footCategory === 'football_clubs' || ch.footCategory === 'ligues_direct') {
        const bonus = (ch.spokenLang === 'fra' ? 10 : ch.spokenLang === 'eng' ? 6 : 2) + (ch.mirrorCount ?? 1);
        similarScored.push({ ch, score: bonus });
        if (similarScored.length >= 24) break;
      }
    }
  }

  similarScored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.ch.name.localeCompare(b.ch.name, 'fr');
  });

  return {
    direct,
    similar: similarScored.slice(0, 36).map((entry) => entry.ch),
  };
}
