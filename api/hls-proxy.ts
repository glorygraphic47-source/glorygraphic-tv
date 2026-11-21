import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  isPrivateOrBlockedHost,
  isValidPublicProxyUrl,
  openProxiedHttpStream,
  type ProxiedStreamResponse,
} from './_lib/vpnStore.js';

const USER_AGENT_PROFILES = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
  'VAVOO/2.6',
  'VLC/3.0.20 LibVLC/3.0.20',
] as const;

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

function classifyMediaResponse(finalUrl: string, contentType: string): {
  isDefinitelyBinary: boolean;
  isPlaylistCandidate: boolean;
} {
  const isMediaSegmentExt = /\.(ts|m4s|m4a|mp4|aac|mp3|ogg|webm|key)(\?|$)/i.test(finalUrl);
  const isDefinitelyBinary =
    isMediaSegmentExt ||
    /video\/(mp2t|m2ts|mp4|webm)|audio\//i.test(contentType);

  const isExplicitPlaylist =
    /mpegurl|m3u8/i.test(contentType) || /\.m3u8?(\?|$)/i.test(finalUrl);

  const isPlaylistCandidate =
    isExplicitPlaylist ||
    (!isDefinitelyBinary &&
      (/text\/plain/i.test(contentType) ||
        /application\/octet-stream/i.test(contentType) ||
        !contentType ||
        /playlist|manifest/i.test(finalUrl)));

  return {
    isDefinitelyBinary: isDefinitelyBinary && !isExplicitPlaylist,
    isPlaylistCandidate,
  };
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

async function fetchDirectWithRedirects(
  targetUrl: string,
  userAgent: string,
  extraHeaders: Record<string, string>,
  signal: AbortSignal
): Promise<{ upstream: Response | null; finalUrl: string; errorStatus?: number; errorText?: string }> {
  let currentTarget = targetUrl;
  for (let hop = 0; hop <= 4; hop += 1) {
    const attempt = await fetch(currentTarget, {
      headers: {
        'User-Agent': userAgent,
        Accept: '*/*',
        ...extraHeaders,
      },
      redirect: 'manual',
      signal,
    });

    if (attempt.status >= 300 && attempt.status < 400) {
      const loc = attempt.headers.get('location');
      await attempt.body?.cancel().catch(() => {});
      if (!loc || hop === 4) {
        return { upstream: null, finalUrl: currentTarget, errorStatus: 502, errorText: 'Trop de redirections sur le flux' };
      }
      const nextUrl = new URL(loc, currentTarget);
      if (
        (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') ||
        isPrivateOrBlockedHost(nextUrl.hostname)
      ) {
        return { upstream: null, finalUrl: currentTarget, errorStatus: 403, errorText: 'Redirection vers hôte interdit' };
      }
      currentTarget = nextUrl.href;
      continue;
    }

    return { upstream: attempt, finalUrl: currentTarget };
  }
  return { upstream: null, finalUrl: currentTarget, errorStatus: 502, errorText: 'Flux introuvable' };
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
  let idleTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => controller.abort(), 18000);
  const resetIdleTimer = (ms = 24000) => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller.abort(), ms);
  };

  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let activeProxiedCleanup: (() => void) | undefined;

  req.on('close', () => {
    controller.abort();
    reader?.cancel().catch(() => {});
    activeProxiedCleanup?.();
    if (idleTimer) clearTimeout(idleTimer);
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
      const { isPlaylistCandidate } = classifyMediaResponse(finalUrl, contentType);

      if (req.method === 'HEAD') {
        proxiedRes.cleanup();
        res.statusCode = proxiedRes.statusCode === 206 ? 206 : 200;
        res.setHeader('Content-Type', contentType || 'video/mp2t');
        res.end();
        return;
      }

      if (isPlaylistCandidate) {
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
      if (typeof proxiedRes.headers['accept-ranges'] === 'string') {
        res.setHeader('Accept-Ranges', proxiedRes.headers['accept-ranges']);
      }

      await new Promise<void>((resolve, reject) => {
        proxiedRes.stream.on('data', (chunk: Buffer) => {
          resetIdleTimer(22000);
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

    // Default cloud server fetch with SSRF-checked redirect loop & User-Agent / Referer retry on 403/406
    let upstream: Response | null = null;
    let finalUrl = target;

    const isPortalEdge = /\/sunshine\/|:8008\//i.test(target);
    const headerProfiles: Array<{ ua: string; extra: Record<string, string> }> = isPortalEdge
      ? [
          { ua: USER_AGENT_PROFILES[1], extra: extraHeaders },
          { ua: USER_AGENT_PROFILES[2], extra: extraHeaders },
          { ua: USER_AGENT_PROFILES[0], extra: extraHeaders },
          {
            ua: USER_AGENT_PROFILES[1],
            extra: { ...extraHeaders, Referer: `${parsed.origin}/`, Origin: parsed.origin },
          },
        ]
      : [
          { ua: USER_AGENT_PROFILES[0], extra: extraHeaders },
          { ua: USER_AGENT_PROFILES[1], extra: extraHeaders },
          { ua: USER_AGENT_PROFILES[2], extra: extraHeaders },
          {
            ua: USER_AGENT_PROFILES[0],
            extra: { ...extraHeaders, Referer: `${parsed.origin}/`, Origin: parsed.origin },
          },
        ];

    for (let i = 0; i < headerProfiles.length; i += 1) {
      const attempt = await fetchDirectWithRedirects(
        target,
        headerProfiles[i].ua,
        headerProfiles[i].extra,
        controller.signal
      );
      if (!attempt.upstream) {
        res.statusCode = attempt.errorStatus || 502;
        res.end(attempt.errorText || 'Flux introuvable');
        return;
      }
      upstream = attempt.upstream;
      finalUrl = attempt.finalUrl;

      if ((upstream.status === 403 || upstream.status === 406) && i < headerProfiles.length - 1) {
        await upstream.body?.cancel().catch(() => {});
        upstream = null;
        continue;
      }
      break;
    }

    if (!upstream) {
      res.statusCode = 502;
      res.end('Flux introuvable');
      return;
    }

    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      res.statusCode = upstream.status;
      res.end(`Erreur flux ${upstream.status}`);
      return;
    }

    const contentType = upstream.headers.get('content-type') || '';
    const { isPlaylistCandidate } = classifyMediaResponse(finalUrl, contentType);

    if (req.method === 'HEAD') {
      await upstream.body?.cancel().catch(() => {});
      res.statusCode = upstream.status === 206 ? 206 : 200;
      res.setHeader('Content-Type', contentType || 'video/mp2t');
      const acceptRanges = upstream.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      res.end();
      return;
    }

    const isExplicitPlaylist =
      /mpegurl|m3u8/i.test(contentType) || /\.m3u8?(\?|$)/i.test(finalUrl);

    if (isExplicitPlaylist) {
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

    // Read first chunk to sniff disguised #EXTM3U playlists (e.g. served as octet-stream without .m3u8 extension)
    if (upstream.body) {
      reader = upstream.body.getReader();
      resetIdleTimer(22000);
      const firstRead = await reader.read();

      if (firstRead.done || !firstRead.value) {
        res.statusCode = upstream.status === 206 ? 206 : 200;
        res.setHeader('Content-Type', contentType || 'video/mp2t');
        if (!res.writableEnded) res.end();
        return;
      }

      const firstChunk = Buffer.from(firstRead.value);
      const headPreview = isPlaylistCandidate
        ? firstChunk.subarray(0, 64).toString('utf8').trimStart()
        : '';

      if (isPlaylistCandidate && (headPreview.startsWith('#EXTM3U') || headPreview.startsWith('#EXT-X-'))) {
        const chunks: Buffer[] = [firstChunk];
        let totalBytes = firstChunk.length;
        const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024;
        while (totalBytes < MAX_PLAYLIST_BYTES) {
          resetIdleTimer(22000);
          const next = await reader.read();
          if (next.done) break;
          if (next.value && next.value.byteLength > 0) {
            const buf = Buffer.from(next.value);
            chunks.push(buf);
            totalBytes += buf.length;
          }
        }
        const text = Buffer.concat(chunks).toString('utf8');
        const rewritten = rewritePlaylist(text, finalUrl);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache');
        if (!res.writableEnded) res.end(rewritten);
        return;
      }

      res.statusCode = upstream.status === 206 ? 206 : 200;
      res.setHeader('Content-Type', contentType || 'video/mp2t');
      res.setHeader('Cache-Control', 'no-store, no-cache');
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      const acceptRanges = upstream.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

      if (firstChunk.byteLength > 0 && !res.writableEnded) {
        res.write(firstChunk);
      }
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        resetIdleTimer(22000);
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
    if (idleTimer) clearTimeout(idleTimer);
  }
}
