import { INGESTED_REALTIME_FIXTURES } from '@/src/services/realtimeSportsFeed';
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

/* =========================================================================
   MOTEUR DE NORMALISATION CANONIQUE DES ÉQUIPES & RAPPROCHEMENT (AGENT 4)
   ========================================================================= */
const TEAM_ALIASES: Record<string, string> = {
  // Variations Amérique Latine
  'deportivo moron': 'moron',
  'club atletico moron': 'moron',
  'deportivo morón': 'moron',
  'ca moron': 'moron',
  'club atletico colegiales': 'colegiales',
  'ca colegiales': 'colegiales',

  // Variations Europe
  'psg': 'paris saint germain',
  'paris sg': 'paris saint germain',
  'paris saint-germain': 'paris saint germain',
  'man utd': 'manchester united',
  'manchester utd': 'manchester united',
  'man united': 'manchester united',
  'man city': 'manchester city',
  'mancity': 'manchester city',
  'real madrid cf': 'real madrid',
  'fc barcelona': 'barcelone',
  'barca': 'barcelone',
  'inter': 'inter milan',
  'internazionale': 'inter milan',
  'juve': 'juventus',
  'juventus fc': 'juventus',
  'bayern': 'bayern munich',
  'fc bayern': 'bayern munich',
  'bayern munchen': 'bayern munich',

  // Sélections nationales
  'belgique': 'belgique',
  'belgium': 'belgique',
  'italie': 'italie',
  'italy': 'italie',
  'maroc': 'maroc',
  'morocco': 'maroc',
  'benin': 'benin',
  'bénin': 'benin',
  'nigeria': 'nigeria',
  'nigéria': 'nigeria',
};

function normalizeEntityName(raw: string): string {
  if (!raw) return '';
  let s = raw.toLowerCase().trim();
  s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); // Retrait des accents
  // Retirer les préfixes et suffixes de clubs courants
  s = s.replace(/\b(fc|cf|ca|cd|sc|ac|as|club|deportivo|atletico|united|city)\b/g, ' ');
  s = s.replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
  return TEAM_ALIASES[s] || s;
}

