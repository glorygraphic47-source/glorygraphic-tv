import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Gauge,
  ListVideo,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  Power,
  Radio,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Tv,
  X,
} from 'lucide-react';
import { ChannelLogo } from '@/src/components/ChannelLogo';
import { MatchVideoSearch } from '@/src/components/MatchVideoSearch';
import {
  findSameBroadcastReplacement,
  getChannelsForMatch,
  normalizeChannelName,
} from '@/src/services/channelMatcher';
import {
  flagEmoji,
  languageLabel,
  normalizeSearchText,
  type FamelackChannel,
} from '@/src/services/famelackApi';
import { createStreamHealthMonitor } from '@/src/services/fluidityAgent';
import { fetchHuhuChannels, resolveHuhuStream } from '@/src/services/huhuApi';
import { STREAM_PORTALS } from '@/src/services/matchAgent';
import {
  buildHlsProxyUrl,
  getActiveVpnProxyUrl,
  type VpnSettings,
} from '@/src/services/vpnApi';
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

const SIDEBAR_PAGE_SIZE = 40;

function pickEcoLevelIndex(levels: Array<{ height?: number; bitrate?: number }>): number {
  if (!levels || levels.length <= 1) return -1;
  let bestIdx = 0;
  let bestScore = -1;
  levels.forEach((lvl, idx) => {
    const h = lvl.height ?? 0;
    const br = lvl.bitrate ?? 0;
    if ((h > 0 && h <= 576) || (h === 0 && br > 0 && br <= 1_400_000)) {
      const score = h > 0 ? h : br;
      if (score >= bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }
  });
  return bestIdx;
}

function toYouTubeEmbedUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.hostname.includes('youtu.be')) {
      const id = u.pathname.replace('/', '');
      return id
        ? `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0`
        : null;
    }
    if (u.hostname.includes('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v) {
        return `https://www.youtube-nocookie.com/embed/${v}?autoplay=1&playsinline=1&rel=0`;
      }
      if (u.pathname.startsWith('/embed/')) {
        return `https://www.youtube-nocookie.com${u.pathname}?autoplay=1&playsinline=1&rel=0`;
      }
      if (u.pathname.startsWith('/live/')) {
        const id = u.pathname.replace('/live/', '').split('/')[0];
        return id
          ? `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0`
          : null;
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
  const activeItemRef = useRef<HTMLButtonElement>(null);
  const failedIdsRef = useRef<Set<string>>(new Set());
  const triedHuhuRescueIdsRef = useRef<Set<string>>(new Set());
  const streamMonitorRef = useRef(createStreamHealthMonitor());

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showFsDrawer, setShowFsDrawer] = useState(false);
  const [sidebarQuery, setSidebarQuery] = useState('');
  const [sidebarLimit, setSidebarLimit] = useState(SIDEBAR_PAGE_SIZE);

  const [loadingStream, setLoadingStream] = useState(false);
  const [needsUserClick, setNeedsUserClick] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [activeMirrorIndex, setActiveMirrorIndex] = useState(0);
  const [statusNote, setStatusNote] = useState<string>('');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [forceYoutubeFallback, setForceYoutubeFallback] = useState(false);
  const [hlsLevels, setHlsLevels] = useState<Array<{ index: number; label: string }>>([]);
  const [selectedHlsLevel, setSelectedHlsLevel] = useState<number>(-1);
  const [hlsModeLabel, setHlsModeLabel] = useState<string>('');
  const [ecoDataMode, setEcoDataMode] = useState(true);
  const ecoDataModeRef = useRef(ecoDataMode);
  ecoDataModeRef.current = ecoDataMode;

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

  // Effective zapping playlist (always populated so sidebar YouTube/Vavoo list works everywhere)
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

  // Sidebar search & Smart TV-friendly windowing
  const normalizedSidebarQuery = useMemo(
    () => normalizeSearchText(sidebarQuery),
    [sidebarQuery]
  );

  const filteredPlaylist = useMemo(() => {
    if (!normalizedSidebarQuery) return effectivePlaylist;
    return effectivePlaylist.filter(
      (c) =>
        normalizeSearchText(c.name).includes(normalizedSidebarQuery) ||
        normalizeSearchText(c.groupLabel ?? '').includes(normalizedSidebarQuery) ||
        normalizeSearchText(c.spokenLangLabel ?? '').includes(normalizedSidebarQuery)
    );
  }, [effectivePlaylist, normalizedSidebarQuery]);

  // Ensure active channel stays visible in sidebar slice
  useEffect(() => {
    if (currentPlaylistIndex >= sidebarLimit) {
      setSidebarLimit(currentPlaylistIndex + 40);
    }
  }, [currentPlaylistIndex, sidebarLimit]);

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: 'nearest' });
  }, [effectiveChannel?.nanoid, showFsDrawer]);

  // Reset sidebar search when playlist root changes or modal closes
  useEffect(() => {
    if (!channel && !match) {
      setSidebarQuery('');
      setSidebarLimit(SIDEBAR_PAGE_SIZE);
      setShowFsDrawer(false);
    }
  }, [channel, match]);

  // Keep latest non-stream-keyed props in refs so background updates NEVER tear down active video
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

  const selectChannelFromUi = useCallback((nextChannel: FamelackChannel) => {
    setActiveMirrorIndex(0);
    setForceYoutubeFallback(false);
    setStreamError(null);
    setNeedsUserClick(false);
    onSelectChannelRef.current(nextChannel);
  }, []);

  const handleZap = useCallback(
    (delta: -1 | 1) => {
      if (!canZap) return;
      const len = effectivePlaylist.length;
      const nextIdx = (currentPlaylistIndex + delta + len) % len;
      const nextChannel = effectivePlaylist[nextIdx];
      if (nextChannel) {
        selectChannelFromUi(nextChannel);
      }
    },
    [canZap, effectivePlaylist, currentPlaylistIndex, selectChannelFromUi]
  );

  // Fullscreen tracking
  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      if (!fs) setShowFsDrawer(false);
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
      const targetTag = (e.target as HTMLElement | null)?.tagName;
      if (targetTag === 'INPUT' || targetTag === 'SELECT') return;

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

  // Candidate mirrors for effectiveChannel
  // Note: NEVER override a Huhu/Vavoo portal channel with an old ephemeral cached activeSourceUrl from startup probes!
  const streamMirrors = useMemo(() => {
    if (!effectiveChannel) return [];
    const list: Array<{ type: 'huhu' | 'stream'; url: string }> = [];
    const seen = new Set<string>();
    const addMirror = (type: 'huhu' | 'stream', url?: string) => {
      if (!url || seen.has(url)) return;
      seen.add(url);
      list.push({ type, url });
    };

    const preferredActive = channelHealthRef.current[effectiveChannel.nanoid]?.activeSourceUrl;
    if (
      preferredActive &&
      /^https?:\/\//i.test(preferredActive) &&
      !/\/sunshine\/|:8008\//i.test(preferredActive) &&
      !effectiveChannel.huhuPlayUrl
    ) {
      const isHuhuUrl = /https?:\/\/(?:huhu|kool|oha|www2?\.vavoo)\.to\/live\/play\//i.test(
        preferredActive
      );
      addMirror(isHuhuUrl ? 'huhu' : 'stream', preferredActive);
    }

    if (effectiveChannel.huhuPlayUrl) {
      addMirror('huhu', effectiveChannel.huhuPlayUrl);
    }
    (effectiveChannel.backupHuhuPlayUrls ?? []).forEach((u) => {
      addMirror('huhu', u);
    });
    (effectiveChannel.sources?.streams ?? []).forEach((u) => {
      addMirror('stream', u);
    });
    return list;
  }, [effectiveChannel]);

  const streamMirrorsRef = useRef(streamMirrors);
  streamMirrorsRef.current = streamMirrors;

  const youtubeEmbed = useMemo(() => {
    if (streamMirrors.length > 0 && !forceYoutubeFallback) return null;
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
    setHlsLevels([]);
    setSelectedHlsLevel(-1);
    setHlsModeLabel('');
  }, [effectiveChannelId]);

  // Playback lifecycle: strictly keyed on primitive identifiers so background updates never interrupt video
  useEffect(() => {
    const resetVideoElement = () => {
      const v = videoRef.current;
      if (!v) return;
      v.onloadedmetadata = null;
      v.oncanplay = null;
      v.onplaying = null;
      v.onerror = null;
      v.pause();
      v.removeAttribute('src');
      try {
        v.load();
      } catch {
        // Ignore load errors on older TV WebViews
      }
    };

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    resetVideoElement();

    setResolvedUrl(null);
    setStreamError(null);
    setNeedsUserClick(false);
    setStatusNote('');
    setHlsLevels([]);
    setSelectedHlsLevel(-1);
    setHlsModeLabel('');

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

    const handlePlaybackFailure = async (reason: string) => {
      if (cancelled) return;
      if (activeMirrorIndex + 1 < mirrors.length) {
        setActiveMirrorIndex((idx) => idx + 1);
        return;
      }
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

      const brokenNorm = normalizeChannelName(currentCh.name);
      if (brokenNorm && !triedHuhuRescueIdsRef.current.has(currentCh.nanoid)) {
        triedHuhuRescueIdsRef.current.add(currentCh.nanoid);
        setStatusNote('Recherche d’un flux miroir actif…');
        try {
          const { channels: candidates } = await fetchHuhuChannels({ search: brokenNorm });
          if (cancelled) return;
          const exactRescue = candidates.find(
            (c) =>
              c.nanoid !== currentCh.nanoid &&
              !failedIdsRef.current.has(c.nanoid) &&
              Boolean(c.huhuPlayUrl || c.sources.streams?.length) &&
              normalizeChannelName(c.name) === brokenNorm
          );
          const looseTokens = brokenNorm.split(' ').filter((t) => t.length >= 2);
          const looseRescue =
            exactRescue ??
            candidates.find((c) => {
              if (
                c.nanoid === currentCh.nanoid ||
                failedIdsRef.current.has(c.nanoid) ||
                !(c.huhuPlayUrl || c.sources.streams?.length)
              ) {
                return false;
              }
              const candNorm = normalizeChannelName(c.name);
              return looseTokens.length > 0 && looseTokens.every((t) => candNorm.includes(t));
            });
          if (looseRescue) {
            onSelectChannelRef.current(looseRescue);
            return;
          }
        } catch {
          // Ignore network errors from dynamic rescue lookup
        }
        if (cancelled) return;
      }

      setLoadingStream(false);
      setStreamError(reason);
    };

    const resolveAndPlay = async () => {
      setLoadingStream(true);
      try {
        let playUrl = '';
        let resolvedFormat = 'hls';
        let backupHuhuUrls: string[] = [];
        const serverRelayUrl =
          mirror.type === 'stream' ? buildHlsProxyUrl(mirror.url, activeVpnProxy) : '';
        const directHttpsBackup =
          !activeVpnProxy && mirror.type === 'stream' && /^https:\/\//i.test(mirror.url)
            ? mirror.url
            : '';

        if (mirror.type === 'huhu') {
          setStatusNote(
            activeVpnProxy ? `Tunnel VPN actif : ${vpnRelayLabelRef.current}` : ''
          );
          const res = await resolveHuhuStream(mirror.url, activeVpnProxy);
          if (cancelled) return;
          playUrl = res.proxyUrl;
          resolvedFormat = res.format || 'hls';
          backupHuhuUrls = res.backupProxyUrls ?? [];
        } else if (activeVpnProxy) {
          playUrl = buildHlsProxyUrl(mirror.url, activeVpnProxy);
          setStatusNote(`Tunnel VPN actif : ${vpnRelayLabelRef.current}`);
        } else if (isDeviceVpn) {
          playUrl = mirror.url;
          setStatusNote('VPN Appareil actif');
        } else {
          playUrl = serverRelayUrl;
          setStatusNote('');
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

        let triedDirectNative = false;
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
          videoEl.onplaying = () => {
            if (cancelled) return;
            setLoadingStream(false);
            setNeedsUserClick(false);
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
            if (
              !triedDirectNative &&
              directHttpsBackup &&
              videoEl.src !== new URL(directHttpsBackup, window.location.href).href
            ) {
              triedDirectNative = true;
              setStatusNote('Tentative de secours directe…');
              videoEl.src = directHttpsBackup;
              return;
            }
            void handlePlaybackFailure('Lecture impossible sur ce flux.');
          };
        };

        const isExplicitDirectMedia =
          /\.(mp4|webm|ogg|mp3|aac|ts)(\?|$)/i.test(mirror.url) ||
          (mirror.type === 'huhu' && resolvedFormat !== 'hls' && resolvedFormat !== 'm3u8');
        const isHlsTarget =
          !isExplicitDirectMedia &&
          (/\.m3u8?(\?|$)/i.test(mirror.url) ||
            /\/(hls|live|manifest|playlist)\b|\.isml/i.test(mirror.url) ||
            playUrl.includes('/api/hls-proxy') ||
            mirror.type === 'huhu');

        const canPlayNativeHls = Boolean(
          videoEl.canPlayType('application/vnd.apple.mpegurl') ||
            videoEl.canPlayType('application/x-mpegURL')
        );

        if (isHlsTarget && Hls.isSupported()) {
          let triedRelayFallback = playUrl === serverRelayUrl;
          let triedDirectHttpsBackup = false;
          let triedNativeFallback = false;

          const startHls = (targetUrl: string) => {
            if (hlsRef.current) {
              hlsRef.current.destroy();
              hlsRef.current = null;
            }
            const ecoActive = ecoDataModeRef.current;
            const hls = new Hls({
              enableWorker: false, // Smart TV / Opera Tablet compatibility
              lowLatencyMode: false,
              capLevelToPlayerSize: true,
              abrEwmaDefaultEstimate: ecoActive ? 550_000 : 1_800_000,
              abrMaxWithRealBitrate: true,
              startFragPrefetch: false,
              backBufferLength: ecoActive ? 4 : 10,
              maxBufferLength: ecoActive ? 8 : 16,
              maxMaxBufferLength: ecoActive ? 14 : 26,
              maxBufferSize: (ecoActive ? 12 : 28) * 1000 * 1000,
              maxBufferHole: 0.5,
              nudgeMaxRetry: 4,
              manifestLoadingTimeOut: 9000,
              manifestLoadingMaxRetry: 1,
              levelLoadingTimeOut: 12000,
              levelLoadingMaxRetry: 2,
              fragLoadingTimeOut: 16000,
              fragLoadingMaxRetry: 2,
            });
            hlsRef.current = hls;

            let mediaRecoveryAttempts = 0;
            let networkRecoveryAttempts = 0;

            videoEl.onplaying = () => {
              if (cancelled) return;
              setLoadingStream(false);
              setNeedsUserClick(false);
            };

            hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
              if (cancelled) return;
              const rawLevels = data?.levels ?? [];
              const levels = rawLevels.map((lvl, idx) => ({
                index: idx,
                label: lvl.height
                  ? `${lvl.height}p`
                  : lvl.bitrate
                    ? `${Math.round(lvl.bitrate / 1000)}k`
                    : `Flux ${idx + 1}`,
              }));
              setHlsLevels(levels);
              if (ecoDataModeRef.current && rawLevels.length > 1) {
                const capIdx = pickEcoLevelIndex(rawLevels);
                hls.autoLevelCapping = capIdx;
                hls.currentLevel = capIdx;
                setSelectedHlsLevel(capIdx);
              } else {
                hls.autoLevelCapping = -1;
                setSelectedHlsLevel(-1);
              }
              setHlsModeLabel(
                ecoDataModeRef.current
                  ? 'Éco Data'
                  : levels.length > 1
                    ? 'HLS HD Auto'
                    : 'HLS'
              );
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
                (data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR || canPlayNativeHls)
              ) {
                triedNativeFallback = true;
                hls.destroy();
                hlsRef.current = null;
                setHlsModeLabel(canPlayNativeHls ? 'HLS Natif' : '');
                attachNativePlayback(targetUrl);
                return;
              }
              hls.destroy();
              void handlePlaybackFailure(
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
          setHlsModeLabel(isHlsTarget && canPlayNativeHls ? 'HLS Natif' : isHlsTarget ? 'HLS' : '');
          attachNativePlayback(playUrl);
        }
      } catch (err) {
        if (cancelled) return;
        void handlePlaybackFailure(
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
      resetVideoElement();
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
          ? 'VPN Appareil'
          : 'VPN (Inactif)';

  const visibleSidebarChannels = filteredPlaylist.slice(0, sidebarLimit);

  const renderChannelRow = (item: FamelackChannel) => {
    const isActive = effectiveChannel?.nanoid === item.nanoid;
    const h = channelHealth[item.nanoid];
    return (
      <button
        key={item.nanoid}
        ref={isActive ? activeItemRef : undefined}
        type="button"
        onClick={() => selectChannelFromUi(item)}
        className={`block w-full text-left rounded-lg p-2 border transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 ${
          isActive
            ? 'bg-cyan-400/15 border-cyan-400/65 text-white'
            : 'bg-[#111827] hover:bg-[#172135] border-white/10 text-slate-200'
        }`}
      >
        <div className="flex items-center gap-2.5 w-full min-w-0">
          <ChannelLogo
            name={item.name}
            country={item.country}
            logo={item.logo}
            category={item.footCategory}
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs sm:text-[13px] font-bold truncate leading-snug text-white">
              {item.name}
            </p>
            <p className="text-[11px] text-slate-400 truncate mt-0.5">
              {item.spokenLangLabel ||
                (item.country ? item.country.toUpperCase() : item.groupLabel || 'Direct')}
              {item.portalName ? ` · ${item.portalName}` : ''}
              {h?.status === 'fluide' ? ' · Fluide' : h?.status === 'hors_ligne' ? ' · Hors ligne' : ''}
            </p>
          </div>
          {isActive ? (
            <span className="px-2 py-0.5 rounded bg-cyan-400 text-[#0A0E14] text-[10px] font-extrabold shrink-0">
              En direct
            </span>
          ) : (
            <Play className="w-4 h-4 text-cyan-300/75 shrink-0" strokeWidth={2.2} />
          )}
        </div>
      </button>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/95 flex items-stretch sm:items-center justify-center p-0 sm:p-2 lg:p-3"
      role="dialog"
      aria-modal="true"
      aria-label={modalTitle}
    >
      <div
        ref={containerRef}
        className={`relative w-full bg-[#090d16] overflow-hidden flex flex-col shadow-2xl ${
          isFullscreen
            ? 'h-screen max-h-screen max-w-none rounded-none border-0'
            : 'max-w-[1400px] h-full sm:h-[95vh] max-h-full sm:border sm:border-white/15 sm:rounded-xl'
        }`}
      >
        {/* EN-TÊTE COMPACT (masqué en plein écran pour libérer 100% de la surface vidéo) */}
        {!isFullscreen && (
          <div className="shrink-0 flex items-center justify-between bg-white/[0.04] border-b border-white/10 px-3 sm:px-4 py-2 gap-2 flex-wrap">
            <div className="min-w-0 flex items-center gap-2.5 flex-1">
              {effectiveChannel ? (
                <ChannelLogo
                  name={effectiveChannel.name}
                  country={effectiveChannel.country}
                  logo={effectiveChannel.logo}
                  category={effectiveChannel.footCategory}
                />
              ) : (
                <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <h3 className="text-sm sm:text-base font-extrabold text-white truncate">
                  {modalTitle}
                </h3>
                <p className="text-[11px] sm:text-xs text-cyan-300 font-mono truncate">
                  {modalSubtitle}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap shrink-0">
              {onOpenVpnSettings && (
                <button
                  type="button"
                  onClick={onOpenVpnSettings}
                  className={`min-h-9 px-2.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                    activeVpnProxy
                      ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/25'
                      : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                  }`}
                  title="Configurer et activer manuellement le VPN par pays"
                >
                  <span className="flex items-center gap-1.5">
                    {activeVpnProxy ? (
                      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={2.2} />
                    ) : (
                      <Shield className="w-4 h-4 text-slate-300 shrink-0" strokeWidth={2.2} />
                    )}
                    <span>{vpnButtonLabel}</span>
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className="min-h-9 px-3 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] text-xs font-bold transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-white"
                title="Grand format / Plein écran"
              >
                <span className="flex items-center gap-1.5">
                  <Maximize2 className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                  <span>Plein écran</span>
                </span>
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Fermer le lecteur"
                className="w-9 h-9 rounded-lg bg-white/5 hover:bg-white/15 text-slate-200 hover:text-white transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400"
              >
                <span className="flex items-center justify-center w-full h-full">
                  <X className="w-4 h-4" strokeWidth={2.2} />
                </span>
              </button>
            </div>
          </div>
        )}

        {/* CORPS SPLIT STYLE YOUTUBE / HUHU.TO / VAVOO : LECTEUR À GAUCHE + LISTE DES CHAÎNES À DROITE */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* COLONNE GAUCHE : LECTEUR VIDÉO + BARRE D'INFOS/SERVEURS EN DESSOUS */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#060910]">
            {/* ZONE VIDÉO PRINCIPALE (avec barre Préc./Suiv. persistante en fondu, active aussi en Plein écran) */}
            <div className="relative flex-1 min-h-[210px] sm:min-h-[300px] bg-black flex items-center justify-center overflow-hidden">
              {youtubeEmbed ? (
                <iframe
                  src={youtubeEmbed}
                  title={modalTitle}
                  className="w-full h-full border-0"
                  referrerPolicy="strict-origin-when-cross-origin"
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
                    preload="metadata"
                    x-webkit-airplay="allow"
                    className="w-full h-full object-contain bg-black"
                  />

                  {needsUserClick && !loadingStream && !streamError && (
                    <button
                      type="button"
                      onClick={() => {
                        setNeedsUserClick(false);
                        videoRef.current?.play().catch(() => {});
                      }}
                      className="absolute z-20 px-5 py-3 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] font-bold text-sm shadow-2xl"
                    >
                      <span className="flex items-center gap-2">
                        <Play className="w-5 h-5 fill-current shrink-0" />
                        <span>Démarrer la lecture</span>
                      </span>
                    </button>
                  )}

                  {loadingStream && !streamError && (
                    <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2.5 px-4 text-center pointer-events-none z-10">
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
                    <div className="absolute inset-0 z-20 bg-[#0A0E14]/95 flex flex-col items-center justify-center gap-3 px-6 text-center">
                      <AlertTriangle className="w-9 h-9 text-amber-400" />
                      <p className="text-sm font-bold text-white max-w-md">{streamError}</p>
                      <div className="flex items-center gap-2 flex-wrap justify-center">
                        <button
                          type="button"
                          onClick={() => {
                            if (effectiveChannel) {
                              failedIdsRef.current.delete(effectiveChannel.nanoid);
                              triedHuhuRescueIdsRef.current.delete(effectiveChannel.nanoid);
                            }
                            setForceYoutubeFallback(false);
                            setActiveMirrorIndex(0);
                            setReloadNonce((n) => n + 1);
                          }}
                          className="min-h-10 px-4 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-white"
                        >
                          <span className="flex items-center gap-1.5">
                            <RefreshCw className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                            <span>Réessayer</span>
                          </span>
                        </button>
                        {activeVpnProxy && onDisableVpn && (
                          <button
                            type="button"
                            onClick={onDisableVpn}
                            className="min-h-10 px-4 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/50 text-xs font-bold text-rose-200"
                          >
                            <span className="flex items-center gap-1.5">
                              <Power className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                              <span>Couper le VPN & lire normalement</span>
                            </span>
                          </button>
                        )}
                        {onOpenVpnSettings && (
                          <button
                            type="button"
                            onClick={onOpenVpnSettings}
                            className="min-h-10 px-4 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#0A0E14] text-xs font-bold"
                          >
                            <span className="flex items-center gap-1.5">
                              <Shield className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                              <span>{activeVpnProxy ? 'Changer pays VPN' : 'Activer VPN par pays'}</span>
                            </span>
                          </button>
                        )}
                        {canZap && (
                          <button
                            type="button"
                            onClick={() => handleZap(1)}
                            className="min-h-10 px-4 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] text-xs font-bold"
                          >
                            <span className="flex items-center gap-1.5">
                              <span>Chaîne suivante</span>
                              <ChevronRight className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                            </span>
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
                    Utilisez la recherche YouTube ci-dessous ou ouvrez la palette TV & Sport pour lancer une chaîne sportive.
                  </p>
                </div>
              )}

              {/* BARRE PERSISTANTE EN FONDU PRÉC./SUIV. (TOUJOURS DISPONIBLE MÊME EN PLEIN ÉCRAN / GRAND FORMAT) */}
              {(canZap || isFullscreen) && (
                <div
                  className="absolute top-2.5 sm:top-3 left-1/2 -translate-x-1/2 z-30 max-w-[96%] bg-black/70 hover:bg-black/90 focus-within:bg-black/90 opacity-75 hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150 border border-white/20 rounded-xl px-1.5 py-1 shadow-xl"
                  aria-label="Barre de zapping rapide en plein écran"
                >
                  <div className="flex items-center gap-1 sm:gap-1.5">
                    {canZap && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleZap(-1)}
                          className="min-h-8 px-2.5 rounded-lg bg-white/10 hover:bg-cyan-400 text-white hover:text-[#0A0E14] text-xs font-bold transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-400"
                          title="Chaîne précédente (Ch-)"
                        >
                          <span className="flex items-center gap-1">
                            <ChevronLeft className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                            <span>Préc.</span>
                          </span>
                        </button>

                        <span className="px-2 text-[11px] font-mono-tabular text-cyan-200 font-semibold truncate max-w-[140px] sm:max-w-[240px]">
                          {currentPlaylistIndex + 1}/{effectivePlaylist.length}
                          {effectiveChannel ? ` · ${effectiveChannel.name}` : ''}
                        </span>

                        <button
                          type="button"
                          onClick={() => handleZap(1)}
                          className="min-h-8 px-2.5 rounded-lg bg-white/10 hover:bg-cyan-400 text-white hover:text-[#0A0E14] text-xs font-bold transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-400"
                          title="Chaîne suivante (Ch+)"
                        >
                          <span className="flex items-center gap-1">
                            <span>Suiv.</span>
                            <ChevronRight className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                          </span>
                        </button>
                      </>
                    )}

                    {isFullscreen && effectivePlaylist.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowFsDrawer((v) => !v)}
                        className={`min-h-8 px-2.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                          showFsDrawer
                            ? 'bg-cyan-400 text-[#0A0E14]'
                            : 'bg-white/10 hover:bg-white/20 text-white'
                        }`}
                        title="Afficher / masquer la liste des chaînes en plein écran"
                      >
                        <span className="flex items-center gap-1">
                          <ListVideo className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                          <span className="hidden sm:inline">Chaînes</span>
                        </span>
                      </button>
                    )}

                    {isFullscreen && (
                      <button
                        type="button"
                        onClick={() => void toggleFullscreen()}
                        className="min-h-8 px-2.5 rounded-lg bg-white/10 hover:bg-rose-500 text-white text-xs font-bold transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-white"
                        title="Quitter le plein écran"
                      >
                        <span className="flex items-center gap-1">
                          <Minimize2 className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                          <span className="hidden sm:inline">Réduire</span>
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* TIROIR FLOTTANT DE CHAÎNES EN PLEIN ÉCRAN (si ouvert via bouton "Chaînes") */}
              {isFullscreen && showFsDrawer && effectivePlaylist.length > 0 && (
                <div className="absolute top-0 right-0 bottom-0 z-30 w-80 max-w-[85vw] bg-[#090d16]/95 border-l border-white/15 flex flex-col">
                  <div className="p-2.5 border-b border-white/10 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white truncate">
                      Chaînes ({filteredPlaylist.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowFsDrawer(false)}
                      className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white shrink-0"
                      aria-label="Fermer la liste"
                    >
                      <span className="flex items-center justify-center w-full h-full">
                        <X className="w-4 h-4" strokeWidth={2.2} />
                      </span>
                    </button>
                  </div>
                  <div className="p-2 border-b border-white/10">
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={2.2} />
                      <input
                        type="search"
                        value={sidebarQuery}
                        onChange={(e) => setSidebarQuery(e.target.value)}
                        placeholder="Filtrer…"
                        className="w-full min-h-9 bg-[#111827] border border-white/15 rounded-lg pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-cyan-400/70"
                      />
                    </div>
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto scroll-fluid-y p-2 space-y-1.5">
                    {visibleSidebarChannels.map(renderChannelRow)}
                    {filteredPlaylist.length > sidebarLimit && (
                      <button
                        type="button"
                        onClick={() => setSidebarLimit((n) => n + SIDEBAR_PAGE_SIZE)}
                        className="w-full min-h-9 rounded-lg bg-[#111827] hover:bg-white/10 border border-white/10 text-xs font-bold text-cyan-300"
                      >
                        Afficher plus ({filteredPlaylist.length - sidebarLimit})
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* BARRE INFÉRIEURE SOUS LA VIDÉO (Qualité HLS, Flux secours, Matchs) */}
            {!isFullscreen && (
              <div className="shrink-0 bg-[#0b101b] border-t border-white/10 px-3 sm:px-4 py-2.5 space-y-2 overflow-y-auto scroll-fluid-y max-h-44">
                <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        const nextEco = !ecoDataMode;
                        setEcoDataMode(nextEco);
                        const hls = hlsRef.current;
                        if (hls) {
                          if (nextEco && hls.levels.length > 1) {
                            const capIdx = pickEcoLevelIndex(hls.levels);
                            hls.autoLevelCapping = capIdx;
                            hls.currentLevel = capIdx;
                            setSelectedHlsLevel(capIdx);
                            setHlsModeLabel('Éco Data');
                          } else {
                            hls.autoLevelCapping = -1;
                            hls.currentLevel = -1;
                            setSelectedHlsLevel(-1);
                            setHlsModeLabel(hls.levels.length > 1 ? 'HLS HD Auto' : 'HLS');
                          }
                        }
                      }}
                      className={`px-2.5 py-1 rounded-md border text-[11px] font-bold transition-colors whitespace-nowrap ${
                        ecoDataMode
                          ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/30'
                          : 'bg-[#111722] border-white/15 text-slate-300 hover:bg-white/10'
                      }`}
                      title="Réduire la consommation de données et éviter les blocages TV/Mobile"
                    >
                      <span className="flex items-center gap-1.5">
                        <Gauge className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                        <span>{ecoDataMode ? 'Éco Data : Actif' : 'HD Auto'}</span>
                      </span>
                    </button>

                    {hlsModeLabel && hlsLevels.length > 1 && (
                      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/5 border border-white/15 text-slate-200 font-mono text-[11px] font-semibold">
                        <span>Qualité :</span>
                        <select
                          aria-label="Qualité HLS"
                          value={selectedHlsLevel}
                          onChange={(e) => {
                            const lvl = Number(e.target.value);
                            setSelectedHlsLevel(lvl);
                            if (hlsRef.current) {
                              if (lvl === -1 && ecoDataMode) {
                                const capIdx = pickEcoLevelIndex(hlsRef.current.levels);
                                hlsRef.current.autoLevelCapping = capIdx;
                                hlsRef.current.currentLevel = capIdx;
                              } else {
                                hlsRef.current.autoLevelCapping = -1;
                                hlsRef.current.currentLevel = lvl;
                              }
                            }
                          }}
                          className="bg-[#0A0E14] text-cyan-200 border border-white/20 rounded px-1.5 py-0.5 text-[11px] outline-none cursor-pointer"
                        >
                          <option value={-1}>Auto</option>
                          {hlsLevels.map((lvl) => (
                            <option key={lvl.index} value={lvl.index}>
                              {lvl.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {streamMirrors.length > 1 && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-slate-400 font-semibold flex items-center gap-1">
                          <Radio className="w-4 h-4 text-cyan-400 shrink-0" strokeWidth={2.2} />
                          <span>Flux secours :</span>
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
                        <ExternalLink className="w-4 h-4 text-cyan-400 shrink-0" strokeWidth={2.2} />
                        <span>Ouvrir le flux</span>
                      </a>
                    )}
                  </div>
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
                          onClick={() => selectChannelFromUi(ch)}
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
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* COLONNE DROITE : LISTE LATÉRALE DES CHAÎNES (DESIGN YOUTUBE / HUHU.TO / VAVOO) */}
          {!isFullscreen && effectivePlaylist.length > 0 && (
            <aside
              aria-label="Liste des chaînes disponibles"
              className="w-full lg:w-[340px] xl:w-[380px] shrink-0 border-t lg:border-t-0 lg:border-l border-white/10 bg-[#0b111d] flex flex-col min-h-[200px] max-h-[38vh] lg:min-h-0 lg:max-h-none"
            >
              <div className="shrink-0 p-2.5 sm:p-3 border-b border-white/10 space-y-2 bg-[#0e1525]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ListVideo className="w-4 h-4 text-cyan-400 shrink-0" strokeWidth={2.2} />
                    <span className="text-xs sm:text-sm font-bold text-white truncate">
                      Chaînes du bouquet
                    </span>
                  </div>
                  <span className="text-[11px] font-mono-tabular text-cyan-300 font-semibold shrink-0">
                    {filteredPlaylist.length.toLocaleString('fr-FR')}
                  </span>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={2.2} />
                  <input
                    type="search"
                    value={sidebarQuery}
                    onChange={(e) => {
                      setSidebarQuery(e.target.value);
                      setSidebarLimit(SIDEBAR_PAGE_SIZE);
                    }}
                    placeholder="Rechercher dans la liste…"
                    aria-label="Rechercher une chaîne dans le lecteur"
                    className="w-full min-h-9 bg-[#111827] border border-white/15 focus:border-cyan-400/70 rounded-lg pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 outline-none"
                  />
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto scroll-fluid-y p-2 space-y-1.5">
                {visibleSidebarChannels.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-6">
                    Aucune chaîne ne correspond à « {sidebarQuery} ».
                  </p>
                ) : (
                  visibleSidebarChannels.map(renderChannelRow)
                )}

                {filteredPlaylist.length > sidebarLimit && (
                  <button
                    type="button"
                    onClick={() => setSidebarLimit((n) => n + SIDEBAR_PAGE_SIZE)}
                    className="w-full min-h-9 rounded-lg bg-[#111827] hover:bg-white/10 border border-white/15 text-xs font-bold text-cyan-300 transition-colors"
                  >
                    Afficher plus ({(filteredPlaylist.length - sidebarLimit).toLocaleString('fr-FR')} restantes)
                  </button>
                )}
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
