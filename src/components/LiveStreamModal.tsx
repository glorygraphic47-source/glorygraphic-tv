import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  Power,
  Radio,
  RefreshCw,
  Shield,
  ShieldCheck,
  Tv,
  Volume2,
  X,
} from 'lucide-react';
import { flagEmoji, languageLabel, type FamelackChannel } from '@/src/services/famelackApi';
import { resolveHuhuStream } from '@/src/services/huhuApi';
import { findSameBroadcastReplacement, getChannelsForMatch } from '@/src/services/channelMatcher';
import { createStreamHealthMonitor } from '@/src/services/fluidityAgent';
import { STREAM_PORTALS } from '@/src/services/matchAgent';
import {
  buildHlsProxyUrl,
  getActiveVpnProxyUrl,
  type VpnSettings,
} from '@/src/services/vpnApi';
import { MatchVideoSearch } from '@/src/components/MatchVideoSearch';
import type { ChannelHealth, CollectedMatch } from '@/src/types/tv';

interface LiveStreamModalProps {
  channel: FamelackChannel | null;
  playlist?: FamelackChannel[];
  match: CollectedMatch | null;
  sportsChannels: FamelackChannel[];
  allChannels: FamelackChannel[];
  channelHealth: Record<string, ChannelHealth>;
  countryName?: string;
  vpnSettings?: VpnSettings;
  onOpenVpnSettings?: () => void;
  onDisableVpn?: () => void;
  onSelectChannel: (channel: FamelackChannel) => void;
  onClose: () => void;
}

function toYouTubeEmbedUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.hostname.includes('youtu.be')) {
      const id = u.pathname.replace('/', '');
      return id ? `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0` : null;
    }
    if (u.hostname.includes('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v) return `https://www.youtube-nocookie.com/embed/${v}?autoplay=1&playsinline=1&rel=0`;
      if (u.pathname.startsWith('/embed/')) {
        return `https://www.youtube-nocookie.com${u.pathname}?autoplay=1&playsinline=1&rel=0`;
      }
      if (u.pathname.startsWith('/live/')) {
        const id = u.pathname.replace('/live/', '').split('/')[0];
        return id ? `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0` : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function LiveStreamModal({
  channel,
  playlist,
  match,
  sportsChannels,
  allChannels,
  channelHealth,
  countryName,
  vpnSettings,
  onOpenVpnSettings,
  onDisableVpn,
  onSelectChannel,
  onClose,
}: LiveStreamModalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const failedIdsRef = useRef<Set<string>>(new Set());
  const streamMonitorRef = useRef(createStreamHealthMonitor());

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [loadingStream, setLoadingStream] = useState(false);
  const [needsUserClick, setNeedsUserClick] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [activeMirrorIndex, setActiveMirrorIndex] = useState(0);
  const [statusNote, setStatusNote] = useState<string>('');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [forceYoutubeFallback, setForceYoutubeFallback] = useState(false);

  // Only set when VPN is explicitly activated by the user
  const activeVpnProxy = getActiveVpnProxyUrl(vpnSettings);
  const isDeviceVpn = Boolean(vpnSettings?.enabled && vpnSettings.mode === 'device_vpn');

  // Match verified channels
  const matchVerifiedChannels = useMemo(() => {
    if (!match) return [];
    return getChannelsForMatch(match, allChannels, channelHealth, 15);
  }, [match, allChannels, channelHealth]);

  const effectiveChannel = useMemo(() => {
    if (channel) return channel;
    if (match && matchVerifiedChannels.length > 0) return matchVerifiedChannels[0];
    return null;
  }, [channel, match, matchVerifiedChannels]);

  // Effective zapping playlist
  const effectivePlaylist = useMemo(() => {
    if (playlist && playlist.length > 0) return playlist;
    if (match && matchVerifiedChannels.length > 0) return matchVerifiedChannels;
    if (effectiveChannel) {
      if (sportsChannels.some((c) => c.nanoid === effectiveChannel.nanoid)) {
        return sportsChannels;
      }
      const sameCountry = allChannels.filter(
        (c) =>
          c.country &&
          effectiveChannel.country &&
          c.country.toLowerCase() === effectiveChannel.country.toLowerCase()
      );
      if (sameCountry.length > 1) return sameCountry;
      if (allChannels.length > 1) return allChannels;
      return [effectiveChannel];
    }
    return [];
  }, [playlist, match, matchVerifiedChannels, effectiveChannel, sportsChannels, allChannels]);

  const currentPlaylistIndex = useMemo(() => {
    if (!effectiveChannel || effectivePlaylist.length === 0) return -1;
    return effectivePlaylist.findIndex((c) => c.nanoid === effectiveChannel.nanoid);
  }, [effectiveChannel, effectivePlaylist]);

  const canZap = effectivePlaylist.length > 1 && currentPlaylistIndex >= 0;

  // Keep latest non-stream-keyed props in refs so background updates NEVER tear down active video!
  const allChannelsRef = useRef(allChannels);
  const channelHealthRef = useRef(channelHealth);
  const matchRef = useRef(match);
  const onSelectChannelRef = useRef(onSelectChannel);
  const effectiveChannelRef = useRef(effectiveChannel);
  const vpnRelayLabelRef = useRef(
    vpnSettings?.activeRelay
      ? `${vpnSettings.activeRelay.countryName} · ${vpnSettings.activeRelay.exitIp}`
      : 'Proxy VPN'
  );

  allChannelsRef.current = allChannels;
  channelHealthRef.current = channelHealth;
  matchRef.current = match;
  onSelectChannelRef.current = onSelectChannel;
  effectiveChannelRef.current = effectiveChannel;
  vpnRelayLabelRef.current = vpnSettings?.activeRelay
    ? `${vpnSettings.activeRelay.countryName} · ${vpnSettings.activeRelay.exitIp}`
    : 'Proxy VPN';

  const handleZap = useCallback(
    (delta: -1 | 1) => {
      if (!canZap) return;
      const len = effectivePlaylist.length;
      const nextIdx = (currentPlaylistIndex + delta + len) % len;
      const nextChannel = effectivePlaylist[nextIdx];
      if (nextChannel) {
        setActiveMirrorIndex(0);
        setForceYoutubeFallback(false);
        setStreamError(null);
        setNeedsUserClick(false);
        onSelectChannelRef.current(nextChannel);
      }
    },
    [canZap, effectivePlaylist, currentPlaylistIndex]
  );

  // Fullscreen tracking
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement && containerRef.current?.requestFullscreen) {
        await containerRef.current.requestFullscreen();
      } else if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen errors on restricted TV WebViews
    }
  }, []);

  // Keyboard & Smart TV Remote navigation
  useEffect(() => {
    if (!channel && !match) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.fullscreenElement) {
          void document.exitFullscreen?.();
        } else {
          onClose();
        }
        return;
      }
      if (!canZap) return;
      if (e.key === 'ChannelUp' || e.key === 'PageUp' || e.key === 'MediaTrackNext') {
        e.preventDefault();
        handleZap(1);
      } else if (e.key === 'ChannelDown' || e.key === 'PageDown' || e.key === 'MediaTrackPrevious') {
        e.preventDefault();
        handleZap(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [channel, match, canZap, handleZap, onClose]);

  // Candidate mirrors for effectiveChannel (prioritizes pre-verified healthy mirror from fluidityAgent if available)
  const streamMirrors = useMemo(() => {
    if (!effectiveChannel) return [];
    const list: Array<{ type: 'huhu' | 'stream'; url: string }> = [];
    const preferredActive = channelHealthRef.current[effectiveChannel.nanoid]?.activeSourceUrl;
    if (preferredActive && /^https?:\/\//i.test(preferredActive)) {
      const isHuhuUrl = /https?:\/\/(?:huhu|kool|oha|www2?\.vavoo)\.to\/live\/play\//i.test(
        preferredActive
      );
      list.push({ type: isHuhuUrl ? 'huhu' : 'stream', url: preferredActive });
    }
    if (effectiveChannel.huhuPlayUrl && !list.some((x) => x.url === effectiveChannel.huhuPlayUrl)) {
      list.push({ type: 'huhu', url: effectiveChannel.huhuPlayUrl });
    }
    (effectiveChannel.backupHuhuPlayUrls ?? []).forEach((u) => {
      if (u && !list.some((x) => x.url === u)) list.push({ type: 'huhu', url: u });
    });
    (effectiveChannel.sources?.streams ?? []).forEach((u) => {
      if (u && !list.some((x) => x.url === u)) list.push({ type: 'stream', url: u });
    });
    return list;
  }, [effectiveChannel]);

  const streamMirrorsRef = useRef(streamMirrors);
  streamMirrorsRef.current = streamMirrors;

  const youtubeEmbed = useMemo(() => {
    if (streamMirrors.length > 0 && !forceYoutubeFallback) return null; // Prefer live HLS stream whenever available
    if (!effectiveChannel?.sources?.youtube?.[0]) return null;
    return toYouTubeEmbedUrl(effectiveChannel.sources.youtube[0]);
  }, [effectiveChannel, streamMirrors.length, forceYoutubeFallback]);

  // Reset mirror index only when selected channel ID changes
  const effectiveChannelId = effectiveChannel?.nanoid ?? '';
  useEffect(() => {
    if (effectiveChannelId) {
      streamMonitorRef.current.reset(effectiveChannelId);
    }
    setActiveMirrorIndex(0);
    setForceYoutubeFallback(false);
    setStreamError(null);
    setNeedsUserClick(false);
  }, [effectiveChannelId]);

  // Playback lifecycle: strictly keyed on primitive identifiers so unrelated re-renders never interrupt video!
  useEffect(() => {
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    setResolvedUrl(null);
    setStreamError(null);
    setNeedsUserClick(false);
    setStatusNote('');

    const currentCh = effectiveChannelRef.current;
    const mirrors = streamMirrorsRef.current;

    if (!currentCh || youtubeEmbed) {
      setLoadingStream(false);
      return;
    }

    if (mirrors.length === 0) {
      setLoadingStream(false);
      setStreamError('Aucun flux vidéo actif n’est rattaché à cette chaîne.');
      return;
    }

    let cancelled = false;
    const mirror = mirrors[activeMirrorIndex] ?? mirrors[0];

    const resolveAndPlay = async () => {
      setLoadingStream(true);
      try {
        let playUrl = '';
        let backupHuhuUrls: string[] = [];
        const serverRelayUrl =
          mirror.type === 'stream' ? buildHlsProxyUrl(mirror.url, activeVpnProxy) : '';
        const directHttpsBackup =
          !activeVpnProxy && mirror.type === 'stream' && /^https:\/\//i.test(mirror.url)
            ? mirror.url
            : '';

        if (mirror.type === 'huhu') {
          setStatusNote(
            activeVpnProxy
              ? `Tunnel VPN actif : ${vpnRelayLabelRef.current}`
              : 'Lecture Box TV (Relais sécurisé)'
          );
          const res = await resolveHuhuStream(mirror.url, activeVpnProxy);
          if (cancelled) return;
          playUrl = res.proxyUrl;
          backupHuhuUrls = res.backupProxyUrls ?? [];
        } else if (activeVpnProxy) {
          playUrl = buildHlsProxyUrl(mirror.url, activeVpnProxy);
          setStatusNote(`Tunnel VPN actif : ${vpnRelayLabelRef.current}`);
        } else if (isDeviceVpn) {
          playUrl = mirror.url;
          setStatusNote('VPN Appareil actif');
        } else {
          // Normal TV Box mode: ALWAYS route through the app's secure server HLS relay (no browser CORS failures!)
          playUrl = serverRelayUrl;
          setStatusNote('Lecture Box TV (Relais sécurisé)');
        }

        if (cancelled) return;
        setResolvedUrl(playUrl);

        const videoEl = videoRef.current;
        if (!videoEl) {
          setLoadingStream(false);
          return;
        }

        const attemptPlayVideo = () => {
          videoEl.play().catch((err: unknown) => {
            if (!cancelled && err instanceof Error && err.name === 'NotAllowedError') {
              setNeedsUserClick(true);
            }
          });
        };

        const handlePlaybackFailure = (reason: string) => {
          if (cancelled) return;
          if (activeMirrorIndex + 1 < mirrors.length) {
            setActiveMirrorIndex((idx) => idx + 1);
            return;
          }
          // When user explicitly activated VPN and proxy failed, let them immediately switch/disable VPN
          if (activeVpnProxy) {
            setLoadingStream(false);
            setStreamError(
              'Le serveur VPN sélectionné ne répond pas sur ce flux. Coupez le VPN pour lire normalement ou choisissez un autre pays.'
            );
            return;
          }
          if (currentCh.sources?.youtube?.[0] && toYouTubeEmbedUrl(currentCh.sources.youtube[0])) {
            setLoadingStream(false);
            setForceYoutubeFallback(true);
            return;
          }
          failedIdsRef.current.add(currentCh.nanoid);
          const replacement = findSameBroadcastReplacement(
            currentCh,
            allChannelsRef.current,
            failedIdsRef.current,
            channelHealthRef.current,
            matchRef.current
          );
          if (replacement) {
            onSelectChannelRef.current(replacement);
            return;
          }
          setLoadingStream(false);
          setStreamError(reason);
        };

        const attachNativePlayback = (nativeUrl: string) => {
          videoEl.src = nativeUrl;
          videoEl.onloadedmetadata = () => {
            if (cancelled) return;
            setLoadingStream(false);
            attemptPlayVideo();
          };
          videoEl.oncanplay = () => {
            if (cancelled) return;
            setLoadingStream(false);
          };
          videoEl.onerror = () => {
            if (cancelled) return;
            if (
              serverRelayUrl &&
              videoEl.src !== new URL(serverRelayUrl, window.location.origin).href
            ) {
              setStatusNote('Basculement sur le relais sécurisé…');
              videoEl.src = serverRelayUrl;
              return;
            }
            handlePlaybackFailure('Lecture impossible sur ce flux.');
          };
        };

        const isExplicitDirectMedia = /\.(mp4|webm|ogg|mp3|aac)(\?|$)/i.test(mirror.url);
        const isHlsTarget =
          !isExplicitDirectMedia &&
          (/\.m3u8?(\?|$)/i.test(mirror.url) ||
            playUrl.includes('/api/hls-proxy') ||
            mirror.type === 'huhu');

        if (isHlsTarget && Hls.isSupported()) {
          let triedRelayFallback = playUrl === serverRelayUrl;
          let triedDirectHttpsBackup = false;
          let triedNativeFallback = false;

          const startHls = (targetUrl: string) => {
            if (hlsRef.current) {
              hlsRef.current.destroy();
              hlsRef.current = null;
            }
            const hls = new Hls({
              enableWorker: false, // Smart TV browser compatibility
              lowLatencyMode: false,
              backBufferLength: 30,
              maxBufferLength: 30,
              manifestLoadingTimeOut: 18000,
              manifestLoadingMaxRetry: 2,
              levelLoadingTimeOut: 18000,
              fragLoadingTimeOut: 22000,
              fragLoadingMaxRetry: 3,
            });
            hlsRef.current = hls;

            let mediaRecoveryAttempts = 0;
            let networkRecoveryAttempts = 0;

            hls.on(Hls.Events.MANIFEST_PARSED, () => {
              if (cancelled) return;
              setLoadingStream(false);
              attemptPlayVideo();
            });

            hls.on(Hls.Events.ERROR, (_evt, data) => {
              if (cancelled || !data.fatal) return;
              const httpStatus = data.response?.code ?? 0;

              if (
                data.type === Hls.ErrorTypes.MEDIA_ERROR &&
                hlsRef.current === hls &&
                mediaRecoveryAttempts < 2
              ) {
                mediaRecoveryAttempts += 1;
                hls.recoverMediaError();
                return;
              }
              if (
                data.type === Hls.ErrorTypes.NETWORK_ERROR &&
                hlsRef.current === hls &&
                (httpStatus === 0 || httpStatus === 404) &&
                networkRecoveryAttempts < 1
              ) {
                networkRecoveryAttempts += 1;
                const decision = streamMonitorRef.current.registerFailure(currentCh, httpStatus);
                setStatusNote(decision.health.recoveryNote || 'Reconnexion automatique au flux…');
                hls.startLoad();
                return;
              }
              if (httpStatus === 403 || httpStatus === 404 || httpStatus === 0) {
                streamMonitorRef.current.registerFailure(currentCh, httpStatus);
              }
              if (backupHuhuUrls.length > 0) {
                const nextBackup = backupHuhuUrls.shift()!;
                setStatusNote('Basculement sur portail miroir…');
                hls.destroy();
                startHls(nextBackup);
                return;
              }
              if (!triedRelayFallback && serverRelayUrl && targetUrl !== serverRelayUrl) {
                triedRelayFallback = true;
                setStatusNote('Basculement sur le relais sécurisé…');
                hls.destroy();
                startHls(serverRelayUrl);
                return;
              }
              if (!triedDirectHttpsBackup && directHttpsBackup && targetUrl !== directHttpsBackup) {
                triedDirectHttpsBackup = true;
                setStatusNote('Tentative de secours directe…');
                hls.destroy();
                startHls(directHttpsBackup);
                return;
              }
              if (
                !triedNativeFallback &&
                data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR
              ) {
                triedNativeFallback = true;
                hls.destroy();
                hlsRef.current = null;
                attachNativePlayback(targetUrl);
                return;
              }
              hls.destroy();
              handlePlaybackFailure(
                currentCh.isGeoBlocked && !activeVpnProxy
                  ? 'Cette chaîne est restreinte dans la région du serveur. Activez le VPN dans Paramètres pour tester un autre pays.'
                  : 'Ce flux est temporairement hors ligne ou indisponible.'
              );
            });

            hls.loadSource(targetUrl);
            hls.attachMedia(videoEl);
          };

          startHls(playUrl);
        } else {
          // Native HLS (Safari / Tizen / webOS) or MP4/TS direct
          attachNativePlayback(playUrl);
        }
      } catch (err) {
        if (cancelled) return;
        if (activeMirrorIndex + 1 < mirrors.length) {
          setActiveMirrorIndex((idx) => idx + 1);
          return;
        }
        if (currentCh.sources?.youtube?.[0] && toYouTubeEmbedUrl(currentCh.sources.youtube[0])) {
          setLoadingStream(false);
          setForceYoutubeFallback(true);
          return;
        }
        setLoadingStream(false);
        setStreamError(
          err instanceof Error ? err.message : 'Impossible de charger ce flux en direct.'
        );
      }
    };

    void resolveAndPlay();

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [effectiveChannelId, youtubeEmbed, activeMirrorIndex, activeVpnProxy, isDeviceVpn, reloadNonce]);

  if (!channel && !match) return null;

  const modalTitle = match
    ? `${match.homeTeam} vs ${match.awayTeam}${effectiveChannel ? ` · ${effectiveChannel.name}` : ''}`
    : effectiveChannel?.name || 'Diffusion Directe';

  const modalSubtitle = match
    ? `${match.league}${match.statusDetail ? ` · ${match.statusDetail}` : ''}`
    : [
        effectiveChannel?.country
          ? `${flagEmoji(effectiveChannel.country)} ${countryName || effectiveChannel.country.toUpperCase()}`
          : null,
        effectiveChannel?.spokenLangLabel ||
          (effectiveChannel?.languages?.[0] ? languageLabel(effectiveChannel.languages[0]) : null),
        effectiveChannel?.portalName || effectiveChannel?.groupLabel,
      ]
        .filter(Boolean)
        .join(' · ') || 'Chaîne TV en direct';

  const vpnButtonLabel =
    vpnSettings?.enabled && vpnSettings.mode === 'country_relay' && vpnSettings.activeRelay
      ? `${flagEmoji(vpnSettings.activeRelay.countryCode)} VPN · ${vpnSettings.activeRelay.countryName}`
      : vpnSettings?.enabled && vpnSettings.mode === 'custom_proxy' && vpnSettings.activeRelay
        ? `${flagEmoji(vpnSettings.activeRelay.countryCode)} Proxy · ${vpnSettings.activeRelay.exitIp}`
        : isDeviceVpn
          ? '🛡️ VPN Appareil'
          : 'VPN (Inactif)';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={modalTitle}
    >
      <div
        ref={containerRef}
        className="relative w-full max-w-5xl max-h-[95vh] bg-[#0c121e] border border-white/15 rounded-2xl overflow-hidden flex flex-col shadow-2xl"
      >
        {/* BARRE DE CONTRÔLE SUPÉRIEURE */}
        <div className="flex items-center justify-between bg-white/[0.04] border-b border-white/10 px-3 sm:px-4 py-2.5 gap-2 flex-wrap">
          <div className="min-w-0 flex items-center gap-2.5 flex-1">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-white truncate">{modalTitle}</h3>
              <p className="text-[11px] text-cyan-300 font-mono truncate">{modalSubtitle}</p>
            </div>
          </div>

          {/* Contrôles droite : VPN, Zapping juste avant Plein écran, Plein écran, Fermer */}
          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
            {onOpenVpnSettings && (
              <button
                type="button"
                onClick={onOpenVpnSettings}
                className={`min-h-9 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  activeVpnProxy
                    ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/25'
                    : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                }`}
                title="Configurer et activer manuellement le VPN par pays"
              >
                {activeVpnProxy ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <Shield className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
                <span>{vpnButtonLabel}</span>
              </button>
            )}

            {/* BOUTONS DE DÉFILEMENT DES CHAÎNES JUSTE AVANT PLEIN ÉCRAN */}
            {canZap && (
              <div
                className="flex items-center bg-[#111722] border border-white/15 rounded-lg overflow-hidden"
                aria-label="Défilement des chaînes"
              >
                <button
                  type="button"
                  onClick={() => handleZap(-1)}
                  className="min-h-9 px-2.5 flex items-center gap-1 text-xs font-bold text-slate-100 hover:bg-cyan-400 hover:text-[#0A0E14] transition-colors"
                  title="Chaîne précédente (Ch-)"
                >
                  <ChevronLeft className="w-4 h-4 shrink-0" />
                  <span>Préc.</span>
                </button>
                <span className="px-2 text-[11px] font-mono-tabular text-cyan-300 border-x border-white/10 whitespace-nowrap">
                  {currentPlaylistIndex + 1}/{effectivePlaylist.length}
                </span>
                <button
                  type="button"
                  onClick={() => handleZap(1)}
                  className="min-h-9 px-2.5 flex items-center gap-1 text-xs font-bold text-slate-100 hover:bg-cyan-400 hover:text-[#0A0E14] transition-colors"
                  title="Chaîne suivante (Ch+)"
                >
                  <span>Suiv.</span>
                  <ChevronRight className="w-4 h-4 shrink-0" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              className="min-h-9 px-3 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] text-xs font-bold transition-colors flex items-center gap-1.5 whitespace-nowrap"
              title="Plein écran"
            >
              {isFullscreen ? (
                <Minimize2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{isFullscreen ? 'Quitter' : 'Plein écran'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer le lecteur"
              className="w-9 h-9 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 hover:text-white flex items-center justify-center transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* ZONE VIDÉO PRINCIPALE */}
        <div className="relative w-full aspect-video bg-black flex items-center justify-center overflow-hidden">
          {youtubeEmbed ? (
            <iframe
              src={youtubeEmbed}
              title={modalTitle}
              className="w-full h-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
            />
          ) : effectiveChannel ? (
            <>
              <video
                ref={videoRef}
                controls
                autoPlay
                playsInline
                className="w-full h-full object-contain bg-black"
              />

              {needsUserClick && !loadingStream && !streamError && (
                <button
                  type="button"
                  onClick={() => {
                    setNeedsUserClick(false);
                    videoRef.current?.play().catch(() => {});
                  }}
                  className="absolute z-10 px-5 py-3 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] font-bold text-sm flex items-center gap-2 shadow-2xl"
                >
                  <Play className="w-5 h-5 fill-current" />
                  <span>Démarrer la lecture</span>
                </button>
              )}

              {loadingStream && !streamError && (
                <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2.5 px-4 text-center pointer-events-none">
                  <Loader2 className="w-8 h-8 animate-spin text-cyan-400" />
                  <p className="text-sm font-semibold text-white">
                    Chargement de {effectiveChannel.name}…
                  </p>
                  {statusNote && (
                    <p className="text-xs text-cyan-300 font-mono">{statusNote}</p>
                  )}
                </div>
              )}

              {streamError && (
                <div className="absolute inset-0 bg-[#0A0E14]/95 flex flex-col items-center justify-center gap-3 px-6 text-center">
                  <AlertTriangle className="w-9 h-9 text-amber-400" />
                  <p className="text-sm font-bold text-white max-w-md">{streamError}</p>
                  <div className="flex items-center gap-2 flex-wrap justify-center">
                    <button
                      type="button"
                      onClick={() => {
                        if (effectiveChannel) failedIdsRef.current.delete(effectiveChannel.nanoid);
                        setForceYoutubeFallback(false);
                        setActiveMirrorIndex(0);
                        setReloadNonce((n) => n + 1);
                      }}
                      className="min-h-10 px-4 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Réessayer
                    </button>
                    {activeVpnProxy && onDisableVpn && (
                      <button
                        type="button"
                        onClick={onDisableVpn}
                        className="min-h-10 px-4 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/50 text-xs font-bold text-rose-200 flex items-center gap-1.5"
                      >
                        <Power className="w-3.5 h-3.5" />
                        Couper le VPN & lire normalement
                      </button>
                    )}
                    {onOpenVpnSettings && (
                      <button
                        type="button"
                        onClick={onOpenVpnSettings}
                        className="min-h-10 px-4 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#0A0E14] text-xs font-bold flex items-center gap-1.5"
                      >
                        <Shield className="w-3.5 h-3.5" />
                        {activeVpnProxy ? 'Changer pays VPN' : 'Activer VPN par pays'}
                      </button>
                    )}
                    {canZap && (
                      <button
                        type="button"
                        onClick={() => handleZap(1)}
                        className="min-h-10 px-4 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] text-xs font-bold flex items-center gap-1.5"
                      >
                        <span>Chaîne suivante</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="p-6 text-center space-y-3 max-w-md">
              <Tv className="w-10 h-10 text-cyan-400 mx-auto" />
              <p className="text-sm font-bold text-white">
                Aucune chaîne TV directe associée automatiquement à ce match.
              </p>
              <p className="text-xs text-slate-400">
                Utilisez la recherche YouTube ci-dessous ou ouvrez la Zone Chaînes Foot (2 000+) pour lancer une chaîne sportive.
              </p>
            </div>
          )}

          {effectiveChannel && !streamError && statusNote && !loadingStream && (
            <div className="pointer-events-none absolute top-3 left-3 bg-black/70 backdrop-blur border border-white/10 px-2.5 py-1 rounded text-[11px] font-mono text-slate-200 flex items-center gap-1.5">
              <Volume2 className="w-3 h-3 text-cyan-400 shrink-0" />
              <span>{statusNote}</span>
              {streamMirrors.length > 1 && (
                <span className="text-cyan-300">
                  · Flux {activeMirrorIndex + 1}/{streamMirrors.length}
                </span>
              )}
            </div>
          )}
        </div>

        {/* BARRE INFÉRIEURE : MIROIRS / DIFFUSEURS DU MATCH / YOUTUBE / ZAPPING MOBILE */}
        <div className="bg-white/[0.02] border-t border-white/10 px-4 py-3 space-y-2.5 overflow-y-auto max-h-56">
          <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              {streamMirrors.length > 1 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-slate-400 font-semibold flex items-center gap-1">
                    <Radio className="w-3.5 h-3.5 text-cyan-400" />
                    Flux secours :
                  </span>
                  {streamMirrors.map((_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setActiveMirrorIndex(idx)}
                      className={`px-2.5 py-1 rounded-md font-mono text-[11px] font-bold transition-colors ${
                        idx === activeMirrorIndex
                          ? 'bg-cyan-400 text-[#0A0E14]'
                          : 'bg-[#111722] text-slate-300 border border-white/10 hover:bg-white/10'
                      }`}
                    >
                      Serveur {idx + 1}
                    </button>
                  ))}
                </div>
              )}

              {resolvedUrl && (
                <a
                  href={resolvedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-300"
                >
                  <ExternalLink className="w-3 h-3 text-cyan-400" />
                  Ouvrir le flux
                </a>
              )}
            </div>

            {canZap && (
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <span>Zapping rapide :</span>
                <button
                  type="button"
                  onClick={() => handleZap(-1)}
                  className="px-2 py-1 rounded bg-[#111722] border border-white/10 text-slate-200 hover:text-cyan-300"
                >
                  ◀ Préc.
                </button>
                <span className="font-mono-tabular text-cyan-300 font-bold">
                  {currentPlaylistIndex + 1}/{effectivePlaylist.length}
                </span>
                <button
                  type="button"
                  onClick={() => handleZap(1)}
                  className="px-2 py-1 rounded bg-[#111722] border border-white/10 text-slate-200 hover:text-cyan-300"
                >
                  Suiv. ▶
                </button>
              </div>
            )}
          </div>

          {match && matchVerifiedChannels.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-white/5">
              <span className="text-[11px] text-slate-400 font-semibold mr-1">
                Chaînes détectées :
              </span>
              {matchVerifiedChannels.map((ch) => {
                const active = effectiveChannel?.nanoid === ch.nanoid;
                return (
                  <button
                    key={ch.nanoid}
                    type="button"
                    onClick={() => onSelectChannel(ch)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-cyan-400 text-[#0A0E14]'
                        : 'bg-[#111722] text-slate-200 border border-white/10 hover:bg-white/10'
                    }`}
                  >
                    {ch.country ? `${flagEmoji(ch.country)} ` : ''}
                    {ch.name}
                  </button>
                );
              })}
            </div>
          )}

          {match && (
            <div className="space-y-2 pt-1 border-t border-white/5">
              <MatchVideoSearch match={match} />
              <div className="flex items-center gap-2 flex-wrap text-[11px]">
                <span className="text-slate-500">Portails externes :</span>
                {STREAM_PORTALS.map((p) => (
                  <a
                    key={p.id}
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#111722] border border-white/10 text-cyan-300 hover:bg-white/10"
                  >
                    <span>{p.name}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
