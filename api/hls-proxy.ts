import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  isPrivateOrBlockedHost,
  isValidPublicProxyUrl,
  openProxiedHttpStream,
  type ProxiedStreamResponse,
} from './vpn-store.ts';

function toProxyUrl(target: string, vpnProxy?: string): string {
  const base = `/api/hls-proxy?url=${encodeURIComponent(target)}`;
  return vpnProxy ? `${base}&vpnProxy=${encodeURIComponent(vpnProxy)}` : base;
}

function rewritePlaylist(text: string, baseUrl: string, vpnProxy?: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => {
          try {
            const abs = new URL(uri, baseUrl).href;
            return `URI="${toProxyUrl(abs, vpnProxy)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      try {
        const abs = new URL(trimmed, baseUrl).href;
        return toProxyUrl(abs, vpnProxy);
      } catch {
        return line;
      }
    })
    .join('\n');
}

async function openProxiedWithRedirects(
  targetUrl: string,
  vpnProxy: string,
  extraHeaders: Record<string, string>,
  maxRedirects = 3
): Promise<ProxiedStreamResponse> {
  let currentUrl = targetUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const resp = await openProxiedHttpStream(currentUrl, vpnProxy, extraHeaders, 12000);
    if (
      resp.statusCode >= 300 &&
      resp.statusCode < 400 &&
      typeof resp.headers.location === 'string' &&
      hop < maxRedirects
    ) {
      const nextUrl = new URL(resp.headers.location, currentUrl).href;
      resp.cleanup();
      const parsedNext = new URL(nextUrl);
      if (
        (parsedNext.protocol !== 'http:' && parsedNext.protocol !== 'https:') ||
        isPrivateOrBlockedHost(parsedNext.hostname)
      ) {
        throw new Error('Redirection vers hôte interdit');
      }
      currentUrl = nextUrl;
      continue;
    }
    resp.finalUrl = currentUrl;
    return resp;
  }
  throw new Error('Trop de redirections via le relais VPN');
}

async function readAllText(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let activeProxiedCleanup: (() => void) | undefined;

  req.on('close', () => {
    controller.abort();
    reader?.cancel().catch(() => {});
    activeProxiedCleanup?.();
  });

  try {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const target = reqUrl.searchParams.get('url') || '';
    const rawVpnProxy = (reqUrl.searchParams.get('vpnProxy') || '').trim();

    if (!target) {
      res.statusCode = 400;
      res.end('Paramètre url manquant');
      return;
    }

    const parsed = new URL(target);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || isPrivateOrBlockedHost(parsed.hostname)) {
      res.statusCode = 403;
      res.end('Hôte interdit');
      return;
    }

    if (rawVpnProxy && !isValidPublicProxyUrl(rawVpnProxy)) {
      res.statusCode = 403;
      res.end('Serveur relais VPN invalide ou interdit');
      return;
    }

    const extraHeaders: Record<string, string> = {};
    if (typeof req.headers.range === 'string' && req.headers.range) {
      extraHeaders.Range = req.headers.range;
    }

    // Route genuinely through the selected verified country/custom proxy relay
    if (rawVpnProxy) {
      const proxiedRes = await openProxiedWithRedirects(target, rawVpnProxy, extraHeaders);
      activeProxiedCleanup = proxiedRes.cleanup;

      if (proxiedRes.statusCode >= 400) {
        proxiedRes.cleanup();
        res.statusCode = proxiedRes.statusCode;
        res.end(`Erreur flux via VPN (${proxiedRes.statusCode})`);
        return;
      }

      const rawCt = proxiedRes.headers['content-type'];
      const contentType = Array.isArray(rawCt) ? rawCt[0] || '' : rawCt || '';
      const finalUrl = proxiedRes.finalUrl || target;
      const isPlaylistHint =
        /mpegurl|m3u8/i.test(contentType) ||
        /\.m3u8?(\?|$)/i.test(finalUrl) ||
        /playlist/i.test(finalUrl);
      const isDefinitelyBinary =
        /video\/(mp2t|m2ts|mp4)|octet-stream/i.test(contentType) && !/\.m3u8?(\?|$)/i.test(finalUrl);

      if (isPlaylistHint || (!isDefinitelyBinary && /text\/plain/i.test(contentType))) {
        const text = await readAllText(proxiedRes.stream);
        proxiedRes.cleanup();
        if (text.trimStart().startsWith('#EXTM3U')) {
          const rewritten = rewritePlaylist(text, finalUrl, rawVpnProxy);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache');
          res.end(rewritten);
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', contentType || 'text/plain; charset=utf-8');
        res.end(text);
        return;
      }

      res.statusCode = proxiedRes.statusCode === 206 ? 206 : 200;
      res.setHeader('Content-Type', contentType || 'video/mp2t');
      res.setHeader('Cache-Control', 'no-store, no-cache');
      if (typeof proxiedRes.headers['content-range'] === 'string') {
        res.setHeader('Content-Range', proxiedRes.headers['content-range']);
      }

      await new Promise<void>((resolve, reject) => {
        proxiedRes.stream.on('data', (chunk: Buffer) => {
          if (chunk.length > 0 && !res.writableEnded) {
            res.write(chunk);
          }
        });
        proxiedRes.stream.on('end', () => {
          proxiedRes.cleanup();
          if (!res.writableEnded) res.end();
          resolve();
        });
        proxiedRes.stream.on('error', (err) => {
          proxiedRes.cleanup();
          reject(err);
        });
      });
      return;
    }

    // Default direct cloud server fetch with SSRF-checked redirect loop
    let currentTarget = target;
    let upstream: Response | null = null;
    for (let hop = 0; hop <= 4; hop += 1) {
      const attempt = await fetch(currentTarget, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
          Accept: '*/*',
          ...extraHeaders,
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if (attempt.status >= 300 && attempt.status < 400) {
        const loc = attempt.headers.get('location');
        await attempt.body?.cancel().catch(() => {});
        if (!loc || hop === 4) {
          res.statusCode = 502;
          res.end('Trop de redirections sur le flux');
          return;
        }
        const nextUrl = new URL(loc, currentTarget);
        if (
          (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') ||
          isPrivateOrBlockedHost(nextUrl.hostname)
        ) {
          res.statusCode = 403;
          res.end('Redirection vers hôte interdit');
          return;
        }
        currentTarget = nextUrl.href;
        continue;
      }

      upstream = attempt;
      break;
    }

    if (!upstream) {
      res.statusCode = 502;
      res.end('Flux introuvable');
      return;
    }

    if (!upstream.ok) {
      res.statusCode = upstream.status;
      res.end(`Erreur flux ${upstream.status}`);
      return;
    }

    const finalUrl = currentTarget;
    const contentType = upstream.headers.get('content-type') || '';
    const isPlaylistHint =
      /mpegurl|m3u8/i.test(contentType) ||
      /\.m3u8?(\?|$)/i.test(finalUrl) ||
      /playlist/i.test(finalUrl);

    const isDefinitelyBinary =
      /video\/(mp2t|m2ts|mp4)|octet-stream/i.test(contentType) && !/\.m3u8?(\?|$)/i.test(finalUrl);

    if (isPlaylistHint || (!isDefinitelyBinary && /text\/plain/i.test(contentType))) {
      const text = await upstream.text();
      if (text.trimStart().startsWith('#EXTM3U')) {
        const rewritten = rewritePlaylist(text, finalUrl);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache');
        res.end(rewritten);
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', contentType || 'text/plain; charset=utf-8');
      res.end(text);
      return;
    }

    res.statusCode = upstream.status === 206 ? 206 : 200;
    res.setHeader('Content-Type', contentType || 'video/mp2t');
    res.setHeader('Cache-Control', 'no-store, no-cache');

    if (upstream.body) {
      reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0 && !res.writableEnded) {
          res.write(Buffer.from(value));
        }
      }
      if (!res.writableEnded) res.end();
      return;
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    if (!res.writableEnded) res.end(buf);
  } catch (err) {
    activeProxiedCleanup?.();
    if (!res.headersSent) {
      res.statusCode = 502;
      res.end(err instanceof Error ? err.message : 'Erreur proxy HLS');
    } else if (!res.writableEnded) {
      res.end();
    }
  } finally {
    clearTimeout(timer);
  }
}
