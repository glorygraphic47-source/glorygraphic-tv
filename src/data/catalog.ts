export type RegionFilter = 'Tous' | 'Afrique' | 'Europe' | 'Amériques';

export interface CountryMarket {
  code: string;
  name: string;
  region: Exclude<RegionFilter, 'Tous'>;
  lang: string;
  flag: string;
}

export type ContactPolicy = 'direct' | 'unknown' | 'restricted';

export interface ChannelItem {
  id: string;
  name: string;
  url: string;
  countries: string[];
  kind: string;
  langs: string[];
  topics: string[];
  contact: ContactPolicy;
  contactNote: string;
  cost: string;
  account: string;
  method: string;
  automation: string;
  notes: string;
  source: string;
  sourceLabel: string;
  checkedAt: string;
  color: string;
  mark: string;
}

export interface ActivityOption {
  value: string;
  label: string;
}

export interface ContactInfo {
  brand: string;
  email: string;
  phone: string;
  home: string;
  portfolio: string;
}

export interface CampaignDraft {
  id: string;
  title: string;
  body: string;
  countries: string[];
  platforms: string[];
  at: string;
}

export interface ChannelAccessCheck {
  state: 'accessible' | 'review';
  statusCode?: number;
  at: string;
  message: string;
}

export interface WorkspaceState {
  contact: ContactInfo;
  campaigns: CampaignDraft[];
  markets: string[];
}

export const COUNTRIES: CountryMarket[] = [
  { code: 'BJ', name: 'Bénin', region: 'Afrique', lang: 'fr', flag: '🇧🇯' },
  { code: 'CI', name: 'Côte d’Ivoire', region: 'Afrique', lang: 'fr', flag: '🇨🇮' },
  { code: 'SN', name: 'Sénégal', region: 'Afrique', lang: 'fr', flag: '🇸🇳' },
  { code: 'TG', name: 'Togo', region: 'Afrique', lang: 'fr', flag: '🇹🇬' },
  { code: 'CM', name: 'Cameroun', region: 'Afrique', lang: 'fr', flag: '🇨🇲' },
  { code: 'MA', name: 'Maroc', region: 'Afrique', lang: 'fr', flag: '🇲🇦' },
  { code: 'ZA', name: 'Afrique du Sud', region: 'Afrique', lang: 'en', flag: '🇿🇦' },
  { code: 'FR', name: 'France', region: 'Europe', lang: 'fr', flag: '🇫🇷' },
  { code: 'BE', name: 'Belgique', region: 'Europe', lang: 'fr', flag: '🇧🇪' },
  { code: 'CH', name: 'Suisse', region: 'Europe', lang: 'fr', flag: '🇨🇭' },
  { code: 'DE', name: 'Allemagne', region: 'Europe', lang: 'de', flag: '🇩🇪' },
  { code: 'GB', name: 'Royaume-Uni', region: 'Europe', lang: 'en', flag: '🇬🇧' },
  { code: 'ES', name: 'Espagne', region: 'Europe', lang: 'es', flag: '🇪🇸' },
  { code: 'PT', name: 'Portugal', region: 'Europe', lang: 'pt', flag: '🇵🇹' },
  { code: 'IT', name: 'Italie', region: 'Europe', lang: 'it', flag: '🇮🇹' },
  { code: 'US', name: 'États-Unis', region: 'Amériques', lang: 'en', flag: '🇺🇸' },
  { code: 'CA', name: 'Canada', region: 'Amériques', lang: 'fr', flag: '🇨🇦' },
  { code: 'BR', name: 'Brésil', region: 'Amériques', lang: 'pt', flag: '🇧🇷' },
];

export const ACTIVITIES: ActivityOption[] = [
  { value: 'graphisme', label: 'Graphisme et design' },
  { value: 'marketing', label: 'Communication et marketing' },
  { value: 'formation', label: 'Formation et conseil' },
  { value: 'commerce', label: 'Commerce et produits' },
  { value: 'restauration', label: 'Restauration' },
  { value: 'immobilier', label: 'Immobilier' },
  { value: 'autre', label: 'Autre activité' },
];

const goAfrica = (code: string, countryInFrench: string): ChannelItem => ({
  id: `gao-${code.toLowerCase()}`,
  name: 'Go Africa Online',
  url: `https://www.goafricaonline.com/${code.toLowerCase()}`,
  countries: [code],
  kind: 'Annuaire professionnel',
  langs: ['fr'],
  topics: ['all'],
  contact: 'unknown',
  contactNote: 'Champs téléphone et contact à confirmer pour la formule et le profil choisis.',
  cost: 'Inscription gratuite ; options à vérifier',
  account: 'Compte professionnel requis',
  method: 'Profil d’entreprise',
  automation: 'Intégration non connectée',
  notes: `Répertoire d’entreprises pour ${countryInFrench}. L’inscription d’une société est proposée ; vérifier son éligibilité et ses coordonnées visibles.`,
  source: 'https://www.goafricaonline.com/inscription',
  sourceLabel: 'Inscription officielle',
  checkedAt: '2026-12-03',
  color: '#D97706',
  mark: 'GA',
});

