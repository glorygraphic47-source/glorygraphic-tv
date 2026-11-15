import type { IncomingMessage, ServerResponse } from 'node:http';

type SportCategory = 'Football' | 'Basketball' | 'Tennis' | 'Autres';
type MatchPhase = 'live' | 'upcoming' | 'finished';

interface CollectedMatch {
  id: string;
  sport: SportCategory;
  league: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: string;
  awayScore: string;
  phase: MatchPhase;
  statusDetail: string;
  startTimeMs: number;
  broadcasterHint?: string;
  sourceLabel: string;
}

interface FotMobMatch {
  id: number | string;
  home?: { name?: string; score?: number };
  away?: { name?: string; score?: number };
  status?: {
    utcTime?: string;
    finished?: boolean;
    started?: boolean;
    cancelled?: boolean;
    ongoing?: boolean;
    liveTime?: { short?: string };
  };
}

interface FotMobLeague {
  name?: string;
  matches?: FotMobMatch[];
}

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

interface EspnResponse {
  leagues?: Array<{ abbreviation?: string; name?: string }>;
  events?: EspnEvent[];
}

function normTeam(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
}

function matchKey(home: string, away: string): string {
  return `${normTeam(home)}_${normTeam(away)}`;
}

async function fetchFotMobToday(dateStr: string): Promise<CollectedMatch[]> {
  const res = await fetch(`https://www.fotmob.com/api/data/matches?date=${dateStr}`, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`FotMob HTTP ${res.status}`);
  const data = (await res.json()) as { leagues?: FotMobLeague[] };
  const list: CollectedMatch[] = [];

  for (const lg of data.leagues ?? []) {
    const leagueName = lg.name || 'Football';
    for (const m of lg.matches ?? []) {
      if (m.status?.cancelled) continue;
      const homeTeam = m.home?.name || 'Équipe A';
      const awayTeam = m.away?.name || 'Équipe B';
      const startTimeMs = m.status?.utcTime ? new Date(m.status.utcTime).getTime() : Date.now();

      let phase: MatchPhase = 'upcoming';
      let statusDetail = 'Programmé';
      if (m.status?.ongoing) {
        phase = 'live';
        statusDetail = m.status.liveTime?.short || 'En direct';
      } else if (m.status?.finished) {
        phase = 'finished';
        statusDetail = 'Terminé';
      }

      list.push({
        id: `fm_${m.id}`,
        sport: 'Football',
        league: leagueName,
        homeTeam,
        awayTeam,
        homeScore: String(m.home?.score ?? 0),
        awayScore: String(m.away?.score ?? 0),
        phase,
        statusDetail,
        startTimeMs,
        sourceLabel: 'FCTV33 · Direct mondial',
      });
    }
  }
  return list;
}

const ESPN_FEEDS: Array<{ url: string; sport: SportCategory; fallbackLeague: string; sourceLabel: string }> = [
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
    url: 'https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard',
    sport: 'Basketball',
    fallbackLeague: 'NCAA',
    sourceLabel: 'Crifty TV · Basketball',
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

async function fetchEspnFeed(feed: (typeof ESPN_FEEDS)[number]): Promise<CollectedMatch[]> {
  const res = await fetch(feed.url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`ESPN HTTP ${res.status}`);
  const data = (await res.json()) as EspnResponse;
  const baseLeague = data.leagues?.[0]?.abbreviation || data.leagues?.[0]?.name || feed.fallbackLeague;
  const list: CollectedMatch[] = [];

  for (const ev of data.events ?? []) {
    const comp = ev.competitions?.[0];
    const competitors = comp?.competitors ?? [];
    if (competitors.length < 2) continue;

    const home = competitors.find((c) => c.homeAway === 'home') ?? competitors[0];
    const away = competitors.find((c) => c.homeAway === 'away') ?? competitors[1];
    const homeTeam = home.team?.shortDisplayName || home.team?.displayName || 'Équipe A';
    const awayTeam = away.team?.shortDisplayName || away.team?.displayName || 'Équipe B';

    const state = ev.status?.type?.state;
    const phase: MatchPhase = state === 'in' ? 'live' : state === 'pre' ? 'upcoming' : 'finished';
    const startTimeMs = ev.date ? new Date(ev.date).getTime() : Date.now();
    const statusDetail =
      ev.status?.type?.shortDetail ||
      ev.status?.type?.description ||
      (phase === 'live' ? 'En direct' : 'Programmé');

    const broadcasterHint = comp?.broadcasts?.[0]?.names?.[0];
    const noteLeague = comp?.notes?.[0]?.headline;

    list.push({
      id: `espn_${feed.sport}_${ev.id}`,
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
    });
  }
  return list;
}

export default async function handler(_req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');

  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const tasks = [
    fetchFotMobToday(today),
    ...ESPN_FEEDS.map((f) => fetchEspnFeed(f)),
  ];

  const settled = await Promise.allSettled(tasks);
  let onlineFeedsCount = 0;

  const byKey = new Map<string, CollectedMatch>();

  // Process ESPN first for broadcaster hints, then merge FotMob (richer global live coverage)
  const fotmobRes = settled[0];
  const espnResults = settled.slice(1);

  for (const r of espnResults) {
    if (r.status !== 'fulfilled') continue;
    onlineFeedsCount += 1;
    for (const m of r.value) {
      byKey.set(matchKey(m.homeTeam, m.awayTeam), m);
    }
  }

  if (fotmobRes.status === 'fulfilled') {
    onlineFeedsCount += 1;
    for (const fm of fotmobRes.value) {
      const k = matchKey(fm.homeTeam, fm.awayTeam);
      const existing = byKey.get(k);
      if (existing) {
        // Keep ESPN broadcasterHint & merge live status if FotMob is ongoing
        byKey.set(k, {
          ...fm,
          broadcasterHint: existing.broadcasterHint,
        });
      } else {
        byKey.set(k, fm);
      }
    }
  }

  const liveMatches: CollectedMatch[] = [];
  const upcomingMatches: CollectedMatch[] = [];
  const recentMatches: CollectedMatch[] = [];

  for (const m of byKey.values()) {
    if (m.phase === 'live') liveMatches.push(m);
    else if (m.phase === 'upcoming') upcomingMatches.push(m);
    else recentMatches.push(m);
  }

  upcomingMatches.sort((a, b) => a.startTimeMs - b.startTimeMs);
  recentMatches.sort((a, b) => b.startTimeMs - a.startTimeMs);

  res.statusCode = 200;
  res.end(
    JSON.stringify({
      liveMatches,
      upcomingMatches,
      recentMatches,
      collectedAt: Date.now(),
      onlineFeedsCount,
    })
  );
}
