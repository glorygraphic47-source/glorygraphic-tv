import type { IncomingMessage, ServerResponse } from 'node:http';
import { isValidPublicProxyUrl, openProxiedHttpStream } from './_lib/vpnStore.js';

const PORTAL_HOSTS = ['huhu.to', 'kool.to', 'oha.to', 'www2.vavoo.to'] as const;

interface ResolvedPortalCandidate {
  streamUrl: string;
  name: string;
  format: string;
  portal: string;
}

function extractPortalPlayId(playUrl: string): { host: string; id: string } | null {
  try {
    const parsed = new URL(playUrl);
    const host = parsed.hostname.toLowerCase();
    const allowed = ['huhu.to', 'kool.to', 'oha.to', 'www2.vavoo.to', 'www.vavoo.to', 'vavoo.to'];
    if (!allowed.includes(host)) return null;
    const match = parsed.pathname.match(/^\/live\/play\/([^/]+)/);
    if (!match?.[1]) return null;
    return {
      host: host === 'vavoo.to' || host === 'www.vavoo.to' ? 'www2.vavoo.to' : host,
      id: match[1],
    };
  } catch {
    return null;
  }
}

async function resolveFromPortal(
  host: string,
  channelId: string,
  signal: AbortSignal
): Promise<ResolvedPortalCandidate | null> {
  const targetPlay = `https://${host}/live/play/${channelId}`;
  const upstream = await fetch(
    `https://${host}/live/resolve?url=${encodeURIComponent(targetPlay)}`,
    {
      headers: { 'User-Agent': 'VAVOO/2.6' },
      cache: 'no-store',
      signal,
    }
  );
  if (!upstream.ok) return null;
  const data = (await upstream.json()) as {
    url?: string;
    name?: string;
    format?: string;
  };
  if (!data?.url) return null;
  return {
    streamUrl: data.url,
    name: data.name ?? '',
    format: data.format ?? 'hls',
    portal: host,
  };
}

/**
 * Lightweight parallel probe to verify if a resolved stream URL actually responds (200/206)
 * instead of returning an immediate 403/404 from an inactive /sunshine/ edge.
 */
async function probeStreamReadable(
  streamUrl: string,
  userAgent: string,
  signal: AbortSignal
): Promise<'ok' | 'dead' | 'slow'> {
  const r = await fetch(streamUrl, {
    headers: {
      'User-Agent': userAgent,
      Accept: '*/*',
    },
    redirect: 'follow',
    signal,
  });

  if (r.status === 403 || r.status === 404 || r.status === 410 || r.status === 451 || r.status >= 500) {
    await r.body?.cancel().catch(() => {});
    return 'dead';
  }

  if (r.status < 200 || r.status >= 300) {
    await r.body?.cancel().catch(() => {});
    return 'slow';
  }

  if (!r.body) return 'ok';
  const reader = r.body.getReader();
  try {
    const first = await reader.read();
    await reader.cancel().catch(() => {});
    return first.value && first.value.byteLength > 0 ? 'ok' : 'slow';
  } catch {
    await reader.cancel().catch(() => {});
    return 'slow';
  }
}

async function probeResolvedStream(streamUrl: string): Promise<'ok' | 'dead' | 'unknown'> {
  const isPortalEdge = /\/sunshine\/|:8008\//i.test(streamUrl);
  const firstUa = isPortalEdge
    ? 'VAVOO/2.6'
    : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36';
  const secondUa = isPortalEdge
    ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
    : 'VAVOO/2.6';

  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 3000);
  try {
    const firstOutcome = await probeStreamReadable(streamUrl, firstUa, ctl.signal);
    if (firstOutcome === 'ok') return 'ok';
    if (firstOutcome === 'dead') {
      const secondOutcome = await probeStreamReadable(streamUrl, secondUa, ctl.signal);
      if (secondOutcome === 'ok') return 'ok';
      if (secondOutcome === 'dead') return 'dead';
    }
    return 'unknown';
  } catch {
    return 'unknown';
  } finally {
    clearTimeout(t);
  }
}

async function probeResolvedStreamViaVpn(
  streamUrl: string,
  vpnProxy: string
): Promise<'ok' | 'dead' | 'unknown'> {
  const isPortalEdge = /\/sunshine\/|:8008\//i.test(streamUrl);
  const ua = isPortalEdge
    ? 'VAVOO/2.6'
    : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36';
  try {
    const resp = await openProxiedHttpStream(streamUrl, vpnProxy, { 'User-Agent': ua }, 2800);
    if (
      resp.statusCode === 403 ||
      resp.statusCode === 404 ||
      resp.statusCode === 410 ||
      resp.statusCode === 451 ||
      resp.statusCode >= 500
    ) {
      resp.cleanup();
      return 'dead';
    }
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      resp.cleanup();
      return 'unknown';
    }
    const gotBytes = await new Promise<boolean>((resolve) => {
      const t = setTimeout(() => {
        resp.cleanup();
        resolve(false);
      }, 2200);
      resp.stream.once('data', (chunk: Buffer) => {
        clearTimeout(t);
        resp.cleanup();
        resolve(Boolean(chunk && chunk.length > 0));
      });
      resp.stream.once('end', () => {
        clearTimeout(t);
        resp.cleanup();
        resolve(false);
      });
      resp.stream.once('error', () => {
        clearTimeout(t);
        resp.cleanup();
        resolve(false);
      });
    });
    return gotBytes ? 'ok' : 'unknown';
  } catch {
    return 'unknown';
  }
}

