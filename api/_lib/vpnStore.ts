import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';

export interface VerifiedVpnRelay {
  id: string;
  proxyUrl: string;
  host: string;
  port: number;
  countryCode: string;
  countryName: string;
  exitIp: string;
  isp: string;
  latencyMs: number;
  supportsHttps: boolean;
  verifiedAt: number;
  source: string;
}

export interface VpnCountryOption {
  code: string;
  name: string;
}

export const SUPPORTED_VPN_COUNTRIES: VpnCountryOption[] = [
  { code: 'FR', name: 'France' },
  { code: 'US', name: 'États-Unis' },
  { code: 'GB', name: 'Royaume-Uni' },
  { code: 'CA', name: 'Canada' },
  { code: 'DE', name: 'Allemagne' },
  { code: 'ES', name: 'Espagne' },
  { code: 'IT', name: 'Italie' },
  { code: 'NL', name: 'Pays-Bas' },
  { code: 'BR', name: 'Brésil' },
  { code: 'PT', name: 'Portugal' },
  { code: 'TR', name: 'Turquie' },
  { code: 'SG', name: 'Singapour' },
  { code: 'JP', name: 'Japon' },
];

const COUNTRY_NAME_FR: Record<string, string> = Object.fromEntries(
  SUPPORTED_VPN_COUNTRIES.map((c) => [c.code, c.name])
);

const ALLOWED_CODES = new Set(SUPPORTED_VPN_COUNTRIES.map((c) => c.code));

let cachedRelays: { relays: VerifiedVpnRelay[]; checkedAt: number } | null = null;
let inFlightScan: Promise<VerifiedVpnRelay[]> | null = null;
let cachedServerIp: { ip: string; countryCode: string; countryName: string; isp: string; checkedAt: number } | null = null;

export function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !h ||
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '::' ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  if (/^127\./.test(h) || /^10\./.test(h) || /^169\.254\./.test(h) || /^0\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^fe80:/i.test(h) || /^fc00:/i.test(h) || /^fd[0-9a-f]{2}:/i.test(h)) return true;
  return false;
}

export function isValidPublicProxyUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (isPrivateOrBlockedHost(parsed.hostname)) return null;
    const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return parsed;
  } catch {
    return null;
  }
}

function buildProxyAuthHeader(proxyUrl: URL): string | undefined {
  if (!proxyUrl.username && !proxyUrl.password) return undefined;
  const creds = `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`;
  return `Basic ${Buffer.from(creds).toString('base64')}`;
}

export interface ProxiedStreamResponse {
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  finalUrl: string;
  stream: http.IncomingMessage;
  cleanup: () => void;
}

