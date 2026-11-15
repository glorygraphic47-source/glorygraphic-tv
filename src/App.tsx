import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  ExternalLink,
  Globe,
  Loader2,
  MapPinOff,
  MonitorPlay,
  Play,
  Radio,
  RefreshCw,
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
import { STREAM_PORTALS, runMatchCollectorAgent } from '@/src/services/matchAgent';
import { LiveStreamModal } from '@/src/components/LiveStreamModal';
import { NotificationsModal } from '@/src/components/NotificationsModal';
import { OfflineIndicator } from '@/src/components/OfflineIndicator';
import { PWAInstallButton } from '@/src/components/PWAInstallButton';
import type { CollectedMatch, NotificationHistoryItem, ToastMessage } from '@/src/types/tv';

const PAGE_SIZE = 30;
const SPORT_PAGE_SIZE = 24;

export default function App() {
  // Global search & section visibility
  const [globalQuery, setGlobalQuery] = useState('');
  const [activeSportTab, setActiveSportTab] = useState<'Tous' | 'Football' | 'Basketball' | 'Tennis'>('Tous');

  // Famelack World TV state (Section 1)
  const [countries, setCountries] = useState<FamelackCountry[]>([]);
  const [selectedCountry, setSelectedCountry] = useState('fr');
  const [selectedCategory, setSelectedCategory] = useState<FamelackCategory>('all');
  const [selectedLanguage, setSelectedLanguage] = useState('all');
  const [worldChannels, setWorldChannels] = useState<FamelackChannel[]>([]);
  const [worldStatus, setWorldStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [worldVisible, setWorldVisible] = useState(PAGE_SIZE);

  // World Sports TV state (Section 2 - Huhu.to style)
  const [sportsChannels, setSportsChannels] = useState<FamelackChannel[]>([]);
  const [sportsStatus, setSportsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [sportsCountryFilter, setSportsCountryFilter] = useState('all');
  const [sportsVisible, setSportsVisible] = useState(SPORT_PAGE_SIZE);

  // Live Match Collector Agent state (Section 3 - FCTV33 / Crifty TV style)
  const [liveMatches, setLiveMatches] = useState<CollectedMatch[]>([]);
  const [upcomingMatches, setUpcomingMatches] = useState<CollectedMatch[]>([]);
  const [recentMatches, setRecentMatches] = useState<CollectedMatch[]>([]);
  const [agentStatus, setAgentStatus] = useState<'scanning' | 'ready' | 'error'>('scanning');
  const [agentMeta, setAgentMeta] = useState({ collectedAt: Date.now(), onlineFeedsCount: 0 });
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Player, notifications & toasts
  const [playingChannel, setPlayingChannel] = useState<FamelackChannel | null>(null);
  const [playingMatch, setPlayingMatch] = useState<CollectedMatch | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [subscribedIds, setSubscribedIds] = useState<Set<string>>(() => new Set());
  const [notifHistory, setNotifHistory] = useState<NotificationHistoryItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const triggeredAlertsRef = useRef<Set<string>>(new Set());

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

  // Load Famelack countries + all world sports channels once on mount
  useEffect(() => {
    fetchFamelackCountries()
      .then(setCountries)
      .catch(() => {});

    setSportsStatus('loading');
    fetchAllSportsChannels()
      .then((list) => {
        setSportsChannels(list);
        setSportsStatus('ready');
      })
      .catch(() => setSportsStatus('error'));
  }, []);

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

  // Match Collector Agent runner
  const runAgent = useCallback(
    async (notifyUser = false) => {
      setAgentStatus('scanning');
      try {
        const res = await runMatchCollectorAgent();
        setLiveMatches(res.liveMatches);
        setUpcomingMatches(res.upcomingMatches);
        setRecentMatches(res.recentMatches);
        setAgentMeta({
          collectedAt: res.collectedAt,
          onlineFeedsCount: res.onlineFeedsCount,
        });
        setAgentStatus('ready');

        if (notifyUser) {
          pushToast(
            'Agent collecteur actualisé',
            `${res.liveMatches.length} directs et ${res.upcomingMatches.length} matchs à venir collectés.`,
            'success'
          );
        }
      } catch {
        setAgentStatus('error');
        if (notifyUser) {
          pushToast('Erreur de collecte', 'Impossible de joindre les flux sportifs.', 'warning');
        }
      }
    },
    [pushToast]
  );

  useEffect(() => {
    void runAgent(false);
    const interval = window.setInterval(() => {
      void runAgent(false);
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [runAgent]);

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

  // Filtered Sports Channels (Section 2)
  const sportsCountries = useMemo(() => {
    const codes = new Set<string>();
    sportsChannels.forEach((ch) => codes.add(ch.country.toLowerCase()));
    return Array.from(codes).sort((a, b) =>
      (countryNameMap.get(a) ?? a).localeCompare(countryNameMap.get(b) ?? b, 'fr')
    );
  }, [sportsChannels, countryNameMap]);

  const filteredSportsChannels = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    return sportsChannels.filter((ch) => {
      if (sportsCountryFilter !== 'all' && ch.country.toLowerCase() !== sportsCountryFilter) {
        return false;
      }
      if (!q) return true;
      const cName = (countryNameMap.get(ch.country.toLowerCase()) ?? ch.country).toLowerCase();
      return ch.name.toLowerCase().includes(q) || cName.includes(q);
    });
  }, [sportsChannels, sportsCountryFilter, globalQuery, countryNameMap]);

  // Filtered Live & Upcoming Matches (Section 3)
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

  return (
    <div className="min-h-screen bg-[#0A0E14] text-slate-100">
      {/* ===== TOP BAR (Strict 3-Zone Contract, TV/PC/Mobile responsive) ===== */}
      <header className="sticky top-0 z-40 bg-[#0A0E14]/95 backdrop-blur-md border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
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
            <a href="#monde" className="hover:text-white hover:underline underline-offset-4 whitespace-nowrap shrink-0">
              TV Monde
            </a>
            <a href="#sport-tv" className="hover:text-white hover:underline underline-offset-4 whitespace-nowrap shrink-0">
              Chaînes Sport
            </a>
            <a href="#matchs" className="hover:text-white hover:underline underline-offset-4 whitespace-nowrap shrink-0">
              Matchs Direct
            </a>
            <a href="#portails" className="hover:text-white hover:underline underline-offset-4 whitespace-nowrap shrink-0">
              Sources
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => void runAgent(true)}
              disabled={agentStatus === 'scanning'}
              className="flex items-center gap-2 min-h-10 px-4 rounded-lg bg-cyan-400 hover:bg-cyan-300 disabled:opacity-60 text-[#0A0E14] text-xs font-bold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-white"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${agentStatus === 'scanning' ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{agentStatus === 'scanning' ? 'Collecte…' : 'Actualiser l’agent'}</span>
              <span className="sm:hidden">{agentStatus === 'scanning' ? '…' : 'Actualiser'}</span>
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-10 pb-20">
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
              onClick={() => {
                setUnreadCount(0);
                setNotifOpen(true);
              }}
              className="min-h-11 flex items-center gap-2 px-3.5 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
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

        {/* ===== SECTION 2 : CHAÎNES SPORTIVES DU MONDE (2 COLONNES — STYLE HUHU.TO) ===== */}
        <section id="sport-tv" className="scroll-mt-20 space-y-4 pt-4 border-t border-white/10">
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-2xl sm:text-3xl font-display font-bold text-white flex items-center gap-2.5">
                <Radio className="w-6 h-6 text-cyan-400 shrink-0" />
                Toutes les chaînes sportives du monde
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                {filteredSportsChannels.length} chaînes sportives en direct (grille compacte type Huhu.to)
              </p>
            </div>

            <select
              value={sportsCountryFilter}
              onChange={(e) => {
                setSportsCountryFilter(e.target.value);
                setSportsVisible(SPORT_PAGE_SIZE);
              }}
              aria-label="Filtrer les chaînes sportives par pays"
              className="min-h-11 bg-[#111722] border border-white/10 rounded-lg px-3 text-sm text-slate-100 outline-none focus:border-cyan-400/60"
            >
              <option value="all">🌐 Tous les pays ({sportsChannels.length})</option>
              {sportsCountries.map((code) => (
                <option key={code} value={code}>
                  {flagEmoji(code)} {countryNameMap.get(code) ?? code.toUpperCase()}
                </option>
              ))}
            </select>
          </div>

          {sportsStatus === 'loading' ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400 bg-[#111722] border border-white/10 rounded-xl">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
              Chargement des chaînes sportives…
            </div>
          ) : filteredSportsChannels.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-400 bg-[#111722] border border-white/10 rounded-xl">
              Aucune chaîne sportive trouvée.
            </div>
          ) : (
            <div className="space-y-4">
              {/* Strict 2-column Sports Channels Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                {filteredSportsChannels.slice(0, sportsVisible).map((ch) => (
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
                        <p className="text-xs text-slate-400 truncate">
                          {countryNameMap.get(ch.country.toLowerCase()) ?? ch.country.toUpperCase()} ·{' '}
                          {ch.languages.slice(0, 2).map(languageLabel).join(', ') || 'Sport'}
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

              {sportsVisible < filteredSportsChannels.length && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setSportsVisible((v) => v + SPORT_PAGE_SIZE)}
                    className="min-h-10 px-5 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
                  >
                    Voir plus de chaînes sport ({filteredSportsChannels.length - sportsVisible} restantes)
                  </button>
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
                Agent automatique ({agentMeta.onlineFeedsCount} compétitions actives · mis à jour à{' '}
                {new Date(agentMeta.collectedAt).toLocaleTimeString('fr-FR', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
                ) — cliquez sur un match pour le lire.
              </p>
            </div>

            <div className="flex items-center bg-[#111722] border border-white/10 rounded-lg p-1 gap-1">
              {(['Tous', 'Football', 'Basketball', 'Tennis'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveSportTab(tab)}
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
                <span className="text-xs text-slate-400">FCTV33 · Huhu.to · Crifty TV</span>
              </div>

              <div className="divide-y divide-white/10">
                {visibleLiveMatches.length > 0 ? (
                  visibleLiveMatches.map((m) => (
                    <div
                      key={m.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-xs text-cyan-300 font-medium truncate">
                          {m.sport} · {m.league} · {m.statusDetail}
                        </p>
                        <p className="text-sm font-semibold text-white truncate mt-0.5">
                          {m.homeTeam}{' '}
                          <span className="font-mono-tabular text-cyan-300 mx-1">
                            {m.homeScore} - {m.awayScore}
                          </span>{' '}
                          {m.awayTeam}
                        </p>
                      </div>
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
                    ))}
                  </>
                )}
              </div>
            </div>

            {/* Column 2: Upcoming Matches */}
            <div className="bg-[#111722] border border-white/10 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between bg-white/[0.02]">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                  Matchs à venir ({visibleUpcomingMatches.length})
                </span>
                <span className="text-xs text-slate-400">Lecture & rappels</span>
              </div>

              <div className="divide-y divide-white/10">
                {visibleUpcomingMatches.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-400">
                    Aucun match à venir trouvé pour cette sélection.
                  </div>
                ) : (
                  visibleUpcomingMatches.slice(0, 8).map((m) => {
                    const sub = subscribedIds.has(m.id);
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
                            {m.sport} · {m.league} ·{' '}
                            <span className="font-mono-tabular text-amber-300">{timeStr}</span>
                            {m.broadcasterHint ? ` · ${m.broadcasterHint}` : ''}
                          </p>
                          <p className="text-sm font-semibold text-white truncate mt-0.5">
                            {m.homeTeam} <span className="text-slate-500">vs</span> {m.awayTeam}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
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
                  })
                )}
              </div>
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
      </main>

      {/* ===== INTEGRATED PLAYER & NOTIFICATIONS MODALS ===== */}
      <LiveStreamModal
        channel={playingChannel}
        match={playingMatch}
        sportsChannels={sportsChannels}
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
