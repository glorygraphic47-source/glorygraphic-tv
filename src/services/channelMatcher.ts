import type { FamelackChannel } from '@/src/services/famelackApi';
import type { ChannelHealth, CollectedMatch, SportCategory } from '@/src/types/tv';

/* =========================================================================
   1. DICTIONNAIRE CANONIQUE & NORMALISATION D'ÉQUIPES (ANTI-DOUBLONS)
   ========================================================================= */
const TEAM_ALIASES: Record<string, string> = {
  // Amérique Latine (Résout le doublon Deportivo Morón vs Morón)
  'deportivo moron': 'moron',
  'club atletico moron': 'moron',
  'deportivo morón': 'moron',
  'ca moron': 'moron',
  'club atletico colegiales': 'colegiales',
  'ca colegiales': 'colegiales',

  // Europe & Ligues Majeures
  'psg': 'paris saint germain',
  'paris sg': 'paris saint germain',
  'paris saint-germain': 'paris saint germain',
  'man utd': 'manchester united',
  'man united': 'manchester united',
  'man city': 'manchester city',
  'real madrid cf': 'real madrid',
  'fc barcelona': 'barcelone',
  'barca': 'barcelone',
  'inter': 'inter milan',
  'internazionale': 'inter milan',
  'juve': 'juventus',
  'juventus fc': 'juventus',
  'bayern': 'bayern munich',
  'fc bayern': 'bayern munich',
  'bayern munchen': 'bayern munich',

  // Sélections Nationales (Résout le problème Belgique/Italie vs Maroc)
  'belgique': 'belgique',
  'belgium': 'belgique',
  'italie': 'italie',
  'italy': 'italie',
  'maroc': 'maroc',
  'morocco': 'maroc',
  'france': 'france',
  'turquie': 'turquie',
  'turkey': 'turquie',
  'espagne': 'espagne',
  'spain': 'espagne',
  'angleterre': 'angleterre',
  'england': 'angleterre',
  'benin': 'benin',
  'bénin': 'benin',
  'nigeria': 'nigeria',
  'nigéria': 'nigeria',
};

const TEAM_NORM_CACHE = new Map<string, string>();

// Nettoie les préfixes de clubs (FC, CF, CA, Club, Deportivo...) et accents
export function normalizeTeamName(raw: string): string {
  if (!raw) return '';
  const cached = TEAM_NORM_CACHE.get(raw);
  if (cached !== undefined) return cached;

  let s = raw.toLowerCase().trim();
  s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); // Supprime les accents
  s = s.replace(/\b(fc|cf|ca|cd|sc|ac|as|club|deportivo|atletico|united|city)\b/g, ' ');
  s = s.replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
  const normalized = TEAM_ALIASES[s] || s;
  if (TEAM_NORM_CACHE.size > 2500) {
    TEAM_NORM_CACHE.clear();
  }
  TEAM_NORM_CACHE.set(raw, normalized);
  return normalized;
}

// Clé canonique unique indépendante de l'ordre Domicile/Extérieur
export function getCanonicalMatchKey(m: CollectedMatch): string {
  const normA = normalizeTeamName(m.homeTeam);
  const normB = normalizeTeamName(m.awayTeam);
  const pair = [normA, normB].sort().join('_vs_');
  // Fenêtre de 3 heures (10 800 000 ms) pour fusionner les doublons horaires
  const timeBucket = Math.floor(m.startTimeMs / 10_800_000);
  const normSport = (m.sport || 'sport').toLowerCase().trim();
  return `${normSport}::${pair}::${timeBucket}`;
}

// Fonction de déduplication stricte des matchs
export function deduplicateMatches(matches: CollectedMatch[]): CollectedMatch[] {
  const registry = new Map<string, CollectedMatch>();

  for (const m of matches) {
    const key = getCanonicalMatchKey(m);
    const existing = registry.get(key);

    if (!existing) {
      registry.set(key, m);
    } else {
      // Conserve le score le plus frais et le statut LIVE si disponible
      const hasBetterScore =
        Number(m.homeScore ?? 0) + Number(m.awayScore ?? 0) >
        Number(existing.homeScore ?? 0) + Number(existing.awayScore ?? 0);

      const isMoreActive = m.phase === 'live' && existing.phase !== 'live';

      registry.set(key, {
        ...existing,
        ...(hasBetterScore || isMoreActive ? m : {}),
        // Fusionne les sources de diffusion sans doublon
        broadcasts: [
          ...(existing.broadcasts ?? []),
          ...(m.broadcasts ?? []).filter(
            (b) => !(existing.broadcasts ?? []).some((eb) => eb.channelId === b.channelId)
          ),
        ],
        broadcasterHint: existing.broadcasterHint || m.broadcasterHint,
      });
    }
  }

  return Array.from(registry.values());
}

