import type { IncomingMessage, ServerResponse } from 'node:http';

type SportCategory = 'Football' | 'Basketball' | 'Tennis' | 'Autres';

interface CollectedMatch {
  id: string;
  sport: SportCategory;
  league: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: string;
  awayScore: string;
  phase: 'live' | 'upcoming' | 'finished';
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

async function fetchWithTimeout(url: string, timeoutMs = 1750): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      cache: 'no-store',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchEspnLive(
  url: string,
  sport: SportCategory,
  fallbackLeague: string,
  sourceLabel: string
): Promise<CollectedMatch[]> {
  const res = await fetchWithTimeout(url, 1750);
  if (!res.ok) throw new Error(`ESPN HTTP ${res.status}`);
  const data = (await res.json()) as EspnResponse;
  const baseLeague = data.leagues?.[0]?.abbreviation || data.leagues?.[0]?.name || fallbackLeague;
  const live: CollectedMatch[] = [];

  for (const ev of data.events ?? []) {
    if (ev.status?.type?.state !== 'in') continue;
    const comp = ev.competitions?.[0];
    const competitors = comp?.competitors ?? [];
    if (competitors.length < 2) continue;

    const home = competitors.find((c) => c.homeAway === 'home') ?? competitors[0];
    const away = competitors.find((c) => c.homeAway === 'away') ?? competitors[1];

    live.push({
      id: `espn_${sport}_${ev.id}`,
      sport,
      league: comp?.notes?.[0]?.headline || baseLeague,
      homeTeam: home.team?.shortDisplayName || home.team?.displayName || 'Équipe A',
      awayTeam: away.team?.shortDisplayName || away.team?.displayName || 'Équipe B',
      homeScore: home.score ?? '0',
      awayScore: away.score ?? '0',
      phase: 'live',
      statusDetail: ev.status?.type?.shortDetail || ev.status?.type?.description || 'En direct',
      startTimeMs: ev.date ? new Date(ev.date).getTime() : Date.now(),
      broadcasterHint: comp?.broadcasts?.[0]?.names?.[0],
      sourceLabel,
    });
  }
  return live;
}

async function fetchFctv33Live(): Promise<CollectedMatch[]> {
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const [fotmobRes, espnSoccerRes] = await Promise.allSettled([
    (async () => {
      const res = await fetchWithTimeout(`https://www.fotmob.com/api/data/matches?date=${today}`, 1750);
      if (!res.ok) throw new Error(`FotMob HTTP ${res.status}`);
      const data = (await res.json()) as { leagues?: FotMobLeague[] };
      const list: CollectedMatch[] = [];
      for (const lg of data.leagues ?? []) {
        const leagueName = lg.name || 'Football';
        for (const m of lg.matches ?? []) {
          if (m.status?.cancelled || !m.status?.ongoing) continue;
          list.push({
            id: `fm_${m.id}`,
            sport: 'Football',
            league: leagueName,
            homeTeam: m.home?.name || 'Équipe A',
            awayTeam: m.away?.name || 'Équipe B',
            homeScore: String(m.home?.score ?? 0),
            awayScore: String(m.away?.score ?? 0),
            phase: 'live',
            statusDetail: m.status.liveTime?.short || 'En direct',
            startTimeMs: m.status.utcTime ? new Date(m.status.utcTime).getTime() : Date.now(),
            sourceLabel: 'FCTV33 · Direct mondial',
          });
        }
      }
      return list;
    })(),
    fetchEspnLive(
      'https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?limit=500',
      'Football',
      'Football mondial',
      'FCTV33 · Direct mondial'
    ),
  ]);

  const byKey = new Map<string, CollectedMatch>();
  if (espnSoccerRes.status === 'fulfilled') {
    for (const m of espnSoccerRes.value) {
      byKey.set(matchKey(m.homeTeam, m.awayTeam), m);
    }
  }
  if (fotmobRes.status === 'fulfilled') {
    for (const fm of fotmobRes.value) {
      const k = matchKey(fm.homeTeam, fm.awayTeam);
      const existing = byKey.get(k);
      byKey.set(k, existing ? { ...fm, broadcasterHint: existing.broadcasterHint } : fm);
    }
  }

  return Array.from(byKey.values());
}

async function fetchCriftyLive(): Promise<CollectedMatch[]> {
  const feeds: Array<{ url: string; sport: SportCategory; league: string; label: string }> = [
    {
      url: 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard',
      sport: 'Basketball',
      league: 'NBA',
      label: 'Crifty TV · Flux NBA',
    },
    {
      url: 'https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard',
      sport: 'Basketball',
      league: 'NCAA',
      label: 'Crifty TV · Basketball',
    },
    {
      url: 'https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard',
      sport: 'Autres',
      league: 'NHL',
      label: 'Crifty TV · Hockey',
    },
    {
      url: 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard',
      sport: 'Autres',
      league: 'NFL',
      label: 'Crifty TV · NFL',
    },
  ];

  const settled = await Promise.allSettled(
    feeds.map((f) => fetchEspnLive(f.url, f.sport, f.league, f.label))
  );

  const list: CollectedMatch[] = [];
  for (const r of settled) {
    if (r.status === 'fulfilled') list.push(...r.value);
  }
  return list;
}

async function probeRadarSiteDom(targetSource: string) {
  if (targetSource !== 'fctv33' && targetSource !== 'crifty') return undefined;
  const targetUrl =
    targetSource === 'fctv33' ? 'https://www.fctv33go.monster/fr' : 'https://crifty.tv/';
  try {
    const r = await fetchWithTimeout(targetUrl, 1750);
    const html = await r.text();
    const mimeType = r.headers.get('content-type') || '';
    const serverHeader = r.headers.get('server') || '';
    const cfRayHeader = r.headers.get('cf-ray') || '';
    const cloudflareDetected =
      /just a moment|cf-browser-verification|challenge-platform|__cf_chl_|attention required/i.test(html) ||
      (/cloudflare/i.test(serverHeader) && (r.status === 403 || r.status === 503));
    const bodyMatch = html.match(/<body[^>]*>([\s\S]*)/i);
    const bodyInner = (bodyMatch ? bodyMatch[1] : html)
      .replace(/<svg[\s\S]*?<\/svg>/gi, '<svg>[...]</svg>')
      .replace(/<script[\s\S]*?<\/script>/gi, '');
    const firstNodeMatch = bodyInner
      .replace(/^\s*(?:<svg>\[...\]<\/svg>\s*)*/i, '')
      .match(/<[a-zA-Z0-9-]+[^>]*>[\s\S]{0,240}/);
    return {
      source: targetSource,
      url: targetUrl,
      httpStatus: r.status,
      mimeType,
      serverHeader,
      cfRayHeader,
      cloudflareDetected,
      firstBodyNode: (firstNodeMatch?.[0] || '').replace(/\s+/g, ' ').trim(),
    };
  } catch (err) {
    return {
      source: targetSource,
      url: targetUrl,
      httpStatus: null,
      mimeType: '',
      serverHeader: '',
      cfRayHeader: '',
      cloudflareDetected: false,
      firstBodyNode: '',
      error: err instanceof Error ? err.message : 'Erreur réseau',
    };
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  const urlObj = new URL(req.url || '/', 'http://localhost');
  const source = urlObj.searchParams.get('source') || 'all';
  const debug = urlObj.searchParams.get('debug') === '1';

  const tasks: Array<Promise<CollectedMatch[]>> = [];
  if (source === 'fctv33' || source === 'all') tasks.push(fetchFctv33Live());
  if (source === 'crifty' || source === 'all') tasks.push(fetchCriftyLive());

  const [settled, siteProbe] = await Promise.all([
    Promise.allSettled(tasks),
    debug ? probeRadarSiteDom(source) : Promise.resolve(undefined),
  ]);
  const liveMatches: CollectedMatch[] = [];
  for (const r of settled) {
    if (r.status === 'fulfilled') liveMatches.push(...r.value);
  }

  res.statusCode = 200;
  res.end(
    JSON.stringify({
      source,
      liveMatches,
      checkedAt: Date.now(),
      ...(siteProbe ? { siteProbe } : {}),
    })
  );
}
