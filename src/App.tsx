import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bell,
  BellRing,
  Clock,
  ExternalLink,
  Info,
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
  fetchFamelackChannels,
  fetchFamelackCountries,
  flagEmoji,
  normalizeSearchText,
  type FamelackChannel,
  type FamelackCountry,
} from '@/src/services/famelackApi';
import { STREAM_PORTALS, runMatchCollectorAgent } from '@/src/services/matchAgent';
import { reconcileFixtures } from '@/src/services/fixtureIdentity';
import { getChannelsForMatchesMap } from '@/src/services/channelMatcher';
import {
  formatVpnBadgeLabel,
  loadVpnSettings,
  saveVpnSettings,
  type VpnSettings,
} from '@/src/services/vpnApi';
import { IdentityImage } from '@/src/components/IdentityImage';
import { LiveStreamModal } from '@/src/components/LiveStreamModal';
import { MatchAnalysisModal } from '@/src/components/MatchAnalysisModal';
import { MatchVideoSearch } from '@/src/components/MatchVideoSearch';
import { NotificationsModal } from '@/src/components/NotificationsModal';
import { OfflineIndicator } from '@/src/components/OfflineIndicator';
import { UnifiedChannelsPalette } from '@/src/components/UnifiedChannelsPalette';
import { VpnSettingsModal } from '@/src/components/VpnSettingsModal';
import type {
  ChannelHealth,
  CollectedMatch,
  MatchAnalysis,
  NotificationHistoryItem,
  ToastMessage,
} from '@/src/types/tv';

const LIVE_PAGE_SIZE = 6;
const UPCOMING_PAGE_SIZE = 12;
const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const KICKOFF_GRACE_MS = 15 * 60 * 1000;

function dayKeyInTz(ms: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(ms));
  } catch {
    const d = new Date(ms);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  }
}

const SUPPORTED_TIMEZONES = [
  { value: 'Africa/Porto-Novo', label: 'Bénin (Porto-Novo / Cotonou) UTC+1', short: 'Heure de Porto-Novo' },
  { value: 'Europe/Paris', label: 'France / Europe (Paris) UTC+1/UTC+2', short: 'Heure de Paris' },
  { value: 'UTC', label: 'Temps Universel Coordonné (UTC)', short: 'Heure UTC' },
  { value: 'Africa/Lagos', label: 'Nigéria (Lagos) UTC+1', short: 'Heure de Lagos' },
  { value: 'America/New_York', label: 'USA (New York) UTC-5', short: 'Heure de New York' },
];