function toHlsProxyUrl(streamUrl: string, vpnProxy: string): string {
  return vpnProxy
    ? `/api/hls-proxy?url=${encodeURIComponent(streamUrl)}&vpnProxy=${encodeURIComponent(vpnProxy)}`
    : `/api/hls-proxy?url=${encodeURIComponent(streamUrl)}`;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9500);

  try {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const playUrl = urlObj.searchParams.get('url') || '';
    const rawVpnProxy = (urlObj.searchParams.get('vpnProxy') || '').trim();
    const validVpnProxy = rawVpnProxy && isValidPublicProxyUrl(rawVpnProxy) ? rawVpnProxy : '';
    const extracted = extractPortalPlayId(playUrl);

    if (!extracted) {
      res.statusCode = 400;
      res.end(
        JSON.stringify({ error: 'URL de portail invalide (huhu.to / kool.to / oha.to / vavoo.to)' })
      );
      return;
    }

    const orderedHosts = [
      extracted.host,
      ...PORTAL_HOSTS.filter((h) => h !== extracted.host),
    ];

    // Query all 4 portals in parallel so failover across Huhu/Kool/Oha/Vavoo is fast (<3s total)
    const settled = await Promise.allSettled(
      orderedHosts.map(async (host) => {
        const subController = new AbortController();
        const subTimer = setTimeout(() => subController.abort(), 3200);
        const onMainAbort = () => subController.abort();
        controller.signal.addEventListener('abort', onMainAbort, { once: true });
        try {
          return await resolveFromPortal(host, extracted.id, subController.signal);
        } finally {
          clearTimeout(subTimer);
          controller.signal.removeEventListener('abort', onMainAbort);
        }
      })
    );

    const candidates: ResolvedPortalCandidate[] = [];
    const seenCandidateUrls = new Set<string>();
    for (const item of settled) {
      if (item.status === 'fulfilled' && item.value && !seenCandidateUrls.has(item.value.streamUrl)) {
        seenCandidateUrls.add(item.value.streamUrl);
        candidates.push(item.value);
      }
    }

    if (candidates.length === 0) {
      res.statusCode = 404;
      res.end(
        JSON.stringify({ error: 'Aucun flux actif trouvé sur Huhu.to / Kool.to / Oha.to / Vavoo.to' })
      );
      return;
    }

    let primary: ResolvedPortalCandidate | null = null;
    const verifiedWorking: ResolvedPortalCandidate[] = [];
    const fallbackUnknown: ResolvedPortalCandidate[] = [];

    if (!validVpnProxy) {
      // Probe EVERY unique token URL in parallel (since kool/oha/vavoo issue distinct /sunshine/ tokens on the same IP)
      const statuses = await Promise.all(
        candidates.map((cand) => probeResolvedStream(cand.streamUrl))
      );
      candidates.forEach((cand, idx) => {
        const status = statuses[idx];
        if (status === 'ok') {
          verifiedWorking.push(cand);
          if (!primary) primary = cand;
        } else if (status === 'unknown') {
          fallbackUnknown.push(cand);
        }
      });
    } else {
      // Probe up to 3 portal candidates directly via the active VPN tunnel
      const vpnStatuses = await Promise.all(
        candidates.slice(0, 3).map((cand) => probeResolvedStreamViaVpn(cand.streamUrl, validVpnProxy))
      );
      candidates.forEach((cand, idx) => {
        const status = idx < vpnStatuses.length ? vpnStatuses[idx] : 'unknown';
        if (status === 'ok') {
          verifiedWorking.push(cand);
          if (!primary) primary = cand;
        } else if (status === 'unknown') {
          fallbackUnknown.push(cand);
        }
      });
      if (!primary && fallbackUnknown.length === 0) {
        // Keep first candidate as fallback in case the proxy throttled parallel probes
        fallbackUnknown.push(candidates[0]);
      }
    }

    if (!primary && fallbackUnknown.length > 0) {
      primary = fallbackUnknown[0];
    }

    if (!primary) {
      // All resolved portals explicitly returned 403/404 (inactive event channel)
      res.statusCode = 403;
      res.end(
        JSON.stringify({
          error: 'Ce canal événementiel Huhu/Vavoo est actuellement hors diffusion (403).',
        })
      );
      return;
    }

    const allOrdered = [
      primary,
      ...verifiedWorking.filter((c) => c.streamUrl !== primary!.streamUrl),
      ...fallbackUnknown.filter((c) => c.streamUrl !== primary!.streamUrl),
    ];

    const seenProxyTargets = new Set<string>([primary.streamUrl]);
    const backupProxyUrls: string[] = [];
    for (const c of allOrdered.slice(1)) {
      if (!seenProxyTargets.has(c.streamUrl)) {
        seenProxyTargets.add(c.streamUrl);
        backupProxyUrls.push(toHlsProxyUrl(c.streamUrl, validVpnProxy));
      }
    }

    const proxyUrl = toHlsProxyUrl(primary.streamUrl, validVpnProxy);

    res.statusCode = 200;
    res.end(
      JSON.stringify({
        streamUrl: primary.streamUrl,
        proxyUrl,
        backupProxyUrls,
        name: primary.name,
        format: primary.format,
        portal: primary.portal,
      })
    );
  } catch (err) {
    res.statusCode = 502;
    res.end(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Erreur de résolution du flux',
      })
    );
  } finally {
    clearTimeout(timer);
  }
}
