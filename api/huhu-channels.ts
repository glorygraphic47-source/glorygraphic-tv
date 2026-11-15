import type { IncomingMessage, ServerResponse } from 'node:http';

interface HuhuCatalogItem {
  id: string;
  name: string;
  type?: string;
  url: string;
  tags?: string[];
  ids?: { tvg?: string };
}

interface HuhuCatalogResponse {
  items?: HuhuCatalogItem[];
  nextCursor?: string | null;
  features?: {
    filter?: Array<{
      id: string;
      values?: Array<{ id: string; name: string }>;
    }>;
  };
}

const HUHU_CATALOG = 'https://huhu.to/live/catalog/live/channels.json';

async function fetchPage(params: Record<string, string | undefined>): Promise<HuhuCatalogResponse> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v) qs.set(k, v);
  }
  const url = qs.toString() ? `${HUHU_CATALOG}?${qs.toString()}` : HUHU_CATALOG;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`Huhu HTTP ${res.status}`);
  return (await res.json()) as HuhuCatalogResponse;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=300');

  try {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const group = urlObj.searchParams.get('group') || 'all';
    const search = (urlObj.searchParams.get('search') || '').trim();
    const cursor = Number(urlObj.searchParams.get('cursor') || '0') || 0;

    let pages: HuhuCatalogResponse[] = [];

    if (search) {
      const first = await fetchPage({ search });
      pages.push(first);
      if (first.nextCursor) {
        const second = await fetchPage({ search, cursor: first.nextCursor });
        pages.push(second);
      }
    } else if (group !== 'all') {
      const first = await fetchPage({ 'filter[group]': group });
      pages.push(first);
      let next = first.nextCursor;
      for (let i = 0; i < 3 && next; i++) {
        const p = await fetchPage({ 'filter[group]': group, cursor: next });
        pages.push(p);
        next = p.nextCursor;
      }
    } else {
      // Load 4 pages (1,200 channels) in parallel + France Sport channels on initial load
      const offsets = [cursor, cursor + 300, cursor + 600, cursor + 900];
      const parallel = offsets.map((off) =>
        fetchPage(off > 0 ? { cursor: String(off) } : {})
      );
      if (cursor === 0) {
        parallel.push(fetchPage({ 'filter[group]': 'France Sport' }));
      }
      pages = await Promise.all(parallel);
    }

    const seen = new Set<string>();
    const items: HuhuCatalogItem[] = [];
    for (const p of pages) {
      for (const item of p.items ?? []) {
        if (!item?.id || seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
    }

    const groups =
      pages[0]?.features?.filter?.find((f) => f.id === 'group')?.values ?? [];

    const lastMainPage =
      group === 'all' && !search && cursor === 0 ? pages[3] : pages[pages.length - 1];
    const nextCursor = lastMainPage?.nextCursor ?? null;

    res.statusCode = 200;
    res.end(
      JSON.stringify({
        items,
        groups,
        nextCursor: nextCursor ? Number(nextCursor) : null,
        hasMore: Boolean(nextCursor) && items.length >= 300,
      })
    );
  } catch (err) {
    res.statusCode = 502;
    res.end(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Erreur Huhu.to',
        items: [],
        groups: [],
        nextCursor: null,
        hasMore: false,
      })
    );
  }
}
