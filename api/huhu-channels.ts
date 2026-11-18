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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Huhu HTTP ${res.status}`);
    return (await res.json()) as HuhuCatalogResponse;
  } finally {
    clearTimeout(timer);
  }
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
    let nextCursorVal: string | null = null;

    if (search) {
      const first = await fetchPage({ search });
      pages.push(first);
      if (first.nextCursor) {
        const second = await fetchPage({ search, cursor: first.nextCursor });
        pages.push(second);
        nextCursorVal = second.nextCursor ?? null;
      } else {
        nextCursorVal = null;
      }
    } else if (group !== 'all') {
      const first = await fetchPage({ 'filter[group]': group });
      pages.push(first);
      let next = first.nextCursor ?? null;
      for (let i = 0; i < 4 && next; i++) {
        const p = await fetchPage({ 'filter[group]': group, cursor: next });
        pages.push(p);
        next = p.nextCursor ?? null;
      }
      nextCursorVal = next;
    } else if (cursor > 0) {
      const offsets = [cursor, cursor + 300, cursor + 600];
      const settled = await Promise.allSettled(
        offsets.map((off) => fetchPage({ cursor: String(off) }))
      );
      pages = settled
        .filter((r): r is PromiseFulfilledResult<HuhuCatalogResponse> => r.status === 'fulfilled')
        .map((r) => r.value);
      nextCursorVal = pages[pages.length - 1]?.nextCursor ?? null;
    } else {
      // Focused multi-country & national selection: full France (TF1, France 2/3/5, M6, Canal+, beIN) + key international sports networks
      const requests: Array<Promise<HuhuCatalogResponse>> = [
        fetchPage({ 'filter[group]': 'France Sport' }),
        fetchPage({ 'filter[group]': 'France' }),
        fetchPage({ 'filter[group]': 'France', cursor: '300' }),
        fetchPage({ 'filter[group]': 'United Kingdom' }),
        fetchPage({ 'filter[group]': 'Spain' }),
        fetchPage({ 'filter[group]': 'Italy' }),
        fetchPage({ 'filter[group]': 'Germany' }),
        fetchPage({ 'filter[group]': 'Portugal' }),
        fetchPage({ 'filter[group]': 'Arabia' }),
        fetchPage({ search: 'tf1' }),
        fetchPage({ search: 'france 2' }),
        fetchPage({ search: 'm6' }),
        fetchPage({ search: 'bein' }),
        fetchPage({ search: 'canal' }),
        fetchPage({ search: 'dazn' }),
        fetchPage({ search: 'rmc' }),
        fetchPage({ search: 'eurosport' }),
        fetchPage({ search: 'sky sport' }),
        fetchPage({ search: 'espn' }),
      ];

      const settled = await Promise.allSettled(requests);
      pages = settled
        .filter((r): r is PromiseFulfilledResult<HuhuCatalogResponse> => r.status === 'fulfilled')
        .map((r) => r.value);
      nextCursorVal = '300';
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
      pages.find((p) => p.features?.filter?.some((f) => f.id === 'group'))?.features?.filter?.find(
        (f) => f.id === 'group'
      )?.values ?? [];

    res.statusCode = 200;
    res.end(
      JSON.stringify({
        items,
        groups,
        nextCursor: nextCursorVal ? Number(nextCursorVal) : null,
        hasMore: Boolean(nextCursorVal) && items.length >= 200,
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
