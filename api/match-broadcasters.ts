import type { IncomingMessage, ServerResponse } from 'node:http';

export interface AnnouncedBroadcaster {
  name: string;
  territory?: string;
  language?: string;
  provider: string;
}

const DEFAULT_COUNTRIES = ['FR', 'GB', 'US', 'PT', 'ES', 'DE', 'MA'] as const;

const COUNTRY_DEFAULT_LANG: Record<string, string> = {
  FR: 'fr',
  GB: 'en',
  US: 'en',
  CA: 'en',
  AU: 'en',
  ZA: 'en',
  PT: 'pt',
  BR: 'pt',
  ES: 'es',
  DE: 'de',
  IT: 'it',
  MA: 'ar',
  QA: 'ar',
  SA: 'ar',
  EG: 'ar',
  AE: 'ar',
};

const PLACEHOLDER_BROADCASTER_RE =
  /^(canal a confirmar|a confirmar|to be confirmed|tbc|tba|tbd|not confirmed|unconfirmed|none|n\/a)$/i;

interface CacheEntry {
  broadcasters: AnnouncedBroadcaster[];
  expiresAt: number;
}

const tvCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<AnnouncedBroadcaster[]>>();

async function fetchCountryTv(fmMatchId: string, countryCode: string): Promise<AnnouncedBroadcaster[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);
  try {
    const res = await fetch(
      `https://www.fotmob.com/api/data/tvlisting?matchId=${encodeURIComponent(fmMatchId)}&countryCode=${encodeURIComponent(countryCode)}`,
      {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        cache: 'no-store',
        signal: controller.signal,
      }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { name?: string };
    const rawName = (data?.name || '').trim();
    if (!rawName) return [];

    const parts = rawName
      .split(/\s*\/\s*/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2 && !PLACEHOLDER_BROADCASTER_RE.test(s));

    const lang = COUNTRY_DEFAULT_LANG[countryCode.toUpperCase()];
    return parts.map((name) => ({
      name,
      territory: countryCode.toUpperCase(),
      ...(lang ? { language: lang } : {}),
      provider: 'FotMob TV',
    }));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchFotMobTvBroadcasters(
  fmMatchId: string,
  countries: readonly string[] = DEFAULT_COUNTRIES
): Promise<AnnouncedBroadcaster[]> {
  const cleanId = fmMatchId.replace(/^fm_/, '').trim();
  if (!/^\d+$/.test(cleanId)) return [];

  const now = Date.now();
  const cached = tvCache.get(cleanId);
  if (cached && cached.expiresAt > now) {
    return cached.broadcasters;
  }

  const pending = inFlight.get(cleanId);
  if (pending) return pending;

  const task = (async () => {
    try {
      const settled = await Promise.all(countries.map((cc) => fetchCountryTv(cleanId, cc)));
      const seen = new Set<string>();
      const combined: AnnouncedBroadcaster[] = [];
      for (const list of settled) {
        for (const b of list) {
          const k = `${b.name.toLowerCase()}_${b.territory || ''}`;
          if (seen.has(k)) continue;
          seen.add(k);
          combined.push(b);
        }
      }
      // Cache hits for 10 min; cache empty responses for 2 min so late announcements appear fast
      tvCache.set(cleanId, {
        broadcasters: combined,
        expiresAt: Date.now() + (combined.length > 0 ? 10 * 60_000 : 2 * 60_000),
      });
      return combined;
    } finally {
      inFlight.delete(cleanId);
    }
  })();

  inFlight.set(cleanId, task);
  return task;
}

export function mergeBroadcasterLists(
  primary: AnnouncedBroadcaster[],
  secondary: AnnouncedBroadcaster[]
): AnnouncedBroadcaster[] {
  const seen = new Set<string>();
  const out: AnnouncedBroadcaster[] = [];
  for (const b of [...primary, ...secondary]) {
    const key = `${b.name.toLowerCase()}_${(b.territory || '').toUpperCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(b);
  }
  return out;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=300');

  try {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const matchId = (urlObj.searchParams.get('matchId') || '').trim();
    if (!matchId) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'Paramètre matchId manquant', broadcasters: [] }));
      return;
    }

    const broadcasters = await fetchFotMobTvBroadcasters(matchId, [
      'FR',
      'GB',
      'US',
      'PT',
      'ES',
      'DE',
      'IT',
      'MA',
      'ZA',
    ]);
    res.statusCode = 200;
    res.end(JSON.stringify({ matchId, broadcasters, checkedAt: Date.now() }));
  } catch (err) {
    res.statusCode = 502;
    res.end(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Erreur diffuseurs TV',
        broadcasters: [],
      })
    );
  }
}
