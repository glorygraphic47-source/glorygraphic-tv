import {
  discoverWithBraveSearch,
  type ServerlessRequest,
  type ServerlessResponse,
} from './_lib/pubHandlers.ts';

function parseBody(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.length <= 65536) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

export default async function handler(req: ServerlessRequest, res: ServerlessResponse) {
  if (req.method !== 'POST') {
    res.setHeader?.('Allow', 'POST');
    res.status(405).json({ error: 'Méthode non autorisée.' });
    return;
  }

  try {
    const body = parseBody(req.body);
    const result = await discoverWithBraveSearch(body.query, body.country);
    res.status(result.status).json(result.body);
  } catch {
    res.status(500).json({ error: 'Recherche indisponible.' });
  }
}
