import { MatchVideoSearch } from '@/src/components/MatchVideoSearch';
import { IdentityImage } from '@/src/components/IdentityImage';
import { reconcileFixtures } from '@/src/services/fixtureIdentity';
import { getChannelsForMatch } from '@/src/services/channelMatcher';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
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
  MapPinOff,
  MonitorPlay,
  Play,
  Radio,
  RefreshCw,
  Search,
  ShieldAlert,
  Trophy,
  Tv,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  FAMELACK_CATEGORIES,
  fetchAllSportsChannels,
  fetchFamelackChannels,
  fetchFamelackCountries,
  flagEmoji,
  languageLabel,
  type FamelackCategory,
  type FamelackChannel,
  type FamelackCountry,
} from '@/src/services/famelackApi';
import { fetchHuhuChannels, type HuhuGroup } from '@/src/services/huhuApi';
import { STREAM_PORTALS, runMatchCollectorAgent } from '@/src/services/matchAgent';
import { runFluidityAgent } from '@/src/services/fluidityAgent';
import { runMatchAnalysisAgent } from '@/src/services/analysisAgent';
import { runRadarSportAgent } from '@/src/services/radarSportAgent';
import { LiveStreamModal } from '@/src/components/LiveStreamModal';
import { MatchAnalysisModal } from '@/src/components/MatchAnalysisModal';
import { NotificationsModal } from '@/src/components/NotificationsModal';
import { OfflineIndicator } from '@/src/components/OfflineIndicator';
import { PWAInstallButton } from '@/src/components/PWAInstallButton';
import { SmartTVGuidePage } from '@/src/components/SmartTVGuidePage';
import type {
  ChannelHealth,
  CollectedMatch,
  MatchAnalysis,
  NotificationHistoryItem,
  ToastMessage,
} from '@/src/types/tv';

const PAGE_SIZE = 30;
const SPORT_PAGE_SIZE = 30;

