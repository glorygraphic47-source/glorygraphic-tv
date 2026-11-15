import type { IncomingMessage, ServerResponse } from 'node:http';

function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  if (/^127\./.test(h) || /^10\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
}

function toProxyUrl(target: string): string {
  return `/api/hls-proxy?url=${encodeURIComponent(target)}`;
}

function rewritePlaylist(text: string, baseUrl: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_m, uri: string) => {
          try {
            const abs = new URL(uri, baseUrl).href;
            return `URI="${toProxyUrl(abs)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      try {
        const abs = new URL(trimmed, baseUrl).href;
        return toProxyUrl(abs);
      } catch {
        return line;
      }
    })
    .join('\n');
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
  const timer = setTimeout(() => controller.abort(), 15000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;

  req.on('close', () => {
    controller.abort();
    reader?.cancel().catch(() => {});
  });

  try {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const target = reqUrl.searchParams.get('url') || '';
    if (!target) {
      res.statusCode = 400;
      res.end('Paramètre url manquant');
      return;
    }

    const parsed = new URL(target);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || isBlockedHost(parsed.hostname)) {
      res.statusCode = 403;
      res.end('Hôte interdit');
      return;
    }

    const upstream = await fetch(target, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
        Accept: '*/*',
      },
      redirect: 'follow',
      signal: controller.signal,
    });

    if (!upstream.ok) {
      res.statusCode = upstream.status;
      res.end(`Erreur flux ${upstream.status}`);
      return;
    }

    const finalUrl = upstream.url || target;
    const contentType = upstream.headers.get('content-type') || '';
    const isPlaylist =
      /mpegurl|m3u8/i.test(contentType) || /\.m3u8(\?|$)/i.test(finalUrl);

    if (isPlaylist) {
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

    res.statusCode = 200;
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
