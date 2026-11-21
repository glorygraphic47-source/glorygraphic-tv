import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Languages,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import {
  matchesCountryQuery,
  normalizeSearchText,
  type FamelackChannel,
} from '@/src/services/famelackApi';
import { fetchFootChannels, type FootChannelsResponse } from '@/src/services/footChannelsApi';
import { runFluidityAgent } from '@/src/services/fluidityAgent';
import { ChannelLogo } from '@/src/components/ChannelLogo';
import type { ChannelHealth } from '@/src/types/tv';

interface FootChannelsZoneProps {
  globalQuery: string;
  countryNameMap?: Map<string, string>;
  channelHealth: Record<string, ChannelHealth>;
  onUpdateHealth: (results: ChannelHealth[]) => void;
  onSelectChannel: (channel: FamelackChannel, playlist: FamelackChannel[]) => void;
  onChannelsLoaded?: (channels: FamelackChannel[]) => void;
}

const PAGE_STEP = 48;

export function FootChannelsZone({
  globalQuery,
  countryNameMap,
  channelHealth,
  onUpdateHealth,
  onSelectChannel,
  onChannelsLoaded,
}: FootChannelsZoneProps) {
  const [payload, setPayload] = useState<FootChannelsResponse | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [localQuery, setLocalQuery] = useState('');
  const [selectedLang, setSelectedLang] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedPortal, setSelectedPortal] = useState<string>('all');
  const [onlyVerifiedFluids, setOnlyVerifiedFluids] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);
  const [checkingBatch, setCheckingBatch] = useState(false);

  const loadCatalog = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) setRefreshing(true);
      else setStatus('loading');
      setErrorMsg(null);
      try {
        const data = await fetchFootChannels(forceRefresh);
        setPayload(data);
        setStatus('ready');
        onChannelsLoaded?.(data.channels);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Erreur de chargement du catalogue Foot.');
        if (!payload) setStatus('error');
      } finally {
        setRefreshing(false);
      }
    },
    [onChannelsLoaded, payload]
  );

  useEffect(() => {
    void loadCatalog(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const combinedQuery = normalizeSearchText(localQuery || globalQuery);

  const portalNames = useMemo(() => {
    const set = new Set<string>();
    (payload?.channels ?? []).forEach((ch) => {
      if (ch.portalName) set.add(ch.portalName);
    });
    return Array.from(set);
  }, [payload]);

  const filteredChannels = useMemo(() => {
    const list = payload?.channels ?? [];
    return list.filter((ch) => {
      if (selectedLang !== 'all' && ch.spokenLang !== selectedLang) return false;
      if (selectedCategory !== 'all' && ch.footCategory !== selectedCategory) return false;
      if (selectedPortal !== 'all' && ch.portalName !== selectedPortal) return false;
      if (onlyVerifiedFluids) {
        const h = channelHealth[ch.nanoid];
        if (!h || h.status === 'hors_ligne') return false;
      }
      if (!combinedQuery) return true;
      return (
        normalizeSearchText(ch.name).includes(combinedQuery) ||
        normalizeSearchText(ch.spokenLangLabel ?? '').includes(combinedQuery) ||
        normalizeSearchText(ch.portalName ?? '').includes(combinedQuery) ||
        normalizeSearchText(ch.groupLabel ?? '').includes(combinedQuery) ||
        (ch.country ? matchesCountryQuery(ch.country, combinedQuery, countryNameMap) : false)
      );
    });
  }, [
    payload,
    selectedLang,
    selectedCategory,
    selectedPortal,
    onlyVerifiedFluids,
    channelHealth,
    combinedQuery,
    countryNameMap,
  ]);

  useEffect(() => {
    setVisibleCount(PAGE_STEP);
  }, [selectedLang, selectedCategory, selectedPortal, onlyVerifiedFluids, combinedQuery]);

  const visibleSlice = useMemo(
    () => filteredChannels.slice(0, visibleCount),
    [filteredChannels, visibleCount]
  );

  const verifyVisibleBatch = async () => {
    if (checkingBatch || visibleSlice.length === 0) return;
    setCheckingBatch(true);
    try {
      const targetBatch = visibleSlice
        .filter((ch) => Boolean(ch.huhuPlayUrl) || Boolean(ch.sources.streams?.[0]))
        .slice(0, 24);
      const chunks: FamelackChannel[][] = [];
      for (let i = 0; i < targetBatch.length; i += 12) {
        chunks.push(targetBatch.slice(i, i + 12));
      }
      for (const chunk of chunks) {
        const res = await runFluidityAgent(chunk);
        if (res.length > 0) onUpdateHealth(res);
      }
    } finally {
      setCheckingBatch(false);
    }
  };

  return (
    <section id="zone-foot" className="scroll-mt-20 space-y-4 pt-4 border-t border-white/10">
      {/* Header & Summary */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-2xl sm:text-3xl font-display font-bold text-white flex items-center gap-2.5">
            <Radio className="w-6 h-6 text-cyan-400 shrink-0" strokeWidth={2.2} />
            <span>Zone Chaînes Foot & Sport (2 000+)</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-300 mt-1 leading-relaxed">
            {payload ? (
              <>
                <span className="font-mono-tabular font-semibold text-cyan-300">
                  {payload.stats.totalUnique.toLocaleString('fr-FR')}
                </span>{' '}
                chaînes uniques actives ·{' '}
                <span className="font-mono-tabular text-slate-200">
                  {payload.stats.duplicatesMerged.toLocaleString('fr-FR')}
                </span>{' '}
                doublons fusionnés en miroirs de secours · classées par langue parlée
              </>
            ) : (
              'Collecte multi-portails des chaînes Foot & Sport mondiales…'
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => void verifyVisibleBatch()}
            disabled={checkingBatch || visibleSlice.length === 0}
            className="min-h-11 px-4 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/15 text-xs sm:text-sm font-semibold text-slate-100 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            <span className="flex items-center gap-2">
              <Activity className={`w-4 h-4 text-emerald-400 shrink-0 ${checkingBatch ? 'animate-pulse' : ''}`} strokeWidth={2.2} />
              <span>{checkingBatch ? 'Vérification…' : 'Vérifier ce lot'}</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => void loadCatalog(true)}
            disabled={refreshing}
            className="min-h-11 px-4 rounded-lg bg-cyan-400 hover:bg-cyan-300 disabled:opacity-60 text-[#0A0E14] text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-white"
          >
            <span className="flex items-center gap-2">
              <RefreshCw className={`w-4 h-4 shrink-0 ${refreshing ? 'animate-spin' : ''}`} strokeWidth={2.2} />
              <span>{refreshing ? 'Actualisation…' : 'Actualiser la zone Foot'}</span>
            </span>
          </button>
        </div>
      </div>

      {/* Connected Multi-Portals Status Strip */}
      {payload && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {payload.stats.byPortal.map((p) => (
            <div
              key={p.id}
              className="bg-[#111722] border border-white/10 rounded-lg px-3.5 py-2.5 flex items-start justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="text-xs font-bold text-white truncate flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      p.status === 'online' ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                  />
                  <span className="truncate">{p.name}</span>
                </p>
                <p className="text-[11px] text-slate-400 truncate mt-0.5">{p.note}</p>
              </div>
              <span className="font-mono-tabular text-xs font-bold text-cyan-300 shrink-0">
                {p.status === 'online' ? `${p.uniqueCount.toLocaleString('fr-FR')}` : 'Externe'}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Language Spoken Filter Row (fluid horizontal scroll on phone/TV, clean wrap on desktop) */}
      {payload && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-slate-200">
            <Languages className="w-4 h-4 text-cyan-400 shrink-0" strokeWidth={2.2} />
            <span>Filtrer par langue parlée :</span>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto scroll-fluid no-scrollbar pb-1 sm:flex-wrap sm:overflow-visible">
            <button
              type="button"
              onClick={() => setSelectedLang('all')}
              className={`min-h-10 px-3.5 py-2 rounded-lg border text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                selectedLang === 'all'
                  ? 'bg-cyan-400 text-[#0A0E14] border-cyan-400'
                  : 'bg-[#111722] border-white/15 text-slate-200 hover:bg-white/10'
              }`}
            >
              Toutes ({payload.stats.totalUnique.toLocaleString('fr-FR')})
            </button>
            {payload.stats.byLanguage.map((lang) => (
              <button
                key={lang.code}
                type="button"
                onClick={() => setSelectedLang(lang.code)}
                className={`min-h-10 px-3.5 py-2 rounded-lg border text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                  selectedLang === lang.code
                    ? 'bg-cyan-400 text-[#0A0E14] border-cyan-400'
                    : 'bg-[#111722] border-white/15 text-slate-200 hover:bg-white/10'
                }`}
              >
                {lang.label}{' '}
                <span className="font-mono-tabular opacity-80">({lang.count})</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Search, Category, Portal & Quality Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" strokeWidth={2.2} />
          <input
            type="search"
            value={localQuery}
            onChange={(e) => setLocalQuery(e.target.value)}
            placeholder="Chercher une chaîne (beIN, Canal+, DAZN…)"
            aria-label="Rechercher une chaîne Foot"
            className="w-full min-h-11 bg-[#111722] border border-white/15 focus:border-cyan-400/70 rounded-lg pl-10 pr-3 text-sm text-white placeholder:text-slate-500 outline-none"
          />
        </div>

        <select
          value={selectedCategory}
          onChange={(e) => setSelectedCategory(e.target.value)}
          aria-label="Filtrer par catégorie Foot"
          className="w-full min-h-11 bg-[#111722] border border-white/15 rounded-lg px-3 text-sm text-slate-100 outline-none focus:border-cyan-400/70"
        >
          <option value="all" className="bg-slate-900 text-white">Toutes catégories Foot & Sport</option>
          {(payload?.stats.byCategory ?? []).map((cat) => (
            <option key={cat.id} value={cat.id} className="bg-slate-900 text-white">
              {cat.label} ({cat.count})
            </option>
          ))}
        </select>

        <select
          value={selectedPortal}
          onChange={(e) => setSelectedPortal(e.target.value)}
          aria-label="Filtrer par portail IPTV"
          className="w-full min-h-11 bg-[#111722] border border-white/15 rounded-lg px-3 text-sm text-slate-100 outline-none focus:border-cyan-400/70"
        >
          <option value="all" className="bg-slate-900 text-white">Tous les portails connectés</option>
          {portalNames.map((p) => (
            <option key={p} value={p} className="bg-slate-900 text-white">
              {p}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => setOnlyVerifiedFluids((v) => !v)}
          className={`w-full min-h-11 px-3.5 rounded-lg border text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-cyan-400 ${
            onlyVerifiedFluids
              ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
              : 'bg-[#111722] border-white/15 text-slate-200 hover:bg-white/10'
          }`}
        >
          <span className="flex items-center justify-center gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0" strokeWidth={2.2} />
            <span className="truncate">Flux testés actifs uniquement</span>
          </span>
        </button>
      </div>

      {/* Results Header */}
      {status === 'ready' && (
        <div className="flex items-center justify-between gap-3 flex-wrap text-xs sm:text-sm text-slate-300 px-1">
          <span>
            <strong className="text-white font-mono-tabular">
              {filteredChannels.length.toLocaleString('fr-FR')}
            </strong>{' '}
            chaîne(s) trouvée(s) sans doublon
          </span>
          <span className="font-mono-tabular text-slate-400">
            Affichage : {visibleSlice.length.toLocaleString('fr-FR')} /{' '}
            {filteredChannels.length.toLocaleString('fr-FR')}
          </span>
        </div>
      )}

      {/* Channel Grid */}
      {status === 'loading' ? (
        <div className="flex items-center justify-center gap-2.5 py-12 px-4 text-sm text-slate-200 bg-[#111722] border border-white/10 rounded-xl">
          <Loader2 className="w-5 h-5 animate-spin text-cyan-400 shrink-0" strokeWidth={2.2} />
          <span>Collecte et déduplication des chaînes Foot & Sport (Huhu, Kool, Oha, Vavoo, iptv-org, Famelack, Free-TV)…</span>
        </div>
      ) : status === 'error' ? (
        <div className="py-10 px-4 text-center bg-[#111722] border border-rose-500/30 rounded-xl space-y-2">
          <p className="text-sm font-semibold text-rose-300">{errorMsg || 'Collecte indisponible'}</p>
          <button
            type="button"
            onClick={() => void loadCatalog(true)}
            className="min-h-10 px-4 rounded-lg bg-cyan-400 text-[#0A0E14] text-xs font-bold"
          >
            Réessayer
          </button>
        </div>
      ) : visibleSlice.length === 0 ? (
        <div className="py-10 text-center text-sm text-slate-300 bg-[#111722] border border-white/10 rounded-xl">
          Aucune chaîne trouvée pour cette langue ou ce filtre.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-3.5">
            {visibleSlice.map((ch) => {
              const health = channelHealth[ch.nanoid];
              return (
                <button
                  key={ch.nanoid}
                  type="button"
                  onClick={() => onSelectChannel(ch, filteredChannels)}
                  className="group block w-full text-left bg-[#111722] hover:bg-[#172030] border border-white/12 hover:border-cyan-400/60 rounded-xl p-3.5 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400"
                >
                  <div className="flex items-center justify-between gap-3 w-full">
                    <div className="min-w-0 flex items-center gap-3 flex-1">
                      <ChannelLogo
                        name={ch.name}
                        country={ch.country}
                        logo={ch.logo}
                        category={ch.footCategory}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm sm:text-[15px] font-bold text-white truncate leading-snug">
                          {ch.name}
                        </p>
                        <p className="text-xs text-slate-300/85 truncate mt-1">
                          <span className="text-cyan-300 font-semibold">
                            {ch.spokenLangLabel || 'Autres'}
                          </span>
                          {' · '}
                          <span>{ch.footCategoryLabel}</span>
                          {(ch.mirrorCount ?? 1) > 1 ? (
                            <span className="text-slate-200 font-mono-tabular">
                              {` · ${ch.mirrorCount} flux`}
                            </span>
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
                              <CheckCircle2 className="w-3.5 h-3.5 inline align-text-bottom mr-0.5" strokeWidth={2.2} />
                              {health.status === 'fluide'
                                ? 'Fluide'
                                : health.status === 'moyen'
                                  ? 'Moyen'
                                  : 'Hors ligne'}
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
            })}
          </div>

          {visibleCount < filteredChannels.length && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setVisibleCount((v) => v + PAGE_STEP)}
                className="min-h-11 px-6 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400"
              >
                Afficher plus ({(filteredChannels.length - visibleCount).toLocaleString('fr-FR')} chaînes restantes)
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
