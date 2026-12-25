import type { CollectedMatch } from '../../src/types/tv.ts';
import type { MatchVideo, MatchVideoResult } from '../../src/types/matchVideo.ts';

interface YouTubeVideo {
  id?: string;
  snippet?: { title?: string; channelId?: string; channelTitle?: string; liveBroadcastContent?: string };
  status?: { embeddable?: boolean; privacyStatus?: string; uploadStatus?: string };
  contentDetails?: { regionRestriction?: { allowed?: string[]; blocked?: string[] }; contentRating?: { ytRating?: string } };
  liveStreamingDetails?: { actualStartTime?: string; actualEndTime?: string; scheduledStartTime?: string };
}

// IDs stables : CAF TV, The AFC Hub, FIFA. Une liste configurée remplace ces valeurs.
const DEFAULT_CHANNEL_IDS = [
  'UCr5K057x3mHroPHsNk9OiwA',
  'UCnj0TjaM0wyxkAWW_nz8_1g',
  'UCpcTrCXblq78GZrTUTLWeBw',
];
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const CACHE_MS = 5 * 60_000;
const cache = new Map<string, { until: number; value: MatchVideoResult }>();
const flights = new Map<string, Promise<MatchVideoResult>>();
let quotaPauseUntil = 0;

export class VideoLookupError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = 'VideoLookupError';
  }
}

function normalize(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

// Les noms complets sont conservés : Manchester City n'est pas Manchester United.
function containsTeam(title: string, team: string): boolean {
  const name = normalize(team);
  return name.length >= 3 && (` ${title} `).includes(` ${name} `);
}

function category(value: string): string {
  const n = normalize(value);
  const age = n.match(/\b(?:u|under|moins de)\s?(1[0-9]|2[0-3])\b/)?.[1] || '';
  const women = /\b(women|womens|feminin|feminine|feminines|femenino|femenina|feminino|ladies)\b/.test(n) || /\(w\)/i.test(value);
  const reserves = /\b(reserve|reserves|ii)\b/.test(n);
  const format = /\bfutsal\b/.test(n) ? 'futsal' : /\bbeach\b/.test(n) ? 'beach' : 'football';
  return `${age}:${women}:${reserves}:${format}`;
}

export function selectMatchVideo(
  video: YouTubeVideo,
  match: CollectedMatch,
  trusted: Set<string>,
  regionCode: string,
  now = Date.now(),
): MatchVideo | undefined {
  const s = video.snippet;
  if (!video.id || !VIDEO_ID.test(video.id) || !s?.channelId || !trusted.has(s.channelId)) return;
  if (video.status?.embeddable !== true || video.status?.privacyStatus !== 'public') return;
  if (video.contentDetails?.contentRating?.ytRating === 'ytAgeRestricted') return;
  const region = video.contentDetails?.regionRestriction;
  if (region?.blocked?.includes(regionCode) || (region?.allowed && !region.allowed.includes(regionCode))) return;
  const title = normalize(s.title || '');
  if (!containsTeam(title, match.homeTeam) || !containsTeam(title, match.awayTeam)) return;
  // Filtrage des émissions autres que le match. Cela ne constitue pas une analyse de l'image.
  if (/\b(highlights?|resume|resumes|replay|rediffusion|simulation|simulacao|efootball|e sports?|esports?|fifa\s?2\d|fc\s?2\d|pes|gameplay|watch\s?along|audio|radio|commentary|reaction|press conference|conference|tirage|draw|training|entrainement|prediction|preview)\b/.test(title)) return;
  if (category(`${match.homeTeam} ${match.awayTeam} ${match.league}`) !== category(s.title || '')) return;
  const live = video.liveStreamingDetails;
  if (!live || live.actualEndTime) return;
  const reference = live.scheduledStartTime || live.actualStartTime;
  const startsAt = reference ? Date.parse(reference) : NaN;
  if (!Number.isFinite(startsAt) || !Number.isFinite(match.startTimeMs) || match.startTimeMs <= 0) return;
  if (Math.abs(startsAt - match.startTimeMs) > 2 * 60 * 60_000) return;
  const state = s.liveBroadcastContent;
  if (state === 'live') {
    const actual = live.actualStartTime ? Date.parse(live.actualStartTime) : NaN;
    if (!Number.isFinite(actual) || actual > now + 60_000 || now - actual > 6 * 60 * 60_000) return;
  } else if (state !== 'upcoming' || live.actualStartTime || startsAt < now - 30 * 60_000) return;
  return {
    videoId: video.id, title: s.title || '', channelId: s.channelId,
    channelTitle: s.channelTitle || 'YouTube', state, startsAt,
    watchUrl: `https://www.youtube.com/watch?v=${video.id}`,
  };
}

function trustedChannels(): Set<string> {
  const configured = process.env.YOUTUBE_TRUSTED_CHANNEL_IDS;
  const ids = configured === undefined ? DEFAULT_CHANNEL_IDS : configured.split(',').map(s => s.trim());
  return new Set(ids.filter(id => CHANNEL_ID.test(id)).slice(0, 100));
}

async function requestYouTube<T>(resource: string, params: Record<string, string>, key: string): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7_000);
  const url = new URL(`https://www.googleapis.com/youtube/v3/${resource}`);
  Object.entries(params).forEach(([name, value]) => url.searchParams.set(name, value));
  try {
    // La clé ne figure ni dans une réponse au client ni dans l'URL des journaux.
    const response = await fetch(url, {
      headers: { 'X-Goog-Api-Key': key, Accept: 'application/json' },
      signal: controller.signal,
    });
    const data = await response.json() as { error?: { errors?: Array<{ reason?: string }> } } & T;
    if (!response.ok) {
      const reasons = data.error?.errors?.map(e => e.reason) || [];
      if (reasons.some(r => ['quotaExceeded', 'dailyLimitExceeded'].includes(r || ''))) {
        quotaPauseUntil = Date.now() + 15 * 60_000;
        throw new VideoLookupError(429, 'YOUTUBE_QUOTA', 'Quota YouTube atteint. Réessayez plus tard.');
      }
      throw new VideoLookupError(502, 'YOUTUBE_ACCESS', 'YouTube ne répond pas à la recherche. Vérifiez l’activation de l’API et les restrictions de la clé.');
    }
    return data;
  } catch (error) {
    if (error instanceof VideoLookupError) throw error;
    throw new VideoLookupError(502, 'YOUTUBE_UNAVAILABLE', 'Recherche YouTube momentanément indisponible.');
  } finally { clearTimeout(timer); }
}

