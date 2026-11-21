import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  BellRing,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe,
  HelpCircle,
  Info,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Trophy,
  Tv,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  FAMELACK_CATEGORIES,
  fetchAllFamelackChannels,
  fetchAllSportsChannels,
  fetchFamelackChannels,
  fetchFamelackCountries,
  flagEmoji,
  languageLabel,
  matchesCountryQuery,
  normalizeSearchText,
  type FamelackCategory,
  type FamelackChannel,
  type FamelackCountry,
} from '@/src/services/famelackApi';
import { fetchHuhuChannels, type HuhuGroup } from '@/src/services/huhuApi';
import { STREAM_PORTALS, runMatchCollectorAgent } from '@/src/services/matchAgent';
import { runFluidityAgent } from '@/src/services/fluidityAgent';
import { reconcileFixtures } from '@/src/services/fixtureIdentity';
import { getChannelsForMatchesMap } from '@/src/services/channelMatcher';
import {
  formatVpnBadgeLabel,
  loadVpnSettings,
  saveVpnSettings,
  type VpnSettings,
} from '@/src/services/vpnApi';
import { ChannelLogo } from '@/src/components/ChannelLogo';
import { FootChannelsZone } from '@/src/components/FootChannelsZone';
import { IdentityImage } from '@/src/components/IdentityImage';
import { LiveStreamModal } from '@/src/components/LiveStreamModal';
import { MatchAnalysisModal } from '@/src/components/MatchAnalysisModal';
import { MatchVideoSearch } from '@/src/components/MatchVideoSearch';
import { NotificationsModal } from '@/src/components/NotificationsModal';
import { OfflineIndicator } from '@/src/components/OfflineIndicator';
import { PWAInstallButton } from '@/src/components/PWAInstallButton';
import { SmartTVGuidePage } from '@/src/components/SmartTVGuidePage';
import { VpnSettingsModal } from '@/src/components/VpnSettingsModal';
import type {
  ChannelHealth,
  CollectedMatch,
  MatchAnalysis,
  NotificationHistoryItem,
  ToastMessage,
} from '@/src/types/tv';

const PAGE_SIZE = 30;
const SPORT_PAGE_SIZE = 30;

const SUPPORTED_TIMEZONES = [
  { value: 'Africa/Porto-Novo', label: 'Bénin (Porto-Novo / Cotonou) UTC+1', short: 'Heure de Porto-Novo' },
  { value: 'Europe/Paris', label: 'France / Europe (Paris) UTC+1/UTC+2', short: 'Heure de Paris' },
  { value: 'UTC', label: 'Temps Universel Coordonné (UTC)', short: 'Heure UTC' },
  { value: 'Africa/Lagos', label: 'Nigéria (Lagos) UTC+1', short: 'Heure de Lagos' },
  { value: 'America/New_York', label: 'USA (New York) UTC-5', short: 'Heure de New York' },
];

