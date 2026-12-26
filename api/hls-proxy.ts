import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  isPrivateOrBlockedHost,
  isValidPublicProxyUrl,
  openProxiedHttpStream,
  type ProxiedStreamResponse,
} from './_lib/vpnStore.ts';

const USER_AGENT_PROFILES = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
  'VAVOO/2.6',
  'VLC/3.0.20 LibVLC/3.0.20',
] as const;

const COUNTRY_ACCEPT_LANGUAGE: Record<string, string> = {
  FR: 'fr-FR,fr;q=0.9,en;q=0.7',
  BE: 'fr-BE,fr;q=0.9,nl-BE;q=0.8,en;q=0.6',
  CH: 'fr-CH,fr;q=0.9,de-CH;q=0.8,it-CH;q=0.7',
  CA: 'fr-CA,fr;q=0.9,en-CA;q=0.8',
  MA: 'fr-MA,ar-MA;q=0.9,fr;q=0.8',
  TN: 'fr-TN,ar-TN;q=0.9,fr;q=0.8',
  SN: 'fr-SN,fr;q=0.9',
  CI: 'fr-CI,fr;q=0.9',
  GB: 'en-GB,en;q=0.9',
  US: 'en-US,en;q=0.9',
  ES: 'es-ES,es;q=0.9',
  IT: 'it-IT,it;q=0.9',
  DE: 'de-DE,de;q=0.9',
  PT: 'pt-PT,pt;q=0.9',
  BR: 'pt-BR,pt;q=0.9',
  NL: 'nl-NL,nl;q=0.9',
  TR: 'tr-TR,tr;q=0.9',
  SG: 'en-SG,en;q=0.9',
  JP: 'ja-JP,ja;q=0.9',
};

function toProxyUrl(target: string, vpnProxy?: string, vpnCountry?: string): string {
  let url = `/api/hls-proxy?url=${encodeURIComponent(target)}`;
  if (vpnProxy) url += `&vpnProxy=${encodeURIComponent(vpnProxy)}`;
  if (vpnCountry) url += `&vpnCountry=${encodeURIComponent(vpnCountry)}`;
  return url;
}

