import type { CollectedMatch, MatchPhase } from '../../src/types/tv.ts';
import { sameFixture, reconcileFixtures } from '../../src/services/fixtureIdentity.ts';
type Obj = Record<string, any>;
export interface FootballResult { liveMatches: CollectedMatch[]; upcomingMatches: CollectedMatch[]; recentMatches: CollectedMatch[]; collectedAt: number; onlineFeedsCount: number; failedFeeds: string[]; stale: boolean; }
// JSON parsing is included in the timeout, not only receipt of headers.
async function json(url: string, timeout = 8000): Promise<Obj> {
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeout);
  try { const res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } }); if (!res.ok) throw new Error(`HTTP ${res.status}`); return await res.json(); }
  finally { clearTimeout(timer); }
}
const score = (v: unknown) => v == null ? '' : String(v);
const image = (v: unknown): string | undefined => typeof v === 'string' && /^https:\/\//i.test(v) ? v : undefined;
const fotmobAsset = (kind: 'teamlogo' | 'leaguelogo', id: unknown) => /^\d+$/.test(String(id ?? '')) ? `https://images.fotmob.com/image_resources/logo/${kind}/${id}.png` : undefined;
const countryCodes: Record<string,string> = {ENG:'GB',SCO:'GB',WAL:'GB',FRA:'FR',GER:'DE',ESP:'ES',ITA:'IT',BEL:'BE',POR:'PT',NED:'NL',BEN:'BJ',NGA:'NG',CIV:'CI',BRA:'BR',ARG:'AR',TUR:'TR',MAR:'MA'};
const isoCountry = (v: unknown) => typeof v === 'string' ? (/^[a-z]{2}$/i.test(v) ? v.toUpperCase() : countryCodes[v.toUpperCase()]) : undefined;
const logo = (o: Obj | undefined) => image(o?.logo) || image(o?.logos?.[0]?.href) || image(o?.imageUrl);
export function espnPhase(type: Obj): MatchPhase {
  const status = `${type.name ?? ''} ${type.description ?? ''}`.toLowerCase();
  if (/cancel/.test(status)) return 'cancelled';
  if (/postpon/.test(status)) return 'postponed';
  if (/suspend|interrupt|abandon/.test(status)) return 'suspended';
  return type.state === 'in' ? 'live' : type.state === 'pre' ? 'upcoming' : type.state === 'post' ? 'finished' : 'unknown';
}
async function espn(): Promise<CollectedMatch[]> {
  const data = await json('https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?limit=500');
  const fetchedAt = Date.now();
  return (data.events ?? []).flatMap((ev: Obj) => {
    const comp = ev.competitions?.[0]; const list = comp?.competitors ?? [];
    const home = list.find((c: Obj) => c.homeAway === 'home'), away = list.find((c: Obj) => c.homeAway === 'away');
    if (!ev.id || !home?.team?.displayName || !away?.team?.displayName) return [];
    const league = ev.league ?? comp.league ?? (data.leagues?.length === 1 ? data.leagues[0] : undefined);
    const flag = home.team.flag; const countryCode = home.team.country?.abbreviation;
    return [{ id: `espn_Football_${ev.id}`, sport: 'Football', league: league?.name || 'Football mondial',
      homeTeam: home.team.displayName, awayTeam: away.team.displayName,
      homeScore: score(home.score), awayScore: score(away.score), phase: espnPhase(ev.status?.type ?? {}),
      statusDetail: ev.status?.type?.shortDetail || ev.status?.type?.description || 'Statut à confirmer',
      startTimeMs: (ev.date ? Date.parse(ev.date) : 0) || 0,
      broadcasterHint: comp.broadcasts?.flatMap((b: Obj) => b.names ?? []).join(' / ') || undefined,
      sourceLabel: 'ESPN', updatedAt: fetchedAt,
      media: { homeLogo: logo(home.team), awayLogo: logo(away.team), competitionLogo: logo(league),
        countryCode: isoCountry(countryCode),
        countryFlag: image(flag?.href) },
    } as CollectedMatch];
  });
}
async function fotmob(date: string): Promise<CollectedMatch[]> {
  const data = await json(`https://www.fotmob.com/api/data/matches?date=${date}`); const now = Date.now();
  return (data.leagues ?? []).flatMap((lg: Obj) => (lg.matches ?? []).flatMap((m: Obj) => {
    if (!m.id || !m.home?.name || !m.away?.name) return [];
    const s = m.status ?? {};
    const phase: MatchPhase = s.cancelled ? 'cancelled' : s.postponed ? 'postponed' : s.finished ? 'finished' : s.ongoing ? 'live' : s.started ? 'unknown' : 'upcoming';
    return [{ id: `fm_${m.id}`, sport: 'Football', league: lg.name || 'Football mondial',
      homeTeam: m.home.name, awayTeam: m.away.name, homeScore: score(m.home.score), awayScore: score(m.away.score),
      phase, statusDetail: s.liveTime?.short || (phase === 'finished' ? 'Terminé' : phase === 'upcoming' ? 'Programmé' : phase === 'live' ? 'En direct' : 'Statut à confirmer'),
      startTimeMs: (s.utcTime ? Date.parse(s.utcTime) : 0) || 0, sourceLabel: 'FotMob', updatedAt: now,
      media: { homeLogo: logo(m.home) || fotmobAsset('teamlogo', m.home.id), awayLogo: logo(m.away) || fotmobAsset('teamlogo', m.away.id), competitionLogo: logo(lg) || fotmobAsset('leaguelogo', lg.primaryId ?? lg.id), countryName: lg.country,
        countryCode: isoCountry(lg.ccode) },
    } as CollectedMatch];
  }));
}
let cached: FootballResult | undefined;
let inFlight: Promise<FootballResult> | undefined;
export async function collectFootball(): Promise<FootballResult> {
  if (cached && Date.now() - cached.collectedAt < 20_000) return cached;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    // Include adjacent UTC days for matches spanning midnight and tomorrow's programme.
    const dates = [-1, 0, 1].map(offset => new Date(Date.now() + offset * 86400_000).toISOString().slice(0,10).replace(/-/g,''));
    const names = ['ESPN', ...dates.map(d => `FotMob ${d}`)];
    const results = await Promise.allSettled([espn(), ...dates.map(fotmob)]);
    const failedFeeds = results.flatMap((r,i) => r.status === 'rejected' ? [names[i]] : []);
    const ok = results.filter(r => r.status === 'fulfilled').length;
    if (!ok) {
      if (cached) return { ...cached, onlineFeedsCount: 0, stale: true, failedFeeds,
        liveMatches: cached.liveMatches.map(m => ({...m, stale: true})) };
      throw new Error('Tous les fournisseurs de programmes sont indisponibles.');
    }
    const fresh = reconcileFixtures(results.flatMap(r => r.status === 'fulfilled' ? r.value : []));
    const preserved = failedFeeds.length && cached ? [...cached.liveMatches,...cached.upcomingMatches,...cached.recentMatches].filter(m => Date.now() - (m.updatedAt ?? 0) < 120_000 && !fresh.some(n => sameFixture(m,n))).map(m => ({...m,stale:true})) : [];
    const matches = [...fresh,...preserved];
    const order = (a: CollectedMatch,b: CollectedMatch) => (a.startTimeMs || Infinity) - (b.startTimeMs || Infinity);
    cached = { liveMatches: matches.filter(m => m.phase === 'live'), upcomingMatches: matches.filter(m => !['live','finished'].includes(m.phase)).sort(order),
      recentMatches: matches.filter(m => m.phase === 'finished').sort((a,b) => -order(a,b)),
      collectedAt: Date.now(), onlineFeedsCount: ok, failedFeeds, stale: failedFeeds.length > 0 };
    return cached;
  })();
  try { return await inFlight; } finally { inFlight = undefined; }
}
