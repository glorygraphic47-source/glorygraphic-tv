import { useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Mail,
  MapPin,
  MessageCircle,
} from 'lucide-react';
import {
  COUNTRIES,
  buildContactLinks,
  getCountryName,
  isValidEmail,
  normalizePhone,
  sanitizeHttpUrl,
  type ContactInfo,
} from '@/src/data/catalog';

interface ContactsViewProps {
  contact: ContactInfo;
  markets: string[];
  saveStatus: string;
  onChangeContact: (next: ContactInfo) => void;
  onExportContactHtml: () => void;
}

export function ContactsView({
  contact,
  markets,
  saveStatus,
  onChangeContact,
  onExportContactHtml,
}: ContactsViewProps) {
  const [bannerError, setBannerError] = useState(false);

  const marketsLabel = markets.map(getCountryName).join(', ');
  const links = buildContactLinks(contact, '', marketsLabel);
  const hasContact = Boolean(links.whatsapp || links.email);
  const portfolioUrl = sanitizeHttpUrl(contact.portfolio);
  const initials = (contact.brand.trim().slice(0, 2) || 'GP').toUpperCase();

  const phoneInvalid = Boolean(contact.phone && !normalizePhone(contact.phone));
  const emailInvalid = Boolean(contact.email && !isValidEmail(contact.email));
  const portfolioInvalid = Boolean(contact.portfolio && !portfolioUrl);

  return (
    <div className="space-y-8">
      <div className="max-w-2xl space-y-2">
        <p className="text-sm font-medium text-blue-700">Une conversation suffit pour commencer</p>
        <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight text-balance">
          Facilitez le premier contact.
        </h1>
        <p className="text-base text-slate-600">
          Un client en France, au Canada ou au Bénin doit pouvoir vous joindre simplement.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-5">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Vos coordonnées professionnelles
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              Les annonces utiliseront uniquement les informations que vous renseignez.
            </p>
          </div>

          <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-slate-700">Nom commercial</span>
              <input
                type="text"
                value={contact.brand}
                maxLength={100}
                onChange={(e) => onChangeContact({ ...contact, brand: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-slate-700">Pays de votre activité</span>
              <select
                value={contact.home}
                onChange={(e) => onChangeContact({ ...contact, home: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
              >
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.flag} {c.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-slate-700">WhatsApp professionnel</span>
              <input
                type="tel"
                value={contact.phone}
                onChange={(e) => onChangeContact({ ...contact, phone: e.target.value })}
                placeholder="+229 01 …"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 font-mono-tabular focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
              />
              <span className="block text-xs text-slate-500">
                Pour le Bénin : +229 suivi du numéro à 10 chiffres commençant par 01.
              </span>
              {phoneInvalid && (
                <span className="block text-xs font-medium text-amber-700">
                  Vérifiez le numéro et son indicatif international.
                </span>
              )}
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-slate-700">Adresse e-mail</span>
              <input
                type="email"
                value={contact.email}
                onChange={(e) => onChangeContact({ ...contact, email: e.target.value })}
                placeholder="Votre adresse e-mail professionnelle"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
              />
              {emailInvalid && (
                <span className="block text-xs font-medium text-amber-700">
                  Vérifiez l’adresse e-mail.
                </span>
              )}
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-slate-700">
                Portfolio ou site web <span className="font-normal text-slate-400">(facultatif)</span>
              </span>
              <input
                type="url"
                value={contact.portfolio}
                onChange={(e) => onChangeContact({ ...contact, portfolio: e.target.value })}
                placeholder="https://…"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
              />
              {portfolioInvalid && (
                <span className="block text-xs font-medium text-amber-700">
                  Indiquez une adresse http:// ou https:// valide.
                </span>
              )}
            </label>
          </div>

          <p className="pt-3 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{saveStatus}. Aucun prospect n’est contacté depuis cet écran.</span>
          </p>
        </section>

        <aside className="lg:col-span-5 space-y-5">
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="relative h-32 bg-slate-900 overflow-hidden">
              {!bannerError ? (
                <img
                  src="/src/assets/images/contact_banner_abstract_1796308151397.jpg"
                  alt="Architecture de studio lumineux GLORY Pub"
                  referrerPolicy="no-referrer"
                  onError={() => setBannerError(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-br from-blue-900 via-slate-800 to-slate-900" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-900/20 to-transparent" />
              <p className="absolute bottom-3 left-5 text-xs font-medium text-white/90">
                Votre premier lien avec le client
              </p>
            </div>

            <div className="p-6 -mt-8 relative">
              <div className="w-14 h-14 rounded-xl bg-blue-700 text-white font-display font-bold text-lg flex items-center justify-center border-4 border-white mb-3">
                {initials}
              </div>

              <h2 className="text-lg font-semibold text-slate-900">
                {contact.brand || 'Votre entreprise'}
              </h2>
              <p className="flex items-center gap-1.5 text-xs text-slate-500 mt-1 mb-5">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>{getCountryName(contact.home)} · Disponible à distance</span>
              </p>

              <div className="space-y-2.5">
                {links.whatsapp ? (
                  <a
                    href={links.whatsapp}
                    target="_blank"
                    rel="noreferrer"
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 whitespace-nowrap"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span>Me contacter sur WhatsApp</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-400 text-sm font-medium cursor-not-allowed whitespace-nowrap"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span>WhatsApp à renseigner</span>
                  </button>
                )}

                {links.email ? (
                  <a
                    href={links.email}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Mail className="w-4 h-4 shrink-0" />
                    <span>M’écrire par e-mail</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-400 text-sm font-medium cursor-not-allowed whitespace-nowrap"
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
              </div>
            </div>
          </section>

          <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-start gap-3">
            <MessageCircle className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-600 leading-relaxed">
              <strong className="block text-sm font-semibold text-slate-900 mb-0.5">
                Un lien, une vraie conversation.
              </strong>
              Les boutons ouvrent WhatsApp ou un brouillon d’e-mail. Ils n’envoient aucun message automatiquement.
            </div>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              disabled={!hasContact}
              onClick={onExportContactHtml}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>Exporter ma fiche contact</span>
            </button>
            <p className="text-xs text-slate-500 leading-relaxed">
              La fiche HTML doit être hébergée pour obtenir un lien public. Cet espace de travail reste privé.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
