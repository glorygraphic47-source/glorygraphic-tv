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

interface DomInspectionResult {
  source: 'fctv33' | 'crifty';
  url: string;
  ok: boolean;
  httpStatus: number | null;
  contentType: string;
  serverHeader: string;
  cfRayHeader: string;
  cloudflareDetected: boolean;
  htmlLength: number;
  hasNuxtState: boolean;
  hasNextData: boolean;
  clientOnlyPlaceholders: number;
  obfuscatedClassesSample: string[];
  linksSample: string[];
  semanticSelectorCounts: Record<string, number>;
  selectorCompatibilityVerdict: string;
  firstBodyNode: string;
  rawResponseText: string;
  rawHeadSnippet: string;
  rawBodySnippet: string;
  bodyTextSnippet: string;
  nuxtDataPreview: string;
  error?: string;
}

async function inspectSiteDom(
  source: 'fctv33' | 'crifty',
  url: string
): Promise<DomInspectionResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    const html = await res.text();
    const contentType = res.headers.get('content-type') || '';
    const serverHeader = res.headers.get('server') || '';
    const cfRayHeader = res.headers.get('cf-ray') || '';
    const cloudflareDetected =
      /just a moment|cf-browser-verification|challenge-platform|__cf_chl_|attention required/i.test(html) ||
      (/cloudflare/i.test(serverHeader) && (res.status === 403 || res.status === 503));

    const classMatches = Array.from(html.matchAll(/class="([^"]{2,80})"/g)).map((m) => m[1]);
    const uniqueClasses = Array.from(new Set(classMatches)).slice(0, 20);

    const linkMatches = Array.from(html.matchAll(/href="([^"]+)"/g))
      .map((m) => m[1])
      .filter((h) => !h.startsWith('/_nuxt') && !/\.(css|png|ico|svg|xml|webmanifest)(\?|$)/i.test(h));
    const linksSample = Array.from(new Set(linkMatches)).slice(0, 15);

    const bodyMatch = html.match(/<body[^>]*>([\s\S]*)/i);
    const bodyHtml = bodyMatch ? bodyMatch[1] : html;
    const cleanDomHtml = bodyHtml
      .replace(/<svg[\s\S]*?<\/svg>/gi, '<svg>[...]</svg>')
      .replace(/<script[\s\S]*?<\/script>/gi, '');
    const firstNonSvgMatch = cleanDomHtml
      .replace(/^\s*(?:<svg>\[...\]<\/svg>\s*)*/i, '')
      .match(/<[a-zA-Z0-9-]+[^>]*>[\s\S]{0,260}/);
    const firstRawBodyMatch = bodyHtml.trim().match(/<[a-zA-Z0-9-]+[^>]*>[\s\S]{0,260}/);
    const firstBodyNode = (firstNonSvgMatch?.[0] || firstRawBodyMatch?.[0] || '')
      .replace(/\s+/g, ' ')
      .trim();
    const bodyTextSnippet = bodyHtml
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 800);

    const nuxtIdx = html.indexOf('window.__NUXT__');
    const nuxtDataPreview =
      nuxtIdx >= 0
        ? html.slice(nuxtIdx, nuxtIdx + 600).replace(/\s+/g, ' ')
        : '';

    const countPattern = (re: RegExp) => (html.match(re) || []).length;
    const semanticSelectorCounts: Record<string, number> = {
      'class*="match"': countPattern(/class="[^"]*match[^"]*"/gi),
      'class*="event"': countPattern(/class="[^"]*event[^"]*"/gi),
      'class*="fixture"': countPattern(/class="[^"]*fixture[^"]*"/gi),
      'class*="league"': countPattern(/class="[^"]*league[^"]*"/gi),
      'class*="score"': countPattern(/class="[^"]*score[^"]*"/gi),
      'data-match': countPattern(/data-match/gi),
      'a[href*="/match"]': countPattern(/href="[^"]*\/match/gi),
      'a[href*="/live"]': countPattern(/href="[^"]*\/live/gi),
      '<table / <tr': countPattern(/<tr[\s>]/gi),
    };

    const clientOnlyPlaceholders = countPattern(/client-only-placeholder/gi);
    const semanticMatchTotal =
      semanticSelectorCounts['class*="match"'] +
      semanticSelectorCounts['class*="event"'] +
      semanticSelectorCounts['class*="fixture"'] +
      semanticSelectorCounts['data-match'] +
      semanticSelectorCounts['<table / <tr'];

    const selectorCompatibilityVerdict =
      semanticMatchTotal > 0
        ? `Sélecteurs sémantiques détectés (${semanticMatchTotal} nœuds).`
        : `INCOMPATIBLE AVEC LE SCRAPING DOM STATIQUE : classes CSS obfusquées (${uniqueClasses.slice(0, 3).join(', ')}), ${clientOnlyPlaceholders} placeholders client-only, rendu match chargé côté client après hydratation Nuxt.`;

    return {
      source,
      url,
      ok: res.ok,
      httpStatus: res.status,
      contentType,
      serverHeader,
      cfRayHeader,
      cloudflareDetected,
      htmlLength: html.length,
      hasNuxtState: /window\.__NUXT__|data-n-head-ssr/i.test(html),
      hasNextData: /__NEXT_DATA__/i.test(html),
      clientOnlyPlaceholders,
      obfuscatedClassesSample: uniqueClasses,
      linksSample,
      semanticSelectorCounts,
      selectorCompatibilityVerdict,
      firstBodyNode,
      rawResponseText: html.slice(0, 100000),
      rawHeadSnippet: html.slice(0, 500).replace(/\s+/g, ' '),
      rawBodySnippet: cleanDomHtml.slice(0, 3500).replace(/\s+/g, ' '),
      bodyTextSnippet,
      nuxtDataPreview,
    };
  } catch (err) {
    return {
      source,
      url,
      ok: false,
      httpStatus: null,
      contentType: '',
      serverHeader: '',
      cfRayHeader: '',
      cloudflareDetected: false,
      htmlLength: 0,
      hasNuxtState: false,
      hasNextData: false,
      clientOnlyPlaceholders: 0,
      obfuscatedClassesSample: [],
      linksSample: [],
      semanticSelectorCounts: {},
      selectorCompatibilityVerdict: 'Domaine inaccessible en direct — utilisation des flux JSON structurés.',
      firstBodyNode: '',
      rawResponseText: '',
      rawHeadSnippet: '',
      rawBodySnippet: '',
      bodyTextSnippet: '',
      nuxtDataPreview: '',
      error: err instanceof Error ? err.message : 'Erreur réseau inspection DOM',
    };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  const urlObj = new URL(req.url || '/', 'http://localhost');
  const debugMode = urlObj.searchParams.get('debug') === '1';
  res.setHeader(
    'Cache-Control',
    debugMode ? 'no-store, no-cache, must-revalidate' : 's-maxage=30, stale-while-revalidate=60'
  );

  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const tasks = [
    fetchFotMobToday(today),
    ...ESPN_FEEDS.map((f) => fetchEspnFeed(f)),
  ];

  const domTasks = debugMode
    ? Promise.all([
        inspectSiteDom('fctv33', 'https://www.fctv33go.monster/fr'),
        inspectSiteDom('crifty', 'https://crifty.tv/'),
      ])
    : null;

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

  let debugInspection:
    | {
        inspectedAt: number;
        feedStatuses: Array<{ feed: string; status: string; count: number; error?: string }>;
        domSites: DomInspectionResult[];
      }
    | undefined;

  if (debugMode && domTasks) {
    const domSites = await domTasks;
    const feedNames = ['FotMob (FCTV33)', ...ESPN_FEEDS.map((f) => `${f.sourceLabel} (${f.fallbackLeague})`)];
    const feedStatuses = settled.map((r, idx) => ({
      feed: feedNames[idx] || `Feed ${idx}`,
      status: r.status,
      count: r.status === 'fulfilled' ? r.value.length : 0,
      error: r.status === 'rejected' ? (r.reason instanceof Error ? r.reason.message : String(r.reason)) : undefined,
    }));
    debugInspection = {
      inspectedAt: Date.now(),
      feedStatuses,
      domSites,
    };
  }

  res.statusCode = 200;
  res.end(
    JSON.stringify({
      liveMatches,
      upcomingMatches,
      recentMatches,
      collectedAt: Date.now(),
      onlineFeedsCount,
      ...(debugInspection ? { debugInspection } : {}),
    })
  );
}
