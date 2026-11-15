import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  BellRing,
  ExternalLink,
  Globe,
  Loader2,
  MapPinOff,
  MonitorPlay,
  Play,
  Radio,
  Search,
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
import {
  getChannelsForMatch,
  groupMatchesByLeague,
  sortMatchesStrictly,
} from '@/src/services/channelMatcher';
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

export default function App() {
  // Navigation page state (TV directory vs Smart TV install guide)
  const [activePage, setActivePage] = useState<'home' | 'guide-tv'>(() =>
    typeof window !== 'undefined' && window.location.hash === '#guide-tv' ? 'guide-tv' : 'home'
  );

  // Global search & section visibility
  const [globalQuery, setGlobalQuery] = useState('');
  const [activeSportTab, setActiveSportTab] = useState<'Tous' | 'Football' | 'Basketball' | 'Tennis' | 'Autres'>('Tous');

  // Famelack World TV state (Section 1)
  const [countries, setCountries] = useState<FamelackCountry[]>([]);
  const [selectedCountry, setSelectedCountry] = useState('fr');
  const [selectedCategory, setSelectedCategory] = useState<FamelackCategory>('all');
  const [selectedLanguage, setSelectedLanguage] = useState('all');
  const [worldChannels, setWorldChannels] = useState<FamelackChannel[]>([]);
  const [worldStatus, setWorldStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [worldVisible, setWorldVisible] = useState(PAGE_SIZE);

  // Huhu.to + World Sports TV state (Section 2)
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
  const [matchesVisible, setMatchesVisible] = useState(20);

  // Live Match Collector Agent state (Section 3 - FCTV33 / Crifty TV style)
  const [liveMatches, setLiveMatches] = useState<CollectedMatch[]>([]);
  const [upcomingMatches, setUpcomingMatches] = useState<CollectedMatch[]>([]);
  const [recentMatches, setRecentMatches] = useState<CollectedMatch[]>([]);
  const [agentMeta, setAgentMeta] = useState({ collectedAt: Date.now(), onlineFeedsCount: 0 });
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Player, notifications & toasts
  const [playingChannel, setPlayingChannel] = useState<FamelackChannel | null>(null);
  const [playingMatch, setPlayingMatch] = useState<CollectedMatch | null>(null);
  const [analyzingMatch, setAnalyzingMatch] = useState<CollectedMatch | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [subscribedIds, setSubscribedIds] = useState<Set<string>>(() => new Set());
  const [notifHistory, setNotifHistory] = useState<NotificationHistoryItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Silent background agents state (Radar Sport 2s, Fluidity, Match Analysis, Match Collector)
  const [radarHighlightedIds, setRadarHighlightedIds] = useState<Record<string, number>>({});
  const [channelHealth, setChannelHealth] = useState<Record<string, ChannelHealth>>({});
  const [sortByFluidity, setSortByFluidity] = useState(false);
  const [matchAnalyses, setMatchAnalyses] = useState<Record<string, MatchAnalysis>>({});

  const triggeredAlertsRef = useRef<Set<string>>(new Set());
  const channelHealthRef = useRef<Record<string, ChannelHealth>>({});
  const matchAnalysesRef = useRef<Record<string, MatchAnalysis>>({});
  const channelsPoolRef = useRef<FamelackChannel[]>([]);
  const matchesPoolRef = useRef<CollectedMatch[]>([]);
  const liveMatchesRef = useRef<CollectedMatch[]>([]);
  const radarInFlightRef = useRef(false);
  const radarBaselineReadyRef = useRef(false);
  const initialFluidityDoneRef = useRef(false);
  const analysisCursorRef = useRef(0);
  const fluidityCursorRef = useRef(0);

  useEffect(() => {
    channelHealthRef.current = channelHealth;
  }, [channelHealth]);

  useEffect(() => {
    matchAnalysesRef.current = matchAnalyses;
  }, [matchAnalyses]);

  useEffect(() => {
    liveMatchesRef.current = liveMatches;
  }, [liveMatches]);

  const pushToast = useCallback(
    (title: string, message: string, tone: ToastMessage['tone'] = 'info') => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-2), { id, title, message, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4000);
    },
    []
  );

  // Load Famelack countries + Famelack sports channels once on mount
  useEffect(() => {
    fetchFamelackCountries()
      .then(setCountries)
      .catch(() => {});

    fetchAllSportsChannels()
      .then((list) => {
        setSportsChannels(list);
      })
      .catch(() => {});
  }, []);

  // Load Huhu.to live channels (1,200+ initial + live group/search queries)
  useEffect(() => {
    let cancelled = false;
    const q = globalQuery.trim();
    const timer = window.setTimeout(() => {
      setSportsStatus('loading');
      setSportsVisible(SPORT_PAGE_SIZE);
      fetchHuhuChannels({
        group: huhuGroupFilter,
        search: q.length >= 2 ? q : undefined,
      })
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
    }, q ? 300 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [huhuGroupFilter, globalQuery]);

  const loadMoreHuhu = async () => {
    if (!huhuNextCursor || huhuLoadingMore) return;
    setHuhuLoadingMore(true);
    try {
      const res = await fetchHuhuChannels({
        group: huhuGroupFilter,
        cursor: huhuNextCursor,
      });
      setHuhuChannels((prev) => {
        const seen = new Set(prev.map((c) => c.nanoid));
        const extra = res.channels.filter((c) => !seen.has(c.nanoid));
        return [...prev, ...extra];
      });
      setHuhuNextCursor(res.nextCursor);
      setHuhuHasMore(res.hasMore);
      setSportsVisible((v) => v + SPORT_PAGE_SIZE);
    } catch {
      pushToast('Huhu.to', 'Impossible de charger plus de chaînes pour le moment.', 'warning');
    } finally {
      setHuhuLoadingMore(false);
    }
  };

  // Load channels whenever country or category changes
  useEffect(() => {
    let cancelled = false;
    setWorldStatus('loading');
    setWorldVisible(PAGE_SIZE);
    setSelectedLanguage('all');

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

  // Agent 2 (Arrière-plan) : Analyse silencieuse de fluidité en rotation continue sur les chaînes
  const runFluidityScan = useCallback(async (pool: FamelackChannel[]) => {
    const eligible = pool.filter(
      (c) => Boolean(c.huhuPlayUrl) || Boolean(c.sources.streams?.[0])
    );
    if (eligible.length === 0) return 0;

    const now = Date.now();
    const start = fluidityCursorRef.current % eligible.length;
    const rotated = [...eligible.slice(start), ...eligible.slice(0, start)];
    const candidates = rotated
      .filter((c) => {
        const prev = channelHealthRef.current[c.nanoid];
        return !prev || now - prev.checkedAt > 25_000;
      })
      .slice(0, 12);

    fluidityCursorRef.current = (start + 12) % eligible.length;
    if (candidates.length === 0) return 0;

    try {
      const results = await runFluidityAgent(candidates);
      if (results.length > 0) {
        setChannelHealth((prev) => {
          const next = { ...prev };
          results.forEach((r) => {
            next[r.id] = r;
          });
          return next;
        });
      }
      return results.length;
    } catch {
      return 0;
    }
  }, []);

  // Agent 3 (Arrière-plan) : Actualise les statistiques et analyses de chaque match en rotation
  const runAnalysisScan = useCallback(async (matches: CollectedMatch[]) => {
    const fmMatches = matches.filter((m) => m.id.startsWith('fm_'));
    if (fmMatches.length === 0) return 0;

    const now = Date.now();
    // 1. Toujours prioriser les matchs en direct dont les stats doivent rester fraîches
    const liveCandidates = fmMatches.filter((m) => {
      if (m.phase !== 'live') return false;
      const cached = matchAnalysesRef.current[m.id];
      return !cached || now - cached.updatedAt > 20_000;
    });

    // 2. Compléter en rotation sur tous les matchs à venir / récents pour couvrir tout le programme
    const otherMatches = fmMatches.filter((m) => m.phase !== 'live');
    let otherCandidates: CollectedMatch[] = [];
    if (otherMatches.length > 0) {
      const start = analysisCursorRef.current % otherMatches.length;
      const rotated = [...otherMatches.slice(start), ...otherMatches.slice(0, start)];
      otherCandidates = rotated.filter((m) => {
        const cached = matchAnalysesRef.current[m.id];
        return !cached || now - cached.updatedAt > 90_000;
      });
      analysisCursorRef.current = (start + 6) % otherMatches.length;
    }

    const batch = [...liveCandidates, ...otherCandidates].slice(0, 10);
    if (batch.length === 0) return 0;

    try {
      const analyses = await runMatchAnalysisAgent(batch);
      if (analyses.length > 0) {
        setMatchAnalyses((prev) => {
          const next = { ...prev };
          analyses.forEach((a) => {
            next[a.matchId] = a;
          });
          return next;
        });
      }
      return analyses.length;
    } catch {
      return 0;
    }
  }, []);

  // Agent 1 (Programme & Compétitions) + Coordination avec Agent 2 (Radar) / Agent 3 (Fluidité) / Agent 4 (Analyse)
  const runBackgroundAgents = useCallback(async () => {
    try {
      const res = await runMatchCollectorAgent();

      // Préserver les scores/minutes plus récents déjà captés par Radar Sport (2s)
      setLiveMatches((prevLive) => {
        const prevMap = new Map(prevLive.map((m) => [m.id, m]));
        const merged = res.liveMatches.map((incoming) => {
          const existing = prevMap.get(incoming.id);
          if (!existing) return incoming;
          const existingScore = Number(existing.homeScore) + Number(existing.awayScore);
          const incomingScore = Number(incoming.homeScore) + Number(incoming.awayScore);
          // Garder le score le plus avancé si Agent 4 vient de le détecter
          return existingScore > incomingScore
            ? { ...incoming, homeScore: existing.homeScore, awayScore: existing.awayScore, statusDetail: existing.statusDetail }
            : incoming;
        });
        const ordered = sortMatchesStrictly(merged);
        liveMatchesRef.current = ordered;
        return ordered;
      });

      setUpcomingMatches(sortMatchesStrictly(res.upcomingMatches));
      setRecentMatches(res.recentMatches);
      setAgentMeta({
        collectedAt: res.collectedAt,
        onlineFeedsCount: res.onlineFeedsCount,
      });

      const combinedMatches = [...res.liveMatches, ...res.upcomingMatches, ...res.recentMatches];
      matchesPoolRef.current = combinedMatches;

      await Promise.all([
        runFluidityScan(channelsPoolRef.current),
        runAnalysisScan(combinedMatches),
      ]);
    } catch {
      // Silencieux en arrière-plan
    }
  }, [runFluidityScan, runAnalysisScan]);

  useEffect(() => {
    void runBackgroundAgents();
    const interval30s = window.setInterval(() => {
      void runBackgroundAgents();
    }, 30_000);
    const intervalStats15s = window.setInterval(() => {
      if (matchesPoolRef.current.length > 0) {
        void runAnalysisScan(matchesPoolRef.current);
      }
      if (channelsPoolRef.current.length > 0) {
        void runFluidityScan(channelsPoolRef.current);
      }
    }, 15_000);
    return () => {
      window.clearInterval(interval30s);
      window.clearInterval(intervalStats15s);
    };
  }, [runBackgroundAgents, runAnalysisScan, runFluidityScan]);

  // Agent 4 : Radar Sport en arrière-plan (FCTV33 & Crifty TV en parallèle toutes les 2 secondes)
  useEffect(() => {
    let disposed = false;

    const tickRadar = async () => {
      if (disposed || radarInFlightRef.current) return;
      radarInFlightRef.current = true;
      try {
        const res = await runRadarSportAgent(liveMatchesRef.current);
        if (disposed) return;

        if (res.liveMatches.length > 0) {
          liveMatchesRef.current = res.liveMatches;
          setLiveMatches(res.liveMatches);
          setAgentMeta((prev) => ({
            ...prev,
            collectedAt: Math.max(prev.collectedAt, res.checkedAt),
          }));

          if (res.newMatches.length > 0) {
            const newIds = new Set(res.newMatches.map((m) => m.id));
            setUpcomingMatches((prev) => prev.filter((u) => !newIds.has(u.id)));
          }

          if (radarBaselineReadyRef.current && res.changedIds.length > 0) {
            const expireAt = Date.now() + 10_000;
            setRadarHighlightedIds((prev) => {
              const next: Record<string, number> = {};
              const now = Date.now();
              Object.entries(prev).forEach(([k, exp]) => {
                if (exp > now) next[k] = exp;
              });
              res.changedIds.forEach((id) => {
                next[id] = expireAt;
              });
              return next;
            });

            if (res.scoreChanges.length > 0) {
              const sc = res.scoreChanges[0];
              pushToast(
                'Score en direct',
                `${sc.match.homeTeam} ${sc.newScore} ${sc.match.awayTeam} (${sc.match.league})`,
                'success'
              );
            } else if (res.newMatches.length > 0) {
              const nm = res.newMatches[0];
              pushToast(
                'Nouveau match en direct',
                `${nm.homeTeam} vs ${nm.awayTeam} vient de démarrer (${nm.league}).`,
                'info'
              );
            }
          }

          radarBaselineReadyRef.current = true;
        }
      } catch {
        // Silencieux en arrière-plan
      } finally {
        radarInFlightRef.current = false;
      }
    };

    void tickRadar();
    const interval = window.setInterval(() => {
      void tickRadar();
    }, 2_000);

    return () => {
      disposed = true;
      window.clearInterval(interval);
    };
  }, [pushToast]);

  // 1-second timer for kickoff notifications
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      upcomingMatches.forEach((m) => {
        if (
          subscribedIds.has(m.id) &&
          m.startTimeMs <= now &&
          !triggeredAlertsRef.current.has(m.id)
        ) {
          triggeredAlertsRef.current.add(m.id);
          const title = `Coup d’envoi : ${m.homeTeam} vs ${m.awayTeam}`;
          const body = `${m.league} commence maintenant.`;
          setNotifHistory((prev) => [{ id: m.id, title, body, timestamp: now }, ...prev]);
          setUnreadCount((c) => c + 1);
          pushToast(title, body, 'success');
        }
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [upcomingMatches, subscribedIds, pushToast]);

  const countryNameMap = useMemo(
    () => new Map(countries.map((c) => [c.code, c.country])),
    [countries]
  );

  // Available languages in current world channel list
  const availableLanguages = useMemo(() => {
    const langs = new Set<string>();
    worldChannels.forEach((ch) => {
      ch.languages.forEach((l) => {
        if (l) langs.add(l);
      });
    });
    return Array.from(langs).sort((a, b) => languageLabel(a).localeCompare(languageLabel(b), 'fr'));
  }, [worldChannels]);

  // Filtered World TV channels grouped by country
  const filteredWorldChannels = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    return worldChannels.filter((ch) => {
      if (selectedLanguage !== 'all' && !ch.languages.includes(selectedLanguage)) return false;
      if (!q) return true;
      const cName = (countryNameMap.get(ch.country.toLowerCase()) ?? ch.country).toLowerCase();
      return (
        ch.name.toLowerCase().includes(q) ||
        cName.includes(q) ||
        ch.languages.some((l) => languageLabel(l).toLowerCase().includes(q))
      );
    });
  }, [worldChannels, selectedLanguage, globalQuery, countryNameMap]);

  const groupedWorldByCountry = useMemo(() => {
    const map = new Map<string, FamelackChannel[]>();
    filteredWorldChannels.slice(0, worldVisible).forEach((ch) => {
      const code = ch.country.toLowerCase();
      const arr = map.get(code) ?? [];
      arr.push(ch);
      map.set(code, arr);
    });
    return Array.from(map.entries());
  }, [filteredWorldChannels, worldVisible]);

  // Combined Sports & Direct Channels (Section 2: Huhu.to 1200+ + Famelack Sports)
  const combinedSection2Channels = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();

    const huhuFiltered =
      section2Source === 'famelack'
        ? []
        : huhuChannels.filter((ch) => {
            if (sportsCountryFilter !== 'all' && ch.country.toLowerCase() !== sportsCountryFilter) {
              return false;
            }
            if (!q) return true;
            return (
              ch.name.toLowerCase().includes(q) ||
              (ch.groupLabel ?? '').toLowerCase().includes(q)
            );
          });

    const famelackFiltered =
      section2Source === 'huhu' || huhuGroupFilter !== 'all'
        ? []
        : sportsChannels.filter((ch) => {
            if (sportsCountryFilter !== 'all' && ch.country.toLowerCase() !== sportsCountryFilter) {
              return false;
            }
            if (!q) return true;
            const cName = (countryNameMap.get(ch.country.toLowerCase()) ?? ch.country).toLowerCase();
            return ch.name.toLowerCase().includes(q) || cName.includes(q);
          });

    // Prioritize France Sport & sports channels at the top when viewing "all"
    const combined = [...huhuFiltered, ...famelackFiltered];
    const healthRank = (ch: FamelackChannel) => {
      const h = channelHealth[ch.nanoid];
      if (!h) return 1;
      if (h.status === 'fluide') return 0;
      if (h.status === 'moyen') return 2;
      return 3;
    };
    const sportRank = (ch: FamelackChannel) => {
      const hay = `${ch.name} ${ch.groupLabel ?? ''}`.toLowerCase();
      if (ch.groupLabel?.toLowerCase() === 'france sport') return 0;
      if (/bein|canal\+|canal \+|dazn|rmc|eurosport|equipe|ligue/i.test(hay)) return 1;
      if (/sport|sky|movistar|tnt|espn|nba|nhl|nfl|arena|fox/i.test(hay)) return 2;
      if (ch.groupLabel?.toLowerCase() === 'france' || ch.country.toLowerCase() === 'fr') return 3;
      return 4;
    };

    return combined.sort((a, b) => {
      if (sortByFluidity) {
        const diff = healthRank(a) - healthRank(b);
        if (diff !== 0) return diff;
      }
      if (a.provider !== b.provider) {
        return a.provider === 'huhu' ? -1 : 1;
      }
      const srDiff = sportRank(a) - sportRank(b);
      if (srDiff !== 0) return srDiff;
      return a.name.localeCompare(b.name, 'fr');
    });
  }, [
    huhuChannels,
    sportsChannels,
    section2Source,
    huhuGroupFilter,
    sportsCountryFilter,
    globalQuery,
    countryNameMap,
    sortByFluidity,
    channelHealth,
  ]);

  // Keep live channel pool synced for Fluidity Agent & automatic channel failover
  useEffect(() => {
    const pool = [...combinedSection2Channels.slice(0, 36), ...filteredWorldChannels.slice(0, 12)];
    channelsPoolRef.current = pool;
    if (!initialFluidityDoneRef.current && pool.length > 0) {
      initialFluidityDoneRef.current = true;
      void runFluidityScan(pool);
    }
  }, [combinedSection2Channels, filteredWorldChannels, runFluidityScan]);

  const sportsCountries = useMemo(() => {
    const codes = new Set<string>();
    sportsChannels.forEach((ch) => codes.add(ch.country.toLowerCase()));
    huhuChannels.forEach((ch) => {
      if (ch.country) codes.add(ch.country.toLowerCase());
    });
    return Array.from(codes).sort((a, b) =>
      (countryNameMap.get(a) ?? a).localeCompare(countryNameMap.get(b) ?? b, 'fr')
    );
  }, [sportsChannels, huhuChannels, countryNameMap]);

  const modalSportsChannels = useMemo(() => {
    const huhuSport = huhuChannels.filter((c) =>
      /sport|bein|dazn|canal|rmc|eurosport|equipe|ligue|sky|tnt|espn|nba/i.test(
        `${c.name} ${c.groupLabel ?? ''}`
      )
    );
    return [...huhuSport.slice(0, 25), ...sportsChannels.slice(0, 15)];
  }, [huhuChannels, sportsChannels]);

  const allReplacementChannels = useMemo(
    () => [...huhuChannels, ...sportsChannels, ...worldChannels],
    [huhuChannels, sportsChannels, worldChannels]
  );

  // Filtered Live & Upcoming Matches (Section 3) — strictly ordered & grouped by Competition/League
  const filterMatchList = useCallback(
    (list: CollectedMatch[]) => {
      const q = globalQuery.trim().toLowerCase();
      return list.filter((m) => {
        if (activeSportTab !== 'Tous' && m.sport !== activeSportTab) return false;
        if (!q) return true;
        return (
          m.homeTeam.toLowerCase().includes(q) ||
          m.awayTeam.toLowerCase().includes(q) ||
          m.league.toLowerCase().includes(q) ||
          m.sport.toLowerCase().includes(q)
        );
      });
    },
    [activeSportTab, globalQuery]
  );

  const visibleLiveMatches = useMemo(() => filterMatchList(liveMatches), [liveMatches, filterMatchList]);
  const visibleUpcomingMatches = useMemo(
    () => filterMatchList(upcomingMatches),
    [upcomingMatches, filterMatchList]
  );
  const visibleRecentMatches = useMemo(() => filterMatchList(recentMatches), [recentMatches, filterMatchList]);

  const groupedLiveMatches = useMemo(
    () => groupMatchesByLeague(visibleLiveMatches),
    [visibleLiveMatches]
  );
  const groupedUpcomingMatches = useMemo(
    () => groupMatchesByLeague(visibleUpcomingMatches.slice(0, matchesVisible)),
    [visibleUpcomingMatches, matchesVisible]
  );

  const toggleSubscribe = (id: string) => {
    setSubscribedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        pushToast('Rappel retiré', 'Vous ne recevrez plus d’alerte pour ce match.', 'info');
      } else {
        next.add(id);
        pushToast('Rappel activé', 'Alerte programmée au coup d’envoi.', 'success');
      }
      return next;
    });
  };

  useEffect(() => {
    const onHashChange = () => {
      if (window.location.hash === '#guide-tv') {
        setActivePage('guide-tv');
      } else if (activePage === 'guide-tv') {
        setActivePage('home');
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [activePage]);

  const openSmartTVGuide = useCallback(() => {
    setActivePage('guide-tv');
    if (window.location.hash !== '#guide-tv') {
      window.history.pushState(null, '', '#guide-tv');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const closeSmartTVGuide = useCallback((sectionHash?: string) => {
    setActivePage('home');
    if (sectionHash) {
      window.history.pushState(null, '', sectionHash);
      window.setTimeout(() => {
        document.querySelector(sectionHash)?.scrollIntoView({ behavior: 'smooth' });
      }, 40);
    } else {
      window.history.pushState(null, '', '#top');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  return (
    <div className="min-h-screen bg-[#0A0E14] text-slate-100">
      {/* ===== TOP BAR (Strict 3-Zone Contract, TV/PC/Mobile responsive) ===== */}
      <header className="sticky top-0 z-40 bg-[#0A0E14]/95 backdrop-blur-md border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={() => closeSmartTVGuide('#top')}
            className="flex items-center gap-2.5 text-xl font-display font-extrabold tracking-wide text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400 rounded"
          >
            <img
              src="/pwa-192x192.png"
              alt="Logo GloryGraphic TV"
              className="w-9 h-9 rounded-lg object-cover bg-white shrink-0 border border-white/15"
            />
            <span>
              Glory<span className="text-cyan-400">Graphic</span> TV
            </span>
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300">
            <a
              href="#monde"
              onClick={(e) => {
                if (activePage === 'guide-tv') {
                  e.preventDefault();
                  closeSmartTVGuide('#monde');
                }
              }}
              className="hover:text-white hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              TV Monde
            </a>
            <a
              href="#sport-tv"
              onClick={(e) => {
                if (activePage === 'guide-tv') {
                  e.preventDefault();
                  closeSmartTVGuide('#sport-tv');
                }
              }}
              className="hover:text-white hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Chaînes Sport
            </a>
            <a
              href="#matchs"
              onClick={(e) => {
                if (activePage === 'guide-tv') {
                  e.preventDefault();
                  closeSmartTVGuide('#matchs');
                }
              }}
              className="hover:text-white hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Matchs Direct
            </a>
            <a
              href="#portails"
              onClick={(e) => {
                if (activePage === 'guide-tv') {
                  e.preventDefault();
                  closeSmartTVGuide('#portails');
                }
              }}
              className="hover:text-white hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Sources
            </a>
            <a
              href="#guide-tv"
              onClick={(e) => {
                e.preventDefault();
                openSmartTVGuide();
              }}
              className={`hover:text-white hover:underline underline-offset-4 whitespace-nowrap shrink-0 ${
                activePage === 'guide-tv' ? 'text-cyan-300 underline' : ''
              }`}
            >
              Guide Smart TV
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton onOpenSmartTVGuide={openSmartTVGuide} />
          </div>
        </div>
      </header>

      <main id="top" className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-10 pb-20">
        {activePage === 'guide-tv' ? (
          <SmartTVGuidePage onBack={() => closeSmartTVGuide()} />
        ) : (
          <>
        {/* ===== COMPACT SEARCH & QUICK BAR (TV / PC / Mobile) ===== */}
        <section aria-label="Recherche globale" className="flex items-center justify-between gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={globalQuery}
              onChange={(e) => setGlobalQuery(e.target.value)}
              placeholder="Rechercher une chaîne, un pays, une langue ou un match…"
              aria-label="Recherche globale"
              className="w-full min-h-11 bg-[#111722] border border-white/10 focus:border-cyan-400/60 rounded-lg pl-10 pr-4 text-sm text-white placeholder:text-slate-500 outline-none"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openSmartTVGuide}
              className="min-h-11 flex items-center gap-2 px-3.5 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              <Tv className="w-4 h-4 text-cyan-400 shrink-0" />
              Guide Smart TV
            </button>
            <button
              type="button"
              onClick={() => {
                setUnreadCount(0);
                setNotifOpen(true);
              }}
              className="min-h-11 flex items-center gap-2 px-3.5 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              <Bell className="w-4 h-4 text-cyan-400" />
              Rappels {unreadCount > 0 ? `(${unreadCount})` : ''}
            </button>
          </div>
        </section>

        {/* ===== SECTION 1 : CHAÎNES WEB DIRECTES DU MONDE (2 COLONNES, PAYS & LANGUE — STYLE FAMELACK) ===== */}
        <section id="monde" className="scroll-mt-20 space-y-4">
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h1 className="text-2xl sm:text-3xl font-display font-bold text-white flex items-center gap-2.5">
                <Globe className="w-6 h-6 text-cyan-400 shrink-0" />
                Chaînes TV du monde par pays & langue
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                {countries.length > 0
                  ? `${countries.length} pays indexés · Sélectionnez un pays et une langue pour lire en direct`
                  : 'Chargement de l’annuaire mondial…'}
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap w-full lg:w-auto">
              <select
                value={selectedCountry}
                onChange={(e) => setSelectedCountry(e.target.value)}
                aria-label="Choisir un pays"
                className="min-h-11 flex-1 sm:flex-initial bg-[#111722] border border-white/10 rounded-lg px-3 text-sm text-slate-100 outline-none focus:border-cyan-400/60"
              >
                <option value="">🌐 Tous les pays</option>
                {countries.map((c) => (
                  <option key={c.code} value={c.code}>
                    {flagEmoji(c.code)} {c.country} ({c.channelCount})
                  </option>
                ))}
              </select>

              <select
                value={selectedLanguage}
                onChange={(e) => setSelectedLanguage(e.target.value)}
                aria-label="Choisir une langue"
                className="min-h-11 flex-1 sm:flex-initial bg-[#111722] border border-white/10 rounded-lg px-3 text-sm text-slate-100 outline-none focus:border-cyan-400/60"
              >
                <option value="all">Toutes les langues</option>
                {availableLanguages.map((lang) => (
                  <option key={lang} value={lang}>
                    {languageLabel(lang)}
                  </option>
                ))}
              </select>

              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value as FamelackCategory)}
                aria-label="Choisir une catégorie"
                className="min-h-11 flex-1 sm:flex-initial bg-[#111722] border border-white/10 rounded-lg px-3 text-sm text-slate-100 outline-none focus:border-cyan-400/60"
              >
                {FAMELACK_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {worldStatus === 'loading' ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400 bg-[#111722] border border-white/10 rounded-xl">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
              Chargement des chaînes en direct…
            </div>
          ) : worldStatus === 'error' ? (
            <div className="py-8 text-center text-sm text-rose-300 bg-[#111722] border border-white/10 rounded-xl">
              Impossible de charger les chaînes pour cette sélection.
            </div>
          ) : filteredWorldChannels.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-400 bg-[#111722] border border-white/10 rounded-xl">
              Aucune chaîne trouvée pour ces filtres.
            </div>
          ) : (
            <div className="space-y-4">
              {groupedWorldByCountry.map(([code, list]) => (
                <div key={code} className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400 px-1">
                    <span className="font-bold text-slate-200">
                      {flagEmoji(code)} {countryNameMap.get(code) ?? code.toUpperCase()}
                    </span>
                    <span className="font-mono-tabular">{list.length} chaîne(s)</span>
                  </div>

                  {/* Strict 2-column Huhu.to / Famelack layout */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                    {list.map((ch) => (
                      <button
                        key={ch.nanoid}
                        type="button"
                        onClick={() => {
                          setPlayingMatch(null);
                          setPlayingChannel(ch);
                        }}
                        className="group min-h-12 w-full text-left bg-[#111722] hover:bg-[#161E2C] border border-white/10 hover:border-cyan-400/50 rounded-lg px-4 py-2.5 flex items-center justify-between gap-3 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400"
                      >
                        <div className="min-w-0 flex items-center gap-3">
                          <span className="text-lg shrink-0" aria-hidden="true">
                            {flagEmoji(ch.country)}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-white truncate">{ch.name}</p>
                            <p className="text-xs text-slate-400 truncate flex items-center gap-1.5">
                              <span>{ch.languages.slice(0, 2).map(languageLabel).join(', ') || 'Langue diverse'}</span>
                              {ch.sources.youtube?.length ? (
                                <MonitorPlay className="w-3 h-3 text-rose-400 shrink-0" aria-label="YouTube" />
                              ) : null}
                              {ch.isGeoBlocked ? (
                                <MapPinOff className="w-3 h-3 text-amber-300 shrink-0" aria-label="Géo-restreinte" />
                              ) : null}
                              {channelHealth[ch.nanoid] ? (
                                <span
                                  className={`inline-flex items-center gap-1 shrink-0 font-medium ${
                                    channelHealth[ch.nanoid].status === 'fluide'
                                      ? 'text-emerald-300'
                                      : channelHealth[ch.nanoid].status === 'moyen'
                                        ? 'text-amber-300'
                                        : 'text-rose-300'
                                  }`}
                                >
                                  ·{' '}
                                  {channelHealth[ch.nanoid].status === 'fluide'
                                    ? 'Fluide'
                                    : channelHealth[ch.nanoid].status === 'moyen'
                                      ? 'Moyen'
                                      : 'Instable'}
                                  {channelHealth[ch.nanoid].latencyMs
                                    ? ` (${channelHealth[ch.nanoid].latencyMs} ms)`
                                    : ''}
                                </span>
                              ) : null}
                            </p>
                          </div>
                        </div>
                        <span className="w-8 h-8 rounded-md bg-cyan-400/10 group-hover:bg-cyan-400 text-cyan-300 group-hover:text-[#0A0E14] flex items-center justify-center shrink-0 transition-colors">
                          <Play className="w-3.5 h-3.5 fill-current" />
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              {worldVisible < filteredWorldChannels.length && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => setWorldVisible((v) => v + PAGE_SIZE)}
                    className="min-h-10 px-5 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
                  >
                    Afficher plus ({filteredWorldChannels.length - worldVisible} restantes)
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {/* ===== SECTION 2 : CHAÎNES DIRECTES HUHU.TO & TV SPORT (2 COLONNES) ===== */}
        <section id="sport-tv" className="scroll-mt-20 space-y-4 pt-4 border-t border-white/10">
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-2xl sm:text-3xl font-display font-bold text-white flex items-center gap-2.5">
                <Radio className="w-6 h-6 text-cyan-400 shrink-0" />
                Chaînes directes Huhu.to & TV Sport
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                {combinedSection2Channels.length} chaînes disponibles ({huhuChannels.length} Huhu.to +{' '}
                {sportsChannels.length} sportives) — lecture directe intégrée
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap w-full lg:w-auto">
              <select
                value={section2Source}
                onChange={(e) => {
                  setSection2Source(e.target.value as 'all' | 'huhu' | 'famelack');
                  setSportsVisible(SPORT_PAGE_SIZE);
                }}
                aria-label="Source des chaînes"
                className="min-h-11 bg-[#111722] border border-white/10 rounded-lg px-3 text-sm text-slate-100 outline-none focus:border-cyan-400/60"
              >
                <option value="all">Toutes (Huhu.to + Famelack)</option>
                <option value="huhu">Huhu.to ({huhuChannels.length})</option>
                <option value="famelack">Famelack Sport ({sportsChannels.length})</option>
              </select>

              {huhuGroups.length > 0 && section2Source !== 'famelack' && (
                <select
                  value={huhuGroupFilter}
                  onChange={(e) => {
                    setHuhuGroupFilter(e.target.value);
                    setSportsCountryFilter('all');
                  }}
                  aria-label="Filtrer les chaînes Huhu.to par pays"
                  className="min-h-11 bg-[#111722] border border-white/10 rounded-lg px-3 text-sm text-slate-100 outline-none focus:border-cyan-400/60"
                >
                  <option value="all">Huhu.to : Tous les groupes</option>
                  {huhuGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={sportsCountryFilter}
                onChange={(e) => {
                  setSportsCountryFilter(e.target.value);
                  setSportsVisible(SPORT_PAGE_SIZE);
                }}
                aria-label="Filtrer par pays"
                className="min-h-11 bg-[#111722] border border-white/10 rounded-lg px-3 text-sm text-slate-100 outline-none focus:border-cyan-400/60"
              >
                <option value="all">🌐 Tous les pays</option>
                {sportsCountries.map((code) => (
                  <option key={code} value={code}>
                    {flagEmoji(code)} {countryNameMap.get(code) ?? code.toUpperCase()}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setSortByFluidity((v) => !v)}
                className={`min-h-11 flex items-center gap-1.5 px-3 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  sortByFluidity
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-[#111722] border-white/10 text-slate-200 hover:bg-white/10'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                Les plus fluides d’abord
              </button>
            </div>
          </div>

          {sportsStatus === 'loading' && combinedSection2Channels.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400 bg-[#111722] border border-white/10 rounded-xl">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
              Chargement des chaînes Huhu.to & TV Sport…
            </div>
          ) : combinedSection2Channels.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-400 bg-[#111722] border border-white/10 rounded-xl">
              Aucune chaîne trouvée pour cette recherche.
            </div>
          ) : (
            <div className="space-y-4">
              {/* Strict 2-column Sports & Huhu.to Channels Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                {combinedSection2Channels.slice(0, sportsVisible).map((ch) => (
                  <button
                    key={ch.nanoid}
                    type="button"
                    onClick={() => {
                      setPlayingMatch(null);
                      setPlayingChannel(ch);
                    }}
                    className="group min-h-12 w-full text-left bg-[#111722] hover:bg-[#161E2C] border border-white/10 hover:border-cyan-400/50 rounded-lg px-4 py-2.5 flex items-center justify-between gap-3 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400"
                  >
                    <div className="min-w-0 flex items-center gap-3">
                      <span className="text-lg shrink-0" aria-hidden="true">
                        {ch.country ? flagEmoji(ch.country) : '📺'}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{ch.name}</p>
                        <p className="text-xs text-slate-400 truncate flex items-center gap-1.5">
                          <span className="truncate">
                            {ch.provider === 'huhu'
                              ? `Huhu.to · ${ch.groupLabel ?? 'Direct'}`
                              : `${countryNameMap.get(ch.country.toLowerCase()) ?? ch.country.toUpperCase()} · ${ch.languages.slice(0, 2).map(languageLabel).join(', ') || 'Sport'}`}
                          </span>
                          {channelHealth[ch.nanoid] && (
                            <span
                              className={`inline-flex items-center gap-1 shrink-0 font-medium ${
                                channelHealth[ch.nanoid].status === 'fluide'
                                  ? 'text-emerald-300'
                                  : channelHealth[ch.nanoid].status === 'moyen'
                                    ? 'text-amber-300'
                                    : 'text-rose-300'
                              }`}
                            >
                              ·{' '}
                              {channelHealth[ch.nanoid].status === 'fluide'
                                ? 'Fluide'
                                : channelHealth[ch.nanoid].status === 'moyen'
                                  ? 'Moyen'
                                  : 'Instable'}
                              {channelHealth[ch.nanoid].latencyMs
                                ? ` ${channelHealth[ch.nanoid].latencyMs} ms`
                                : ''}
                            </span>
                          )}
                        </p>
                      </div>
                    </div>
                    <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-cyan-400/10 group-hover:bg-cyan-400 text-cyan-300 group-hover:text-[#0A0E14] text-xs font-bold shrink-0 transition-colors">
                      <Play className="w-3 h-3 fill-current" />
                      Lire
                    </span>
                  </button>
                ))}
              </div>

              {(sportsVisible < combinedSection2Channels.length || huhuHasMore) && (
                <div className="flex items-center justify-center gap-3 flex-wrap">
                  {sportsVisible < combinedSection2Channels.length && (
                    <button
                      type="button"
                      onClick={() => setSportsVisible((v) => v + SPORT_PAGE_SIZE)}
                      className="min-h-10 px-5 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
                    >
                      Afficher plus ({combinedSection2Channels.length - sportsVisible} restantes)
                    </button>
                  )}
                  {huhuHasMore && section2Source !== 'famelack' && (
                    <button
                      type="button"
                      onClick={() => void loadMoreHuhu()}
                      disabled={huhuLoadingMore}
                      className="min-h-10 px-5 rounded-lg bg-cyan-400/15 hover:bg-cyan-400/25 border border-cyan-400/40 text-xs font-semibold text-cyan-200 transition-colors disabled:opacity-50"
                    >
                      {huhuLoadingMore ? 'Chargement…' : 'Charger +1 200 chaînes Huhu.to'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* ===== SECTION 3 : AGENT COLLECTEUR DE MATCHS EN COURS & À VENIR (2 COLONNES — FCTV33 / CRIFTY TV) ===== */}
        <section id="matchs" className="scroll-mt-20 space-y-4 pt-4 border-t border-white/10">
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-2xl sm:text-3xl font-display font-bold text-white flex items-center gap-2.5">
                <Trophy className="w-6 h-6 text-cyan-400 shrink-0" />
                Événements & matchs collectés en direct
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                {liveMatches.length} directs · {upcomingMatches.length} à venir · actualisation continue ({new Date(
                  agentMeta.collectedAt
                ).toLocaleTimeString('fr-FR', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })})
              </p>
            </div>

            <div className="flex items-center bg-[#111722] border border-white/10 rounded-lg p-1 gap-1 overflow-x-auto max-w-full">
              {(['Tous', 'Football', 'Basketball', 'Tennis', 'Autres'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => {
                    setActiveSportTab(tab);
                    setMatchesVisible(20);
                  }}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activeSportTab === tab
                      ? 'bg-cyan-400 text-[#0A0E14]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          {/* 2-Column Match View: Column 1 = Live (+ recent if none live), Column 2 = Upcoming */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            {/* Column 1: Live Matches */}
            <div className="bg-[#111722] border border-white/10 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between bg-white/[0.02]">
                <span className="text-xs font-bold uppercase tracking-wider text-rose-400">
                  Matchs en cours ({visibleLiveMatches.length})
                </span>
                <span className="text-xs text-slate-400">FCTV33 · Crifty TV · Huhu.to</span>
              </div>

              <div className="divide-y divide-white/10">
                {groupedLiveMatches.length > 0 ? (
                  groupedLiveMatches.map((grp) => (
                    <div key={`${grp.sport}_${grp.league}`}>
                      <div className="px-4 py-2 bg-white/[0.03] border-b border-white/10 flex items-center justify-between text-xs">
                        <span className="font-bold text-cyan-300 truncate">
                          {grp.sport} · {grp.league}
                        </span>
                        <span className="font-mono-tabular text-slate-400 shrink-0">
                          {grp.matches.length}
                        </span>
                      </div>
                      <div className="divide-y divide-white/5">
                        {grp.matches.map((m) => {
                          const analysis = matchAnalyses[m.id];
                          const radarJustUpdated = (radarHighlightedIds[m.id] ?? 0) > nowMs;
                          const matchedCh = getChannelsForMatch(
                            m,
                            allReplacementChannels,
                            channelHealth,
                            1
                          )[0];
                          return (
                            <div
                              key={m.id}
                              className={`px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                                radarJustUpdated
                                  ? 'bg-emerald-500/10 hover:bg-emerald-500/15'
                                  : 'hover:bg-white/[0.02]'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="text-xs text-slate-400 truncate">
                                  <span className="text-rose-300 font-semibold">{m.statusDetail}</span>
                                  {matchedCh ? ` · Chaîne : ${matchedCh.name}` : m.broadcasterHint ? ` · ${m.broadcasterHint}` : ''}
                                  {radarJustUpdated ? ' · ⚡ Score mis à jour' : ''}
                                </p>
                                <p className="text-sm font-semibold text-white truncate mt-0.5">
                                  {m.homeTeam}{' '}
                                  <span className="font-mono-tabular text-cyan-300 mx-1">
                                    {m.homeScore} - {m.awayScore}
                                  </span>{' '}
                                  {m.awayTeam}
                                </p>
                                {analysis && (
                                  <p className="text-[11px] text-emerald-300/90 truncate mt-0.5">
                                    Analyse : {analysis.prediction.favoriteLabel} (
                                    {Math.max(analysis.prediction.homePct, analysis.prediction.awayPct)}%)
                                    {analysis.homeForm.length > 0
                                      ? ` · Forme ${analysis.homeForm.slice(0, 3).join('-')}`
                                      : ''}
                                  </p>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setAnalyzingMatch(m)}
                                  title="Voir l’analyse détaillée du match"
                                  className="min-h-9 flex items-center gap-1 px-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
                                >
                                  <BarChart3 className="w-3.5 h-3.5 text-cyan-300" />
                                  <span className="hidden sm:inline">Analyser</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPlayingChannel(null);
                                    setPlayingMatch(m);
                                  }}
                                  className="min-h-9 flex items-center gap-1.5 px-3 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] text-xs font-bold shrink-0 transition-colors"
                                >
                                  <Play className="w-3 h-3 fill-current" />
                                  Lire
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                ) : (
                  <>
                    <div className="px-4 py-3 text-xs text-slate-400">
                      Aucun match en cours à cette minute — derniers résultats collectés :
                    </div>
                    {visibleRecentMatches.slice(0, 6).map((m) => (
                      <div
                        key={m.id}
                        className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-xs text-slate-400 truncate">
                            {m.sport} · {m.league} · {m.statusDetail}
                          </p>
                          <p className="text-sm font-semibold text-white truncate mt-0.5">
                            {m.homeTeam}{' '}
                            <span className="font-mono-tabular text-slate-300 mx-1">
                              {m.homeScore} - {m.awayScore}
                            </span>{' '}
                            {m.awayTeam}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setAnalyzingMatch(m)}
                            title="Voir l’analyse du match"
                            className="min-h-9 flex items-center gap-1 px-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
                          >
                            <BarChart3 className="w-3.5 h-3.5 text-cyan-300" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPlayingChannel(null);
                              setPlayingMatch(m);
                            }}
                            className="min-h-9 flex items-center gap-1.5 px-3 rounded-lg bg-white/5 hover:bg-cyan-400 hover:text-[#0A0E14] border border-white/10 text-xs font-semibold text-slate-200 shrink-0 transition-colors"
                          >
                            <Play className="w-3 h-3" />
                            Flux TV
                          </button>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>

            {/* Column 2: Upcoming Matches (strictly ordered & grouped by League) */}
            <div className="bg-[#111722] border border-white/10 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between bg-white/[0.02]">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                  Matchs à venir ({visibleUpcomingMatches.length})
                </span>
                <span className="text-xs text-slate-400">Par ligue & horaire</span>
              </div>

              <div className="divide-y divide-white/10">
                {groupedUpcomingMatches.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-400">
                    Aucun match à venir trouvé pour cette sélection.
                  </div>
                ) : (
                  groupedUpcomingMatches.map((grp) => (
                    <div key={`up_${grp.sport}_${grp.league}`}>
                      <div className="px-4 py-2 bg-white/[0.03] border-b border-white/10 flex items-center justify-between text-xs">
                        <span className="font-bold text-amber-300 truncate">
                          {grp.sport} · {grp.league}
                        </span>
                        <span className="font-mono-tabular text-slate-400 shrink-0">
                          {grp.matches.length}
                        </span>
                      </div>
                      <div className="divide-y divide-white/5">
                        {grp.matches.map((m) => {
                          const sub = subscribedIds.has(m.id);
                          const analysis = matchAnalyses[m.id];
                          const matchedCh = getChannelsForMatch(
                            m,
                            allReplacementChannels,
                            channelHealth,
                            1
                          )[0];
                          const timeStr = new Date(m.startTimeMs).toLocaleTimeString('fr-FR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          });

                          return (
                            <div
                              key={m.id}
                              className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors"
                            >
                              <div className="min-w-0">
                                <p className="text-xs text-slate-400 truncate">
                                  <span className="font-mono-tabular text-amber-300 font-semibold">
                                    {timeStr}
                                  </span>
                                  {matchedCh
                                    ? ` · Chaîne : ${matchedCh.name}`
                                    : m.broadcasterHint
                                      ? ` · ${m.broadcasterHint}`
                                      : ''}
                                </p>
                                <p className="text-sm font-semibold text-white truncate mt-0.5">
                                  {m.homeTeam} <span className="text-slate-500">vs</span> {m.awayTeam}
                                </p>
                                {analysis && (
                                  <p className="text-[11px] text-emerald-300/90 truncate mt-0.5">
                                    Analyse : {analysis.prediction.favoriteLabel} (
                                    {Math.max(analysis.prediction.homePct, analysis.prediction.awayPct)}%)
                                    {analysis.homeForm.length > 0
                                      ? ` · Forme ${analysis.homeForm.slice(0, 3).join('-')}`
                                      : ''}
                                  </p>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setAnalyzingMatch(m)}
                                  title="Voir l’analyse statistique"
                                  className="min-h-9 flex items-center gap-1 px-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
                                >
                                  <BarChart3 className="w-3.5 h-3.5 text-cyan-300" />
                                  <span className="hidden sm:inline">Analyser</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => toggleSubscribe(m.id)}
                                  aria-label={sub ? 'Retirer le rappel' : 'Me notifier'}
                                  className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-colors ${
                                    sub
                                      ? 'bg-cyan-400/15 border-cyan-400/50 text-cyan-300'
                                      : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                                  }`}
                                >
                                  <BellRing className="w-3.5 h-3.5" />
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setPlayingChannel(null);
                                    setPlayingMatch(m);
                                  }}
                                  className="min-h-9 flex items-center gap-1.5 px-3 rounded-lg bg-white/5 hover:bg-cyan-400 hover:text-[#0A0E14] border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
                                >
                                  <Tv className="w-3.5 h-3.5" />
                                  Lire
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {visibleUpcomingMatches.length > matchesVisible && (
                <div className="px-4 py-3 border-t border-white/10 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setMatchesVisible((v) => v + 20)}
                    className="min-h-9 px-4 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
                  >
                    Voir plus de matchs ({visibleUpcomingMatches.length - matchesVisible} restants)
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* ===== SECTION 4 : PORTAILS SOURCES (2 COLONNES) ===== */}
        <section id="portails" className="scroll-mt-20 space-y-4 pt-4 border-t border-white/10">
          <h2 className="text-xl sm:text-2xl font-display font-bold text-white">
            Sources intégrées (Famelack · Huhu.to · FCTV33 · Crifty TV)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {STREAM_PORTALS.map((p) => (
              <a
                key={p.id}
                href={p.url}
                target="_blank"
                rel="noopener noreferrer"
                className="bg-[#111722] hover:bg-[#161E2C] border border-white/10 hover:border-cyan-400/40 rounded-lg px-4 py-3.5 flex items-center justify-between gap-3 transition-colors"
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
          </>
        )}
      </main>

      {/* ===== INTEGRATED PLAYER, ANALYSIS & NOTIFICATIONS MODALS ===== */}
      <LiveStreamModal
        channel={playingChannel}
        match={playingMatch}
        sportsChannels={modalSportsChannels}
        allChannels={allReplacementChannels}
        channelHealth={channelHealth}
        countryName={
          playingChannel
            ? countryNameMap.get(playingChannel.country.toLowerCase())
            : undefined
        }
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

      {/* Toast stack */}
      <div aria-live="polite" className="fixed bottom-4 right-4 z-[70] flex flex-col gap-2 w-[320px] max-w-[92vw]">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-4 py-3 rounded-lg border shadow-xl bg-[#111722]/95 backdrop-blur-md text-xs ${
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
