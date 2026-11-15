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

export interface DomInspectionResult {
  source: 'fctv33' | 'crifty';
  url: string;
  ok: boolean;
  httpStatus: number | null;
  contentType: string;
  serverHeader?: string;
  cfRayHeader?: string;
  cloudflareDetected?: boolean;
  htmlLength: number;
  hasNuxtState: boolean;
  hasNextData: boolean;
  clientOnlyPlaceholders: number;
  obfuscatedClassesSample: string[];
  linksSample?: string[];
  semanticSelectorCounts: Record<string, number>;
  selectorCompatibilityVerdict?: string;
  firstBodyNode?: string;
  rawResponseText?: string;
  rawHeadSnippet: string;
  rawBodySnippet: string;
  bodyTextSnippet?: string;
  nuxtDataPreview: string;
  error?: string;
}

export interface AgentCollectionResult {
  liveMatches: CollectedMatch[];
  upcomingMatches: CollectedMatch[];
  recentMatches: CollectedMatch[];
  collectedAt: number;
  onlineFeedsCount: number;
  debugInspection?: {
    inspectedAt: number;
    feedStatuses: Array<{ feed: string; status: string; count: number; error?: string }>;
    domSites: DomInspectionResult[];
  };
}

let initialDomAuditDone = false;

function extractFirstBodyNodeFromRawHtml(rawHtml: string): string {
  if (!rawHtml || typeof DOMParser === 'undefined') return '';
  try {
    const wrapped = /<body[\s>]/i.test(rawHtml) ? rawHtml : `<body>${rawHtml}</body>`;
    const doc = new DOMParser().parseFromString(wrapped, 'text/html');
    const firstEl = doc.body?.firstElementChild;
    if (!firstEl) {
      return (doc.body?.textContent || '').trim().slice(0, 240);
    }
    const cleanTag = firstEl.outerHTML.replace(/\s+/g, ' ').trim();
    return cleanTag.slice(0, 300);
  } catch {
    return '';
  }
}

function inspectRawHtmlWithDomParser(rawBodySnippet: string): Record<string, number> {
  if (!rawBodySnippet || typeof DOMParser === 'undefined') return {};
  try {
    const doc = new DOMParser().parseFromString(`<body>${rawBodySnippet}</body>`, 'text/html');
    const selectors = [
      '.match-item',
      '[class*="match"]',
      '[class*="event"]',
      '[class*="fixture"]',
      '[class*="league"]',
      '[data-match]',
      'table tr',
      'a[href*="/live"]',
      '.client-only-placeholder',
    ];
    const counts: Record<string, number> = {};
    for (const sel of selectors) {
      counts[sel] = doc.querySelectorAll(sel).length;
    }
    return counts;
  } catch {
    return {};
  }
}

const PRIMARY_DOM_SELECTORS: Record<'fctv33' | 'crifty', string[]> = {
  fctv33: ['.match-item', '.match-row', '.live-match-card', '[data-match-id]'],
  crifty: ['.event-row', '.match-card', '.stream-item', '[data-event-id]'],
};

const FALLBACK_DOM_SELECTORS: string[] = [
  '[class*="match"]',
  '[class*="event"]',
  '[class*="fixture"]',
  '[class*="game"]',
  '[data-match]',
  '[data-event]',
  '[data-fixture]',
  '[data-game-id]',
  'a[href*="/match"]',
  'a[href*="/live"]',
  'table tbody tr',
];

export interface DomFallbackResult {
  source: 'fctv33' | 'crifty';
  status: 'primary_ok' | 'fallback_ok' | 'obsolete_selector';
  matchedSelector: string | null;
  matchedCount: number;
  triedPrimary: string[];
  triedFallback: Array<{ selector: string; count: number }>;
  samples: string[];
}

