import type { IncomingMessage, ServerResponse } from 'node:http';
import { isValidPublicProxyUrl } from './_lib/vpnStore.js';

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
 * Lightweight probe to verify if a resolved stream URL actually responds (200/206)
 * instead of returning an immediate 403/404 from an inactive /sunshine/ edge.
 */
async function probeResolvedStream(streamUrl: string): Promise<'ok' | 'dead' | 'unknown'> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 1800);
  try {
    const r = await fetch(streamUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
        Accept: '*/*',
      },
      redirect: 'manual',
      signal: ctl.signal,
    });
    await r.body?.cancel().catch(() => {});
    if (r.status >= 200 && r.status < 400) return 'ok';
    if (r.status === 403 || r.status === 404 || r.status === 410 || r.status === 451) {
      // Retry quickly with VAVOO UA before declaring dead
      const r2 = await fetch(streamUrl, {
        headers: { 'User-Agent': 'VAVOO/2.6', Accept: '*/*' },
        redirect: 'manual',
        signal: ctl.signal,
      });
      await r2.body?.cancel().catch(() => {});
      if (r2.status >= 200 && r2.status < 400) return 'ok';
      return 'dead';
    }
    return 'unknown';
  } catch {
    return 'unknown';
  } finally {
    clearTimeout(t);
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
    for (const item of settled) {
      if (item.status === 'fulfilled' && item.value) {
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
      // Probe unique origin hosts to avoid picking a dead 403 edge if another portal has a working 200 host
      const checkedHosts = new Map<string, 'ok' | 'dead' | 'unknown'>();
      for (const cand of candidates) {
        let hostKey = cand.streamUrl;
        try {
          hostKey = new URL(cand.streamUrl).host;
        } catch {
          // keep full url
        }
        let status = checkedHosts.get(hostKey);
        if (!status) {
          status = await probeResolvedStream(cand.streamUrl);
          checkedHosts.set(hostKey, status);
        }
        if (status === 'ok') {
          verifiedWorking.push(cand);
          if (!primary) primary = cand;
        } else if (status === 'unknown') {
          fallbackUnknown.push(cand);
        }
      }
    } else {
      primary = candidates[0];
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
