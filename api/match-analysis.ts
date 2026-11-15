import type { IncomingMessage, ServerResponse } from 'node:http';

interface MatchAnalysis {
  matchId: string;
  homeForm: string[];
  awayForm: string[];
  h2h: { homeWins: number; draws: number; awayWins: number } | null;
  prediction: {
    homePct: number;
    drawPct: number;
    awayPct: number;
    favoriteLabel: string;
  };
  venue?: string;
  liveStats: Array<{ label: string; home: string; away: string }>;
  facts: string[];
  updatedAt: number;
}

function mapFormChar(r?: string): string {
  const up = (r || '').toUpperCase();
  if (up === 'W') return 'V';
  if (up === 'D') return 'N';
  if (up === 'L') return 'D';
  return '•';
}

function formScore(form: string[]): number {
  return form.reduce((acc, ch) => acc + (ch === 'V' ? 3 : ch === 'N' ? 1 : 0), 0);
}

function translateFact(fact: string): string {
  return fact
    .replace(/haven't lost in (\d+) matches?/gi, 'invaincu sur les $1 derniers matchs')
    .replace(/have scored in their last (\d+) away matches?/gi, 'a marqué lors des $1 derniers déplacements')
    .replace(/have scored in their last (\d+) home matches?/gi, 'a marqué lors des $1 derniers matchs à domicile')
    .replace(/have scored (\d+) goals in their last (\d+) matches?/gi, 'a inscrit $1 buts sur les $2 derniers matchs')
    .replace(/have an average of ([\d.]+) goals in their last three matches?/gi, 'marque en moyenne $1 buts sur ses 3 derniers matchs')
    .replace(/have an average of ([\d.]+) goals/gi, 'affiche une moyenne de $1 buts')
    .replace(/in five matches/gi, 'sur 5 matchs')
    .replace(/\band\b/gi, 'et')
    .replace(/while ([^,]+) have scored (\d+)/gi, 'tandis que $1 en a inscrit $2')
    .replace(/while ([^,]+) have /gi, 'tandis que $1 affiche ')
    .replace(/Haven't kept a clean sheet in (\d+) matches?/gi, 'a encaissé au moins 1 but sur les $1 derniers matchs');
}

async function fetchSingleAnalysis(matchId: string): Promise<MatchAnalysis | null> {
  if (!matchId.startsWith('fm_')) return null;
  const numericId = matchId.slice(3);
  if (!/^\d+$/.test(numericId)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(
      `https://www.fotmob.com/api/data/matchDetails?matchId=${numericId}`,
      { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: controller.signal }
    );
    if (!res.ok) return null;

    const data = (await res.json()) as {
      general?: { homeTeam?: { name?: string }; awayTeam?: { name?: string } };
      content?: {
        matchFacts?: {
          teamForm?: Array<Array<{ resultString?: string }>>;
          infoBox?: { Stadium?: { name?: string } };
          insights?: Array<{ text?: string }>;
          poll?: {
            oddspoll?: {
              HomeTeam?: string;
              AwayTeam?: string;
              Facts?: Array<{ defaultText?: string }>;
            };
          };
        };
        h2h?: { summary?: [number, number, number] };
        stats?: {
          Periods?: {
            All?: {
              stats?: Array<{
                stats?: Array<{ title?: string; stats?: [unknown, unknown] }>;
              }>;
            };
          };
        };
      };
    };

    const mf = data.content?.matchFacts;
    const rawForm = mf?.teamForm ?? [];
    const homeForm = (rawForm[0] ?? []).slice(0, 5).map((f) => mapFormChar(f.resultString));
    const awayForm = (rawForm[1] ?? []).slice(0, 5).map((f) => mapFormChar(f.resultString));

    const h2hArr = data.content?.h2h?.summary;
    const h2h =
      Array.isArray(h2hArr) && h2hArr.length >= 3
        ? {
            homeWins: Number(h2hArr[0] ?? 0),
            draws: Number(h2hArr[1] ?? 0),
            awayWins: Number(h2hArr[2] ?? 0),
          }
        : null;

    const hPts = formScore(homeForm) + (h2h ? h2h.homeWins * 1.5 : 0) + 2;
    const aPts = formScore(awayForm) + (h2h ? h2h.awayWins * 1.5 : 0);
    const dPts = 4 + (h2h ? h2h.draws : 0);
    const total = Math.max(1, hPts + aPts + dPts);
    const homePct = Math.round((hPts / total) * 100);
    const awayPct = Math.round((aPts / total) * 100);
    const drawPct = Math.max(5, 100 - homePct - awayPct);

    const homeName = data.general?.homeTeam?.name || mf?.poll?.oddspoll?.HomeTeam || 'Domicile';
    const awayName = data.general?.awayTeam?.name || mf?.poll?.oddspoll?.AwayTeam || 'Extérieur';

    const favoriteLabel =
      homePct > awayPct + 6
        ? `Avantage ${homeName}`
        : awayPct > homePct + 6
          ? `Avantage ${awayName}`
          : 'Match équilibré';

    const liveStats: Array<{ label: string; home: string; away: string }> = [];
    const seenLabels = new Set<string>();
    const statGroups = data.content?.stats?.Periods?.All?.stats ?? [];
    for (const grp of statGroups) {
      for (const s of grp.stats ?? []) {
        if (!s.title || !Array.isArray(s.stats) || s.stats.length < 2) continue;
        if (
          /possession|total shots|shots on target|expected goals|xg|corners/i.test(s.title) &&
          liveStats.length < 5
        ) {
          const label = s.title
            .replace('Ball possession', 'Possession')
            .replace('Total shots', 'Tirs totaux')
            .replace('Shots on target', 'Tirs cadrés')
            .replace('Expected goals (xG)', 'xG');
          if (seenLabels.has(label)) continue;
          seenLabels.add(label);
          liveStats.push({
            label,
            home: String(s.stats[0] ?? '0'),
            away: String(s.stats[1] ?? '0'),
          });
        }
      }
    }

    const rawFacts = [
      ...(mf?.poll?.oddspoll?.Facts ?? []).map((f) => f.defaultText || ''),
      ...(mf?.insights ?? []).map((i) => i.text || ''),
    ].filter(Boolean);

    const facts = Array.from(new Set(rawFacts.map(translateFact))).slice(0, 4);

    return {
      matchId,
      homeForm,
      awayForm,
      h2h,
      prediction: { homePct, drawPct, awayPct, favoriteLabel },
      venue: mf?.infoBox?.Stadium?.name,
      liveStats,
      facts,
      updatedAt: Date.now(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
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

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  try {
    let ids: string[] = [];
    if (req.method === 'POST') {
      const body = (await readJsonBody(req)) as { matchIds?: string[] };
      ids = Array.isArray(body?.matchIds) ? body.matchIds.slice(0, 10) : [];
    } else {
      const urlObj = new URL(req.url || '/', 'http://localhost');
      const single = urlObj.searchParams.get('id') || '';
      if (single) ids = [single];
    }

    const settled = await Promise.allSettled(ids.map((id) => fetchSingleAnalysis(id)));
    const analyses: MatchAnalysis[] = [];
    for (const s of settled) {
      if (s.status === 'fulfilled' && s.value) analyses.push(s.value);
    }

    res.statusCode = 200;
    res.end(JSON.stringify({ analyses, updatedAt: Date.now() }));
  } catch (err) {
    res.statusCode = 400;
    res.end(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Erreur analyse match',
        analyses: [],
      })
    );
  }
}
