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
  { code: 'BE', name: 'Belgique' },
  { code: 'CH', name: 'Suisse' },
  { code: 'US', name: 'États-Unis' },
  { code: 'GB', name: 'Royaume-Uni' },
  { code: 'CA', name: 'Canada' },
  { code: 'DE', name: 'Allemagne' },
  { code: 'ES', name: 'Espagne' },
  { code: 'IT', name: 'Italie' },
  { code: 'NL', name: 'Pays-Bas' },
  { code: 'PT', name: 'Portugal' },
  { code: 'MA', name: 'Maroc' },
  { code: 'TN', name: 'Tunisie' },
  { code: 'SN', name: 'Sénégal' },
  { code: 'CI', name: 'Côte d’Ivoire' },
  { code: 'BR', name: 'Brésil' },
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
  timeoutMs = 10000,
  method: 'GET' | 'HEAD' = 'GET'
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
      const connectTarget = `${target.hostname}:${targetPort}`;

      const handleConnectSuccess = (connectRes: http.IncomingMessage, socket: net.Socket, head?: Buffer) => {
        if (connectRes.statusCode !== 200) {
          socket.destroy();
          done(new Error(`Relais HTTPS refusé (HTTP ${connectRes.statusCode})`));
          return;
        }

        if (head && head.length > 0) {
          socket.unshift(head);
        }

        const tlsSocket = tls.connect({
          socket,
          servername: target.hostname,
          rejectUnauthorized: false,
        });
        tlsSocket.setTimeout(timeoutMs);

        tlsSocket.on('timeout', () => {
          tlsSocket.destroy();
          socket.destroy();
          done(new Error('Délai TLS via le relais VPN expiré'));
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
            method,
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
                customAgent.destroy();
              },
            });
          }
        );

        upReq.on('timeout', () => {
          upReq.destroy();
          tlsSocket.destroy();
          socket.destroy();
          customAgent.destroy();
          done(new Error('Délai expiré via le relais VPN'));
        });
        upReq.on('error', (err) => {
          tlsSocket.destroy();
          socket.destroy();
          customAgent.destroy();
          done(err);
        });
        upReq.end();
      };

      const connectHeaders: Record<string, string> = {
        Host: connectTarget,
      };
      if (proxyAuth) connectHeaders['Proxy-Authorization'] = proxyAuth;

      if (proxyUrl.protocol === 'https:') {
        const proxyTls = tls.connect({
          host: proxyHost,
          port: proxyPort,
          rejectUnauthorized: false,
          timeout: timeoutMs,
        });
        const tlsProxyAgent = new http.Agent({ keepAlive: false });
        (tlsProxyAgent as unknown as { createConnection: () => tls.TLSSocket }).createConnection = () =>
          proxyTls;

        const connectReq = http.request({
          host: proxyHost,
          port: proxyPort,
          method: 'CONNECT',
          path: connectTarget,
          agent: tlsProxyAgent,
          headers: connectHeaders,
          timeout: timeoutMs,
        });
        connectReq.on('connect', handleConnectSuccess);
        connectReq.on('timeout', () => {
          connectReq.destroy();
          proxyTls.destroy();
          done(new Error('Délai de connexion au relais HTTPS expiré'));
        });
        connectReq.on('error', (err) => {
          proxyTls.destroy();
          done(err);
        });
        proxyTls.on('timeout', () => {
          proxyTls.destroy();
          done(new Error('Délai TLS relais VPN expiré'));
        });
        proxyTls.on('error', (err) => {
          done(err);
        });
        connectReq.end();
        return;
      }

      const connectReq = http.request({
        host: proxyHost,
        port: proxyPort,
        method: 'CONNECT',
        path: connectTarget,
        headers: connectHeaders,
        timeout: timeoutMs,
      });

      connectReq.on('connect', handleConnectSuccess);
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
        method,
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

let cachedServerIp: {
  ip: string;
  ipv4?: string;
  countryCode: string;
  countryName: string;
  isp: string;
  checkedAt: number;
} | null = null;