export async function findMatchVideos(match: CollectedMatch): Promise<MatchVideoResult> {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) throw new VideoLookupError(503, 'YOUTUBE_NOT_CONFIGURED', 'La recherche vidéo n’est pas encore activée.');
  const regionCode = /^[A-Z]{2}$/.test(process.env.YOUTUBE_REGION_CODE || '') ? process.env.YOUTUBE_REGION_CODE! : 'BJ';
  const trusted = trustedChannels();
  if (!trusted.size) throw new VideoLookupError(503, 'YOUTUBE_NO_CHANNELS', 'Aucune chaîne vidéo n’est configurée.');
  const now = Date.now();
  if (!['live', 'upcoming'].includes(match.phase) || !match.startTimeMs || Math.abs(now - match.startTimeMs) > 6 * 60 * 60_000) {
    return { matchId: match.id, videos: [], checkedAt: now, regionCode, message: 'La recherche vidéo est disponible à proximité de la rencontre.' };
  }
  const cacheKey = JSON.stringify([match.id, match.homeTeam, match.awayTeam, match.league, match.startTimeMs, match.phase, regionCode, [...trusted]]);
  const stored = cache.get(cacheKey);
  if (stored && stored.until > now) return stored.value;
  const pending = flights.get(cacheKey);
  if (pending) return pending;
  if (quotaPauseUntil > now) throw new VideoLookupError(429, 'YOUTUBE_QUOTA', 'Quota YouTube atteint. Réessayez plus tard.');
  const promise = (async () => {
    // Une seule recherche au clic : pas de boucle automatique toutes les 30 secondes.
    const search = await requestYouTube<{ items?: Array<{ id?: { videoId?: string }; snippet?: { channelId?: string } }> }>('search', {
      part: 'snippet', type: 'video', eventType: match.phase === 'live' ? 'live' : 'upcoming',
      q: `${match.homeTeam} ${match.awayTeam}`, maxResults: '50',
      videoEmbeddable: 'true', videoSyndicated: 'true', regionCode,
    }, key);
    const ids = [...new Set((search.items || []).filter(v => trusted.has(v.snippet?.channelId || '')).map(v => v.id?.videoId).filter((v): v is string => !!v && VIDEO_ID.test(v)))];
    const details = ids.length ? await requestYouTube<{ items?: YouTubeVideo[] }>('videos', {
      part: 'snippet,status,contentDetails,liveStreamingDetails', id: ids.join(','),
    }, key) : { items: [] };
    const videos = (details.items || []).map(v => selectMatchVideo(v, match, trusted, regionCode)).filter((v): v is MatchVideo => !!v);
    videos.sort((a, b) => Number(b.state === 'live') - Number(a.state === 'live') || a.channelTitle.localeCompare(b.channelTitle));
    const value: MatchVideoResult = { matchId: match.id, videos, checkedAt: Date.now(), regionCode,
      message: videos.length ? 'Diffusions trouvées sur les chaînes sélectionnées.' : 'Aucune diffusion YouTube correspondante trouvée sur les chaînes sélectionnées.' };
    // Cache mémoire limité et cache CDN dans le point d'entrée. Ils ne remplacent pas un quota global persistant.
    for (const [id, entry] of cache) if (entry.until <= Date.now()) cache.delete(id);
    if (cache.size >= 200) cache.delete(cache.keys().next().value!);
    cache.set(cacheKey, { until: Date.now() + CACHE_MS, value });
    return value;
  })();
  flights.set(cacheKey, promise);
  try { return await promise; } finally { flights.delete(cacheKey); }
}
