import { Bell, BellOff, CheckCircle2, Clock } from 'lucide-react';
import { Modal } from '@/src/components/Modal';
import { DEFAULT_TIMEZONE, formatMatchLocalTime } from '@/src/utils/timezones';
import type { CollectedMatch, NotificationHistoryItem } from '@/src/types/tv';

interface NotificationsModalProps {
  open: boolean;
  onClose: () => void;
  upcomingMatches: CollectedMatch[];
  subscribedIds: Set<string>;
  onToggleSubscribe: (id: string) => void;
  history: NotificationHistoryItem[];
  nowMs: number;
  timeZone?: string;
}

function formatTimeLeft(startTimeMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((startTimeMs - nowMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  return `${mins} min`;
}

export function NotificationsModal({
  open,
  onClose,
  upcomingMatches,
  subscribedIds,
  onToggleSubscribe,
  history,
  nowMs,
  timeZone = DEFAULT_TIMEZONE,
}: NotificationsModalProps) {
  const subscribed = upcomingMatches.filter((m) => subscribedIds.has(m.id));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Rappels de matchs"
      subtitle="Alertes au coup d’envoi des rencontres suivies"
      maxWidth="max-w-2xl"
    >
      <div className="space-y-6">
        <div>
          <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-cyan-300 mb-3">
            <Clock className="w-4 h-4" />
            Matchs suivis ({subscribed.length})
          </h4>
          {subscribed.length === 0 ? (
            <p className="text-xs text-slate-400 border border-white/10 rounded-lg p-4">
              Aucun rappel actif. Cliquez sur la cloche d’un match à venir pour être alerté.
            </p>
          ) : (
            <div className="divide-y divide-white/10 border border-white/10 rounded-lg overflow-hidden">
              {subscribed.map((m) => (
                <div key={m.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">
                      {m.homeTeam} vs {m.awayTeam}
                    </p>
                    <p className="text-xs text-slate-400 truncate">
                      {m.league} · {m.statusDetail}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono-tabular text-xs text-amber-300">
                      {formatTimeLeft(m.startTimeMs, nowMs)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onToggleSubscribe(m.id)}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/10 hover:border-rose-400/50 text-xs text-slate-300 hover:text-rose-300"
                    >
                      <BellOff className="w-3.5 h-3.5" />
                      Retirer
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300 mb-3">
            <CheckCircle2 className="w-4 h-4" />
            Historique des alertes ({history.length})
          </h4>
          {history.length === 0 ? (
            <p className="text-xs text-slate-400 border border-white/10 rounded-lg p-4">
              Aucune alerte envoyée pour le moment.
            </p>
          ) : (
            <div className="divide-y divide-white/10 border border-white/10 rounded-lg overflow-hidden">
              {history.map((item) => (
                <div key={item.id} className="px-4 py-3 flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-white flex items-center gap-2">
                      <Bell className="w-3.5 h-3.5 text-cyan-400" />
                      {item.title}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">{item.body}</p>
                  </div>
                  <span className="font-mono-tabular text-xs text-slate-500 shrink-0">
                    {formatMatchLocalTime(item.timestamp, timeZone)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
