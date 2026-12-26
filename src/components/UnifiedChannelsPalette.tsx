import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Globe,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Trophy,
  Tv,
  X,
} from 'lucide-react';
import {
  fetchAllSportsChannels,
  findMatchingCountries,
  flagEmoji,
  getCountryFrenchName,
  languageLabel,
  normalizeSearchText,
  type FamelackChannel,
  type FamelackCountry,
} from '@/src/services/famelackApi';
import { fetchFootChannels, type FootChannelsResponse } from '@/src/services/footChannelsApi';
import {
  fetchWorldIptvChannels,
  filterSpecialIptvChannels,
  POPULAR_SPECIAL_QUERIES,
  SPECIAL_CATEGORY_SHORT_LABELS,
  type SpecialCategoryId,
  type WorldIptvResponse,
} from '@/src/services/worldIptvApi';
import { runFluidityAgent, sortChannelsByFluidity } from '@/src/services/fluidityAgent';
import {
  mergeSportsPools,
  searchSportsChannelsWithSimilar,
} from '@/src/services/sportsSearch';
import { ChannelLogo } from '@/src/components/ChannelLogo';
import type { ChannelHealth } from '@/src/types/tv';

export type ChannelColumnId = 'countries' | 'sports' | 'special';

interface UnifiedChannelsPaletteProps {
  countries: FamelackCountry[];
  countryNameMap: Map<string, string>;
  selectedCountry: string;
  onChangeCountry: (code: string) => void;
  worldChannels: FamelackChannel[];
  worldStatus: 'loading' | 'ready' | 'error';
  channelHealth: Record<string, ChannelHealth>;
  onUpdateHealth: (results: ChannelHealth[]) => void;
  onSelectChannel: (channel: FamelackChannel, playlist: FamelackChannel[]) => void;
  onFootChannelsLoaded: (channels: FamelackChannel[]) => void;
  onSpecialChannelsLoaded?: (channels: FamelackChannel[]) => void;
  activeColumn?: ChannelColumnId | null;
  onChangeActiveColumn?: (col: ChannelColumnId | null) => void;
  isWatchingVideo?: boolean;
  vpnActive?: boolean;
  refreshNonce?: number;
  onRefreshCountry?: () => void;
}

const WORLD_PAGE_STEP = 12;
const SPORT_PAGE_STEP = 12;
const SIMILAR_PAGE_STEP = 12;
const SPECIAL_PAGE_STEP = 12;
const AUTO_REFRESH_INTERVAL_MS = 4 * 60_000;

const POPULAR_COUNTRIES: Array<{ code: string; label: string }> = [
  { code: 'bj', label: 'Bénin' },
  { code: 'fr', label: 'France' },
  { code: 'ci', label: 'Côte d’Ivoire' },
  { code: 'sn', label: 'Sénégal' },
  { code: 'ma', label: 'Maroc' },
  { code: 'es', label: 'Espagne' },
  { code: 'uk', label: 'Royaume-Uni' },
  { code: 'us', label: 'États-Unis' },
  { code: 'br', label: 'Brésil' },
];

const POPULAR_SPORTS_QUERIES = [
  'beIN',
  'Canal+',
  'DAZN',
  'RMC Sport',
  'SuperSport',
  'Sky Sports',
  'ESPN',
  'Eurosport',
  'Arryadia',
];