export const CHANNELS: ChannelItem[] = [
  goAfrica('BJ', 'le Bénin'),
  goAfrica('CI', 'la Côte d’Ivoire'),
  goAfrica('SN', 'le Sénégal'),
  goAfrica('TG', 'le Togo'),
  {
    id: 'leboncoin',
    name: 'leboncoin',
    url: 'https://www.leboncoin.fr/',
    countries: ['FR'],
    kind: 'Site d’annonces',
    langs: ['fr'],
    topics: ['all'],
    contact: 'unknown',
    contactNote: 'Coordonnées et accès depuis le Bénin à vérifier selon la catégorie.',
    cost: 'Selon catégorie et offre professionnelle',
    account: 'Compte et éligibilité à vérifier',
    method: 'Annonce de services',
    automation: 'Offre professionnelle adaptée nécessaire',
    notes: 'Le centre d’aide réserve la diffusion automatique aux offres professionnelles adaptées. Vérifier les critères locaux avant de choisir cette destination.',
    source: 'https://assistance.leboncoin.info/hc/fr/articles/360000033519-Comment-diffuser-automatiquement-mes-annonces-sur-leboncoin',
    sourceLabel: 'Aide à la diffusion automatique',
    checkedAt: '2026-12-03',
    color: '#EA580C',
    mark: 'lbc',
  },
  {
    id: 'craigslist',
    name: 'craigslist',
    url: 'https://www.craigslist.org/',
    countries: ['US', 'CA'],
    kind: 'Site d’annonces',
    langs: ['en'],
    topics: ['all'],
    contact: 'unknown',
    contactNote: 'Réponse et coordonnées à vérifier selon la ville et le formulaire.',
    cost: 'Dépôt de services payant aux États-Unis et au Canada',
    account: 'Ville, catégorie et compte à vérifier',
    method: 'Annonce de services locale',
    automation: 'Autorisation d’automatisation à vérifier',
    notes: 'Choisir une ville et vérifier l’admissibilité du service à distance. La source officielle précise que la catégorie Services est payante ; aucun dépôt ni paiement n’est lancé ici.',
    source: 'https://www.craigslist.org/about/help/posting_fees',
    sourceLabel: 'Tarifs officiels par catégorie',
    checkedAt: '2026-12-03',
    color: '#6D28D9',
    mark: 'cl',
  },
  {
    id: 'kijiji',
    name: 'Kijiji',
    url: 'https://www.kijiji.ca/',
    countries: ['CA'],
    kind: 'Site d’annonces',
    langs: ['fr', 'en'],
    topics: ['all'],
    contact: 'unknown',
    contactNote: 'Coordonnées de contact à vérifier au dépôt.',
    cost: 'Selon catégorie et formule',
    account: 'Compte et localisation à vérifier',
    method: 'Annonce de services',
    automation: 'Intégration non connectée',
    notes: 'Le parcours officiel comprend la catégorie, les photos, la localisation et les coordonnées. La publication et l’éligibilité d’une activité béninoise restent à vérifier.',
    source: 'https://community.kijiji.ca/t/how-to-post-an-ad-on-kijiji/248',
    sourceLabel: 'Guide de dépôt officiel',
    checkedAt: '2026-12-03',
    color: '#7E22CE',
    mark: 'K',
  },
  {
    id: 'malt',
    name: 'Malt',
    url: 'https://www.malt.fr/',
    countries: ['FR', 'BE', 'CH', 'DE', 'ES', 'GB'],
    kind: 'Plateforme freelance',
    langs: ['fr', 'en'],
    topics: ['graphisme', 'marketing', 'formation'],
    contact: 'restricted',
    contactNote: 'Prise de contact via la messagerie Malt ; contact externe non validé.',
    cost: 'Conditions et frais à vérifier',
    account: 'Activité enregistrée et pays admissible',
    method: 'Profil freelance',
    automation: 'Intégration non connectée',
    notes: 'Les clients contactent les freelances via leur profil. L’admissibilité dépend du pays d’immatriculation et de la forme juridique ; le Bénin doit être vérifié.',
    source: 'https://help.malt.com/hc/fr/articles/29511599491090-S-inscrire-sur-Malt-depuis-l-%C3%A9tranger-quels-pays',
    sourceLabel: 'Éligibilité internationale officielle',
    checkedAt: '2026-12-03',
    color: '#E11D48',
    mark: 'm',
  },
  {
    id: 'fiverr',
    name: 'Fiverr',
    url: 'https://www.fiverr.com/',
    countries: ['ALL'],
    kind: 'Plateforme freelance',
    langs: ['en', 'fr'],
    topics: ['graphisme', 'marketing', 'formation'],
    contact: 'restricted',
    contactNote: 'Contact externe restreint : ne pas ajouter WhatsApp ou e-mail pour déplacer la relation hors plateforme.',
    cost: 'Conditions et frais à vérifier',
    account: 'Compte freelance soumis à validation',
    method: 'Offre de service',
    automation: 'Intégration non connectée',
    notes: 'Cette destination convient à un profil de services, mais ne répond pas au besoin de contact direct hors plateforme. Les règles officielles encadrent le partage de coordonnées.',
    source: 'https://help.fiverr.com/hc/en-us/articles/37554441398929-Our-Community-Standards',
    sourceLabel: 'Règles officielles de contact',
    checkedAt: '2026-12-03',
    color: '#059669',
    mark: 'fi',
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    url: 'https://www.linkedin.com/',
    countries: ['ALL'],
    kind: 'Réseau professionnel',
    langs: ['fr', 'en'],
    topics: ['all'],
    contact: 'unknown',
    contactNote: 'Vérifier les coordonnées autorisées dans le format et l’espace choisis.',
    cost: 'Publication et publicité : conditions distinctes',
    account: 'Profil ou page administrée par vous',
    method: 'Publication sur votre profil ou page',
    automation: 'Compte et intégration officielle à connecter',
    notes: 'Destination à étudier pour les prestations B2B. L’autorisation de publication, les liens et les commentaires dépendent du compte et du contexte ; aucun commentaire tiers automatique n’est activé.',
    source: 'https://www.linkedin.com/legal/user-agreement',
    sourceLabel: 'Conditions officielles',
    checkedAt: '2026-12-03',
    color: '#0A66C2',
    mark: 'in',
  },
  {
    id: 'facebook',
    name: 'Facebook',
    url: 'https://www.facebook.com/',
    countries: ['ALL'],
    kind: 'Réseau social',
    langs: ['fr', 'en'],
    topics: ['all'],
    contact: 'unknown',
    contactNote: 'Liens WhatsApp et e-mail à vérifier selon page, publication ou groupe.',
    cost: 'Publication et publicité : conditions distinctes',
    account: 'Page administrée ou espace autorisé',
    method: 'Publication sur votre page',
    automation: 'Compte et intégration officielle à connecter',
    notes: 'Privilégier votre propre page ou les espaces qui acceptent les annonces. Une zone de commentaires ouverte ne vaut pas une autorisation de promotion.',
    source: 'https://www.facebook.com/legal/terms',
    sourceLabel: 'Conditions officielles',
    checkedAt: '2026-12-03',
    color: '#1877F2',
    mark: 'f',
  },
];

