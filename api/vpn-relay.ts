import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  SUPPORTED_VPN_COUNTRIES,
  connectCountryRelayWithBackups,
  discoverVerifiedRelays,
  getServerDirectIp,
  isValidPublicProxyUrl,
  maintainRelayConnection,
  verifySingleRelay,
} from './_lib/vpnStore.ts';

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
      const sandboxIntercepted =
        relays.length === 0 && Boolean(process.env.HTTP_PROXY || process.env.HTTPS_PROXY);

      res.statusCode = 200;
      res.end(
        JSON.stringify({
          serverDirect,
          relays,
          countries: SUPPORTED_VPN_COUNTRIES,
          sandboxIntercepted,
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

        const result = await connectCountryRelayWithBackups(countryCode, relayId || undefined);
        if (!result) {
          const allRelays = await discoverVerifiedRelays(false).catch(() => []);
          const isSandboxed =
            allRelays.length === 0 && Boolean(process.env.HTTP_PROXY || process.env.HTTPS_PROXY);
          res.statusCode = 404;
          res.end(
            JSON.stringify({
              ok: false,
              error: isSandboxed
                ? `L’environnement d’aperçu bloque les tunnels proxy externes vers ${countryCode}.`
                : `Aucun serveur relais actif vérifié pour ce pays (${countryCode}) pour le moment. Choisissez un pays proche (ex : France, Royaume-Uni, Allemagne, Espagne) ou saisissez un serveur proxy personnalisé.`,
            })
          );
          return;
        }

        res.statusCode = 200;
        res.end(JSON.stringify({ ok: true, relay: result.primary, backups: result.backups }));
        return;
      }

      if (action === 'maintain') {
        const mode = typeof body.mode === 'string' ? body.mode : 'country_relay';
        const countryCode = typeof body.countryCode === 'string' ? body.countryCode.trim().toUpperCase() : '';
        const currentProxyUrl = typeof body.currentProxyUrl === 'string' ? body.currentProxyUrl.trim() : '';
        const currentRelayId = typeof body.currentRelayId === 'string' ? body.currentRelayId.trim() : undefined;
        const forceRotate = Boolean(body.forceRotate);
        const excludeIds = Array.isArray(body.excludeIds)
          ? body.excludeIds.filter((x): x is string => typeof x === 'string')
          : [];

        if (mode === 'custom_proxy') {
          if (!currentProxyUrl || !isValidPublicProxyUrl(currentProxyUrl)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, error: 'Proxy personnalisé invalide.' }));
            return;
          }
          const relay = await verifySingleRelay(currentProxyUrl, 'Serveur personnalisé');
          if (!relay) {
            res.statusCode = 502;
            res.end(JSON.stringify({ ok: false, error: 'Le proxy personnalisé ne répond plus.' }));
            return;
          }
          res.statusCode = 200;
          res.end(JSON.stringify({ ok: true, status: 'healthy', relay, backups: [] }));
          return;
        }

        if (!countryCode || countryCode.length < 2 || countryCode.length > 3) {
          res.statusCode = 400;
          res.end(JSON.stringify({ ok: false, error: 'Code pays manquant pour le maintien VPN.' }));
          return;
        }

        const maintained = await maintainRelayConnection({
          countryCode,
          currentProxyUrl: currentProxyUrl || undefined,
          currentRelayId,
          excludeIds,
          forceRotate,
        });

        if (!maintained) {
          res.statusCode = 404;
          res.end(
            JSON.stringify({
              ok: false,
              error: `Aucun relais de secours joignable pour ${countryCode} pour le moment.`,
            })
          );
          return;
        }

        res.statusCode = 200;
        res.end(JSON.stringify({ ok: true, ...maintained }));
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
        res.end(JSON.stringify({ ok: true, relay, backups: [] }));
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