export async function getServerDirectIp(): Promise<{
  ip: string;
  ipv4?: string;
  countryCode: string;
  countryName: string;
  isp: string;
  checkedAt: number;
}> {
  if (cachedServerIp && Date.now() - cachedServerIp.checkedAt < 5 * 60_000) {
    return cachedServerIp;
  }
  try {
    const [whoRes, ipv4Res] = await Promise.all([
      fetch('https://ipwho.is/', { signal: AbortSignal.timeout(4500) })
        .then((r) => r.json())
        .catch(() => null),
      fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(4500) })
        .then((r) => r.json())
        .catch(() => null),
    ]);
    const d = whoRes as {
      ip?: string;
      country_code?: string;
      country?: string;
      connection?: { isp?: string };
    } | null;
    const v4 = (ipv4Res as { ip?: string } | null)?.ip;

    if (d?.ip || v4) {
      cachedServerIp = {
        ip: d?.ip || v4 || 'Serveur Cloud',
        ipv4: v4 || undefined,
        countryCode: (d?.country_code || 'DE').toUpperCase(),
        countryName: COUNTRY_NAME_FR[(d?.country_code || '').toUpperCase()] || d?.country || 'Cloud',
        isp: d?.connection?.isp || 'Serveur Cloud',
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

  const defaultPort = parsed.protocol === 'https:' ? 443 : 80;
  const port = Number(parsed.port || defaultPort);
  const id = `${parsed.hostname}:${port}`;
  const normalizedProxy = parsed.href.replace(/\/$/, '');

  const probeHttps = async (): Promise<VerifiedVpnRelay | null> => {
    const started = Date.now();
    try {
      const res = await openProxiedHttpStream('https://ipwho.is/', proxyUrl, {}, 3200);
      if (res.statusCode >= 200 && res.statusCode < 300) {
        const txt = await readStreamText(res);
        const info = JSON.parse(txt) as {
          ip?: string;
          country_code?: string;
          country?: string;
          connection?: { isp?: string };
        };
        if (info.ip && info.country_code) {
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
        }
      } else {
        res.cleanup();
      }
    } catch {
      // Fallback to second HTTPS IP endpoint below
    }

    const fallbackStarted = Date.now();
    try {
      const res2 = await openProxiedHttpStream('https://ipinfo.io/json', proxyUrl, {}, 3200);
      if (res2.statusCode < 200 || res2.statusCode >= 300) {
        res2.cleanup();
        return null;
      }
      const txt2 = await readStreamText(res2);
      const info2 = JSON.parse(txt2) as {
        ip?: string;
        country?: string;
        org?: string;
      };
      if (!info2.ip || !info2.country) return null;
      const cc = info2.country.toUpperCase();
      return {
        id,
        proxyUrl: normalizedProxy,
        host: parsed.hostname,
        port,
        countryCode: cc,
        countryName: COUNTRY_NAME_FR[cc] || cc,
        exitIp: info2.ip,
        isp: info2.org || 'Fournisseur réseau',
        latencyMs: Date.now() - fallbackStarted,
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
        2600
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
  // Probe HTTPS first (fast & prioritized); fallback to HTTP if HTTPS fails
  const httpsRes = await probeHttps();
  const candidate = httpsRes ?? (await probeHttp());
  if (
    !candidate ||
    candidate.exitIp === direct.ip ||
    (direct.ipv4 && candidate.exitIp === direct.ipv4)
  ) {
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
  const geonodeCountryParam = targetCountry ? `&country=${encodeURIComponent(targetCountry.toUpperCase())}` : '';
  const [psSsl, psHttp, proxiflyHttps, proxiflyHttp, geonodeRes] = await Promise.all([
    fetch(
      'https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=protocolipport&format=json&protocol=http&ssl=yes&timeout=5000',
      { signal: AbortSignal.timeout(5500) }
    )
      .then((r) => r.json())
      .catch(() => ({ proxies: [] })),
    fetch(
      'https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=protocolipport&format=json&protocol=http&timeout=5000',
      { signal: AbortSignal.timeout(5500) }
    )
      .then((r) => r.json())
      .catch(() => ({ proxies: [] })),
    fetch('https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/https/data.json', {
      signal: AbortSignal.timeout(5500),
    })
      .then((r) => r.json())
      .catch(() => []),
    fetch('https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/protocols/http/data.json', {
      signal: AbortSignal.timeout(5500),
    })
      .then((r) => r.json())
      .catch(() => []),
    fetch(
      `https://proxylist.geonode.com/api/proxy-list?limit=150&page=1&sort_by=lastChecked&sort_type=desc&protocols=http%2Chttps${geonodeCountryParam}`,
      { signal: AbortSignal.timeout(5500) }
    )
      .then((r) => r.json())
      .catch(() => ({ data: [] })),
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

  for (const p of (Array.isArray(proxiflyHttps) ? proxiflyHttps : []) as Array<{
    proxy?: string;
    geolocation?: { country?: string };
  }>) {
    if (p.proxy && p.geolocation?.country) {
      pushCandidate(p.proxy, p.geolocation.country, true, 'Proxifly HTTPS');
    }
  }
  for (const p of (psSsl?.proxies ?? []) as Array<{ proxy?: string; ip_data?: { countryCode?: string } }>) {
    if (p.proxy && p.ip_data?.countryCode) {
      pushCandidate(p.proxy, p.ip_data.countryCode, true, 'ProxyScrape SSL');
    }
  }
  for (const p of (geonodeRes?.data ?? []) as Array<{
    ip?: string;
    port?: string | number;
    country?: string;
    protocols?: string[];
  }>) {
    if (p.ip && p.port && p.country) {
      const supportsHttps = Array.isArray(p.protocols) && p.protocols.includes('https');
      const url = `http://${p.ip}:${p.port}`;
      pushCandidate(url, p.country, supportsHttps, 'GeoNode');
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
      if (arr.length < 4) {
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
    const batchSize = 45;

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

function mergeRelaysIntoCache(newRelays: VerifiedVpnRelay[]) {
  if (!cachedRelays || newRelays.length === 0) return;
  const map = new Map<string, VerifiedVpnRelay>();
  newRelays.forEach((r) => map.set(r.id, r));
  cachedRelays.relays.forEach((r) => {
    if (!map.has(r.id)) map.set(r.id, r);
  });
  cachedRelays.relays = Array.from(map.values()).sort((a, b) => {
    if (a.supportsHttps !== b.supportsHttps) return a.supportsHttps ? -1 : 1;
    return a.latencyMs - b.latencyMs;
  });
}

export async function connectCountryRelayWithBackups(
  countryCode: string,
  preferredRelayId?: string,
  excludeIds: string[] = []
): Promise<{ primary: VerifiedVpnRelay; backups: VerifiedVpnRelay[] } | null> {
  const cc = countryCode.toUpperCase();
  const excluded = new Set(excludeIds);
  const existing = await discoverVerifiedRelays(false);
  const workingList: VerifiedVpnRelay[] = [];
  const seenIds = new Set<string>();

  const pushWorking = (relay: VerifiedVpnRelay) => {
    if (!seenIds.has(relay.id) && !excluded.has(relay.id)) {
      seenIds.add(relay.id);
      workingList.push(relay);
    }
  };

  if (preferredRelayId && !excluded.has(preferredRelayId)) {
    const chosen = existing.find((r) => r.id === preferredRelayId);
    if (chosen) {
      const rechecked = await verifySingleRelay(chosen.proxyUrl, chosen.source);
      if (rechecked) pushWorking(rechecked);
    }
  }

  // Test existing cached relays for the requested country in parallel
  const cachedForCountry = existing
    .filter((r) => r.countryCode === cc && !excluded.has(r.id) && !seenIds.has(r.id))
    .slice(0, 5);
  if (cachedForCountry.length > 0) {
    const recheckedPool = await Promise.allSettled(
      cachedForCountry.map((cand) => verifySingleRelay(cand.proxyUrl, cand.source))
    );
    for (const s of recheckedPool) {
      if (s.status === 'fulfilled' && s.value && s.value.countryCode === cc) {
        pushWorking(s.value);
      }
    }
  }

  // If we don't yet have at least 2 HTTPS-capable relays, probe fresh candidates for that country
  const httpsCount = workingList.filter((r) => r.supportsHttps).length;
  if (workingList.length < 3 || httpsCount === 0) {
    const freshCandidates = (await fetchProxyCandidates(cc))
      .filter((c) => {
        const parsed = isValidPublicProxyUrl(c.proxy);
        if (!parsed) return false;
        const cDefaultPort = parsed.protocol === 'https:' ? 443 : 80;
        const cid = `${parsed.hostname}:${parsed.port || cDefaultPort}`;
        return !excluded.has(cid) && !seenIds.has(cid);
      })
      .slice(0, 30);

    if (freshCandidates.length > 0) {
      const settled = await Promise.allSettled(
        freshCandidates.map((c) => verifySingleRelay(c.proxy, c.source))
      );
      for (const s of settled) {
        if (s.status === 'fulfilled' && s.value && s.value.countryCode === cc) {
          pushWorking(s.value);
        }
      }
    }
  }

  if (workingList.length === 0) {
    return null;
  }

  workingList.sort((a, b) => {
    if (preferredRelayId) {
      if (a.id === preferredRelayId) return -1;
      if (b.id === preferredRelayId) return 1;
    }
    if (a.supportsHttps !== b.supportsHttps) return a.supportsHttps ? -1 : 1;
    return a.latencyMs - b.latencyMs;
  });

  mergeRelaysIntoCache(workingList);
  return {
    primary: workingList[0],
    backups: workingList.slice(1, 5),
  };
}

export async function connectCountryRelay(
  countryCode: string,
  preferredRelayId?: string
): Promise<VerifiedVpnRelay | null> {
  const result = await connectCountryRelayWithBackups(countryCode, preferredRelayId);
  return result?.primary ?? null;
}

export async function maintainRelayConnection(params: {
  countryCode: string;
  currentProxyUrl?: string;
  currentRelayId?: string;
  excludeIds?: string[];
  forceRotate?: boolean;
}): Promise<{
  status: 'healthy' | 'rotated';
  relay: VerifiedVpnRelay;
  backups: VerifiedVpnRelay[];
} | null> {
  const cc = params.countryCode.toUpperCase();
  const excluded = new Set(params.excludeIds ?? []);

  if (!params.forceRotate && params.currentProxyUrl && !excluded.has(params.currentRelayId ?? '')) {
    const alive = await verifySingleRelay(params.currentProxyUrl, 'Relais VPN actif');
    if (alive && alive.countryCode === cc) {
      const cachedBackups = (cachedRelays?.relays ?? [])
        .filter((r) => r.countryCode === cc && r.id !== alive.id && !excluded.has(r.id))
        .slice(0, 4);
      mergeRelaysIntoCache([alive]);
      return {
        status: 'healthy',
        relay: alive,
        backups: cachedBackups,
      };
    }
  }

  if (params.currentRelayId) {
    excluded.add(params.currentRelayId);
  }
  const rotated = await connectCountryRelayWithBackups(cc, undefined, Array.from(excluded));
  if (!rotated) return null;
  return {
    status: 'rotated',
    relay: rotated.primary,
    backups: rotated.backups,
  };
}
