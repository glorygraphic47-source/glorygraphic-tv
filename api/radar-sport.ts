import type { IncomingMessage, ServerResponse } from 'node:http';
import { collectFootball } from './_lib/football.js';

export default async function handler(
  _req: IncomingMessage,
  res: ServerResponse
) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  try {
    const data = await collectFootball();

    res.setHeader(
      'Cache-Control',
      data.stale ? 'no-store' : 's-maxage=15'
    );

    res.statusCode = 200;
    res.end(JSON.stringify({
      liveMatches: data.liveMatches,
      checkedAt: data.collectedAt,
      stale: data.stale,
      failedFeeds: data.failedFeeds,
      source: 'FotMob / ESPN'
    }));
  } catch {
    res.statusCode = 503;
    res.end(JSON.stringify({
      error: 'Radar temporairement indisponible'
    }));
  }
}