// Configuration des fuseaux horaires supportés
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
    } catch {}
  };

  // Filtres globaux
  const [globalQuery, setGlobalQuery] = useState('');
  const [activeSportTab, setActiveSportTab] = useState<'Tous' | 'Football' | 'Basketball' | 'Tennis' | 'Autres'>('Football');

  // Classification stricte en 4 catégories de statut (Direct, À venir, Terminés, Reportés/Annulés)
  const [matchPhaseTab, setMatchPhaseTab] = useState<'all' | 'live' | 'upcoming' | 'finished' | 'postponed'>('all');

  // État Famelack (Section 1)
  const [countries, setCountries] = useState<FamelackCountry[]>([]);
  const [selectedCountry, setSelectedCountry] = useState('fr');
  const [selectedCategory, setSelectedCategory] = useState<FamelackCategory>('all');
  const [selectedLanguage, setSelectedLanguage] = useState('all');
  const [worldChannels, setWorldChannels] = useState<FamelackChannel[]>([]);
  const [worldStatus, setWorldStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [worldVisible, setWorldVisible] = useState(PAGE_SIZE);

  // État Huhu.to & Sports (Section 2)
  const [sportsChannels, setSportsChannels] = useState<FamelackChannel[]>([]);
  const [huhuChannels, setHuhuChannels] = useState<FamelackChannel[]>([]);
  const [huhuGroups, setHuhuGroups] = useState<HuhuGroup[]>([]);
  const [huhuGroupFilter, setHuhuGroupFilter] = useState('all');
  const [huhuNextCursor, setHuhuNextCursor] = useState<number | null>(null);
  const [huhuHasMore, setHuhuHasMore] = useState(false);
  const [huhuLoadingMore, setHuhuLoadingMore] = useState(false);
  const [section2Source, setSection2Source] = useState<'all' | 'huhu' | 'famelack'>('all');
  const [sportsStatus, setSportsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [sportsCountryFilter, setSportsCountryFilter] = useState('all');
  const [sportsVisible, setSportsVisible] = useState(SPORT_PAGE_SIZE);
  const [matchesVisible, setMatchesVisible] = useState(30);

  // État des Matchs Réconciliés par l'Équipe d'Agents (Section 3)
  const [liveMatches, setLiveMatches] = useState<CollectedMatch[]>([]);
  const [upcomingMatches, setUpcomingMatches] = useState<CollectedMatch[]>([]);
  const [finishedMatches, setFinishedMatches] = useState<CollectedMatch[]>([]);
  const [postponedMatches, setPostponedMatches] = useState<CollectedMatch[]>([]);

  // Télémétrie et traçabilité des agents
  const [agentAudit, setAgentAudit] = useState({
    agent1LastRun: 0,
    agent2LastRun: 0,
    agent3LastRun: 0,
    agent4LastRun: 0,
    activeFeedsCount: 0,
    rejectedMismatchesCount: 0,
    collisionsPreventedCount: 0,
  });

  const [nowMs, setNowMs] = useState(() => Date.now());

  // Modales, Player et Notifications
  const [playingChannel, setPlayingChannel] = useState<FamelackChannel | null>(null);
  const [playingMatch, setPlayingMatch] = useState<CollectedMatch | null>(null);
  const [analyzingMatch, setAnalyzingMatch] = useState<CollectedMatch | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [subscribedIds, setSubscribedIds] = useState<Set<string>>(() => new Set());
  const [notifHistory, setNotifHistory] = useState<NotificationHistoryItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Santé des flux & Analyses
  const [channelHealth, setChannelHealth] = useState<Record<string, ChannelHealth>>({});
  const [sortByFluidity, setSortByFluidity] = useState(false);
  const [matchAnalyses, setMatchAnalyses] = useState<Record<string, MatchAnalysis>>({});

  // Références de verrouillage et pools de données
  const agentExecutionLock = useRef(false);
  const pipelineAbortRef = useRef<AbortController | null>(null);
  const notifiedKickoffsRef = useRef(new Set<string>());
  const [collectionError, setCollectionError] = useState<string | null>(null);
  const [collectionStale, setCollectionStale] = useState(false);
  const channelsPoolRef = useRef<FamelackChannel[]>([]);
  const matchesPoolRef = useRef<CollectedMatch[]>([]);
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

  // Formatage horaire unifié dans le fuseau sélectionné
  const formatDateTime = useCallback(
    (timestampMs: number) => {
      try {
        if (!Number.isFinite(timestampMs) || timestampMs <= 0) return {time: 'À confirmer', date: 'Date à confirmer'};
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

  // Deux connecteurs de données, un rapprochement et une résolution événementielle.
  const runMultiAgentPipeline = useCallback(async () => {
    if (agentExecutionLock.current) return;
    agentExecutionLock.current = true;
    const controller = new AbortController(); pipelineAbortRef.current = controller;
    try {
      const raw = await runMatchCollectorAgent(controller.signal);
      if (controller.signal.aborted) return;
      const matches = reconcileFixtures([...raw.liveMatches, ...raw.upcomingMatches, ...raw.recentMatches]).filter(m => m.sport === 'Football');
      const live = matches.filter(m => m.phase === 'live');
      setLiveMatches(live); liveMatchesRef.current = live;
      setUpcomingMatches(matches.filter(m => m.phase === 'upcoming' || m.phase === 'unknown').sort((a,b) => (a.startTimeMs || Infinity) - (b.startTimeMs || Infinity)));
      setFinishedMatches(matches.filter(m => m.phase === 'finished').sort((a,b) => b.startTimeMs - a.startTimeMs));
      setPostponedMatches(matches.filter(m => ['postponed','cancelled','suspended'].includes(m.phase)));
      setCollectionError(null); setCollectionStale(!!raw.stale);
      setAgentAudit({agent1LastRun: raw.collectedAt, agent2LastRun: raw.collectedAt, agent3LastRun: 0,
        agent4LastRun: Date.now(), activeFeedsCount: raw.onlineFeedsCount, rejectedMismatchesCount: 0, collisionsPreventedCount: 0});
    } catch (err) {
      if (!controller.signal.aborted) {setCollectionError('Actualisation indisponible. Le dernier programme reçu est conservé.');setCollectionStale(true);}
    } finally { if(pipelineAbortRef.current === controller) pipelineAbortRef.current = null; agentExecutionLock.current = false; }
  }, []);

  useEffect(() => {
    let stopped = false; let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      await runMultiAgentPipeline();
      if (!stopped) timer = setTimeout(tick, document.hidden ? 120_000 : liveMatchesRef.current.length ? 30_000 : 60_000);
    };
    void tick();
    return () => {stopped = true; clearTimeout(timer); pipelineAbortRef.current?.abort();};
  }, [runMultiAgentPipeline]);

  // Synchronisation des chaînes de référence
  useEffect(() => {
    fetchFamelackCountries().then(setCountries).catch(() => {});
    fetchAllSportsChannels().then(setSportsChannels).catch(() => {});
  }, []);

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

  // Maintien du pool global de chaînes pour les agents
  const combinedChannels = useMemo(() => {
    return [...new Map([...huhuChannels, ...sportsChannels, ...worldChannels].map(ch => [ch.nanoid,ch])).values()];
  }, [huhuChannels, sportsChannels, worldChannels]);

  useEffect(() => {
    channelsPoolRef.current = combinedChannels;
  }, [combinedChannels]);

  // Compteur 1s pour alertes coup d'envoi
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      upcomingMatches.forEach((m) => {
        if (subscribedIds.has(m.id) && Number.isFinite(m.startTimeMs) && m.startTimeMs <= now && now - m.startTimeMs < 120_000 && !notifiedKickoffsRef.current.has(m.id)) {
          notifiedKickoffsRef.current.add(m.id);
          pushToast(`Horaire prévu : ${m.homeTeam} vs ${m.awayTeam}`, `${m.league} : le début effectif reste à confirmer.`, 'info');
        }
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [upcomingMatches, subscribedIds, pushToast]);

  // Filtrage utilisateur par Sport & Recherche textuelle
  const applyUserFilters = useCallback(
    (list: CollectedMatch[]) => {
      const q = globalQuery.trim().toLowerCase();
      return list.filter((m) => {
        if (activeSportTab !== 'Tous' && m.sport !== activeSportTab) return false;
        if (!q) return true;
        return (
          m.homeTeam.toLowerCase().includes(q) ||
          m.awayTeam.toLowerCase().includes(q) ||
          m.league.toLowerCase().includes(q)
        );
      });
    },
    [activeSportTab, globalQuery]
  );

  const filteredLiveMatches = useMemo(() => applyUserFilters(liveMatches), [liveMatches, applyUserFilters]);
  const filteredUpcomingMatches = useMemo(() => applyUserFilters(upcomingMatches), [upcomingMatches, applyUserFilters]);
  const filteredFinishedMatches = useMemo(() => applyUserFilters(finishedMatches), [finishedMatches, applyUserFilters]);
  const filteredPostponedMatches = useMemo(() => applyUserFilters(postponedMatches), [postponedMatches, applyUserFilters]);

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

  return (
    <div className="min-h-screen bg-[#070a10] text-slate-100 flex flex-col font-sans selection:bg-cyan-500 selection:text-black">
      {/* ===== EN-TÊTE DU SITE ===== */}
      <header className="sticky top-0 z-40 bg-[#070a10]/95 backdrop-blur-md border-b border-white/10 px-4 sm:px-6 min-h-16 py-3 flex flex-wrap items-center justify-between gap-4">
        <a
          href="#top"
          className="flex items-center gap-3 text-lg font-bold tracking-tight text-white whitespace-nowrap focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none rounded"
        >
          <IdentityImage src="/glorygraphic-logo.png" label="GLORY GRAPHIC" className="w-10 h-10 bg-white p-1" />
          <span>
            GLORY<span className="text-cyan-400">GRAPHIC</span> TV
          </span>
        </a>

        {/* Audit des Agents & Sélecteur de Fuseau */}
        <div className="flex items-center gap-3 flex-wrap">
          {/* Badge Télémétrique Agent 4 */}
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs font-mono text-emerald-300">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
            <span>Programme football · {agentAudit.activeFeedsCount} flux de données</span>
          </div>

          {/* Sélecteur de Fuseau Réactif */}
          <div className="flex items-center gap-1.5 bg-[#111722] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs">
            <Clock className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <select
              value={selectedTimezone}
              onChange={(e) => handleTimezoneChange(e.target.value)}
              className="bg-transparent text-slate-200 font-mono text-xs outline-none cursor-pointer"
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
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-cyan-300 transition focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none"
            title="Relancer immédiatement l'analyse des 4 agents"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Actualiser l’agent</span>
          </button>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-10 flex-1">
        {/* BARRE DE RECHERCHE RAPIDE */}
        <section className="flex items-center justify-between gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[260px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={globalQuery}
              onChange={(e) => setGlobalQuery(e.target.value)}
              placeholder="Rechercher une équipe, compétition, pays…"
              className="w-full min-h-11 bg-[#0e1422] border border-white/10 focus:border-cyan-400/60 rounded-xl pl-10 pr-4 text-sm text-white placeholder:text-slate-500 outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setUnreadCount(0);
                setNotifOpen(true);
              }}
              className="min-h-11 flex items-center gap-2 px-4 rounded-xl bg-[#0e1422] hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none"
            >
              <Bell className="w-4 h-4 text-cyan-400" />
              Rappels coup d’envoi
            </button>
          </div>
        </section>

        <section id="monde" className="space-y-3">
          <h2 className="text-xl font-bold">Chaînes TV du monde</h2>
          <select aria-label="Pays des chaînes" value={selectedCountry} onChange={e => {setSelectedCountry(e.target.value);setWorldVisible(PAGE_SIZE);}} className="bg-slate-900 p-2 rounded">
            {countries.map(c => <option key={c.code} value={c.code}>{c.country}</option>)}
          </select>
          {worldStatus === 'error' && <p>Catalogue temporairement indisponible.</p>}
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">{worldChannels.filter(ch => !globalQuery || ch.name.toLowerCase().includes(globalQuery.toLowerCase())).slice(0,worldVisible).map(ch => <button key={ch.nanoid} className="text-left bg-slate-900 rounded-lg p-3" onClick={() => {setPlayingMatch(null);setPlayingChannel(ch);}}>{flagEmoji(ch.country)} {ch.name}</button>)}</div>
          {worldChannels.length > worldVisible && <button onClick={() => setWorldVisible(n => n + PAGE_SIZE)}>Afficher plus</button>}
        </section>
        <section id="sport-tv" className="space-y-3">
          <h2 className="text-xl font-bold">Catalogue de chaînes sportives — programme à vérifier</h2>
          <p className="text-xs text-slate-400">Ce catalogue général n'est pas une liste de diffuseurs confirmés des matchs.</p>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">{combinedChannels.filter(ch => /sport|football|bein|espn|dazn|eurosport/i.test(`${ch.name} ${ch.groupLabel || ''}`)).filter(ch => !globalQuery || ch.name.toLowerCase().includes(globalQuery.toLowerCase())).slice(0,sportsVisible).map(ch => <button key={ch.nanoid} className="text-left bg-slate-900 rounded-lg p-3" onClick={() => {setPlayingMatch(null);setPlayingChannel(ch);}}>{flagEmoji(ch.country)} {ch.name}</button>)}</div>
          {combinedChannels.length > sportsVisible && <button onClick={() => setSportsVisible(n => n + SPORT_PAGE_SIZE)}>Afficher plus</button>}
        </section>
        {/* ===== SECTION 3 : RENCONTRES ET DIRECTS VÉRIFIÉS ===== */}
        <section id="matchs" className="space-y-5">
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              {/* Titre dynamique dépendant rigoureusement du fuseau horaire sélectionné */}
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white flex items-center gap-2.5">
                <Trophy className="w-6 h-6 text-cyan-400 shrink-0" />
                Programme & Matchs en Direct ({currentTzMeta.short})
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                Dernier programme reçu :{' '}
                {agentAudit.agent1LastRun ? new Date(agentAudit.agent1LastRun).toLocaleTimeString('fr-FR', {
                  timeZone: selectedTimezone,
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                }) : 'en attente'}
                {collectionStale && <span className="text-amber-300 ml-2">Données partielles ou anciennes</span>}
                {collectionError && <span role="alert" className="text-amber-300 ml-2">{collectionError}</span>}
                {agentAudit.rejectedMismatchesCount > 0 && (
                  <span className="text-amber-400 ml-2">
                    ({agentAudit.rejectedMismatchesCount} flux erronés ou rediffusions écartés)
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
                      activeSportTab === sp ? 'bg-cyan-500 text-black font-bold' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {sp}
                  </button>
                ))}
              </div>

              {/* Les 4 statuts officiels */}
              <div className="flex bg-[#0e1422] border border-white/10 rounded-lg p-1 gap-1">
                <button
                  type="button"
                  onClick={() => setMatchPhaseTab('all')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                    matchPhaseTab === 'all' ? 'bg-white/20 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Tous
                </button>
                <button
                  type="button"
                  onClick={() => setMatchPhaseTab('live')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition flex items-center gap-1.5 ${
                    matchPhaseTab === 'live' ? 'bg-red-500/20 text-red-300 border border-red-500/40' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse"></span>
                  En direct ({filteredLiveMatches.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMatchPhaseTab('upcoming')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                    matchPhaseTab === 'upcoming' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  À venir ({filteredUpcomingMatches.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMatchPhaseTab('finished')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                    matchPhaseTab === 'finished' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Terminés ({filteredFinishedMatches.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMatchPhaseTab('postponed')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                    matchPhaseTab === 'postponed' ? 'bg-amber-600/30 text-amber-200' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Reportés ({filteredPostponedMatches.length})
                </button>
              </div>
            </div>
          </div>

          {!liveMatches.length && !upcomingMatches.length && !finishedMatches.length && !postponedMatches.length && <p className="text-slate-400">{collectionError || (agentAudit.agent1LastRun ? 'Aucune rencontre retournée par les fournisseurs pour ce programme.' : 'Chargement du programme…')}</p>}
          {/* Grille des Cartes de Matchs Réconciliées */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* 1. EN DIRECT */}
            {(matchPhaseTab === 'all' || matchPhaseTab === 'live') &&
              filteredLiveMatches.map((m) => {
                const verifiedChannels = getChannelsForMatch(m, combinedChannels, channelHealth);
                const hasStream = verifiedChannels.length > 0;
                return (
                  <article
                    key={m.id}
                    tabIndex={0}
                    className="bg-[#0e1422] border border-white/10 hover:border-cyan-400/50 rounded-xl p-4 flex flex-col justify-between transition focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none"
                  >
                    <div>
                      <div className="flex items-center justify-between text-xs mb-2">
                        <span className="font-mono text-cyan-400 font-bold uppercase"><span className="inline-flex items-center gap-2"><IdentityImage src={m.media?.competitionLogo} label={m.league} className="w-6 h-6" />{m.media?.countryFlag ? <IdentityImage src={m.media.countryFlag} label={m.media.countryName || 'Pays'} className="w-5 h-4" /> : m.media?.countryCode ? <span>{flagEmoji(m.media.countryCode)}</span> : null}{m.sport} · {m.league}</span></span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-red-500/15 border border-red-500/30 text-red-400">
                          <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse"></span>
                          {m.stale ? 'Données anciennes' : m.statusDetail || 'EN DIRECT'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-3 py-2">
                        <span className="font-bold text-sm text-white flex-1"><span className="inline-flex items-center gap-2"><IdentityImage src={m.media?.homeLogo} label={m.homeTeam} />{m.homeTeam}</span></span>
                        <span className="font-mono text-xl font-black text-cyan-300 bg-white/5 px-2.5 py-1 rounded-lg border border-white/5">
                          {m.homeScore || '—'} - {m.awayScore || '—'}
                        </span>
                        <span className="font-bold text-sm text-white flex-1 text-right"><span className="inline-flex items-center justify-end gap-2">{m.awayTeam}<IdentityImage src={m.media?.awayLogo} label={m.awayTeam} /></span></span>
                      </div>

                      <div className="mt-2 text-xs text-slate-400">
                        <span className="text-slate-500 font-medium">Diffuseur indiqué par la source : </span>
                        <span>{m.broadcasterHint || 'Diffuseur à confirmer'}</span>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-white/5 flex items-center justify-between gap-2">
                      {hasStream ? (
                        <button
                          type="button"
                          onClick={() => {
                            setPlayingMatch(m);
                            setPlayingChannel(verifiedChannels[0]);
                          }}
                          className="w-full flex items-center justify-center gap-2 bg-cyan-400 hover:bg-cyan-300 text-black text-xs font-bold py-2 px-3 rounded-lg transition"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Lire le direct ({verifiedChannels[0]?.name})</span>
                        </button>
                      ) : (
                        <div className="text-[11px] text-slate-500 font-mono flex items-center gap-1.5">
                          <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>Aucune source de lecture confirmée pour cette rencontre.</span>
                        </div>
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
                return (
                  <article
                    key={m.id}
                    tabIndex={0}
                    className="bg-[#0e1422] border border-white/10 hover:border-cyan-400/40 rounded-xl p-4 flex flex-col justify-between transition focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none"
                  >
                    <div>
                      <div className="flex items-center justify-between text-xs mb-2">
                        <span className="font-mono text-slate-400 font-bold uppercase"><span className="inline-flex items-center gap-2"><IdentityImage src={m.media?.competitionLogo} label={m.league} className="w-6 h-6" />{m.media?.countryFlag ? <IdentityImage src={m.media.countryFlag} label={m.media.countryName || 'Pays'} className="w-5 h-4" /> : m.media?.countryCode ? <span>{flagEmoji(m.media.countryCode)}</span> : null}{m.sport} · {m.league}</span></span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-500/10 border border-amber-500/30 text-amber-300">
                          {date} à {time}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-3 py-2">
                        <span className="font-bold text-sm text-white flex-1"><span className="inline-flex items-center gap-2"><IdentityImage src={m.media?.homeLogo} label={m.homeTeam} />{m.homeTeam}</span></span>
                        <span className="font-mono text-xs text-slate-500 font-bold">VS</span>
                        <span className="font-bold text-sm text-white flex-1 text-right"><span className="inline-flex items-center justify-end gap-2">{m.awayTeam}<IdentityImage src={m.media?.awayLogo} label={m.awayTeam} /></span></span>
                      </div>

                      <div className="mt-2 text-xs text-slate-400">
                        <span className="text-slate-500 font-medium">Diffuseur indiqué par la source : </span>
                        <span>{m.broadcasterHint || 'Diffuseur à confirmer'}</span>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-white/5 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 font-mono">
                        {getChannelsForMatch(m, combinedChannels, channelHealth).length ? 'Source associée à la rencontre' : 'Source de lecture non confirmée'}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleSubscribe(m.id)}
                        className={`w-8 h-8 rounded-lg border flex items-center justify-center transition ${
                          sub ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300' : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                        }`}
                        title={sub ? 'Retirer le rappel' : 'Me notifier au coup d’envoi'}
                      >
                        <BellRing className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <MatchVideoSearch match={m} />
                  </article>
                );
              })}

            {/* 3. TERMINÉS */}
            {(matchPhaseTab === 'all' || matchPhaseTab === 'finished') &&
              filteredFinishedMatches.slice(0, 15).map((m) => (
                <article key={m.id} className="bg-[#0e1422] border border-white/5 rounded-xl p-4 opacity-80">
                  <div className="flex items-center justify-between text-xs mb-2">
                    <span className="font-mono text-slate-400"><span className="inline-flex items-center gap-2"><IdentityImage src={m.media?.competitionLogo} label={m.league} className="w-6 h-6" />{m.media?.countryFlag ? <IdentityImage src={m.media.countryFlag} label={m.media.countryName || 'Pays'} className="w-5 h-4" /> : m.media?.countryCode ? <span>{flagEmoji(m.media.countryCode)}</span> : null}{m.sport} · {m.league}</span></span>
                    <span className="text-[10px] bg-slate-800 text-slate-400 px-2 py-0.5 rounded font-mono">Score final</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1">
                    <span className="text-sm font-semibold text-white flex-1"><span className="inline-flex items-center gap-2"><IdentityImage src={m.media?.homeLogo} label={m.homeTeam} />{m.homeTeam}</span></span>
                    <span className="font-mono text-sm font-bold text-slate-300 bg-white/5 px-2 py-0.5 rounded">
                      {m.homeScore || '—'} - {m.awayScore || '—'}
                    </span>
                    <span className="text-sm font-semibold text-white flex-1 text-right"><span className="inline-flex items-center justify-end gap-2">{m.awayTeam}<IdentityImage src={m.media?.awayLogo} label={m.awayTeam} /></span></span>
                  </div>
                </article>
              ))}

            {/* 4. REPORTÉS OU ANNULÉS */}
            {(matchPhaseTab === 'all' || matchPhaseTab === 'postponed') &&
              filteredPostponedMatches.map((m) => (
                <article key={m.id} className="bg-[#0e1422] border border-amber-500/20 rounded-xl p-4">
                  <div className="flex items-center justify-between text-xs mb-2">
                    <span className="font-mono text-slate-400"><span className="inline-flex items-center gap-2"><IdentityImage src={m.media?.competitionLogo} label={m.league} className="w-6 h-6" />{m.media?.countryFlag ? <IdentityImage src={m.media.countryFlag} label={m.media.countryName || 'Pays'} className="w-5 h-4" /> : m.media?.countryCode ? <span>{flagEmoji(m.media.countryCode)}</span> : null}{m.sport} · {m.league}</span></span>
                    <span className="text-[10px] bg-amber-500/10 text-amber-300 border border-amber-500/30 px-2 py-0.5 rounded font-bold uppercase">
                      {m.phase === 'cancelled' ? 'Annulé' : m.phase === 'suspended' ? 'Interrompu' : 'Reporté'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1 text-sm font-bold text-slate-300">
                    <span><span className="inline-flex items-center gap-2"><IdentityImage src={m.media?.homeLogo} label={m.homeTeam} />{m.homeTeam}</span></span>
                    <span className="text-xs text-amber-400 font-mono">{m.phase === 'cancelled' ? 'Annulé' : m.phase === 'suspended' ? 'Interrompu' : 'Reporté'}</span>
                    <span className="text-right"><span className="inline-flex items-center justify-end gap-2">{m.awayTeam}<IdentityImage src={m.media?.awayLogo} label={m.awayTeam} /></span></span>
                  </div>
                </article>
              ))}
          </div>
        </section>

        {filteredUpcomingMatches.length > matchesVisible && <button className="rounded-lg bg-slate-800 p-3" onClick={() => setMatchesVisible(n => n + 30)}>Voir plus de rencontres à venir</button>}
        {/* SECTION 4 : SOURCES & DIFFUSEURS RECONNUS */}
        <section id="portails" className="space-y-4 pt-4 border-t border-white/10">
          <h2 className="text-xl sm:text-2xl font-bold text-white">
            Portails & Fournisseurs Externes Suivis
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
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
        match={playingMatch}
        sportsChannels={sportsChannels}
        allChannels={combinedChannels}
        channelHealth={channelHealth}
        onSelectChannel={(ch) => setPlayingChannel(ch)}
        onClose={() => {
          setPlayingChannel(null);
          setPlayingMatch(null);
        }}
      />

      <MatchAnalysisModal
        match={analyzingMatch}
        cachedAnalysis={analyzingMatch ? matchAnalyses[analyzingMatch.id] : undefined}
        onSaveAnalysis={(analysis) =>
          setMatchAnalyses((prev) => ({ ...prev, [analysis.matchId]: analysis }))
        }
        onWatchMatch={(m) => {
          setPlayingChannel(null);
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