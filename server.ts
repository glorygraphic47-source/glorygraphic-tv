import http from 'node:http';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  checkChannelAccessibility,
  discoverWithBraveSearch,
  readWorkspaceFromStore,
  writeWorkspaceToStore,
} from './api/_lib/pubHandlers.ts';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '512kb' }));

  app.get('/api/workspace', async (_req, res) => {
    const data = await readWorkspaceFromStore();
    res.json(data);
  });

  app.put('/api/workspace', async (req, res) => {
    try {
      const payload = req.body as { state?: unknown };
      const saved = await writeWorkspaceToStore(payload?.state);
      res.json(saved);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Données invalides.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/check', async (req, res) => {
    try {
      const result = await checkChannelAccessibility(req.body?.id);
      res.status(result.status).json(result.body);
    } catch {
      res.status(500).json({ error: 'Vérification indisponible.' });
    }
  });

  app.post('/api/discover', async (req, res) => {
    try {
      const result = await discoverWithBraveSearch(req.body?.query, req.body?.country);
      res.status(result.status).json(result.body);
    } catch {
      res.status(500).json({ error: 'Recherche indisponible.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static('dist'));
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
