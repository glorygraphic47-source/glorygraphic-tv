import { useEffect } from 'react';
import { Download, ExternalLink, X } from 'lucide-react';
import { getCountryName, type ChannelItem } from '@/src/data/catalog';

interface CompareModalProps {
  channels: ChannelItem[];
  getScoreTotal: (channel: ChannelItem) => number;
  onExportComparison: () => void;
  onPrepareAd: () => void;
  onClose: () => void;
}

export function CompareModal({
  channels,
  getScoreTotal,
  onExportComparison,
  onPrepareAd,
  onClose,
}: CompareModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const compared = channels.slice(0, 3);

  const rows: Array<{ label: string; value: (ch: ChannelItem) => string }> = [
    { label: 'Adéquation indicative', value: (ch) => `${getScoreTotal(ch)}/100` },
    { label: 'Contact client', value: (ch) => ch.contactNote },
    { label: 'Type de présence', value: (ch) => ch.method },
    { label: 'Coût du dépôt', value: (ch) => ch.cost },
    { label: 'Conditions d’accès', value: (ch) => ch.account },
    { label: 'Publication automatique', value: (ch) => ch.automation },
    { label: 'Fréquentation', value: () => 'Non renseignée' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Comparer mes destinations"
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden shadow-xl"
      >
        <header className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Comparer mes destinations</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Comparaison des {compared.length} premiers canaux sélectionnés. Les données inconnues restent signalées.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="p-6 overflow-auto flex-1">
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left border-collapse min-w-[600px] text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="py-3.5 px-4 text-xs font-semibold text-slate-500 w-44">Critère</th>
                  {compared.map((ch) => (
                    <th key={ch.id} className="py-3.5 px-4 font-semibold text-slate-900">
                      <div>{ch.name}</div>
                      <div className="text-xs font-normal text-slate-500 mt-0.5">
                        {ch.countries.includes('ALL')
                          ? 'International'
                          : ch.countries.map(getCountryName).join(', ')}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => (
                  <tr key={row.label} className="hover:bg-slate-50/50">
                    <th className="py-3 px-4 text-xs font-medium text-slate-500 align-top">
                      {row.label}
                    </th>
                    {compared.map((ch) => (
                      <td
                        key={ch.id}
                        className={`py-3 px-4 text-slate-700 align-top ${
                          row.label === 'Adéquation indicative' ? 'font-mono-tabular font-semibold text-blue-700' : ''
                        }`}
                      >
                        {row.value(ch)}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr>
                  <th className="py-3 px-4 text-xs font-medium text-slate-500 align-top">Source</th>
                  {compared.map((ch) => (
                    <td key={ch.id} className="py-3 px-4 align-top">
                      <a
                        href={ch.source}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-blue-700 hover:underline text-xs font-medium"
                      >
                        <span>Consulter les conditions</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <footer className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onExportComparison}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>Exporter le comparatif</span>
          </button>
          <button
            type="button"
            onClick={onPrepareAd}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 whitespace-nowrap shrink-0"
          >
            Préparer mon annonce
          </button>
        </footer>
      </section>
    </div>
  );
}
