import {
  BarChart3,
  Earth,
  Mail,
  MessageCircle,
  Radio,
  Search,
  ShieldCheck,
} from 'lucide-react';

export function ConnectionsView() {
  const capabilities = [
    {
      name: 'Comparaison des canaux',
      icon: BarChart3,
      ready: true,
      text: 'Répertoire documenté, sélection des pays, grille d’adéquation et comparaison de destinations.',
    },
    {
      name: 'Contacts WhatsApp et e-mail',
      icon: MessageCircle,
      ready: true,
      text: 'Liens de contact international, aperçu et export d’une fiche HTML.',
    },
    {
      name: 'Vérification d’accessibilité',
      icon: ShieldCheck,
      ready: true,
      text: 'Vérification HTTP en lecture seule des seules adresses du répertoire. Aucun trafic n’est inventé.',
    },
    {
      name: 'Recherche web étendue',
      icon: Search,
      ready: false,
      text: 'L’adaptateur Brave Search reste à connecter (clé serveur BRAVE_SEARCH_API_KEY). Sans connexion, le bouton signale son absence et ne crée aucun faux résultat.',
    },
    {
      name: 'Publication sur sites externes',
      icon: Radio,
      ready: false,
      text: 'Adaptateur, autorisations et compte à connecter pour chaque destination. Aucun robot de commentaires n’est activé.',
    },
    {
      name: 'Envoi de campagnes e-mail',
      icon: Mail,
      ready: false,
      text: 'Fournisseur d’envoi, contacts admissibles et désinscriptions à connecter. Les liens actuels ouvrent un brouillon.',
    },
  ];

  return (
    <div className="space-y-8">
      <div className="max-w-2xl space-y-2">
        <p className="text-sm font-medium text-blue-700">Un état clair, à chaque étape</p>
        <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight text-balance">
          Vos outils de diffusion.
        </h1>
        <p className="text-base text-slate-600">
          La préparation est disponible. Les connexions externes se configurent séparément.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {capabilities.map((item) => {
          const Icon = item.icon;
          return (
            <section
              key={item.name}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
            >
              <div className="flex items-center justify-between gap-3">
                <div
                  className={`w-10 h-10 rounded-lg flex items-center justify-center ${
                    item.ready
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <span
                  className={`text-xs font-medium ${
                    item.ready ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {item.ready ? 'Disponible' : 'À connecter'}
                </span>
              </div>
              <h2 className="text-base font-semibold text-slate-900">{item.name}</h2>
              <p className="text-sm text-slate-600 leading-relaxed">{item.text}</p>
            </section>
          );
        })}
      </div>

      <section className="bg-white border border-slate-200 rounded-2xl p-6 flex items-start gap-4">
        <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
          <Earth className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900">
            Le marché ciblé et votre pays d’activité sont distincts.
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Vous pouvez préparer une campagne pour la France avec vos coordonnées du Bénin. Cet outil ne simule ni adresse locale ni connexion VPN française.
          </p>
        </div>
      </section>
    </div>
  );
}
