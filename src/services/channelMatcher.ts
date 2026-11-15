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

// Seules les associations explicites et non expirées sont proposées comme lectures du match.
export function getChannelsForMatch(match: CollectedMatch, allChannels: FamelackChannel[], healthMap: Record<string, ChannelHealth>, limit = 12): FamelackChannel[] {
  const now = Date.now();
  const ids = new Set((match.broadcasts ?? []).filter(b =>
    b.eventId === match.id && (b.evidence === 'provider-event' || b.evidence === 'editorial') &&
    /^https:\/\//i.test(b.evidenceUrl) && Number.isFinite(b.verifiedAt) && b.verifiedAt <= now &&
    Number.isFinite(b.validUntil) && b.validUntil > now
  ).map(b => b.channelId));
  const health = (id: string) => { const h = healthMap[id]; return h && now - h.checkedAt < 120_000 ? h : undefined; };
  const unique = new Map<string, FamelackChannel>();
  for (const ch of allChannels) {
    if (!ids.has(ch.nanoid) || health(ch.nanoid)?.status === 'hors_ligne') continue;
    if (ch.huhuPlayUrl || ch.sources.streams?.length || ch.sources.youtube?.length) unique.set(ch.nanoid, ch);
  }
  const rank = (id: string) => health(id)?.status === 'fluide' ? 0 : health(id)?.status === 'moyen' ? 1 : 2;
  return [...unique.values()].sort((a,b) => rank(a.nanoid) - rank(b.nanoid) || a.nanoid.localeCompare(b.nanoid)).slice(0, limit);
}
// Conserver numéros, pays et variantes régionales : beIN 1 n'est pas beIN 2.
export function normalizeChannelName(name: string): string {
  return name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(hd|sd|fhd|uhd|4k|720p|1080p|480p|360p)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
export function findSameBroadcastReplacement(broken: FamelackChannel, allChannels: FamelackChannel[], failedIds: Set<string>, healthMap: Record<string, ChannelHealth>, match: CollectedMatch | null): FamelackChannel | null {
  if (match) return getChannelsForMatch(match, allChannels, healthMap, allChannels.length).find(c => c.nanoid !== broken.nanoid && !failedIds.has(c.nanoid)) ?? null;
  return allChannels.find(c => c.nanoid !== broken.nanoid && !failedIds.has(c.nanoid) &&
    normalizeChannelName(c.name) === normalizeChannelName(broken.name) && c.country.toLowerCase() === broken.country.toLowerCase() &&
    (c.huhuPlayUrl || c.sources.streams?.length || c.sources.youtube?.length) &&
    !(healthMap[c.nanoid]?.status === 'hors_ligne' && Date.now() - healthMap[c.nanoid].checkedAt < 120_000)) ?? null;
}
