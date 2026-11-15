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
    description: 'Grille directe de chaînes TV sportives et nationales',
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

interface EspnBroadcast {
  names?: string[];
}

interface EspnEvent {
  id: string;
  date?: string;
  name?: string;
  status?: {
    type?: { state?: 'pre' | 'in' | 'post'; shortDetail?: string; description?: string };
    displayClock?: string;
  };
  competitions?: Array<{
    competitors?: EspnCompetitor[];
    broadcasts?: EspnBroadcast[];
  }>;
}

interface EspnScoreboardResponse {
  leagues?: Array<{ abbreviation?: string; name?: string }>;
  events?: EspnEvent[];
}

interface LeagueFeed {
  url: string;
  sport: SportCategory;
  fallbackLeague: string;
  sourceLabel: string;
}

const SPORTS_FEEDS: LeagueFeed[] = [
  {
    url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/fra.1/scoreboard',
    sport: 'Football',
    fallbackLeague: 'Ligue 1',
    sourceLabel: 'FCTV33 · Flux Football',
  },
  {
    url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard',
    sport: 'Football',
    fallbackLeague: 'Premier League',
    sourceLabel: 'Huhu.to · Flux Football',
  },
  {
    url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard',
    sport: 'Football',
    fallbackLeague: 'Ligue des Champions',
    sourceLabel: 'Crifty TV · Flux Europe',
  },
  {
    url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard',
    sport: 'Football',
    fallbackLeague: 'LaLiga',
    sourceLabel: 'FCTV33 · Flux Espagne',
  },
  {
    url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/ita.1/scoreboard',
    sport: 'Football',
    fallbackLeague: 'Serie A',
    sourceLabel: 'Huhu.to · Flux Italie',
  },
  {
    url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/ger.1/scoreboard',
    sport: 'Football',
    fallbackLeague: 'Bundesliga',
    sourceLabel: 'Crifty TV · Flux Allemagne',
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
    sourceLabel: 'Famelack · Flux Tennis',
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
  const results = await Promise.allSettled(
    SPORTS_FEEDS.map(async (feed) => {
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
    const leagueName = data.leagues?.[0]?.abbreviation || data.leagues?.[0]?.name || feed.fallbackLeague;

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

      const match: CollectedMatch = {
        id: `${feed.sport}_${ev.id}`,
        sport: feed.sport,
        league: leagueName,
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
