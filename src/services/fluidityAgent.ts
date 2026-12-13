import type { FamelackChannel } from '@/src/services/famelackApi';
import type { ChannelHealth, FluidityStatus } from '@/src/types/tv';

const RECOVERABLE_ERROR_CODES = new Set([0, 403, 404]);
const HUHU_PORTAL_HOSTS = ['huhu.to', 'kool.to', 'oha.to', 'www2.vavoo.to'] as const;

export interface MirrorCandidate {
  kind: 'stream' | 'huhu';
  url: string;
}

export interface FailoverProbeOutcome {
  ok: boolean;
  httpCode: number;
  latencyMs: number | null;
  attempts: number;
  usedMirror: boolean;
  activeSourceUrl?: string;
  recoveryNote?: string;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isRecoverableCode(code: number | null | undefined): boolean {
  return typeof code === 'number' && RECOVERABLE_ERROR_CODES.has(code);
}

function expandHuhuPortalMirrors(rawUrl: string): string[] {
  const match = rawUrl.match(
    /^https?:\/\/(?:huhu|kool|oha|www2?\.vavoo)\.to\/live\/play\/([^/?#]+)/i
  );
  if (!match?.[1]) return [rawUrl];
  const channelId = match[1];
  const list = [rawUrl];
  for (const host of HUHU_PORTAL_HOSTS) {
    const alt = `https://${host}/live/play/${channelId}`;
    if (!list.includes(alt)) list.push(alt);
  }
  return list;
}

/**
 * Collecte toutes les sources disponibles et miroirs de secours d'une chaîne dans l'ordre optimal.
 */
export function collectChannelMirrors(channel: FamelackChannel): MirrorCandidate[] {
  const seen = new Set<string>();
  const mirrors: MirrorCandidate[] = [];

  const pushMirror = (kind: 'stream' | 'huhu', url?: string) => {
    if (!url || typeof url !== 'string' || seen.has(url)) return;
    seen.add(url);
    mirrors.push({ kind, url });
  };

  (channel.sources?.streams ?? []).forEach((u) => pushMirror('stream', u));

  if (channel.huhuPlayUrl) {
    expandHuhuPortalMirrors(channel.huhuPlayUrl).forEach((u) => pushMirror('huhu', u));
  }

  (channel.backupHuhuPlayUrls ?? []).forEach((u) => {
    expandHuhuPortalMirrors(u).forEach((alt) => pushMirror('huhu', alt));
  });

  return mirrors;
}

/**
 * Sonde un candidat précis côté navigateur via les proxys du serveur (/api/huhu-resolve ou /api/hls-proxy),
 * sans exposer le navigateur aux erreurs CORS et avec gestion propre des codes HTTP 403 / 404 / 0.
 */
async function probeMirrorViaRelay(
  candidate: MirrorCandidate,
  signal?: AbortSignal
): Promise<{ ok: boolean; httpCode: number; latencyMs: number | null; resolvedUrl?: string }> {
  const started = Date.now();
  const ctl = new AbortController();
  const abortTimer = setTimeout(() => ctl.abort(), 3500);
  const onOuterAbort = () => ctl.abort();
  signal?.addEventListener('abort', onOuterAbort, { once: true });

  try {
    let probeTarget = candidate.url;
    if (candidate.kind === 'huhu') {
      const resolveRes = await fetch(
        `/api/huhu-resolve?url=${encodeURIComponent(candidate.url)}`,
        { signal: ctl.signal }
      );
      if (!resolveRes.ok) {
        return { ok: false, httpCode: resolveRes.status, latencyMs: null };
      }
      const data = (await resolveRes.json()) as { streamUrl?: string; proxyUrl?: string };
      if (!data.proxyUrl || !data.streamUrl) {
        return { ok: false, httpCode: 404, latencyMs: null };
      }
      probeTarget = data.streamUrl;
      const proxyRes = await fetch(data.proxyUrl, { method: 'HEAD', signal: ctl.signal }).catch(
        () => fetch(data.proxyUrl!, { signal: ctl.signal })
      );
      const latencyMs = Date.now() - started;
      if (proxyRes.ok) {
        return { ok: true, httpCode: proxyRes.status, latencyMs, resolvedUrl: probeTarget };
      }
      return { ok: false, httpCode: proxyRes.status, latencyMs: null };
    }

    const proxyUrl = `/api/hls-proxy?url=${encodeURIComponent(candidate.url)}`;
    const res = await fetch(proxyUrl, { method: 'HEAD', signal: ctl.signal });
    const latencyMs = Date.now() - started;
    if (res.ok) {
      return { ok: true, httpCode: res.status, latencyMs, resolvedUrl: candidate.url };
    }
    return { ok: false, httpCode: res.status, latencyMs: null };
  } catch {
    // 0 = erreur réseau, timeout ou blocage connexion
    return { ok: false, httpCode: 0, latencyMs: null };
  } finally {
    clearTimeout(abortTimer);
    signal?.removeEventListener('abort', onOuterAbort);
  }
}

/**
 * Tente automatiquement une reconnexion (avec backoff) puis un basculement séquentiel
 * sur les miroirs de la chaîne si le flux retourne HTTP 403, 404 ou 0.
 */
export async function attemptChannelReconnectOrFailover(
  channel: FamelackChannel,
  initialHttpCode: number | null,
  signal?: AbortSignal,
  baseAttempts = 1
): Promise<FailoverProbeOutcome> {
  const mirrors = collectChannelMirrors(channel);
  if (mirrors.length === 0) {
    return {
      ok: false,
      httpCode: initialHttpCode ?? 0,
      latencyMs: null,
      attempts: baseAttempts,
      usedMirror: false,
      recoveryNote: 'Aucune source alternative configurée',
    };
  }

  let attempts = baseAttempts;
  let lastHttpCode = initialHttpCode ?? 0;

  // Phase 1 : Reconnexion courte sur le flux principal si échec 404 ou 0 (micro-coupure réseau)
  if (initialHttpCode === 0 || initialHttpCode === 404) {
    await sleep(300, signal);
    if (signal?.aborted) {
      return { ok: false, httpCode: lastHttpCode, latencyMs: null, attempts, usedMirror: false };
    }
    attempts += 1;
    const reconnect = await probeMirrorViaRelay(mirrors[0], signal);
    lastHttpCode = reconnect.httpCode;
    if (reconnect.ok) {
      return {
        ok: true,
        httpCode: reconnect.httpCode,
        latencyMs: reconnect.latencyMs,
        attempts,
        usedMirror: false,
        activeSourceUrl: reconnect.resolvedUrl ?? mirrors[0].url,
        recoveryNote: `Reconnexion automatique réussie après erreur ${initialHttpCode}`,
      };
    }
  }

  // Phase 2 : Basculement vers chaque source miroir disponible (sur 403, 404 ou 0)
  for (let i = 1; i < mirrors.length; i += 1) {
    if (signal?.aborted) break;
    const mirror = mirrors[i];
    attempts += 1;
    const res = await probeMirrorViaRelay(mirror, signal);
    lastHttpCode = res.httpCode;

    if (res.ok) {
      return {
        ok: true,
        httpCode: res.httpCode,
        latencyMs: res.latencyMs,
        attempts,
        usedMirror: true,
        activeSourceUrl: res.resolvedUrl ?? mirror.url,
        recoveryNote: `Basculement automatique vers miroir #${i + 1} (après erreur ${initialHttpCode ?? 0})`,
      };
    }

    // Pause brève entre tentatives sur erreur réseau 0
    if (res.httpCode === 0 && i + 1 < mirrors.length) {
      await sleep(200, signal);
    }
  }

  return {
    ok: false,
    httpCode: lastHttpCode,
    latencyMs: null,
    attempts,
    usedMirror: mirrors.length > 1,
    recoveryNote: `Échec après ${attempts} tentatives (HTTP ${lastHttpCode})`,
  };
}

/**
 * Requête POST /api/stream-health avec reconnexion automatique si l'API elle-même renvoie 403, 404 ou 0.
 */
async function postStreamHealthWithRetry(
  payload: unknown,
  signal?: AbortSignal,
  maxRetries = 2
): Promise<ChannelHealth[]> {
  let attempt = 0;

  while (attempt <= maxRetries) {
    if (signal?.aborted) return [];
    attempt += 1;
    try {
      const res = await fetch('/api/stream-health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      });

      if (res.ok) {
        const data = (await res.json()) as { results?: ChannelHealth[] };
        return data.results ?? [];
      }

      if (isRecoverableCode(res.status) && attempt <= maxRetries) {
        await sleep(350 * attempt, signal);
        continue;
      }

      throw new Error(`Fluidity HTTP ${res.status}`);
    } catch (err) {
      if (signal?.aborted) throw err;
      if (attempt <= maxRetries) {
        await sleep(350 * attempt, signal);
        continue;
      }
      throw err;
    }
  }

  return [];
}

const HEALTH_FRESHNESS_MS = 90_000;

export function sortChannelsByFluidity(
  channels: FamelackChannel[],
  healthMap: Record<string, ChannelHealth>
): FamelackChannel[] {
  const rank = (ch: FamelackChannel): number => {
    const h = healthMap[ch.nanoid];
    if (!h) return 2;
    if (h.status === 'fluide') return 0;
    if (h.status === 'moyen') return 1;
    return 3;
  };
  return [...channels].sort((a, b) => {
    const rDiff = rank(a) - rank(b);
    if (rDiff !== 0) return rDiff;
    const latA = healthMap[a.nanoid]?.latencyMs ?? 99999;
    const latB = healthMap[b.nanoid]?.latencyMs ?? 99999;
    if (latA !== latB) return latA - latB;
    return (b.mirrorCount ?? 1) - (a.mirrorCount ?? 1);
  });
}

/**
 * Agent principal d'évaluation de santé des flux :
 * 1. Envoie toutes les sources + miroirs à /api/stream-health (avec reconnexion sur 403/404/0).
 * 2. Si un flux reste en erreur 403, 404 ou 0 après le sondage serveur, déclenche une
 *    reconnexion / bascule vers un miroir côté client pour trouver un flux opérationnel.
 */
export async function runFluidityAgent(
  channels: FamelackChannel[],
  signal?: AbortSignal,
  options?: { force?: boolean; existingHealth?: Record<string, ChannelHealth> }
): Promise<ChannelHealth[]> {
  const now = Date.now();
  const force = Boolean(options?.force);
  const existingHealth = options?.existingHealth;

  const candidates = channels
    .filter((c) => {
      const hasSource =
        Boolean(c.huhuPlayUrl) ||
        Boolean(c.backupHuhuPlayUrls?.length) ||
        Boolean(c.sources.streams?.length);
      if (!hasSource) return false;
      if (!force && existingHealth?.[c.nanoid]) {
        const age = now - existingHealth[c.nanoid].checkedAt;
        if (age < HEALTH_FRESHNESS_MS) return false;
      }
      return true;
    })
    .slice(0, 12);

  if (candidates.length === 0) return [];

  const candidateById = new Map(candidates.map((c) => [c.nanoid, c]));

  const results = await postStreamHealthWithRetry(
    {
      items: candidates.map((c) => ({
        id: c.nanoid,
        huhuPlayUrl: c.huhuPlayUrl,
        backupHuhuPlayUrls: c.backupHuhuPlayUrls,
        streamUrl: c.sources.streams?.[0],
        mirrorUrls: c.sources.streams?.slice(1),
      })),
    },
    signal
  );

  // Pour les chaînes encore hors ligne suite à 403, 404 ou 0, on tente un secours miroir / reconnexion supplémentaire
  const recoveredResults = await Promise.all(
    results.map(async (item): Promise<ChannelHealth> => {
      if (item.status !== 'hors_ligne') return item;
      const errCode = item.httpCode ?? 0;
      if (!isRecoverableCode(errCode)) return item;

      const ch = candidateById.get(item.id);
      if (!ch) return item;

      const recovery = await attemptChannelReconnectOrFailover(
        ch,
        errCode,
        signal,
        item.attempts ?? 1
      );

      if (recovery.ok) {
        const status: FluidityStatus =
          (recovery.latencyMs ?? 9999) <= 1200 ? 'fluide' : 'moyen';
        return {
          id: item.id,
          status,
          latencyMs: recovery.latencyMs,
          checkedAt: Date.now(),
          httpCode: recovery.httpCode,
          attempts: recovery.attempts,
          usedMirror: recovery.usedMirror,
          activeSourceUrl: recovery.activeSourceUrl,
          recoveryNote: recovery.recoveryNote,
        };
      }

      return {
        ...item,
        attempts: recovery.attempts,
        recoveryNote: recovery.recoveryNote ?? item.recoveryNote,
      };
    })
  );

  return recoveredResults;
}

export interface StreamMonitorDecision {
  action: 'reconnect' | 'switch_mirror' | 'exhausted';
  nextMirrorIndex: number;
  nextMirror?: MirrorCandidate;
  delayMs: number;
  health: ChannelHealth;
}

/**
 * Moniteur d'état par chaîne utilisé pendant la lecture vidéo :
 * suit les erreurs 403, 404 et 0 pour décider immédiatement entre une reconnexion
 * avec backoff ou un basculement automatique vers le miroir suivant.
 */
export class StreamHealthMonitor {
  private readonly retryCounts = new Map<string, number>();
  private readonly mirrorIndices = new Map<string, number>();
  private readonly maxReconnectsPerMirror = 1;

  reset(channelId: string): void {
    this.retryCounts.delete(channelId);
    this.mirrorIndices.delete(channelId);
  }

  getActiveMirrorIndex(channelId: string): number {
    return this.mirrorIndices.get(channelId) ?? 0;
  }

  registerFailure(
    channel: FamelackChannel,
    httpCode: number,
    mirrorsOverride?: MirrorCandidate[]
  ): StreamMonitorDecision {
    const mirrors = mirrorsOverride ?? collectChannelMirrors(channel);
    const currentIdx = this.mirrorIndices.get(channel.nanoid) ?? 0;
    const retriesOnCurrent = (this.retryCounts.get(channel.nanoid) ?? 0) + 1;
    const now = Date.now();

    // Erreurs réseau (0) ou indisponibilité temporaire (404) : 1 reconnexion rapide avant bascule miroir
    if ((httpCode === 0 || httpCode === 404) && retriesOnCurrent <= this.maxReconnectsPerMirror) {
      this.retryCounts.set(channel.nanoid, retriesOnCurrent);
      return {
        action: 'reconnect',
        nextMirrorIndex: currentIdx,
        nextMirror: mirrors[currentIdx],
        delayMs: httpCode === 0 ? 450 : 250,
        health: {
          id: channel.nanoid,
          status: 'moyen',
          latencyMs: null,
          checkedAt: now,
          httpCode,
          attempts: retriesOnCurrent,
          usedMirror: currentIdx > 0,
          recoveryNote: `Reconnexion suite erreur HTTP ${httpCode}…`,
        },
      };
    }

    // Erreur 403 ou reconnexion épuisée -> bascule vers le prochain miroir disponible
    const nextIdx = currentIdx + 1;
    if (nextIdx < mirrors.length) {
      this.mirrorIndices.set(channel.nanoid, nextIdx);
      this.retryCounts.set(channel.nanoid, 0);
      return {
        action: 'switch_mirror',
        nextMirrorIndex: nextIdx,
        nextMirror: mirrors[nextIdx],
        delayMs: 120,
        health: {
          id: channel.nanoid,
          status: 'moyen',
          latencyMs: null,
          checkedAt: now,
          httpCode,
          attempts: nextIdx + 1,
          usedMirror: true,
          activeSourceUrl: mirrors[nextIdx].url,
          recoveryNote: `Basculement miroir #${nextIdx + 1} (HTTP ${httpCode})`,
        },
      };
    }

    return {
      action: 'exhausted',
      nextMirrorIndex: currentIdx,
      delayMs: 0,
      health: {
        id: channel.nanoid,
        status: 'hors_ligne',
        latencyMs: null,
        checkedAt: now,
        httpCode,
        attempts: mirrors.length + retriesOnCurrent,
        usedMirror: mirrors.length > 1,
        recoveryNote: `Tous les miroirs indisponibles (HTTP ${httpCode})`,
      },
    };
  }
}

export function createStreamHealthMonitor(): StreamHealthMonitor {
  return new StreamHealthMonitor();
}
