export type SportCategory = 'Football' | 'Basketball' | 'Tennis' | 'Rugby' | 'Autre';

export type MatchPhase = 'live' | 'upcoming' | 'finished';

export interface CollectedMatch {
  id: string;
  sport: SportCategory;
  league: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: string;
  awayScore: string;
  phase: MatchPhase;
  statusDetail: string;
  startTimeMs: number;
  broadcasterHint?: string;
  sourceLabel: string;
}

export interface PortalSource {
  id: string;
  name: string;
  url: string;
  description: string;
  searchUrl: (query: string) => string;
}

export interface NotificationHistoryItem {
  id: string;
  title: string;
  body: string;
  timestamp: number;
}

export interface ToastMessage {
  id: string;
  title: string;
  message: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}
