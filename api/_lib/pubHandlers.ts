import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  CHANNELS,
  COUNTRIES,
  DEFAULT_WORKSPACE,
  getCountryName,
  sanitizeHttpUrl,
  validateWorkspaceState,
  type WorkspaceState,
} from '../../src/data/catalog.ts';

const WORKSPACE_FILENAME = 'glory-pub-workspace.json';
const PRIMARY_DATA_DIR = path.resolve(process.cwd(), '.data');
const FALLBACK_DATA_DIR = path.resolve(os.tmpdir(), 'glory-pub-data');

let memoryWorkspace: WorkspaceState = structuredClone(DEFAULT_WORKSPACE);
let revisionCounter = 1;

function resolveSafeFile(baseDir: string): string {
  const resolved = path.resolve(baseDir, WORKSPACE_FILENAME);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Chemin de stockage invalide.');
  }
  return resolved;
}

export async function readWorkspaceFromStore(): Promise<{
  state: WorkspaceState;
  revision: number;
}> {
  const candidates = [PRIMARY_DATA_DIR, FALLBACK_DATA_DIR];
  for (const dir of candidates) {
    try {
      const file = resolveSafeFile(dir);
      const raw = await fs.readFile(file, 'utf-8');
      const parsed = JSON.parse(raw) as { state?: unknown; revision?: number };
      const validated = validateWorkspaceState(parsed.state ?? parsed);
      memoryWorkspace = validated;
      revisionCounter = typeof parsed.revision === 'number' ? parsed.revision : 1;
      return { state: validated, revision: revisionCounter };
    } catch {
      // Try next storage location or fall back to in-memory state
    }
  }
  return { state: memoryWorkspace, revision: revisionCounter };
}

export async function writeWorkspaceToStore(inputState: unknown): Promise<{
  state: WorkspaceState;
  revision: number;
}> {
  const validated = validateWorkspaceState(inputState);
  revisionCounter += 1;
  memoryWorkspace = validated;

  const payload = JSON.stringify({ state: validated, revision: revisionCounter }, null, 2);
  const candidates = [PRIMARY_DATA_DIR, FALLBACK_DATA_DIR];
  for (const dir of candidates) {
    try {
      await fs.mkdir(dir, { recursive: true });
      const file = resolveSafeFile(dir);
      await fs.writeFile(file, payload, 'utf-8');
      break;
    } catch {
      // Try fallback dir or keep in-memory state on read-only environments
    }
  }

  return { state: validated, revision: revisionCounter };
}

export interface ApiActionResult<T = Record<string, unknown>> {
  status: number;
  body: T;
}

export async function checkChannelAccessibility(idInput: unknown): Promise<ApiActionResult> {
  const id = typeof idInput === 'string' ? idInput.trim() : '';
  const channel = CHANNELS.find((ch) => ch.id === id);
  if (!channel) {
    return {
      status: 404,
      body: { error: 'Canal introuvable dans le répertoire.' },
    };
  }

  const targetUrl = sanitizeHttpUrl(channel.url);
  if (!targetUrl) {
    return {
      status: 400,
      body: { error: 'Adresse du canal invalide.' },
    };
  }

  const nowIso = new Date().toISOString();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5500);

  try {
    let response = await fetch(targetUrl, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; GloryPubCheck/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
    });

    if (response.status === 405 || response.status === 501) {
      response = await fetch(targetUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; GloryPubCheck/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
      });
    }

    clearTimeout(timeout);
    const status = response.status;
    if (status >= 200 && status < 400) {
      return {
        status: 200,
        body: {
          state: 'accessible',
          statusCode: status,
          at: nowIso,
          message: `Réponse HTTP ${status} reçue. La page d’accueil répond (conditions d’accès compte à vérifier manuellement).`,
        },
      };
    }

    if (status === 403 || status === 429) {
      return {
        status: 200,
        body: {
          state: 'review',
          statusCode: status,
          at: nowIso,
          message: `Réponse HTTP ${status} (protection anti-robot). Ouvrez la page directement dans votre navigateur pour vérifier l’accès.`,
        },
      };
    }

    return {
      status: 200,
      body: {
        state: 'review',
        statusCode: status,
        at: nowIso,
        message: `Réponse HTTP ${status}. Vérifiez l’adresse manuellement avant de diffuser.`,
      },
    };
  } catch {
    clearTimeout(timeout);
    return {
      status: 200,
      body: {
        state: 'review',
        at: nowIso,
        message:
          'Délai dépassé ou accès bloqué depuis le serveur. Vérifiez la page directement dans votre navigateur.',
      },
    };
  }
}

