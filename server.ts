import http from 'node:http';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import huhuChannelsHandler from './api/huhu-channels.ts';
import huhuResolveHandler from './api/huhu-resolve.ts';
import hlsProxyHandler from './api/hls-proxy.ts';
import matchesHandler from './api/matches.ts';
import radarSportHandler from './api/radar-sport.ts';
import streamHealthHandler from './api/stream-health.ts';
import matchAnalysisHandler from './api/match-analysis.ts';
import matchBroadcastersHandler from './api/match-broadcasters.ts';
import footChannelsHandler from './api/foot-channels.ts';
import vpnRelayHandler from './api/vpn-relay.ts';
import matchVideosHandler from './api/match-videos.ts';
import worldIptvHandler from './api/world-iptv.ts';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json());

  app.get('/api/huhu-channels', (req, res) => {
    void huhuChannelsHandler(req, res);
  });
  app.get('/api/huhu-resolve', (req, res) => {
    void huhuResolveHandler(req, res);
  });
  app.all('/api/hls-proxy', (req, res) => {
    void hlsProxyHandler(req, res);
  });
  app.get('/api/matches', (req, res) => {
    void matchesHandler(req, res);
  });
  app.get('/api/radar-sport', (req, res) => {
    void radarSportHandler(req, res);
  });
  app.all('/api/stream-health', (req, res) => {
    void streamHealthHandler(req, res);
  });
  app.all('/api/match-analysis', (req, res) => {
    void matchAnalysisHandler(req, res);
  });
  app.get('/api/match-broadcasters', (req, res) => {
    void matchBroadcastersHandler(req, res);
  });
  app.get('/api/foot-channels', (req, res) => {
    void footChannelsHandler(req, res);
  });
  app.all('/api/vpn-relay', (req, res) => {
    void vpnRelayHandler(req, res);
  });
  app.get('/api/match-videos', (req, res) => {
    void matchVideosHandler(req, res);
  });
  app.get('/api/world-iptv', (req, res) => {
    void worldIptvHandler(req, res);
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