function ChannelCard({
  channel,
  playlist,
  countryNameMap,
  health,
  isSimilar = false,
  onSelect,
}: {
  channel: FamelackChannel;
  playlist: FamelackChannel[];
  countryNameMap: Map<string, string>;
  health?: ChannelHealth;
  isSimilar?: boolean;
  onSelect: (ch: FamelackChannel, list: FamelackChannel[]) => void;
}) {
  const countryCode = channel.country?.toLowerCase() ?? '';
  const countryLabel = countryCode
    ? countryNameMap.get(countryCode) || getCountryFrenchName(countryCode)
    : '';
  const langDisplay =
    channel.spokenLangLabel ||
    (channel.languages?.[0] && channel.languages[0] !== 'und'
      ? languageLabel(channel.languages[0])
      : '');
  const catDisplay =
    channel.specialCategoryLabel ||
    channel.footCategoryLabel ||
    channel.groupLabel ||
    channel.portalName ||
    'TV Direct';

  return (
    <button
      type="button"
      onClick={() => onSelect(channel, playlist)}
      className="group block w-full min-w-0 overflow-hidden text-left bg-[#111722] hover:bg-[#172030] border border-white/12 hover:border-cyan-400/60 rounded-xl p-3 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400"
    >
      <div className="flex items-center justify-between gap-2.5 sm:gap-3 w-full min-w-0">
        <div className="min-w-0 overflow-hidden flex items-center gap-2.5 sm:gap-3 flex-1">
          <ChannelLogo
            name={channel.name}
            country={channel.country}
            logo={channel.logo}
            category={channel.footCategory}
          />
          <div className="min-w-0 flex-1 overflow-hidden">
            <p className="text-sm font-bold text-white truncate leading-snug">
              {channel.name}
            </p>
            <p className="text-xs text-slate-300/85 truncate mt-0.5">
              {countryLabel ? (
                <span className="text-slate-200 font-medium">{countryLabel}</span>
              ) : null}
              {countryLabel && langDisplay ? ' · ' : ''}
              {langDisplay ? (
                <span className="text-cyan-300 font-semibold">{langDisplay}</span>
              ) : null}
              {(countryLabel || langDisplay) && catDisplay ? ' · ' : ''}
              <span>{catDisplay}</span>
              {(channel.mirrorCount ?? 1) > 1 ? (
                <span className="text-slate-200 font-mono-tabular">
                  {` · ${channel.mirrorCount} flux`}
                </span>
              ) : null}
              {isSimilar ? (
                <span className="text-amber-300 font-semibold"> · Similaire</span>
              ) : null}
              {health ? (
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
                  <CheckCircle2
                    className="w-3.5 h-3.5 inline align-text-bottom mr-0.5"
                    strokeWidth={2.2}
                  />
                  {health.status === 'fluide'
                    ? 'Fluide'
                    : health.status === 'moyen'
                      ? 'Moyen'
                      : 'Hors ligne'}
                  {typeof health.latencyMs === 'number' && health.status !== 'hors_ligne' ? (
                    <span className="font-mono-tabular">{` (${health.latencyMs}ms)`}</span>
                  ) : null}
                </span>
              ) : null}
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-400/15 group-hover:bg-cyan-400 text-cyan-300 group-hover:text-[#0A0E14] text-xs font-bold shrink-0 transition-colors">
          <Play className="w-3.5 h-3.5 fill-current shrink-0" />
          <span>Lire</span>
        </span>
      </div>
    </button>
  );
}

export function UnifiedChannelsPalette({
  countries,
  countryNameMap,
  selectedCountry,
  onChangeCountry,
  worldChannels,
  worldStatus,
  channelHealth,
  onUpdateHealth,
  onSelectChannel,
  onFootChannelsLoaded,
  onSpecialChannelsLoaded,
  activeColumn: controlledActiveColumn,
  onChangeActiveColumn,
  isWatchingVideo = false,
  vpnActive = false,
  refreshNonce = 0,
  onRefreshCountry,
}: UnifiedChannelsPaletteProps) {
  const [internalActiveColumn, setInternalActiveColumn] = useState<ChannelColumnId | null>(null);
  const activeColumn =
    controlledActiveColumn !== undefined ? controlledActiveColumn : internalActiveColumn;
  const setActiveColumn = useCallback(
    (next: ChannelColumnId | null) => {
      if (onChangeActiveColumn) onChangeActiveColumn(next);
      else setInternalActiveColumn(next);
    },
    [onChangeActiveColumn]
  );
  const toggleColumn = useCallback(
    (col: ChannelColumnId) => {
      setActiveColumn(activeColumn === col ? null : col);
    },
    [activeColumn, setActiveColumn]
  );

  // ===== COLONNE 1 : CHAÎNES INTERNATIONALES PAR PAYS =====
  const [countryQuery, setCountryQuery] = useState('');
  const [showCountryPicker, setShowCountryPicker] = useState(false);
  const [countryListVisible, setCountryListVisible] = useState(300);
  const [worldVisible, setWorldVisible] = useState(WORLD_PAGE_STEP);
  const lastAutoCountryRef = useRef<string>('');

  // ===== COLONNE 2 : CHAÎNES SPORTIVES & FOOT UNIQUEMENT =====
  const [sportQuery, setSportQuery] = useState('');
  const [showSportPicker, setShowSportPicker] = useState(false);
  const [sportPickerVisible, setSportPickerVisible] = useState(36);
  const [footPayload, setFootPayload] = useState<FootChannelsResponse | null>(null);
  const [famelackSports, setFamelackSports] = useState<FamelackChannel[]>([]);
  const [footStatus, setFootStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [footError, setFootError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [sportVisible, setSportVisible] = useState(SPORT_PAGE_STEP);
  const [similarVisible, setSimilarVisible] = useState(SIMILAR_PAGE_STEP);

  // ===== COLONNE 3 : CHAÎNES IPTV DU MONDE & SPÉCIALES =====
  const [specialQuery, setSpecialQuery] = useState('');
  const [specialCategory, setSpecialCategory] = useState<'all' | SpecialCategoryId>('all');
  const [showSpecialPicker, setShowSpecialPicker] = useState(false);
  const [specialPickerVisible, setSpecialPickerVisible] = useState(36);
  const [specialPayload, setSpecialPayload] = useState<WorldIptvResponse | null>(null);
  const [specialStatus, setSpecialStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [specialError, setSpecialError] = useState<string | null>(null);
  const [specialVisible, setSpecialVisible] = useState(SPECIAL_PAGE_STEP);

  // ===== AGENT FLUIDITÉ & ACTUALISATION AUTOMATIQUE =====
  const channelHealthRef = useRef(channelHealth);
  channelHealthRef.current = channelHealth;
  // Photographie l'ordre de tri uniquement lors des changements d'onglet, de recherche ou d'actualisation
  // afin d'éviter que la liste ne saute sous le curseur/télécommande pendant le sondage en arrière-plan.
  const [sortHealthSnapshot, setSortHealthSnapshot] = useState<Record<string, ChannelHealth>>(channelHealth);
  const lastAppliedNonceRef = useRef(0);

  useEffect(() => {
    if (vpnActive) return;
    setSortHealthSnapshot(channelHealthRef.current);
  }, [activeColumn, selectedCountry, sportQuery, specialQuery, specialCategory, refreshNonce, vpnActive]);

  const healthForSorting = sortHealthSnapshot;

  const loadSportCatalog = useCallback(async (forceRefresh = false, silent = false) => {
    if (forceRefresh && !silent) setRefreshing(true);
    else if (!silent) setFootStatus((prev) => (prev === 'ready' ? 'ready' : 'loading'));
    setFootError(null);

    const [famelackRes, footRes] = await Promise.allSettled([
      fetchAllSportsChannels(forceRefresh),
      fetchFootChannels(forceRefresh),
    ]);

    if (famelackRes.status === 'fulfilled') {
      setFamelackSports(famelackRes.value);
    }

    if (footRes.status === 'fulfilled') {
      setFootPayload(footRes.value);
      setFootStatus('ready');
    } else if (famelackRes.status === 'fulfilled') {
      setFootStatus('ready');
    } else if (!silent) {
      setFootError('Catalogue sportif temporairement indisponible.');
      setFootStatus((prev) => (prev === 'ready' ? 'ready' : 'error'));
    }

    if (forceRefresh && !silent) {
      setRefreshing(false);
    }
  }, []);

  const loadSpecialCatalog = useCallback(async (forceRefresh = false, silent = false) => {
    if (!silent) setSpecialStatus((prev) => (prev === 'ready' ? 'ready' : 'loading'));
    setSpecialError(null);
    try {
      const data = await fetchWorldIptvChannels(forceRefresh);
      setSpecialPayload(data);
      setSpecialStatus('ready');
    } catch {
      if (!silent) {
        setSpecialError('Catalogue IPTV Monde temporairement indisponible.');
        setSpecialStatus((prev) => (prev === 'ready' ? 'ready' : 'error'));
      }
    }
  }, []);

  useEffect(() => {
    void loadSportCatalog(false, false);
    void loadSpecialCatalog(false, false);
  }, [loadSportCatalog, loadSpecialCatalog]);

  // Réagir au bouton "Actualiser" global de l'en-tête
  useEffect(() => {
    if (refreshNonce > 0 && refreshNonce !== lastAppliedNonceRef.current) {
      lastAppliedNonceRef.current = refreshNonce;
      void loadSportCatalog(true, false);
      void loadSpecialCatalog(true, false);
    }
  }, [refreshNonce, loadSportCatalog, loadSpecialCatalog]);

  // Agent d'actualisation silencieuse des chaînes (mis en pause si VPN activé pour ne pas modifier la page)
  useEffect(() => {
    if (vpnActive) return;
    const timer = window.setInterval(() => {
      if (document.hidden || isWatchingVideo) return;
      void loadSportCatalog(true, true);
      void loadSpecialCatalog(true, true);
      onRefreshCountry?.();
    }, AUTO_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [isWatchingVideo, vpnActive, loadSportCatalog, loadSpecialCatalog, onRefreshCountry]);

  // Fusion stricte des chaînes sport & foot uniquement (tous pays)
  const strictSportsPool = useMemo(
    () => mergeSportsPools(footPayload?.channels ?? [], famelackSports),
    [footPayload, famelackSports]
  );

  // Remonter le pool sport complet vers App.tsx pour le lecteur et le zapping
  useEffect(() => {
    const mergedForApp = new Map<string, FamelackChannel>();
    (footPayload?.channels ?? []).forEach((ch) => mergedForApp.set(ch.nanoid, ch));
    strictSportsPool.forEach((ch) => {
      if (!mergedForApp.has(ch.nanoid)) mergedForApp.set(ch.nanoid, ch);
    });
    if (mergedForApp.size > 0) {
      onFootChannelsLoaded(Array.from(mergedForApp.values()));
    }
  }, [footPayload, strictSportsPool, onFootChannelsLoaded]);

  const specialPool = useMemo(() => specialPayload?.channels ?? [], [specialPayload]);

  useEffect(() => {
    if (specialPool.length > 0 && onSpecialChannelsLoaded) {
      onSpecialChannelsLoaded(specialPool);
    }
  }, [specialPool, onSpecialChannelsLoaded]);

  const extraCountByCountry = useMemo(() => {
    const map = new Map<string, number>();
    const add = (rawCode?: string) => {
      const c = (rawCode || '').trim().toLowerCase();
      if (!c) return;
      const code = c === 'gb' ? 'uk' : c;
      map.set(code, (map.get(code) ?? 0) + 1);
    };
    specialPool.forEach((ch) => add(ch.country));
    strictSportsPool.forEach((ch) => add(ch.country));
    return map;
  }, [specialPool, strictSportsPool]);

  const enrichedCountries = useMemo(
    () =>
      countries.map((c) => {
        const extraCount = extraCountByCountry.get(c.code) ?? 0;
        return extraCount > c.channelCount ? { ...c, channelCount: extraCount } : c;
      }),
    [countries, extraCountByCountry]
  );

  // Reconnaissance automatique du pays tapé dans la colonne 1
  const matchedCountries = useMemo(
    () => findMatchingCountries(enrichedCountries, countryQuery),
    [enrichedCountries, countryQuery]
  );

  const browsableCountries = useMemo(
    () => (normalizeSearchText(countryQuery).length > 0 ? matchedCountries : enrichedCountries),
    [countryQuery, matchedCountries, enrichedCountries]
  );

  useEffect(() => {
    setCountryListVisible(300);
  }, [countryQuery, showCountryPicker]);

  useEffect(() => {
    const clean = normalizeSearchText(countryQuery);
    if (!clean) {
      lastAutoCountryRef.current = '';
      return;
    }
    if (matchedCountries.length > 0) {
      const bestCode = matchedCountries[0].code;
      if (bestCode !== selectedCountry && bestCode !== lastAutoCountryRef.current) {
        lastAutoCountryRef.current = bestCode;
        onChangeCountry(bestCode);
      }
    }
  }, [countryQuery, matchedCountries, selectedCountry, onChangeCountry]);

  useEffect(() => {
    setWorldVisible(WORLD_PAGE_STEP);
  }, [selectedCountry]);

  const activeCountryCode = selectedCountry === 'all' ? 'fr' : selectedCountry;
  const activeCountryName =
    countryNameMap.get(activeCountryCode) || getCountryFrenchName(activeCountryCode);

  const mergedWorldChannels = useMemo(() => {
    const out: FamelackChannel[] = [...worldChannels];
    const seenKeys = new Set<string>();
    const seenIds = new Set<string>();

    const toKey = (name: string, id: string) =>
      normalizeSearchText(name)
        .replace(/\b(fhd|uhd|hd|sd|4k|1080p|720p|480p|live|stream)\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() || id;

    worldChannels.forEach((ch) => {
      seenIds.add(ch.nanoid);
      seenKeys.add(toKey(ch.name, ch.nanoid));
    });

    specialPool.forEach((ch) => {
      const cc = (ch.country || '').trim().toLowerCase();
      const norm = cc === 'gb' ? 'uk' : cc;
      if (norm !== activeCountryCode || seenIds.has(ch.nanoid)) return;
      const key = toKey(ch.name, ch.nanoid);
      if (!seenKeys.has(key)) {
        seenIds.add(ch.nanoid);
        seenKeys.add(key);
        out.push(ch);
      }
    });

    return out;
  }, [worldChannels, specialPool, activeCountryCode]);

  const orderedWorldChannels = useMemo(
    () => sortChannelsByFluidity(mergedWorldChannels, healthForSorting),
    [mergedWorldChannels, healthForSorting]
  );

  const visibleWorldSlice = useMemo(
    () => orderedWorldChannels.slice(0, worldVisible),
    [orderedWorldChannels, worldVisible]
  );

  // Recherche sport/foot + chaînes similaires dans la colonne 2
  const sportsSearchResult = useMemo(
    () => searchSportsChannelsWithSimilar(strictSportsPool, sportQuery, countryNameMap),
    [strictSportsPool, sportQuery, countryNameMap]
  );

  const orderedDirectSports = useMemo(
    () => sortChannelsByFluidity(sportsSearchResult.direct, healthForSorting),
    [sportsSearchResult.direct, healthForSorting]
  );

  const orderedSimilarSports = useMemo(
    () => sortChannelsByFluidity(sportsSearchResult.similar, healthForSorting),
    [sportsSearchResult.similar, healthForSorting]
  );

  useEffect(() => {
    setSportVisible(SPORT_PAGE_STEP);
    setSimilarVisible(SIMILAR_PAGE_STEP);
    setSportPickerVisible(36);
  }, [sportQuery, showSportPicker]);

  const hasSportQuery = normalizeSearchText(sportQuery).length > 0;
  const visibleDirectSports = useMemo(
    () => orderedDirectSports.slice(0, sportVisible),
    [orderedDirectSports, sportVisible]
  );
  const visibleSimilarSports = useMemo(
    () => orderedSimilarSports.slice(0, similarVisible),
    [orderedSimilarSports, similarVisible]
  );

  const combinedSportPlaylist = useMemo(
    () => [...orderedDirectSports, ...orderedSimilarSports],
    [orderedDirectSports, orderedSimilarSports]
  );

  // Filtrage & tri Colonne 3 : IPTV Monde & Chaînes Spéciales
  const filteredSpecialChannels = useMemo(
    () => filterSpecialIptvChannels(specialPool, specialQuery, specialCategory, countryNameMap),
    [specialPool, specialQuery, specialCategory, countryNameMap]
  );

  const orderedSpecialChannels = useMemo(
    () => sortChannelsByFluidity(filteredSpecialChannels, healthForSorting),
    [filteredSpecialChannels, healthForSorting]
  );

  const visibleSpecialChannels = useMemo(
    () => orderedSpecialChannels.slice(0, specialVisible),
    [orderedSpecialChannels, specialVisible]
  );

  useEffect(() => {
    setSpecialVisible(SPECIAL_PAGE_STEP);
    setSpecialPickerVisible(36);
  }, [specialQuery, specialCategory, showSpecialPicker]);

  // Agent de sondage automatique et silencieux de fluidité (sonde uniquement la colonne ouverte, mis en pause si VPN actif)
  useEffect(() => {
    if (vpnActive || isWatchingVideo || document.hidden || !activeColumn) return;

    const visiblePool =
      activeColumn === 'countries'
        ? visibleWorldSlice.slice(0, 6)
        : activeColumn === 'sports'
          ? visibleDirectSports.slice(0, 6)
          : visibleSpecialChannels.slice(0, 6);

    if (visiblePool.length === 0) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      if (controller.signal.aborted) return;
      const candidates = visiblePool.filter(
        (ch) =>
          Boolean(ch.huhuPlayUrl) ||
          Boolean(ch.backupHuhuPlayUrls?.length) ||
          Boolean(ch.sources.streams?.[0])
      );

      if (candidates.length === 0) return;
      try {
        const res = await runFluidityAgent(candidates, controller.signal, {
          force: false,
          existingHealth: channelHealthRef.current,
        });
        if (!controller.signal.aborted && res.length > 0) {
          onUpdateHealth(res);
        }
      } catch {
        // Sondage silencieux en arrière-plan
      }
    }, 700);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    vpnActive,
    isWatchingVideo,
    activeColumn,
    activeCountryCode,
    sportQuery,
    specialQuery,
    specialCategory,
    visibleWorldSlice.length,
    visibleDirectSports.length,
    visibleSpecialChannels.length,
    onUpdateHealth,
  ]);

  const handleFullManualRefresh = () => {
    setSortHealthSnapshot(channelHealthRef.current);
    onRefreshCountry?.();
    void loadSportCatalog(true, false);
    void loadSpecialCatalog(true, false);
  };

  const countryNotFound =
    normalizeSearchText(countryQuery).length >= 2 && matchedCountries.length === 0;

  return (
    <section id="chaines" className="scroll-mt-20 space-y-5">
      {/* En-tête de section */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-xl sm:text-2xl font-display font-bold text-white flex items-center gap-2.5">
            <Tv className="w-5 h-5 sm:w-6 sm:h-6 text-cyan-400 shrink-0" strokeWidth={2.2} />
            <span>Chaînes TV par Pays, Sport & IPTV Spéciales du Monde</span>
          </h2>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {activeColumn && (
            <button
              type="button"
              onClick={() => setActiveColumn(null)}
              className="min-h-10 px-3.5 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/15 text-slate-200 text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <X className="w-4 h-4 shrink-0" />
              <span>Fermer la vue</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleFullManualRefresh}
            disabled={refreshing}
            className="min-h-10 px-3.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 disabled:opacity-60 text-[#0A0E14] text-xs font-bold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-white"
          >
            <span className="flex items-center gap-1.5">
              <RefreshCw
                className={`w-4 h-4 shrink-0 ${refreshing ? 'animate-spin' : ''}`}
                strokeWidth={2.2}
              />
              <span>{refreshing ? 'Actualisation…' : 'Actualiser'}</span>
            </span>
          </button>
        </div>
      </div>

      {/* ===== SÉLECTEUR EN 3 ICÔNES (1 SEULE COLONNE OUVERTE À LA FOIS) ===== */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => toggleColumn('countries')}
          aria-expanded={activeColumn === 'countries'}
          className={`min-w-0 overflow-hidden text-left rounded-xl p-4 border transition-colors flex items-center justify-between gap-3 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
            activeColumn === 'countries'
              ? 'bg-cyan-950/40 border-cyan-400 shadow-lg shadow-cyan-500/10'
              : 'bg-[#0e1422] hover:bg-[#141c2f] border-white/12 hover:border-cyan-400/50'
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0 flex-1 overflow-hidden">
            <span
              className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border ${
                activeColumn === 'countries'
                  ? 'bg-cyan-400 text-[#0A0E14] border-cyan-300'
                  : 'bg-cyan-400/10 text-cyan-300 border-cyan-400/30'
              }`}
            >
              <Globe className="w-6 h-6" strokeWidth={2.2} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm sm:text-base font-extrabold text-white truncate">
                TV par Pays
              </p>
              <p className="text-xs text-slate-300 truncate mt-0.5">
                {flagEmoji(activeCountryCode)} {activeCountryName} ·{' '}
                <span className="font-mono-tabular text-cyan-300 font-semibold">
                  {orderedWorldChannels.length.toLocaleString('fr-FR')}
                </span>
              </p>
            </div>
          </div>
          {activeColumn === 'countries' ? (
            <ChevronUp className="w-5 h-5 text-cyan-300 shrink-0" />
          ) : (
            <ChevronDown className="w-5 h-5 text-slate-400 shrink-0" />
          )}
        </button>

        <button
          type="button"
          onClick={() => toggleColumn('sports')}
          aria-expanded={activeColumn === 'sports'}
          className={`min-w-0 overflow-hidden text-left rounded-xl p-4 border transition-colors flex items-center justify-between gap-3 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
            activeColumn === 'sports'
              ? 'bg-emerald-950/40 border-emerald-400 shadow-lg shadow-emerald-500/10'
              : 'bg-[#0e1422] hover:bg-[#141c2f] border-white/12 hover:border-emerald-400/50'
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0 flex-1 overflow-hidden">
            <span
              className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border ${
                activeColumn === 'sports'
                  ? 'bg-emerald-400 text-[#0A0E14] border-emerald-300'
                  : 'bg-emerald-400/10 text-emerald-300 border-emerald-400/30'
              }`}
            >
              <Trophy className="w-6 h-6" strokeWidth={2.2} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm sm:text-base font-extrabold text-white truncate">
                Sport & Foot
              </p>
              <p className="text-xs text-slate-300 truncate mt-0.5">
                <span className="font-mono-tabular text-emerald-300 font-semibold">
                  {strictSportsPool.length > 0
                    ? strictSportsPool.length.toLocaleString('fr-FR')
                    : '2 000+'}
                </span>{' '}
                chaînes sport
              </p>
            </div>
          </div>
          {activeColumn === 'sports' ? (
            <ChevronUp className="w-5 h-5 text-emerald-300 shrink-0" />
          ) : (
            <ChevronDown className="w-5 h-5 text-slate-400 shrink-0" />
          )}
        </button>

        <button
          type="button"
          onClick={() => toggleColumn('special')}
          aria-expanded={activeColumn === 'special'}
          className={`min-w-0 overflow-hidden text-left rounded-xl p-4 border transition-colors flex items-center justify-between gap-3 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
            activeColumn === 'special'
              ? 'bg-violet-950/40 border-violet-400 shadow-lg shadow-violet-500/10'
              : 'bg-[#0e1422] hover:bg-[#141c2f] border-white/12 hover:border-violet-400/50'
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0 flex-1 overflow-hidden">
            <span
              className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border ${
                activeColumn === 'special'
                  ? 'bg-violet-400 text-[#0A0E14] border-violet-300'
                  : 'bg-violet-400/10 text-violet-300 border-violet-400/30'
              }`}
            >
              <Clapperboard className="w-6 h-6" strokeWidth={2.2} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm sm:text-base font-extrabold text-white truncate">
                IPTV Monde & Spéciales
              </p>
              <p className="text-xs text-slate-300 truncate mt-0.5">
                <span className="font-mono-tabular text-violet-300 font-semibold">
                  {specialPool.length > 0
                    ? specialPool.length.toLocaleString('fr-FR')
                    : '15 000+'}
                </span>{' '}
                chaînes monde
              </p>
            </div>
          </div>
          {activeColumn === 'special' ? (
            <ChevronUp className="w-5 h-5 text-violet-300 shrink-0" />
          ) : (
            <ChevronDown className="w-5 h-5 text-slate-400 shrink-0" />
          )}
        </button>
      </div>

      {/* ===== AFFICHAGE UNIQUE DE LA COLONNE SÉLECTIONNÉE ===== */}
      {activeColumn !== null && (
      <div className="max-w-5xl mx-auto w-full">
        {/* COLONNE 1 : CHAÎNES INTERNATIONALES DU MONDE PAR PAYS */}
        {activeColumn === 'countries' && (
        <div className="bg-[#0e1422] border border-cyan-400/30 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <Globe className="w-5 h-5 text-cyan-400 shrink-0" strokeWidth={2.2} />
                <span>Chaînes internationales (par Pays)</span>
              </h3>
              <p className="text-xs text-slate-300 mt-1">
                <span>
                  {flagEmoji(activeCountryCode)} {activeCountryName}
                </span>
                {' · '}
                <span className="font-mono-tabular font-semibold text-cyan-300">
                  {orderedWorldChannels.length.toLocaleString('fr-FR')}
                </span>{' '}
                chaîne(s)
              </p>
            </div>

            {/* Bouton d'ouverture de la liste complète défilante des pays (comme les chaînes) */}
            <button
              type="button"
              onClick={() => setShowCountryPicker((v) => !v)}
              aria-expanded={showCountryPicker}
              className={`min-h-10 px-3 rounded-lg border text-xs font-bold transition-colors flex items-center gap-2 shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                showCountryPicker
                  ? 'bg-cyan-400 text-[#0A0E14] border-cyan-400'
                  : 'bg-[#111722] hover:bg-white/10 border-white/15 text-slate-100'
              }`}
            >
              <span>
                {flagEmoji(activeCountryCode)} Tous les pays ({enrichedCountries.length})
              </span>
              {showCountryPicker ? (
                <ChevronUp className="w-4 h-4 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 shrink-0" />
              )}
            </button>
          </div>

          {/* Barre de recherche unique qui reconnaît le nom du pays */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search
                className="w-4 h-4 text-cyan-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={2.2}
              />
              <input
                type="search"
                value={countryQuery}
                onChange={(e) => setCountryQuery(e.target.value)}
                placeholder="Entrez un pays (Bénin, France, Côte d’Ivoire, Espagne…)"
                aria-label="Rechercher un pays pour afficher toutes ses chaînes"
                className="w-full min-h-11 bg-[#111722] border border-white/15 focus:border-cyan-400 rounded-lg pl-10 pr-10 text-sm text-white placeholder:text-slate-400 outline-none"
              />
              {countryQuery && (
                <button
                  type="button"
                  onClick={() => setCountryQuery('')}
                  aria-label="Effacer la recherche de pays"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Propositions de pays si plusieurs correspondent à la saisie */}
            {!showCountryPicker && matchedCountries.length > 1 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] text-slate-400 mr-1">Pays correspondants :</span>
                {matchedCountries.slice(0, 6).map((c) => (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => {
                      lastAutoCountryRef.current = c.code;
                      onChangeCountry(c.code);
                    }}
                    className={`min-h-8 px-2.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      activeCountryCode === c.code
                        ? 'bg-cyan-400 text-[#0A0E14]'
                        : 'bg-[#111722] border border-white/12 text-slate-200 hover:border-cyan-400/60'
                    }`}
                  >
                    {flagEmoji(c.code)} {c.country} ({c.channelCount})
                  </button>
                ))}
              </div>
            )}

            {/* Raccourcis pays populaires (retour à la ligne propre, pas de blocage horizontal) */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {POPULAR_COUNTRIES.map((p) => {
                const active = activeCountryCode === p.code;
                return (
                  <button
                    key={p.code}
                    type="button"
                    onClick={() => {
                      setCountryQuery('');
                      lastAutoCountryRef.current = p.code;
                      onChangeCountry(p.code);
                      setShowCountryPicker(false);
                    }}
                    className={`min-h-8 px-2.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-cyan-400 text-[#0A0E14]'
                        : 'bg-[#111722] border border-white/10 text-slate-300 hover:text-white hover:border-cyan-400/50'
                    }`}
                  >
                    {flagEmoji(p.code)} {p.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setShowCountryPicker((v) => !v)}
                className={`min-h-8 px-2.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 ${
                  showCountryPicker
                    ? 'bg-cyan-400/20 border border-cyan-400/60 text-cyan-200'
                    : 'bg-white/5 border border-white/15 text-cyan-300 hover:bg-white/10'
                }`}
              >
                <span>{showCountryPicker ? 'Masquer la liste' : 'Défiler tous les pays'}</span>
                {showCountryPicker ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {/* Liste verticale défilante des pays (identique au défilement des chaînes) */}
            {showCountryPicker && (
              <div className="bg-[#090d16] border border-cyan-400/35 rounded-xl p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-white">
                    Sélectionner un pays ({browsableCountries.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCountryPicker(false)}
                    className="text-slate-400 hover:text-white text-xs font-semibold px-2 py-1 rounded hover:bg-white/10"
                  >
                    Fermer
                  </button>
                </div>

                {browsableCountries.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    Aucun pays trouvé pour « {countryQuery} ».
                  </p>
                ) : (
                  <div className="max-h-72 overflow-y-auto scroll-fluid-y scrollbar-thin-tv pr-1 space-y-1.5">
                    {browsableCountries.slice(0, countryListVisible).map((c) => {
                      const active = activeCountryCode === c.code;
                      return (
                        <button
                          key={c.code}
                          type="button"
                          onClick={() => {
                            setCountryQuery('');
                            lastAutoCountryRef.current = c.code;
                            onChangeCountry(c.code);
                            setShowCountryPicker(false);
                          }}
                          className={`w-full text-left rounded-xl p-2.5 border transition-colors flex items-center justify-between gap-3 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                            active
                              ? 'bg-cyan-400/15 border-cyan-400/70 text-white'
                              : 'bg-[#111722] hover:bg-[#172030] border-white/10 text-slate-200'
                          }`}
                        >
                          <div className="min-w-0 flex items-center gap-2.5 flex-1">
                            <span className="text-lg shrink-0" aria-hidden="true">
                              {flagEmoji(c.code)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-bold text-white truncate">{c.country}</p>
                              <p className="text-xs text-slate-400 font-mono-tabular">
                                {c.channelCount > 0
                                  ? `${c.channelCount.toLocaleString('fr-FR')} chaîne(s)`
                                  : 'Voir les flux disponibles'}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold shrink-0 ${
                              active
                                ? 'bg-cyan-400 text-[#0A0E14]'
                                : 'bg-white/5 text-cyan-300'
                            }`}
                          >
                            {active ? 'Actif' : 'Choisir'}
                          </span>
                        </button>
                      );
                    })}

                    {countryListVisible < browsableCountries.length && (
                      <button
                        type="button"
                        onClick={() => setCountryListVisible((v) => v + 100)}
                        className="w-full min-h-10 px-4 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/15 text-xs font-bold text-cyan-300 transition-colors"
                      >
                        Afficher plus de pays ({browsableCountries.length - countryListVisible} restants)
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Liste des chaînes du pays reconnu */}
          {countryNotFound ? (
            <div className="py-8 px-4 text-center bg-[#111722] border border-white/10 rounded-xl space-y-2">
              <p className="text-sm text-slate-200 font-medium">
                Aucun pays reconnu pour « {countryQuery} ».
              </p>
              <p className="text-xs text-slate-400">
                Vérifiez l’orthographe (ex : Bénin, France, Sénégal, Maroc, Espagne) ou sélectionnez un pays ci-dessus.
              </p>
            </div>
          ) : worldStatus === 'loading' ? (
            <div className="flex items-center justify-center gap-2.5 py-10 px-4 text-sm text-slate-200 bg-[#111722] border border-white/10 rounded-xl">
              <Loader2 className="w-5 h-5 animate-spin text-cyan-400 shrink-0" strokeWidth={2.2} />
              <span>Chargement des chaînes de {activeCountryName}…</span>
            </div>
          ) : worldStatus === 'error' ? (
            <div className="py-8 px-4 text-center bg-[#111722] border border-rose-500/30 rounded-xl space-y-2">
              <p className="text-sm text-rose-300 font-semibold">
                Impossible de charger les chaînes de {activeCountryName}.
              </p>
              <button
                type="button"
                onClick={() => (onRefreshCountry ? onRefreshCountry() : onChangeCountry(activeCountryCode))}
                className="min-h-9 px-4 rounded-lg bg-cyan-400 text-[#0A0E14] text-xs font-bold"
              >
                Réessayer
              </button>
            </div>
          ) : orderedWorldChannels.length === 0 ? (
            <div className="py-8 px-4 text-center text-sm text-slate-300 bg-[#111722] border border-white/10 rounded-xl">
              Aucune chaîne disponible pour ce pays pour le moment.
            </div>
          ) : (
            <div className="space-y-2.5">
              {visibleWorldSlice.map((ch) => (
                <ChannelCard
                  key={ch.nanoid}
                  channel={ch}
                  playlist={orderedWorldChannels}
                  countryNameMap={countryNameMap}
                  health={channelHealth[ch.nanoid]}
                  onSelect={onSelectChannel}
                />
              ))}

              {worldVisible < orderedWorldChannels.length && (
                <div className="pt-1 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setWorldVisible((v) => v + WORLD_PAGE_STEP)}
                    className="w-full min-h-10 px-4 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/15 text-xs font-bold text-slate-200 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400"
                  >
                    Afficher plus ({(orderedWorldChannels.length - worldVisible).toLocaleString('fr-FR')} chaînes restantes)
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        )}

        {/* COLONNE 2 : CHAÎNES SPORTIVES & FOOT UNIQUEMENT (TOUS PAYS + SIMILAIRES) */}
        {activeColumn === 'sports' && (
        <div className="bg-[#0e1422] border border-emerald-400/30 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <Trophy className="w-5 h-5 text-cyan-400 shrink-0" strokeWidth={2.2} />
                <span>Chaînes Sportives & Foot uniquement</span>
              </h3>
              <p className="text-xs text-slate-300 mt-1">
                <span className="font-mono-tabular font-semibold text-cyan-300">
                  {strictSportsPool.length.toLocaleString('fr-FR')}
                </span>{' '}
                chaînes sport/foot tous pays confondus · recherche directe + chaînes similaires
              </p>
            </div>

            {/* Bouton d'ouverture de la liste complète défilante des chaînes sport/foot */}
            <button
              type="button"
              onClick={() => setShowSportPicker((v) => !v)}
              aria-expanded={showSportPicker}
              className={`min-h-10 px-3 rounded-lg border text-xs font-bold transition-colors flex items-center gap-2 shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                showSportPicker
                  ? 'bg-cyan-400 text-[#0A0E14] border-cyan-400'
                  : 'bg-[#111722] hover:bg-white/10 border-white/15 text-slate-100'
              }`}
            >
              <span>
                Toutes les chaînes ({combinedSportPlaylist.length.toLocaleString('fr-FR')})
              </span>
              {showSportPicker ? (
                <ChevronUp className="w-4 h-4 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 shrink-0" />
              )}
            </button>
          </div>

          {/* Barre de recherche unique pour les chaînes sportives & foot */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search
                className="w-4 h-4 text-cyan-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={2.2}
              />
              <input
                type="search"
                value={sportQuery}
                onChange={(e) => setSportQuery(e.target.value)}
                placeholder="Nom d’une chaîne sport ou foot (beIN, Canal+, DAZN, SuperSport…)"
                aria-label="Rechercher une chaîne sportive ou foot"
                className="w-full min-h-11 bg-[#111722] border border-white/15 focus:border-cyan-400 rounded-lg pl-10 pr-10 text-sm text-white placeholder:text-slate-400 outline-none"
              />
              {sportQuery && (
                <button
                  type="button"
                  onClick={() => setSportQuery('')}
                  aria-label="Effacer la recherche sport"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Raccourcis diffuseurs sportifs (retour à la ligne propre, pas de blocage horizontal) */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {POPULAR_SPORTS_QUERIES.map((brand) => {
                const active = normalizeSearchText(sportQuery) === normalizeSearchText(brand);
                return (
                  <button
                    key={brand}
                    type="button"
                    onClick={() => setSportQuery(active ? '' : brand)}
                    className={`min-h-8 px-2.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-cyan-400 text-[#0A0E14]'
                        : 'bg-[#111722] border border-white/10 text-slate-300 hover:text-white hover:border-cyan-400/50'
                    }`}
                  >
                    {brand}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setShowSportPicker((v) => !v)}
                className={`min-h-8 px-2.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 ${
                  showSportPicker
                    ? 'bg-cyan-400/20 border border-cyan-400/60 text-cyan-200'
                    : 'bg-white/5 border border-white/15 text-cyan-300 hover:bg-white/10'
                }`}
              >
                <span>{showSportPicker ? 'Masquer la liste' : 'Défiler toutes les chaînes'}</span>
                {showSportPicker ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {/* Liste verticale défilante des chaînes sport & foot (identique au défilement des pays) */}
            {showSportPicker && (
              <div className="bg-[#090d16] border border-cyan-400/35 rounded-xl p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-white">
                    Parcourir les chaînes Sport & Foot ({combinedSportPlaylist.length.toLocaleString('fr-FR')})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowSportPicker(false)}
                    className="text-slate-400 hover:text-white text-xs font-semibold px-2 py-1 rounded hover:bg-white/10"
                  >
                    Fermer
                  </button>
                </div>

                {combinedSportPlaylist.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    Aucune chaîne sportive trouvée pour « {sportQuery} ».
                  </p>
                ) : (
                  <div className="max-h-72 overflow-y-auto scroll-fluid-y scrollbar-thin-tv pr-1 space-y-1.5">
                    {combinedSportPlaylist.slice(0, sportPickerVisible).map((ch) => (
                      <ChannelCard
                        key={`pick_${ch.nanoid}`}
                        channel={ch}
                        playlist={combinedSportPlaylist}
                        countryNameMap={countryNameMap}
                        health={channelHealth[ch.nanoid]}
                        onSelect={onSelectChannel}
                      />
                    ))}

                    {sportPickerVisible < combinedSportPlaylist.length && (
                      <button
                        type="button"
                        onClick={() => setSportPickerVisible((v) => v + 40)}
                        className="w-full min-h-10 px-4 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/15 text-xs font-bold text-cyan-300 transition-colors"
                      >
                        Afficher plus de chaînes ({(combinedSportPlaylist.length - sportPickerVisible).toLocaleString('fr-FR')} restantes)
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Liste des chaînes sport/foot + similaires */}
          {footStatus === 'loading' && strictSportsPool.length === 0 ? (
            <div className="flex items-center justify-center gap-2.5 py-10 px-4 text-sm text-slate-200 bg-[#111722] border border-white/10 rounded-xl">
              <Loader2 className="w-5 h-5 animate-spin text-cyan-400 shrink-0" strokeWidth={2.2} />
              <span>Chargement des chaînes sportives mondiales…</span>
            </div>
          ) : footStatus === 'error' && strictSportsPool.length === 0 ? (
            <div className="py-8 px-4 text-center bg-[#111722] border border-rose-500/30 rounded-xl space-y-2">
              <p className="text-sm font-semibold text-rose-300">
                {footError || 'Catalogue sportif indisponible.'}
              </p>
              <button
                type="button"
                onClick={() => void loadSportCatalog(true, false)}
                className="min-h-9 px-4 rounded-lg bg-cyan-400 text-[#0A0E14] text-xs font-bold"
              >
                Réessayer
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Résultats directs */}
              <div className="space-y-2.5">
                {hasSportQuery && (
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span className="font-semibold text-white">
                      Correspondances directes (
                      <span className="font-mono-tabular text-cyan-300">
                        {orderedDirectSports.length}
                      </span>
                      )
                    </span>
                  </div>
                )}

                {visibleDirectSports.length > 0 ? (
                  <>
                    {visibleDirectSports.map((ch) => (
                      <ChannelCard
                        key={ch.nanoid}
                        channel={ch}
                        playlist={combinedSportPlaylist}
                        countryNameMap={countryNameMap}
                        health={channelHealth[ch.nanoid]}
                        onSelect={onSelectChannel}
                      />
                    ))}

                    {sportVisible < orderedDirectSports.length && (
                      <div className="pt-1 flex justify-center">
                        <button
                          type="button"
                          onClick={() => setSportVisible((v) => v + SPORT_PAGE_STEP)}
                          className="w-full min-h-10 px-4 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/15 text-xs font-bold text-slate-200 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400"
                        >
                          Afficher plus ({(orderedDirectSports.length - sportVisible).toLocaleString('fr-FR')} restantes)
                        </button>
                      </div>
                    )}
                  </>
                ) : hasSportQuery ? (
                  <div className="py-4 px-3.5 text-xs text-slate-300 bg-[#111722] border border-white/10 rounded-lg">
                    Aucune chaîne sportive exacte pour « {sportQuery} » — consultez les chaînes similaires ci-dessous.
                  </div>
                ) : null}
              </div>

              {/* Chaînes similaires affichées lors d'une recherche sport */}
              {hasSportQuery && orderedSimilarSports.length > 0 && (
                <div className="pt-3 border-t border-white/10 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-amber-300">
                      Chaînes sportives similaires (
                      <span className="font-mono-tabular">
                        {orderedSimilarSports.length}
                      </span>
                      )
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Autres pays & réseaux équivalents
                    </span>
                  </div>

                  {visibleSimilarSports.map((ch) => (
                    <ChannelCard
                      key={`sim_${ch.nanoid}`}
                      channel={ch}
                      playlist={combinedSportPlaylist}
                      countryNameMap={countryNameMap}
                      health={channelHealth[ch.nanoid]}
                      isSimilar
                      onSelect={onSelectChannel}
                    />
                  ))}

                  {similarVisible < orderedSimilarSports.length && (
                    <div className="pt-1 flex justify-center">
                      <button
                        type="button"
                        onClick={() => setSimilarVisible((v) => v + SIMILAR_PAGE_STEP)}
                        className="w-full min-h-10 px-4 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/15 text-xs font-bold text-slate-200 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400"
                      >
                        Plus de chaînes similaires ({orderedSimilarSports.length - similarVisible} restantes)
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        )}

        {/* COLONNE 3 : CHAÎNES IPTV DU MONDE & SPÉCIALES (CINÉMA, DOCS, ANIMÉS, MUSIQUE, FAST) */}
        {activeColumn === 'special' && (
        <div
          id="iptv-special"
          className="scroll-mt-20 bg-[#0e1422] border border-violet-400/30 rounded-xl p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <Clapperboard className="w-5 h-5 text-violet-400 shrink-0" strokeWidth={2.2} />
                <span>IPTV du Monde & Spéciales</span>
              </h3>
              <p className="text-xs text-slate-300 mt-1">
                <span className="font-mono-tabular font-semibold text-violet-300">
                  {specialPool.length.toLocaleString('fr-FR')}
                </span>{' '}
                chaînes spéciales · Cinéma, Docs, Animés, Musique & FAST
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowSpecialPicker((v) => !v)}
              aria-expanded={showSpecialPicker}
              className={`min-h-10 px-3 rounded-lg border text-xs font-bold transition-colors flex items-center gap-2 shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                showSpecialPicker
                  ? 'bg-violet-400 text-[#0A0E14] border-violet-400'
                  : 'bg-[#111722] hover:bg-white/10 border-white/15 text-slate-100'
              }`}
            >
              <span>
                Toutes les spéciales ({orderedSpecialChannels.length.toLocaleString('fr-FR')})
              </span>
              {showSpecialPicker ? (
                <ChevronUp className="w-4 h-4 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 shrink-0" />
              )}
            </button>
          </div>

          {/* Barre de recherche + filtres thématiques */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search
                className="w-4 h-4 text-violet-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={2.2}
              />
              <input
                type="search"
                value={specialQuery}
                onChange={(e) => setSpecialQuery(e.target.value)}
                placeholder="Nom ou thème (OCS, Discovery, Mangas, Novelas, FAST…)"
                aria-label="Rechercher une chaîne IPTV spéciale ou mondiale"
                className="w-full min-h-11 bg-[#111722] border border-white/15 focus:border-violet-400 rounded-lg pl-10 pr-10 text-sm text-white placeholder:text-slate-400 outline-none"
              />
              {specialQuery && (
                <button
                  type="button"
                  onClick={() => setSpecialQuery('')}
                  aria-label="Effacer la recherche spéciale"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Thèmes spéciaux (retour à la ligne propre, navigation télécommande fluide) */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {SPECIAL_CATEGORY_SHORT_LABELS.map((cat) => {
                const active = specialCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSpecialCategory(cat.id)}
                    className={`min-h-8 px-2.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-violet-400 text-[#0A0E14]'
                        : 'bg-[#111722] border border-white/10 text-slate-300 hover:text-white hover:border-violet-400/50'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>

            {/* Raccourcis bouquets & chaînes spéciales populaires */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {POPULAR_SPECIAL_QUERIES.map((brand) => {
                const active = normalizeSearchText(specialQuery) === normalizeSearchText(brand);
                return (
                  <button
                    key={brand}
                    type="button"
                    onClick={() => setSpecialQuery(active ? '' : brand)}
                    className={`min-h-8 px-2.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-cyan-400 text-[#0A0E14]'
                        : 'bg-[#111722] border border-white/10 text-slate-300 hover:text-white hover:border-cyan-400/50'
                    }`}
                  >
                    {brand}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setShowSpecialPicker((v) => !v)}
                className={`min-h-8 px-2.5 rounded-md text-xs font-bold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 ${
                  showSpecialPicker
                    ? 'bg-violet-400/20 border border-violet-400/60 text-violet-200'
                    : 'bg-white/5 border border-white/15 text-violet-300 hover:bg-white/10'
                }`}
              >
                <span>{showSpecialPicker ? 'Masquer la liste' : 'Défiler toutes les chaînes'}</span>
                {showSpecialPicker ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {/* Liste verticale défilante des chaînes spéciales (identique aux colonnes 1 & 2) */}
            {showSpecialPicker && (
              <div className="bg-[#090d16] border border-violet-400/35 rounded-xl p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-white">
                    Parcourir IPTV Monde & Spéciales ({orderedSpecialChannels.length.toLocaleString('fr-FR')})
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowSpecialPicker(false)}
                    className="text-slate-400 hover:text-white text-xs font-semibold px-2 py-1 rounded hover:bg-white/10"
                  >
                    Fermer
                  </button>
                </div>

                {orderedSpecialChannels.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    Aucune chaîne spéciale trouvée pour ce filtre.
                  </p>
                ) : (
                  <div className="max-h-72 overflow-y-auto scroll-fluid-y scrollbar-thin-tv pr-1 space-y-1.5">
                    {orderedSpecialChannels.slice(0, specialPickerVisible).map((ch) => (
                      <ChannelCard
                        key={`sp_pick_${ch.nanoid}`}
                        channel={ch}
                        playlist={orderedSpecialChannels}
                        countryNameMap={countryNameMap}
                        health={channelHealth[ch.nanoid]}
                        onSelect={onSelectChannel}
                      />
                    ))}

                    {specialPickerVisible < orderedSpecialChannels.length && (
                      <button
                        type="button"
                        onClick={() => setSpecialPickerVisible((v) => v + 40)}
                        className="w-full min-h-10 px-4 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/15 text-xs font-bold text-violet-300 transition-colors"
                      >
                        Afficher plus de chaînes ({(orderedSpecialChannels.length - specialPickerVisible).toLocaleString('fr-FR')} restantes)
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Liste des chaînes IPTV du monde & spéciales */}
          {specialStatus === 'loading' && specialPool.length === 0 ? (
            <div className="flex items-center justify-center gap-2.5 py-10 px-4 text-sm text-slate-200 bg-[#111722] border border-white/10 rounded-xl">
              <Loader2 className="w-5 h-5 animate-spin text-violet-400 shrink-0" strokeWidth={2.2} />
              <span>Collecte des chaînes IPTV spéciales du monde…</span>
            </div>
          ) : specialStatus === 'error' && specialPool.length === 0 ? (
            <div className="py-8 px-4 text-center bg-[#111722] border border-rose-500/30 rounded-xl space-y-2">
              <p className="text-sm font-semibold text-rose-300">
                {specialError || 'Catalogue IPTV Monde indisponible.'}
              </p>
              <button
                type="button"
                onClick={() => void loadSpecialCatalog(true, false)}
                className="min-h-9 px-4 rounded-lg bg-violet-400 text-[#0A0E14] text-xs font-bold"
              >
                Réessayer
              </button>
            </div>
          ) : visibleSpecialChannels.length === 0 ? (
            <div className="py-8 px-4 text-center text-sm text-slate-300 bg-[#111722] border border-white/10 rounded-xl">
              Aucune chaîne spéciale ne correspond à « {specialQuery} ».
            </div>
          ) : (
            <div className="space-y-2.5">
              {visibleSpecialChannels.map((ch) => (
                <ChannelCard
                  key={ch.nanoid}
                  channel={ch}
                  playlist={orderedSpecialChannels}
                  countryNameMap={countryNameMap}
                  health={channelHealth[ch.nanoid]}
                  onSelect={onSelectChannel}
                />
              ))}

              {specialVisible < orderedSpecialChannels.length && (
                <div className="pt-1 flex justify-center">
                  <button
                    type="button"
                    onClick={() => setSpecialVisible((v) => v + SPECIAL_PAGE_STEP)}
                    className="w-full min-h-10 px-4 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/15 text-xs font-bold text-slate-200 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400"
                  >
                    Afficher plus ({(orderedSpecialChannels.length - specialVisible).toLocaleString('fr-FR')} restantes)
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        )}
      </div>
      )}
    </section>
  );
}