/* =========================================================================
   2. CLASSEMENT & HIÉRARCHIE DES COMPÉTITIONS
   ========================================================================= */
const MAJOR_LEAGUE_PATTERNS: Array<{ re: RegExp; rank: number }> = [
  { re: /champions league|ligue des champions/i, rank: 1 },
  { re: /europa league|conference league/i, rank: 2 },
  { re: /nations league|world cup|coupe du monde|euro\b|can\b|africa cup|qualif/i, rank: 3 },
  { re: /\bligue 1\b/i, rank: 4 },
  { re: /\bpremier league\b/i, rank: 5 },
  { re: /\bla liga\b|\blaliga\b/i, rank: 6 },
  { re: /\bserie a\b/i, rank: 7 },
  { re: /\bbundesliga\b/i, rank: 8 },
  { re: /\bligue 2\b|\bchampionship\b/i, rank: 9 },
  { re: /\bnba\b/i, rank: 10 },
  { re: /\beuroleague\b|\bbetclic\b/i, rank: 11 },
  { re: /\batp\b|\bwta\b|\bgrand slam\b|\broland\b|\bwimbledon\b/i, rank: 12 },
  { re: /\bformula 1\b|\bf1\b|\bmotogp\b/i, rank: 13 },
  { re: /\bnhl\b|\bnfl\b|\btop 14\b|\bsix nations\b/i, rank: 14 },
];

export function getLeagueRank(league: string, sport: SportCategory): number {
  for (const p of MAJOR_LEAGUE_PATTERNS) {
    if (p.re.test(league)) return p.rank;
  }
  const sportBase: Record<SportCategory, number> = {
    Football: 20,
    Basketball: 30,
    Tennis: 40,
    Autres: 50,
  };
  return sportBase[sport] ?? 60;
}

export function sortMatchesStrictly(matches: CollectedMatch[]): CollectedMatch[] {
  // Déduplique d'abord les matchs avant tout tri
  const deduplicated = deduplicateMatches(matches);

  return deduplicated.sort((a, b) => {
    // 1. Les matchs en DIRECT passent en priorité absolue
    if (a.phase === 'live' && b.phase !== 'live') return -1;
    if (b.phase === 'live' && a.phase !== 'live') return 1;

    // 2. Tri par importance de compétition
    const rankDiff = getLeagueRank(a.league, a.sport) - getLeagueRank(b.league, b.sport);
    if (rankDiff !== 0) return rankDiff;

    const leagueDiff = a.league.localeCompare(b.league, 'fr');
    if (leagueDiff !== 0) return leagueDiff;

    // 3. Tri chronologique par horaire
    if (a.startTimeMs !== b.startTimeMs) return a.startTimeMs - b.startTimeMs;
    return a.homeTeam.localeCompare(b.homeTeam, 'fr');
  });
}

export interface LeagueGroup {
  league: string;
  sport: SportCategory;
  matches: CollectedMatch[];
}

export function groupMatchesByLeague(matches: CollectedMatch[]): LeagueGroup[] {
  const ordered = sortMatchesStrictly(matches);
  const groups = new Map<string, LeagueGroup>();

  for (const m of ordered) {
    const key = `${m.sport}::${m.league}`;
    let g = groups.get(key);
    if (!g) {
      g = { league: m.league, sport: m.sport, matches: [] };
      groups.set(key, g);
    }
    g.matches.push(m);
  }

  return Array.from(groups.values());
}

/* =========================================================================
   3. ATTRIBUTION STRICTE DES FLUX (ANTI-REDIFFUSION & ANTI-COLLISION BEIN 1)
   ========================================================================= */

// Registre mémoire pour interdire qu'une chaîne linéaire diffuse 10 matchs simultanés
// Clé: `channelId::timeSlotHour`, Valeur: `matchId`
const LINEAR_CHANNEL_COLLISION_REGISTRY = new Map<string, string>();

