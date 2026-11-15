import type { FamelackChannel } from '@/src/services/famelackApi';
import type { ChannelHealth, CollectedMatch, SportCategory } from '@/src/types/tv';

const MAJOR_LEAGUE_PATTERNS: Array<{ re: RegExp; rank: number }> = [
  { re: /champions league|ligue des champions/i, rank: 1 },
  { re: /europa league|conference league/i, rank: 2 },
  { re: /nations league|world cup|coupe du monde|euro\b|can\b|africa cup|qualif/i, rank: 3 },
  { re: /\bligue 1\b/i, rank: 4 },
  { re: /\bpremier league\b/i, rank: 5 },
  { re: /\bla liga\b|\blaliga\b/i, rank: 6 },
  { re: /\bserie a\b/i, rank: 7 },
  { re: /\bbundesliga\b/i, rank: 8 },
  { re: /\bligue 2\b|\bchampionship\b/i, rank: 9 },
  { re: /\bnba\b/i, rank: 10 },
  { re: /\beuroleague\b|\bbetclic\b/i, rank: 11 },
  { re: /\batp\b|\bwta\b|\bgrand slam\b|\broland\b|\bwimbledon\b/i, rank: 12 },
  { re: /\bformula 1\b|\bf1\b|\bmotogp\b/i, rank: 13 },
  { re: /\bnhl\b|\bnfl\b|\btop 14\b|\bsix nations\b/i, rank: 14 },
];

export function getLeagueRank(league: string, sport: SportCategory): number {
  for (const p of MAJOR_LEAGUE_PATTERNS) {
    if (p.re.test(league)) return p.rank;
  }
  const sportBase: Record<SportCategory, number> = {
    Football: 20,
    Basketball: 30,
    Tennis: 40,
    Autres: 50,
  };
  return sportBase[sport] ?? 60;
}

export function sortMatchesStrictly(matches: CollectedMatch[]): CollectedMatch[] {
  return [...matches].sort((a, b) => {
    const rankDiff = getLeagueRank(a.league, a.sport) - getLeagueRank(b.league, b.sport);
    if (rankDiff !== 0) return rankDiff;

    const leagueDiff = a.league.localeCompare(b.league, 'fr');
    if (leagueDiff !== 0) return leagueDiff;

    if (a.startTimeMs !== b.startTimeMs) return a.startTimeMs - b.startTimeMs;
    return a.homeTeam.localeCompare(b.homeTeam, 'fr');
  });
}

export interface LeagueGroup {
  league: string;
  sport: SportCategory;
  matches: CollectedMatch[];
}

export function groupMatchesByLeague(matches: CollectedMatch[]): LeagueGroup[] {
  const ordered = sortMatchesStrictly(matches);
  const groups = new Map<string, LeagueGroup>();

  for (const m of ordered) {
    const key = `${m.sport}::${m.league}`;
    let g = groups.get(key);
    if (!g) {
      g = { league: m.league, sport: m.sport, matches: [] };
      groups.set(key, g);
    }
    g.matches.push(m);
  }

  return Array.from(groups.values());
}

const SPORT_CHANNEL_REGEX =
  /sport|bein|dazn|canal|rmc|eurosport|equipe|ligue|sky|tnt|movistar|arena|eleven|espn|nba|nfl|nhl|fox|gol|ziggo|viaplay|match tv|ssc|abu dhabi|al kass|setanta|tsn/i;

function leagueBroadcasterKeywords(match: CollectedMatch): string[] {
  const lg = match.league.toLowerCase();
  const keys: string[] = [];

  if (match.broadcasterHint) {
    keys.push(
      ...match.broadcasterHint
        .toLowerCase()
        .split(/[/,&+]+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2)
    );
  }

  if (/ligue 1|ligue 2|coupe de france/i.test(lg)) {
    keys.push('dazn', 'ligue', 'bein', 'canal');
  } else if (/champions|europa|conference|uefa/i.test(lg)) {
    keys.push('canal', 'bein', 'rts', 'tnt', 'rmc');
  } else if (/premier league|fa cup|carabao|england|efl/i.test(lg)) {
    keys.push('canal', 'sky sports', 'sky', 'tnt', 'bein');
  } else if (/laliga|la liga|copa del rey|spain|espana/i.test(lg)) {
    keys.push('bein', 'dazn', 'movistar', 'laliga');
  } else if (/serie a|coppa italia|italy/i.test(lg)) {
    keys.push('dazn', 'sky', 'italia', 'bein');
  } else if (/bundesliga|dfb|germany/i.test(lg)) {
    keys.push('bein', 'sky', 'dazn', 'bundesliga');
  } else if (/world cup|euro\b|nations|friendly|qualif|africa|can\b|international/i.test(lg)) {
    keys.push('tf1', 'france 2', 'france 3', 'm6', 'lequipe', 'equipe', 'bein', 'rai', 'rtve');
  } else if (match.sport === 'Basketball' || /nba|ncaa|euroleague/i.test(lg)) {
    keys.push('bein', 'nba', 'espn', 'tnt', 'skweek');
  } else if (match.sport === 'Tennis' || /atp|wta/i.test(lg)) {
    keys.push('eurosport', 'bein', 'tennis');
  } else if (/nhl|hockey/i.test(lg)) {
    keys.push('bein', 'nhl', 'espn');
  } else if (/nfl|football americain/i.test(lg)) {
    keys.push('bein', 'nfl', 'espn', 'lequipe', 'm6');
  } else if (/f1|formula|moto/i.test(lg)) {
    keys.push('canal', 'sky', 'f1');
  } else {
    keys.push('bein', 'canal', 'dazn', 'rmc', 'eurosport', 'espn', 'sky');
  }

  return Array.from(new Set(keys));
}

