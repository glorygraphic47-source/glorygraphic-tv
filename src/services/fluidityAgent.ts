import type { FamelackChannel } from '@/src/services/famelackApi';
import type { ChannelHealth } from '@/src/types/tv';

export async function runFluidityAgent(
  channels: FamelackChannel[],
  signal?: AbortSignal
): Promise<ChannelHealth[]> {
  const candidates = channels
    .filter((c) => Boolean(c.huhuPlayUrl) || Boolean(c.sources.streams?.[0]))
    .slice(0, 12);

  if (candidates.length === 0) return [];

  const res = await fetch('/api/stream-health', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items: candidates.map((c) => ({
        id: c.nanoid,
        huhuPlayUrl: c.huhuPlayUrl,
        streamUrl: c.sources.streams?.[0],
      })),
    }),
    signal,
  });

  if (!res.ok) throw new Error(`Fluidity HTTP ${res.status}`);
  const data = (await res.json()) as { results?: ChannelHealth[] };
  return data.results ?? [];
}