export function isLinearChannel(channelName: string): boolean {
  const norm = channelName.toLowerCase();
  // Les chaînes linéaires principales ne peuvent diffuser qu'un match à la fois
  // (contrairement aux canaux événementiels comme beIN MAX 4, 5, etc.)
  return (
    /(bein sports [123]|canal\+ sport|canal\+ foot|sky sports main|tf1|m6|dazn 1)/i.test(norm) &&
    !/max\s*\d/i.test(norm)
  );
}

// Vérifie si une chaîne ou un flux est une rediffusion ou mentionne une autre équipe
export function isStreamEditorialMismatch(channelName: string, streamUrl: string, match: CollectedMatch): boolean {
  const textToCheck = `${channelName} ${streamUrl}`.toLowerCase();

  // 1. Détection formelle de rediffusion
  if (/rediffusion|replay|classic|archives|re-run|rerun/i.test(textToCheck)) {
    return true; // REJET : C'est une rediffusion
  }

  // 2. Détection d'équipes tierces incompatibles (ex: match Belgique-Italie ouvrant Maroc)
  const normHome = normalizeTeamName(match.homeTeam);
  const normAway = normalizeTeamName(match.awayTeam);

  // Si le flux mentionne explicitement un pays ou club tiers alors que ce n'est pas l'une des 2 équipes
  if (/maroc|morocco/i.test(textToCheck) && normHome !== 'maroc' && normAway !== 'maroc') {
    return true; // REJET : Le flux montre le Maroc alors que le match est Belgique-Italie
  }

  return false;
}

export function getChannelsForMatch(
  match: CollectedMatch,
  allChannels: FamelackChannel[],
  healthMap: Record<string, ChannelHealth>,
  limit = 12
): FamelackChannel[] {
  const now = Date.now();
  const timeSlot = Math.floor(match.startTimeMs / 3_600_000); // Tranche horaire d'une heure

  // Récupère uniquement les IDs de diffusion valides, non expirés et prouvés
  const validBroadcastIds = new Set(
    (match.broadcasts ?? [])
      .filter(
        (b) =>
          b.eventId === match.id &&
          (b.evidence === 'provider-event' || b.evidence === 'editorial') &&
          /^https:\/\//i.test(b.evidenceUrl) &&
          Number.isFinite(b.verifiedAt) &&
          b.verifiedAt <= now &&
          Number.isFinite(b.validUntil) &&
          b.validUntil > now
      )
      .map((b) => b.channelId)
  );

  const health = (id: string) => {
    const h = healthMap[id];
    return h && now - h.checkedAt < 120_000 ? h : undefined;
  };

  const selectedChannels = new Map<string, FamelackChannel>();

  for (const ch of allChannels) {
    if (health(ch.nanoid)?.status === 'hors_ligne') continue;

    const hasPlayableSource = Boolean(
      ch.huhuPlayUrl || ch.sources.streams?.length || ch.sources.youtube?.length
    );
    if (!hasPlayableSource) continue;

    // VÉRIFICATION 1 : Rejet formel des rediffusions et des matchs du Maroc sur Belgique-Italie
    const streamUrl = ch.huhuPlayUrl || ch.sources.streams?.[0] || '';
    if (isStreamEditorialMismatch(ch.name, streamUrl, match)) {
      continue; // Ignoré car c'est une fausse vidéo ou une rediffusion
    }

    // VÉRIFICATION 2 : Est-ce une diffusion certifiée pour CE match ?
    const isExplicitlyLinked = validBroadcastIds.has(ch.nanoid);

    // VÉRIFICATION 3 : Rapprochement contextuel par nom d'équipe si aucun broadcast pré-enregistré
    const normHome = normalizeTeamName(match.homeTeam);
    const normAway = normalizeTeamName(match.awayTeam);
    const channelHay = `${ch.name} ${ch.groupLabel ?? ''}`.toLowerCase();
    const mentionsTeam =
      (normHome.length > 3 && channelHay.includes(normHome)) ||
      (normAway.length > 3 && channelHay.includes(normAway));

    if (!isExplicitlyLinked && !mentionsTeam) {
      continue; // Refus strict : on n'invente pas de chaîne générique
    }

    // VÉRIFICATION 4 : Anti-collision sur les chaînes linéaires (Anti-BEIN SPORTS 1 partout)
    if (isLinearChannel(ch.name)) {
      if (LINEAR_CHANNEL_COLLISION_REGISTRY.size > 2000) {
        LINEAR_CHANNEL_COLLISION_REGISTRY.clear();
      }
      const collisionKey = `${ch.nanoid}::${timeSlot}`;
      const currentOwner = LINEAR_CHANNEL_COLLISION_REGISTRY.get(collisionKey);
      if (currentOwner && currentOwner !== match.id) {
        continue; // La chaîne est déjà occupée par un autre événement en direct à cette heure
      }
      LINEAR_CHANNEL_COLLISION_REGISTRY.set(collisionKey, match.id);
    }

    selectedChannels.set(ch.nanoid, ch);
  }

  // Tri par fluidité (les flux les plus stables d'abord)
  const rank = (id: string) =>
    health(id)?.status === 'fluide' ? 0 : health(id)?.status === 'moyen' ? 1 : 2;

  return [...selectedChannels.values()]
    .sort((a, b) => rank(a.nanoid) - rank(b.nanoid) || a.nanoid.localeCompare(b.nanoid))
    .slice(0, limit);
}

