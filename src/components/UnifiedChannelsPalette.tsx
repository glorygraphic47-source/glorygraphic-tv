import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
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
import { runFluidityAgent, sortChannelsByFluidity } from '@/src/services/fluidityAgent';
import {
  mergeSportsPools,
  searchSportsChannelsWithSimilar,
} from '@/src/services/sportsSearch';
import { ChannelLogo } from '@/src/components/ChannelLogo';
import type { ChannelHealth } from '@/src/types/tv';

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
  isWatchingVideo?: boolean;
  vpnActive?: boolean;
  refreshNonce?: number;
  onRefreshCountry?: () => void;
}

const WORLD_PAGE_STEP = 12;
const SPORT_PAGE_STEP = 12;
const SIMILAR_PAGE_STEP = 12;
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
    channel.footCategoryLabel || channel.groupLabel || channel.portalName || 'TV Direct';

  return (
    <button
      type="button"
      onClick={() => onSelect(channel, playlist)}
      className="group block w-full text-left bg-[#111722] hover:bg-[#172030] border border-white/12 hover:border-cyan-400/60 rounded-xl p-3 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400"
    >
      <div className="flex items-center justify-between gap-3 w-full">
        <div className="min-w-0 flex items-center gap-3 flex-1">
          <ChannelLogo
            name={channel.name}
            country={channel.country}
            logo={channel.logo}
            category={channel.footCategory}
          />
          <div className="min-w-0 flex-1">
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
  isWatchingVideo = false,
  vpnActive = false,
  refreshNonce = 0,
  onRefreshCountry,
}: UnifiedChannelsPaletteProps) {
  // ===== COLONNE 1 : CHAÎNES INTERNATIONALES PAR PAYS =====
  const [countryQuery, setCountryQuery] = useState('');
  const [worldVisible, setWorldVisible] = useState(WORLD_PAGE_STEP);
  const lastAutoCountryRef = useRef<string>('');

  // ===== COLONNE 2 : CHAÎNES SPORTIVES & FOOT UNIQUEMENT =====
  const [sportQuery, setSportQuery] = useState('');
  const [footPayload, setFootPayload] = useState<FootChannelsResponse | null>(null);
  const [famelackSports, setFamelackSports] = useState<FamelackChannel[]>([]);
  const [footStatus, setFootStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [footError, setFootError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [sportVisible, setSportVisible] = useState(SPORT_PAGE_STEP);
  const [similarVisible, setSimilarVisible] = useState(SIMILAR_PAGE_STEP);

  // ===== AGENT FLUIDITÉ & ACTUALISATION AUTOMATIQUE =====
  const [lastRefreshedAt, setLastRefreshedAt] = useState<number | null>(null);
  const channelHealthRef = useRef(channelHealth);
  channelHealthRef.current = channelHealth;
  // Gèle l'ordre de tri tant que le VPN est activé manuellement pour éviter tout changement de page
  const frozenHealthRef = useRef<Record<string, ChannelHealth>>(channelHealth);
  if (!vpnActive) {
    frozenHealthRef.current = channelHealth;
  }
  const healthForSorting = vpnActive ? frozenHealthRef.current : channelHealth;
  const lastAppliedNonceRef = useRef(0);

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
      setLastRefreshedAt(Date.now());
    } else if (famelackRes.status === 'fulfilled') {
      setFootStatus('ready');
      setLastRefreshedAt(Date.now());
    } else if (!silent) {
      setFootError('Catalogue sportif temporairement indisponible.');
      setFootStatus((prev) => (prev === 'ready' ? 'ready' : 'error'));
    }

    if (forceRefresh && !silent) {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadSportCatalog(false, false);
  }, [loadSportCatalog]);

  // Réagir au bouton "Actualiser" global de l'en-tête
  useEffect(() => {
    if (refreshNonce > 0 && refreshNonce !== lastAppliedNonceRef.current) {
      lastAppliedNonceRef.current = refreshNonce;
      void loadSportCatalog(true, false);
    }
  }, [refreshNonce, loadSportCatalog]);

  // Agent d'actualisation silencieuse des chaînes (mis en pause si VPN activé pour ne pas modifier la page)
  useEffect(() => {
    if (vpnActive) return;
    const timer = window.setInterval(() => {
      if (document.hidden || isWatchingVideo) return;
      void loadSportCatalog(true, true);
      onRefreshCountry?.();
    }, AUTO_REFRESH_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [isWatchingVideo, vpnActive, loadSportCatalog, onRefreshCountry]);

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

  // Reconnaissance automatique du pays tapé dans la colonne 1
  const matchedCountries = useMemo(
    () => findMatchingCountries(countries, countryQuery),
    [countries, countryQuery]
  );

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

  const orderedWorldChannels = useMemo(
    () => sortChannelsByFluidity(worldChannels, healthForSorting),
    [worldChannels, healthForSorting]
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
  }, [sportQuery]);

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

  // Agent de sondage automatique et silencieux de fluidité (mis en pause quand VPN actif pour concentrer l'agent sur le VPN)
  useEffect(() => {
    if (vpnActive || isWatchingVideo || document.hidden) return;
    if (visibleWorldSlice.length === 0 && visibleDirectSports.length === 0) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      if (controller.signal.aborted) return;
      const candidates = [
        ...visibleWorldSlice.slice(0, 6),
        ...visibleDirectSports.slice(0, 6),
      ].filter(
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
    activeCountryCode,
    sportQuery,
    visibleWorldSlice.length,
    visibleDirectSports.length,
    onUpdateHealth,
  ]);

  const handleFullManualRefresh = () => {
    onRefreshCountry?.();
    void loadSportCatalog(true, false);
  };

  const countryNotFound =
    normalizeSearchText(countryQuery).length >= 2 && matchedCountries.length === 0;

  const refreshedTimeLabel = lastRefreshedAt
    ? new Date(lastRefreshedAt).toLocaleTimeString('fr-FR', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <section id="chaines" className="scroll-mt-20 space-y-5">
      {/* En-tête de section */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-xl sm:text-2xl font-display font-bold text-white flex items-center gap-2.5">
            <Tv className="w-5 h-5 sm:w-6 sm:h-6 text-cyan-400 shrink-0" strokeWidth={2.2} />
            <span>Chaînes TV Internationales & Chaînes Sport</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-300 mt-1 leading-relaxed">
            <span>Colonne 1 : entrez un pays pour afficher toutes ses chaînes</span>
            {' · '}
            <span>Colonne 2 : cherchez une chaîne sport ou foot et ses alternatives similaires</span>
            {refreshedTimeLabel ? (
              <span className="text-slate-400 font-mono-tabular">
                {` · Actualisé à ${refreshedTimeLabel}`}
              </span>
            ) : null}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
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

      {/* ===== ARCHITECTURE À 2 COLONNES ACCESSIBLES ===== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {/* COLONNE 1 : CHAÎNES INTERNATIONALES DU MONDE PAR PAYS */}
        <div className="bg-[#0e1422] border border-white/12 rounded-xl p-4 sm:p-5 space-y-4">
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

            {/* Liste déroulante directe de tous les pays */}
            <select
              aria-label="Choisir un pays dans la liste complète"
              value={activeCountryCode}
              onChange={(e) => {
                setCountryQuery('');
                lastAutoCountryRef.current = e.target.value;
                onChangeCountry(e.target.value);
              }}
              className="min-h-10 max-w-full sm:max-w-[210px] bg-[#111722] border border-white/15 focus:border-cyan-400/70 rounded-lg px-3 text-xs font-medium text-slate-100 outline-none cursor-pointer"
            >
              {countries.length === 0 ? (
                <option value={activeCountryCode} className="bg-slate-900 text-white">
                  {flagEmoji(activeCountryCode)} {activeCountryName}
                </option>
              ) : (
                countries.map((c) => (
                  <option key={c.code} value={c.code} className="bg-slate-900 text-white">
                    {flagEmoji(c.code)} {c.country} ({c.channelCount})
                  </option>
                ))
              )}
            </select>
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
            {matchedCountries.length > 1 && (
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

            {/* Raccourcis pays populaires */}
            <div className="flex items-center gap-1.5 overflow-x-auto scroll-fluid no-scrollbar pb-0.5">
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
            </div>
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

        {/* COLONNE 2 : CHAÎNES SPORTIVES & FOOT UNIQUEMENT (TOUS PAYS + SIMILAIRES) */}
        <div className="bg-[#0e1422] border border-white/12 rounded-xl p-4 sm:p-5 space-y-4">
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

            {/* Raccourcis diffuseurs sportifs */}
            <div className="flex items-center gap-1.5 overflow-x-auto scroll-fluid no-scrollbar pb-0.5">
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
            </div>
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
      </div>
    </section>
  );
}
