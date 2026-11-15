import { sortMatchesStrictly } from '@/src/services/channelMatcher';
import type { CollectedMatch } from '@/src/types/tv';

export interface ScoreChangeEvent {
  match: CollectedMatch;
  previousScore: string;
  newScore: string;
}

export interface RadarSportResult {
  liveMatches: CollectedMatch[];
  newMatches: CollectedMatch[];
  scoreChanges: ScoreChangeEvent[];
  fctv33Count: number;
  criftyCount: number;
  changedIds: string[];
  checkedAt: number;
}

interface RadarSiteProbe {
  source: string;
  url: string;
  httpStatus: number | null;
  mimeType: string;
  serverHeader: string;
  cfRayHeader: string;
  cloudflareDetected: boolean;
  firstBodyNode: string;
  error?: string;
}

const radarLoggedOnce: Record<'fctv33' | 'crifty', boolean> = {
  fctv33: false,
  crifty: false,
};

function parseFirstBodyNodeClient(rawHtml: string): string {
  if (!rawHtml || typeof DOMParser === 'undefined') return '';
  try {
    const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
    const firstEl = doc.body?.firstElementChild;
    return firstEl
      ? firstEl.outerHTML.replace(/\s+/g, ' ').trim().slice(0, 260)
      : (doc.body?.textContent || '').trim().slice(0, 200);
  } catch {
    return '';
  }
}

async function fetchRadarSource(
  source: 'fctv33' | 'crifty',
  signal?: AbortSignal
): Promise<CollectedMatch[]> {
  const forceDebug =
    typeof window !== 'undefined' && window.localStorage.getItem('ggtv_debug_radar') === '1';
  const includeProbe = !radarLoggedOnce[source] || forceDebug;
  const endpoint = includeProbe
    ? `/api/radar-sport?source=${source}&debug=1`
    : `/api/radar-sport?source=${source}`;

  const res = await fetch(endpoint, {
    cache: 'no-store',
    signal,
  });

  const mimeType = res.headers.get('content-type') || 'inconnu';
  const rawText = await res.text();
  const isHtmlOrChallenge = /html/i.test(mimeType) || rawText.trimStart().startsWith('<');

  if (!res.ok || isHtmlOrChallenge) {
    const firstNode = parseFirstBodyNodeClient(rawText);
    const cfDetected = /just a moment|cloudflare|cf-browser-verification|__cf_chl_/i.test(rawText);
    console.info(
      `[radarSportAgent][${source.toUpperCase()}] Réponse anormale/HTML | HTTP=${res.status} | MIME="${mimeType}" | Cloudflare=${cfDetected ? 'OUI' : 'NON'} | Premier nœud <body>:`,
      firstNode || rawText.slice(0, 240)
    );
    throw new Error(`Radar ${source} HTTP ${res.status}`);
  }

  const data = JSON.parse(rawText) as {
    liveMatches?: CollectedMatch[];
    siteProbe?: RadarSiteProbe;
  };

  if (includeProbe) {
    radarLoggedOnce[source] = true;
    const probe = data.siteProbe;
    console.info(
      `[radarSportAgent][${source.toUpperCase()}] API MIME="${mimeType}" | Matchs=${Array.isArray(data.liveMatches) ? data.liveMatches.length : 0} | Site direct HTTP=${probe?.httpStatus ?? 'ERR'} | Site MIME="${probe?.mimeType || 'inconnu'}" | Cloudflare=${probe?.cloudflareDetected ? `OUI (cf-ray=${probe.cfRayHeader || '—'})` : 'NON'} | Premier nœud <body>:`,
      probe?.firstBodyNode || probe?.error || '(aucun nœud body)'
    );
  }

  return Array.isArray(data.liveMatches) ? data.liveMatches : [];
}

function normMatchIdOrPair(m: CollectedMatch): string {
  const h = m.homeTeam
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
  const a = m.awayTeam
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8);
  return `${h}_${a}`;
}

export async function runRadarSportAgent(
  previousLiveMatches: CollectedMatch[],
  signal?: AbortSignal
): Promise<RadarSportResult> {
  // Poll FCTV33 (Football mondial) and Crifty TV (NBA / NCAA / NHL / NFL) strictly in parallel
  const [fctv33Res, criftyRes] = await Promise.allSettled([
    fetchRadarSource('fctv33', signal),
    fetchRadarSource('crifty', signal),
  ]);

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const fctv33Matches = fctv33Res.status === 'fulfilled' ? fctv33Res.value : [];
  const criftyMatches = criftyRes.status === 'fulfilled' ? criftyRes.value : [];

  const radarCombined = [...fctv33Matches, ...criftyMatches];

  // If both radar feeds transiently failed, keep existing state untouched
  if (fctv33Res.status === 'rejected' && criftyRes.status === 'rejected') {
    return {
      liveMatches: previousLiveMatches,
      newMatches: [],
      scoreChanges: [],
      fctv33Count: 0,
      criftyCount: 0,
      changedIds: [],
      checkedAt: Date.now(),
    };
  }

  const prevById = new Map(previousLiveMatches.map((m) => [m.id, m]));
  const prevByKey = new Map(previousLiveMatches.map((m) => [normMatchIdOrPair(m), m]));

  const newMatches: CollectedMatch[] = [];
  const scoreChanges: ScoreChangeEvent[] = [];
  const changedIds: string[] = [];

  const updatedRadar = radarCombined.map((m) => {
    const prev = prevById.get(m.id) ?? prevByKey.get(normMatchIdOrPair(m));
    const merged: CollectedMatch = prev
      ? {
          ...m,
          broadcasterHint: m.broadcasterHint || prev.broadcasterHint,
        }
      : m;

    if (!prev) {
      newMatches.push(merged);
      changedIds.push(merged.id);
    } else if (prev.homeScore !== merged.homeScore || prev.awayScore !== merged.awayScore) {
      scoreChanges.push({
        match: merged,
        previousScore: `${prev.homeScore} - ${prev.awayScore}`,
        newScore: `${merged.homeScore} - ${merged.awayScore}`,
      });
      changedIds.push(merged.id);
    }

    return merged;
  });

  // Preserve non-FCTV33 / non-Crifty live matches (e.g. Tennis ATP/WTA) from Agent 1
  const radarKeys = new Set(updatedRadar.map((m) => normMatchIdOrPair(m)));
  const radarIds = new Set(updatedRadar.map((m) => m.id));
  const preservedOtherLive = previousLiveMatches.filter((m) => {
    const isRadarSource =
      m.sourceLabel.startsWith('FCTV33') || m.sourceLabel.startsWith('Crifty TV');
    if (isRadarSource) return false;
    return !radarIds.has(m.id) && !radarKeys.has(normMatchIdOrPair(m));
  });

  // Strict deterministic league & time ordering — rows NEVER jump randomly
  const orderedLive = sortMatchesStrictly([...updatedRadar, ...preservedOtherLive]);

  return {
    liveMatches: orderedLive,
    newMatches,
    scoreChanges,
    fctv33Count: fctv33Matches.length,
    criftyCount: criftyMatches.length,
    changedIds,
    checkedAt: Date.now(),
  };
}
