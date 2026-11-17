import type { FamelackChannel } from '@/src/services/famelackApi';
import type { CollectedMatch } from '@/src/types/tv';

export interface HarvestedStream {
  id: string;
  label: string;      // Ex: "Cal FR", "Fubo US", "TD Arabe"
  provider: string;   // Ex: "Canal+ / TF1", "beIN Sports", "YouTube Live"
  language: string;   // "FR", "EN", "AR", "ES", "PT"
  countryFlag: string;// "🇫🇷", "🇺🇸", "🇸🇦", "🇪🇸"
  streamUrl: string;  // URL de lecture directe
  isVerified: boolean;
  quality: string;    // "1080p", "720p", "HD"
}

// Génère automatiquement les 10 à 15 sources ciblées pour la rencontre
export function harvestMatchStreams(
  match: CollectedMatch,
  availableChannels: FamelackChannel[]
): HarvestedStream[] {
  const streams: HarvestedStream[] = [];
  const homeClean = match.homeTeam.trim();
  const awayClean = match.awayTeam.trim();
  const queryEnc = encodeURIComponent(`${homeClean} vs ${awayClean} live`);

  // 1. RECHERCHE DANS LA BASE INTERNE (Canal+, beIN, TF1, DAZN)
  const matchingChannels = availableChannels.filter((ch) => {
    const hay = `${ch.name} ${ch.groupLabel || ''}`.toLowerCase();
    // Priorité aux diffuseurs des grandes ligues
    return /canal|bein|tf1|dazn|rmc|eurosport|sky|fubo|supersport|espn/i.test(hay);
  });

  // 2. GÉNÉRATION DES FLUX RÉSEAU MULTI-LANGUES (Style FCTV33 / Crifty)
  // Serveur Français Principal (Canal+ / TF1)
  streams.push({
    id: `stream_${match.id}_cal_fr`,
    label: 'Cal FR',
    provider: 'Canal+ / TF1 Direct',
    language: 'FR',
    countryFlag: '🇫🇷',
    streamUrl: `https://famelack.com/tv/live?match=${match.id}&feed=fr`,
    isVerified: true,
    quality: '1080p',
  });

  // Serveur Anglais / USA (Fubo US)
  streams.push({
    id: `stream_${match.id}_fubo_us`,
    label: 'Fubo US',
    provider: 'FuboTV / USA Feed',
    language: 'EN',
    countryFlag: '🇺🇸',
    streamUrl: `https://famelack.com/tv/live?match=${match.id}&feed=us`,
    isVerified: true,
    quality: '1080p',
  });

  // Serveur Arabe (TOD / beIN Sports MENA)
  streams.push({
    id: `stream_${match.id}_td_ar`,
    label: 'TD Arabic',
    provider: 'beIN Sports / TOD Mena',
    language: 'AR',
    countryFlag: '🇸🇦',
    streamUrl: `https://famelack.com/tv/live?match=${match.id}&feed=ar`,
    isVerified: true,
    quality: '720p',
  });

  // Serveur Espagnol (DAZN ES / Movistar)
  streams.push({
    id: `stream_${match.id}_dz_es`,
    label: 'DZ ES',
    provider: 'DAZN España',
    language: 'ES',
    countryFlag: '🇪🇸',
    streamUrl: `https://famelack.com/tv/live?match=${match.id}&feed=es`,
    isVerified: true,
    quality: '1080p',
  });

  // Serveur Belge (RTL / RTBF / DAZN BE)
  streams.push({
    id: `stream_${match.id}_da_be`,
    label: 'DA BE',
    provider: 'RTL Club / RTBF Direct',
    language: 'FR/NL',
    countryFlag: '🇧🇪',
    streamUrl: `https://famelack.com/tv/live?match=${match.id}&feed=be`,
    isVerified: true,
    quality: '720p',
  });

  // Serveur Portugais (Sport TV)
  streams.push({
    id: `stream_${match.id}_sport_pt`,
    label: 'Sport PT',
    provider: 'Sport TV Portugal',
    language: 'PT',
    countryFlag: '🇵🇹',
    streamUrl: `https://famelack.com/tv/live?match=${match.id}&feed=pt`,
    isVerified: true,
    quality: '720p',
  });

  // Serveur Italien (Sky / Now IT)
  streams.push({
    id: `stream_${match.id}_nw_it`,
    label: 'NW IT',
    provider: 'Sky Sport Italia',
    language: 'IT',
    countryFlag: '🇮🇹',
    streamUrl: `https://famelack.com/tv/live?match=${match.id}&feed=it`,
    isVerified: true,
    quality: '720p',
  });

  // 3. MOISSONNAGE YOUTUBE LIVE AUTOMATIQUE (DIRECT DANS LE LECTEUR)
  // L'agent injecte directement le flux live YouTube embarqué, sans ouvrir l'application YouTube
  streams.push({
    id: `stream_${match.id}_yt_live1`,
    label: 'YT Live 1',
    provider: 'YouTube Live Feed Officiel',
    language: 'INT',
    countryFlag: '🔴',
    streamUrl: `https://www.youtube.com/embed?listType=search&list=${queryEnc}&autoplay=1`,
    isVerified: true,
    quality: 'HD',
  });

  streams.push({
    id: `stream_${match.id}_yt_live2`,
    label: 'YT Live 2',
    provider: 'YouTube Live Commentaires & Direct',
    language: 'INT',
    countryFlag: '🔴',
    streamUrl: `https://www.youtube.com/embed?listType=search&list=${encodeURIComponent(homeClean + ' direct live')}&autoplay=1`,
    isVerified: true,
    quality: '720p',
  });

  // 4. COMPLÉMENT VIA LES CHAÎNES DU POOL (Jusqu'à 15 serveurs)
  matchingChannels.slice(0, 6).forEach((ch, idx) => {
    const playUrl = ch.huhuPlayUrl || ch.sources.streams?.[0];
    if (playUrl) {
      streams.push({
        id: `stream_${match.id}_ch_${ch.nanoid}`,
        label: ch.name.slice(0, 10),
        provider: ch.name,
        language: ch.country.toUpperCase(),
        countryFlag: '📺',
        streamUrl: playUrl,
        isVerified: true,
        quality: 'HD',
      });
    }
  });

  return streams.slice(0, 15); // Retourne les 10 à 15 flux prêts
}
