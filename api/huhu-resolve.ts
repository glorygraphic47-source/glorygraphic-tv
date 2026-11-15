import type { IncomingMessage, ServerResponse } from 'node:http';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const playUrl = urlObj.searchParams.get('url') || '';

    if (!playUrl.startsWith('https://huhu.to/live/play/')) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'URL Huhu.to invalide' }));
      return;
    }

    const upstream = await fetch(
      `https://huhu.to/live/resolve?url=${encodeURIComponent(playUrl)}`,
      {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        cache: 'no-store',
        signal: controller.signal,
      }
    );

    if (!upstream.ok) {
      res.statusCode = upstream.status;
      res.end(JSON.stringify({ error: `Flux indisponible (${upstream.status})` }));
      return;
    }

    const data = (await upstream.json()) as {
      url?: string;
      name?: string;
      format?: string;
      live?: boolean;
    };

    if (!data.url) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'Aucun flux trouvé pour cette chaîne' }));
      return;
    }

    const proxyUrl = `/api/hls-proxy?url=${encodeURIComponent(data.url)}`;

    res.statusCode = 200;
    res.end(
      JSON.stringify({
        streamUrl: data.url,
        proxyUrl,
        name: data.name ?? '',
        format: data.format ?? 'hls',
      })
    );
  } catch (err) {
    res.statusCode = 502;
    res.end(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Erreur de résolution du flux',
      })
    );
  } finally {
    clearTimeout(timer);
  }
}