export function openProxiedHttpStream(
  targetUrl: string,
  proxyUrlStr: string,
  extraHeaders: Record<string, string> = {},
  timeoutMs = 10000
): Promise<ProxiedStreamResponse> {
  return new Promise((resolve, reject) => {
    const proxyUrl = isValidPublicProxyUrl(proxyUrlStr);
    if (!proxyUrl) {
      reject(new Error('Serveur relais invalide ou interdit'));
      return;
    }

    let target: URL;
    try {
      target = new URL(targetUrl);
    } catch {
      reject(new Error('URL cible invalide'));
      return;
    }

    if (isPrivateOrBlockedHost(target.hostname)) {
      reject(new Error('Hôte cible interdit'));
      return;
    }

    const proxyHost = proxyUrl.hostname;
    const proxyPort = Number(proxyUrl.port || (proxyUrl.protocol === 'https:' ? 443 : 80));
    const proxyAuth = buildProxyAuthHeader(proxyUrl);

    let settled = false;
    const done = (err?: Error, res?: ProxiedStreamResponse) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else if (res) resolve(res);
    };

    if (target.protocol === 'https:') {
      const targetPort = Number(target.port || 443);
      const connectHeaders: Record<string, string> = {
        Host: `${target.hostname}:${targetPort}`,
      };
      if (proxyAuth) connectHeaders['Proxy-Authorization'] = proxyAuth;

      const connectReq = http.request({
        host: proxyHost,
        port: proxyPort,
        method: 'CONNECT',
        path: `${target.hostname}:${targetPort}`,
        headers: connectHeaders,
        timeout: timeoutMs,
      });

      connectReq.on('connect', (connectRes, socket: net.Socket) => {
        if (connectRes.statusCode !== 200) {
          socket.destroy();
          done(new Error(`Relais HTTPS refusé (HTTP ${connectRes.statusCode})`));
          return;
        }

        const tlsSocket = tls.connect({
          socket,
          servername: target.hostname,
        });

        tlsSocket.on('error', (err) => {
          socket.destroy();
          done(err);
        });

        const customAgent = new http.Agent({ keepAlive: false });
        (customAgent as unknown as { createConnection: () => tls.TLSSocket }).createConnection = () =>
          tlsSocket;

        const reqHeaders: Record<string, string> = {
          Host: target.host,
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
          Accept: '*/*',
          Connection: 'close',
          ...extraHeaders,
        };

        const upReq = http.request(
          {
            hostname: target.hostname,
            port: targetPort,
            path: `${target.pathname}${target.search}`,
            method: 'GET',
            agent: customAgent,
            headers: reqHeaders,
            timeout: timeoutMs,
          },
          (upRes) => {
            done(undefined, {
              statusCode: upRes.statusCode ?? 502,
              headers: upRes.headers,
              finalUrl: targetUrl,
              stream: upRes,
              cleanup: () => {
                upReq.destroy();
                tlsSocket.destroy();
                socket.destroy();
              },
            });
          }
        );

        upReq.on('timeout', () => {
          upReq.destroy();
          tlsSocket.destroy();
          socket.destroy();
          done(new Error('Délai expiré via le relais VPN'));
        });
        upReq.on('error', (err) => {
          tlsSocket.destroy();
          socket.destroy();
          done(err);
        });
        upReq.end();
      });

      connectReq.on('timeout', () => {
        connectReq.destroy();
        done(new Error('Délai de connexion au relais VPN expiré'));
      });
      connectReq.on('error', (err) => {
        done(err);
      });
      connectReq.end();
      return;
    }

    // Plain HTTP target via HTTP forward proxy
    const reqHeaders: Record<string, string> = {
      Host: target.host,
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
      Accept: '*/*',
      Connection: 'close',
      ...extraHeaders,
    };
    if (proxyAuth) reqHeaders['Proxy-Authorization'] = proxyAuth;

    const upReq = http.request(
      {
        host: proxyHost,
        port: proxyPort,
        method: 'GET',
        path: target.href,
        headers: reqHeaders,
        timeout: timeoutMs,
      },
      (upRes) => {
        done(undefined, {
          statusCode: upRes.statusCode ?? 502,
          headers: upRes.headers,
          finalUrl: targetUrl,
          stream: upRes,
          cleanup: () => {
            upReq.destroy();
          },
        });
      }
    );

    upReq.on('timeout', () => {
      upReq.destroy();
      done(new Error('Délai expiré via le relais HTTP'));
    });
    upReq.on('error', (err) => {
      done(err);
    });
    upReq.end();
  });
}

async function readStreamText(res: ProxiedStreamResponse, maxBytes = 65536): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    res.stream.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total <= maxBytes) chunks.push(chunk);
    });
    res.stream.on('end', () => {
      res.cleanup();
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    res.stream.on('error', (err) => {
      res.cleanup();
      reject(err);
    });
  });
}

export async function getServerDirectIp(): Promise<{
  ip: string;
  countryCode: string;
  countryName: string;
  isp: string;
  checkedAt: number;
}> {
  if (cachedServerIp && Date.now() - cachedServerIp.checkedAt < 5 * 60_000) {
    return cachedServerIp;
  }
  try {
    const r = await fetch('https://ipwho.is/', { signal: AbortSignal.timeout(4500) });
    const d = (await r.json()) as {
      ip?: string;
      country_code?: string;
      country?: string;
      connection?: { isp?: string };
    };
    if (d?.ip) {
      cachedServerIp = {
        ip: d.ip,
        countryCode: (d.country_code || 'DE').toUpperCase(),
        countryName: COUNTRY_NAME_FR[(d.country_code || '').toUpperCase()] || d.country || 'Cloud',
        isp: d.connection?.isp || 'Serveur Cloud',
        checkedAt: Date.now(),
      };
      return cachedServerIp;
    }
  } catch {
    // fallback below
  }
  return {
    ip: 'Serveur Cloud',
    countryCode: 'DE',
    countryName: 'Allemagne (Cloud Direct)',
    isp: 'Google Cloud',
    checkedAt: Date.now(),
  };
}

