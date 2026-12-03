import { useEffect } from 'react';
import {
  ExternalLink,
  Info,
  LoaderCircle,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  getCountryFlag,
  getCountryName,
  type ChannelAccessCheck,
  type ChannelItem,
} from '@/src/data/catalog';

interface ChannelDetailModalProps {
  channel: ChannelItem;
  selected: boolean;
  score: {
    total: number;
    topic: number;
    contact: number;
    country: number;
    setup: number;
  };
  accessCheck?: ChannelAccessCheck;
  checkingId: string | null;
  onCheckAccess: (channel: ChannelItem) => void;
  onToggleSelect: (id: string) => void;
  onClose: () => void;
}

export function ChannelDetailModal({
  channel,
  selected,
  score,
  accessCheck,
  checkingId,
  onCheckAccess,
  onToggleSelect,
  onClose,
}: ChannelDetailModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const placeLabel = channel.countries.includes('ALL')
    ? '🌐 International'
    : channel.countries.map((c) => `${getCountryFlag(c)} ${getCountryName(c)}`).join(' · ');

  const specs = [
    { label: 'Publication', value: channel.method },
    { label: 'Compte', value: channel.account },
    { label: 'Coût', value: channel.cost },
    { label: 'Contact direct', value: channel.contactNote },
    { label: 'Automatisation', value: channel.automation },
    {
      label: 'Trafic et activité',
      value: 'Non renseignés. Une réponse HTTP ne prouve ni les visites ni les publications récentes.',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={channel.name}
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden shadow-xl"
      >
        <header className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-lg flex items-center justify-center text-sm font-bold shrink-0"
              style={{
                backgroundColor: `${channel.color}14`,
                color: channel.color,
              }}
              aria-hidden="true"
            >
              {channel.mark}
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-slate-900 truncate">{channel.name}</h2>
              <p className="text-xs text-slate-500 truncate">{placeLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 smooth-transition"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="p-6 overflow-y-auto space-y-5">
          <p className="text-sm text-slate-700 leading-relaxed">{channel.notes}</p>

          <dl className="divide-y divide-slate-100 border-t border-b border-slate-200">
            {specs.map((item) => (
              <div key={item.label} className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-4 text-sm">
                <dt className="font-medium text-slate-500">{item.label}</dt>
                <dd className="sm:col-span-2 text-slate-800">{item.value}</dd>
              </div>
            ))}
          </dl>

          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-sm font-semibold text-slate-900">
                Grille d’adéquation indicative
              </strong>
              <span className="font-mono-tabular text-sm font-semibold text-blue-700">
                {score.total}/100
              </span>
            </div>
            <p className="text-xs text-slate-600 font-mono-tabular">
              Activité : {score.topic}/40 · Contact : {score.contact}/30 · Pays : {score.country}/20 · Mise en place : {score.setup}/10
            </p>
            <p className="text-[11px] text-slate-500">
              Grille comparative basée sur les critères choisis, sans prédiction de trafic ni de ventes.
            </p>
          </div>

          <a
            href={channel.source}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/40 smooth-transition text-sm"
          >
            <span className="inline-flex items-center gap-2 font-medium text-blue-700">
              <ExternalLink className="w-4 h-4 shrink-0" />
              <span>{channel.sourceLabel}</span>
            </span>
            <span className="text-xs text-slate-500 font-mono-tabular">
              Vérifié le {channel.checkedAt}
            </span>
          </a>

          {accessCheck && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
              <Info className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
              <div>
                <p>{accessCheck.message}</p>
                <p className="text-slate-500 mt-1 font-mono-tabular">
                  {new Date(accessCheck.at).toLocaleString('fr-FR')}
                </p>
              </div>
            </div>
          )}
        </div>

        <footer className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2.5">
          <a
            href={channel.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <span>Visiter</span>
            <ExternalLink className="w-4 h-4" />
          </a>

          <button
            type="button"
            disabled={checkingId !== null}
            onClick={() => onCheckAccess(channel)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            {checkingId === channel.id ? (
              <LoaderCircle className="w-4 h-4 animate-spin text-blue-700" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-blue-700" />
            )}
            <span>Vérifier l’accès</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleSelect(channel.id)}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap shrink-0 smooth-transition ${
              selected
                ? 'bg-slate-200 text-slate-900 hover:bg-slate-300'
                : 'bg-blue-700 text-white hover:bg-blue-800'
            }`}
          >
            {selected ? 'Retirer de la sélection' : 'Sélectionner'}
          </button>
        </footer>
      </section>
    </div>
  );
}