/**
 * Version optimisée O(chaînes + matchs) utilisée pour afficher la grille des matchs
 * sans bloquer le thread principal (notamment sur processeurs Smart TV).
 */
export function getChannelsForMatchesMap(
  matches: CollectedMatch[],
  allChannels: FamelackChannel[],
  healthMap: Record<string, ChannelHealth>,
  limit = 12
): Record<string, FamelackChannel[]> {
  const result: Record<string, FamelackChannel[]> = {};
  if (matches.length === 0 || allChannels.length === 0) {
    for (const m of matches) result[m.id] = [];
    return result;
  }

  const now = Date.now();
  const isHealthyEnough = (id: string) => {
    const h = healthMap[id];
    if (!h || now - h.checkedAt >= 120_000) return true;
    return h.status !== 'hors_ligne';
  };
  const getRank = (id: string) => {
    const h = healthMap[id];
    const valid = h && now - h.checkedAt < 120_000 ? h : undefined;
    return valid?.status === 'fluide' ? 0 : valid?.status === 'moyen' ? 1 : 2;
  };

  // Indexe les chaînes jouables UNE seule fois
  const channelById = new Map<string, FamelackChannel>();
  const playable: Array<{
    ch: FamelackChannel;
    hay: string;
    streamHint: string;
    isLinear: boolean;
    rank: number;
  }> = [];

  for (const ch of allChannels) {
    if (!isHealthyEnough(ch.nanoid)) continue;
    const hasPlayableSource = Boolean(
      ch.huhuPlayUrl || ch.sources.streams?.length || ch.sources.youtube?.length
    );
    if (!hasPlayableSource) continue;

    channelById.set(ch.nanoid, ch);
    playable.push({
      ch,
      hay: `${ch.name} ${ch.groupLabel ?? ''}`.toLowerCase(),
      streamHint: ch.huhuPlayUrl || ch.sources.streams?.[0] || '',
      isLinear: isLinearChannel(ch.name),
      rank: getRank(ch.nanoid),
    });
  }

  // Pré-trie une seule fois par qualité puis ID
  playable.sort((a, b) => a.rank - b.rank || a.ch.nanoid.localeCompare(b.ch.nanoid));

  if (LINEAR_CHANNEL_COLLISION_REGISTRY.size > 2000) {
    LINEAR_CHANNEL_COLLISION_REGISTRY.clear();
  }

  for (const match of matches) {
    const timeSlot = Math.floor(match.startTimeMs / 3_600_000);
    const normHome = normalizeTeamName(match.homeTeam);
    const normAway = normalizeTeamName(match.awayTeam);
    const canMatchHome = normHome.length > 3;
    const canMatchAway = normAway.length > 3;

    const validBroadcastIds: string[] = [];
    for (const b of match.broadcasts ?? []) {
      if (
        b.eventId === match.id &&
        (b.evidence === 'provider-event' || b.evidence === 'editorial') &&
        /^https:\/\//i.test(b.evidenceUrl) &&
        Number.isFinite(b.verifiedAt) &&
        b.verifiedAt <= now &&
        Number.isFinite(b.validUntil) &&
        b.validUntil > now
      ) {
        validBroadcastIds.push(b.channelId);
      }
    }

    // Cas ultra-rapide : pas de broadcast explicite et aucun nom d'équipe exploitable
    if (validBroadcastIds.length === 0 && !canMatchHome && !canMatchAway) {
      result[match.id] = [];
      continue;
    }

    const picked = new Map<string, FamelackChannel>();

    // 1. D'abord les diffuseurs explicitement certifiés (O(1) via Map)
    for (const cid of validBroadcastIds) {
      const ch = channelById.get(cid);
      if (!ch) continue;
      const streamUrl = ch.huhuPlayUrl || ch.sources.streams?.[0] || '';
      if (isStreamEditorialMismatch(ch.name, streamUrl, match)) continue;
      if (isLinearChannel(ch.name)) {
        const collisionKey = `${ch.nanoid}::${timeSlot}`;
        const owner = LINEAR_CHANNEL_COLLISION_REGISTRY.get(collisionKey);
        if (owner && owner !== match.id) continue;
        LINEAR_CHANNEL_COLLISION_REGISTRY.set(collisionKey, match.id);
      }
      picked.set(ch.nanoid, ch);
      if (picked.size >= limit) break;
    }

    // 2. Ensuite rapprochement contextuel par nom d'équipe si encore de la place
    if (picked.size < limit && (canMatchHome || canMatchAway)) {
      for (const entry of playable) {
        if (picked.has(entry.ch.nanoid)) continue;
        const mentionsTeam =
          (canMatchHome && entry.hay.includes(normHome)) ||
          (canMatchAway && entry.hay.includes(normAway));
        if (!mentionsTeam) continue;
        if (isStreamEditorialMismatch(entry.ch.name, entry.streamHint, match)) continue;
        if (entry.isLinear) {
          const collisionKey = `${entry.ch.nanoid}::${timeSlot}`;
          const owner = LINEAR_CHANNEL_COLLISION_REGISTRY.get(collisionKey);
          if (owner && owner !== match.id) continue;
          LINEAR_CHANNEL_COLLISION_REGISTRY.set(collisionKey, match.id);
        }
        picked.set(entry.ch.nanoid, entry.ch);
        if (picked.size >= limit) break;
      }
    }

    result[match.id] = Array.from(picked.values());
  }

  return result;
}