function rewritePlaylist(text: string, baseUrl: string, vpnProxy?: string, vpnCountry?: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => {
          try {
            const abs = new URL(uri, baseUrl).href;
            return `URI="${toProxyUrl(abs, vpnProxy, vpnCountry)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      try {
        const abs = new URL(trimmed, baseUrl).href;
        return toProxyUrl(abs, vpnProxy, vpnCountry);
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
  maxRedirects = 3,
  method: 'GET' | 'HEAD' = 'GET'
): Promise<ProxiedStreamResponse> {
  const isPortalEdge = /\/sunshine\/|:8008\//i.test(targetUrl);
  const parsedOrigin = (() => {
    try {
      return new URL(targetUrl).origin;
    } catch {
      return '';
    }
  })();

  const uaProfiles: Array<Record<string, string>> = isPortalEdge
    ? [
        { ...extraHeaders, 'User-Agent': USER_AGENT_PROFILES[1] },
        { ...extraHeaders, 'User-Agent': USER_AGENT_PROFILES[0] },
      ]
    : [
        { ...extraHeaders, 'User-Agent': USER_AGENT_PROFILES[0] },
        {
          ...extraHeaders,
          'User-Agent': USER_AGENT_PROFILES[1],
          ...(parsedOrigin ? { Referer: `${parsedOrigin}/`, Origin: parsedOrigin } : {}),
        },
      ];

  let lastError: unknown;

  for (let profileIdx = 0; profileIdx < uaProfiles.length; profileIdx += 1) {
    let currentUrl = targetUrl;
    try {
      for (let hop = 0; hop <= maxRedirects; hop += 1) {
        const resp = await openProxiedHttpStream(currentUrl, vpnProxy, uaProfiles[profileIdx], 5500, method);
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
        if ((resp.statusCode === 403 || resp.statusCode === 406) && profileIdx + 1 < uaProfiles.length) {
          resp.cleanup();
          break;
        }
        resp.finalUrl = currentUrl;
        return resp;
      }
    } catch (err) {
      lastError = err;
      if (profileIdx + 1 < uaProfiles.length) {
        continue;
      }
    }
  }

  throw (lastError instanceof Error ? lastError : new Error('Le relais VPN ne répond pas sur ce flux'));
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
  outerSignal: AbortSignal
): Promise<{ upstream: Response | null; finalUrl: string; errorStatus?: number; errorText?: string }> {
  const maxAttempts = 2;
  let lastErrorText = 'Flux introuvable';

  for (let tryIdx = 0; tryIdx < maxAttempts; tryIdx += 1) {
    if (outerSignal.aborted) break;
    let currentTarget = targetUrl;
    let shouldRetry = false;

    const attemptCtl = new AbortController();
    const attemptTimer = setTimeout(() => attemptCtl.abort(), 6500);
    const onOuterAbort = () => attemptCtl.abort();
    outerSignal.addEventListener('abort', onOuterAbort, { once: true });

    try {
      for (let hop = 0; hop <= 4; hop += 1) {
        const attempt = await fetch(currentTarget, {
          headers: {
            'User-Agent': userAgent,
            Accept: '*/*',
            ...extraHeaders,
          },
          redirect: 'manual',
          signal: attemptCtl.signal,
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

        if ((attempt.status === 502 || attempt.status === 503 || attempt.status === 504) && tryIdx + 1 < maxAttempts) {
          await attempt.body?.cancel().catch(() => {});
          shouldRetry = true;
          break;
        }

        return { upstream: attempt, finalUrl: currentTarget };
      }
    } catch (err) {
      if (outerSignal.aborted) throw err;
      lastErrorText = err instanceof Error ? err.message : 'Délai dépassé sur le serveur vidéo';
      shouldRetry = tryIdx + 1 < maxAttempts;
    } finally {
      clearTimeout(attemptTimer);
      outerSignal.removeEventListener('abort', onOuterAbort);
    }

    if (shouldRetry && !outerSignal.aborted) {
      await new Promise((r) => setTimeout(r, 180));
      continue;
    }
    break;
  }

  return { upstream: null, finalUrl: targetUrl, errorStatus: 502, errorText: lastErrorText };
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Accept, Content-Type');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Length, Content-Range, Accept-Ranges, Content-Type'
  );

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
    const vpnCountry = (reqUrl.searchParams.get('vpnCountry') || '').trim().toUpperCase();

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
    if (vpnCountry && COUNTRY_ACCEPT_LANGUAGE[vpnCountry]) {
      extraHeaders['Accept-Language'] = COUNTRY_ACCEPT_LANGUAGE[vpnCountry];
    }

    // Route genuinely through the selected verified country/custom proxy relay
    if (rawVpnProxy) {
      const targetHint = classifyMediaResponse(target, '');
      let proxiedRes: ProxiedStreamResponse | null = null;
      let proxyFailedWithError: unknown = null;
      try {
        proxiedRes = await openProxiedWithRedirects(
          target,
          rawVpnProxy,
          extraHeaders,
          3,
          req.method === 'HEAD' ? 'HEAD' : 'GET'
        );
      } catch (err) {
        proxyFailedWithError = err;
      }

      // Free open proxies frequently choke on high-bandwidth binary video segments (.ts/.m4s/.key)
      // after the manifest has already passed geo-check via VPN. Rescue binary segments cleanly via regional headers.
      if (
        (proxyFailedWithError || (proxiedRes && proxiedRes.statusCode >= 500)) &&
        targetHint.isDefinitelyBinary
      ) {
        if (proxiedRes) {
          proxiedRes.cleanup();
          proxiedRes = null;
        }
        // Fall through to regional cloud fetch below
      } else if (proxyFailedWithError) {
        throw proxyFailedWithError;
      } else if (proxiedRes) {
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
            const rewritten = rewritePlaylist(text, finalUrl, rawVpnProxy, vpnCountry);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
            res.setHeader('Content-Length', String(Buffer.byteLength(rewritten, 'utf8')));
            res.setHeader('Accept-Ranges', 'bytes');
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
          proxiedRes!.stream.on('data', (chunk: Buffer) => {
            resetIdleTimer(22000);
            if (chunk.length > 0 && !res.writableEnded) {
              res.write(chunk);
            }
          });
          proxiedRes!.stream.on('end', () => {
            proxiedRes!.cleanup();
            if (!res.writableEnded) res.end();
            resolve();
          });
          proxiedRes!.stream.on('error', (err) => {
            proxiedRes!.cleanup();
            reject(err);
          });
        });
        return;
      }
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
      resetIdleTimer(8000);
      const text = await upstream.text();
      if (text.trimStart().startsWith('#EXTM3U')) {
        const rewritten = rewritePlaylist(text, finalUrl);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Content-Length', String(Buffer.byteLength(rewritten, 'utf8')));
        res.setHeader('Accept-Ranges', 'bytes');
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
      resetIdleTimer(8000);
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
        res.setHeader('Content-Length', String(Buffer.byteLength(rewritten, 'utf8')));
        res.setHeader('Accept-Ranges', 'bytes');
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