export async function discoverWithBraveSearch(
  queryInput: unknown,
  countryInput: unknown
): Promise<ApiActionResult> {
  const query = typeof queryInput === 'string' ? queryInput.trim().slice(0, 120) : '';
  if (!query) {
    return {
      status: 400,
      body: { error: 'Indiquez un mot-clé ou une activité.' },
    };
  }

  const rawCountry = typeof countryInput === 'string' ? countryInput.trim().toUpperCase() : 'FR';
  const matchedCountry = COUNTRIES.find((c) => c.code === rawCountry);
  const countryName = matchedCountry ? getCountryName(matchedCountry.code) : 'international';

  const braveKey = process.env.BRAVE_SEARCH_API_KEY?.trim();
  if (!braveKey) {
    return {
      status: 200,
      body: {
        results: [],
        configured: false,
        note: 'Aucun fournisseur de recherche web étendue n’est connecté sur cet espace (clé serveur BRAVE_SEARCH_API_KEY absente). Utilisez « Recherche manuelle » sans faux résultats.',
      },
    };
  }

  try {
    const params = new URLSearchParams({
      q: `${query} annonce services annuaire ${countryName}`,
      count: '6',
      search_lang: 'fr',
      safesearch: 'moderate',
    });

    const searchResp = await fetch(
      `https://api.search.brave.com/res/v1/web/search?${params.toString()}`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip',
          'X-Subscription-Token': braveKey,
        },
        signal: AbortSignal.timeout(6000),
      }
    );

    if (!searchResp.ok) {
      return {
        status: 200,
        body: {
          results: [],
          configured: true,
          note: `Le fournisseur Brave Search a renvoyé le statut HTTP ${searchResp.status}. Réessayez plus tard ou utilisez la recherche manuelle.`,
        },
      };
    }

    const data = (await searchResp.json()) as {
      web?: {
        results?: Array<{ title?: string; url?: string; description?: string }>;
      };
    };

    const rawResults = data.web?.results ?? [];
    const results = rawResults
      .map((item) => {
        const cleanUrl = typeof item.url === 'string' ? sanitizeHttpUrl(item.url) : null;
        if (!item.title || !cleanUrl) return null;
        return {
          title: String(item.title),
          url: cleanUrl,
          description: String(item.description ?? ''),
        };
      })
      .filter((item): item is { title: string; url: string; description: string } => item !== null);

    return {
      status: 200,
      body: {
        results,
        configured: true,
        note:
          results.length > 0
            ? 'Résultats issus de Brave Search. Vérifiez les conditions d’utilisation de chaque site avant publication.'
            : 'Aucun résultat pertinent retourné par Brave Search pour cette requête.',
      },
    };
  } catch {
    return {
      status: 200,
      body: {
        results: [],
        configured: true,
        note: 'La requête Brave Search a expiré ou échoué. Utilisez la recherche manuelle en attendant.',
      },
    };
  }
}

export interface ServerlessRequest {
  method?: string;
  body?: unknown;
}

export interface ServerlessResponse {
  status: (code: number) => ServerlessResponse;
  json: (payload: unknown) => void;
  setHeader?: (name: string, value: string) => void;
}
