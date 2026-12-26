import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Globe,
  Laptop,
  Loader2,
  Power,
  RefreshCw,
  Server,
  Shield,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import { Modal } from '@/src/components/Modal';
import { flagEmoji } from '@/src/services/famelackApi';
import {
  connectVpnCountryWithBackups,
  fetchVpnOverview,
  verifyCustomVpnProxy,
  type ServerDirectInfo,
  type VerifiedVpnRelay,
  type VpnCountryOption,
  type VpnSettings,
} from '@/src/services/vpnApi';

interface VpnSettingsModalProps {
  open: boolean;
  settings: VpnSettings;
  onChangeSettings: (next: VpnSettings, toastInfo?: { title: string; message: string; tone?: 'info' | 'success' | 'warning' }) => void;
  onClose: () => void;
}

const FALLBACK_COUNTRIES: VpnCountryOption[] = [
  { code: 'FR', name: 'France' },
  { code: 'BE', name: 'Belgique' },
  { code: 'CH', name: 'Suisse' },
  { code: 'US', name: 'États-Unis' },
  { code: 'GB', name: 'Royaume-Uni' },
  { code: 'CA', name: 'Canada' },
  { code: 'DE', name: 'Allemagne' },
  { code: 'ES', name: 'Espagne' },
  { code: 'IT', name: 'Italie' },
  { code: 'NL', name: 'Pays-Bas' },
  { code: 'PT', name: 'Portugal' },
  { code: 'MA', name: 'Maroc' },
  { code: 'TN', name: 'Tunisie' },
  { code: 'SN', name: 'Sénégal' },
  { code: 'CI', name: 'Côte d’Ivoire' },
  { code: 'BR', name: 'Brésil' },
  { code: 'TR', name: 'Turquie' },
  { code: 'SG', name: 'Singapour' },
  { code: 'JP', name: 'Japon' },
];

