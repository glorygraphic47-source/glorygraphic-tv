import { flagEmoji } from '@/src/services/famelackApi';

export type VpnMode = 'direct_cloud' | 'country_relay' | 'custom_proxy' | 'device_vpn';

export interface VerifiedVpnRelay {
  id: string;
  proxyUrl: string;
  host: string;
  port: number;
  countryCode: string;
  countryName: string;
  exitIp: string;
  isp: string;
  latencyMs: number;
  supportsHttps: boolean;
  verifiedAt: number;
  source: string;
}

export interface VpnCountryOption {
  code: string;
  name: string;
}

export interface ServerDirectInfo {
  ip: string;
  countryCode: string;
  countryName: string;
  isp: string;
  checkedAt: number;
}

export interface VpnOverviewResponse {
  serverDirect: ServerDirectInfo;
  relays: VerifiedVpnRelay[];
  countries: VpnCountryOption[];
  checkedAt: number;
}

export interface VpnSettings {
  enabled: boolean;
  mode: VpnMode;
  selectedCountry: string;
  activeRelay: VerifiedVpnRelay | null;
  customProxyUrl: string;
}

const STORAGE_KEY = 'ggtv_vpn_settings_v2';

export const DEFAULT_VPN_SETTINGS: VpnSettings = {
  enabled: false,
  mode: 'direct_cloud',
  selectedCountry: 'FR',
  activeRelay: null,
  customProxyUrl: '',
};

export function loadVpnSettings(): VpnSettings {
  try {
    // Nettoie l'ancienne clé qui pouvait réactiver un proxy mort automatiquement
    window.localStorage.removeItem('ggtv_vpn_settings_v1');
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_VPN_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<VpnSettings>;
    // Le VPN ne doit jamais être activé automatiquement au démarrage :
    // l'utilisateur doit toujours l'activer explicitement avant qu'il ne route les flux.
    return {
      enabled: false,
      mode: 'direct_cloud',
      selectedCountry: typeof parsed.selectedCountry === 'string' && parsed.selectedCountry ? parsed.selectedCountry : 'FR',
      activeRelay: null,
      customProxyUrl: typeof parsed.customProxyUrl === 'string' ? parsed.customProxyUrl : '',
    };
  } catch {
    return DEFAULT_VPN_SETTINGS;
  }
}

export function saveVpnSettings(settings: VpnSettings): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        selectedCountry: settings.selectedCountry,
        customProxyUrl: settings.customProxyUrl,
      })
    );
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function getActiveVpnProxyUrl(settings?: VpnSettings): string | undefined {
  if (!settings || !settings.enabled) return undefined;
  if (settings.mode === 'country_relay' || settings.mode === 'custom_proxy') {
    return settings.activeRelay?.proxyUrl || undefined;
  }
  return undefined;
}

export function buildHlsProxyUrl(streamUrl: string, vpnProxy?: string): string {
  const base = `/api/hls-proxy?url=${encodeURIComponent(streamUrl)}`;
  return vpnProxy ? `${base}&vpnProxy=${encodeURIComponent(vpnProxy)}` : base;
}

export function formatVpnBadgeLabel(settings: VpnSettings): string {
  if (!settings.enabled || settings.mode === 'direct_cloud') {
    return 'Paramètres · VPN (Inactif)';
  }
  if (settings.mode === 'country_relay' && settings.activeRelay) {
    return `${flagEmoji(settings.activeRelay.countryCode)} VPN Actif : ${settings.activeRelay.countryName}`;
  }
  if (settings.mode === 'custom_proxy' && settings.activeRelay) {
    return `${flagEmoji(settings.activeRelay.countryCode)} Proxy Actif : ${settings.activeRelay.exitIp}`;
  }
  if (settings.mode === 'device_vpn') {
    return '🛡️ VPN Appareil Actif';
  }
  return 'Paramètres · VPN (Inactif)';
}

export async function fetchVpnOverview(refresh = false): Promise<VpnOverviewResponse> {
  const url = refresh ? '/api/vpn-relay?refresh=1' : '/api/vpn-relay';
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Erreur VPN HTTP ${res.status}`);
  }
  return (await res.json()) as VpnOverviewResponse;
}

export async function connectVpnCountry(
  countryCode: string,
  relayId?: string
): Promise<VerifiedVpnRelay> {
  const res = await fetch('/api/vpn-relay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'connect',
      countryCode,
      relayId,
    }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    relay?: VerifiedVpnRelay;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.relay) {
    throw new Error(data.error || `Aucun serveur actif trouvé pour ${countryCode}`);
  }
  return data.relay;
}

export async function verifyCustomVpnProxy(proxyUrl: string): Promise<VerifiedVpnRelay> {
  const res = await fetch('/api/vpn-relay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'verify',
      proxyUrl,
    }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    relay?: VerifiedVpnRelay;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.relay) {
    throw new Error(data.error || 'Ce serveur proxy ne répond pas.');
  }
  return data.relay;
}