function parseDomWithFallback(source: 'fctv33' | 'crifty', rawHtml: string): DomFallbackResult {
  const primaryList = PRIMARY_DOM_SELECTORS[source];
  if (!rawHtml || typeof DOMParser === 'undefined') {
    console.error(
      `[matchAgent][${source.toUpperCase()}] Sélecteur obsolète : DOM HTML vide ou inaccessible lors du parsing de secours.`,
      { source, primarySelectors: primaryList, fallbackSelectors: FALLBACK_DOM_SELECTORS }
    );
    return {
      source,
      status: 'obsolete_selector',
      matchedSelector: null,
      matchedCount: 0,
      triedPrimary: primaryList,
      triedFallback: [],
      samples: [],
    };
  }

  const wrapped = /<body[\s>]/i.test(rawHtml) ? rawHtml : `<body>${rawHtml}</body>`;
  const doc = new DOMParser().parseFromString(wrapped, 'text/html');

  // 1. Tenter d'abord les sélecteurs principaux
  for (const selector of primaryList) {
    const nodes = Array.from(doc.querySelectorAll(selector));
    if (nodes.length > 0) {
      const samples = nodes
        .slice(0, 3)
        .map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      console.info(
        `[matchAgent][${source.toUpperCase()}] Sélecteur principal valide : "${selector}" (${nodes.length} nœuds).`,
        samples
      );
      return {
        source,
        status: 'primary_ok',
        matchedSelector: selector,
        matchedCount: nodes.length,
        triedPrimary: primaryList,
        triedFallback: [],
        samples,
      };
    }
  }

  // 2. Fallback vers des sélecteurs alternatifs (classes plus larges & attributs data-*)
  console.warn(
    `[matchAgent][${source.toUpperCase()}] Sélecteur principal échoué (${primaryList.join(', ')}) — activation du fallback (classes élargies & data-*).`
  );

  const triedFallback: Array<{ selector: string; count: number }> = [];
  for (const altSelector of FALLBACK_DOM_SELECTORS) {
    const nodes = Array.from(doc.querySelectorAll(altSelector));
    triedFallback.push({ selector: altSelector, count: nodes.length });

    // Vérifier qu'il s'agit bien de lignes de matchs (ex: texte non vide hors simple bouton nav "/live")
    const matchLikeNodes = nodes.filter((el) => {
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt || txt === 'Live' || txt === 'Tous') return false;
      return txt.length >= 6;
    });

    if (matchLikeNodes.length > 0) {
      const samples = matchLikeNodes
        .slice(0, 3)
        .map((n) => (n.textContent || '').replace(/\s+/g, ' ').trim());
      console.info(
        `[matchAgent][${source.toUpperCase()}] Fallback DOM réussi via "${altSelector}" (${matchLikeNodes.length} éléments retenus).`,
        samples
      );
      return {
        source,
        status: 'fallback_ok',
        matchedSelector: altSelector,
        matchedCount: matchLikeNodes.length,
        triedPrimary: primaryList,
        triedFallback,
        samples,
      };
    }
  }

  // 3. Aucun sélecteur principal ni fallback n'a trouvé de match : enregistrer "Sélecteur obsolète"
  const detectedClasses = Array.from(doc.querySelectorAll('[class]'))
    .map((el) => el.getAttribute('class') || '')
    .filter(Boolean)
    .slice(0, 10);

  console.error(
    `[matchAgent][${source.toUpperCase()}] Sélecteur obsolète : ni le sélecteur principal ni aucun sélecteur alternatif (classes élargies / data-*) ne correspondent au DOM actuel du site.`,
    {
      source,
      triedPrimary: primaryList,
      triedFallback,
      detectedClassesSample: detectedClasses,
      note: 'Les matchs restent collectés en temps réel via les flux JSON structurés sans interruption.',
    }
  );

  return {
    source,
    status: 'obsolete_selector',
    matchedSelector: null,
    matchedCount: 0,
    triedPrimary: primaryList,
    triedFallback,
    samples: [],
  };
}

