import type { CollectedMatch } from '../types/tv';
const aliases: Record<string, string> = {
  'deportivo moron': 'moron', 'club atletico moron': 'moron',
  'club atletico colegiales': 'colegiales',
  'belgium': 'belgique', 'italy': 'italie', 'turkiye': 'turquie', 'turkey': 'turquie',
  'man utd': 'manchester united', 'man city': 'manchester city',
  'comer unid': 'comerciantes unidos',
};
export function normalizeEntityName(value: string): string {
  const name = value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  return aliases[name] || name;
}
export function sameFixture(a: CollectedMatch, b: CollectedMatch): boolean {
  if (a.sport !== b.sport) return false;
  if (a.id === b.id) return true;
  if (!a.startTimeMs || !b.startTimeMs || !Number.isFinite(a.startTimeMs) || !Number.isFinite(b.startTimeMs)) return false;
  if (Math.abs(a.startTimeMs - b.startTimeMs) > 15 * 60_000) return false;
  if (normalizeEntityName(a.homeTeam) !== normalizeEntityName(b.homeTeam) || normalizeEntityName(a.awayTeam) !== normalizeEntityName(b.awayTeam)) return false;
  const la = normalizeEntityName(a.league), lb = normalizeEntityName(b.league);
  const generic = /^(football|football mondial|soccer|all)$/;
  return la === lb || generic.test(la) || generic.test(lb);
}
export function reconcileFixtures(list: CollectedMatch[]): CollectedMatch[] {
  const result: CollectedMatch[] = [];
  for (const match of list) {
    if (!match?.id || !match.homeTeam || !match.awayTeam) continue;
    const index = result.findIndex(old => sameFixture(old, match));
    if (index < 0) { result.push(match); continue; }
    const old = result[index];
    // A timestamp beats a score: corrections can reduce scores.
    const next = (match.updatedAt ?? 0) >= (old.updatedAt ?? 0) ? match : old;
    const other = next === match ? old : match;
    result[index] = { ...other, ...next, id: old.id,
      media: { ...other.media, ...Object.fromEntries(Object.entries(next.media ?? {}).filter(([, v]) => !!v)) },
      broadcasterHint: next.broadcasterHint || other.broadcasterHint,
      broadcasts: (next.broadcasts ?? []).filter(b => b.eventId === old.id),
    };
  }
  return result;
}
