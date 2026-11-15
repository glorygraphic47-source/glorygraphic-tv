import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { AlertTriangle, Expand, ExternalLink, Loader2, RefreshCw, Tv } from 'lucide-react';
import { Modal } from '@/src/components/Modal';
import { flagEmoji, type FamelackChannel } from '@/src/services/famelackApi';
import { resolveHuhuStream } from '@/src/services/huhuApi';
import { STREAM_PORTALS } from '@/src/services/matchAgent';
import type { ChannelHealth, CollectedMatch } from '@/src/types/tv';

interface LiveStreamModalProps {
  channel: FamelackChannel | null;
  match: CollectedMatch | null;
  sportsChannels: FamelackChannel[];
  allChannels?: FamelackChannel[];
  channelHealth?: Record<string, ChannelHealth>;
  countryName?: string;
  onSelectChannel: (channel: FamelackChannel) => void;
  onClose: () => void;
}

type PlayableSource = { kind: 'hls' | 'youtube'; url: string; openUrl?: string; label: string };

const NOISE_TOKENS = new Set([
  'hd',
  'sd',
  'fhd',
  'uhd',
  '4k',
  '720p',
  '1080p',
  '480p',
  '360p',
  'feed',
  'source',
  'family',
  'backup',
  'raw',
  'live',
  'tv',
  'fr',
  'uk',
  'de',
  'es',
  'it',
  'pt',
  'us',
  'ar',
  '1',
  '2',
  '3',
  '4',
]);

function extractNameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !NOISE_TOKENS.has(t));
}

function normalizeBaseName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/\b(hd|sd|fhd|uhd|4k|720p|1080p|480p|360p|feed|backup|raw)\b/gi, '')
    .replace(/[^a-z0-9]/g, '');
}