export default function App() {
  // Navigation
  const [activePage, setActivePage] = useState<'home' | 'guide-tv'>(() =>
    typeof window !== 'undefined' && window.location.hash === '#guide-tv' ? 'guide-tv' : 'home'
  );

  useEffect(() => {
    const onHashChange = () => {
      setActivePage(window.location.hash === '#guide-tv' ? 'guide-tv' : 'home');
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const openGuideTv = () => {
    setActivePage('guide-tv');
    try {
      window.history.replaceState(null, '', '#guide-tv');
    } catch {
      window.location.hash = '#guide-tv';
    }
  };

  const closeGuideTv = () => {
    setActivePage('home');
    try {
      window.history.replaceState(null, '', '#top');
    } catch {
      window.location.hash = '#top';
    }
  };

  // Fuseau horaire sélectionné
  const [selectedTimezone, setSelectedTimezone] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('glory_tz') || 'Africa/Porto-Novo';
    }
    return 'Africa/Porto-Novo';
  });

  const currentTzMeta = useMemo(() => {
    return SUPPORTED_TIMEZONES.find((tz) => tz.value === selectedTimezone) || SUPPORTED_TIMEZONES[0];
  }, [selectedTimezone]);

  const handleTimezoneChange = (tz: string) => {
    setSelectedTimezone(tz);
    try {
      localStorage.setItem('glory_tz', tz);
    } catch {
      // Ignore storage error
    }
  };

  // VPN Settings
  const [vpnOpen, setVpnOpen] = useState(false);
  const [vpnSettings, setVpnSettings] = useState<VpnSettings>(() => loadVpnSettings());

  // Filtres globaux
  const [globalQuery, setGlobalQuery] = useState('');
  const [activeSportTab, setActiveSportTab] = useState<'Tous' | 'Football' | 'Basketball' | 'Tennis' | 'Autres'>('Football');
  const [matchPhaseTab, setMatchPhaseTab] = useState<'all' | 'live' | 'upcoming' | 'finished' | 'postponed'>('all');

  // État Famelack (Section 1 : TV du monde)
  const [countries, setCountries] = useState<FamelackCountry[]>([]);
  const [selectedCountry, setSelectedCountry] = useState('fr');
  const [selectedCategory, setSelectedCategory] = useState<FamelackCategory>('all');
  const [selectedLanguage, setSelectedLanguage] = useState('all');
  const [worldChannels, setWorldChannels] = useState<FamelackChannel[]>([]);
  const [allWorldChannels, setAllWorldChannels] = useState<FamelackChannel[] | null>(null);
  const [loadingAllWorld, setLoadingAllWorld] = useState(false);
  const [worldStatus, setWorldStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [worldVisible, setWorldVisible] = useState(PAGE_SIZE);

  // État Huhu.to & Sports (Section 2 & 3)
  const [sportsChannels, setSportsChannels] = useState<FamelackChannel[]>([]);
  const [huhuChannels, setHuhuChannels] = useState<FamelackChannel[]>([]);
  const [footPoolChannels, setFootPoolChannels] = useState<FamelackChannel[]>([]);
  const [huhuGroups, setHuhuGroups] = useState<HuhuGroup[]>([]);
  const [huhuGroupFilter, setHuhuGroupFilter] = useState('all');
  const [huhuNextCursor, setHuhuNextCursor] = useState<number | null>(null);
  const [huhuHasMore, setHuhuHasMore] = useState(false);
  const [huhuLoadingMore, setHuhuLoadingMore] = useState(false);
  const [section2Source, setSection2Source] = useState<'all' | 'huhu' | 'famelack'>('all');
  const [sportsStatus, setSportsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [sportsVisible, setSportsVisible] = useState(SPORT_PAGE_SIZE);
  const [matchesVisible, setMatchesVisible] = useState(30);

  // État des Matchs Réconciliés (Section 4)
  const [liveMatches, setLiveMatches] = useState<CollectedMatch[]>([]);
  const [upcomingMatches, setUpcomingMatches] = useState<CollectedMatch[]>([]);
  const [finishedMatches, setFinishedMatches] = useState<CollectedMatch[]>([]);
  const [postponedMatches, setPostponedMatches] = useState<CollectedMatch[]>([]);

  // Télémétrie et traçabilité
  const [agentAudit, setAgentAudit] = useState({
    agent1LastRun: 0,
    activeFeedsCount: 0,
  });

  const [nowMs, setNowMs] = useState(() => Date.now());

  // Modales, Player, Zapping et Notifications
  const [playingChannel, setPlayingChannel] = useState<FamelackChannel | null>(null);
  const [playingPlaylist, setPlayingPlaylist] = useState<FamelackChannel[]>([]);
  const [playingMatch, setPlayingMatch] = useState<CollectedMatch | null>(null);
  const [analyzingMatch, setAnalyzingMatch] = useState<CollectedMatch | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [subscribedIds, setSubscribedIds] = useState<Set<string>>(() => new Set());
  const [notifHistory, setNotifHistory] = useState<NotificationHistoryItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Santé des flux & Analyses
  const [channelHealth, setChannelHealth] = useState<Record<string, ChannelHealth>>({});
  const [onlyActiveFluids, setOnlyActiveFluids] = useState(false);
  const [matchAnalyses, setMatchAnalyses] = useState<Record<string, MatchAnalysis>>({});

  // Références de verrouillage
  const agentExecutionLock = useRef(false);
  const pipelineAbortRef = useRef<AbortController | null>(null);
  const notifiedKickoffsRef = useRef(new Set<string>());
  const [collectionError, setCollectionError] = useState<string | null>(null);
  const [collectionStale, setCollectionStale] = useState(false);
  const liveMatchesRef = useRef<CollectedMatch[]>([]);

  const pushToast = useCallback(
    (title: string, message: string, tone: ToastMessage['tone'] = 'info') => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-2), { id, title, message, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const handleUpdateHealth = useCallback((results: ChannelHealth[]) => {
    setChannelHealth((prev) => {
      const next = { ...prev };
      results.forEach((r) => {
        next[r.id] = r;
      });
      return next;
    });
  }, []);

  // Formatage horaire unifié dans le fuseau sélectionné
  const formatDateTime = useCallback(
    (timestampMs: number) => {
      try {
        if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
          return { time: 'À confirmer', date: 'Date à confirmer' };
        }
        const d = new Date(timestampMs);
        const timeFmt = new Intl.DateTimeFormat('fr-FR', {
          timeZone: selectedTimezone,
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
        const dateFmt = new Intl.DateTimeFormat('fr-FR', {
          timeZone: selectedTimezone,
          day: '2-digit',
          month: 'short',
        });
        return { time: timeFmt.format(d), date: dateFmt.format(d) };
      } catch {
        return { time: '--:--', date: '--' };
      }
    },
    [selectedTimezone]
  );

  // Collecteur matchs
  const runMultiAgentPipeline = useCallback(async () => {
    if (agentExecutionLock.current) return;
    agentExecutionLock.current = true;
    const controller = new AbortController();
    pipelineAbortRef.current = controller;
    try {
      const raw = await runMatchCollectorAgent(controller.signal);
      if (controller.signal.aborted) return;
      const matches = reconcileFixtures([
        ...raw.liveMatches,
        ...raw.upcomingMatches,
        ...raw.recentMatches,
      ]).filter((m) => m.sport === 'Football');
      const live = matches.filter((m) => m.phase === 'live');
      setLiveMatches(live);
      liveMatchesRef.current = live;
      setUpcomingMatches(
        matches
          .filter((m) => m.phase === 'upcoming' || m.phase === 'unknown')
          .sort((a, b) => (a.startTimeMs || Infinity) - (b.startTimeMs || Infinity))
      );
      setFinishedMatches(
        matches
          .filter((m) => m.phase === 'finished')
          .sort((a, b) => b.startTimeMs - a.startTimeMs)
      );
      setPostponedMatches(
        matches.filter((m) => ['postponed', 'cancelled', 'suspended'].includes(m.phase))
      );
      setCollectionError(null);
      setCollectionStale(!!raw.stale);
      setAgentAudit({
        agent1LastRun: raw.collectedAt,
        activeFeedsCount: raw.onlineFeedsCount,
      });
    } catch {
      if (!controller.signal.aborted) {
        setCollectionError('Actualisation indisponible. Le dernier programme reçu est conservé.');
        setCollectionStale(true);
      }
    } finally {
      if (pipelineAbortRef.current === controller) pipelineAbortRef.current = null;
      agentExecutionLock.current = false;
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await runMultiAgentPipeline();
      if (!stopped) {
        timer = setTimeout(
          tick,
          document.hidden ? 120_000 : liveMatchesRef.current.length ? 30_000 : 60_000
        );
      }
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
      pipelineAbortRef.current?.abort();
    };
  }, [runMultiAgentPipeline]);

  // Synchronisation des pays & chaînes sport Famelack
  useEffect(() => {
    fetchFamelackCountries().then(setCountries).catch(() => {});
    fetchAllSportsChannels().then(setSportsChannels).catch(() => {});
  }, []);

  // Chargement complet du catalogue mondial pour recherche globale par nom de chaîne OU pays
  useEffect(() => {
    const q = globalQuery.trim();
    if (q.length < 2 || allWorldChannels !== null || loadingAllWorld) return;
    let cancelled = false;
    setLoadingAllWorld(true);
    fetchAllFamelackChannels()
      .then((list) => {
        if (!cancelled) setAllWorldChannels(list);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingAllWorld(false);
      });
    return () => {
      cancelled = true;
    };
  }, [globalQuery, allWorldChannels, loadingAllWorld]);

  // Chargement Huhu.to
  useEffect(() => {
    let cancelled = false;
    setSportsStatus('loading');
    fetchHuhuChannels({ group: huhuGroupFilter })
      .then((res) => {
        if (cancelled) return;
        setHuhuChannels(res.channels);
        if (res.groups.length > 0) setHuhuGroups(res.groups);
        setHuhuNextCursor(res.nextCursor);
        setHuhuHasMore(res.hasMore);
        setSportsStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setSportsStatus('ready');
      });
    return () => {
      cancelled = true;
    };
  }, [huhuGroupFilter]);

  const handleLoadMoreHuhu = async () => {
    if (!huhuHasMore || huhuNextCursor == null || huhuLoadingMore) return;
    setHuhuLoadingMore(true);
    try {
      const res = await fetchHuhuChannels({
        group: huhuGroupFilter,
        cursor: huhuNextCursor,
      });
      setHuhuChannels((prev) => {
        const map = new Map(prev.map((c) => [c.nanoid, c]));
        res.channels.forEach((c) => map.set(c.nanoid, c));
        return Array.from(map.values());
      });
      setHuhuNextCursor(res.nextCursor);
      setHuhuHasMore(res.hasMore);
    } finally {
      setHuhuLoadingMore(false);
    }
  };

  // Chargement TV Monde
  useEffect(() => {
    let cancelled = false;
    setWorldStatus('loading');
    fetchFamelackChannels(selectedCountry, selectedCategory)
      .then((list) => {
        if (cancelled) return;
        setWorldChannels(list);
        setWorldStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setWorldStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCountry, selectedCategory]);

  // Map des codes pays -> noms de pays
  const countryNameMap = useMemo(() => {
    const map = new Map<string, string>();
    countries.forEach((c) => map.set(c.code.toLowerCase(), c.country));
    return map;
  }, [countries]);

  // Pool global combiné (pour matcher les matchs et zapping de secours)
  const combinedChannels = useMemo(() => {
    const map = new Map<string, FamelackChannel>();
    [...huhuChannels, ...sportsChannels, ...worldChannels, ...footPoolChannels].forEach((ch) => {
      if (!map.has(ch.nanoid)) map.set(ch.nanoid, ch);
    });
    return Array.from(map.values());
  }, [huhuChannels, sportsChannels, worldChannels, footPoolChannels]);

  // Agent de santé silencieux sur un lot de chaînes (regroupé pour éviter les rafales au démarrage)
  useEffect(() => {
    if (combinedChannels.length === 0) return;
    const ctl = new AbortController();
    const debounceTimer = window.setTimeout(() => {
      runFluidityAgent(combinedChannels, ctl.signal)
        .then((results) => {
          if (!ctl.signal.aborted && results.length > 0) handleUpdateHealth(results);
        })
        .catch(() => {});
    }, 800);
    return () => {
      window.clearTimeout(debounceTimer);
      ctl.abort();
    };
  }, [combinedChannels, handleUpdateHealth]);

  // Compteur pour alertes coup d'envoi (1s uniquement si la modale est ouverte, sinon 15s seulement s'il y a des rappels)
  useEffect(() => {
    if (!notifOpen && subscribedIds.size === 0) return;
    const intervalMs = notifOpen ? 1000 : 15_000;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      upcomingMatches.forEach((m) => {
        if (
          subscribedIds.has(m.id) &&
          Number.isFinite(m.startTimeMs) &&
          m.startTimeMs <= now &&
          now - m.startTimeMs < 120_000 &&
          !notifiedKickoffsRef.current.has(m.id)
        ) {
          notifiedKickoffsRef.current.add(m.id);
          const title = `Coup d'envoi : ${m.homeTeam} vs ${m.awayTeam}`;
          const msg = `${m.league} : la rencontre approche de son coup d'envoi.`;
          pushToast(title, msg, 'info');
          setUnreadCount((c) => c + 1);
          setNotifHistory((prev) => [
            { id: `${m.id}_${now}`, matchId: m.id, title, body: msg, timestamp: now },
            ...prev.slice(0, 29),
          ]);
        }
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [notifOpen, upcomingMatches, subscribedIds, pushToast]);

  const normalizedGlobalQuery = useMemo(() => normalizeSearchText(globalQuery), [globalQuery]);

  // Filtrage Chaînes TV du monde (local OU recherche mondiale par nom/pays)
  const worldLanguages = useMemo(() => {
    const set = new Set<string>();
    worldChannels.forEach((ch) => ch.languages.forEach((l) => set.add(l)));
    return Array.from(set).sort();
  }, [worldChannels]);

  const filteredWorldChannels = useMemo(() => {
    const useGlobalPool = normalizedGlobalQuery.length >= 2 && allWorldChannels && allWorldChannels.length > 0;
    const pool = useGlobalPool ? allWorldChannels : worldChannels;
    return pool.filter((ch) => {
      if (!useGlobalPool && selectedLanguage !== 'all' && !ch.languages.includes(selectedLanguage)) {
        return false;
      }
      if (!normalizedGlobalQuery) return true;
      return (
        normalizeSearchText(ch.name).includes(normalizedGlobalQuery) ||
        normalizeSearchText(ch.groupLabel ?? '').includes(normalizedGlobalQuery) ||
        (ch.country ? matchesCountryQuery(ch.country, normalizedGlobalQuery, countryNameMap) : false)
      );
    });
  }, [worldChannels, allWorldChannels, selectedLanguage, normalizedGlobalQuery, countryNameMap]);

  // Filtrage Section Sports (Huhu + Famelack Sport) avec recherche par nom OU pays
  const filteredSportsChannels = useMemo(() => {
    const pool =
      section2Source === 'huhu'
        ? huhuChannels
        : section2Source === 'famelack'
          ? sportsChannels
          : [...huhuChannels, ...sportsChannels];

    const dedup = Array.from(new Map(pool.map((c) => [c.nanoid, c])).values());

    return dedup.filter((ch) => {
      const hay = `${ch.name} ${ch.groupLabel || ''}`;
      if (
        section2Source === 'all' &&
        ch.provider === 'huhu' &&
        !/sport|foot|bein|espn|dazn|eurosport|canal|sky|rmc|eleven|arena|gol|tnt|liga/i.test(hay)
      ) {
        return false;
      }
      if (onlyActiveFluids) {
        const h = channelHealth[ch.nanoid];
        if (!h || h.status === 'hors_ligne') return false;
      }
      if (!normalizedGlobalQuery) return true;
      return (
        normalizeSearchText(ch.name).includes(normalizedGlobalQuery) ||
        normalizeSearchText(ch.groupLabel ?? '').includes(normalizedGlobalQuery) ||
        (ch.country ? matchesCountryQuery(ch.country, normalizedGlobalQuery, countryNameMap) : false)
      );
    });
  }, [
    section2Source,
    huhuChannels,
    sportsChannels,
    onlyActiveFluids,
    channelHealth,
    normalizedGlobalQuery,
    countryNameMap,
  ]);

  // Filtrage utilisateur des matchs
  const applyUserFilters = useCallback(
    (list: CollectedMatch[]) => {
      const q = normalizedGlobalQuery;
      return list.filter((m) => {
        if (activeSportTab !== 'Tous' && m.sport !== activeSportTab) return false;
        if (!q) return true;
        return (
          normalizeSearchText(m.homeTeam).includes(q) ||
          normalizeSearchText(m.awayTeam).includes(q) ||
          normalizeSearchText(m.league).includes(q) ||
          normalizeSearchText(m.broadcasterHint ?? '').includes(q) ||
          normalizeSearchText(m.media?.countryName ?? '').includes(q)
        );
      });
    },
    [activeSportTab, normalizedGlobalQuery]
  );

  const filteredLiveMatches = useMemo(() => applyUserFilters(liveMatches), [liveMatches, applyUserFilters]);
  const filteredUpcomingMatches = useMemo(() => applyUserFilters(upcomingMatches), [upcomingMatches, applyUserFilters]);
  const filteredFinishedMatches = useMemo(() => applyUserFilters(finishedMatches), [finishedMatches, applyUserFilters]);
  const filteredPostponedMatches = useMemo(() => applyUserFilters(postponedMatches), [postponedMatches, applyUserFilters]);

  const matchChannelsMap = useMemo(() => {
    const visibleMatches = [
      ...filteredLiveMatches,
      ...filteredUpcomingMatches.slice(0, matchesVisible),
    ];
    return getChannelsForMatchesMap(visibleMatches, combinedChannels, channelHealth, 12);
  }, [filteredLiveMatches, filteredUpcomingMatches, matchesVisible, combinedChannels, channelHealth]);

  const toggleSubscribe = (id: string) => {
    setSubscribedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        pushToast('Rappel retiré', 'Alerte désactivée pour ce match.', 'info');
      } else {
        next.add(id);
        pushToast('Rappel programmé', 'Vous serez alerté au coup d’envoi.', 'success');
      }
      return next;
    });
  };

  const isVpnTunnelActive =
    vpnSettings.enabled &&
    (vpnSettings.mode === 'country_relay' || vpnSettings.mode === 'custom_proxy') &&
    Boolean(vpnSettings.activeRelay);

  const handleOpenVpn = useCallback(() => setVpnOpen(true), []);
  const handleDisableVpn = useCallback(() => {
    setVpnSettings((prev) => {
      const next = { ...prev, enabled: false, mode: 'direct_cloud' as const, activeRelay: null };
      saveVpnSettings(next);
      return next;
    });
    pushToast('VPN désactivé', 'Lecture rétablie en mode normal.', 'info');
  }, [pushToast]);
  const handleSelectPlayingChannel = useCallback((ch: FamelackChannel) => setPlayingChannel(ch), []);
  const handleClosePlayer = useCallback(() => {
    setPlayingChannel(null);
    setPlayingMatch(null);
  }, []);

  if (activePage === 'guide-tv') {
    return (
      <div className="min-h-screen bg-[#070a10] text-slate-100 flex flex-col font-sans">
        <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex-1">
          <SmartTVGuidePage onBack={closeGuideTv} />
        </main>
        <OfflineIndicator />
      </div>
    );
  }

  return (
    <div id="top" className="min-h-screen bg-[#070a10] text-slate-100 flex flex-col font-sans selection:bg-cyan-500 selection:text-black">
      {/* ===== EN-TÊTE DU SITE ===== */}
      <header className="sticky top-0 z-40 bg-[#070a10]/95 backdrop-blur-md border-b border-white/10 px-3 sm:px-6 py-2.5">
        <div className="max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 lg:gap-4">
          <div className="flex items-center justify-between gap-4 min-w-0">
            <a
              href="#top"
              className="flex items-center gap-2.5 text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none rounded"
            >
              <IdentityImage src="/glorygraphic-logo.png" label="GLORY GRAPHIC" className="w-9 h-9 sm:w-10 sm:h-10 bg-white p-1" />
              <span>
                GLORY<span className="text-cyan-400">GRAPHIC</span> TV
              </span>
            </a>

            <nav className="hidden md:flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-300 overflow-x-auto scroll-fluid no-scrollbar">
              <a href="#monde" className="px-3 py-1.5 rounded-lg hover:bg-white/10 hover:text-white transition whitespace-nowrap shrink-0">
                TV Monde
              </a>
              <a href="#zone-foot" className="px-3 py-1.5 rounded-lg hover:bg-white/10 hover:text-cyan-300 transition whitespace-nowrap shrink-0">
                Zone Foot
              </a>
              <a href="#sport-tv" className="px-3 py-1.5 rounded-lg hover:bg-white/10 hover:text-white transition whitespace-nowrap shrink-0">
                Chaînes Sport
              </a>
              <a href="#matchs" className="px-3 py-1.5 rounded-lg hover:bg-white/10 hover:text-white transition whitespace-nowrap shrink-0">
                Matchs
              </a>
              <a href="#portails" className="px-3 py-1.5 rounded-lg hover:bg-white/10 hover:text-white transition whitespace-nowrap shrink-0">
                Sites Foot
              </a>
            </nav>
          </div>

          {/* Contrôles droite : VPN, Guide Smart TV, Installer, Fuseau, Actualiser */}
          <div className="flex items-center gap-2 overflow-x-auto scroll-fluid no-scrollbar pb-0.5 lg:pb-0 shrink-0">
            <button
              type="button"
              onClick={() => setVpnOpen(true)}
              className={`min-h-10 px-3 rounded-lg border text-xs font-semibold transition whitespace-nowrap shrink-0 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none ${
                isVpnTunnelActive
                  ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/25'
                  : vpnSettings.enabled && vpnSettings.mode === 'device_vpn'
                    ? 'bg-cyan-500/15 border-cyan-400/50 text-cyan-200 hover:bg-cyan-500/25'
                    : 'bg-[#111722] hover:bg-white/10 border-white/15 text-slate-100'
              }`}
              title="Ouvrir les paramètres VPN & choix du pays"
            >
              <span className="flex items-center gap-1.5">
                {isVpnTunnelActive ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={2.2} />
                ) : (
                  <Shield className="w-4 h-4 text-cyan-400 shrink-0" strokeWidth={2.2} />
                )}
                <span>{formatVpnBadgeLabel(vpnSettings)}</span>
              </span>
            </button>

            <button
              type="button"
              onClick={openGuideTv}
              className="min-h-10 px-3 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/15 text-xs font-semibold text-slate-100 transition whitespace-nowrap shrink-0"
              title="Comment utiliser GloryGraphic TV sur votre Smart TV"
            >
              <span className="flex items-center gap-1.5">
                <HelpCircle className="w-4 h-4 text-cyan-400 shrink-0" strokeWidth={2.2} />
                <span>Guide TV</span>
              </span>
            </button>

            <PWAInstallButton onOpenSmartTVGuide={openGuideTv} />

            {/* Sélecteur de Fuseau Réactif */}
            <div className="flex items-center gap-1.5 min-h-10 bg-[#111722] border border-white/15 rounded-lg px-2.5 text-xs shrink-0">
              <Clock className="w-4 h-4 text-cyan-400 shrink-0" strokeWidth={2.2} />
              <select
                value={selectedTimezone}
                onChange={(e) => handleTimezoneChange(e.target.value)}
                aria-label="Fuseau horaire"
                className="bg-transparent text-slate-100 font-mono text-xs outline-none cursor-pointer max-w-[140px] sm:max-w-[200px]"
              >
                {SUPPORTED_TIMEZONES.map((tz) => (
                  <option key={tz.value} value={tz.value} className="bg-slate-900 text-white">
                    {tz.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => void runMultiAgentPipeline()}
              className="min-h-10 px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-semibold text-cyan-300 transition whitespace-nowrap shrink-0 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none"
              title="Actualiser immédiatement les programmes"
            >
              <span className="flex items-center gap-1.5">
                <RefreshCw className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                <span className="hidden sm:inline">Actualiser</span>
              </span>
            </button>
          </div>

          {/* Rail de navigation fluide pour smartphone */}
          <nav className="flex md:hidden items-center gap-1.5 text-xs font-semibold text-slate-200 overflow-x-auto scroll-fluid no-scrollbar pt-0.5">
            <a href="#monde" className="px-3 py-1.5 rounded-lg bg-[#111722] border border-white/10 hover:text-white whitespace-nowrap shrink-0">
              TV Monde
            </a>
            <a href="#zone-foot" className="px-3 py-1.5 rounded-lg bg-[#111722] border border-white/10 hover:text-cyan-300 whitespace-nowrap shrink-0">
              Zone Foot
            </a>
            <a href="#sport-tv" className="px-3 py-1.5 rounded-lg bg-[#111722] border border-white/10 hover:text-white whitespace-nowrap shrink-0">
              Chaînes Sport
            </a>
            <a href="#matchs" className="px-3 py-1.5 rounded-lg bg-[#111722] border border-white/10 hover:text-white whitespace-nowrap shrink-0">
              Matchs
            </a>
            <a href="#portails" className="px-3 py-1.5 rounded-lg bg-[#111722] border border-white/10 hover:text-white whitespace-nowrap shrink-0">
              Sites Foot
            </a>
          </nav>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 py-5 sm:py-6 space-y-8 sm:space-y-10 flex-1">
        {/* BARRE DE RECHERCHE RAPIDE (CHAÎNES, PAYS, MATCHS) */}
        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={2.2} />
            <input
              type="search"
              value={globalQuery}
              onChange={(e) => {
                setGlobalQuery(e.target.value);
                setWorldVisible(PAGE_SIZE);
                setSportsVisible(SPORT_PAGE_SIZE);
              }}
              placeholder="Rechercher une chaîne (beIN, Canal+…), un pays (France, Bénin…), un match…"
              aria-label="Recherche globale chaînes, pays et matchs"
              className="w-full min-h-11 bg-[#0e1422] border border-white/15 focus:border-cyan-400/70 rounded-xl pl-10 pr-4 text-sm text-white placeholder:text-slate-500 outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              setUnreadCount(0);
              setNotifOpen(true);
            }}
            className="min-h-11 px-4 rounded-xl bg-[#0e1422] hover:bg-white/10 border border-white/15 text-xs sm:text-sm font-semibold text-slate-100 transition whitespace-nowrap shrink-0 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none"
          >
            <span className="flex items-center justify-center gap-2">
              <Bell className="w-4 h-4 text-cyan-400 shrink-0" strokeWidth={2.2} />
              <span>Rappels coup d’envoi</span>
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-cyan-400 text-[#0A0E14] text-[10px] font-bold">
                  {unreadCount}
                </span>
              )}
            </span>
          </button>
        </section>

        {/* ACCÈS RAPIDE : ZONE FOOT, MATCHS, VPN INTÉGRÉ & SITES RELIÉS */}
        <section aria-label="Accès rapide" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-3.5">
          <a
            href="#zone-foot"
            className="bg-[#0e1422] hover:bg-[#141c2f] border border-cyan-400/30 hover:border-cyan-400/60 rounded-xl p-4 transition flex flex-col justify-between gap-1.5"
          >
            <span className="text-xs font-bold text-cyan-300 flex items-center gap-2">
              <Radio className="w-4 h-4 shrink-0" strokeWidth={2.2} />
              <span>Zone Chaînes Foot</span>
            </span>
            <p className="text-sm sm:text-base font-extrabold text-white">
              {footPoolChannels.length > 0
                ? `${footPoolChannels.length.toLocaleString('fr-FR')} chaînes uniques`
                : '2 000+ chaînes par langue'}
            </p>
            <p className="text-xs text-slate-400 truncate">Huhu, Kool, Oha, Vavoo, iptv-org</p>
          </a>

          <a
            href="#matchs"
            className="bg-[#0e1422] hover:bg-[#141c2f] border border-white/12 hover:border-cyan-400/50 rounded-xl p-4 transition flex flex-col justify-between gap-1.5"
          >
            <span className="text-xs font-bold text-amber-300 flex items-center gap-2">
              <Trophy className="w-4 h-4 shrink-0" strokeWidth={2.2} />
              <span>Programme Matchs</span>
            </span>
            <p className="text-sm sm:text-base font-extrabold text-white">
              {liveMatches.length} en direct · {upcomingMatches.length} à venir
            </p>
            <p className="text-xs text-slate-400 truncate">Diffuseurs, stats & YouTube</p>
          </a>

          <button
            type="button"
            onClick={() => setVpnOpen(true)}
            className={`block w-full text-left rounded-xl p-4 border transition ${
              isVpnTunnelActive
                ? 'bg-emerald-950/35 hover:bg-emerald-950/50 border-emerald-400/50'
                : 'bg-[#0e1422] hover:bg-[#141c2f] border-white/12 hover:border-cyan-400/50'
            }`}
          >
            <div className="flex flex-col justify-between gap-1.5">
              <span className="text-xs font-bold text-emerald-300 flex items-center gap-2">
                {isVpnTunnelActive ? (
                  <ShieldCheck className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                ) : (
                  <Shield className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                )}
                <span>VPN & IP par Pays</span>
              </span>
              <p className="text-sm sm:text-base font-extrabold text-white truncate">
                {isVpnTunnelActive && vpnSettings.activeRelay
                  ? `${flagEmoji(vpnSettings.activeRelay.countryCode)} ${vpnSettings.activeRelay.countryName}`
                  : vpnSettings.enabled && vpnSettings.mode === 'device_vpn'
                    ? 'VPN Appareil actif'
                    : 'Désactivé (Mode normal)'}
              </p>
              <p className="text-xs text-slate-400 truncate">
                {isVpnTunnelActive && vpnSettings.activeRelay
                  ? `IP : ${vpnSettings.activeRelay.exitIp}`
                  : 'Cliquer pour activer un pays'}
              </p>
            </div>
          </button>

          <a
            href="#portails"
            className="bg-[#0e1422] hover:bg-[#141c2f] border border-white/12 hover:border-cyan-400/50 rounded-xl p-4 transition flex flex-col justify-between gap-1.5"
          >
            <span className="text-xs font-bold text-cyan-300 flex items-center gap-2">
              <ExternalLink className="w-4 h-4 shrink-0" strokeWidth={2.2} />
              <span>Sites de Foot reliés</span>
            </span>
            <p className="text-sm sm:text-base font-extrabold text-white">
              {STREAM_PORTALS.length} portails connectés
            </p>
            <p className="text-xs text-slate-400 truncate">Huhu, Famelack, FCTV33, Ruru.to…</p>
          </a>
        </section>

        {/* ===== SECTION 1 : CHAÎNES TV DU MONDE PAR PAYS / RECHERCHE MONDIALE ===== */}
        <section id="monde" className="scroll-mt-20 space-y-4">
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-xl sm:text-2xl font-display font-bold text-white flex items-center gap-2">
                <Globe className="w-5 h-5 text-cyan-400 shrink-0" />
                Chaînes TV du monde
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {normalizedGlobalQuery.length >= 2
                  ? loadingAllWorld
                    ? 'Recherche mondiale en cours sur tous les pays…'
                    : `${filteredWorldChannels.length} chaîne(s) trouvée(s) dans le monde pour « ${globalQuery.trim()} » · Zapping activé`
                  : `${filteredWorldChannels.length} chaîne(s) disponibles · Cliquez sur une chaîne pour zapper (Préc. / Suiv.)`}
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                aria-label="Pays des chaînes"
                value={selectedCountry}
                onChange={(e) => {
                  setSelectedCountry(e.target.value);
                  setSelectedLanguage('all');
                  setWorldVisible(PAGE_SIZE);
                }}
                className="min-h-10 bg-[#111722] border border-white/10 rounded-lg px-3 text-xs sm:text-sm text-slate-100 outline-none focus:border-cyan-400/60"
              >
                {countries.map((c) => (
                  <option key={c.code} value={c.code} className="bg-slate-900 text-white">
                    {flagEmoji(c.code)} {c.country} ({c.channelCount})
                  </option>
                ))}
              </select>

              <select
                aria-label="Catégorie TV"
                value={selectedCategory}
                onChange={(e) => {
                  setSelectedCategory(e.target.value as FamelackCategory);
                  setWorldVisible(PAGE_SIZE);
                }}
                className="min-h-10 bg-[#111722] border border-white/10 rounded-lg px-3 text-xs sm:text-sm text-slate-100 outline-none focus:border-cyan-400/60"
              >
                {FAMELACK_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat} className="bg-slate-900 text-white">
                    {CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>

              {worldLanguages.length > 1 && normalizedGlobalQuery.length < 2 && (
                <select
                  aria-label="Langue"
                  value={selectedLanguage}
                  onChange={(e) => {
                    setSelectedLanguage(e.target.value);
                    setWorldVisible(PAGE_SIZE);
                  }}
                  className="min-h-10 bg-[#111722] border border-white/10 rounded-lg px-3 text-xs sm:text-sm text-slate-100 outline-none focus:border-cyan-400/60"
                >
                  <option value="all" className="bg-slate-900 text-white">
                    Toutes langues
                  </option>
                  {worldLanguages.map((lang) => (
                    <option key={lang} value={lang} className="bg-slate-900 text-white">
                      {languageLabel(lang)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {worldStatus === 'loading' && normalizedGlobalQuery.length < 2 ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400 bg-[#111722] border border-white/10 rounded-xl">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
              Chargement des chaînes TV du monde…
            </div>
          ) : worldStatus === 'error' && normalizedGlobalQuery.length < 2 ? (
            <p className="text-sm text-amber-300">Catalogue temporairement indisponible.</p>
          ) : filteredWorldChannels.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-400 bg-[#111722] border border-white/10 rounded-xl">
              Aucune chaîne trouvée pour ces critères.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-3.5">
                {filteredWorldChannels.slice(0, worldVisible).map((ch) => (
                  <button
                    key={ch.nanoid}
                    type="button"
                    onClick={() => {
                      setPlayingMatch(null);
                      setPlayingPlaylist(filteredWorldChannels);
                      setPlayingChannel(ch);
                    }}
                    className="group block w-full text-left bg-[#111722] hover:bg-[#172030] border border-white/12 hover:border-cyan-400/60 rounded-xl p-3.5 transition focus-visible:outline-2 focus-visible:outline-cyan-400"
                  >
                    <div className="flex items-center justify-between gap-3 w-full">
                      <div className="min-w-0 flex items-center gap-3 flex-1">
                        <ChannelLogo name={ch.name} country={ch.country} logo={ch.logo} />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm sm:text-[15px] font-bold text-white truncate leading-snug">
                            {ch.name}
                          </p>
                          <p className="text-xs text-slate-300/85 truncate mt-1">
                            {countryNameMap.get(ch.country.toLowerCase()) || ch.country.toUpperCase()}
                            {ch.languages[0] ? ` · ${languageLabel(ch.languages[0])}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-400/15 group-hover:bg-cyan-400 text-cyan-300 group-hover:text-[#0A0E14] text-xs font-bold shrink-0 transition">
                        <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                        <span>Lire</span>
                      </span>
                    </div>
                  </button>
                ))}
              </div>

              {filteredWorldChannels.length > worldVisible && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setWorldVisible((n) => n + PAGE_SIZE)}
                    className="min-h-10 px-5 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 transition"
                  >
                    Afficher plus ({filteredWorldChannels.length - worldVisible} restantes)
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {/* ===== SECTION 2 : ZONE CHAÎNES FOOT & SPORT (2 000+) ===== */}
        <FootChannelsZone
          globalQuery={globalQuery}
          countryNameMap={countryNameMap}
          channelHealth={channelHealth}
          onUpdateHealth={handleUpdateHealth}
          onSelectChannel={(ch, playlist) => {
            setPlayingMatch(null);
            setPlayingPlaylist(playlist);
            setPlayingChannel(ch);
          }}
          onChannelsLoaded={setFootPoolChannels}
        />

        {/* ===== SECTION 3 : CHAÎNES SPORTIVES HUHU.TO & FAMELACK ===== */}
        <section id="sport-tv" className="scroll-mt-20 space-y-4 pt-4 border-t border-white/10">
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-xl sm:text-2xl font-display font-bold text-white flex items-center gap-2">
                <Tv className="w-5 h-5 text-cyan-400 shrink-0" />
                Chaînes Sportives Huhu.to & Famelack
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {filteredSportsChannels.length} chaîne(s) · Zapping Préc./Suiv. intégré directement dans le lecteur
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex bg-[#111722] border border-white/10 rounded-lg p-1 gap-1 text-xs">
                {(
                  [
                    { id: 'all', label: 'Toutes' },
                    { id: 'huhu', label: 'Huhu.to' },
                    { id: 'famelack', label: 'Famelack Sport' },
                  ] as const
                ).map((src) => (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => {
                      setSection2Source(src.id);
                      setSportsVisible(SPORT_PAGE_SIZE);
                    }}
                    className={`px-3 py-1 rounded-md font-semibold transition ${
                      section2Source === src.id
                        ? 'bg-cyan-400 text-[#0A0E14]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {src.label}
                  </button>
                ))}
              </div>

              {huhuGroups.length > 0 && section2Source !== 'famelack' && (
                <select
                  aria-label="Groupe Huhu.to"
                  value={huhuGroupFilter}
                  onChange={(e) => {
                    setHuhuGroupFilter(e.target.value);
                    setSportsVisible(SPORT_PAGE_SIZE);
                  }}
                  className="min-h-10 bg-[#111722] border border-white/10 rounded-lg px-3 text-xs text-slate-100 outline-none"
                >
                  <option value="all" className="bg-slate-900 text-white">
                    Tous pays / groupes Huhu
                  </option>
                  {huhuGroups.map((g) => (
                    <option key={g.id} value={g.id} className="bg-slate-900 text-white">
                      {g.name}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => setOnlyActiveFluids((v) => !v)}
                className={`min-h-10 flex items-center gap-1.5 px-3 rounded-lg border text-xs font-semibold transition ${
                  onlyActiveFluids
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-[#111722] border-white/10 text-slate-300 hover:bg-white/10'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                Fluides
              </button>
            </div>
          </div>

          {sportsStatus === 'loading' && filteredSportsChannels.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400 bg-[#111722] border border-white/10 rounded-xl">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
              Chargement des chaînes sportives…
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-3.5">
                {filteredSportsChannels.slice(0, sportsVisible).map((ch) => {
                  const health = channelHealth[ch.nanoid];
                  return (
                    <button
                      key={ch.nanoid}
                      type="button"
                      onClick={() => {
                        setPlayingMatch(null);
                        setPlayingPlaylist(filteredSportsChannels);
                        setPlayingChannel(ch);
                      }}
                      className="group block w-full text-left bg-[#111722] hover:bg-[#172030] border border-white/12 hover:border-cyan-400/60 rounded-xl p-3.5 transition focus-visible:outline-2 focus-visible:outline-cyan-400"
                    >
                      <div className="flex items-center justify-between gap-3 w-full">
                        <div className="min-w-0 flex items-center gap-3 flex-1">
                          <ChannelLogo
                            name={ch.name}
                            country={ch.country}
                            logo={ch.logo}
                            category="sport"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm sm:text-[15px] font-bold text-white truncate leading-snug">
                              {ch.name}
                            </p>
                            <p className="text-xs text-slate-300/85 truncate mt-1">
                              <span>{ch.groupLabel || (ch.provider === 'huhu' ? 'Huhu.to' : 'Famelack')}</span>
                              {health && (
                                <span
                                  className={
                                    health.status === 'fluide'
                                      ? 'text-emerald-300 font-semibold'
                                      : health.status === 'moyen'
                                        ? 'text-amber-300 font-semibold'
                                        : 'text-rose-300 font-semibold'
                                  }
                                >
                                  {' · '}
                                  <CheckCircle2 className="w-3.5 h-3.5 inline align-text-bottom mr-0.5" strokeWidth={2.2} />
                                  {health.status === 'fluide'
                                    ? 'Fluide'
                                    : health.status === 'moyen'
                                      ? 'Moyen'
                                      : 'Hors ligne'}
                                </span>
                              )}
                            </p>
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-400/15 group-hover:bg-cyan-400 text-cyan-300 group-hover:text-[#0A0E14] text-xs font-bold shrink-0 transition">
                          <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                          <span>Lire</span>
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-center gap-3 flex-wrap">
                {filteredSportsChannels.length > sportsVisible && (
                  <button
                    type="button"
                    onClick={() => setSportsVisible((n) => n + SPORT_PAGE_SIZE)}
                    className="min-h-10 px-5 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 transition"
                  >
                    Afficher plus ({filteredSportsChannels.length - sportsVisible} restantes)
                  </button>
                )}

                {huhuHasMore && section2Source !== 'famelack' && (
                  <button
                    type="button"
                    onClick={() => void handleLoadMoreHuhu()}
                    disabled={huhuLoadingMore}
                    className="min-h-10 px-5 rounded-lg bg-cyan-400/15 hover:bg-cyan-400/25 border border-cyan-400/40 text-xs font-bold text-cyan-200 transition disabled:opacity-50"
                  >
                    {huhuLoadingMore ? 'Chargement Huhu.to…' : 'Charger plus depuis Huhu.to'}
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        {/* ===== SECTION 4 : RENCONTRES ET DIRECTS RÉCONCILIÉS ===== */}
        <section id="matchs" className="scroll-mt-20 space-y-5 pt-4 border-t border-white/10">
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white flex items-center gap-2.5">
                <Trophy className="w-6 h-6 text-cyan-400 shrink-0" />
                Programme & Matchs en Direct ({currentTzMeta.short})
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                Dernier programme reçu :{' '}
                {agentAudit.agent1LastRun
                  ? new Date(agentAudit.agent1LastRun).toLocaleTimeString('fr-FR', {
                      timeZone: selectedTimezone,
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })
                  : 'en attente'}
                {collectionStale && (
                  <span className="text-amber-300 ml-2">Données partielles ou anciennes</span>
                )}
                {collectionError && (
                  <span role="alert" className="text-amber-300 ml-2">
                    {collectionError}
                  </span>
                )}
              </p>
            </div>

            {/* Sélecteurs de Sport & 4 Phases */}
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex bg-[#0e1422] border border-white/10 rounded-lg p-1 gap-1">
                {(['Football'] as const).map((sp) => (
                  <button
                    key={sp}
                    type="button"
                    onClick={() => setActiveSportTab(sp)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                      activeSportTab === sp
                        ? 'bg-cyan-500 text-black font-bold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {sp}
                  </button>
                ))}
              </div>

              <div className="flex bg-[#0e1422] border border-white/15 rounded-lg p-1 gap-1 overflow-x-auto scroll-fluid no-scrollbar max-w-full">
                <button
                  type="button"
                  onClick={() => setMatchPhaseTab('all')}
                  className={`min-h-9 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition ${
                    matchPhaseTab === 'all' ? 'bg-white/20 text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Tous
                </button>
                <button
                  type="button"
                  onClick={() => setMatchPhaseTab('live')}
                  className={`min-h-9 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition ${
                    matchPhaseTab === 'live'
                      ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  En direct ({filteredLiveMatches.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMatchPhaseTab('upcoming')}
                  className={`min-h-9 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition ${
                    matchPhaseTab === 'upcoming'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  À venir ({filteredUpcomingMatches.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMatchPhaseTab('finished')}
                  className={`min-h-9 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition ${
                    matchPhaseTab === 'finished' ? 'bg-slate-700 text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Terminés ({filteredFinishedMatches.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMatchPhaseTab('postponed')}
                  className={`min-h-9 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition ${
                    matchPhaseTab === 'postponed'
                      ? 'bg-amber-600/30 text-amber-200'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Reportés ({filteredPostponedMatches.length})
                </button>
              </div>
            </div>
          </div>

          {!liveMatches.length &&
            !upcomingMatches.length &&
            !finishedMatches.length &&
            !postponedMatches.length && (
              <p className="text-slate-400">
                {collectionError ||
                  (agentAudit.agent1LastRun
                    ? 'Aucune rencontre retournée par les fournisseurs pour ce programme.'
                    : 'Chargement du programme…')}
              </p>
            )}

          {/* Grille des Cartes de Matchs Réconciliées */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 sm:gap-4">
            {/* 1. EN DIRECT */}
            {(matchPhaseTab === 'all' || matchPhaseTab === 'live') &&
              filteredLiveMatches.map((m) => {
                const verifiedChannels = matchChannelsMap[m.id] ?? [];
                const hasStream = verifiedChannels.length > 0;
                return (
                  <article
                    key={m.id}
                    tabIndex={0}
                    className="bg-[#0e1422] border border-white/10 hover:border-cyan-400/50 rounded-xl p-4 flex flex-col justify-between transition focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none"
                  >
                    <div>
                      <div className="flex items-center justify-between text-xs mb-2 gap-2">
                        <span className="font-mono text-cyan-400 font-bold uppercase truncate">
                          <span className="inline-flex items-center gap-2">
                            <IdentityImage
                              src={m.media?.competitionLogo}
                              label={m.league}
                              className="w-6 h-6"
                            />
                            {m.media?.countryFlag ? (
                              <IdentityImage
                                src={m.media.countryFlag}
                                label={m.media.countryName || 'Pays'}
                                className="w-5 h-4"
                              />
                            ) : m.media?.countryCode ? (
                              <span>{flagEmoji(m.media.countryCode)}</span>
                            ) : null}
                            {m.sport} · {m.league}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-red-500/15 border border-red-500/30 text-red-400 shrink-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                          {m.stale ? 'Données anciennes' : m.statusDetail || 'EN DIRECT'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-3 py-2">
                        <span className="font-bold text-sm text-white flex-1">
                          <span className="inline-flex items-center gap-2">
                            <IdentityImage src={m.media?.homeLogo} label={m.homeTeam} />
                            {m.homeTeam}
                          </span>
                        </span>
                        <span className="font-mono text-xl font-black text-cyan-300 bg-white/5 px-2.5 py-1 rounded-lg border border-white/5">
                          {m.homeScore || '—'} - {m.awayScore || '—'}
                        </span>
                        <span className="font-bold text-sm text-white flex-1 text-right">
                          <span className="inline-flex items-center justify-end gap-2">
                            {m.awayTeam}
                            <IdentityImage src={m.media?.awayLogo} label={m.awayTeam} />
                          </span>
                        </span>
                      </div>

                      <div className="mt-2 text-xs text-slate-400">
                        <span className="text-slate-500 font-medium">
                          Diffuseur indiqué par la source :{' '}
                        </span>
                        <span>{m.broadcasterHint || 'Diffuseur à confirmer'}</span>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-white/5 flex items-center justify-between gap-2">
                      {hasStream ? (
                        <button
                          type="button"
                          onClick={() => {
                            setPlayingMatch(m);
                            setPlayingPlaylist(verifiedChannels);
                            setPlayingChannel(verifiedChannels[0]);
                          }}
                          className="flex-1 flex items-center justify-center gap-2 bg-cyan-400 hover:bg-cyan-300 text-black text-xs font-bold py-2 px-3 rounded-lg transition"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Lire le direct ({verifiedChannels[0]?.name})</span>
                        </button>
                      ) : (
                        <div className="flex-1 text-[11px] text-slate-500 font-mono flex items-center gap-1.5">
                          <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>Aucune source confirmée pour ce match.</span>
                        </div>
                      )}

                      {m.id.startsWith('fm_') && (
                        <button
                          type="button"
                          onClick={() => setAnalyzingMatch(m)}
                          className="px-2.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1 shrink-0"
                          title="Statistiques & analyse"
                        >
                          <BarChart3 className="w-3.5 h-3.5 text-cyan-400" />
                        </button>
                      )}
                    </div>
                    <MatchVideoSearch match={m} />
                  </article>
                );
              })}

            {/* 2. À VENIR */}
            {(matchPhaseTab === 'all' || matchPhaseTab === 'upcoming') &&
              filteredUpcomingMatches.slice(0, matchesVisible).map((m) => {
                const { time, date } = formatDateTime(m.startTimeMs);
                const sub = subscribedIds.has(m.id);
                const verifiedChannels = matchChannelsMap[m.id] ?? [];
                return (
                  <article
                    key={m.id}
                    tabIndex={0}
                    className="bg-[#0e1422] border border-white/10 hover:border-cyan-400/40 rounded-xl p-4 flex flex-col justify-between transition focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none"
                  >
                    <div>
                      <div className="flex items-center justify-between text-xs mb-2 gap-2">
                        <span className="font-mono text-slate-400 font-bold uppercase truncate">
                          <span className="inline-flex items-center gap-2">
                            <IdentityImage
                              src={m.media?.competitionLogo}
                              label={m.league}
                              className="w-6 h-6"
                            />
                            {m.media?.countryFlag ? (
                              <IdentityImage
                                src={m.media.countryFlag}
                                label={m.media.countryName || 'Pays'}
                                className="w-5 h-4"
                              />
                            ) : m.media?.countryCode ? (
                              <span>{flagEmoji(m.media.countryCode)}</span>
                            ) : null}
                            {m.sport} · {m.league}
                          </span>
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-500/10 border border-amber-500/30 text-amber-300 shrink-0">
                          {date} à {time}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-3 py-2">
                        <span className="font-bold text-sm text-white flex-1">
                          <span className="inline-flex items-center gap-2">
                            <IdentityImage src={m.media?.homeLogo} label={m.homeTeam} />
                            {m.homeTeam}
                          </span>
                        </span>
                        <span className="font-mono text-xs text-slate-500 font-bold">VS</span>
                        <span className="font-bold text-sm text-white flex-1 text-right">
                          <span className="inline-flex items-center justify-end gap-2">
                            {m.awayTeam}
                            <IdentityImage src={m.media?.awayLogo} label={m.awayTeam} />
                          </span>
                        </span>
                      </div>

                      <div className="mt-2 text-xs text-slate-400">
                        <span className="text-slate-500 font-medium">
                          Diffuseur indiqué par la source :{' '}
                        </span>
                        <span>{m.broadcasterHint || 'Diffuseur à confirmer'}</span>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-white/5 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 font-mono">
                        {verifiedChannels.length
                          ? `Source associée (${verifiedChannels[0].name})`
                          : 'Source de lecture non confirmée'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {m.id.startsWith('fm_') && (
                          <button
                            type="button"
                            onClick={() => setAnalyzingMatch(m)}
                            className="w-8 h-8 rounded-lg border bg-white/5 border-white/10 text-slate-400 hover:text-white flex items-center justify-center transition"
                            title="Statistiques & analyse"
                          >
                            <BarChart3 className="w-3.5 h-3.5 text-cyan-400" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => toggleSubscribe(m.id)}
                          className={`w-8 h-8 rounded-lg border flex items-center justify-center transition ${
                            sub
                              ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                              : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                          }`}
                          title={sub ? 'Retirer le rappel' : 'Me notifier au coup d’envoi'}
                        >
                          <BellRing className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <MatchVideoSearch match={m} />
                  </article>
                );
              })}

            {/* 3. TERMINÉS */}
            {(matchPhaseTab === 'all' || matchPhaseTab === 'finished') &&
              filteredFinishedMatches.slice(0, 15).map((m) => (
                <article
                  key={m.id}
                  className="bg-[#0e1422] border border-white/5 rounded-xl p-4 opacity-80"
                >
                  <div className="flex items-center justify-between text-xs mb-2 gap-2">
                    <span className="font-mono text-slate-400 truncate">
                      <span className="inline-flex items-center gap-2">
                        <IdentityImage
                          src={m.media?.competitionLogo}
                          label={m.league}
                          className="w-6 h-6"
                        />
                        {m.media?.countryFlag ? (
                          <IdentityImage
                            src={m.media.countryFlag}
                            label={m.media.countryName || 'Pays'}
                            className="w-5 h-4"
                          />
                        ) : m.media?.countryCode ? (
                          <span>{flagEmoji(m.media.countryCode)}</span>
                        ) : null}
                        {m.sport} · {m.league}
                      </span>
                    </span>
                    <span className="text-[10px] bg-slate-800 text-slate-400 px-2 py-0.5 rounded font-mono shrink-0">
                      Score final
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1">
                    <span className="text-sm font-semibold text-white flex-1">
                      <span className="inline-flex items-center gap-2">
                        <IdentityImage src={m.media?.homeLogo} label={m.homeTeam} />
                        {m.homeTeam}
                      </span>
                    </span>
                    <span className="font-mono text-sm font-bold text-slate-300 bg-white/5 px-2 py-0.5 rounded">
                      {m.homeScore || '—'} - {m.awayScore || '—'}
                    </span>
                    <span className="text-sm font-semibold text-white flex-1 text-right">
                      <span className="inline-flex items-center justify-end gap-2">
                        {m.awayTeam}
                        <IdentityImage src={m.media?.awayLogo} label={m.awayTeam} />
                      </span>
                    </span>
                  </div>
                </article>
              ))}

            {/* 4. REPORTÉS OU ANNULÉS */}
            {(matchPhaseTab === 'all' || matchPhaseTab === 'postponed') &&
              filteredPostponedMatches.map((m) => (
                <article
                  key={m.id}
                  className="bg-[#0e1422] border border-amber-500/20 rounded-xl p-4"
                >
                  <div className="flex items-center justify-between text-xs mb-2 gap-2">
                    <span className="font-mono text-slate-400 truncate">
                      <span className="inline-flex items-center gap-2">
                        <IdentityImage
                          src={m.media?.competitionLogo}
                          label={m.league}
                          className="w-6 h-6"
                        />
                        {m.media?.countryFlag ? (
                          <IdentityImage
                            src={m.media.countryFlag}
                            label={m.media.countryName || 'Pays'}
                            className="w-5 h-4"
                          />
                        ) : m.media?.countryCode ? (
                          <span>{flagEmoji(m.media.countryCode)}</span>
                        ) : null}
                        {m.sport} · {m.league}
                      </span>
                    </span>
                    <span className="text-[10px] bg-amber-500/10 text-amber-300 border border-amber-500/30 px-2 py-0.5 rounded font-bold uppercase shrink-0">
                      {m.phase === 'cancelled'
                        ? 'Annulé'
                        : m.phase === 'suspended'
                          ? 'Interrompu'
                          : 'Reporté'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1 text-sm font-bold text-slate-300">
                    <span>
                      <span className="inline-flex items-center gap-2">
                        <IdentityImage src={m.media?.homeLogo} label={m.homeTeam} />
                        {m.homeTeam}
                      </span>
                    </span>
                    <span className="text-xs text-amber-400 font-mono">
                      {m.phase === 'cancelled'
                        ? 'Annulé'
                        : m.phase === 'suspended'
                          ? 'Interrompu'
                          : 'Reporté'}
                    </span>
                    <span className="text-right">
                      <span className="inline-flex items-center justify-end gap-2">
                        {m.awayTeam}
                        <IdentityImage src={m.media?.awayLogo} label={m.awayTeam} />
                      </span>
                    </span>
                  </div>
                </article>
              ))}
          </div>

          {filteredUpcomingMatches.length > matchesVisible && (
            <div className="flex justify-center">
              <button
                type="button"
                className="min-h-10 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/10 px-5 text-xs font-bold text-slate-200 transition"
                onClick={() => setMatchesVisible((n) => n + 30)}
              >
                Voir plus de rencontres à venir ({filteredUpcomingMatches.length - matchesVisible} restantes)
              </button>
            </div>
          )}
        </section>

        {/* SECTION 5 : PORTAILS & FOURNISSEURS EXTERNES SUIVIS */}
        <section id="portails" className="scroll-mt-20 space-y-4 pt-4 border-t border-white/10">
          <h2 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
            <Radio className="w-5 h-5 text-cyan-400 shrink-0" />
            Portails & Fournisseurs Externes Suivis
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {STREAM_PORTALS.map((p) => (
              <a
                key={p.id}
                href={p.url}
                target="_blank"
                rel="noopener noreferrer"
                className="bg-[#0e1422] hover:bg-[#151c2e] border border-white/10 hover:border-cyan-400/40 rounded-xl px-4 py-3.5 flex items-center justify-between gap-3 transition"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white">{p.name}</p>
                  <p className="text-xs text-slate-400 truncate mt-0.5">{p.description}</p>
                </div>
                <ExternalLink className="w-4 h-4 text-cyan-400 shrink-0" />
              </a>
            ))}
          </div>
        </section>
      </main>

      {/* LECTEUR & MODALES */}
      <LiveStreamModal
        channel={playingChannel}
        playlist={playingPlaylist}
        match={playingMatch}
        sportsChannels={sportsChannels}
        allChannels={combinedChannels}
        channelHealth={channelHealth}
        countryName={
          playingChannel?.country
            ? countryNameMap.get(playingChannel.country.toLowerCase())
            : undefined
        }
        vpnSettings={vpnSettings}
        onOpenVpnSettings={handleOpenVpn}
        onDisableVpn={handleDisableVpn}
        onSelectChannel={handleSelectPlayingChannel}
        onClose={handleClosePlayer}
      />

      <VpnSettingsModal
        open={vpnOpen}
        settings={vpnSettings}
        onChangeSettings={(next, toastInfo) => {
          setVpnSettings(next);
          saveVpnSettings(next);
          if (toastInfo) {
            pushToast(toastInfo.title, toastInfo.message, toastInfo.tone);
          }
        }}
        onClose={() => setVpnOpen(false)}
      />

      <MatchAnalysisModal
        match={analyzingMatch}
        cachedAnalysis={analyzingMatch ? matchAnalyses[analyzingMatch.id] : undefined}
        onSaveAnalysis={(analysis) =>
          setMatchAnalyses((prev) => ({ ...prev, [analysis.matchId]: analysis }))
        }
        onWatchMatch={(m) => {
          setPlayingChannel(null);
          setPlayingPlaylist([]);
          setPlayingMatch(m);
        }}
        onClose={() => setAnalyzingMatch(null)}
      />

      <NotificationsModal
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        upcomingMatches={upcomingMatches}
        subscribedIds={subscribedIds}
        onToggleSubscribe={toggleSubscribe}
        history={notifHistory}
        nowMs={nowMs}
        timeZone={selectedTimezone}
      />

      {/* Pile de notifications Toast */}
      <div aria-live="polite" className="fixed bottom-4 right-4 z-[70] flex flex-col gap-2 w-[320px] max-w-[92vw]">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-4 py-3 rounded-lg border shadow-xl bg-[#0e1422]/95 backdrop-blur-md text-xs ${
              t.tone === 'success'
                ? 'border-emerald-500/40 text-emerald-100'
                : t.tone === 'warning'
                  ? 'border-amber-500/40 text-amber-100'
                  : 'border-cyan-500/40 text-slate-100'
            }`}
          >
            <p className="font-bold">{t.title}</p>
            <p className="text-slate-300 mt-0.5">{t.message}</p>
          </div>
        ))}
      </div>
      <OfflineIndicator />
    </div>
  );
}