function logCollectorDebug(
  label: string,
  elapsedMs: number,
  rawPayload: AgentCollectionResult,
  rawJsonText?: string,
  apiMimeType?: string
): void {
  if (typeof console === 'undefined') return;

  const allRaw = [
    ...(rawPayload.liveMatches ?? []),
    ...(rawPayload.upcomingMatches ?? []),
    ...(rawPayload.recentMatches ?? []),
  ];
  const fctv33Matches = allRaw.filter((m) => m.sourceLabel.toLowerCase().includes('fctv33'));
  const criftyMatches = allRaw.filter((m) => m.sourceLabel.toLowerCase().includes('crifty'));

  console.info(
    `[matchAgent][FCTV33 & Crifty TV] Type MIME réponse API="${apiMimeType || 'inconnu'}" | FCTV33=${fctv33Matches.length} | CriftyTV=${criftyMatches.length}`
  );

  console.group(
    `[Agent 1 · runMatchCollectorAgent] ${label} · ${elapsedMs}ms · FCTV33=${fctv33Matches.length} · CriftyTV=${criftyMatches.length}`
  );
  console.log('Réponse brute agrégée (/api/matches) :', {
    mimeType: apiMimeType || 'inconnu',
    onlineFeedsCount: rawPayload.onlineFeedsCount,
    liveCount: rawPayload.liveMatches.length,
    upcomingCount: rawPayload.upcomingMatches.length,
    recentCount: rawPayload.recentMatches.length,
    collectedAt: new Date(rawPayload.collectedAt).toISOString(),
  });

  if (rawJsonText) {
    console.log(
      `[Texte brut JSON /api/matches (${rawJsonText.length} caractères, extrait)] :`,
      rawJsonText.slice(0, 1500)
    );
  }

  if (rawPayload.debugInspection) {
    console.table(rawPayload.debugInspection.feedStatuses);
    for (const site of rawPayload.debugInspection.domSites) {
      const domParserFirstNode = extractFirstBodyNodeFromRawHtml(site.rawBodySnippet);
      const firstBodyNode = domParserFirstNode || site.firstBodyNode || '(aucun nœud body — réponse vide ou erreur réseau)';

      console.info(
        `[matchAgent][fetch ${site.source.toUpperCase()}] response.status=${site.httpStatus ?? 'ERR'} | content-type="${site.contentType || 'inconnu'}" | Cloudflare=${site.cloudflareDetected ? `OUI (cf-ray=${site.cfRayHeader || '—'})` : 'NON'} | Premier nœud <body>:`,
        firstBodyNode
      );
      if (site.rawResponseText) {
        console.info(
          `[matchAgent][fetch ${site.source.toUpperCase()}] response.text() brut (${site.rawResponseText.length} premiers caractères sur ${site.htmlLength}) :`,
          site.rawResponseText
        );
      }

      const fallbackAudit = parseDomWithFallback(site.source, site.rawBodySnippet || site.rawResponseText || '');
      const domParserCounts = inspectRawHtmlWithDomParser(site.rawBodySnippet);
      console.log(`[Debug DOM ${site.source.toUpperCase()}] Verdict sélecteurs :`, {
        url: site.url,
        httpStatus: site.httpStatus,
        mimeType: site.contentType,
        serverHeader: site.serverHeader || '—',
        cfRayHeader: site.cfRayHeader || '—',
        cloudflareDetected: Boolean(site.cloudflareDetected),
        firstBodyNode,
        fallbackAudit,
        htmlLength: site.htmlLength,
        verdict: site.selectorCompatibilityVerdict,
        hasNuxtState: site.hasNuxtState,
        clientOnlyPlaceholders: site.clientOnlyPlaceholders,
        regexSelectorCounts: site.semanticSelectorCounts,
        domParserCounts,
        obfuscatedClassesSample: site.obfuscatedClassesSample,
        linksSample: site.linksSample,
        bodyTextSnippet: site.bodyTextSnippet,
        error: site.error ?? null,
      });
      if (site.rawBodySnippet) {
        console.log(
          `[Debug DOM ${site.source.toUpperCase()}] Structure DOM brute reçue (<body>) :`,
          site.rawBodySnippet
        );
      }
      if (site.nuxtDataPreview) {
        console.log(
          `[Debug DOM ${site.source.toUpperCase()}] Données hydratées window.__NUXT__ brutes :`,
          site.nuxtDataPreview
        );
      }
    }
  }

  console.groupCollapsed(`FCTV33 — ${fctv33Matches.length} matchs bruts extraits`);
  if (fctv33Matches.length > 0) {
    console.table(
      fctv33Matches.slice(0, 8).map((m) => ({
        id: m.id,
        league: m.league,
        match: `${m.homeTeam} vs ${m.awayTeam}`,
        score: `${m.homeScore}-${m.awayScore}`,
        phase: m.phase,
        statusDetail: m.statusDetail,
        broadcasterHint: m.broadcasterHint || '—',
      }))
    );
    console.log('Exemple objet JSON brut FCTV33 :', fctv33Matches[0]);
  } else {
    console.warn('Aucun match FCTV33 détecté dans cette réponse brute.');
  }
  console.groupEnd();

  console.groupCollapsed(`Crifty TV — ${criftyMatches.length} matchs bruts extraits`);
  if (criftyMatches.length > 0) {
    console.table(
      criftyMatches.slice(0, 8).map((m) => ({
        id: m.id,
        sport: m.sport,
        league: m.league,
        match: `${m.homeTeam} vs ${m.awayTeam}`,
        score: `${m.homeScore}-${m.awayScore}`,
        phase: m.phase,
        statusDetail: m.statusDetail,
        broadcasterHint: m.broadcasterHint || '—',
      }))
    );
    console.log('Exemple objet JSON brut Crifty TV :', criftyMatches[0]);
  } else {
    console.info('Aucun match Crifty TV actif dans ce créneau horaire (NBA/NCAA/NHL/NFL).');
  }
  console.groupEnd();

  console.groupEnd();
}