function findBestReplacementChannel(
  broken: FamelackChannel,
  pool: FamelackChannel[],
  failedIds: Set<string>,
  healthMap: Record<string, ChannelHealth>,
  match: CollectedMatch | null
): FamelackChannel | null {
  const brokenTokens = new Set(extractNameTokens(broken.name));
  const brokenBase = normalizeBaseName(broken.name);
  const brokenCountry = broken.country.toLowerCase();
  const brokenLangs = new Set(broken.languages);
  const hint = (match?.broadcasterHint || '').toLowerCase();

  let best: FamelackChannel | null = null;
  let bestScore = -Infinity;

  for (const cand of pool) {
    if (cand.nanoid === broken.nanoid) continue;
    if (failedIds.has(cand.nanoid)) continue;

    const hasPlayable =
      Boolean(cand.huhuPlayUrl) ||
      Boolean(cand.sources.streams?.length) ||
      Boolean(cand.sources.youtube?.length);
    if (!hasPlayable) continue;

    const health = healthMap[cand.nanoid];
    if (health?.status === 'hors_ligne') continue;

    let score = 0;

    // 1. Exact/similar channel name family (e.g., BEIN 1 -> BEIN 1 FEED / CANAL+ -> CANAL+ FOOT)
    const candBase = normalizeBaseName(cand.name);
    if (brokenBase && candBase) {
      if (candBase === brokenBase) score += 200;
      else if (candBase.includes(brokenBase) || brokenBase.includes(candBase)) score += 110;
    }

    const candTokens = extractNameTokens(cand.name);
    let sharedTokens = 0;
    for (const t of candTokens) {
      if (brokenTokens.has(t)) sharedTokens += 1;
    }
    score += sharedTokens * 90;

    // 2. Same broadcast group / sport affinity
    if (broken.groupLabel && cand.groupLabel && broken.groupLabel === cand.groupLabel) {
      score += 35;
    }
    if (
      /sport|bein|dazn|canal|rmc|eurosport|equipe|sky/i.test(
        `${cand.name} ${cand.groupLabel ?? ''}`
      )
    ) {
      score += match ? 40 : 10;
    }
    if (hint && cand.name.toLowerCase().includes(hint)) {
      score += 75;
    }

    // 3. Same country & language
    if (brokenCountry && cand.country.toLowerCase() === brokenCountry) {
      score += 25;
    }
    if (cand.languages.some((l) => brokenLangs.has(l))) {
      score += 20;
    }

    // 4. Fluidity bonus from background Fluidity Agent
    if (health?.status === 'fluide') {
      score += 50 + Math.max(0, 15 - Math.round((health.latencyMs ?? 500) / 100));
    } else if (health?.status === 'moyen') {
      score += 5;
    }

    if (score > bestScore && (score >= 45 || match !== null)) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

export function LiveStreamModal({
  channel,
  match,
  sportsChannels,
  allChannels = [],
  channelHealth = {},
  countryName,
  onSelectChannel,
  onClose,
}: LiveStreamModalProps) {
  const [sourceIndex, setSourceIndex] = useState(0);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [autoSwitchNotice, setAutoSwitchNotice] = useState<string | null>(null);
  const [resolvingHuhu, setResolvingHuhu] = useState(false);
  const [resolvedHuhu, setResolvedHuhu] = useState<{
    nanoid: string;
    proxyUrl: string;
    streamUrl: string;
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const failedIdsRef = useRef<Set<string>>(new Set());
  const failoverCountRef = useRef(0);
  const isPlayingRef = useRef(false);
  const isAutoSwitchingRef = useRef(false);

  const replacementPool = useMemo(() => {
    const map = new Map<string, FamelackChannel>();
    for (const c of [...sportsChannels, ...allChannels]) {
      if (!map.has(c.nanoid)) map.set(c.nanoid, c);
    }
    return Array.from(map.values());
  }, [sportsChannels, allChannels]);

  // Reset failover history only when modal opens or match changes (or user picks manually)
  useEffect(() => {
    if (!channel && !match) {
      failedIdsRef.current.clear();
      failoverCountRef.current = 0;
      setAutoSwitchNotice(null);
    }
  }, [channel, match]);

  // Pick best matching sports channel when opened from a match
  const activeChannel = useMemo(() => {
    if (channel) return channel;
    if (!match || sportsChannels.length === 0) return null;

    const hint = (match.broadcasterHint || '').toLowerCase();
    const healthySports = sportsChannels.filter(
      (c) => channelHealth[c.nanoid]?.status !== 'hors_ligne' && !failedIdsRef.current.has(c.nanoid)
    );
    const candidates = healthySports.length > 0 ? healthySports : sportsChannels;

    if (hint) {
      const matched = candidates.find((c) => c.name.toLowerCase().includes(hint));
      if (matched) return matched;
    }
    const frenchSport = candidates.find(
      (c) =>
        c.groupLabel?.toLowerCase().includes('france sport') ||
        c.languages.includes('fra') ||
        /bein|canal|dazn|rmc|eurosport/i.test(c.name)
    );
    return frenchSport ?? candidates[0];
  }, [channel, match, sportsChannels, channelHealth]);

  const sources = useMemo<PlayableSource[]>(() => {
    if (!activeChannel) return [];
    const list: PlayableSource[] = [
      ...(activeChannel.sources.streams ?? []).map((url, idx) => ({
        kind: 'hls' as const,
        url,
        openUrl: url,
        label: `Flux HLS ${idx + 1}`,
      })),
      ...(activeChannel.sources.youtube ?? []).map((url, idx) => ({
        kind: 'youtube' as const,
        url,
        openUrl: url,
        label: `YouTube ${idx + 1}`,
      })),
    ];

    if (resolvedHuhu && resolvedHuhu.nanoid === activeChannel.nanoid) {
      list.unshift({
        kind: 'hls',
        url: resolvedHuhu.proxyUrl,
        openUrl: resolvedHuhu.streamUrl,
        label: 'Flux Huhu.to Direct',
      });
    }
    return list;
  }, [activeChannel, resolvedHuhu]);

  const triggerAutoFailover = useCallback(
    (fallbackMessage: string) => {
      if (isAutoSwitchingRef.current) return;

      // 1. Try next embedded source on the exact same channel first
      if (sourceIndex + 1 < sources.length) {
        setSourceIndex((i) => i + 1);
        return;
      }

      // 2. Otherwise switch automatically to a healthy replacement channel broadcasting the same feed
      if (activeChannel && failoverCountRef.current < 6) {
        failedIdsRef.current.add(activeChannel.nanoid);
        const replacement = findBestReplacementChannel(
          activeChannel,
          replacementPool,
          failedIdsRef.current,
          channelHealth,
          match
        );

        if (replacement) {
          isAutoSwitchingRef.current = true;
          failoverCountRef.current += 1;
          setStreamError(null);
          setAutoSwitchNotice(
            `Ligne instable sur ${activeChannel.name} — remplacement automatique par ${replacement.name}`
          );
          onSelectChannel(replacement);
          return;
        }
      }

      setStreamError(fallbackMessage);
    },
    [sourceIndex, sources.length, activeChannel, replacementPool, channelHealth, match, onSelectChannel]
  );

  // Reset source index when channel changes
  useEffect(() => {
    isAutoSwitchingRef.current = false;
    isPlayingRef.current = false;
    setSourceIndex(0);
    setStreamError(null);
  }, [activeChannel?.nanoid, match?.id]);

  // Clear auto-switch notice after 6 seconds
  useEffect(() => {
    if (!autoSwitchNotice) return;
    const t = window.setTimeout(() => setAutoSwitchNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [autoSwitchNotice]);

  // Resolve Huhu.to play URL dynamically when selected
  useEffect(() => {
    let cancelled = false;
    setResolvedHuhu(null);
    setStreamError(null);

    if (!activeChannel?.huhuPlayUrl) {
      setResolvingHuhu(false);
      return;
    }

    setResolvingHuhu(true);
    resolveHuhuStream(activeChannel.huhuPlayUrl)
      .then((res) => {
        if (cancelled) return;
        setResolvedHuhu({
          nanoid: activeChannel.nanoid,
          proxyUrl: res.proxyUrl,
          streamUrl: res.streamUrl,
        });
        setResolvingHuhu(false);
      })
      .catch(() => {
        if (cancelled) return;
        setResolvingHuhu(false);
        triggerAutoFailover(
          'Flux momentanément indisponible. Choisissez une autre chaîne ci-dessous.'
        );
      });

    return () => {
      cancelled = true;
    };
  }, [activeChannel?.nanoid, activeChannel?.huhuPlayUrl, triggerAutoFailover]);

  const current = sources[sourceIndex];

  // Attach HLS player with automatic fatal-error & stall failover
  useEffect(() => {
    const video = videoRef.current;
    if (!current || current.kind !== 'hls' || !video) return;

    setStreamError(null);
    isPlayingRef.current = false;
    let hls: Hls | null = null;
    let disposed = false;

    const onFail = () => {
      if (disposed) return;
      triggerAutoFailover(
        'Ce flux est indisponible ou géo-restreint. Essayez une autre chaîne ci-dessous.'
      );
    };

    const markPlaying = () => {
      isPlayingRef.current = true;
      failoverCountRef.current = 0;
    };

    video.addEventListener('playing', markPlaying);
    video.addEventListener('loadeddata', markPlaying);

    // Watchdog: if stream doesn't load within 7 seconds, automatically switch to backup channel
    const stallWatchdog = window.setTimeout(() => {
      if (!disposed && !isPlayingRef.current) {
        onFail();
      }
    }, 7000);

    if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: true });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) onFail();
      });
      hls.loadSource(current.url);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = current.url;
      video.addEventListener('error', onFail, { once: true });
    } else {
      onFail();
    }

    video.play().catch(() => {});

    return () => {
      disposed = true;
      window.clearTimeout(stallWatchdog);
      video.removeEventListener('playing', markPlaying);
      video.removeEventListener('loadeddata', markPlaying);
      hls?.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [current?.url, current?.kind, triggerAutoFailover]);

  // Proactive failover if background Fluidity Agent flags active non-playing channel as offline
  useEffect(() => {
    if (!activeChannel) return;
    const h = channelHealth[activeChannel.nanoid];
    if (h?.status === 'hors_ligne' && !isPlayingRef.current && !resolvingHuhu) {
      triggerAutoFailover('Cette chaîne est hors ligne. Choisissez une autre chaîne ci-dessous.');
    }
  }, [activeChannel, channelHealth, resolvingHuhu, triggerAutoFailover]);

  const suggestedSports = useMemo(() => {
    const rank = (c: FamelackChannel) => {
      const h = channelHealth[c.nanoid];
      if (!h) return 1;
      if (h.status === 'fluide') return 0;
      if (h.status === 'moyen') return 2;
      return 3;
    };
    return [...sportsChannels].sort((a, b) => rank(a) - rank(b)).slice(0, 10);
  }, [sportsChannels, channelHealth]);

  if (!channel && !match) return null;

  const title = match
    ? `${match.homeTeam} vs ${match.awayTeam}`
    : activeChannel?.name ?? 'Lecteur TV';

  const subtitle = match
    ? `${match.league} · ${match.statusDetail}${activeChannel ? ` · Chaîne : ${activeChannel.name}` : ''}`
    : activeChannel
      ? `${activeChannel.groupLabel || countryName || activeChannel.country.toUpperCase()} · Direct`
      : '';

  const handleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  };

  return (
    <Modal open onClose={onClose} title={title} subtitle={subtitle} maxWidth="max-w-4xl">
      <div className="space-y-4">
        <div
          ref={containerRef}
          className="relative w-full aspect-video rounded-xl overflow-hidden bg-black border border-white/10"
        >
          {resolvingHuhu ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-300">
              <Loader2 className="w-7 h-7 animate-spin text-cyan-400" />
              <p className="text-xs font-medium">Connexion au flux direct…</p>
            </div>
          ) : current?.kind === 'youtube' ? (
            <iframe
              key={current.url}
              src={`${current.url}${current.url.includes('?') ? '&' : '?'}autoplay=1`}
              title={title}
              className="absolute inset-0 w-full h-full border-0"
              allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
              allowFullScreen
            />
          ) : current?.kind === 'hls' ? (
            <video
              ref={videoRef}
              controls
              playsInline
              autoPlay
              className="absolute inset-0 w-full h-full bg-black"
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-400 p-6 text-center">
              <Tv className="w-8 h-8 text-cyan-400" />
              <p className="text-sm font-medium text-slate-200">
                Aucun flux direct HLS intégré sur cette sélection.
              </p>
              <p className="text-xs text-slate-400">
                Choisissez une chaîne sportive ci-dessous ou ouvrez l’un des portails partenaires.
              </p>
            </div>
          )}

          {autoSwitchNotice && !streamError && (
            <div className="absolute inset-x-0 top-0 px-4 py-2 bg-emerald-950/90 border-b border-emerald-500/40 text-emerald-200 text-xs flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>{autoSwitchNotice}</span>
            </div>
          )}

          {streamError && (
            <div className="absolute inset-x-0 bottom-0 px-4 py-2.5 bg-black/85 border-t border-white/10 text-amber-300 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{streamError}</span>
            </div>
          )}
        </div>

        {/* Source switcher & fullscreen */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            {sources.map((src, i) => (
              <button
                key={`${src.url}_${i}`}
                type="button"
                onClick={() => setSourceIndex(i)}
                className={`min-h-10 px-3.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                  i === sourceIndex
                    ? 'bg-cyan-400 text-[#0A0E14] border-cyan-400'
                    : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                }`}
              >
                {src.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleFullscreen}
              className="min-h-10 flex items-center gap-1.5 px-3.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
            >
              <Expand className="w-3.5 h-3.5" />
              Plein écran
            </button>
            {current && (
              <a
                href={current.openUrl ?? current.url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-10 flex items-center gap-1.5 px-3.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] text-xs font-bold transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Ouvrir le flux
              </a>
            )}
          </div>
        </div>

        {/* If opened from a match, allow switching between live sports channels or opening FCTV33 / Huhu.to / Crifty TV */}
        {match && (
          <div className="pt-4 border-t border-white/10 space-y-3">
            {suggestedSports.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-300">
                  Changer de chaîne sportive en direct (Huhu.to & Famelack) :
                </p>
                <div className="flex flex-wrap gap-2">
                  {suggestedSports.map((sc) => {
                    const selected = activeChannel?.nanoid === sc.nanoid;
                    const health = channelHealth[sc.nanoid];
                    return (
                      <button
                        key={sc.nanoid}
                        type="button"
                        onClick={() => {
                          failedIdsRef.current.clear();
                          failoverCountRef.current = 0;
                          setAutoSwitchNotice(null);
                          onSelectChannel(sc);
                        }}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                          selected
                            ? 'bg-cyan-400/15 border-cyan-400/50 text-cyan-200'
                            : 'bg-white/[0.03] border-white/10 text-slate-300 hover:text-white'
                        }`}
                      >
                        {health && (
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              health.status === 'fluide'
                                ? 'bg-emerald-400'
                                : health.status === 'moyen'
                                  ? 'bg-amber-400'
                                  : 'bg-rose-400'
                            }`}
                          />
                        )}
                        {sc.country ? `${flagEmoji(sc.country)} ` : ''}
                        {sc.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-300">
                Portails externes pour ce match :
              </p>
              <div className="flex flex-wrap gap-2">
                {STREAM_PORTALS.map((portal) => (
                  <a
                    key={portal.id}
                    href={portal.searchUrl(`${match.homeTeam} ${match.awayTeam}`)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
                  >
                    <ExternalLink className="w-3 h-3 text-cyan-400" />
                    {portal.name}
                  </a>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
