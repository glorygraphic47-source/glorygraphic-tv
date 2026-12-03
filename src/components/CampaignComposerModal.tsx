import { useEffect } from 'react';
import { Copy, ExternalLink, Mail, MessageCircle, X } from 'lucide-react';
import {
  buildContactLinks,
  getCountryFlag,
  getCountryName,
  sanitizeHttpUrl,
  type ChannelItem,
  type ContactInfo,
} from '@/src/data/catalog';

interface CampaignComposerModalProps {
  title: string;
  body: string;
  markets: string[];
  selectedChannels: ChannelItem[];
  contact: ContactInfo;
  onChangeTitle: (val: string) => void;
  onChangeBody: (val: string) => void;
  onCopy: () => void;
  onSaveDraft: () => void;
  onOpenKit: () => void;
  onGoToContacts: () => void;
  onClose: () => void;
}

export function CampaignComposerModal({
  title,
  body,
  markets,
  selectedChannels,
  contact,
  onChangeTitle,
  onChangeBody,
  onCopy,
  onSaveDraft,
  onOpenKit,
  onGoToContacts,
  onClose,
}: CampaignComposerModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const marketsLabel = markets.map(getCountryName).join(', ');
  const links = buildContactLinks(contact, title, marketsLabel);
  const hasContact = Boolean(links.whatsapp || links.email);
  const portfolioUrl = sanitizeHttpUrl(contact.portfolio);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Préparer une campagne"
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl"
      >
        <header className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Préparer une campagne</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Votre message, vos coordonnées et vos marchés cibles.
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

        <div className="p-6 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-4">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-slate-700">Titre de l’annonce</span>
              <input
                type="text"
                value={title}
                maxLength={120}
                onChange={(e) => onChangeTitle(e.target.value)}
                placeholder="Ex. Création de flyers et identités visuelles"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
              />
              <span className="block text-xs text-slate-500 font-mono-tabular">
                {title.length}/120 caractères
              </span>
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-slate-700">Votre texte</span>
              <textarea
                value={body}
                maxLength={5000}
                rows={8}
                onChange={(e) => onChangeBody(e.target.value)}
                placeholder="Présentez votre offre, ce qui la distingue et le bénéfice pour votre client. Utilisez uniquement des informations commerciales confirmées."
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 resize-y"
              />
              <span className="block text-xs text-slate-500 font-mono-tabular">
                {body.length}/5 000 caractères
              </span>
            </label>

            <div className="pt-1">
              <p className="text-xs font-medium text-slate-500 mb-1.5">Marchés ciblés</p>
              <p className="text-sm text-slate-700">
                {markets.map((m) => `${getCountryFlag(m)} ${getCountryName(m)}`).join(' · ')}
              </p>
              <p className="text-xs text-slate-500 mt-2">
                Le texte est conservé tel que saisi afin de garantir la fidélité de votre offre.
              </p>
            </div>
          </div>

          <aside className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between text-xs text-slate-500 border-b border-slate-200 pb-2.5">
              <span className="font-medium text-slate-600">Aperçu de votre message</span>
              <span className="font-mono-tabular">{selectedChannels.length} destinations</span>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-blue-700">
                {contact.brand || 'Votre entreprise'}
              </p>
              <h3 className="text-base font-semibold text-slate-900 leading-snug">
                {title || 'Le titre de votre annonce'}
              </h3>
              <p className="text-sm text-slate-600 whitespace-pre-wrap leading-relaxed">
                {body ||
                  'Votre texte apparaîtra ici. Présentez simplement votre service et donnez envie d’en savoir plus.'}
              </p>
            </div>

            <div className="pt-3 border-t border-slate-200 space-y-2">
              {links.whatsapp ? (
                <a
                  href={links.whatsapp}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 whitespace-nowrap"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>Me contacter sur WhatsApp</span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white text-slate-400 text-xs font-medium cursor-not-allowed whitespace-nowrap"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>WhatsApp à renseigner</span>
                </button>
              )}

              {links.email ? (
                <a
                  href={links.email}
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-100 whitespace-nowrap"
                >
                  <Mail className="w-4 h-4 shrink-0" />
                  <span>M’écrire par e-mail</span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white text-slate-400 text-xs font-medium cursor-not-allowed whitespace-nowrap"
                >
                  <Mail className="w-4 h-4 shrink-0" />
                  <span>E-mail à renseigner</span>
                </button>
              )}

              {portfolioUrl && (
                <a
                  href={portfolioUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline pt-1"
                >
                  <span>Voir mon portfolio</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}

              {!hasContact && (
                <button
                  type="button"
                  onClick={onGoToContacts}
                  className="block text-xs font-semibold text-blue-700 hover:underline pt-1"
                >
                  Configurer mes contacts
                </button>
              )}
            </div>
          </aside>
        </div>

        <footer className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={!body.trim()}
            onClick={onCopy}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Copy className="w-4 h-4" />
            <span>Copier</span>
          </button>
          <button
            type="button"
            onClick={onSaveDraft}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            Enregistrer le brouillon
          </button>
          <button
            type="button"
            disabled={!title.trim() || !body.trim()}
            onClick={onOpenKit}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            Préparer le kit
          </button>
        </footer>
      </section>
    </div>
  );
}
