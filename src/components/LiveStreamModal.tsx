import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { AlertTriangle, Expand, ExternalLink, Loader2, RefreshCw, Tv, Volume2 } from 'lucide-react';
import { Modal } from '@/src/components/Modal';
import { flagEmoji, type FamelackChannel } from '@/src/services/famelackApi';
import { resolveHuhuStream } from '@/src/services/huhuApi';
import {
  findSameBroadcastReplacement,
  getChannelsForMatch,
} from '@/src/services/channelMatcher';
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
  const [autoMuted, setAutoMuted] = useState(false);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const playbackBlockedRef = useRef(false);
  const [lockedMatchChannel, setLockedMatchChannel] = useState<FamelackChannel | null>(null);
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
  const lastMatchInitIdRef = useRef<string | null>(null);

  const fullPool = useMemo(() => {
    const map = new Map<string, FamelackChannel>();
    for (const c of [...allChannels, ...sportsChannels]) {
      if (!map.has(c.nanoid)) map.set(c.nanoid, c);
    }
    return Array.from(map.values());
  }, [allChannels, sportsChannels]);

  // Channels deterministically matched to the clicked match's league, sport & broadcaster
  const matchedChannelsForMatch = useMemo(() => {
    if (!match) return [];
    const matched = getChannelsForMatch(match, fullPool, channelHealth, 12);
    return matched;
  }, [match, fullPool, sportsChannels, channelHealth]);

  // Reset modal session cleanly when closed
  useEffect(() => {
    if (!channel && !match) {
      failedIdsRef.current.clear();
      playbackBlockedRef.current = false; setPlaybackBlocked(false);
      failoverCountRef.current = 0;
      lastMatchInitIdRef.current = null;
      setLockedMatchChannel(null);
      setAutoSwitchNotice(null);
      setStreamError(null);
      setAutoMuted(false);
    }
  }, [channel, match]);

  // Lock the exact initial channel for a match once when opened (never jump mid-stream when health updates!)
  useEffect(() => {
    if (!match) {
      lastMatchInitIdRef.current = null;
      setLockedMatchChannel(null);
      return;
    }
    if (channel && matchedChannelsForMatch.some(c => c.nanoid === channel.nanoid)) {
      setLockedMatchChannel(channel);
      return;
    }
    if (lastMatchInitIdRef.current !== match.id && matchedChannelsForMatch.length > 0) {
      lastMatchInitIdRef.current = match.id;
      setLockedMatchChannel(matchedChannelsForMatch[0]);
    }
  }, [match?.id, channel, matchedChannelsForMatch]);

  const requestedChannel = channel ?? lockedMatchChannel;
  const activeChannel = match && !matchedChannelsForMatch.some(c => c.nanoid === requestedChannel?.nanoid) ? null : requestedChannel;

  const sources = useMemo<PlayableSource[]>(() => {
    if (!activeChannel) return [];
    const list: PlayableSource[] = [];

    (activeChannel.sources.streams ?? []).forEach((url, idx) => {
      const proxied = `/api/hls-proxy?url=${encodeURIComponent(url)}`;
      if (url.startsWith('http://')) {
        // Avoid Mixed Content blocking on HTTPS by going directly through our proxy
        list.push({
          kind: 'hls',
          url: proxied,
          openUrl: url,
          label: `Flux Direct ${idx + 1}`,
        });
      } else {
        list.push({
          kind: 'hls',
          url,
          openUrl: url,
          label: `Flux HLS ${idx + 1}`,
        });
        list.push({
          kind: 'hls',
          url: proxied,
          openUrl: url,
          label: `Flux Relais ${idx + 1}`,
        });
      }
    });

    (activeChannel.sources.youtube ?? []).forEach((url, idx) => {
      list.push({
        kind: 'youtube',
        url,
        openUrl: url,
        label: `YouTube ${idx + 1}`,
      });
    });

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

      // 1. Try next embedded / relay source on the same channel first
      if (sourceIndex + 1 < sources.length) {
        setSourceIndex((i) => i + 1);
        return;
      }

      // 2. Strictly replace ONLY with a channel broadcasting the same match or same TV channel
      if (activeChannel && failoverCountRef.current < 5) {
        failedIdsRef.current.add(activeChannel.nanoid);
        const replacement = findSameBroadcastReplacement(
          activeChannel,
          fullPool,
          failedIdsRef.current,
          channelHealth,
          match
        );

        if (replacement) {
          isAutoSwitchingRef.current = true;
          failoverCountRef.current += 1;
          setStreamError(null);
          setAutoSwitchNotice(
            `Ligne instable sur ${activeChannel.name} — remplacement par ${replacement.name}`
          );
          if (match && !channel) {
            setLockedMatchChannel(replacement);
          } else {
            onSelectChannel(replacement);
          }
          return;
        }
      }

      setStreamError(fallbackMessage);
    },
    [
      sourceIndex,
      sources.length,
      activeChannel,
      fullPool,
      channelHealth,
      match,
      channel,
      onSelectChannel,
    ]
  );

  // Store failover handler in a ref so effects NEVER re-run or cancel when sources/channelHealth update!
  const triggerAutoFailoverRef = useRef(triggerAutoFailover);
  triggerAutoFailoverRef.current = triggerAutoFailover;

  // Reset source index when active channel changes
  useEffect(() => {
    isAutoSwitchingRef.current = false;
    isPlayingRef.current = false;
    setSourceIndex(0);
    setPlaybackBlocked(false); playbackBlockedRef.current = false;
    setStreamError(null);
    setAutoMuted(false);
  }, [activeChannel?.nanoid, match?.id]);

  useEffect(() => {
    if (!autoSwitchNotice) return;
    const t = window.setTimeout(() => setAutoSwitchNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [autoSwitchNotice]);

  // Resolve Huhu.to play URL dynamically ONLY when activeChannel changes (no triggerAutoFailover dependency loop!)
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
        triggerAutoFailoverRef.current(
          'Flux momentanément indisponible. Choisissez une autre chaîne ci-dessous.'
        );
      });

    return () => {
      cancelled = true;
    };
  }, [activeChannel?.nanoid, activeChannel?.huhuPlayUrl]);

  const current = sources[sourceIndex];

  // Attach HLS player with automatic fatal-error, autoplay muted fallback & stall failover
  useEffect(() => {
    const video = videoRef.current;
    if (resolvingHuhu || !current || current.kind !== 'hls' || !video) return;

    setStreamError(null);
    isPlayingRef.current = false;
    let hls: Hls | null = null;
    let disposed = false;
    let mediaRecoveredOnce = false;

    const onFail = () => {
      if (disposed) return;
      triggerAutoFailoverRef.current(
        'Ce flux est indisponible ou géo-restreint. Choisissez une autre chaîne ci-dessous.'
      );
    };

    let lastProgressAt = performance.now();
    let previousTime = video.currentTime;
    let failed = false;
    const originalFail = onFail;
    const failOnce = () => { if (!failed) {failed = true; originalFail();} };
    const markProgress = () => {
      if (Math.abs(video.currentTime - previousTime) > 0.05) {
        previousTime = video.currentTime; lastProgressAt = performance.now(); isPlayingRef.current = true;
      }
    };
    const ended = () => failOnce();
    video.addEventListener('timeupdate', markProgress);
    video.addEventListener('ended', ended);
    const stallWatchdog = window.setInterval(() => {
      if (disposed || playbackBlockedRef.current || document.hidden) {lastProgressAt = performance.now();return;}
      if (video.paused && isPlayingRef.current) {lastProgressAt = performance.now();return;}
      if (performance.now() - lastProgressAt > 20_000) failOnce();
    }, 2000);

    const startPlayback = () => {
      video.muted = false;
      video.play().catch(() => {
        if (disposed) return;
        // Browser / Smart TV autoplay policy fallback: start muted so live stream never stays stuck
        video.muted = true;
        setAutoMuted(true);
        video.play().catch(() => {if(!disposed) {playbackBlockedRef.current = true;setPlaybackBlocked(true);}});
      });
    };

    if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        manifestLoadingTimeOut: 10000,
        fragLoadingTimeOut: 15000,
        levelLoadingTimeOut: 10000,
        startFragPrefetch: false,
        startLevel: 0,
        capLevelToPlayerSize: true,
        maxBufferLength: 20,
        backBufferLength: 15,
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!disposed) startPlayback();
      });
      // Seule la progression réelle de currentTime confirme la lecture.
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal || disposed) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecoveredOnce) {
          mediaRecoveredOnce = true;
          hls?.recoverMediaError();
          return;
        }
        failOnce();
      });
      hls.loadSource(current.url);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = current.url;
      video.addEventListener('error', failOnce, { once: true });
      startPlayback();
    } else {
      failOnce();
    }

    return () => {
      disposed = true;
      window.clearInterval(stallWatchdog);
      video.removeEventListener('timeupdate', markProgress);
      video.removeEventListener('ended', ended);
      video.removeEventListener('error', failOnce);
      hls?.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [current?.url, current?.kind, resolvingHuhu]);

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
                Aucune source correspondant à cette rencontre n’est confirmée. Les portails ci-dessous sont des accès généraux.
              </p>
            </div>
          )}

          {autoMuted && current?.kind === 'hls' && !resolvingHuhu && (
            <button
              type="button"
              onClick={() => {
                if (videoRef.current) {
                  videoRef.current.muted = false;
                  void videoRef.current.play().catch(() => {});
                }
                setAutoMuted(false);
              }}
              className="absolute top-3 right-3 px-3 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] text-xs font-bold shadow-lg inline-flex items-center gap-1.5 transition-colors z-10"
            >
              <Volume2 className="w-3.5 h-3.5" />
              Activer le son
            </button>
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

        {playbackBlocked && <button className="rounded-lg bg-cyan-400 text-black p-3" onClick={() => {
          const video = videoRef.current; if (!video) return;
          playbackBlockedRef.current = false; setPlaybackBlocked(false);
          video.play().catch(() => {playbackBlockedRef.current = true; setPlaybackBlocked(true);});
        }}>Démarrer la vidéo</button>}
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

        {/* Channels strictly matched to this match's league/sport + external portals */}
        {match && (
          <div className="pt-4 border-t border-white/10 space-y-3">
            {matchedChannelsForMatch.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-300">
                  Sources associées à cette rencontre ({match.league}) :
                </p>
                <div className="flex flex-wrap gap-2">
                  {matchedChannelsForMatch.map((sc) => {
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
                          setLockedMatchChannel(sc);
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
                Portails généraux — rechercher la rencontre sur le site :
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