export async function verifySingleRelay(
  proxyUrl: string,
  source = 'Vérifié'
): Promise<VerifiedVpnRelay | null> {
  const parsed = isValidPublicProxyUrl(proxyUrl);
  if (!parsed) return null;

  const id = `${parsed.hostname}:${parsed.port || 80}`;
  const normalizedProxy = parsed.href.replace(/\/$/, '');
  const port = Number(parsed.port || 80);

  const probeHttps = async (): Promise<VerifiedVpnRelay | null> => {
    const started = Date.now();
    try {
      const res = await openProxiedHttpStream('https://ipwho.is/', proxyUrl, {}, 2400);
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.cleanup();
        return null;
      }
      const txt = await readStreamText(res);
      const info = JSON.parse(txt) as {
        ip?: string;
        country_code?: string;
        country?: string;
        connection?: { isp?: string };
      };
      if (!info.ip || !info.country_code) return null;
      const cc = info.country_code.toUpperCase();
      return {
        id,
        proxyUrl: normalizedProxy,
        host: parsed.hostname,
        port,
        countryCode: cc,
        countryName: COUNTRY_NAME_FR[cc] || info.country || cc,
        exitIp: info.ip,
        isp: info.connection?.isp || 'Fournisseur réseau',
        latencyMs: Date.now() - started,
        supportsHttps: true,
        verifiedAt: Date.now(),
        source,
      };
    } catch {
      return null;
    }
  };

  const probeHttp = async (): Promise<VerifiedVpnRelay | null> => {
    const started = Date.now();
    try {
      const res = await openProxiedHttpStream(
        'http://ip-api.com/json?fields=status,country,countryCode,query,isp',
        proxyUrl,
        {},
        2200
      );
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.cleanup();
        return null;
      }
      const txt = await readStreamText(res);
      const info = JSON.parse(txt) as {
        status?: string;
        country?: string;
        countryCode?: string;
        query?: string;
        isp?: string;
      };
      if (info.status !== 'success' || !info.query || !info.countryCode) return null;
      const cc = info.countryCode.toUpperCase();
      return {
        id,
        proxyUrl: normalizedProxy,
        host: parsed.hostname,
        port,
        countryCode: cc,
        countryName: COUNTRY_NAME_FR[cc] || info.country || cc,
        exitIp: info.query,
        isp: info.isp || 'Fournisseur réseau',
        latencyMs: Date.now() - started,
        supportsHttps: false,
        verifiedAt: Date.now(),
        source,
      };
    } catch {
      return null;
    }
  };

  const direct = await getServerDirectIp();
  const [httpsRes, httpRes] = await Promise.all([probeHttps(), probeHttp()]);
  const candidate = httpsRes ?? httpRes ?? null;
  if (!candidate || candidate.exitIp === direct.ip) {
    return null;
  }
  return candidate;
}

interface CandidateProxy {
  proxy: string;
  hintCountry: string;
  httpsHint: boolean;
  source: string;
}

async function fetchProxyCandidates(targetCountry?: string): Promise<CandidateProxy[]> {
  const [psSsl, psHttp, proxiflyHttp] = await Promise.all([
    fetch(
      'https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=protocolipport&format=json&protocol=http&ssl=yes&timeout=4000',
      { signal: AbortSignal.timeout(5000) }
    )
      .then((r) => r.json())
      .catch(() => ({ proxies: [] })),
    fetch(
      'https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=protocolipport&format=json&protocol=http&timeout=4000',
      { signal: AbortSignal.timeout(5000) }
    )
      .then((r) => r.json())
      .catch(() => ({ proxies: [] })),
    fetch('https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/http/data.json', {
      signal: AbortSignal.timeout(5000),
    })
      .then((r) => r.json())
      .catch(() => []),
  ]);

  const seen = new Set<string>();
  const candidates: CandidateProxy[] = [];

  const pushCandidate = (proxy: string, hintCountry: string, httpsHint: boolean, source: string) => {
    const cc = (hintCountry || '').toUpperCase();
    if (targetCountry && cc !== targetCountry.toUpperCase()) return;
    if (!targetCountry && !ALLOWED_CODES.has(cc)) return;
    if (!proxy || seen.has(proxy)) return;
    if (!isValidPublicProxyUrl(proxy)) return;
    seen.add(proxy);
    candidates.push({ proxy, hintCountry: cc, httpsHint, source });
  };

  for (const p of (psSsl?.proxies ?? []) as Array<{ proxy?: string; ip_data?: { countryCode?: string } }>) {
    if (p.proxy && p.ip_data?.countryCode) {
      pushCandidate(p.proxy, p.ip_data.countryCode, true, 'ProxyScrape SSL');
    }
  }
  for (const p of (Array.isArray(proxiflyHttp) ? proxiflyHttp : []) as Array<{
    proxy?: string;
    https?: boolean;
    geolocation?: { country?: string };
  }>) {
    if (p.proxy && p.geolocation?.country) {
      pushCandidate(p.proxy, p.geolocation.country, Boolean(p.https), 'Proxifly');
    }
  }
  for (const p of (psHttp?.proxies ?? []) as Array<{
    proxy?: string;
    ssl?: boolean;
    ip_data?: { countryCode?: string };
  }>) {
    if (p.proxy && p.ip_data?.countryCode) {
      pushCandidate(p.proxy, p.ip_data.countryCode, Boolean(p.ssl), 'ProxyScrape');
    }
  }

  // Prioritize HTTPS-capable relays first
  candidates.sort((a, b) => Number(b.httpsHint) - Number(a.httpsHint));
  return candidates;
}

