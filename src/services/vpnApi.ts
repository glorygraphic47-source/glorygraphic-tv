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
  sandboxIntercepted?: boolean;
  checkedAt: number;
}

export interface VpnSettings {
  enabled: boolean;
  mode: VpnMode;
  selectedCountry: string;
  activeRelay: VerifiedVpnRelay | null;
  backupRelays?: VerifiedVpnRelay[];
  customProxyUrl: string;
}

const STORAGE_KEY = 'ggtv_vpn_settings_v2';

export const DEFAULT_VPN_SETTINGS: VpnSettings = {
  enabled: false,
  mode: 'direct_cloud',
  selectedCountry: 'FR',
  activeRelay: null,
  backupRelays: [],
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
      backupRelays: [],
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

export function buildHlsProxyUrl(streamUrl: string, vpnProxy?: string, vpnCountry?: string): string {
  let url = `/api/hls-proxy?url=${encodeURIComponent(streamUrl)}`;
  if (vpnProxy) url += `&vpnProxy=${encodeURIComponent(vpnProxy)}`;
  if (vpnCountry) url += `&vpnCountry=${encodeURIComponent(vpnCountry)}`;
  return url;
}

export function formatVpnBadgeLabel(settings: VpnSettings): string {
  if (!settings.enabled || settings.mode === 'direct_cloud') {
    return 'Paramètres · VPN (Inactif)';
  }
  if (settings.mode === 'country_relay' && settings.activeRelay) {
    return `${flagEmoji(settings.activeRelay.countryCode)} Agent VPN : ${settings.activeRelay.countryName}`;
  }
  if (settings.mode === 'custom_proxy' && settings.activeRelay) {
    return `${flagEmoji(settings.activeRelay.countryCode)} Proxy VPN : ${settings.activeRelay.exitIp}`;
  }
  if (settings.mode === 'device_vpn') {
    return '🛡️ Agent VPN Appareil';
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

export async function connectVpnCountryWithBackups(
  countryCode: string,
  relayId?: string
): Promise<{ relay: VerifiedVpnRelay; backups: VerifiedVpnRelay[] }> {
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
    backups?: VerifiedVpnRelay[];
    error?: string;
  };
  if (!res.ok || !data.ok || !data.relay) {
    throw new Error(data.error || `Aucun serveur actif trouvé pour ${countryCode}`);
  }
  return {
    relay: data.relay,
    backups: Array.isArray(data.backups) ? data.backups : [],
  };
}

export async function connectVpnCountry(
  countryCode: string,
  relayId?: string
): Promise<VerifiedVpnRelay> {
  const res = await connectVpnCountryWithBackups(countryCode, relayId);
  return res.relay;
}

export async function maintainVpnTunnel(params: {
  mode: VpnMode;
  countryCode: string;
  currentProxyUrl?: string;
  currentRelayId?: string;
  excludeIds?: string[];
  forceRotate?: boolean;
}): Promise<{
  status: 'healthy' | 'rotated';
  relay: VerifiedVpnRelay;
  backups: VerifiedVpnRelay[];
}> {
  const res = await fetch('/api/vpn-relay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'maintain',
      mode: params.mode,
      countryCode: params.countryCode,
      currentProxyUrl: params.currentProxyUrl,
      currentRelayId: params.currentRelayId,
      excludeIds: params.excludeIds,
      forceRotate: params.forceRotate,
    }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    status?: 'healthy' | 'rotated';
    relay?: VerifiedVpnRelay;
    backups?: VerifiedVpnRelay[];
    error?: string;
  };
  if (!res.ok || !data.ok || !data.relay) {
    throw new Error(data.error || 'Maintien du tunnel VPN impossible.');
  }
  return {
    status: data.status ?? 'healthy',
    relay: data.relay,
    backups: Array.isArray(data.backups) ? data.backups : [],
  };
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