export const DEFAULT_CONTACT: ContactInfo = {
  brand: 'GLORY GRAPHIC',
  email: '',
  phone: '',
  home: 'BJ',
  portfolio: '',
};

export const DEFAULT_WORKSPACE: WorkspaceState = {
  contact: DEFAULT_CONTACT,
  campaigns: [],
  markets: ['FR', 'CA', 'BJ'],
};

export function normalizePhone(raw: string): string | null {
  const digits = raw.trim().replace(/^00/, '').replace(/[\s()+.\-]/g, '');
  if (!/^\d{8,15}$/.test(digits)) return null;
  if (digits.startsWith('0')) return null;
  if (digits.startsWith('229') && !/^22901\d{8}$/.test(digits)) return null;
  return digits;
}

export function isValidEmail(raw: string): boolean {
  const trimmed = raw.trim();
  return /^[^\s@\r\n]+@[^\s@\r\n]+\.[^\s@\r\n]+$/.test(trimmed) && trimmed.length < 255;
}

export function sanitizeHttpUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (!['https:', 'http:'].includes(parsed.protocol)) return null;
    if (parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function buildContactLinks(contact: ContactInfo, campaignTitle: string, marketsLabel: string) {
  const normalizedPhone = normalizePhone(contact.phone);
  const message = `Bonjour ${contact.brand || 'GLORY GRAPHIC'}, je vous contacte depuis votre annonce « ${campaignTitle || 'vos services'} » (${marketsLabel}). Voici mon besoin : `;
  return {
    whatsapp: normalizedPhone ? `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(message)}` : null,
    email: isValidEmail(contact.email)
      ? `mailto:${contact.email.trim()}?subject=${encodeURIComponent(`Demande — ${campaignTitle || contact.brand}`)}&body=${encodeURIComponent(message)}`
      : null,
  };
}

export function getCountryName(code: string): string {
  return COUNTRIES.find((c) => c.code === code)?.name ?? code;
}

export function getCountryFlag(code: string): string {
  return COUNTRIES.find((c) => c.code === code)?.flag ?? '🌐';
}

export function matchesMarkets(channel: ChannelItem, markets: string[]): boolean {
  if (!markets.length) return true;
  return channel.countries.includes('ALL') || channel.countries.some((c) => markets.includes(c));
}

export function scoreChannel(
  channel: ChannelItem,
  activity: string,
  markets: string[],
  preferDirectContact: boolean
) {
  const topic = channel.topics.includes('all') || channel.topics.includes(activity) ? 40 : 10;
  const contact =
    channel.contact === 'direct'
      ? 30
      : channel.contact === 'unknown'
        ? 15
        : preferDirectContact
          ? 0
          : 10;
  const country = channel.countries.some((c) => markets.includes(c)) ? 20 : 10;
  const setup = 5;
  return {
    total: topic + contact + country + setup,
    topic,
    contact,
    country,
    setup,
  };
}

export function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('fr-FR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function validateWorkspaceState(input: unknown): WorkspaceState {
  if (!input || typeof input !== 'object') {
    throw new Error('Données invalides.');
  }
  const obj = input as Record<string, unknown>;
  const contactRaw = obj.contact as Record<string, unknown> | undefined;
  if (!contactRaw || typeof contactRaw !== 'object') {
    throw new Error('Coordonnées invalides.');
  }

  const brand = typeof contactRaw.brand === 'string' ? contactRaw.brand : '';
  const email = typeof contactRaw.email === 'string' ? contactRaw.email : '';
  const phone = typeof contactRaw.phone === 'string' ? contactRaw.phone : '';
  const portfolio = typeof contactRaw.portfolio === 'string' ? contactRaw.portfolio : '';
  const home = typeof contactRaw.home === 'string' ? contactRaw.home : 'BJ';

  if (brand.length > 100 || email.length > 254 || phone.length > 40 || portfolio.length > 1000) {
    throw new Error('Coordonnées trop longues.');
  }
  if (email && !isValidEmail(email)) {
    throw new Error('Adresse e-mail invalide.');
  }
  if (phone && !normalizePhone(phone)) {
    throw new Error('Numéro WhatsApp invalide.');
  }
  if (portfolio && !sanitizeHttpUrl(portfolio)) {
    throw new Error('Adresse de portfolio invalide.');
  }
  if (!COUNTRIES.some((c) => c.code === home)) {
    throw new Error('Pays invalide.');
  }

  const marketsRaw = Array.isArray(obj.markets) ? obj.markets : ['FR', 'CA', 'BJ'];
  const markets = marketsRaw.filter(
    (code): code is string => typeof code === 'string' && COUNTRIES.some((c) => c.code === code)
  );
  if (!markets.length || markets.length > 18) {
    throw new Error('Marchés invalides.');
  }

  const campaignsRaw = Array.isArray(obj.campaigns) ? obj.campaigns : [];
  if (campaignsRaw.length > 30) {
    throw new Error('Nombre de campagnes invalide.');
  }

  const campaigns: CampaignDraft[] = campaignsRaw.map((c) => {
    if (!c || typeof c !== 'object') throw new Error('Campagne invalide.');
    const item = c as Record<string, unknown>;
    if (
      typeof item.id !== 'string' ||
      item.id.length > 100 ||
      typeof item.title !== 'string' ||
      item.title.length > 120 ||
      typeof item.body !== 'string' ||
      item.body.length > 5000 ||
      typeof item.at !== 'string' ||
      !Number.isFinite(Date.parse(item.at))
    ) {
      throw new Error('Campagne invalide.');
    }
    const cCountries = Array.isArray(item.countries)
      ? item.countries.filter(
          (code): code is string =>
            typeof code === 'string' && COUNTRIES.some((m) => m.code === code)
        )
      : [];
    const cPlatforms = Array.isArray(item.platforms)
      ? item.platforms.filter(
          (pid): pid is string => typeof pid === 'string' && CHANNELS.some((ch) => ch.id === pid)
        )
      : [];
    return {
      id: item.id,
      title: item.title,
      body: item.body,
      at: item.at,
      countries: cCountries,
      platforms: cPlatforms,
    };
  });

  return {
    contact: { brand, email, phone, home, portfolio },
    campaigns,
    markets,
  };
}
