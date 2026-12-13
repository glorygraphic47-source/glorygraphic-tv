import type { IncomingMessage, ServerResponse } from 'node:http';
import { collectFootball } from './_lib/football.js';
import { findMatchVideos, VideoLookupError } from './_lib/youtubeFootball.js';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET'); res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Méthode non disponible.' })); return;
  }
  const id = new URL(req.url || '/', 'http://localhost').searchParams.get('matchId');
  if (!id || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) {
    res.statusCode = 400; res.end(JSON.stringify({ error: 'Identifiant de rencontre invalide.' })); return;
  }
  try {
    // Les équipes et la date viennent du collecteur serveur, jamais des paramètres du visiteur.
    const program = await collectFootball();
    const match = [...program.liveMatches, ...program.upcomingMatches].find(m => m.id === id);
    if (!match) { res.statusCode = 404; res.end(JSON.stringify({ error: 'Cette rencontre n’est plus disponible dans le programme actuel.' })); return; }
    if (match.stale) { res.statusCode = 503; res.end(JSON.stringify({ error: 'Le programme doit être actualisé avant la recherche vidéo.' })); return; }
    const result = await findMatchVideos(match);
    res.statusCode = 200;
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300');
    res.end(JSON.stringify(result));
  } catch (error) {
    res.statusCode = error instanceof VideoLookupError ? error.status : 503;
    res.end(JSON.stringify({
      code: error instanceof VideoLookupError ? error.code : 'PROGRAM_UNAVAILABLE',
      error: error instanceof VideoLookupError ? error.message : 'Programme momentanément indisponible.',
    }));
  }
}