export function VpnSettingsModal({
  open,
  settings,
  onChangeSettings,
  onClose,
}: VpnSettingsModalProps) {
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [connectingCountry, setConnectingCountry] = useState<string | null>(null);
  const [connectingRelayId, setConnectingRelayId] = useState<string | null>(null);
  const [verifyingCustom, setVerifyingCustom] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [serverDirect, setServerDirect] = useState<ServerDirectInfo | null>(null);
  const [relays, setRelays] = useState<VerifiedVpnRelay[]>([]);
  const [countries, setCountries] = useState<VpnCountryOption[]>(FALLBACK_COUNTRIES);
  const [sandboxIntercepted, setSandboxIntercepted] = useState(false);
  const [selectedCountryDraft, setSelectedCountryDraft] = useState<string>(settings.selectedCountry || 'FR');
  const [customProxyDraft, setCustomProxyDraft] = useState<string>(settings.customProxyUrl || '');

  useEffect(() => {
    setSelectedCountryDraft(settings.selectedCountry || 'FR');
    setCustomProxyDraft(settings.customProxyUrl || '');
  }, [settings.selectedCountry, settings.customProxyUrl]);

  const loadOverview = useCallback(async (forceRefresh = false) => {
    setLoadingOverview(true);
    setErrorMsg(null);
    try {
      const data = await fetchVpnOverview(forceRefresh);
      setServerDirect(data.serverDirect);
      setRelays(data.relays);
      setSandboxIntercepted(Boolean(data.sandboxIntercepted));
      if (data.countries?.length) setCountries(data.countries);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Impossible de scanner les serveurs VPN.');
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadOverview(false);
  }, [open, loadOverview]);

  const relayCountByCountry = useMemo(() => {
    const map = new Map<string, number>();
    relays.forEach((r) => {
      map.set(r.countryCode, (map.get(r.countryCode) ?? 0) + 1);
    });
    return map;
  }, [relays]);

  const relaysForSelectedCountry = useMemo(
    () => relays.filter((r) => r.countryCode === selectedCountryDraft),
    [relays, selectedCountryDraft]
  );

  const handleConnectCountry = async (countryCode: string, relayId?: string) => {
    setSelectedCountryDraft(countryCode);
    setConnectingCountry(countryCode);
    setConnectingRelayId(relayId ?? null);
    setErrorMsg(null);
    try {
      const { relay: verified, backups } = await connectVpnCountryWithBackups(countryCode, relayId);
      setRelays((prev) => {
        const merged = [verified, ...backups];
        const ids = new Set(merged.map((r) => r.id));
        return [...merged, ...prev.filter((r) => !ids.has(r.id))];
      });
      onChangeSettings(
        {
          ...settings,
          enabled: true,
          mode: 'country_relay',
          selectedCountry: verified.countryCode,
          activeRelay: verified,
          backupRelays: backups,
        },
        {
          title: `VPN activé : ${flagEmoji(verified.countryCode)} ${verified.countryName}`,
          message: `IP vérifiée : ${verified.exitIp} (${verified.latencyMs} ms)${backups.length > 0 ? ` · ${backups.length} relais de secours prêts` : ''}`,
          tone: 'success',
        }
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Connexion au serveur VPN impossible.');
    } finally {
      setConnectingCountry(null);
      setConnectingRelayId(null);
    }
  };

  const handleVerifyCustomProxy = async () => {
    const trimmed = customProxyDraft.trim();
    if (!trimmed) {
      setErrorMsg('Saisissez une adresse proxy valide (ex : http://20.98.234.24:80).');
      return;
    }
    setVerifyingCustom(true);
    setErrorMsg(null);
    try {
      const verified = await verifyCustomVpnProxy(trimmed);
      onChangeSettings(
        {
          ...settings,
          enabled: true,
          mode: 'custom_proxy',
          selectedCountry: verified.countryCode,
          customProxyUrl: trimmed,
          activeRelay: verified,
          backupRelays: [],
        },
        {
          title: `Proxy activé : ${flagEmoji(verified.countryCode)} ${verified.countryName}`,
          message: `IP vérifiée : ${verified.exitIp} · ${verified.latencyMs} ms`,
          tone: 'success',
        }
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ce serveur proxy ne répond pas.');
    } finally {
      setVerifyingCustom(false);
    }
  };

  const handleSelectMode = (mode: VpnSettings['mode']) => {
    setErrorMsg(null);
    if (mode === 'direct_cloud') {
      onChangeSettings(
        { ...settings, enabled: false, mode: 'direct_cloud', activeRelay: null, backupRelays: [] },
        {
          title: 'VPN désactivé',
          message: 'Les chaînes lisent maintenant normalement via le relais standard de l’application.',
          tone: 'info',
        }
      );
      return;
    }
    if (mode === 'device_vpn') {
      onChangeSettings(
        { ...settings, enabled: true, mode: 'device_vpn', backupRelays: [] },
        {
          title: 'Mode VPN Appareil activé',
          message: 'Les lecteurs utilisent directement l’IP VPN de votre appareil/navigateur et la page reste stable.',
          tone: 'info',
        }
      );
    }
  };

  const isTunnelActive =
    settings.enabled &&
    (settings.mode === 'country_relay' || settings.mode === 'custom_proxy') &&
    Boolean(settings.activeRelay);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Paramètres · Configuration VPN & Localisation IP"
      subtitle="Choisissez un pays et un serveur de routage réseau vérifié pour débloquer les chaînes géo-restreintes"
      maxWidth="max-w-3xl"
    >
      <div className="space-y-5">
        {/* Real IP & Connection Status Banner */}
        <div
          className={`rounded-xl border p-4 flex items-start justify-between gap-4 flex-wrap ${
            isTunnelActive
              ? 'bg-emerald-950/35 border-emerald-500/40'
              : settings.mode === 'device_vpn'
                ? 'bg-cyan-950/35 border-cyan-500/40'
                : 'bg-[#0A0E14] border-white/10'
          }`}
        >
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {isTunnelActive ? (
                <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
              ) : (
                <Shield className="w-5 h-5 text-cyan-400 shrink-0" />
              )}
              <span className="text-sm font-bold text-white">
                {isTunnelActive && settings.activeRelay
                  ? `Tunnel VPN actif : ${flagEmoji(settings.activeRelay.countryCode)} ${settings.activeRelay.countryName}`
                  : settings.enabled && settings.mode === 'device_vpn'
                    ? 'Mode VPN Appareil actif (flux directs navigateur)'
                    : 'VPN désactivé (Mode normal · Lecture type Box TV)'}
              </span>
              {isTunnelActive && settings.activeRelay && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300">
                  {settings.activeRelay.supportsHttps ? 'HTTPS + HTTP' : 'HTTP uniquement'}
                </span>
              )}
            </div>

            {isTunnelActive && settings.activeRelay ? (
              <div className="space-y-1">
                <p className="text-xs text-emerald-200/90 font-mono-tabular">
                  IP de sortie réelle : <strong>{settings.activeRelay.exitIp}</strong> · Serveur{' '}
                  {settings.activeRelay.id} · {settings.activeRelay.isp} · {settings.activeRelay.latencyMs} ms
                </p>
                <p className="text-[11px] text-emerald-300/85">
                  Agent focalisé sur le maintien du VPN ({settings.backupRelays?.length ?? 0} relais de secours prêts) · actualisations automatiques de la page mises en pause pour éviter tout changement.
                </p>
              </div>
            ) : settings.enabled && settings.mode === 'device_vpn' ? (
              <p className="text-xs text-cyan-200/90">
                Les lecteurs vidéo envoient les requêtes depuis votre propre connexion et la page reste figée sans actualisation automatique en arrière-plan.
              </p>
            ) : (
              <p className="text-xs text-slate-400 font-mono-tabular">
                Le VPN est éteint par défaut. Les chaînes se lisent normalement sans tunnel. Choisissez un pays ci-dessous uniquement si vous devez débloquer une chaîne géo-restreinte.
                {serverDirect
                  ? ` (Relais serveur : ${flagEmoji(serverDirect.countryCode)} ${serverDirect.countryName})`
                  : ''}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadOverview(true)}
              disabled={loadingOverview}
              className="min-h-9 px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 flex items-center gap-1.5 transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${loadingOverview ? 'animate-spin' : ''}`} />
              Scanner serveurs
            </button>

            {settings.enabled && (
              <button
                type="button"
                onClick={() => handleSelectMode('direct_cloud')}
                className="min-h-9 px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-xs font-bold text-rose-200 flex items-center gap-1.5 transition-colors"
              >
                <Power className="w-3.5 h-3.5" />
                Désactiver le VPN
              </button>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl bg-amber-950/40 border border-amber-500/40 px-4 py-3 text-xs text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {sandboxIntercepted && !errorMsg && (
          <div className="rounded-xl bg-cyan-950/35 border border-cyan-500/35 px-4 py-3 text-xs text-cyan-100 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            <span>
              Cet environnement de prévisualisation restreint les tunnels proxy sortants vers les pays étrangers. Utilisez le{' '}
              <strong>mode 3 (VPN de mon appareil / navigateur)</strong> ici, ou votre déploiement Vercel/Netlify pour activer tous les relais pays.
            </span>
          </div>
        )}

        {/* Section 1: Country Selection & Live Relay Connection */}
        <div className="rounded-xl bg-[#0A0E14] border border-white/10 p-4 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <Globe className="w-4 h-4 text-cyan-400" />
                1. Choisir un pays de localisation IP
              </h4>
              <p className="text-xs text-slate-400 mt-0.5">
                Sélectionnez un pays : l’application vérifie en direct un serveur relais réel et met à jour votre IP de sortie vidéo.
              </p>
            </div>
            <span className="text-[11px] font-mono-tabular text-cyan-300">
              {loadingOverview ? 'Scan en cours…' : `${relays.length} serveur(s) en ligne`}
            </span>
          </div>

          <div className="max-h-60 overflow-y-auto scroll-fluid-y scrollbar-thin-tv pr-1">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
            {countries.map((c) => {
              const count = relayCountByCountry.get(c.code) ?? 0;
              const isSelected = selectedCountryDraft === c.code;
              const isConnected =
                settings.enabled &&
                settings.mode === 'country_relay' &&
                settings.activeRelay?.countryCode === c.code;
              const isBusy = connectingCountry === c.code && !connectingRelayId;

              return (
                <button
                  key={c.code}
                  type="button"
                  onClick={() => void handleConnectCountry(c.code)}
                  disabled={Boolean(connectingCountry)}
                  className={`min-h-11 px-3 py-2 rounded-lg border text-left transition-colors flex items-center justify-between gap-2 focus-visible:outline-2 focus-visible:outline-cyan-400 ${
                    isConnected
                      ? 'bg-emerald-500/15 border-emerald-400/60 text-white'
                      : isSelected
                        ? 'bg-cyan-400/15 border-cyan-400/50 text-white'
                        : 'bg-[#111722] border-white/10 text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="text-base shrink-0" aria-hidden="true">
                      {flagEmoji(c.code)}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{c.name}</p>
                      <p className="text-[10px] font-mono-tabular text-slate-400">
                        {count > 0 ? `${count} serveur(s)` : 'Test à la demande'}
                      </p>
                    </div>
                  </div>
                  {isBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400 shrink-0" />
                  ) : isConnected ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : null}
                </button>
              );
            })}
          </div>
          </div>

          {/* Available verified server nodes for the selected country */}
          <div className="pt-2 border-t border-white/10 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <p className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-cyan-400" />
                Serveurs disponibles pour {flagEmoji(selectedCountryDraft)}{' '}
                {countries.find((c) => c.code === selectedCountryDraft)?.name ?? selectedCountryDraft}
              </p>
              <button
                type="button"
                onClick={() => void handleConnectCountry(selectedCountryDraft)}
                disabled={Boolean(connectingCountry)}
                className="min-h-8 px-3 rounded-lg bg-cyan-400 hover:bg-cyan-300 disabled:opacity-60 text-[#0A0E14] text-xs font-bold transition-colors flex items-center gap-1.5"
              >
                {connectingCountry === selectedCountryDraft ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wifi className="w-3.5 h-3.5" />
                )}
                Connecter / Actualiser IP
              </button>
            </div>

            {relaysForSelectedCountry.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {relaysForSelectedCountry.map((r) => {
                  const active = settings.enabled && settings.mode === 'country_relay' && settings.activeRelay?.id === r.id;
                  const loadingThis = connectingRelayId === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => void handleConnectCountry(r.countryCode, r.id)}
                      disabled={Boolean(connectingCountry)}
                      className={`px-3 py-2.5 rounded-lg border text-left transition-colors flex items-center justify-between gap-2 ${
                        active
                          ? 'bg-emerald-500/15 border-emerald-400/50 text-white'
                          : 'bg-[#111722] border-white/10 text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold font-mono-tabular truncate">
                          IP {r.exitIp} <span className="text-slate-400 font-normal">({r.port})</span>
                        </p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {r.isp} · {r.supportsHttps ? 'HTTPS + HTTP' : 'HTTP uniquement'}
                        </p>
                      </div>
                      <div className="text-right shrink-0 flex items-center gap-2">
                        <span className="text-[11px] font-mono-tabular text-cyan-300 font-semibold">
                          {r.latencyMs} ms
                        </span>
                        {loadingThis ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                        ) : active ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-400">
                Cliquez sur le pays souhaité ou sur « Connecter / Actualiser IP » pour tester un serveur en direct pour ce pays.
              </p>
            )}
          </div>
        </div>

        {/* Section 2: Custom Proxy Server */}
        <div className="rounded-xl bg-[#0A0E14] border border-white/10 p-4 space-y-3">
          <div>
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <Server className="w-4 h-4 text-cyan-400" />
              2. Serveur Proxy dédié / personnalisé (optionnel)
            </h4>
            <p className="text-xs text-slate-400 mt-0.5">
              Entrez votre propre proxy HTTP/HTTPS public (<code className="text-cyan-300">http://ip:port</code> ou{' '}
              <code className="text-cyan-300">http://user:pass@ip:port</code>) pour une vitesse dédiée et une IP garantie.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
            <input
              type="text"
              value={customProxyDraft}
              onChange={(e) => setCustomProxyDraft(e.target.value)}
              placeholder="http://utilisateur:motdepasse@198.51.100.12:8080"
              aria-label="Adresse du serveur proxy personnalisé"
              className="flex-1 min-w-[220px] min-h-10 bg-[#111722] border border-white/10 focus:border-cyan-400/60 rounded-lg px-3 text-xs font-mono-tabular text-white placeholder:text-slate-500 outline-none"
            />
            <button
              type="button"
              onClick={() => void handleVerifyCustomProxy()}
              disabled={verifyingCustom}
              className="min-h-10 px-4 rounded-lg bg-white/10 hover:bg-cyan-400 hover:text-[#0A0E14] border border-white/15 text-xs font-bold text-white transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 disabled:opacity-60"
            >
              {verifyingCustom ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5" />
              )}
              Tester & Activer
            </button>
          </div>
        </div>

        {/* Section 3: External Device / Browser VPN Mode (PYPN, ProtonVPN, etc.) */}
        <div className="rounded-xl bg-[#0A0E14] border border-white/10 p-4 flex items-center justify-between gap-4 flex-wrap">
          <div className="space-y-0.5 max-w-xl">
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <Laptop className="w-4 h-4 text-cyan-400" />
              3. Utiliser le VPN de mon appareil / navigateur (ex : PYPN, ProtonVPN)
            </h4>
            <p className="text-xs text-slate-400">
              Contourne le relais serveur pour lire les flux directement depuis l’IP VPN active sur votre téléphone, ordinateur ou Smart TV.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              handleSelectMode(settings.enabled && settings.mode === 'device_vpn' ? 'direct_cloud' : 'device_vpn')
            }
            className={`min-h-10 px-4 rounded-lg text-xs font-bold border transition-colors shrink-0 ${
              settings.enabled && settings.mode === 'device_vpn'
                ? 'bg-cyan-400 text-[#0A0E14] border-cyan-400'
                : 'bg-[#111722] hover:bg-white/10 border-white/15 text-slate-200'
            }`}
          >
            {settings.enabled && settings.mode === 'device_vpn' ? 'Actif (Cliquer pour couper)' : 'Activer VPN Appareil'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