export default function App() {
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

  // Filtres globaux & Programme Matchs
  const [globalQuery, setGlobalQuery] = useState('');
  const [matchQuery, setMatchQuery] = useState('');
  const [matchPhaseTab, setMatchPhaseTab] = useState<
    'all' | 'live' | 'upcoming' | 'finished' | 'postponed'
  >('all');
  const [liveVisible, setLiveVisible] = useState(LIVE_PAGE_SIZE);
  const [upcomingVisible, setUpcomingVisible] = useState(UPCOMING_PAGE_SIZE);

  // État unifié Chaînes TV Monde + Foot/Sport
  const [countries, setCountries] = useState<FamelackCountry[]>([]);
  const [selectedCountry, setSelectedCountry] = useState<string>('all');
  const [worldChannels, setWorldChannels] = useState<FamelackChannel[]>([]);
  const [worldStatus, setWorldStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [footPoolChannels, setFootPoolChannels] = useState<FamelackChannel[]>([]);

  // État des Matchs Réconciliés
  const [liveMatches, setLiveMatches] = useState<CollectedMatch[]>([]);
  const [upcomingMatches, setUpcomingMatches] = useState<CollectedMatch[]>([]);
  const [finishedMatches, setFinishedMatches] = useState<CollectedMatch[]>([]);
  const [postponedMatches, setPostponedMatches] = useState<CollectedMatch[]>([]);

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
  const [matchAnalyses, setMatchAnalyses] = useState<Record<string, MatchAnalysis>>({});

  // Références de verrouillage
  const agentExecutionLock = useRef(false);
  const pipelineAbortRef = useRef<AbortController | null>(null);
  const notifiedKickoffsRef = useRef(new Set<string>());
  const [collectionError, setCollectionError] = useState<string | null>(null);
  const [collectionStale, setCollectionStale] = useState(false);
  const liveMatchesRef = useRef<CollectedMatch[]>([]);
  const isWatchingVideoRef = useRef(false);
  isWatchingVideoRef.current = Boolean(playingChannel || playingMatch);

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

  // Collecteur matchs (mis en pause pendant la lecture vidéo pour préserver la fluidité TV)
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
      setNowMs(Date.now());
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
      if (!isWatchingVideoRef.current) {
        await runMultiAgentPipeline();
      }
      if (!stopped) {
        timer = setTimeout(
          tick,
          document.hidden ? 120_000 : liveMatchesRef.current.length ? 45_000 : 75_000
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

  // Liste légère des pays
  useEffect(() => {
    fetchFamelackCountries().then(setCountries).catch(() => {});
  }, []);

  // Chargement léger d'un seul pays à la fois ('fr' par défaut quand 'all')
  useEffect(() => {
    let cancelled = false;
    setWorldStatus('loading');
    const targetCountry = selectedCountry === 'all' ? 'fr' : selectedCountry;
    fetchFamelackChannels(targetCountry, 'all')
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
  }, [selectedCountry]);

  // Map des codes pays -> noms de pays
  const countryNameMap = useMemo(() => {
    const map = new Map<string, string>();
    countries.forEach((c) => map.set(c.code.toLowerCase(), c.country));
    return map;
  }, [countries]);

  // Pool global dédupliqué (Foot/Sport + TV Monde du pays sélectionné)
  const combinedChannels = useMemo(() => {
    const map = new Map<string, FamelackChannel>();
    [...footPoolChannels, ...worldChannels].forEach((ch) => {
      if (!map.has(ch.nanoid)) map.set(ch.nanoid, ch);
    });
    return Array.from(map.values());
  }, [footPoolChannels, worldChannels]);

  // Maintien léger de l'horloge (1 fois/min hors modale) pour la fenêtre glissante de 5h
  useEffect(() => {
    const intervalMs = notifOpen ? 1000 : 60_000;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (subscribedIds.size > 0) {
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
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [notifOpen, upcomingMatches, subscribedIds, pushToast]);

  const normalizedGlobalQuery = useMemo(() => normalizeSearchText(globalQuery), [globalQuery]);
  const normalizedMatchQuery = useMemo(() => normalizeSearchText(matchQuery), [matchQuery]);

  // Réinitialiser la pagination des matchs lorsque la recherche ou l'onglet change
  useEffect(() => {
    setLiveVisible(LIVE_PAGE_SIZE);
    setUpcomingVisible(UPCOMING_PAGE_SIZE);
  }, [normalizedGlobalQuery, normalizedMatchQuery, matchPhaseTab]);

  // Filtrage utilisateur des matchs (selon recherche globale + recherche matchs)
  const applyUserFilters = useCallback(
    (list: CollectedMatch[]) => {
      const qGlobal = normalizedGlobalQuery;
      const qMatch = normalizedMatchQuery;
      const matchesToken = (m: CollectedMatch, q: string) =>
        normalizeSearchText(m.homeTeam).includes(q) ||
        normalizeSearchText(m.awayTeam).includes(q) ||
        normalizeSearchText(m.league).includes(q) ||
        normalizeSearchText(m.broadcasterHint ?? '').includes(q) ||
        normalizeSearchText(m.media?.countryName ?? '').includes(q);

      return list.filter((m) => {
        if (m.sport !== 'Football') return false;
        if (qGlobal && !matchesToken(m, qGlobal)) return false;
        if (qMatch && !matchesToken(m, qMatch)) return false;
        return true;
      });
    },
    [normalizedGlobalQuery, normalizedMatchQuery]
  );

  const filteredLiveMatches = useMemo(() => applyUserFilters(liveMatches), [liveMatches, applyUserFilters]);

  // Matchs à venir réduits aux matchs du jour dans les 5h avant le coup d'envoi
  const filteredUpcomingMatches = useMemo(() => {
    const todayKey = dayKeyInTz(nowMs, selectedTimezone);
    return applyUserFilters(upcomingMatches).filter((m) => {
      if (!Number.isFinite(m.startTimeMs) || m.startTimeMs <= 0) return false;
      const diff = m.startTimeMs - nowMs;
      if (diff < -KICKOFF_GRACE_MS || diff > FIVE_HOURS_MS) return false;
      return dayKeyInTz(m.startTimeMs, selectedTimezone) === todayKey;
    });
  }, [upcomingMatches, applyUserFilters, nowMs, selectedTimezone]);

  const filteredFinishedMatches = useMemo(
    () => applyUserFilters(finishedMatches),
    [finishedMatches, applyUserFilters]
  );
  const filteredPostponedMatches = useMemo(
    () => applyUserFilters(postponedMatches),
    [postponedMatches, applyUserFilters]
  );

  const visibleLiveMatches = useMemo(
    () => filteredLiveMatches.slice(0, liveVisible),
    [filteredLiveMatches, liveVisible]
  );

  const visibleUpcomingMatches = useMemo(
    () => filteredUpcomingMatches.slice(0, upcomingVisible),
    [filteredUpcomingMatches, upcomingVisible]
  );

  const matchChannelsMap = useMemo(() => {
    const visibleMatches = [...visibleLiveMatches, ...visibleUpcomingMatches];
    return getChannelsForMatchesMap(visibleMatches, combinedChannels, channelHealth, 12);
  }, [visibleLiveMatches, visibleUpcomingMatches, combinedChannels, channelHealth]);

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

  return (
    <div
      id="top"
      className="min-h-screen bg-[#070a10] text-slate-100 flex flex-col font-sans selection:bg-cyan-500 selection:text-black"
    >
      {/* ===== EN-TÊTE DU SITE (sans backdrop-blur pour éviter les gels sur Smart TV) ===== */}
      <header className="sticky top-0 z-40 bg-[#070a10] border-b border-white/10 px-3 sm:px-6 py-2.5">
        <div className="max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 lg:gap-6">
          <div className="flex items-center justify-between gap-4 min-w-0">
            <a
              href="#top"
              className="flex items-center gap-2.5 text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none rounded"
            >
              <IdentityImage
                src="/glorygraphic-logo.png"
                label="GLORY GRAPHIC"
                className="w-9 h-9 sm:w-10 sm:h-10 bg-white p-1"
              />
              <span>
                GLORY<span className="text-cyan-400">GRAPHIC</span> TV
              </span>
            </a>

            <nav className="hidden md:flex items-center gap-2 text-xs sm:text-sm font-semibold text-slate-300">
              <a
                href="#chaines"
                className="px-3 py-1.5 rounded-lg hover:bg-white/10 hover:text-cyan-300 transition whitespace-nowrap shrink-0"
              >
                TV Monde & Sport
              </a>
              <a
                href="#matchs"
                className="px-3 py-1.5 rounded-lg hover:bg-white/10 hover:text-white transition whitespace-nowrap shrink-0"
              >
                Matchs
              </a>
              <a
                href="#portails"
                className="px-3 py-1.5 rounded-lg hover:bg-white/10 hover:text-white transition whitespace-nowrap shrink-0"
              >
                Sites Foot
              </a>
            </nav>
          </div>

          {/* Contrôles droite : VPN, Fuseau, Actualiser */}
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
            <a
              href="#chaines"
              className="px-3 py-1.5 rounded-lg bg-[#111722] border border-white/10 hover:text-cyan-300 whitespace-nowrap shrink-0"
            >
              TV Monde & Sport
            </a>
            <a
              href="#matchs"
              className="px-3 py-1.5 rounded-lg bg-[#111722] border border-white/10 hover:text-white whitespace-nowrap shrink-0"
            >
              Matchs
            </a>
            <a
              href="#portails"
              className="px-3 py-1.5 rounded-lg bg-[#111722] border border-white/10 hover:text-white whitespace-nowrap shrink-0"
            >
              Sites Foot
            </a>
          </nav>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 py-5 sm:py-6 space-y-8 flex-1">
        {/* BARRE DE RECHERCHE RAPIDE */}
        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={2.2}
            />
            <input
              type="search"
              value={globalQuery}
              onChange={(e) => setGlobalQuery(e.target.value)}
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

        {/* ACCÈS RAPIDE UNIFIÉ (3 CARTES ESSENTIELLES) */}
        <section aria-label="Accès rapide" className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-3.5">
          <a
            href="#chaines"
            className="bg-[#0e1422] hover:bg-[#141c2f] border border-cyan-400/35 hover:border-cyan-400/70 rounded-xl p-4 transition flex flex-col justify-between gap-1.5"
          >
            <span className="text-xs font-bold text-cyan-300 flex items-center gap-2">
              <Tv className="w-4 h-4 shrink-0" strokeWidth={2.2} />
              <span>TV Monde, Zone Foot & Sport</span>
            </span>
            <p className="text-sm sm:text-base font-extrabold text-white">
              {combinedChannels.length > 0
                ? `${combinedChannels.length.toLocaleString('fr-FR')} chaînes uniques`
                : '2 000+ chaînes en direct'}
            </p>
            <p className="text-xs text-slate-400 truncate">
              Pays, langues & sports réunis en une palette
            </p>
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
              {filteredLiveMatches.length} en direct · {filteredUpcomingMatches.length} à venir (≤ 5h)
            </p>
            <p className="text-xs text-slate-400 truncate">Matchs du jour (≤ 5h) & direct filtrable</p>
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
        </section>

        {/* ===== PALETTE UNIFIÉE : TV MONDE + ZONE FOOT + CHAÎNES SPORT ===== */}
        <UnifiedChannelsPalette
          globalQuery={globalQuery}
          countries={countries}
          countryNameMap={countryNameMap}
          selectedCountry={selectedCountry}
          onChangeCountry={setSelectedCountry}
          worldChannels={worldChannels}
          worldStatus={worldStatus}
          channelHealth={channelHealth}
          onUpdateHealth={handleUpdateHealth}
          onSelectChannel={(ch, playlist) => {
            setPlayingMatch(null);
            setPlayingPlaylist(playlist);
            setPlayingChannel(ch);
          }}
          onFootChannelsLoaded={setFootPoolChannels}
        />

        {/* ===== PROGRAMME & MATCHS EN DIRECT ===== */}
        <section id="matchs" className="scroll-mt-20 space-y-5 pt-4 border-t border-white/10">
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-xl sm:text-2xl font-display font-bold text-white flex items-center gap-2.5">
                <Trophy className="w-5 h-5 sm:w-6 sm:h-6 text-cyan-400 shrink-0" />
                <span>Programme & Matchs en Direct ({currentTzMeta.short})</span>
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
                À venir ≤ 5h ({filteredUpcomingMatches.length})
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

          {/* Barre de recherche dédiée pour filtrer les matchs en direct et à venir */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-[#0e1422] border border-white/10 rounded-xl p-2.5 sm:p-3">
            <div className="relative flex-1 min-w-0">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={2.2}
              />
              <input
                type="search"
                value={matchQuery}
                onChange={(e) => setMatchQuery(e.target.value)}
                placeholder="Filtrer les matchs en direct ou du jour (équipe, ligue, pays)…"
                aria-label="Filtrer les matchs en direct et à venir"
                className="w-full min-h-10 bg-[#111722] border border-white/15 focus:border-cyan-400/70 rounded-lg pl-9 pr-3 text-xs sm:text-sm text-white placeholder:text-slate-500 outline-none"
              />
            </div>
            <p className="text-xs text-slate-400 whitespace-nowrap shrink-0 px-1">
              Affichage :{' '}
              <span className="text-red-300 font-semibold font-mono-tabular">
                {visibleLiveMatches.length}/{filteredLiveMatches.length} direct
              </span>
              {' · '}
              <span className="text-amber-300 font-semibold font-mono-tabular">
                {visibleUpcomingMatches.length}/{filteredUpcomingMatches.length} à venir (≤ 5h)
              </span>
            </p>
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

          {matchPhaseTab === 'upcoming' && upcomingMatches.length > 0 && filteredUpcomingMatches.length === 0 && (
            <p className="text-sm text-slate-400 bg-[#0e1422] border border-white/10 rounded-xl p-4">
              Aucun match prévu dans les 5 prochaines heures aujourd’hui.
            </p>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 sm:gap-4">
            {/* 1. EN DIRECT (réduit par lot suivant selon la recherche) */}
            {(matchPhaseTab === 'all' || matchPhaseTab === 'live') &&
              visibleLiveMatches.map((m) => {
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
                        <span className="text-[11px] font-bold uppercase text-red-400 shrink-0">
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
                        <span className="text-slate-500 font-medium">Diffuseur : </span>
                        <span>{m.broadcasterHint || 'À confirmer'}</span>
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
                          className="flex-1 bg-cyan-400 hover:bg-cyan-300 text-black text-xs font-bold py-2 px-3 rounded-lg transition"
                        >
                          <span className="flex items-center justify-center gap-2">
                            <Play className="w-4 h-4 fill-current shrink-0" />
                            <span className="truncate">Lire ({verifiedChannels[0]?.name})</span>
                          </span>
                        </button>
                      ) : (
                        <div className="flex-1 text-[11px] text-slate-500 font-mono flex items-center gap-1.5">
                          <Info className="w-4 h-4 text-slate-400 shrink-0" />
                          <span>Aucune source confirmée.</span>
                        </div>
                      )}

                      {m.id.startsWith('fm_') && (
                        <button
                          type="button"
                          onClick={() => setAnalyzingMatch(m)}
                          className="px-2.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 shrink-0"
                          title="Statistiques & analyse"
                        >
                          <span className="flex items-center justify-center">
                            <BarChart3 className="w-4 h-4 text-cyan-400" />
                          </span>
                        </button>
                      )}
                    </div>
                    <MatchVideoSearch match={m} />
                  </article>
                );
              })}

            {/* 2. À VENIR (matchs du jour dans les 5h avant le coup d'envoi) */}
            {(matchPhaseTab === 'all' || matchPhaseTab === 'upcoming') &&
              visibleUpcomingMatches.map((m) => {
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
                        <span className="text-[11px] font-bold text-amber-300 shrink-0 font-mono-tabular">
                          {date} · {time}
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
                        <span className="text-slate-500 font-medium">Diffuseur : </span>
                        <span>{m.broadcasterHint || 'À confirmer'}</span>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-white/5 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 font-mono truncate">
                        {verifiedChannels.length
                          ? `Source (${verifiedChannels[0].name})`
                          : 'Source à confirmer'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {m.id.startsWith('fm_') && (
                          <button
                            type="button"
                            onClick={() => setAnalyzingMatch(m)}
                            className="w-9 h-9 rounded-lg border bg-white/5 border-white/10 text-slate-400 hover:text-white transition"
                            title="Statistiques & analyse"
                          >
                            <span className="flex items-center justify-center w-full h-full">
                              <BarChart3 className="w-4 h-4 text-cyan-400" />
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => toggleSubscribe(m.id)}
                          className={`w-9 h-9 rounded-lg border transition ${
                            sub
                              ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                              : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                          }`}
                          title={sub ? 'Retirer le rappel' : 'Me notifier au coup d’envoi'}
                        >
                          <span className="flex items-center justify-center w-full h-full">
                            <BellRing className="w-4 h-4" />
                          </span>
                        </button>
                      </div>
                    </div>
                    <MatchVideoSearch match={m} />
                  </article>
                );
              })}

            {/* 3. TERMINÉS (affichés dans l'onglet Terminés pour garder le direct léger) */}
            {matchPhaseTab === 'finished' &&
              filteredFinishedMatches.slice(0, 12).map((m) => (
                <article
                  key={m.id}
                  className="bg-[#0e1422] border border-white/5 rounded-xl p-4 opacity-85"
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
                    <span className="text-[11px] text-slate-400 font-mono shrink-0">Terminé</span>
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

            {/* 4. REPORTÉS OU ANNULÉS (affichés dans l'onglet Reportés pour garder le direct léger) */}
            {matchPhaseTab === 'postponed' &&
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
                    <span className="text-[11px] text-amber-300 font-bold uppercase shrink-0">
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

          {((matchPhaseTab === 'all' || matchPhaseTab === 'live') &&
            filteredLiveMatches.length > liveVisible) ||
          ((matchPhaseTab === 'all' || matchPhaseTab === 'upcoming') &&
            filteredUpcomingMatches.length > upcomingVisible) ? (
            <div className="flex items-center justify-center gap-3 flex-wrap">
              {(matchPhaseTab === 'all' || matchPhaseTab === 'live') &&
                filteredLiveMatches.length > liveVisible && (
                  <button
                    type="button"
                    className="min-h-10 rounded-lg bg-[#111722] hover:bg-white/10 border border-red-500/35 px-5 text-xs font-bold text-red-200 transition"
                    onClick={() => setLiveVisible((n) => n + LIVE_PAGE_SIZE)}
                  >
                    Suivant · Directs ({filteredLiveMatches.length - liveVisible} restants)
                  </button>
                )}

              {(matchPhaseTab === 'all' || matchPhaseTab === 'upcoming') &&
                filteredUpcomingMatches.length > upcomingVisible && (
                  <button
                    type="button"
                    className="min-h-10 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/15 px-5 text-xs font-bold text-slate-200 transition"
                    onClick={() => setUpcomingVisible((n) => n + UPCOMING_PAGE_SIZE)}
                  >
                    Suivant · À venir ≤ 5h ({filteredUpcomingMatches.length - upcomingVisible} restants)
                  </button>
                )}
            </div>
          ) : null}
        </section>

        {/* PORTAILS & FOURNISSEURS EXTERNES */}
        <section id="portails" className="scroll-mt-20 space-y-4 pt-4 border-t border-white/10">
          <h2 className="text-xl sm:text-2xl font-display font-bold text-white flex items-center gap-2">
            <Radio className="w-5 h-5 text-cyan-400 shrink-0" />
            <span>Portails & Fournisseurs Externes</span>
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
        sportsChannels={footPoolChannels}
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

      {/* Pile de notifications Toast (sans backdrop-blur) */}
      <div
        aria-live="polite"
        className="fixed bottom-4 right-4 z-[70] flex flex-col gap-2 w-[320px] max-w-[92vw]"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-4 py-3 rounded-lg border shadow-xl bg-[#0e1422] text-xs ${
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