export interface TimezoneOption {
  id: string;
  label: string;
  shortLabel: string;
}

export const DEFAULT_TIMEZONE = 'Africa/Porto-Novo';

export const TIMEZONE_OPTIONS: TimezoneOption[] = [
  { id: 'Africa/Porto-Novo', label: 'Bénin · Africa/Porto-Novo (UTC+1)', shortLabel: 'Porto-Novo' },
  { id: 'Africa/Abidjan', label: 'Côte d’Ivoire · Africa/Abidjan (UTC+0)', shortLabel: 'Abidjan' },
  { id: 'Africa/Dakar', label: 'Sénégal · Africa/Dakar (UTC+0)', shortLabel: 'Dakar' },
  { id: 'Africa/Douala', label: 'Cameroun · Africa/Douala (UTC+1)', shortLabel: 'Douala' },
  { id: 'Africa/Lagos', label: 'Nigeria · Africa/Lagos (UTC+1)', shortLabel: 'Lagos' },
  { id: 'Europe/Paris', label: 'France · Europe/Paris', shortLabel: 'Paris' },
  { id: 'Europe/London', label: 'Royaume-Uni · Europe/London', shortLabel: 'Londres' },
  { id: 'America/New_York', label: 'États-Unis · America/New_York', shortLabel: 'New York' },
  { id: 'UTC', label: 'UTC · Temps universel', shortLabel: 'UTC' },
];

export function getSavedTimezone(): string {
  if (typeof window === 'undefined') return DEFAULT_TIMEZONE;
  try {
    const saved = window.localStorage.getItem('ggtv_timezone');
    if (saved && Intl.DateTimeFormat(undefined, { timeZone: saved })) {
      return saved;
    }
  } catch {
    // Fallback to Benin timezone
  }
  return DEFAULT_TIMEZONE;
}

export function saveTimezone(tz: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('ggtv_timezone', tz);
  } catch {
    // Ignore storage error
  }
}

export function getDateKeyInTimezone(timestampMs: number, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(timestampMs));
    const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  } catch {
    return new Date(timestampMs).toISOString().slice(0, 10);
  }
}

export function formatMatchLocalDate(
  timestampMs: number,
  timeZone: string,
  referenceNowMs = Date.now()
): string {
  if (!Number.isFinite(timestampMs)) return 'Date à confirmer';

  const targetKey = getDateKeyInTimezone(timestampMs, timeZone);
  const todayKey = getDateKeyInTimezone(referenceNowMs, timeZone);
  const tomorrowKey = getDateKeyInTimezone(referenceNowMs + 86_400_000, timeZone);
  const yesterdayKey = getDateKeyInTimezone(referenceNowMs - 86_400_000, timeZone);

  try {
    const formatted = new Intl.DateTimeFormat('fr-FR', {
      timeZone,
      weekday: 'short',
      day: '2-digit',
      month: 'short',
    }).format(new Date(timestampMs));

    if (targetKey === todayKey) return `Aujourd’hui · ${formatted}`;
    if (targetKey === tomorrowKey) return `Demain · ${formatted}`;
    if (targetKey === yesterdayKey) return `Hier · ${formatted}`;
    return formatted;
  } catch {
    return targetKey;
  }
}

export function formatMatchLocalTime(timestampMs: number, timeZone: string): string {
  if (!Number.isFinite(timestampMs)) return '--:--';
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(timestampMs));
  } catch {
    return new Date(timestampMs).toISOString().slice(11, 16);
  }
}

export function formatExactCheckTime(timestampMs: number, timeZone: string): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '--:--:--';
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(timestampMs));
  } catch {
    return new Date(timestampMs).toISOString().slice(11, 19);
  }
}
