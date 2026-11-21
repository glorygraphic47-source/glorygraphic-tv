import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Globe,
  Languages,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Tv,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  FAMELACK_CATEGORIES,
  flagEmoji,
  languageLabel,
  matchesCountryQuery,
  normalizeSearchText,
  type FamelackCategory,
  type FamelackChannel,
  type FamelackCountry,
} from '@/src/services/famelackApi';
import { fetchFootChannels, type FootChannelsResponse } from '@/src/services/footChannelsApi';
import { runFluidityAgent } from '@/src/services/fluidityAgent';
import { ChannelLogo } from '@/src/components/ChannelLogo';
import type { ChannelHealth } from '@/src/types/tv';

export type PaletteMode = 'all' | 'sport' | 'world';

interface UnifiedChannelsPaletteProps {
  globalQuery: string;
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
}

const PAGE_STEP = 24;

export function UnifiedChannelsPalette({
  globalQuery,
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
}: UnifiedChannelsPaletteProps) {
  const [footPayload, setFootPayload] = useState<FootChannelsResponse | null>(null);
  const [footStatus, setFootStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [footError, setFootError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [mode, setMode] = useState<PaletteMode>('all');
  const [localQuery, setLocalQuery] = useState('');
  const [selectedLang, setSelectedLang] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [onlyVerifiedFluids, setOnlyVerifiedFluids] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);
  const [checkingBatch, setCheckingBatch] = useState(false);

  const loadFootCatalog = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) setRefreshing(true);
      else setFootStatus('loading');
      setFootError(null);
      try {
        const data = await fetchFootChannels(forceRefresh);
        setFootPayload(data);
        setFootStatus('ready');
        onFootChannelsLoaded(data.channels);
      } catch (err) {
        setFootError(err instanceof Error ? err.message : 'Erreur de chargement du catalogue Foot.');
        setFootStatus((prev) => (prev === 'ready' ? 'ready' : 'error'));
      } finally {
        setRefreshing(false);
      }
    },
    [onFootChannelsLoaded]
  );

  useEffect(() => {
    void loadFootCatalog(false);
  }, [loadFootCatalog]);

  const combinedQuery = normalizeSearchText(localQuery || globalQuery);

  // Merge Foot/Sport + TV Monde without duplicates according to active mode
  const mergedPool = useMemo(() => {
    const footList = footPayload?.channels ?? [];
    if (mode === 'sport') return footList;
    if (mode === 'world') return worldChannels;

    const map = new Map<string, FamelackChannel>();
    // In unified "all" mode: show selected country's TV channels + matching/all Sport channels
    footList.forEach((ch) => {
      if (!map.has(ch.nanoid)) map.set(ch.nanoid, ch);
    });
    worldChannels.forEach((ch) => {
      if (!map.has(ch.nanoid)) map.set(ch.nanoid, ch);
    });
    return Array.from(map.values());
  }, [mode, footPayload, worldChannels]);

  // Unified spoken languages list across Foot/Sport & World channels
  const availableLanguages = useMemo(() => {
    const counts = new Map<string, { code: string; label: string; count: number }>();

    if (mode !== 'world' && footPayload?.stats.byLanguage) {
      footPayload.stats.byLanguage.forEach((l) => {
        counts.set(l.code, { code: l.code, label: l.label, count: l.count });
      });
    }

    if (mode !== 'sport') {
      worldChannels.forEach((ch) => {
        const code = (ch.spokenLang || ch.languages?.[0] || '').toLowerCase();
        if (!code) return;
        const existing = counts.get(code);
        if (existing) {
          existing.count += 1;
        } else {
          counts.set(code, {
            code,
            label: ch.spokenLangLabel || languageLabel(code),
            count: 1,
          });
        }
      });
    }

    return Array.from(counts.values()).sort((a, b) => b.count - a.count);
  }, [mode, footPayload, worldChannels]);

  // Available categories (Foot categories + Famelack TV categories)
  const footCategories = useMemo(() => footPayload?.stats.byCategory ?? [], [footPayload]);

  const filteredChannels = useMemo(() => {
    const wantWorldCat = selectedCategory.startsWith('world:')
      ? (selectedCategory.slice(6) as FamelackCategory)
      : null;
    const wantFootCat = selectedCategory.startsWith('foot:') ? selectedCategory.slice(5) : null;

    return mergedPool.filter((ch) => {
      // Country filter:
      // - If user picked a specific country in "world" mode, worldChannels is already that country.
      // - In "all" or "sport" mode, only restrict by country when user picked a specific country other than "all"
      //   AND explicitly narrowed to a country (selectedCountry !== 'all').
      if (selectedCountry !== 'all' && mode !== 'world') {
        const chCountry = (ch.country || '').toLowerCase();
        if (chCountry && chCountry !== selectedCountry.toLowerCase()) {
          // Keep match if spoken language corresponds when channel has no exact country match? No, strict country when chosen!
          return false;
        }
        if (!chCountry) {
          // Check channel name/country aliases when portal channel lacks ISO country
          if (!matchesCountryQuery(selectedCountry, normalizeSearchText(ch.name), countryNameMap)) {
            return false;
          }
        }
      }

      if (selectedLang !== 'all') {
        const chSpoken = (ch.spokenLang || '').toLowerCase();
        const chLangs = (ch.languages || []).map((l) => l.toLowerCase());
        if (chSpoken !== selectedLang && !chLangs.includes(selectedLang)) {
          return false;
        }
      }

      if (wantFootCat && ch.footCategory !== wantFootCat) {
        return false;
      }

      if (wantWorldCat && wantWorldCat !== 'all') {
        const catText = normalizeSearchText(`${ch.groupLabel || ''} ${ch.footCategoryLabel || ''} ${ch.name}`);
        const label = normalizeSearchText(CATEGORY_LABELS[wantWorldCat] || wantWorldCat);
        if (!catText.includes(wantWorldCat) && !catText.includes(label)) {
          return false;
        }
      }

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
    mergedPool,
    mode,
    selectedCountry,
    selectedLang,
    selectedCategory,
    onlyVerifiedFluids,
    channelHealth,
    combinedQuery,
    countryNameMap,
  ]);

  useEffect(() => {
    setVisibleCount(PAGE_STEP);
  }, [mode, selectedCountry, selectedLang, selectedCategory, onlyVerifiedFluids, combinedQuery]);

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
        .slice(0, 12);
      if (targetBatch.length > 0) {
        const res = await runFluidityAgent(targetBatch);
        if (res.length > 0) onUpdateHealth(res);
      }
    } finally {
      setCheckingBatch(false);
    }
  };

  const isLoading =
    (mode === 'world' && worldStatus === 'loading') ||
    (mode === 'sport' && footStatus === 'loading') ||
    (mode === 'all' && footStatus === 'loading' && worldStatus === 'loading');

  return (
    <section id="chaines" className="scroll-mt-20 space-y-4">
      {/* En-tête unifié */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <h2 className="text-xl sm:text-2xl font-display font-bold text-white flex items-center gap-2.5">
            <Tv className="w-5 h-5 sm:w-6 sm:h-6 text-cyan-400 shrink-0" strokeWidth={2.2} />
            <span>TV Monde, Zone Foot & Chaînes Sport</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-300 mt-1 leading-relaxed">
            <span className="font-mono-tabular font-semibold text-cyan-300">
              {filteredChannels.length.toLocaleString('fr-FR')}
            </span>{' '}
            chaîne(s) disponible(s)
            {footPayload
              ? ` · ${footPayload.stats.totalUnique.toLocaleString('fr-FR')} Foot/Sport (Huhu, Kool, Oha, Vavoo, Famelack)`
              : ''}
            {' · '}Filtrez par pays, langue et catégorie en un seul espace
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => void verifyVisibleBatch()}
            disabled={checkingBatch || visibleSlice.length === 0}
            className="min-h-10 px-3.5 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/15 text-xs font-semibold text-slate-100 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400"
          >
            <span className="flex items-center gap-1.5">
              <Activity
                className={`w-4 h-4 text-emerald-400 shrink-0 ${checkingBatch ? 'animate-pulse' : ''}`}
                strokeWidth={2.2}
              />
              <span>{checkingBatch ? 'Test en cours…' : 'Tester ces chaînes'}</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => void loadFootCatalog(true)}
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

      {/* Palette tout-en-un : Mode + Recherche + Pays + Langue + Catégorie + Fluides */}
      <div className="bg-[#0e1422] border border-white/12 rounded-xl p-3 sm:p-4 space-y-3">
        {/* Sélecteur de mode unifié */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 bg-[#090d16] border border-white/10 rounded-lg p-1 overflow-x-auto scroll-fluid no-scrollbar max-w-full">
            <button
              type="button"
              onClick={() => setMode('all')}
              className={`min-h-9 px-3 rounded-md text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                mode === 'all'
                  ? 'bg-cyan-400 text-[#0A0E14]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <Tv className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                <span>Tout (TV + Sport)</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMode('sport');
                if (selectedCountry !== 'all') onChangeCountry('all');
              }}
              className={`min-h-9 px-3 rounded-md text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                mode === 'sport'
                  ? 'bg-cyan-400 text-[#0A0E14]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <Radio className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                <span>
                  Zone Foot & Sport
                  {footPayload ? ` (${footPayload.stats.totalUnique.toLocaleString('fr-FR')})` : ''}
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMode('world');
                if (selectedCountry === 'all') onChangeCountry('fr');
              }}
              className={`min-h-9 px-3 rounded-md text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                mode === 'world'
                  ? 'bg-cyan-400 text-[#0A0E14]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <Globe className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                <span>TV du Monde ({worldChannels.length})</span>
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setOnlyVerifiedFluids((v) => !v)}
            className={`min-h-9 px-3 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
              onlyVerifiedFluids
                ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                : 'bg-[#111722] border-white/15 text-slate-200 hover:bg-white/10'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 shrink-0" strokeWidth={2.2} />
              <span>Fluides testés uniquement</span>
            </span>
          </button>
        </div>

        {/* Barre unifiée : Recherche, Pays, Langue, Catégorie */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={2.2}
            />
            <input
              type="search"
              value={localQuery}
              onChange={(e) => setLocalQuery(e.target.value)}
              placeholder="Chercher chaîne (beIN, Canal+, TF1…)"
              aria-label="Rechercher dans la palette chaînes"
              className="w-full min-h-11 bg-[#111722] border border-white/15 focus:border-cyan-400/70 rounded-lg pl-9 pr-3 text-sm text-white placeholder:text-slate-500 outline-none"
            />
          </div>

          {/* Sélecteur Pays */}
          <div className="flex items-center gap-2 min-h-11 bg-[#111722] border border-white/15 rounded-lg px-3">
            <Globe className="w-4 h-4 text-cyan-400 shrink-0" strokeWidth={2.2} />
            <select
              aria-label="Filtrer par pays"
              value={selectedCountry}
              onChange={(e) => {
                onChangeCountry(e.target.value);
                setSelectedLang('all');
              }}
              className="w-full bg-transparent text-xs sm:text-sm text-slate-100 outline-none cursor-pointer"
            >
              <option value="all" className="bg-slate-900 text-white">
                Tous les pays
              </option>
              {countries.map((c) => (
                <option key={c.code} value={c.code} className="bg-slate-900 text-white">
                  {flagEmoji(c.code)} {c.country} ({c.channelCount})
                </option>
              ))}
            </select>
          </div>

          {/* Sélecteur Langue */}
          <div className="flex items-center gap-2 min-h-11 bg-[#111722] border border-white/15 rounded-lg px-3">
            <Languages className="w-4 h-4 text-cyan-400 shrink-0" strokeWidth={2.2} />
            <select
              aria-label="Filtrer par langue"
              value={selectedLang}
              onChange={(e) => setSelectedLang(e.target.value)}
              className="w-full bg-transparent text-xs sm:text-sm text-slate-100 outline-none cursor-pointer"
            >
              <option value="all" className="bg-slate-900 text-white">
                Toutes langues
              </option>
              {availableLanguages.map((lang) => (
                <option key={lang.code} value={lang.code} className="bg-slate-900 text-white">
                  {lang.label} ({lang.count})
                </option>
              ))}
            </select>
          </div>

          {/* Sélecteur Catégorie (Foot + TV Monde) */}
          <select
            aria-label="Filtrer par catégorie"
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="w-full min-h-11 bg-[#111722] border border-white/15 rounded-lg px-3 text-xs sm:text-sm text-slate-100 outline-none focus:border-cyan-400/70 cursor-pointer"
          >
            <option value="all" className="bg-slate-900 text-white">
              Toutes catégories (TV & Sport)
            </option>
            {footCategories.length > 0 && (
              <optgroup label="Zone Foot & Sport" className="bg-slate-900 text-cyan-300">
                {footCategories.map((cat) => (
                  <option
                    key={`foot:${cat.id}`}
                    value={`foot:${cat.id}`}
                    className="bg-slate-900 text-white"
                  >
                    {cat.label} ({cat.count})
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="TV du Monde" className="bg-slate-900 text-cyan-300">
              {FAMELACK_CATEGORIES.filter((c) => c !== 'all').map((cat) => (
                <option
                  key={`world:${cat}`}
                  value={`world:${cat}`}
                  className="bg-slate-900 text-white"
                >
                  {CATEGORY_LABELS[cat]}
                </option>
              ))}
            </optgroup>
          </select>
        </div>
      </div>

      {/* Grille des chaînes (rendu léger 24 cartes à la fois pour fluidité Smart TV) */}
      {isLoading ? (
        <div className="flex items-center justify-center gap-2.5 py-10 px-4 text-sm text-slate-200 bg-[#111722] border border-white/10 rounded-xl">
          <Loader2 className="w-5 h-5 animate-spin text-cyan-400 shrink-0" strokeWidth={2.2} />
          <span>Chargement rapide des chaînes TV & Sport…</span>
        </div>
      ) : footStatus === 'error' && mode === 'sport' ? (
        <div className="py-8 px-4 text-center bg-[#111722] border border-rose-500/30 rounded-xl space-y-2">
          <p className="text-sm font-semibold text-rose-300">
            {footError || 'Catalogue temporairement indisponible.'}
          </p>
          <button
            type="button"
            onClick={() => void loadFootCatalog(true)}
            className="min-h-10 px-4 rounded-lg bg-cyan-400 text-[#0A0E14] text-xs font-bold"
          >
            Réessayer
          </button>
        </div>
      ) : visibleSlice.length === 0 ? (
        <div className="py-10 text-center text-sm text-slate-300 bg-[#111722] border border-white/10 rounded-xl space-y-2">
          <p>Aucune chaîne trouvée pour ces filtres.</p>
          {(selectedCountry !== 'all' || selectedLang !== 'all' || selectedCategory !== 'all' || localQuery) && (
            <button
              type="button"
              onClick={() => {
                setLocalQuery('');
                setSelectedLang('all');
                setSelectedCategory('all');
                setOnlyVerifiedFluids(false);
                if (mode !== 'world') onChangeCountry('all');
              }}
              className="min-h-9 px-4 rounded-lg bg-cyan-400/15 hover:bg-cyan-400/25 border border-cyan-400/40 text-xs font-bold text-cyan-300"
            >
              Réinitialiser les filtres
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-3.5">
            {visibleSlice.map((ch) => {
              const health = channelHealth[ch.nanoid];
              const countryLabel = ch.country
                ? countryNameMap.get(ch.country.toLowerCase()) || ch.country.toUpperCase()
                : '';
              const langDisplay =
                ch.spokenLangLabel || (ch.languages?.[0] ? languageLabel(ch.languages[0]) : '');
              const catDisplay = ch.footCategoryLabel || ch.groupLabel || ch.portalName || 'TV Direct';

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
                          {countryLabel ? (
                            <span className="text-slate-200 font-medium">{countryLabel}</span>
                          ) : null}
                          {countryLabel && langDisplay ? ' · ' : ''}
                          {langDisplay ? (
                            <span className="text-cyan-300 font-semibold">{langDisplay}</span>
                          ) : null}
                          {(countryLabel || langDisplay) && catDisplay ? ' · ' : ''}
                          <span>{catDisplay}</span>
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
                              <CheckCircle2
                                className="w-3.5 h-3.5 inline align-text-bottom mr-0.5"
                                strokeWidth={2.2}
                              />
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
                      <Play className="w-4 h-4 fill-current shrink-0" />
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
                className="min-h-11 px-6 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/15 text-xs font-bold text-slate-200 transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400"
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
