import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Globe,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trophy,
} from 'lucide-react';
import {
  fetchFamelackChannels,
  fetchFamelackCountries,
  flagEmoji,
  getCountryFrenchName,
  type FamelackChannel,
  type FamelackCountry,
} from '@/src/services/famelackApi';
import {
  formatVpnBadgeLabel,
  loadVpnSettings,
  maintainVpnTunnel,
  saveVpnSettings,
  type VpnSettings,
} from '@/src/services/vpnApi';
import { IdentityImage } from '@/src/components/IdentityImage';
import { LiveStreamModal } from '@/src/components/LiveStreamModal';
import { OfflineIndicator } from '@/src/components/OfflineIndicator';
import { UnifiedChannelsPalette } from '@/src/components/UnifiedChannelsPalette';
import { VpnSettingsModal } from '@/src/components/VpnSettingsModal';
import type { ChannelHealth, ToastMessage } from '@/src/types/tv';

export default function App() {
  // VPN Settings
  const [vpnOpen, setVpnOpen] = useState(false);
  const [vpnSettings, setVpnSettings] = useState<VpnSettings>(() => loadVpnSettings());

  // État Chaînes TV Monde + Foot/Sport
  const [countries, setCountries] = useState<FamelackCountry[]>([]);
  const [selectedCountry, setSelectedCountry] = useState<string>('fr');
  const [worldChannels, setWorldChannels] = useState<FamelackChannel[]>([]);
  const [worldStatus, setWorldStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [footPoolChannels, setFootPoolChannels] = useState<FamelackChannel[]>([]);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [countryRefreshTick, setCountryRefreshTick] = useState(0);

  // Lecteur TV & Toast
  const [playingChannel, setPlayingChannel] = useState<FamelackChannel | null>(null);
  const [playingPlaylist, setPlayingPlaylist] = useState<FamelackChannel[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Santé des flux & fluidité
  const [channelHealth, setChannelHealth] = useState<Record<string, ChannelHealth>>({});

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

  // Liste légère des pays
  useEffect(() => {
    fetchFamelackCountries().then(setCountries).catch(() => {});
  }, []);

  // Chargement (et actualisation forcée) des chaînes du pays actif
  useEffect(() => {
    let cancelled = false;
    const isManualRefresh = countryRefreshTick > 0;
    if (!isManualRefresh) {
      setWorldStatus('loading');
    }
    const targetCountry = selectedCountry === 'all' ? 'fr' : selectedCountry;
    fetchFamelackChannels(targetCountry, 'all', isManualRefresh)
      .then((list) => {
        if (cancelled) return;
        setWorldChannels(list);
        setWorldStatus('ready');
      })
      .catch(() => {
        if (!cancelled && !isManualRefresh) setWorldStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCountry, countryRefreshTick]);

  // Map des codes pays -> noms de pays (en français)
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

  const fluidChannelCount = useMemo(
    () => Object.values(channelHealth).filter((h) => h.status === 'fluide').length,
    [channelHealth]
  );

  const activeCountryCode = selectedCountry === 'all' ? 'fr' : selectedCountry;
  const activeCountryName =
    countryNameMap.get(activeCountryCode) || getCountryFrenchName(activeCountryCode);

  const isVpnTunnelActive =
    vpnSettings.enabled &&
    (vpnSettings.mode === 'country_relay' || vpnSettings.mode === 'custom_proxy') &&
    Boolean(vpnSettings.activeRelay);

  const vpnSettingsRef = useRef(vpnSettings);
  vpnSettingsRef.current = vpnSettings;
  const failedVpnRelayIdsRef = useRef<Set<string>>(new Set());
  const vpnAgentBusyRef = useRef(false);

  // Agent dédié au VPN une fois activé manuellement par l'utilisateur :
  // vérifie et maintient le tunnel actif en silence sans jamais recharger ou réorganiser la page.
  useEffect(() => {
    if (!vpnSettings.enabled) {
      failedVpnRelayIdsRef.current.clear();
      return;
    }
    if (vpnSettings.mode !== 'country_relay' && vpnSettings.mode !== 'custom_proxy') {
      return;
    }

    const timer = window.setInterval(async () => {
      const current = vpnSettingsRef.current;
      if (
        document.hidden ||
        !current.enabled ||
        !current.activeRelay ||
        vpnAgentBusyRef.current
      ) {
        return;
      }
      if (current.mode !== 'country_relay' && current.mode !== 'custom_proxy') {
        return;
      }

      vpnAgentBusyRef.current = true;
      try {
        const res = await maintainVpnTunnel({
          mode: current.mode,
          countryCode: current.activeRelay.countryCode,
          currentProxyUrl: current.activeRelay.proxyUrl,
          currentRelayId: current.activeRelay.id,
          excludeIds: Array.from(failedVpnRelayIdsRef.current),
        });

        setVpnSettings((prev) => {
          if (!prev.enabled || prev.mode !== current.mode) return prev;
          return {
            ...prev,
            activeRelay: res.relay,
            backupRelays: res.backups.length > 0 ? res.backups : prev.backupRelays,
          };
        });

        if (res.status === 'rotated') {
          failedVpnRelayIdsRef.current.add(current.activeRelay.id);
          pushToast(
            'Agent VPN · Relais remplacé',
            `Nouveau serveur ${flagEmoji(res.relay.countryCode)} ${res.relay.countryName} (${res.relay.exitIp}) maintenu automatiquement.`,
            'info'
          );
        }
      } catch {
        // Garde le relais actuel si la vérification ponctuelle échoue
      } finally {
        vpnAgentBusyRef.current = false;
      }
    }, 45_000);

    return () => window.clearInterval(timer);
  }, [vpnSettings.enabled, vpnSettings.mode, pushToast]);

  const handleRotateVpnRelay = useCallback(async (): Promise<boolean> => {
    const current = vpnSettingsRef.current;
    if (!current.enabled || current.mode !== 'country_relay' || !current.activeRelay) {
      return false;
    }
    failedVpnRelayIdsRef.current.add(current.activeRelay.id);

    const localBackups = (current.backupRelays ?? []).filter(
      (b) => b.id !== current.activeRelay?.id && !failedVpnRelayIdsRef.current.has(b.id)
    );

    if (localBackups.length > 0) {
      const [nextRelay, ...restBackups] = localBackups;
      setVpnSettings((prev) => {
        if (!prev.enabled || prev.mode !== 'country_relay') return prev;
        return {
          ...prev,
          activeRelay: nextRelay,
          backupRelays: restBackups,
        };
      });
      pushToast(
        'Agent VPN · Relais de secours',
        `Basculement vers ${flagEmoji(nextRelay.countryCode)} ${nextRelay.exitIp} (${nextRelay.latencyMs} ms).`,
        'info'
      );
      return true;
    }

    if (vpnAgentBusyRef.current) return false;
    vpnAgentBusyRef.current = true;
    try {
      const rotated = await maintainVpnTunnel({
        mode: 'country_relay',
        countryCode: current.activeRelay.countryCode,
        currentRelayId: current.activeRelay.id,
        excludeIds: Array.from(failedVpnRelayIdsRef.current),
        forceRotate: true,
      });
      setVpnSettings((prev) => {
        if (!prev.enabled || prev.mode !== 'country_relay') return prev;
        return {
          ...prev,
          activeRelay: rotated.relay,
          backupRelays: rotated.backups,
        };
      });
      pushToast(
        'Agent VPN · Nouveau relais trouvé',
        `IP active : ${flagEmoji(rotated.relay.countryCode)} ${rotated.relay.exitIp} (${rotated.relay.latencyMs} ms).`,
        'success'
      );
      return true;
    } catch {
      return false;
    } finally {
      vpnAgentBusyRef.current = false;
    }
  }, [pushToast]);

  const handleOpenVpn = useCallback(() => setVpnOpen(true), []);
  const handleDisableVpn = useCallback(() => {
    failedVpnRelayIdsRef.current.clear();
    setVpnSettings((prev) => {
      const next = {
        ...prev,
        enabled: false,
        mode: 'direct_cloud' as const,
        activeRelay: null,
        backupRelays: [],
      };
      saveVpnSettings(next);
      return next;
    });
    pushToast('VPN désactivé', 'Lecture rétablie en mode normal.', 'info');
  }, [pushToast]);
  const handleSelectPlayingChannel = useCallback((ch: FamelackChannel) => setPlayingChannel(ch), []);
  const handleClosePlayer = useCallback(() => {
    setPlayingChannel(null);
  }, []);

  const refreshActiveCountry = useCallback(() => {
    setCountryRefreshTick((t) => t + 1);
  }, []);

  const handleRefreshAllChannels = useCallback(() => {
    setCountryRefreshTick((t) => t + 1);
    setRefreshNonce((n) => n + 1);
    pushToast(
      'Actualisation des chaînes',
      'Mise à jour des chaînes internationales et sportives en cours…',
      'info'
    );
  }, [pushToast]);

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
                Chaînes TV & Sport
              </a>
            </nav>
          </div>

          {/* Contrôles droite : VPN & Actualisation des chaînes */}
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
              onClick={handleRefreshAllChannels}
              className="min-h-10 px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-semibold text-cyan-300 transition whitespace-nowrap shrink-0 focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:outline-none"
              title="Actualiser toutes les chaînes TV et sportives"
            >
              <span className="flex items-center gap-1.5">
                <RefreshCw className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                <span>Actualiser les chaînes</span>
              </span>
            </button>
          </div>

          {/* Rail de navigation fluide pour smartphone */}
          <nav className="flex md:hidden items-center gap-1.5 text-xs font-semibold text-slate-200 overflow-x-auto scroll-fluid no-scrollbar pt-0.5">
            <a
              href="#chaines"
              className="px-3 py-1.5 rounded-lg bg-[#111722] border border-white/10 hover:text-cyan-300 whitespace-nowrap shrink-0"
            >
              Chaînes TV & Sport
            </a>
          </nav>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 py-5 sm:py-6 space-y-8 flex-1">
        {/* ACCÈS RAPIDE (3 CARTES ESSENTIELLES FOCALISÉES SUR LES CHAÎNES & LA FLUIDITÉ) */}
        <section aria-label="Accès rapide" className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-3.5">
          <a
            href="#chaines"
            className="bg-[#0e1422] hover:bg-[#141c2f] border border-cyan-400/35 hover:border-cyan-400/70 rounded-xl p-4 transition flex flex-col justify-between gap-1.5"
          >
            <span className="text-xs font-bold text-cyan-300 flex items-center gap-2">
              <Globe className="w-4 h-4 shrink-0" strokeWidth={2.2} />
              <span>Colonne 1 · TV par Pays</span>
            </span>
            <p className="text-sm sm:text-base font-extrabold text-white">
              {flagEmoji(activeCountryCode)} {activeCountryName} ·{' '}
              <span className="font-mono-tabular text-cyan-300">
                {worldChannels.length.toLocaleString('fr-FR')}
              </span>{' '}
              chaînes
            </p>
            <p className="text-xs text-slate-400 truncate">
              Entrez un pays pour afficher toutes ses chaînes
            </p>
          </a>

          <a
            href="#chaines"
            className="bg-[#0e1422] hover:bg-[#141c2f] border border-white/12 hover:border-cyan-400/50 rounded-xl p-4 transition flex flex-col justify-between gap-1.5"
          >
            <span className="text-xs font-bold text-emerald-300 flex items-center gap-2">
              <Trophy className="w-4 h-4 shrink-0" strokeWidth={2.2} />
              <span>Colonne 2 · Sport & Foot</span>
            </span>
            <p className="text-sm sm:text-base font-extrabold text-white">
              <span className="font-mono-tabular">
                {footPoolChannels.length > 0
                  ? footPoolChannels.length.toLocaleString('fr-FR')
                  : '2 000+'}
              </span>{' '}
              chaînes sport
              {fluidChannelCount > 0 ? (
                <span className="text-emerald-300 font-semibold text-xs ml-2 font-mono-tabular">
                  <Activity className="w-3.5 h-3.5 inline align-text-bottom mr-0.5" />
                  {fluidChannelCount} fluides
                </span>
              ) : null}
            </p>
            <p className="text-xs text-slate-400 truncate">
              Lecture continue, miroirs auto & chaînes similaires
            </p>
          </a>

          <button
            type="button"
            onClick={() => setVpnOpen(true)}
            className={`w-full text-left rounded-xl p-4 border transition flex flex-col justify-between gap-1.5 ${
              vpnSettings.enabled
                ? 'bg-emerald-950/35 hover:bg-emerald-950/50 border-emerald-400/50'
                : 'bg-[#0e1422] hover:bg-[#141c2f] border-white/12 hover:border-cyan-400/50'
            }`}
          >
            <span className="text-xs font-bold text-emerald-300 flex items-center gap-2">
              {vpnSettings.enabled ? (
                <ShieldCheck className="w-4 h-4 shrink-0" strokeWidth={2.2} />
              ) : (
                <Shield className="w-4 h-4 shrink-0" strokeWidth={2.2} />
              )}
              <span>VPN & Relais par Pays</span>
            </span>
            <p className="text-sm sm:text-base font-extrabold text-white truncate">
              {isVpnTunnelActive && vpnSettings.activeRelay
                ? `${flagEmoji(vpnSettings.activeRelay.countryCode)} ${vpnSettings.activeRelay.countryName}`
                : vpnSettings.enabled && vpnSettings.mode === 'device_vpn'
                  ? 'VPN Appareil actif'
                  : 'Relais direct actif'}
            </p>
            <p className="text-xs text-slate-400 truncate">
              {vpnSettings.enabled
                ? 'Agent concentré sur le VPN · page stabilisée'
                : 'Débloquer un flux géo-restreint'}
            </p>
          </button>
        </section>

        {/* ===== DEUX COLONNES ACCESSIBLES : TV MONDE PAR PAYS + CHAÎNES SPORTIVES ===== */}
        <UnifiedChannelsPalette
          countries={countries}
          countryNameMap={countryNameMap}
          selectedCountry={selectedCountry}
          onChangeCountry={setSelectedCountry}
          worldChannels={worldChannels}
          worldStatus={worldStatus}
          channelHealth={channelHealth}
          onUpdateHealth={handleUpdateHealth}
          onSelectChannel={(ch, playlist) => {
            setPlayingPlaylist(playlist);
            setPlayingChannel(ch);
          }}
          onFootChannelsLoaded={setFootPoolChannels}
          isWatchingVideo={Boolean(playingChannel)}
          vpnActive={vpnSettings.enabled}
          refreshNonce={refreshNonce}
          onRefreshCountry={refreshActiveCountry}
        />
      </main>

      {/* LECTEUR & MODALES */}
      <LiveStreamModal
        channel={playingChannel}
        playlist={playingPlaylist}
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
        onRotateVpnRelay={handleRotateVpnRelay}
        onSelectChannel={handleSelectPlayingChannel}
        onUpdateHealth={handleUpdateHealth}
        onClose={handleClosePlayer}
      />

      <VpnSettingsModal
        open={vpnOpen}
        settings={vpnSettings}
        onChangeSettings={(next, toastInfo) => {
          failedVpnRelayIdsRef.current.clear();
          setVpnSettings(next);
          saveVpnSettings(next);
          if (toastInfo) {
            pushToast(toastInfo.title, toastInfo.message, toastInfo.tone);
          }
        }}
        onClose={() => setVpnOpen(false)}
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