import type { IncomingMessage, ServerResponse } from 'node:http';
import { collectFootball } from './_lib/football.js';
export default async function handler(_req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try { const data = await collectFootball(); res.setHeader('Cache-Control', data.stale ? 'no-store' : 's-maxage=15, stale-while-revalidate=15'); res.statusCode = 200; res.end(JSON.stringify(data)); }
  catch { res.statusCode = 503; res.setHeader('Cache-Control','no-store'); res.end(JSON.stringify({error:'Programmes temporairement indisponibles'})); }
}
