import {
  readWorkspaceFromStore,
  writeWorkspaceToStore,
  type ServerlessRequest,
  type ServerlessResponse,
} from './_lib/pubHandlers.ts';

function parseBody(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string' && raw.length <= 524288) {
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
  if (req.method === 'GET') {
    const data = await readWorkspaceFromStore();
    res.status(200).json(data);
    return;
  }

  if (req.method === 'PUT') {
    try {
      const body = parseBody(req.body);
      const saved = await writeWorkspaceToStore(body.state);
      res.status(200).json(saved);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Données invalides.';
      res.status(400).json({ error: msg });
    }
    return;
  }

  res.setHeader?.('Allow', 'GET, PUT');
  res.status(405).json({ error: 'Méthode non autorisée.' });
}
