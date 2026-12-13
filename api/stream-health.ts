import type { IncomingMessage, ServerResponse } from 'node:http';

interface ProbeInput {
  id: string;
  huhuPlayUrl?: string;
  backupHuhuPlayUrls?: string[];
  streamUrl?: string;
  mirrorUrls?: string[];
}

interface ProbeResult {
  id: string;
  status: 'fluide' | 'moyen' | 'hors_ligne';
  latencyMs: number | null;
  checkedAt: number;
  httpCode: number | null;
  attempts: number;
  usedMirror: boolean;
  activeSourceUrl?: string;
  recoveryNote?: string;
}

const PORTAL_HOSTS = ['huhu.to', 'kool.to', 'oha.to', 'www2.vavoo.to'] as const;
const PLAYER_USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'VAVOO/2.6',
  'VLC/3.0.20 LibVLC/3.0.20',
];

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

async function resolveHuhuCandidates(playUrls: string[], deadlineMs: number): Promise<string[]> {
  const resolved: string[] = [];
  const seenResolved = new Set<string>();
  const channelIds = new Set<string>();

  for (const raw of playUrls) {
    const idMatch = raw.match(
      /https?:\/\/(?:huhu|kool|oha|www2?\.vavoo)\.to\/live\/play\/([^/?#]+)/i
    );
    if (idMatch?.[1]) channelIds.add(idMatch[1]);
  }

  for (const chId of channelIds) {
    for (const host of PORTAL_HOSTS) {
      if (Date.now() > deadlineMs) break;
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 2000);
      try {
        const resolveRes = await fetch(
          `https://${host}/live/resolve?url=${encodeURIComponent(`https://${host}/live/play/${chId}`)}`,
          {
            headers: { 'User-Agent': 'Mozilla/5.0' },
            signal: ctl.signal,
          }
        );
        if (resolveRes.ok) {
          const data = (await resolveRes.json()) as { url?: string };
          if (data.url && !seenResolved.has(data.url)) {
            seenResolved.add(data.url);
            resolved.push(data.url);
            // Collect primary and up to 2 portal backups max to bound latency
            if (resolved.length >= 3) break;
          }
        }
      } catch {
        // try next portal
      } finally {
        clearTimeout(timer);
      }
    }
    if (resolved.length >= 3) break;
  }

  return resolved;
}

async function probeSingleUrlOnce(
  targetUrl: string,
  userAgent: string,
  timeoutMs = 2600
): Promise<{ ok: boolean; httpCode: number; latencyMs: number | null }> {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return { ok: false, httpCode: 0, latencyMs: null };
  }

  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || isBlockedHost(parsed.hostname)) {
    return { ok: false, httpCode: 0, latencyMs: null };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();

  try {
    const res = await fetch(targetUrl, {
      headers: {
        'User-Agent': userAgent,
        Accept: '*/*',
        Referer: `${parsed.origin}/`,
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    const latencyMs = Date.now() - started;

    if (!res.ok) {
      return { ok: false, httpCode: res.status, latencyMs };
    }

    const contentType = res.headers.get('content-type') || '';
    const reader = res.body?.getReader();
    let sample = '';
    if (reader) {
      const { value } = await reader.read();
      if (value) sample = new TextDecoder().decode(value.slice(0, 256));
      await reader.cancel().catch(() => {});
    }

    const trimmedSample = sample.trim().toLowerCase();
    const looksLikeHtmlErrorPage =
      (trimmedSample.startsWith('<!doctype html') || trimmedSample.startsWith('<html')) &&
      !sample.includes('#EXTM3U');

    if (looksLikeHtmlErrorPage) {
      return { ok: false, httpCode: 404, latencyMs };
    }

    const looksValid =
      sample.includes('#EXTM3U') ||
      /mpegurl|video|audio|octet-stream|mp2t|vnd\.apple/i.test(contentType) ||
      res.status === 200;

    return {
      ok: looksValid,
      httpCode: res.status,
      latencyMs: looksValid ? latencyMs : null,
    };
  } catch {
    return { ok: false, httpCode: 0, latencyMs: null };
  } finally {
    clearTimeout(timer);
  }
}

async function probeCandidateWithReconnect(
  targetUrl: string,
  deadlineMs: number
): Promise<{ ok: boolean; httpCode: number; latencyMs: number | null; attempts: number }> {
  let attempts = 0;
  let lastHttpCode = 0;

  // Attempt 1 with standard browser UA
  attempts += 1;
  const first = await probeSingleUrlOnce(targetUrl, PLAYER_USER_AGENTS[0]);
  lastHttpCode = first.httpCode;
  if (first.ok) {
    return { ...first, attempts };
  }

  // Automatic reconnection / UA failover on 403, 404, or 0 (timeout / network drop)
  if (Date.now() < deadlineMs && (first.httpCode === 403 || first.httpCode === 404 || first.httpCode === 0)) {
    if (first.httpCode === 403) {
      for (const altUa of PLAYER_USER_AGENTS.slice(1)) {
        if (Date.now() >= deadlineMs) break;
        attempts += 1;
        const retryRes = await probeSingleUrlOnce(targetUrl, altUa);
        lastHttpCode = retryRes.httpCode;
        if (retryRes.ok) {
          return { ...retryRes, attempts };
        }
      }
    } else {
      // Brief backoff reconnection on 404 or 0
      await sleep(180);
      if (Date.now() < deadlineMs) {
        attempts += 1;
        const reconnectRes = await probeSingleUrlOnce(targetUrl, PLAYER_USER_AGENTS[1], 2800);
        lastHttpCode = reconnectRes.httpCode;
        if (reconnectRes.ok) {
          return { ...reconnectRes, attempts };
        }
      }
    }
  }

  return { ok: false, httpCode: lastHttpCode, latencyMs: null, attempts };
}

async function probeOne(item: ProbeInput): Promise<ProbeResult> {
  const checkedAt = Date.now();
  const deadlineMs = checkedAt + 8000;
  let totalAttempts = 0;
  let lastHttpCode: number | null = null;

  const candidateUrls: string[] = [];
  const pushUnique = (u?: string) => {
    if (u && typeof u === 'string' && /^https?:\/\//i.test(u) && !candidateUrls.includes(u)) {
      candidateUrls.push(u);
    }
  };

  pushUnique(item.streamUrl);
  (item.mirrorUrls ?? []).forEach(pushUnique);

  const huhuInputs: string[] = [];
  if (item.huhuPlayUrl) huhuInputs.push(item.huhuPlayUrl);
  (item.backupHuhuPlayUrls ?? []).forEach((u) => {
    if (u && !huhuInputs.includes(u)) huhuInputs.push(u);
  });

  if (huhuInputs.length > 0 && candidateUrls.length === 0) {
    const resolved = await resolveHuhuCandidates(huhuInputs, checkedAt + 3500);
    resolved.forEach(pushUnique);
  }

  // Test primary & stream mirrors first
  for (let i = 0; i < candidateUrls.length; i += 1) {
    if (Date.now() >= deadlineMs) break;
    const url = candidateUrls[i];
    const probe = await probeCandidateWithReconnect(url, deadlineMs);
    totalAttempts += probe.attempts;
    lastHttpCode = probe.httpCode;

    if (probe.ok) {
      const usedMirror = i > 0;
      const status = (probe.latencyMs ?? 9999) <= 1200 ? 'fluide' : 'moyen';
      return {
        id: item.id,
        status,
        latencyMs: probe.latencyMs,
        checkedAt: Date.now(),
        httpCode: probe.httpCode,
        attempts: totalAttempts,
        usedMirror,
        activeSourceUrl: url,
        recoveryNote: usedMirror
          ? `Basculement miroir réussi (${totalAttempts} tentative${totalAttempts > 1 ? 's' : ''})`
          : probe.attempts > 1
            ? `Reconnexion réussie (${probe.attempts} tentatives)`
            : undefined,
      };
    }
  }

  // If initial direct streamUrl/mirrors returned 403/404/0 and we also have huhu fallbacks, try resolving them!
  if (huhuInputs.length > 0 && candidateUrls.length > 0 && Date.now() < deadlineMs) {
    const resolved = await resolveHuhuCandidates(huhuInputs, deadlineMs);
    for (const url of resolved) {
      if (candidateUrls.includes(url) || Date.now() >= deadlineMs) continue;
      const probe = await probeCandidateWithReconnect(url, deadlineMs);
      totalAttempts += probe.attempts;
      lastHttpCode = probe.httpCode;
      if (probe.ok) {
        const status = (probe.latencyMs ?? 9999) <= 1200 ? 'fluide' : 'moyen';
        return {
          id: item.id,
          status,
          latencyMs: probe.latencyMs,
          checkedAt: Date.now(),
          httpCode: probe.httpCode,
          attempts: totalAttempts,
          usedMirror: true,
          activeSourceUrl: url,
          recoveryNote: `Basculement portail réussi (${totalAttempts} tentatives)`,
        };
      }
    }
  }

  return {
    id: item.id,
    status: 'hors_ligne',
    latencyMs: null,
    checkedAt: Date.now(),
    httpCode: lastHttpCode,
    attempts: Math.max(1, totalAttempts),
    usedMirror: candidateUrls.length > 1,
    recoveryNote:
      lastHttpCode !== null
        ? `Indisponible après ${Math.max(1, totalAttempts)} tentative(s) (HTTP ${lastHttpCode})`
        : 'Aucune source joignable',
  };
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