export function getChannelsForMatch(
  match: CollectedMatch,
  allChannels: FamelackChannel[],
  healthMap: Record<string, ChannelHealth>,
  limit = 12
): FamelackChannel[] {
  const keywords = leagueBroadcasterKeywords(match);
  const hint = (match.broadcasterHint || '').toLowerCase().trim();

  const scored: Array<{ ch: FamelackChannel; score: number }> = [];

  for (const ch of allChannels) {
    const hasPlayable =
      Boolean(ch.huhuPlayUrl) ||
      Boolean(ch.sources.streams?.length) ||
      Boolean(ch.sources.youtube?.length);
    if (!hasPlayable) continue;

    const health = healthMap[ch.nanoid];
    if (health?.status === 'hors_ligne') continue;

    const hay = `${ch.name} ${ch.groupLabel ?? ''}`.toLowerCase();
    const isSportChannel = SPORT_CHANNEL_REGEX.test(hay) || ch.groupLabel?.toLowerCase() === 'france sport';
    if (!isSportChannel && keywords.every((k) => !hay.includes(k))) {
      continue;
    }

    let score = 0;

    // 1. Exact broadcaster hint match (e.g. ESPN, NBA TV, beIN, Canal+)
    if (hint && hay.includes(hint)) {
      score += 240;
    }

    // 2. League-specific broadcaster priority order (earlier keyword = higher priority)
    keywords.forEach((kw, idx) => {
      if (hay.includes(kw)) {
        score += Math.max(60, 180 - idx * 20);
      }
    });

    // 3. French commentary / French sports preference
    if (
      ch.groupLabel?.toLowerCase().includes('france') ||
      ch.country.toLowerCase() === 'fr' ||
      ch.languages.includes('fra')
    ) {
      score += 75;
    }

    // 4. HD/FHD quality boost over low-res SD when equal
    if (/\b(1080p|fhd|hd|720p)\b/i.test(ch.name)) {
      score += 15;
    }

    // 5. Verified fluidity boost
    if (health?.status === 'fluide') {
      score += 45 + Math.max(0, 15 - Math.round((health.latencyMs ?? 500) / 100));
    } else if (health?.status === 'moyen') {
      score += 5;
    }

    if (score > 0) {
      scored.push({ ch, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.ch.name.localeCompare(b.ch.name, 'fr'));
  return scored.slice(0, limit).map((s) => s.ch);
}

const NOISE_TOKENS = new Set([
  'hd',
  'sd',
  'fhd',
  'uhd',
  '4k',
  '720p',
  '1080p',
  '480p',
  '360p',
  'feed',
  'source',
  'family',
  'backup',
  'raw',
  'live',
  'tv',
  'fr',
  'uk',
  'de',
  'es',
  'it',
  'pt',
  'us',
  'ar',
  '1',
  '2',
  '3',
  '4',
]);

function extractNameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !NOISE_TOKENS.has(t));
}

function normalizeBaseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/\b(hd|sd|fhd|uhd|4k|720p|1080p|480p|360p|feed|backup|raw)\b/gi, '')
    .replace(/[^a-z0-9]/g, '');
}

export function findSameBroadcastReplacement(
  broken: FamelackChannel,
  allChannels: FamelackChannel[],
  failedIds: Set<string>,
  healthMap: Record<string, ChannelHealth>,
  match: CollectedMatch | null
): FamelackChannel | null {
  // When watching a match, pick strictly from that match's ordered broadcast channels
  if (match) {
    const matchPool = getChannelsForMatch(match, allChannels, healthMap, 25).filter(
      (c) => c.nanoid !== broken.nanoid && !failedIds.has(c.nanoid)
    );
    if (matchPool.length > 0) {
      // Prefer same channel name family first if available, else next best broadcaster for that match
      const brokenBase = normalizeBaseName(broken.name);
      const sameFamily = matchPool.find((c) => {
        const cb = normalizeBaseName(c.name);
        return brokenBase && cb && (cb.includes(brokenBase) || brokenBase.includes(cb));
      });
      return sameFamily ?? matchPool[0];
    }
    return null;
  }

  // When watching a specific TV channel, ONLY switch to another line of the SAME channel
  const brokenTokens = new Set(extractNameTokens(broken.name));
  const brokenBase = normalizeBaseName(broken.name);
  let best: FamelackChannel | null = null;
  let bestScore = -Infinity;

  for (const cand of allChannels) {
    if (cand.nanoid === broken.nanoid || failedIds.has(cand.nanoid)) continue;

    const hasPlayable =
      Boolean(cand.huhuPlayUrl) ||
      Boolean(cand.sources.streams?.length) ||
      Boolean(cand.sources.youtube?.length);
    if (!hasPlayable) continue;

    const health = healthMap[cand.nanoid];
    if (health?.status === 'hors_ligne') continue;

    const candBase = normalizeBaseName(cand.name);
    let score = 0;

    if (brokenBase && candBase) {
      if (candBase === brokenBase) score += 250;
      else if (candBase.includes(brokenBase) || brokenBase.includes(candBase)) score += 130;
    }

    const candTokens = extractNameTokens(cand.name);
    let shared = 0;
    for (const t of candTokens) {
      if (brokenTokens.has(t)) shared += 1;
    }
    score += shared * 100;

    if (score < 100) continue; // Strict: never switch to a completely unrelated channel!

    if (broken.country && cand.country.toLowerCase() === broken.country.toLowerCase()) score += 25;
    if (health?.status === 'fluide') score += 50;

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}
