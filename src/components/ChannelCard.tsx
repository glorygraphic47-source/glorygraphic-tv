import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
} from 'lucide-react';
import {
  getCountryFlag,
  getCountryName,
  type ChannelAccessCheck,
  type ChannelItem,
} from '@/src/data/catalog';

interface ChannelCardProps {
  channel: ChannelItem;
  selected: boolean;
  scoreTotal: number;
  accessCheck?: ChannelAccessCheck;
  onToggleSelect: (id: string) => void;
  onInspect: (channel: ChannelItem) => void;
}

export function ChannelCard({
  channel,
  selected,
  scoreTotal,
  accessCheck,
  onToggleSelect,
  onInspect,
}: ChannelCardProps) {
  const locationLabel = channel.countries.includes('ALL')
    ? '🌐 International'
    : channel.countries.map((c) => `${getCountryFlag(c)} ${getCountryName(c)}`).join(' · ');

  const contactLabel =
    channel.contact === 'restricted' ? 'Contact restreint' : 'Contact à vérifier';

  return (
    <article
      className={`bg-white rounded-xl border flex flex-col min-w-0 smooth-transition ${
        selected
          ? 'border-blue-600 ring-1 ring-blue-600/20'
          : 'border-slate-200 hover:border-slate-300'
      }`}
    >
      <div className="p-5 flex-1 flex flex-col">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div
            className="w-11 h-11 rounded-lg flex items-center justify-center text-base font-bold tracking-tight shrink-0"
            style={{
              backgroundColor: `${channel.color}14`,
              color: channel.color,
            }}
            aria-hidden="true"
          >
            {channel.mark}
          </div>

          <label className="inline-flex items-center justify-center w-9 h-9 -mr-1.5 -mt-1.5 rounded-lg cursor-pointer hover:bg-slate-50">
            <input
              type="checkbox"
              className="sr-only peer"
              aria-label={`Sélectionner ${channel.name} ${channel.countries.join(' ')}`}
              checked={selected}
              onChange={() => onToggleSelect(channel.id)}
            />
            <span className="w-5 h-5 rounded border border-slate-300 bg-white flex items-center justify-center text-transparent peer-checked:bg-blue-700 peer-checked:border-blue-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-blue-600 peer-focus-visible:ring-offset-2 smooth-transition">
              <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
            </span>
          </label>
        </div>

        <h3 className="text-lg font-semibold text-slate-900 leading-snug">
          {channel.name}
        </h3>

        <p className="text-[13px] text-slate-500 mt-1">{locationLabel}</p>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs mt-2.5 mb-3">
          <span className="font-medium text-slate-700">{channel.kind}</span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span
            className={`font-medium ${
              channel.contact === 'restricted' ? 'text-amber-700' : 'text-blue-700'
            }`}
          >
            {contactLabel}
          </span>
        </div>

        <p className="text-sm text-slate-600 leading-relaxed line-clamp-3 mb-5">
          {channel.notes}
        </p>

        <dl className="mt-auto space-y-2.5 pt-4 border-t border-slate-100 text-[13px]">
          <div className="flex items-start justify-between gap-3">
            <dt className="text-slate-500 shrink-0">Dépôt</dt>
            <dd className="text-slate-800 font-medium text-right">{channel.method}</dd>
          </div>
          <div className="flex items-start justify-between gap-3">
            <dt className="text-slate-500 shrink-0">Fréquentation</dt>
            <dd className="text-slate-600 text-right">Non renseignée</dd>
          </div>
        </dl>

        <div className="mt-4 pt-3.5 border-t border-slate-100 flex items-center justify-between gap-3">
          <div>
            <div className="flex items-baseline gap-1">
              <span className="text-lg font-semibold text-slate-900 font-mono-tabular">
                {scoreTotal}
              </span>
              <span className="text-xs text-slate-400 font-mono-tabular">/100</span>
            </div>
            <p className="text-[11px] text-slate-500">Adéquation indicative</p>
          </div>
          <div
            className="w-20 h-1.5 bg-slate-100 rounded-full overflow-hidden shrink-0"
            aria-hidden="true"
          >
            <div
              className="h-full bg-blue-600 rounded-full"
              style={{ width: `${scoreTotal}%` }}
            />
          </div>
        </div>
      </div>

      <footer className="px-5 py-3 border-t border-slate-100 bg-slate-50/50 rounded-b-xl flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onInspect(channel)}
          className="inline-flex items-center gap-1 text-[13px] font-semibold text-blue-700 hover:text-blue-800 py-1 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
        >
          <span>Étudier ce canal</span>
          <ChevronRight className="w-4 h-4" />
        </button>

        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 whitespace-nowrap shrink-0">
          {accessCheck ? (
            accessCheck.state === 'accessible' ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-emerald-700">Page accessible</span>
              </>
            ) : (
              <>
                <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                <span className="text-amber-700">Accès à revoir</span>
              </>
            )
          ) : (
            <>
              <Clock3 className="w-3.5 h-3.5 text-slate-400" />
              <span>À vérifier</span>
            </>
          )}
        </span>
      </footer>
    </article>
  );
}