export function normalizeChannelName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .replace(/^\s*[a-z]{2,3}\s*[:|\-]\s*/i, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(?:uhd|fhd|hd|sd)\s*(\d+)\b/gi, '$1')
    .replace(/\b(hd|sd|fhd|uhd|4k|8k|720p|1080p|480p|360p|backup|french|francais|fr|tv|hevc|raw)\b/g, ' ')
    .replace(/[^a-z0-9+]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function findSameBroadcastReplacement(
  broken: FamelackChannel,
  allChannels: FamelackChannel[],
  failedIds: Set<string>,
  healthMap: Record<string, ChannelHealth>,
  match: CollectedMatch | null
): FamelackChannel | null {
  if (match) {
    const matchAlt = getChannelsForMatch(match, allChannels, healthMap, allChannels.length).find(
      (c) => c.nanoid !== broken.nanoid && !failedIds.has(c.nanoid)
    );
    if (matchAlt) return matchAlt;
  }

  const brokenNorm = normalizeChannelName(broken.name);
  if (!brokenNorm) return null;
  const brokenCountry = (broken.country || '').toLowerCase();

  const candidates = allChannels.filter((c) => {
    if (c.nanoid === broken.nanoid || failedIds.has(c.nanoid)) return false;
    if (!(c.huhuPlayUrl || c.sources.streams?.length || c.sources.youtube?.length)) return false;
    if (
      healthMap[c.nanoid]?.status === 'hors_ligne' &&
      Date.now() - healthMap[c.nanoid].checkedAt < 120_000
    ) {
      return false;
    }
    return normalizeChannelName(c.name) === brokenNorm;
  });

  if (candidates.length === 0) return null;
  // Prefer same country first, otherwise any healthy equivalent channel
  const sameCountry = brokenCountry
    ? candidates.find((c) => (c.country || '').toLowerCase() === brokenCountry)
    : undefined;
  return sameCountry ?? candidates[0];
}
