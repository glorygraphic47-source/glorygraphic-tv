import type { IncomingMessage, ServerResponse } from 'node:http';
import { isValidPublicProxyUrl } from './vpn-store.ts';

const PORTAL_HOSTS = ['huhu.to', 'kool.to', 'oha.to', 'www2.vavoo.to'] as const;

function extractPortalPlayId(playUrl: string): { host: string; id: string } | null {
  try {
    const parsed = new URL(playUrl);
    const host = parsed.hostname.toLowerCase();
    const allowed = ['huhu.to', 'kool.to', 'oha.to', 'www2.vavoo.to', 'www.vavoo.to', 'vavoo.to'];
    if (!allowed.includes(host)) return null;
    const match = parsed.pathname.match(/^\/live\/play\/([^/]+)/);
    if (!match?.[1]) return null;
    return { host: host === 'vavoo.to' || host === 'www.vavoo.to' ? 'www2.vavoo.to' : host, id: match[1] };
  } catch {
    return null;
  }
}

async function resolveFromPortal(
  host: string,
  channelId: string,
  signal: AbortSignal
): Promise<{ streamUrl: string; name: string; format: string; portal: string } | null> {
  const targetPlay = `https://${host}/live/play/${channelId}`;
  const upstream = await fetch(
    `https://${host}/live/resolve?url=${encodeURIComponent(targetPlay)}`,
    {
      headers: { 'User-Agent': 'Mozilla/5.0' },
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
      res.end(JSON.stringify({ error: 'URL de portail invalide (huhu.to / kool.to / oha.to / vavoo.to)' }));
      return;
    }

    const orderedHosts = [
      extracted.host,
      ...PORTAL_HOSTS.filter((h) => h !== extracted.host),
    ];

    let resolved: { streamUrl: string; name: string; format: string; portal: string } | null = null;
    for (const host of orderedHosts) {
      try {
        const subController = new AbortController();
        const subTimer = setTimeout(() => subController.abort(), 3200);
        const onMainAbort = () => subController.abort();
        controller.signal.addEventListener('abort', onMainAbort, { once: true });
        try {
          resolved = await resolveFromPortal(host, extracted.id, subController.signal);
          if (resolved) break;
        } finally {
          clearTimeout(subTimer);
          controller.signal.removeEventListener('abort', onMainAbort);
        }
      } catch {
        // Try next portal host automatically
      }
    }

    if (!resolved) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'Aucun flux actif trouvé sur Huhu.to / Kool.to / Oha.to / Vavoo.to' }));
      return;
    }

    const proxyUrl = validVpnProxy
      ? `/api/hls-proxy?url=${encodeURIComponent(resolved.streamUrl)}&vpnProxy=${encodeURIComponent(validVpnProxy)}`
      : `/api/hls-proxy?url=${encodeURIComponent(resolved.streamUrl)}`;

    res.statusCode = 200;
    res.end(
      JSON.stringify({
        streamUrl: resolved.streamUrl,
        proxyUrl,
        name: resolved.name,
        format: resolved.format,
        portal: resolved.portal,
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