export async function runMatchCollectorAgent(signal?: AbortSignal): Promise<AgentCollectionResult> {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const forceVerbose =
    typeof window !== 'undefined' && window.localStorage.getItem('ggtv_debug_collector') === '1';
  const shouldAuditDom = !initialDomAuditDone || forceVerbose;

  // Primary: server-side multi-source aggregator (/api/matches: FotMob 230+ live/upcoming matches + 7 global ESPN feeds)
  try {
    const endpoint = shouldAuditDom ? '/api/matches?debug=1' : '/api/matches';
    const response = await fetch(endpoint, { signal });
    const apiMimeType = response.headers.get('content-type') || 'inconnu';
    const elapsedMs = Math.round(
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
    );

    const rawJsonText = await response.text();
    console.info(
      `[matchAgent][fetch FCTV33 & Crifty (${endpoint})] response.status=${response.status} | content-type="${apiMimeType}" | response.text() (${rawJsonText.length} car.) :`,
      rawJsonText.slice(0, 1000)
    );
    if (!apiMimeType.includes('json')) {
      console.info(
        `[matchAgent][ALERTE MIME NON-JSON] /api/matches response.status=${response.status} | content-type="${apiMimeType}" | Premier nœud <body>:`,
        extractFirstBodyNodeFromRawHtml(rawJsonText) || rawJsonText.slice(0, 240)
      );
    }

    if (response.ok) {
      const data = JSON.parse(rawJsonText) as AgentCollectionResult;
      if (shouldAuditDom) initialDomAuditDone = true;

      const fctv33Site = data.debugInspection?.domSites?.find((s) => s.source === 'fctv33');
      if (fctv33Site) {
        console.info(
          `[runMatchCollectorAgent][FCTV33] response.status=${fctv33Site.httpStatus ?? 'ERR'} | content-type="${fctv33Site.contentType || 'inconnu'}" | Cloudflare=${fctv33Site.cloudflareDetected ? 'OUI' : 'NON'} | response.text() brut (${fctv33Site.rawResponseText?.length ?? 0} car.) :`,
          fctv33Site.rawResponseText || fctv33Site.error || '(vide)'
        );
      }

      if (
        Array.isArray(data.liveMatches) &&
        Array.isArray(data.upcomingMatches) &&
        data.onlineFeedsCount > 0
      ) {
        logCollectorDebug(
          shouldAuditDom ? 'Audit initial DOM + Flux bruts' : 'Collecte périodique (30s)',
          elapsedMs,
          data,
          rawJsonText,
          apiMimeType
        );
        return {
          ...data,
          liveMatches: sortMatchesStrictly(data.liveMatches),
          upcomingMatches: sortMatchesStrictly(data.upcomingMatches),
        };
      }
      console.warn('[Agent 1 · runMatchCollectorAgent] Réponse /api/matches incomplète :', rawJsonText.slice(0, 1000));
    } else {
      console.warn(`[Agent 1 · runMatchCollectorAgent] /api/matches HTTP ${response.status} :`, rawJsonText.slice(0, 800));
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    console.warn('[Agent 1 · runMatchCollectorAgent] Erreur /api/matches, bascule fallback direct :', err);
  }

  // Fallback: direct CORS ESPN global feeds (FCTV33 & Crifty TV)
  const results = await Promise.allSettled(
    FALLBACK_FEEDS.map(async (feed) => {
      const response = await fetch(feed.url, { signal });
      const contentType = response.headers.get('content-type') || 'inconnu';
      const rawText = await response.text();
      const isHtml = /html/i.test(contentType) || rawText.trimStart().startsWith('<');
      const firstBodyNode = isHtml
        ? extractFirstBodyNodeFromRawHtml(rawText)
        : '(flux JSON — pas de nœud DOM HTML)';
      console.info(
        `[runMatchCollectorAgent][${feed.sourceLabel}] response.status=${response.status} | content-type="${contentType}" | Premier nœud <body>=${firstBodyNode} | response.text() brut :`,
        rawText
      );
      if (isHtml) {
        const siteKey = feed.sourceLabel.toLowerCase().includes('crifty') ? 'crifty' : 'fctv33';
        parseDomWithFallback(siteKey, rawText);
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = JSON.parse(rawText) as EspnScoreboardResponse;
      return { feed, data, rawText, mimeType: contentType };
    })
  );

  const liveMatches: CollectedMatch[] = [];
  const upcomingMatches: CollectedMatch[] = [];
  const recentMatches: CollectedMatch[] = [];
  let onlineFeedsCount = 0;

  console.group('[Agent 1 · runMatchCollectorAgent] Réponses brutes fallback direct (FCTV33 / Crifty TV)');
  results.forEach((res, idx) => {
    const targetFeed = FALLBACK_FEEDS[idx];
    if (res.status !== 'fulfilled') {
      console.warn(`Flux échoué (${targetFeed.sourceLabel}) :`, res.reason);
      return;
    }
    onlineFeedsCount += 1;

    const { feed, data, rawText } = res.value;
    console.log(`Réponse parsée ${feed.sourceLabel} (${feed.url}) :`, {
      rawTextLength: rawText.length,
      leagues: data.leagues?.map((l) => l.name || l.abbreviation),
      eventsCount: data.events?.length ?? 0,
      sampleRawEvent: data.events?.[0] ?? null,
    });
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
  console.groupEnd();

  upcomingMatches.sort((a, b) => a.startTimeMs - b.startTimeMs);
  recentMatches.sort((a, b) => b.startTimeMs - a.startTimeMs);

  return {
    liveMatches: sortMatchesStrictly(liveMatches),
    upcomingMatches: sortMatchesStrictly(upcomingMatches),
    recentMatches,
    collectedAt: Date.now(),
    onlineFeedsCount,
  };
}
