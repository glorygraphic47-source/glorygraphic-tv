import type { IncomingMessage, ServerResponse } from 'node:http';

interface ProbeInput {
  id: string;
  huhuPlayUrl?: string;
  streamUrl?: string;
}

interface ProbeResult {
  id: string;
  status: 'fluide' | 'moyen' | 'hors_ligne';
  latencyMs: number | null;
  checkedAt: number;
}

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

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const existing = (req as unknown as { body?: unknown }).body;
  if (existing && typeof existing === 'object') return existing;

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  return raw ? JSON.parse(raw) : {};
}

async function probeOne(item: ProbeInput): Promise<ProbeResult> {
  const checkedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    let targetUrl = item.streamUrl || '';

    if (!targetUrl && item.huhuPlayUrl) {
      const idMatch = item.huhuPlayUrl.match(/https:\/\/(?:huhu|kool|oha|www2?\.vavoo)\.to\/live\/play\/([^/]+)/i);
      if (idMatch?.[1]) {
        for (const host of ['huhu.to', 'kool.to', 'oha.to', 'www2.vavoo.to']) {
          try {
            const resolveRes = await fetch(
              `https://${host}/live/resolve?url=${encodeURIComponent(`https://${host}/live/play/${idMatch[1]}`)}`,
              { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: controller.signal }
            );
            if (resolveRes.ok) {
              const data = (await resolveRes.json()) as { url?: string };
              if (data.url) {
                targetUrl = data.url;
                break;
              }
            }
          } catch {
            // try next portal
          }
        }
      }
    }

    if (!targetUrl) {
      return { id: item.id, status: 'hors_ligne', latencyMs: null, checkedAt };
    }

    const parsed = new URL(targetUrl);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || isBlockedHost(parsed.hostname)) {
      return { id: item.id, status: 'hors_ligne', latencyMs: null, checkedAt };
    }

    const started = Date.now();
    const res = await fetch(targetUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: controller.signal,
    });
    const latencyMs = Date.now() - started;

    if (!res.ok) {
      return { id: item.id, status: 'hors_ligne', latencyMs: null, checkedAt };
    }

    // Read small prefix to verify valid playlist / stream
    const reader = res.body?.getReader();
    let sample = '';
    if (reader) {
      const { value } = await reader.read();
      if (value) sample = new TextDecoder().decode(value.slice(0, 128));
      await reader.cancel().catch(() => {});
    }

    const looksValid =
      sample.includes('#EXTM3U') ||
      /mpegurl|video|octet-stream|mp2t/i.test(res.headers.get('content-type') || '') ||
      res.status === 200;

    if (!looksValid) {
      return { id: item.id, status: 'hors_ligne', latencyMs: null, checkedAt };
    }

    const status = latencyMs <= 1200 ? 'fluide' : 'moyen';
    return { id: item.id, status, latencyMs, checkedAt };
  } catch {
    return { id: item.id, status: 'hors_ligne', latencyMs: null, checkedAt };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  try {
    const body = (await readJsonBody(req)) as { items?: ProbeInput[] };
    const items = Array.isArray(body?.items) ? body.items.slice(0, 12) : [];

    const results = await Promise.all(items.map((item) => probeOne(item)));
    res.statusCode = 200;
    res.end(JSON.stringify({ results, checkedAt: Date.now() }));
  } catch (err) {
    res.statusCode = 400;
    res.end(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Requête invalide',
        results: [],
      })
    );
  }
}
