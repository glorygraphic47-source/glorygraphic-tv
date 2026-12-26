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
  Volume2,
  X,
} from 'lucide-react';
import { ChannelLogo } from '@/src/components/ChannelLogo';
import {
  findSameBroadcastReplacement,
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
import {
  buildHlsProxyUrl,
  getActiveVpnProxyUrl,
  type VpnSettings,
} from '@/src/services/vpnApi';
import type { ChannelHealth } from '@/src/types/tv';

interface LiveStreamModalProps {
  channel: FamelackChannel | null;
  playlist?: FamelackChannel[];
  sportsChannels: FamelackChannel[];
  allChannels: FamelackChannel[];
  channelHealth: Record<string, ChannelHealth>;
  onUpdateHealth?: (results: ChannelHealth[]) => void;
  countryName?: string;
  vpnSettings?: VpnSettings;
  onOpenVpnSettings?: () => void;
  onDisableVpn?: () => void;
  onRotateVpnRelay?: () => Promise<boolean>;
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
  sportsChannels,
  allChannels,
  channelHealth,
  onUpdateHealth,
  countryName,
  vpnSettings,
  onOpenVpnSettings,
  onDisableVpn,
  onRotateVpnRelay,
  onSelectChannel,
  onClose,
}: LiveStreamModalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const activeItemRef = useRef<HTMLButtonElement>(null);
  const failedIdsRef = useRef<Set<string>>(new Set());
  const triedHuhuRescueIdsRef = useRef<Set<string>>(new Set());
  const vpnRotationAttemptsRef = useRef(0);
  const vpnCloudBypassRef = useRef(false);
  const streamMonitorRef = useRef(createStreamHealthMonitor());
  const silentSwitchRef = useRef(false);
  const prewarmedMirrorsRef = useRef<
    Map<
      string,
      {
        resolvedAt: number;
        playUrl: string;
        format: string;
        backupProxyUrls: string[];
      }
    >
  >(new Map());

  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const isFullscreen = nativeFullscreen || pseudoFullscreen;
  const [showFsControls, setShowFsControls] = useState(true);
  const [showFsDrawer, setShowFsDrawer] = useState(false);
  const fsHideTimerRef = useRef<number | undefined>(undefined);
  const userPausedRef = useRef(false);
  const [sidebarQuery, setSidebarQuery] = useState('');
  const [sidebarLimit, setSidebarLimit] = useState(SIDEBAR_PAGE_SIZE);

  const [loadingStream, setLoadingStream] = useState(false);
  const [needsUserClick, setNeedsUserClick] = useState(false);
  const [mutedAutoplayNotice, setMutedAutoplayNotice] = useState(false);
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

  const activeVpnProxy = getActiveVpnProxyUrl(vpnSettings);
  const isDeviceVpn = Boolean(vpnSettings?.enabled && vpnSettings.mode === 'device_vpn');

  const effectiveChannel = channel;

  // Playlist de zapping fluide (chaîne actuelle + bouquet actif)
  const effectivePlaylist = useMemo(() => {
    if (playlist && playlist.length > 0) return playlist;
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
  }, [playlist, effectiveChannel, sportsChannels, allChannels]);

  const currentPlaylistIndex = useMemo(() => {
    if (!effectiveChannel || effectivePlaylist.length === 0) return -1;
    return effectivePlaylist.findIndex((c) => c.nanoid === effectiveChannel.nanoid);
  }, [effectiveChannel, effectivePlaylist]);

  const canZap = effectivePlaylist.length > 1 && currentPlaylistIndex >= 0;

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

  useEffect(() => {
    if (currentPlaylistIndex >= sidebarLimit) {
      setSidebarLimit(currentPlaylistIndex + 40);
    }
  }, [currentPlaylistIndex, sidebarLimit]);

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: 'nearest' });
  }, [effectiveChannel?.nanoid, showFsDrawer]);

  useEffect(() => {
    if (!channel) {
      setSidebarQuery('');
      setSidebarLimit(SIDEBAR_PAGE_SIZE);
      setShowFsDrawer(false);
      setPseudoFullscreen(false);
    }
  }, [channel]);

  const allChannelsRef = useRef(allChannels);
  const channelHealthRef = useRef(channelHealth);
  const onUpdateHealthRef = useRef(onUpdateHealth);
  const onSelectChannelRef = useRef(onSelectChannel);
  const onRotateVpnRelayRef = useRef(onRotateVpnRelay);
  const effectiveChannelRef = useRef(effectiveChannel);
  const vpnRelayLabelRef = useRef(
    vpnSettings?.activeRelay
      ? `${vpnSettings.activeRelay.countryName} · ${vpnSettings.activeRelay.exitIp}`
      : 'Proxy VPN'
  );

  allChannelsRef.current = allChannels;
  channelHealthRef.current = channelHealth;
  onUpdateHealthRef.current = onUpdateHealth;
  onSelectChannelRef.current = onSelectChannel;
  onRotateVpnRelayRef.current = onRotateVpnRelay;
  effectiveChannelRef.current = effectiveChannel;
  vpnRelayLabelRef.current = vpnSettings?.activeRelay
    ? `${vpnSettings.activeRelay.countryName} · ${vpnSettings.activeRelay.exitIp}`
    : 'Proxy VPN';

  const selectChannelFromUi = useCallback((nextChannel: FamelackChannel) => {
    silentSwitchRef.current = false;
    vpnCloudBypassRef.current = false;
    setActiveMirrorIndex(0);
    setForceYoutubeFallback(false);
    setStreamError(null);
    setNeedsUserClick(false);
    setMutedAutoplayNotice(false);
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

  const revealFsControls = useCallback(() => {
    setShowFsControls(true);
    if (fsHideTimerRef.current) {
      window.clearTimeout(fsHideTimerRef.current);
    }
    if (isFullscreen && !showFsDrawer) {
      fsHideTimerRef.current = window.setTimeout(() => {
        setShowFsControls(false);
      }, 3500);
    }
  }, [isFullscreen, showFsDrawer]);

  useEffect(() => {
    if (isFullscreen) {
      revealFsControls();
    } else {
      if (fsHideTimerRef.current) window.clearTimeout(fsHideTimerRef.current);
      setShowFsControls(true);
    }
    return () => {
      if (fsHideTimerRef.current) window.clearTimeout(fsHideTimerRef.current);
    };
  }, [isFullscreen, showFsDrawer, revealFsControls]);

  useEffect(() => {
    const onFsChange = () => {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        mozFullScreenElement?: Element | null;
        msFullscreenElement?: Element | null;
      };
      const fsEl =
        document.fullscreenElement ||
        doc.webkitFullscreenElement ||
        doc.mozFullScreenElement ||
        doc.msFullscreenElement ||
        null;
      const fs = Boolean(fsEl);
      setNativeFullscreen(fs);
      if (fs) {
        setPseudoFullscreen(false);
      } else {
        setShowFsDrawer(false);
      }

      // Stabilise l'image et évite les micro-gels / écrans verts lors du redimensionnement plein écran
      window.requestAnimationFrame(() => {
        const v = videoRef.current;
        if (!v) return;
        if (!userPausedRef.current && v.paused && v.readyState >= 2) {
          void v.play().catch(() => {});
        }
      });
    };

    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    document.addEventListener('mozfullscreenchange', onFsChange);
    document.addEventListener('MSFullscreenChange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      document.removeEventListener('mozfullscreenchange', onFsChange);
      document.removeEventListener('MSFullscreenChange', onFsChange);
    };
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      mozFullScreenElement?: Element | null;
      msFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
      mozCancelFullScreen?: () => Promise<void> | void;
      msExitFullscreen?: () => Promise<void> | void;
    };
    const host = containerRef.current as (HTMLDivElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
      mozRequestFullScreen?: () => Promise<void> | void;
      msRequestFullscreen?: () => Promise<void> | void;
    }) | null;
    const vid = videoRef.current as (HTMLVideoElement & {
      webkitEnterFullscreen?: () => void;
    }) | null;

    const currentFsEl =
      document.fullscreenElement ||
      doc.webkitFullscreenElement ||
      doc.mozFullScreenElement ||
      doc.msFullscreenElement ||
      null;

    try {
      if (currentFsEl) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
        else if (doc.mozCancelFullScreen) await doc.mozCancelFullScreen();
        else if (doc.msExitFullscreen) await doc.msExitFullscreen();
        setPseudoFullscreen(false);
        return;
      }

      if (pseudoFullscreen) {
        setPseudoFullscreen(false);
        return;
      }

      if (host?.requestFullscreen) {
        await host.requestFullscreen();
      } else if (host?.webkitRequestFullscreen) {
        await host.webkitRequestFullscreen();
      } else if (host?.mozRequestFullScreen) {
        await host.mozRequestFullScreen();
      } else if (host?.msRequestFullscreen) {
        await host.msRequestFullscreen();
      } else if (vid?.webkitEnterFullscreen) {
        vid.webkitEnterFullscreen();
      } else {
        setPseudoFullscreen(true);
      }
    } catch {
      // Repli plein écran CSS propre si le WebView TV bloque l'API Fullscreen
      setPseudoFullscreen((prev) => !prev);
    }
  }, [pseudoFullscreen]);

  useEffect(() => {
    if (!channel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const targetTag = (e.target as HTMLElement | null)?.tagName;
      if (targetTag === 'INPUT' || targetTag === 'SELECT') return;

      if (isFullscreen) {
        const wasHidden = !showFsControls && !showFsDrawer;
        revealFsControls();
        if (
          wasHidden &&
          (e.key.startsWith('Arrow') ||
            e.key === 'Up' ||
            e.key === 'Down' ||
            e.key === 'Left' ||
            e.key === 'Right' ||
            e.key === 'Enter' ||
            e.key === 'Select' ||
            e.key === 'DPadCenter')
        ) {
          window.requestAnimationFrame(() => {
            const firstBtn = containerRef.current?.querySelector<HTMLButtonElement>(
              '[aria-label="Barre de zapping rapide en plein écran"] button:not([disabled])'
            );
            firstBtn?.focus({ preventScroll: true });
          });
        }
      }

      if (
        e.key === 'Escape' ||
        e.key === 'GoBack' ||
        e.key === 'XF86Back' ||
        e.key === 'BrowserBack'
      ) {
        e.preventDefault();
        if (isFullscreen && showFsDrawer) {
          setShowFsDrawer(false);
        } else if (document.fullscreenElement) {
          void document.exitFullscreen?.();
        } else if (pseudoFullscreen) {
          setPseudoFullscreen(false);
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
  }, [
    channel,
    canZap,
    handleZap,
    onClose,
    isFullscreen,
    pseudoFullscreen,
    showFsControls,
    showFsDrawer,
    revealFsControls,
  ]);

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

  const effectiveChannelId = effectiveChannel?.nanoid ?? '';
  useEffect(() => {
    if (effectiveChannelId) {
      streamMonitorRef.current.reset(effectiveChannelId);
    }
    silentSwitchRef.current = false;
    vpnRotationAttemptsRef.current = 0;
    vpnCloudBypassRef.current = false;
    setActiveMirrorIndex(0);
    setForceYoutubeFallback(false);
    setStreamError(null);
    setNeedsUserClick(false);
    setMutedAutoplayNotice(false);
    setHlsLevels([]);
    setSelectedHlsLevel(-1);
    setHlsModeLabel('');
  }, [effectiveChannelId, activeVpnProxy, isDeviceVpn]);

  // Agent silencieux de pré-chargement et maintien des fréquences de secours en arrière-plan
  // (mis en pause quand le VPN actif est prioritaire pour préserver le tunnel VPN).
  useEffect(() => {
    if (!effectiveChannelId || youtubeEmbed || activeVpnProxy) return;
    const mirrors = streamMirrorsRef.current;
    if (mirrors.length === 0) return;

    const controller = new AbortController();

    const prewarmFrequencies = async () => {
      if (controller.signal.aborted || document.hidden) return;
      const vpnKey = activeVpnProxy || 'direct';
      const now = Date.now();

      // 1. Pré-résolution / sondage silencieux des fréquences miroirs de secours (jusqu'à 3)
      const alternateIndices = mirrors
        .map((_, idx) => idx)
        .filter((idx) => idx !== activeMirrorIndex)
        .slice(0, 3);

      for (const idx of alternateIndices) {
        if (controller.signal.aborted) return;
        const m = mirrors[idx];
        const cacheKey = `${effectiveChannelId}::${idx}::${vpnKey}`;
        const existing = prewarmedMirrorsRef.current.get(cacheKey);
        if (existing && now - existing.resolvedAt < 65_000) continue;

        try {
          if (m.type === 'huhu') {
            const res = await resolveHuhuStream(m.url, undefined);
            if (!controller.signal.aborted && res.proxyUrl) {
              prewarmedMirrorsRef.current.set(cacheKey, {
                resolvedAt: Date.now(),
                playUrl: res.proxyUrl,
                format: res.format || 'hls',
                backupProxyUrls: res.backupProxyUrls ?? [],
              });
            }
          } else {
            const relayUrl = buildHlsProxyUrl(m.url, undefined);
            const probeRes = await fetch(relayUrl, {
              method: 'HEAD',
              signal: controller.signal,
            });
            if (!controller.signal.aborted && probeRes.ok) {
              prewarmedMirrorsRef.current.set(cacheKey, {
                resolvedAt: Date.now(),
                playUrl: relayUrl,
                format: 'hls',
                backupProxyUrls: [],
              });
            }
          }
        } catch {
          // Pré-chargement silencieux en arrière-plan
        }
      }

      // 2. Maintien silencieux d'un jeton frais pour la fréquence active (si Huhu/Kool/Oha/Vavoo)
      const activeMirror = mirrors[activeMirrorIndex];
      if (!controller.signal.aborted && activeMirror?.type === 'huhu') {
        const refreshKey = `${effectiveChannelId}::refresh::${activeMirrorIndex}::${vpnKey}`;
        const existingRefresh = prewarmedMirrorsRef.current.get(refreshKey);
        if (!existingRefresh || Date.now() - existingRefresh.resolvedAt >= 70_000) {
          try {
            const fresh = await resolveHuhuStream(activeMirror.url, undefined);
            if (!controller.signal.aborted && fresh.proxyUrl) {
              prewarmedMirrorsRef.current.set(refreshKey, {
                resolvedAt: Date.now(),
                playUrl: fresh.proxyUrl,
                format: fresh.format || 'hls',
                backupProxyUrls: fresh.backupProxyUrls ?? [],
              });
            }
          } catch {
            // Maintien silencieux en arrière-plan
          }
        }
      }

      // Nettoyage léger du cache en mémoire
      if (prewarmedMirrorsRef.current.size > 48) {
        const firstKey = prewarmedMirrorsRef.current.keys().next().value;
        if (firstKey) prewarmedMirrorsRef.current.delete(firstKey);
      }
    };

    const initialTimer = window.setTimeout(() => {
      void prewarmFrequencies();
    }, 2200);

    const intervalTimer = window.setInterval(() => {
      void prewarmFrequencies();
    }, 75_000);

    return () => {
      controller.abort();
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalTimer);
    };
  }, [effectiveChannelId, youtubeEmbed, activeMirrorIndex, activeVpnProxy]);

  // Cycle de lecture continue + surveillance anti-gel (Watchdog + Basculement miroir automatique)
  useEffect(() => {
    let stallWatchdogTimer: number | undefined;

    const resetVideoElement = () => {
      const v = videoRef.current;
      if (!v) return;
      v.onloadedmetadata = null;
      v.oncanplay = null;
      v.onplaying = null;
      v.onpause = null;
      v.ontimeupdate = null;
      v.onwaiting = null;
      v.onstalled = null;
      v.onerror = null;
      userPausedRef.current = false;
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
    setMutedAutoplayNotice(false);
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
    const startedAt = Date.now();
    let lastProgressTime = Date.now();
    let lastObservedVideoTime = -1;
    let lastCorruptedFrames = 0;
    let softStallRecoveries = 0;
    let frameCorruptionRecoveries = 0;

    const markLiveFluid = () => {
      onUpdateHealthRef.current?.([
        {
          id: currentCh.nanoid,
          status: 'fluide',
          latencyMs: Math.min(2000, Date.now() - startedAt),
          checkedAt: Date.now(),
          httpCode: 200,
          usedMirror: activeMirrorIndex > 0,
        },
      ]);
    };

    const effectiveVpnProxy = vpnCloudBypassRef.current ? undefined : activeVpnProxy;

    const handlePlaybackFailure = async (reason: string) => {
      if (cancelled) return;
      if (activeMirrorIndex + 1 < mirrors.length) {
        silentSwitchRef.current = true;
        setActiveMirrorIndex((idx) => idx + 1);
        return;
      }
      if (effectiveVpnProxy) {
        if (
          vpnSettings?.mode === 'country_relay' &&
          vpnRotationAttemptsRef.current < 2 &&
          onRotateVpnRelayRef.current
        ) {
          vpnRotationAttemptsRef.current += 1;
          setStatusNote('Agent VPN : basculement automatique vers un relais de secours…');
          const rotated = await onRotateVpnRelayRef.current();
          if (cancelled) return;
          if (rotated) {
            silentSwitchRef.current = false;
            setActiveMirrorIndex(0);
            return;
          }
        }
        // Si les relais proxy gratuits bloquent ce flux/port (ex : port :8008 ou CDN), bascule proprement via le relais régional
        if (!vpnCloudBypassRef.current) {
          vpnCloudBypassRef.current = true;
          silentSwitchRef.current = true;
          setActiveMirrorIndex(0);
          setReloadNonce((n) => n + 1);
          return;
        }
        setLoadingStream(false);
        setStreamError(
          'Les relais VPN testés pour ce pays ne répondent pas sur ce flux. Changez de pays dans les paramètres VPN ou coupez le VPN.'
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
        null
      );
      if (replacement) {
        silentSwitchRef.current = true;
        onSelectChannelRef.current(replacement);
        return;
      }

      const brokenNorm = normalizeChannelName(currentCh.name);
      if (brokenNorm && !triedHuhuRescueIdsRef.current.has(currentCh.nanoid)) {
        triedHuhuRescueIdsRef.current.add(currentCh.nanoid);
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
            silentSwitchRef.current = true;
            onSelectChannelRef.current(looseRescue);
            return;
          }
        } catch {
          // Ignore network errors from dynamic rescue lookup
        }
        if (cancelled) return;
      }

      onUpdateHealthRef.current?.([
        {
          id: currentCh.nanoid,
          status: 'hors_ligne',
          latencyMs: null,
          checkedAt: Date.now(),
          httpCode: 0,
          recoveryNote: reason,
        },
      ]);
      setLoadingStream(false);
      setStreamError(reason);
    };

    const resolveAndPlay = async () => {
      const isSilentBackgroundSwitch = silentSwitchRef.current;
      silentSwitchRef.current = false;
      if (!isSilentBackgroundSwitch) {
        setLoadingStream(true);
      }
      try {
        let playUrl = '';
        let resolvedFormat = 'hls';
        let backupHuhuUrls: string[] = [];
        let tokenRefreshUsed = false;

        const vpnCountryCode = vpnSettings?.activeRelay?.countryCode;
        const vpnKey = effectiveVpnProxy || 'direct';
        const prewarmKey = `${currentCh.nanoid}::${activeMirrorIndex}::${vpnKey}`;
        const prewarmed = !effectiveVpnProxy ? prewarmedMirrorsRef.current.get(prewarmKey) : undefined;
        const hasFreshPrewarm = Boolean(
          prewarmed && Date.now() - prewarmed.resolvedAt < 110_000
        );

        const serverRelayUrl =
          mirror.type === 'stream'
            ? buildHlsProxyUrl(mirror.url, effectiveVpnProxy, vpnCountryCode)
            : '';
        const directHttpsBackup =
          !effectiveVpnProxy && mirror.type === 'stream' && /^https:\/\//i.test(mirror.url)
            ? mirror.url
            : '';

        if (mirror.type === 'huhu') {
          setStatusNote(
            effectiveVpnProxy
              ? `Tunnel VPN actif : ${vpnRelayLabelRef.current}`
              : isDeviceVpn
                ? 'VPN Appareil actif'
                : ''
          );
          if (hasFreshPrewarm && prewarmed) {
            prewarmedMirrorsRef.current.delete(prewarmKey);
            playUrl = prewarmed.playUrl;
            resolvedFormat = prewarmed.format || 'hls';
            backupHuhuUrls = [...prewarmed.backupProxyUrls];
          } else {
            const res = await resolveHuhuStream(mirror.url, effectiveVpnProxy);
            if (cancelled) return;
            playUrl = res.proxyUrl;
            resolvedFormat = res.format || 'hls';
            backupHuhuUrls = res.backupProxyUrls ?? [];
          }
          if (vpnCountryCode && effectiveVpnProxy) {
            if (!playUrl.includes('vpnCountry=')) {
              playUrl = `${playUrl}&vpnCountry=${encodeURIComponent(vpnCountryCode)}`;
            }
            backupHuhuUrls = backupHuhuUrls.map((u) =>
              u.includes('vpnCountry=') ? u : `${u}&vpnCountry=${encodeURIComponent(vpnCountryCode)}`
            );
          }
        } else if (effectiveVpnProxy) {
          playUrl = buildHlsProxyUrl(mirror.url, effectiveVpnProxy, vpnCountryCode);
          setStatusNote(`Tunnel VPN actif : ${vpnRelayLabelRef.current}`);
        } else if (isDeviceVpn) {
          const isHttpMixedContent =
            window.location.protocol === 'https:' && /^http:\/\//i.test(mirror.url);
          playUrl = isHttpMixedContent ? serverRelayUrl : mirror.url;
          setStatusNote('VPN Appareil actif');
        } else {
          playUrl = hasFreshPrewarm && prewarmed ? prewarmed.playUrl : serverRelayUrl;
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
          let playPromise: Promise<void> | undefined;
          try {
            playPromise = videoEl.play();
          } catch {
            if (!cancelled) setNeedsUserClick(true);
            return;
          }
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch((err: unknown) => {
              if (cancelled) return;
              const errName = err instanceof Error ? err.name : '';
              if (errName === 'NotAllowedError' || errName === 'AbortError') {
                // Sur mobile / Safari / Smart TV : tente en muet d'abord pour éviter l'écran noir bloqué
                videoEl.muted = true;
                try {
                  const mutedPromise = videoEl.play();
                  if (mutedPromise && typeof mutedPromise.then === 'function') {
                    mutedPromise
                      .then(() => {
                        if (!cancelled) setMutedAutoplayNotice(true);
                      })
                      .catch(() => {
                        if (!cancelled) setNeedsUserClick(true);
                      });
                  }
                } catch {
                  if (!cancelled) setNeedsUserClick(true);
                }
              }
            });
          }
        };

        videoEl.onpause = () => {
          if (!videoEl.ended && videoEl.readyState >= 2) {
            userPausedRef.current = true;
          }
        };

        videoEl.ontimeupdate = () => {
          if (videoEl.currentTime !== lastObservedVideoTime) {
            lastObservedVideoTime = videoEl.currentTime;
            lastProgressTime = Date.now();
            softStallRecoveries = 0;
          }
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
            userPausedRef.current = false;
            lastProgressTime = Date.now();
            softStallRecoveries = 0;
            setLoadingStream(false);
            setNeedsUserClick(false);
            setStatusNote('');
            markLiveFluid();
          };
          videoEl.onerror = async () => {
            if (cancelled) return;
            if (backupHuhuUrls.length > 0) {
              const nextBackup = backupHuhuUrls.shift()!;
              attachNativePlayback(nextBackup);
              return;
            }
            if (mirror.type === 'huhu' && !tokenRefreshUsed) {
              tokenRefreshUsed = true;
              const refreshKey = `${currentCh.nanoid}::refresh::${activeMirrorIndex}::direct`;
              const preRefreshed = !activeVpnProxy ? prewarmedMirrorsRef.current.get(refreshKey) : undefined;
              if (preRefreshed && Date.now() - preRefreshed.resolvedAt < 110_000) {
                prewarmedMirrorsRef.current.delete(refreshKey);
                backupHuhuUrls = [...preRefreshed.backupProxyUrls];
                attachNativePlayback(preRefreshed.playUrl);
                return;
              }
              try {
                const refreshed = await resolveHuhuStream(mirror.url, effectiveVpnProxy);
                if (cancelled) return;
                const withCountry = (u: string) =>
                  vpnCountryCode && effectiveVpnProxy && !u.includes('vpnCountry=')
                    ? `${u}&vpnCountry=${encodeURIComponent(vpnCountryCode)}`
                    : u;
                backupHuhuUrls = (refreshed.backupProxyUrls ?? []).map(withCountry);
                attachNativePlayback(withCountry(refreshed.proxyUrl));
                return;
              } catch {
                // Continue vers les replis suivants
              }
            }
            if (
              serverRelayUrl &&
              videoEl.src !== new URL(serverRelayUrl, window.location.origin).href
            ) {
              videoEl.src = serverRelayUrl;
              return;
            }
            if (
              !triedDirectNative &&
              directHttpsBackup &&
              videoEl.src !== new URL(directHttpsBackup, window.location.href).href
            ) {
              triedDirectNative = true;
              videoEl.src = directHttpsBackup;
              return;
            }
            void handlePlaybackFailure('Lecture impossible sur ce flux.');
          };

          if (!stallWatchdogTimer) {
            stallWatchdogTimer = window.setInterval(() => {
              if (cancelled) return;
              const v = videoRef.current;
              if (!v || v.paused || v.ended) {
                lastProgressTime = Date.now();
                return;
              }
              const stalledMs = Date.now() - lastProgressTime;
              if (stalledMs >= 8500 && v.readyState < 3) {
                lastProgressTime = Date.now();
                if (softStallRecoveries < 1) {
                  softStallRecoveries += 1;
                  try {
                    v.load();
                    attemptPlayVideo();
                  } catch {
                    // Ignore native reload error
                  }
                } else if (backupHuhuUrls.length > 0) {
                  softStallRecoveries = 0;
                  const nextBackup = backupHuhuUrls.shift()!;
                  attachNativePlayback(nextBackup);
                } else if (activeMirrorIndex + 1 < mirrors.length) {
                  softStallRecoveries = 0;
                  silentSwitchRef.current = true;
                  setActiveMirrorIndex((idx) => idx + 1);
                }
              }
            }, 2500);
          }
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
          let activeHlsUrl = playUrl;

          const startHls = (targetUrl: string) => {
            activeHlsUrl = targetUrl;
            if (hlsRef.current) {
              hlsRef.current.destroy();
              hlsRef.current = null;
            }
            const ecoActive = ecoDataModeRef.current;
            const hls = new Hls({
              enableWorker: false, // Compatibilité Smart TV / Opera Tablet sans crash worker
              lowLatencyMode: false,
              // CRITIQUE : ne pas changer de résolution lors du passage en plein écran (évite les carrés verts / perte de trames clés)
              capLevelToPlayerSize: false,
              abrEwmaDefaultEstimate: ecoActive ? 750_000 : 1_800_000,
              abrEwmaFastLive: 5.0,
              abrEwmaSlowLive: 12.0,
              abrMaxWithRealBitrate: true,
              startFragPrefetch: true,
              forceKeyFrameOnDiscontinuity: true,
              stretchShortVideoTrack: true,
              appendErrorMaxRetry: 5,
              highBufferWatchdogPeriod: 2,
              liveSyncDurationCount: 3,
              liveMaxLatencyDurationCount: 10,
              backBufferLength: ecoActive ? 6 : 12,
              maxBufferLength: ecoActive ? 16 : 28,
              maxMaxBufferLength: ecoActive ? 28 : 48,
              maxBufferSize: (ecoActive ? 20 : 40) * 1000 * 1000,
              maxBufferHole: 0.35,
              nudgeOffset: 0.1,
              nudgeMaxRetry: 10,
              manifestLoadingTimeOut: 10000,
              manifestLoadingMaxRetry: 3,
              manifestLoadingRetryDelay: 400,
              levelLoadingTimeOut: 12000,
              levelLoadingMaxRetry: 3,
              levelLoadingRetryDelay: 400,
              fragLoadingTimeOut: 18000,
              fragLoadingMaxRetry: 4,
              fragLoadingRetryDelay: 400,
            });
            hlsRef.current = hls;

            let mediaRecoveryAttempts = 0;
            let networkRecoveryAttempts = 0;
            let nonFatalCodecGlitches = 0;

            const switchToNextHealthyFallback = async (httpStatus: number, reason: string) => {
              if (cancelled) return;
              if (backupHuhuUrls.length > 0) {
                const nextBackup = backupHuhuUrls.shift()!;
                hls.destroy();
                startHls(nextBackup);
                return;
              }
              // Renouvelle automatiquement en arrière-plan le jeton Huhu/Vavoo s'il a expiré
              if (
                mirror.type === 'huhu' &&
                !tokenRefreshUsed &&
                (httpStatus === 403 || httpStatus === 404 || httpStatus === 410)
              ) {
                tokenRefreshUsed = true;
                const refreshKey = `${currentCh.nanoid}::refresh::${activeMirrorIndex}::direct`;
                const preRefreshed = !activeVpnProxy ? prewarmedMirrorsRef.current.get(refreshKey) : undefined;
                if (preRefreshed && Date.now() - preRefreshed.resolvedAt < 110_000) {
                  prewarmedMirrorsRef.current.delete(refreshKey);
                  backupHuhuUrls = [...preRefreshed.backupProxyUrls];
                  hls.destroy();
                  startHls(preRefreshed.playUrl);
                  return;
                }
                try {
                  const refreshed = await resolveHuhuStream(mirror.url, effectiveVpnProxy);
                  if (cancelled) return;
                  const withCountry = (u: string) =>
                    vpnCountryCode && effectiveVpnProxy && !u.includes('vpnCountry=')
                      ? `${u}&vpnCountry=${encodeURIComponent(vpnCountryCode)}`
                      : u;
                  backupHuhuUrls = (refreshed.backupProxyUrls ?? []).map(withCountry);
                  hls.destroy();
                  startHls(withCountry(refreshed.proxyUrl));
                  return;
                } catch {
                  // Continue vers les autres replis
                }
              }
              if (!triedRelayFallback && serverRelayUrl && targetUrl !== serverRelayUrl) {
                triedRelayFallback = true;
                hls.destroy();
                startHls(serverRelayUrl);
                return;
              }
              if (!triedDirectHttpsBackup && directHttpsBackup && targetUrl !== directHttpsBackup) {
                triedDirectHttpsBackup = true;
                hls.destroy();
                startHls(directHttpsBackup);
                return;
              }
              hls.destroy();
              void handlePlaybackFailure(reason);
            };

            videoEl.onplaying = () => {
              if (cancelled) return;
              userPausedRef.current = false;
              lastProgressTime = Date.now();
              softStallRecoveries = 0;
              nonFatalCodecGlitches = 0;
              setLoadingStream(false);
              setNeedsUserClick(false);
              setStatusNote('');
              markLiveFluid();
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
                hls.startLevel = capIdx;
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
              if (cancelled) return;

              // Détection précoce des erreurs de décodage TS/fMP4 (avant qu'elles ne produisent des carrés verts)
              if (!data.fatal) {
                if (
                  data.type === Hls.ErrorTypes.MEDIA_ERROR ||
                  data.details === Hls.ErrorDetails.BUFFER_APPEND_ERROR ||
                  data.details === Hls.ErrorDetails.FRAG_PARSING_ERROR
                ) {
                  nonFatalCodecGlitches += 1;
                  if (
                    nonFatalCodecGlitches >= 3 &&
                    hlsRef.current === hls &&
                    mediaRecoveryAttempts < 3
                  ) {
                    nonFatalCodecGlitches = 0;
                    mediaRecoveryAttempts += 1;
                    hls.recoverMediaError();
                  }
                }
                return;
              }

              const httpStatus = data.response?.code ?? 0;

              if (
                data.type === Hls.ErrorTypes.MEDIA_ERROR &&
                hlsRef.current === hls &&
                mediaRecoveryAttempts < 3
              ) {
                mediaRecoveryAttempts += 1;
                if (mediaRecoveryAttempts === 2 && canPlayNativeHls && !triedNativeFallback) {
                  triedNativeFallback = true;
                  hls.destroy();
                  hlsRef.current = null;
                  setHlsModeLabel('HLS Natif');
                  attachNativePlayback(targetUrl);
                  return;
                }
                hls.recoverMediaError();
                return;
              }
              if (
                data.type === Hls.ErrorTypes.NETWORK_ERROR &&
                hlsRef.current === hls &&
                (httpStatus === 0 || httpStatus === 404 || httpStatus >= 500) &&
                networkRecoveryAttempts < 2
              ) {
                networkRecoveryAttempts += 1;
                streamMonitorRef.current.registerFailure(currentCh, httpStatus);
                hls.startLoad();
                return;
              }
              if (httpStatus === 403 || httpStatus === 404 || httpStatus === 0) {
                streamMonitorRef.current.registerFailure(currentCh, httpStatus);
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

              void switchToNextHealthyFallback(
                httpStatus,
                currentCh.isGeoBlocked && !activeVpnProxy
                  ? 'Cette chaîne est restreinte dans la région du serveur. Activez le VPN dans Paramètres pour tester un autre pays.'
                  : 'Ce flux est temporairement hors ligne ou indisponible.'
              );
            });

            hls.loadSource(targetUrl);
            hls.attachMedia(videoEl);
          };

          // Watchdog silencieux anti-coupure & anti-carrés verts : détecte gels (> 7,5s) et frames corrompues
          stallWatchdogTimer = window.setInterval(() => {
            if (cancelled) return;
            const v = videoRef.current;
            const hls = hlsRef.current;
            if (!v || v.paused || v.ended) {
              lastProgressTime = Date.now();
              return;
            }

            // 1. Surveillance silencieuse des trames corrompues (écran vert / carrés verts YUV)
            if (typeof v.getVideoPlaybackQuality === 'function') {
              const q = v.getVideoPlaybackQuality();
              const corrupted = q?.corruptedVideoFrames ?? 0;
              if (corrupted - lastCorruptedFrames >= 6) {
                lastCorruptedFrames = corrupted;
                if (hls && frameCorruptionRecoveries < 2) {
                  frameCorruptionRecoveries += 1;
                  hls.recoverMediaError();
                  return;
                }
                if (canPlayNativeHls && hls) {
                  hls.destroy();
                  hlsRef.current = null;
                  setHlsModeLabel('HLS Natif');
                  attachNativePlayback(activeHlsUrl);
                  return;
                }
                if (backupHuhuUrls.length > 0 && hls) {
                  const nextBackup = backupHuhuUrls.shift()!;
                  hls.destroy();
                  startHls(nextBackup);
                  return;
                }
              } else {
                lastCorruptedFrames = corrupted;
              }
            }

            // 2. Surveillance silencieuse des gels et changement de fréquence automatique
            const stalledMs = Date.now() - lastProgressTime;
            if (stalledMs >= 7500 && v.readyState < 3) {
              if (softStallRecoveries < 1 && hls) {
                softStallRecoveries += 1;
                lastProgressTime = Date.now();
                if (typeof hls.liveSyncPosition === 'number' && Number.isFinite(hls.liveSyncPosition)) {
                  try {
                    v.currentTime = hls.liveSyncPosition;
                  } catch {
                    // Ignore seek errors on live edge
                  }
                }
                hls.startLoad();
                void v.play().catch(() => {});
              } else {
                lastProgressTime = Date.now();
                softStallRecoveries = 0;
                if (backupHuhuUrls.length > 0 && hls) {
                  const nextBackup = backupHuhuUrls.shift()!;
                  hls.destroy();
                  startHls(nextBackup);
                } else if (activeMirrorIndex + 1 < mirrors.length) {
                  silentSwitchRef.current = true;
                  setActiveMirrorIndex((idx) => idx + 1);
                }
              }
            }
          }, 2500);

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
      if (stallWatchdogTimer) window.clearInterval(stallWatchdogTimer);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      resetVideoElement();
    };
  }, [effectiveChannelId, youtubeEmbed, activeMirrorIndex, activeVpnProxy, isDeviceVpn, reloadNonce]);

  if (!channel) return null;

  const modalTitle = effectiveChannel?.name || 'Diffusion Directe';

  const modalSubtitle =
    [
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
        className={`block w-full min-w-0 overflow-hidden text-left rounded-lg p-2 border transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 ${
          isActive
            ? 'bg-cyan-400/15 border-cyan-400/65 text-white'
            : 'bg-[#111827] hover:bg-[#172135] border-white/10 text-slate-200'
        }`}
      >
        <div className="flex items-center gap-2.5 w-full min-w-0 overflow-hidden">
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
        onMouseMove={isFullscreen ? revealFsControls : undefined}
        onTouchStart={isFullscreen ? revealFsControls : undefined}
        className={`tv-fullscreen-host relative w-full flex flex-col ${
          isFullscreen
            ? 'fixed inset-0 z-[100] h-screen w-screen max-h-screen max-w-none bg-black rounded-none border-0 shadow-none overflow-visible'
            : 'bg-[#090d16] overflow-hidden shadow-2xl max-w-[1400px] h-full sm:h-[95vh] max-h-full sm:border sm:border-white/15 sm:rounded-xl'
        }`}
      >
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
                <Tv className="w-6 h-6 text-cyan-400 shrink-0" />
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

        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-black">
            <div
              className={`relative flex-1 min-h-[210px] sm:min-h-[300px] bg-black flex items-center justify-center ${
                isFullscreen ? 'overflow-visible' : 'overflow-hidden'
              }`}
            >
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
                    webkit-playsinline="true"
                    preload="auto"
                    x-webkit-airplay="allow"
                    className="tv-video-surface"
                  />

                  {mutedAutoplayNotice && !loadingStream && !streamError && (
                    <button
                      type="button"
                      onClick={() => {
                        if (videoRef.current) {
                          videoRef.current.muted = false;
                          void videoRef.current.play().catch(() => {});
                        }
                        setMutedAutoplayNotice(false);
                      }}
                      className="absolute bottom-14 right-3 z-20 px-3.5 py-2 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] font-bold text-xs shadow-xl"
                    >
                      <span className="flex items-center gap-1.5">
                        <Volume2 className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                        <span>Activer le son</span>
                      </span>
                    </button>
                  )}

                  {needsUserClick && !loadingStream && !streamError && (
                    <button
                      type="button"
                      onClick={() => {
                        setNeedsUserClick(false);
                        if (videoRef.current) {
                          videoRef.current.muted = false;
                          videoRef.current.play().catch(() => {});
                        }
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

                  {!loadingStream && statusNote && !streamError && (
                    <div className="absolute bottom-14 left-3 z-20 px-3 py-1.5 rounded-lg bg-black/80 border border-cyan-400/40 text-xs text-cyan-200 font-medium pointer-events-none">
                      {statusNote}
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
                            silentSwitchRef.current = false;
                            vpnRotationAttemptsRef.current = 0;
                            vpnCloudBypassRef.current = false;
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
              ) : null}

              {(canZap || isFullscreen) && (!isFullscreen || showFsControls || showFsDrawer) && (
                <div
                  className="absolute top-2.5 sm:top-3 left-1/2 -translate-x-1/2 z-30 max-w-[96%] bg-[#090d16] border border-white/25 rounded-xl px-1.5 py-1 shadow-xl"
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
                  <div className="flex-1 min-h-0 overflow-y-auto scroll-fluid-y scrollbar-thin-tv p-2 space-y-1.5">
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

            {!isFullscreen && (
              <div className="shrink-0 bg-[#0b101b] border-t border-white/10 px-3 sm:px-4 py-2.5 space-y-2 overflow-y-auto scroll-fluid-y scrollbar-thin-tv max-h-40">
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
                            hls.nextLevel = capIdx;
                            setSelectedHlsLevel(capIdx);
                            setHlsModeLabel('Éco Data');
                          } else {
                            hls.autoLevelCapping = -1;
                            hls.nextLevel = -1;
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
                                hlsRef.current.nextLevel = capIdx;
                              } else {
                                hlsRef.current.autoLevelCapping = -1;
                                hlsRef.current.nextLevel = lvl;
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
                            onClick={() => {
                              silentSwitchRef.current = false;
                              setActiveMirrorIndex(idx);
                            }}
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

                    <button
                      type="button"
                      onClick={() => {
                        silentSwitchRef.current = false;
                        setReloadNonce((n) => n + 1);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-cyan-300 font-semibold"
                      title="Recharger et rafraîchir le flux actuel"
                    >
                      <RefreshCw className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                      <span>Relancer le flux</span>
                    </button>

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
              </div>
            )}
          </div>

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

              <div className="flex-1 min-h-0 overflow-y-auto scroll-fluid-y scrollbar-thin-tv p-2 space-y-1.5">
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
