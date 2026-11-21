export type SportCategory = 'Football' | 'Basketball' | 'Tennis' | 'Autres';
export type MatchPhase = 'live' | 'upcoming' | 'finished' | 'postponed' | 'cancelled' | 'suspended' | 'unknown';
export interface MatchMedia {
  homeLogo?: string; awayLogo?: string; competitionLogo?: string;
  countryCode?: string; countryName?: string; countryFlag?: string;
}
// Correspondance issue d'un connecteur événementiel, jamais d'un mot-clé de chaîne.
export interface MatchBroadcast {
  eventId: string;
  channelId: string;
  evidence: 'provider-event' | 'editorial';
  evidenceUrl: string;
  verifiedAt: number;
  validUntil: number;
  label?: string;
}
export interface CollectedMatch {
  id: string; sport: SportCategory; league: string;
  homeTeam: string; awayTeam: string; homeScore: string; awayScore: string;
  phase: MatchPhase; statusDetail: string; startTimeMs: number;
  broadcasterHint?: string; sourceLabel: string;
  updatedAt?: number; stale?: boolean; media?: MatchMedia;
  broadcasts?: MatchBroadcast[];
}
export interface PortalSource { id: string; name: string; url: string; description: string; searchUrl: (query: string) => string; }
export interface NotificationHistoryItem { id: string; title: string; body: string; timestamp: number; }
export interface ToastMessage { id: string; title: string; message: string; tone: 'info' | 'success' | 'warning' | 'error'; }
export type FluidityStatus = 'fluide' | 'moyen' | 'hors_ligne';
export interface ChannelHealth {
  id: string;
  status: FluidityStatus;
  latencyMs: number | null;
  checkedAt: number;
  httpCode?: number | null;
  attempts?: number;
  usedMirror?: boolean;
  activeSourceUrl?: string;
  recoveryNote?: string;
}
export interface MatchAnalysis {
  matchId: string; homeForm: string[]; awayForm: string[];
  h2h: { homeWins: number; draws: number; awayWins: number } | null;
  prediction: { homePct: number; drawPct: number; awayPct: number; favoriteLabel: string; };
  venue?: string; liveStats: Array<{ label: string; home: string; away: string }>; facts: string[]; updatedAt: number;
}
