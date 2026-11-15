import type { IncomingMessage, ServerResponse } from 'node:http';
import { sameFixture, reconcileFixtures } from '../../src/services/fixtureIdentity';
export default async function handler(_req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Content-Type','application/json; charset=utf-8');
  try { const d = await collectFootball(); res.setHeader('Cache-Control',d.stale ? 'no-store' : 's-maxage=15'); res.statusCode=200; res.end(JSON.stringify({liveMatches:d.liveMatches,checkedAt:d.collectedAt,stale:d.stale,failedFeeds:d.failedFeeds,source:'FotMob / ESPN'})); }
  catch {res.statusCode=503;res.end(JSON.stringify({error:'Radar temporairement indisponible'}));}
}
