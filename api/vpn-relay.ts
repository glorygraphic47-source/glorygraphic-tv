import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  SUPPORTED_VPN_COUNTRIES,
  connectCountryRelay,
  discoverVerifiedRelays,
  getServerDirectIp,
  isValidPublicProxyUrl,
  verifySingleRelay,
} from './_lib/vpnStore.js';

async function readJsonBody(req: IncomingMessage & { body?: unknown }): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    if (chunks.reduce((sum, b) => sum + b.length, 0) > 64 * 1024) {
      throw new Error('Corps de requête trop volumineux');
    }
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  try {
    if (req.method === 'GET') {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      const refresh = reqUrl.searchParams.get('refresh') === '1';

      const [serverDirect, relays] = await Promise.all([
        getServerDirectIp(),
        discoverVerifiedRelays(refresh),
      ]);

      res.statusCode = 200;
      res.end(
        JSON.stringify({
          serverDirect,
          relays,
          countries: SUPPORTED_VPN_COUNTRIES,
          checkedAt: Date.now(),
        })
      );
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = typeof body.action === 'string' ? body.action : '';

      if (action === 'connect') {
        const countryCode = typeof body.countryCode === 'string' ? body.countryCode.trim().toUpperCase() : '';
        const relayId = typeof body.relayId === 'string' ? body.relayId.trim() : undefined;

        if (!countryCode || countryCode.length < 2 || countryCode.length > 3) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Code pays invalide.' }));
          return;
        }

        const relay = await connectCountryRelay(countryCode, relayId || undefined);
        if (!relay) {
          res.statusCode = 404;
          res.end(
            JSON.stringify({
              ok: false,
              error: `Aucun serveur relais actif vérifié pour ce pays (${countryCode}) pour le moment. Actualisez la liste, choisissez un autre pays ou saisissez un serveur proxy personnalisé.`,
            })
          );
          return;
        }

        res.statusCode = 200;
        res.end(JSON.stringify({ ok: true, relay }));
        return;
      }

      if (action === 'verify') {
        const proxyUrl = typeof body.proxyUrl === 'string' ? body.proxyUrl.trim() : '';
        if (!proxyUrl || !isValidPublicProxyUrl(proxyUrl)) {
          res.statusCode = 400;
          res.end(
            JSON.stringify({
              ok: false,
              error: 'URL proxy invalide ou adresse locale/privée interdite (format attendu : http://ip:port).',
            })
          );
          return;
        }

        const relay = await verifySingleRelay(proxyUrl, 'Serveur personnalisé');
        if (!relay) {
          res.statusCode = 502;
          res.end(
            JSON.stringify({
              ok: false,
              error: 'Le serveur proxy n’a pas répondu ou a bloqué la vérification de son IP de sortie.',
            })
          );
          return;
        }

        res.statusCode = 200;
        res.end(JSON.stringify({ ok: true, relay }));
        return;
      }

      res.statusCode = 400;
      res.end(JSON.stringify({ ok: false, error: 'Action VPN non reconnue.' }));
      return;
    }

    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, error: 'Méthode non autorisée.' }));
  } catch (err) {
    res.statusCode = 500;
    res.end(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : 'Erreur interne du service VPN',
      })
    );
  }
}