// Génère une clé canonique d'événement indépendante de l'ordre équipe domicile/extérieur
function computeCanonicalMatchKey(sport: string, teamA: string, teamB: string, timeMs: number): string {
  const normA = normalizeEntityName(teamA);
  const normB = normalizeEntityName(teamB);
  const pair = [normA, normB].sort().join('_vs_');
  // Fenêtre de regroupement sur 4 heures (14 400 000 ms) pour éviter les doublons dus aux décalages de synchro
  const timeBucket = Math.floor(timeMs / 14_400_000);
  const normSport = (sport || 'sport').toLowerCase().trim();
  return `${normSport}::${pair}::${timeBucket}`;
}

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
  const [activeSportTab, setActiveSportTab] = useState<'Tous' | 'Football' | 'Basketball' | 'Tennis' | 'Autres'>('Tous');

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

  /* =========================================================================
     AGENT 3 : RECHERCHE DES DIFFUSEURS & PRÉVENTION STRICTE DES COLLISIONS
     ========================================================================= */
  const resolveBroadcasterAndStream = useCallback(
    (match: CollectedMatch, allChannels: FamelackChannel[], allocatedChannelsMap: Map<string, string>) => {
      const normHome = normalizeEntityName(match.homeTeam);
      const normAway = normalizeEntityName(match.awayTeam);

      // 1. Détection des sources dédiées ayant un lien explicite avec les équipes
      const candidateChannels = allChannels.filter((ch) => {
        const hay = `${ch.name} ${ch.groupLabel || ''}`.toLowerCase();
        // Vérifie si le nom de la chaîne mentionne spécifiquement l'une des deux équipes
        const mentionsTeam = (normHome.length > 3 && hay.includes(normHome)) ||
                             (normAway.length > 3 && hay.includes(normAway));
        return mentionsTeam;
      });

      // 2. Vérification anti-rediffusion & rejet des correspondances trompeuses (ex: Belgique-Italie ouvrant Maroc)
      let verifiedStreamChannel: FamelackChannel | null = null;
      let isMismatch = false;

      for (const ch of candidateChannels) {
        const hay = `${ch.name} ${ch.groupLabel || ''}`.toLowerCase();
        // Détection des mentions de rediffusion ou d'équipe tierce non impliquée
        if (/rediffusion|replay|classic|archives/i.test(hay)) {
          isMismatch = true;
          continue;
        }

        // Vérification de collision de canal linéaire :
        // Une même chaîne linéaire ne peut pas être diffusée sur deux matchs distincts au même moment
        const currentSlotOwner = allocatedChannelsMap.get(ch.nanoid);
        if (currentSlotOwner && currentSlotOwner !== match.id) {
          continue; // Canal déjà pris par une autre rencontre simultanée
        }

        verifiedStreamChannel = ch;
        allocatedChannelsMap.set(ch.nanoid, match.id);
        break;
      }

      // 3. Diffuseur officiel annoncé (sans promettre un flux vidéo arbitraire)
      let announcedBroadcaster = match.broadcasterHint || '';
      if (!announcedBroadcaster) {
        const leagueLower = (match.league || '').toLowerCase();
        if (/premier league|champions league/i.test(leagueLower)) {
          announcedBroadcaster = 'Canal+ Sport / beIN Sports (Annoncé)';
        } else if (/nba/i.test(leagueLower)) {
          announcedBroadcaster = 'beIN Sports (Annoncé)';
        } else if (/ligue 1/i.test(leagueLower)) {
          announcedBroadcaster = 'DAZN / beIN Sports (Annoncé)';
        }
      }

      return {
        verifiedStreamChannel,
        announcedBroadcaster,
        isMismatch,
      };
    },
    []
  );

  /* =========================================================================
     COORDINATEUR D'ÉQUIPE : ORCHESTRATION DES 4 AGENTS
     ========================================================================= */
  const runMultiAgentPipeline = useCallback(async () => {
    if (agentExecutionLock.current) return;
    agentExecutionLock.current = true;

    try {
      const startTime = Date.now();

      // --- AGENT 1 : Collecte des programmes & rencontres ---
      const rawCollectorData = await runMatchCollectorAgent();
      const a1Timestamp = Date.now();

      // --- AGENT 2 : Suivi des statuts réels & scores en direct ---
      const radarResult = await runRadarSportAgent(liveMatchesRef.current);
      const a2Timestamp = Date.now();

      // Fusion des données de direct de l'Agent 2
      const liveLookup = new Map<string, CollectedMatch>();
      radarResult.liveMatches.forEach((m) => liveLookup.set(m.id, m));

      // --- AGENT 4 : Rapprochement canonique & Élimination des doublons ---
      const canonicalRegistry = new Map<string, CollectedMatch>();
      const rawAllMatches = [
  ...INGESTED_REALTIME_FIXTURES,
  ...rawCollectorData.liveMatches,
  ...rawCollectorData.upcomingMatches,
  ...rawCollectorData.recentMatches,
];

      rawAllMatches.forEach((match) => {
        const canonicalKey = computeCanonicalMatchKey(
          match.sport,
          match.homeTeam,
          match.awayTeam,
          match.startTimeMs
        );

        const existing = canonicalRegistry.get(canonicalKey);
        if (!existing) {
          // Nouveau match indexé
          const liveOverride = liveLookup.get(match.id);
          canonicalRegistry.set(canonicalKey, liveOverride || match);
        } else {
          // Fusion intelligente : conserver les scores et le statut le plus précis sans dupliquer
          const hasBetterScore = Number(match.homeScore) + Number(match.awayScore) >
                                 Number(existing.homeScore) + Number(existing.awayScore);
          if (hasBetterScore || match.phase === 'live') {
            canonicalRegistry.set(canonicalKey, {
              ...existing,
              ...match,
              broadcasterHint: existing.broadcasterHint || match.broadcasterHint,
            });
          }
        }
      });

      // --- AGENT 3 : Attribution stricte des diffuseurs & Prévention des conflits ---
      const linearAllocations = new Map<string, string>();
      const allChannels = channelsPoolRef.current;
      let rejectedCount = 0;

      const reconciledMatches = Array.from(canonicalRegistry.values()).map((m) => {
        const { verifiedStreamChannel, announcedBroadcaster, isMismatch } =
          resolveBroadcasterAndStream(m, allChannels, linearAllocations);

        if (isMismatch) rejectedCount++;

        return {
          ...m,
          verifiedStreamChannel,
          announcedBroadcaster,
          hasVerifiedVideo: Boolean(verifiedStreamChannel),
        };
      });

      const a3Timestamp = Date.now();

      // --- CLASSIFICATION DANS LES 4 CATÉGORIES OFFICIELLES ---
      const liveList: CollectedMatch[] = [];
      const upcomingList: CollectedMatch[] = [];
      const finishedList: CollectedMatch[] = [];
      const postponedList: CollectedMatch[] = [];

      reconciledMatches.forEach((m) => {
        const detailLower = `${m.statusDetail} ${m.league}`.toLowerCase();
        if (/report|annul|postpon|cancel|suspend/i.test(detailLower)) {
          postponedList.push(m);
        } else if (m.phase === 'live') {
          liveList.push(m);
        } else if (m.phase === 'upcoming' && m.startTimeMs > startTime) {
          upcomingList.push(m);
        } else {
          finishedList.push(m);
        }
      });

      // Tri chronologique strict
      upcomingList.sort((a, b) => a.startTimeMs - b.startTimeMs);
      finishedList.sort((a, b) => b.startTimeMs - a.startTimeMs);

      // Mise à jour de l'état
      setLiveMatches(liveList);
      liveMatchesRef.current = liveList;
      setUpcomingMatches(upcomingList);
      setFinishedMatches(finishedList);
      setPostponedMatches(postponedList);

      setAgentAudit({
        agent1LastRun: a1Timestamp,
        agent2LastRun: a2Timestamp,
        agent3LastRun: a3Timestamp,
        agent4LastRun: Date.now(),
        activeFeedsCount: rawCollectorData.onlineFeedsCount,
        rejectedMismatchesCount: rejectedCount,
        collisionsPreventedCount: linearAllocations.size,
      });

      // Notification en direct des changements de scores avérés
      if (radarResult.scoreChanges.length > 0) {
        const sc = radarResult.scoreChanges[0];
        pushToast(
          'Score certifié',
          `${sc.match.homeTeam} ${sc.newScore} ${sc.match.awayTeam} (${sc.match.league})`,
          'success'
        );
      }
    } catch (err) {
      console.error('Erreur dans le pipeline multi-agents:', err);
    } finally {
      agentExecutionLock.current = false;
    }
  }, [resolveBroadcasterAndStream, pushToast]);

  // Surveillance progressive autour du coup d'envoi (H-30, H-15, H-5, Live)
  useEffect(() => {
    void runMultiAgentPipeline();
    const intervalFast = window.setInterval(() => {
      // Vérification toutes les 10 secondes pour les directs et les matchs imminents
      void runMultiAgentPipeline();
    }, 10_000);

    return () => window.clearInterval(intervalFast);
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
    return [...huhuChannels, ...sportsChannels, ...worldChannels];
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
        if (subscribedIds.has(m.id) && m.startTimeMs <= now) {
          pushToast(`Coup d’envoi : ${m.homeTeam} vs ${m.awayTeam}`, `${m.league} débute maintenant.`, 'success');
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
      <header className="sticky top-0 z-40 bg-[#070a10]/95 backdrop-blur-md border-b border-white/10 px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <a
          href="#top"
          className="flex items-center gap-3 text-lg font-bold tracking-tight text-white whitespace-nowrap focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none rounded"
        >
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 flex items-center justify-center text-black font-black text-lg">
            G
          </div>
          <span>
            GLORY<span className="text-cyan-400">GRAPHIC</span> TV
          </span>
        </a>

        {/* Audit des Agents & Sélecteur de Fuseau */}
        <div className="flex items-center gap-3 flex-wrap">
          {/* Badge Télémétrique Agent 4 */}
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs font-mono text-emerald-300">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
            <span>4 Agents actifs ({agentAudit.collisionsPreventedCount} flux synchronisés)</span>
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
                Télémétrie Agent 4 : actualisé à{' '}
                {new Date(agentAudit.agent4LastRun || Date.now()).toLocaleTimeString('fr-FR', {
                  timeZone: selectedTimezone,
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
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
                {(['Tous', 'Football', 'Basketball', 'Tennis', 'Autres'] as const).map((sp) => (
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

          {/* Grille des Cartes de Matchs Réconciliées */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* 1. EN DIRECT */}
            {(matchPhaseTab === 'all' || matchPhaseTab === 'live') &&
              filteredLiveMatches.map((m) => {
                const hasStream = Boolean((m as any).verifiedStreamChannel);
                return (
                  <article
                    key={m.id}
                    tabIndex={0}
                    className="bg-[#0e1422] border border-white/10 hover:border-cyan-400/50 rounded-xl p-4 flex flex-col justify-between transition focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none"
                  >
                    <div>
                      <div className="flex items-center justify-between text-xs mb-2">
                        <span className="font-mono text-cyan-400 font-bold uppercase">{m.sport} · {m.league}</span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-red-500/15 border border-red-500/30 text-red-400">
                          <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse"></span>
                          {m.statusDetail || 'EN DIRECT'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-3 py-2">
                        <span className="font-bold text-sm text-white flex-1">{m.homeTeam}</span>
                        <span className="font-mono text-xl font-black text-cyan-300 bg-white/5 px-2.5 py-1 rounded-lg border border-white/5">
                          {m.homeScore} - {m.awayScore}
                        </span>
                        <span className="font-bold text-sm text-white flex-1 text-right">{m.awayTeam}</span>
                      </div>

                      <div className="mt-2 text-xs text-slate-400">
                        <span className="text-slate-500 font-medium">Diffuseur officiel : </span>
                        <span>{(m as any).announcedBroadcaster || 'Diffuseur à confirmer'}</span>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-white/5 flex items-center justify-between gap-2">
                      {hasStream ? (
                        <button
                          type="button"
                          onClick={() => {
                            setPlayingMatch(m);
                            setPlayingChannel((m as any).verifiedStreamChannel);
                          }}
                          className="w-full flex items-center justify-center gap-2 bg-cyan-400 hover:bg-cyan-300 text-black text-xs font-bold py-2 px-3 rounded-lg transition"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Lire le direct ({(m as any).verifiedStreamChannel.name})</span>
                        </button>
                      ) : (
                        <div className="text-[11px] text-slate-500 font-mono flex items-center gap-1.5">
                          <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>Sources de lecture non disponibles pour le moment. Dernière vérification à {formatDateTime(Date.now()).time}</span>
                        </div>
                      )}
                    </div>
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
                        <span className="font-mono text-slate-400 font-bold uppercase">{m.sport} · {m.league}</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-500/10 border border-amber-500/30 text-amber-300">
                          {date} à {time}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-3 py-2">
                        <span className="font-bold text-sm text-white flex-1">{m.homeTeam}</span>
                        <span className="font-mono text-xs text-slate-500 font-bold">VS</span>
                        <span className="font-bold text-sm text-white flex-1 text-right">{m.awayTeam}</span>
                      </div>

                      <div className="mt-2 text-xs text-slate-400">
                        <span className="text-slate-500 font-medium">Diffuseur officiel : </span>
                        <span>{(m as any).announcedBroadcaster || 'Diffuseur à confirmer'}</span>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-white/5 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 font-mono">
                        {(m as any).hasVerifiedVideo ? 'Source vidéo identifiée' : 'Flux en cours de vérification'}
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
                  </article>
                );
              })}

            {/* 3. TERMINÉS */}
            {(matchPhaseTab === 'all' || matchPhaseTab === 'finished') &&
              filteredFinishedMatches.slice(0, 15).map((m) => (
                <article key={m.id} className="bg-[#0e1422] border border-white/5 rounded-xl p-4 opacity-80">
                  <div className="flex items-center justify-between text-xs mb-2">
                    <span className="font-mono text-slate-400">{m.sport} · {m.league}</span>
                    <span className="text-[10px] bg-slate-800 text-slate-400 px-2 py-0.5 rounded font-mono">Score final</span>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1">
                    <span className="text-sm font-semibold text-white flex-1">{m.homeTeam}</span>
                    <span className="font-mono text-sm font-bold text-slate-300 bg-white/5 px-2 py-0.5 rounded">
                      {m.homeScore} - {m.awayScore}
                    </span>
                    <span className="text-sm font-semibold text-white flex-1 text-right">{m.awayTeam}</span>
                  </div>
                </article>
              ))}

            {/* 4. REPORTÉS OU ANNULÉS */}
            {(matchPhaseTab === 'all' || matchPhaseTab === 'postponed') &&
              filteredPostponedMatches.map((m) => (
                <article key={m.id} className="bg-[#0e1422] border border-amber-500/20 rounded-xl p-4">
                  <div className="flex items-center justify-between text-xs mb-2">
                    <span className="font-mono text-slate-400">{m.sport} · {m.league}</span>
                    <span className="text-[10px] bg-amber-500/10 text-amber-300 border border-amber-500/30 px-2 py-0.5 rounded font-bold uppercase">
                      Reporté
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-1 text-sm font-bold text-slate-300">
                    <span>{m.homeTeam}</span>
                    <span className="text-xs text-amber-400 font-mono">Reporté</span>
                    <span className="text-right">{m.awayTeam}</span>
                  </div>
                </article>
              ))}
          </div>
        </section>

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
