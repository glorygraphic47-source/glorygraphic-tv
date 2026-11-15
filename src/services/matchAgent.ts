import { sortMatchesStrictly } from '@/src/services/channelMatcher';
import type { CollectedMatch, MatchPhase, PortalSource, SportCategory } from '@/src/types/tv';

export const STREAM_PORTALS: PortalSource[] = [
  {
    id: 'famelack',
    name: 'Famelack TV',
    url: 'https://famelack.com/tv',
    description: 'Chaînes TV mondiales gratuites en direct (HLS & YouTube)',
    searchUrl: () => 'https://famelack.com/tv',
  },
  {
    id: 'huhu',
    name: 'Huhu.to',
    url: 'https://huhu.to/#/channels',
    description: 'Grille directe de 3 000+ chaînes TV sportives et nationales',
    searchUrl: () => 'https://huhu.to/#/channels',
  },
  {
    id: 'fctv33',
    name: 'FCTV33',
    url: 'https://www.fctv33go.monster/fr',
    description: 'Calendrier & flux directs football et compétitions européennes',
    searchUrl: () => 'https://www.fctv33go.monster/fr',
  },
  {
    id: 'crifty',
    name: 'Crifty TV',
    url: 'https://www.google.com/search?q=crifty+tv+live+sports',
    description: 'Portail d’événements sportifs en direct (football, NBA, tennis)',
    searchUrl: (q) => `https://www.google.com/search?q=${encodeURIComponent(`crifty tv ${q} live`)}`,
  },
];

interface EspnCompetitor {
  homeAway?: string;
  score?: string;
  team?: { shortDisplayName?: string; displayName?: string };
}

interface EspnEvent {
  id: string;
  date?: string;
  status?: {
    type?: { state?: 'pre' | 'in' | 'post'; shortDetail?: string; description?: string };
  };
  competitions?: Array<{
    competitors?: EspnCompetitor[];
    broadcasts?: Array<{ names?: string[] }>;
    notes?: Array<{ headline?: string }>;
  }>;
}

interface EspnScoreboardResponse {
  leagues?: Array<{ abbreviation?: string; name?: string }>;
  events?: EspnEvent[];
}

const FALLBACK_FEEDS: Array<{ url: string; sport: SportCategory; fallbackLeague: string; sourceLabel: string }> = [
  {
    url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?limit=500',
    sport: 'Football',
    fallbackLeague: 'Football mondial',
    sourceLabel: 'FCTV33 · Direct mondial',
  },
  {
    url: 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard',
    sport: 'Basketball',
    fallbackLeague: 'NBA',
    sourceLabel: 'Crifty TV · Flux NBA',
  },
  {
    url: 'https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard',
    sport: 'Tennis',
    fallbackLeague: 'ATP Tour',
    sourceLabel: 'Huhu.to · Tennis ATP',
  },
  {
    url: 'https://site.api.espn.com/apis/site/v2/sports/tennis/wta/scoreboard',
    sport: 'Tennis',
    fallbackLeague: 'WTA Tour',
    sourceLabel: 'Huhu.to · Tennis WTA',
  },
  {
    url: 'https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard',
    sport: 'Autres',
    fallbackLeague: 'NHL',
    sourceLabel: 'Crifty TV · Hockey',
  },
  {
    url: 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard',
    sport: 'Autres',
    fallbackLeague: 'NFL',
    sourceLabel: 'Crifty TV · NFL',
  },
];

function mapState(state?: 'pre' | 'in' | 'post'): MatchPhase {
  if (state === 'in') return 'live';
  if (state === 'pre') return 'upcoming';
  return 'finished';
}

export interface AgentCollectionResult {
  liveMatches: CollectedMatch[];
  upcomingMatches: CollectedMatch[];
  recentMatches: CollectedMatch[];
  collectedAt: number;
  onlineFeedsCount: number;
}

export async function runMatchCollectorAgent(signal?: AbortSignal): Promise<AgentCollectionResult> {
  // Primary: server-side multi-source aggregator (/api/matches: FotMob 230+ live/upcoming matches + 7 global ESPN feeds)
  try {
    const res = await fetch('/api/matches', { signal });
    if (res.ok) {
      const data = (await res.json()) as AgentCollectionResult;
      if (
        Array.isArray(data.liveMatches) &&
        Array.isArray(data.upcomingMatches) &&
        data.onlineFeedsCount > 0
      ) {
        return {
          ...data,
          liveMatches: sortMatchesStrictly(data.liveMatches),
          upcomingMatches: sortMatchesStrictly(data.upcomingMatches),
        };
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  // Fallback: direct CORS ESPN global feeds
  const results = await Promise.allSettled(
    FALLBACK_FEEDS.map(async (feed) => {
      const res = await fetch(feed.url, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as EspnScoreboardResponse;
      return { feed, data };
    })
  );

  const liveMatches: CollectedMatch[] = [];
  const upcomingMatches: CollectedMatch[] = [];
  const recentMatches: CollectedMatch[] = [];
  let onlineFeedsCount = 0;

  results.forEach((res) => {
    if (res.status !== 'fulfilled') return;
    onlineFeedsCount += 1;

    const { feed, data } = res.value;
    const baseLeague = data.leagues?.[0]?.abbreviation || data.leagues?.[0]?.name || feed.fallbackLeague;

    (data.events ?? []).forEach((ev) => {
      const comp = ev.competitions?.[0];
      const competitors = comp?.competitors ?? [];
      if (competitors.length < 2) return;

      const home = competitors.find((c) => c.homeAway === 'home') ?? competitors[0];
      const away = competitors.find((c) => c.homeAway === 'away') ?? competitors[1];

      const homeTeam = home.team?.shortDisplayName || home.team?.displayName || 'Équipe A';
      const awayTeam = away.team?.shortDisplayName || away.team?.displayName || 'Équipe B';
      const phase = mapState(ev.status?.type?.state);
      const startTimeMs = ev.date ? new Date(ev.date).getTime() : Date.now();
      const statusDetail =
        ev.status?.type?.shortDetail ||
        ev.status?.type?.description ||
        (phase === 'live' ? 'En direct' : 'Programmé');

      const broadcasterHint = comp?.broadcasts?.[0]?.names?.[0];
      const noteLeague = comp?.notes?.[0]?.headline;

      const match: CollectedMatch = {
        id: `${feed.sport}_${ev.id}`,
        sport: feed.sport,
        league: noteLeague || baseLeague,
        homeTeam,
        awayTeam,
        homeScore: home.score ?? '0',
        awayScore: away.score ?? '0',
        phase,
        statusDetail,
        startTimeMs,
        broadcasterHint,
        sourceLabel: feed.sourceLabel,
      };

      if (phase === 'live') liveMatches.push(match);
      else if (phase === 'upcoming') upcomingMatches.push(match);
      else recentMatches.push(match);
    });
  });

  upcomingMatches.sort((a, b) => a.startTimeMs - b.startTimeMs);
  recentMatches.sort((a, b) => b.startTimeMs - a.startTimeMs);

  return {
    liveMatches,
    upcomingMatches,
    recentMatches,
    collectedAt: Date.now(),
    onlineFeedsCount,
  };
}