export async function discoverVerifiedRelays(forceRefresh = false): Promise<VerifiedVpnRelay[]> {
  if (!forceRefresh && cachedRelays && Date.now() - cachedRelays.checkedAt < 3 * 60_000) {
    return cachedRelays.relays;
  }
  if (inFlightScan && !forceRefresh) {
    return inFlightScan;
  }

  inFlightScan = (async () => {
    const candidates = await fetchProxyCandidates();
    const byHint = new Map<string, CandidateProxy[]>();
    for (const c of candidates) {
      const arr = byHint.get(c.hintCountry) ?? [];
      if (arr.length < 3) {
        arr.push(c);
        byHint.set(c.hintCountry, arr);
      }
    }

    const probePool: CandidateProxy[] = [];
    for (const list of byHint.values()) {
      probePool.push(...list);
    }

    const verified: VerifiedVpnRelay[] = [];
    const seenIds = new Set<string>();
    const batchSize = 40;

    for (let i = 0; i < probePool.length; i += batchSize) {
      const batch = probePool.slice(i, i + batchSize);
      const settled = await Promise.allSettled(
        batch.map((c) => verifySingleRelay(c.proxy, c.source))
      );
      for (const s of settled) {
        if (s.status === 'fulfilled' && s.value && !seenIds.has(s.value.id)) {
          seenIds.add(s.value.id);
          verified.push(s.value);
        }
      }
    }

    verified.sort((a, b) => {
      if (a.supportsHttps !== b.supportsHttps) return a.supportsHttps ? -1 : 1;
      return a.latencyMs - b.latencyMs;
    });

    cachedRelays = { relays: verified, checkedAt: Date.now() };
    return verified;
  })().finally(() => {
    inFlightScan = null;
  });

  return inFlightScan;
}

export async function connectCountryRelay(
  countryCode: string,
  preferredRelayId?: string
): Promise<VerifiedVpnRelay | null> {
  const cc = countryCode.toUpperCase();
  const existing = await discoverVerifiedRelays(false);

  if (preferredRelayId) {
    const chosen = existing.find((r) => r.id === preferredRelayId);
    if (chosen) {
      const rechecked = await verifySingleRelay(chosen.proxyUrl, chosen.source);
      if (rechecked) return rechecked;
    }
  }

  // Test existing cached relays for the requested country first
  const cachedForCountry = existing.filter((r) => r.countryCode === cc);
  for (const cand of cachedForCountry.slice(0, 3)) {
    const rechecked = await verifySingleRelay(cand.proxyUrl, cand.source);
    if (rechecked && rechecked.countryCode === cc) {
      return rechecked;
    }
  }

  // Live probe fresh candidates specifically for that country
  const freshCandidates = (await fetchProxyCandidates(cc)).slice(0, 25);
  if (freshCandidates.length === 0) return null;

  const settled = await Promise.allSettled(
    freshCandidates.map((c) => verifySingleRelay(c.proxy, c.source))
  );
  const working = settled
    .filter(
      (s): s is PromiseFulfilledResult<VerifiedVpnRelay> =>
        s.status === 'fulfilled' && Boolean(s.value) && s.value!.countryCode === cc
    )
    .map((s) => s.value)
    .sort((a, b) => {
      if (a.supportsHttps !== b.supportsHttps) return a.supportsHttps ? -1 : 1;
      return a.latencyMs - b.latencyMs;
    });

  if (working[0]) {
    if (cachedRelays) {
      cachedRelays.relays = [
        working[0],
        ...cachedRelays.relays.filter((r) => r.id !== working[0].id),
      ];
    }
    return working[0];
  }

  return null;
}
