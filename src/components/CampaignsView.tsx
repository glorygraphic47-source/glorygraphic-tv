import { FileText, Info, Plus, Trash2 } from 'lucide-react';
import {
  formatShortDate,
  getCountryFlag,
  type CampaignDraft,
} from '@/src/data/catalog';

interface CampaignsViewProps {
  campaigns: CampaignDraft[];
  onCreateNew: () => void;
  onOpenDraft: (draft: CampaignDraft) => void;
  onDeleteDraft: (id: string) => void;
}

export function CampaignsView({
  campaigns,
  onCreateNew,
  onOpenDraft,
  onDeleteDraft,
}: CampaignsViewProps) {
  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="max-w-2xl space-y-2">
          <p className="text-sm font-medium text-blue-700">De l’idée au message</p>
          <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight text-balance">
            Vos campagnes, bien préparées.
          </h1>
          <p className="text-base text-slate-600">
            Conservez vos brouillons et préparez votre prochain kit de diffusion.
          </p>
        </div>

        <button
          type="button"
          onClick={onCreateNew}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Créer une campagne</span>
        </button>
      </div>

      {campaigns.length === 0 ? (
        <section className="bg-white border border-slate-200 rounded-2xl p-10 text-center max-w-xl mx-auto space-y-4">
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center mx-auto">
            <FileText className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-semibold text-slate-900">
            Votre prochaine campagne commence ici.
          </h2>
          <p className="text-sm text-slate-600">
            Ajoutez votre texte, choisissez vos pays et associez vos moyens de contact.
          </p>
          <button
            type="button"
            onClick={onCreateNew}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Préparer ma première annonce</span>
          </button>
        </section>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {campaigns.map((draft) => (
            <article
              key={draft.id}
              className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4 hover:border-slate-300 smooth-transition"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="font-medium text-blue-700">Brouillon</span>
                  <time className="font-mono-tabular">{formatShortDate(draft.at)}</time>
                </div>
                <h2 className="text-base font-semibold text-slate-900 leading-snug">
                  {draft.title}
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed line-clamp-3">
                  {draft.body}
                </p>
              </div>

              <footer className="pt-3.5 border-t border-slate-100 flex items-center justify-between gap-2">
                <span className="text-xs text-slate-500 truncate font-mono-tabular">
                  {draft.countries.map(getCountryFlag).join(' ')} · {draft.platforms.length} destinations
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenDraft(draft)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    Ouvrir
                  </button>
                  <button
                    type="button"
                    aria-label={`Supprimer ${draft.title}`}
                    onClick={() => onDeleteDraft(draft.id)}
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </footer>
            </article>
          ))}
        </div>
      )}

      <div className="flex items-start gap-2.5 p-4 rounded-xl bg-white border border-slate-200 text-xs text-slate-600">
        <Info className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
        <span>
          Vos brouillons sont enregistrés dans votre espace de travail. Les exports ne constituent pas des preuves de publication externe.
        </span>
      </div>
    </div>
  );
}
