import type { FamelackChannel } from '@/src/services/famelackApi';

export type FootCategoryId =
  | 'football_clubs'
  | 'ligues_direct'
  | 'national_sport'
  | 'omni_autres';

export interface FootPortalSummary {
  id: string;
  name: string;
  status: 'online' | 'unavailable';
  rawCount: number;
  uniqueCount: number;
  note: string;
}

export interface FootChannelsResponse {
  channels: FamelackChannel[];
  stats: {
    totalUnique: number;
    rawCollected: number;
    duplicatesMerged: number;
    byLanguage: Array<{ code: string; label: string; count: number }>;
    byCategory: Array<{ id: FootCategoryId; label: string; count: number }>;
    byPortal: FootPortalSummary[];
    collectedAt: number;
  };
}

export async function fetchFootChannels(forceRefresh = false): Promise<FootChannelsResponse> {
  const url = forceRefresh ? '/api/foot-channels?refresh=1' : '/api/foot-channels';
  const res = await fetch(url, { cache: forceRefresh ? 'no-store' : 'default' });
  if (!res.ok) {
    throw new Error(`Erreur catalogue Foot (${res.status})`);
  }
  const data = (await res.json()) as FootChannelsResponse;
  if (!Array.isArray(data.channels) || !data.stats) {
    throw new Error('Réponse invalide du catalogue Foot');
  }
  return data;
}
