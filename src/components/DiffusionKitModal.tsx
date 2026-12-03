import { useEffect } from 'react';
import { Download, ExternalLink, Info, X } from 'lucide-react';
import type { ChannelItem } from '@/src/data/catalog';

interface DiffusionKitModalProps {
  title: string;
  body: string;
  selectedChannels: ChannelItem[];
  onEdit: () => void;
  onExportKit: () => void;
  onClose: () => void;
}

export function DiffusionKitModal({
  title,
  body,
  selectedChannels,
  onEdit,
  onExportKit,
  onClose,
}: DiffusionKitModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Votre kit de diffusion"
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden shadow-xl"
      >
        <header className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold text-slate-900">Votre kit de diffusion</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="p-6 overflow-y-auto space-y-5">
          <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-blue-50/70 border border-blue-200/70 text-xs text-slate-700">
            <Info className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
            <span>
              La publication externe n’est pas connectée. Exportez votre kit et ouvrez chaque destination pour effectuer le dépôt manuellement.
            </span>
          </div>

          <div className="space-y-2 border-b border-slate-200 pb-4">
            <h3 className="text-base font-semibold text-slate-900">{title}</h3>
            <p className="text-sm text-slate-600 whitespace-pre-wrap leading-relaxed">{body}</p>
          </div>

          <div className="space-y-2.5">
            <p className="text-xs font-medium text-slate-500">
              Destinations sélectionnées ({selectedChannels.length})
            </p>
            {selectedChannels.length > 0 ? (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {selectedChannels.map((ch) => (
                  <div
                    key={ch.id}
                    className="px-4 py-3 bg-white flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                        style={{
                          backgroundColor: `${ch.color}14`,
                          color: ch.color,
                        }}
                      >
                        {ch.mark}
                      </span>
                      <div className="min-w-0">
                        <strong className="block text-sm font-semibold text-slate-900 truncate">
                          {ch.name}
                        </strong>
                        <span className="block text-xs text-slate-500 truncate">
                          {ch.method} · Dépôt à effectuer
                        </span>
                      </div>
                    </div>
                    <a
                      href={ch.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <span>Ouvrir</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                Aucun canal sélectionné. Vous pouvez exporter le texte et choisir vos destinations ensuite.
              </p>
            )}
          </div>

          <p className="text-xs text-slate-500">
            Aucune annonce n’est déclarée publiée sans confirmation réelle. Cet écran ne déclenche aucun envoi.
          </p>
        </div>

        <footer className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onEdit}
            className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            Modifier
          </button>
          <button
            type="button"
            onClick={onExportKit}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>Exporter le kit</span>
          </button>
        </footer>
      </section>
    </div>
  );
}
