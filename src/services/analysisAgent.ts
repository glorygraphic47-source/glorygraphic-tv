import type { CollectedMatch, MatchAnalysis } from '@/src/types/tv';

export async function runMatchAnalysisAgent(
  matches: CollectedMatch[],
  signal?: AbortSignal
): Promise<MatchAnalysis[]> {
  const fotmobIds = matches
    .filter((m) => m.id.startsWith('fm_'))
    .slice(0, 10)
    .map((m) => m.id);

  if (fotmobIds.length === 0) return [];

  const res = await fetch('/api/match-analysis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ matchIds: fotmobIds }),
    signal,
  });

  if (!res.ok) throw new Error(`Analysis HTTP ${res.status}`);
  const data = (await res.json()) as { analyses?: MatchAnalysis[] };
  return data.analyses ?? [];
}

export async function fetchSingleMatchAnalysis(
  matchId: string,
  signal?: AbortSignal
): Promise<MatchAnalysis | null> {
  const res = await fetch(`/api/match-analysis?id=${encodeURIComponent(matchId)}`, { signal });
  if (!res.ok) return null;
  const data = (await res.json()) as { analyses?: MatchAnalysis[] };
  return data.analyses?.[0] ?? null;
}
