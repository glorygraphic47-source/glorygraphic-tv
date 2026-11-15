import { useState } from 'react';
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Monitor,
  Smartphone,
  Tv,
} from 'lucide-react';

interface SmartTVGuidePageProps {
  onBack: () => void;
}

type TvBrandFilter = 'all' | 'android' | 'fire' | 'samsung' | 'lg';

interface TvGuideSection {
  id: Exclude<TvBrandFilter, 'all'>;
  brandTitle: string;
  browserName: string;
  compatibleModels: string;
  menuLabel: string;
  actionLabel: string;
  steps: string[];
  remoteTip: string;
}

const APP_URL = 'https://glorygraphic-tv.vercel.app';

const TV_GUIDES: TvGuideSection[] = [
  {
    id: 'android',
    brandTitle: '01. Android TV & Google TV (Chrome / TV Bro)',
    browserName: 'Google Chrome ou navigateur TV Bro',
    compatibleModels: 'Sony Bravia, TCL, Philips, Xiaomi TV, Hisense Android, Chromecast Google TV, Nvidia Shield',
    menuLabel: 'Bouton ⋮ (3 points en haut à droite) ou touche Menu',
    actionLabel: 'Ajouter à l’écran d’accueil / Installer l’application',
    steps: [
      'Ouvrez Google Chrome sur votre téléviseur. Si Chrome n’est pas préinstallé, téléchargez gratuitement « TV Bro » depuis le Google Play Store de votre TV.',
      'Dans la barre d’adresse en haut de l’écran, tapez exactement glorygraphic-tv.vercel.app puis validez avec la touche OK de la télécommande.',
      'Patientez 2 à 3 secondes que la page complète de GloryGraphic TV s’affiche avec le logo.',
      'Déplacez le curseur sur le bouton Menu (les 3 points verticaux ⋮ en haut à droite dans Chrome, ou le bouton Menu sur TV Bro).',
      'Sélectionnez « Ajouter à l’écran d’accueil » (ou « Installer l’application » si Chrome vous le propose directement).',
      'Laissez le nom « GloryGraphic TV » puis cliquez sur « Ajouter » ou « Installer » pour confirmer.',
      'Revenez sur l’écran d’accueil de la TV : l’icône GloryGraphic TV apparaît désormais comme une vraie application.',
    ],
    remoteTip:
      'Si l’icône n’est pas visible sur la première ligne de Google TV, descendez dans « Vos applications → Voir tout » ou épinglez-la en haut avec un appui long sur le bouton OK de la télécommande.',
  },
  {
    id: 'fire',
    brandTitle: '02. Amazon Fire TV & Fire TV Stick (Amazon Silk)',
    browserName: 'Navigateur Internet Amazon Silk',
    compatibleModels: 'Fire TV Stick (Lite, HD, 4K, 4K Max), Fire TV Cube, téléviseurs Fire TV intégrés',
    menuLabel: 'Touche ☰ (3 barres horizontales sur la télécommande Fire TV)',
    actionLabel: 'Ajouter aux favoris / Raccourci d’accueil Silk',
    steps: [
      'Depuis l’écran d’accueil Fire TV, ouvrez l’application « Internet » (Amazon Silk, icône bleue avec un globe). Si vous ne l’avez pas, recherchez « Silk Browser » dans l’Appstore Amazon (gratuit).',
      'Sélectionnez « Saisir une URL » tout en haut, tapez glorygraphic-tv.vercel.app avec le clavier à l’écran et appuyez sur la touche Lecture/Pause (▶⏸) ou sur « Aller ».',
      'Une fois GloryGraphic TV affiché à l’écran, appuyez sur la touche Menu (☰) de votre télécommande Fire TV.',
      'Choisissez « Ajouter un signet » puis sélectionnez « Enregistrer » (ou « Ajouter à la page d’accueil » selon la version de Fire OS).',
      'Pour simuler une application native sans barres d’adresse, ouvrez les paramètres de Silk (icône engrenage dans le menu ☰) et activez « Masquer la barre de navigation lors du défilement » ainsi que le mode plein écran vidéo.',
    ],
    remoteTip:
      'Dans Amazon Silk, gardez GloryGraphic TV en premier raccourci sur la page d’accueil du navigateur : un seul clic sur l’icône « Internet » puis « OK » ouvre vos chaînes en moins de 2 secondes.',
  },
  {
    id: 'samsung',
    brandTitle: '03. Samsung Smart TV — Tizen OS (Internet TV)',
    browserName: 'Samsung Internet TV',
    compatibleModels: 'Téléviseurs Samsung Smart TV (Tizen, séries Crystal UHD, QLED, Neo QLED, OLED)',
    menuLabel: 'Icône ⋮ (Options) ou icône ★ en haut à droite',
    actionLabel: 'Ajouter à l’écran d’accueil / Épingler au Smart Hub',
    steps: [
      'Appuyez sur le bouton Maison (Home) de votre télécommande Samsung, puis ouvrez le navigateur « Internet ».',
      'Placez le curseur sur la barre d’adresse en haut de l’écran, saisissez glorygraphic-tv.vercel.app et appuyez sur OK.',
      'Une fois la page chargée, montez le curseur tout en haut à droite pour ouvrir le menu du navigateur (icône ⋮ ou ☆).',
      'Sélectionnez « Ajouter à l’écran d’accueil » (sur certains modèles Tizen : « Ajouter aux favoris » puis cochez « Afficher sur le Smart Hub »).',
      'Validez sur « Ajouter » : le raccourci avec le logo GloryGraphic TV se place directement dans le bandeau d’applications en bas de votre téléviseur.',
    ],
    remoteTip:
      'Sur les télécommandes Samsung récentes (sans pavé numérique), utilisez le bouton Lecture d’un lecteur vidéo puis cliquez sur « Plein écran » pour masquer complètement la barre du navigateur pendant un match.',
  },
  {
    id: 'lg',
    brandTitle: '04. LG Smart TV — webOS (Navigateur Web LG)',
    browserName: 'Navigateur Web LG webOS',
    compatibleModels: 'Téléviseurs LG OLED, QNED, NanoCell et UHD sous webOS',
    menuLabel: 'Bouton ☰ ou ⋮ en haut à droite du navigateur webOS',
    actionLabel: 'Ajouter au lanceur / Ajouter aux favoris',
    steps: [
      'Appuyez sur la touche Home (Maison) de la télécommande LG Magic Remote et lancez l’application « Navigateur Web ».',
      'Pointez la barre d’adresse, tapez glorygraphic-tv.vercel.app et appuyez sur la molette (OK).',
      'Attendez le chargement complet de GloryGraphic TV, puis cliquez sur le bouton Menu (☰ ou ⋮) en haut à droite de la fenêtre.',
      'Choisissez « Ajouter à l’écran d’accueil » ou « Ajouter au lanceur » selon votre version de webOS (sur webOS plus ancien, cliquez sur l’icône ★ pour l’ajouter en accès rapide).',
      'Confirmez le nom GloryGraphic TV : vous pourrez désormais ouvrir la plateforme d’un simple clic depuis votre barre de lancement rapide.',
    ],
    remoteTip:
      'La télécommande Magic Remote agit comme une souris à l’écran : pointez directement une chaîne puis appuyez sur la molette pour lancer la lecture en plein écran.',
  },
];

export function SmartTVGuidePage({ onBack }: SmartTVGuidePageProps) {
  const [brandFilter, setBrandFilter] = useState<TvBrandFilter>('all');
  const [copied, setCopied] = useState(false);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(APP_URL);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  const visibleGuides =
    brandFilter === 'all' ? TV_GUIDES : TV_GUIDES.filter((g) => g.id === brandFilter);

  return (
    <div className="space-y-10 pb-16">
      {/* Retour & En-tête éditorial */}
      <section className="space-y-5">
        <button
          type="button"
          onClick={onBack}
          className="min-h-10 inline-flex items-center gap-2 px-4 rounded-lg bg-[#111722] hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-4 h-4 text-cyan-400 shrink-0" />
          Retour aux chaînes & matchs
        </button>

        <div className="bg-[#111722] border border-white/10 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
            <div className="space-y-3 max-w-3xl">
              <p className="text-xs font-semibold text-cyan-300">
                Guide d’installation Smart TV · Android TV · Fire TV · Samsung · LG
              </p>
              <h1 className="text-2xl sm:text-4xl font-display font-bold text-white leading-tight text-balance">
                Installer GloryGraphic TV sur votre Smart TV comme une application native
              </h1>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                Pas besoin de fichier APK ni de clé USB : grâce à la technologie PWA intégrée,
                l’option <strong className="text-white">« Ajouter à l’écran d’accueil »</strong>{' '}
                de votre navigateur TV transforme le site en raccourci plein écran avec votre logo
                officiel, lançable directement à la télécommande.
              </p>
            </div>

            <div className="flex items-center gap-4 bg-[#0A0E14] border border-white/10 rounded-xl p-4 shrink-0">
              <img
                src="/pwa-192x192.png"
                alt="Icône GloryGraphic TV"
                className="w-14 h-14 rounded-xl object-cover bg-white border border-white/15 shrink-0"
              />
              <div className="min-w-0">
                <p className="text-sm font-bold text-white">GloryGraphic TV</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Icône native · Plein écran · Mises à jour auto
                </p>
              </div>
            </div>
          </div>

          {/* Barre d'adresse à saisir sur la TV */}
          <div className="pt-5 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <p className="text-xs font-semibold text-slate-400">
                Adresse exacte à taper dans le navigateur de votre télévision :
              </p>
              <p className="text-base sm:text-lg font-mono-tabular font-bold text-cyan-300 truncate">
                {APP_URL}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                className="min-h-10 inline-flex items-center gap-2 px-4 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] text-xs font-bold transition-colors whitespace-nowrap shrink-0"
              >
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copied ? 'Lien copié !' : 'Copier l’adresse'}
              </button>
              <a
                href={APP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-10 inline-flex items-center gap-2 px-4 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5 text-cyan-400" />
                Ouvrir le lien direct
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Prérequis rapides en 3 étapes */}
      <section aria-label="Avant de commencer" className="space-y-4">
        <h2 className="text-xl sm:text-2xl font-display font-bold text-white">
          Principe général en 3 étapes simples
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-2">
            <div className="flex items-center gap-2 text-cyan-300 text-xs font-bold">
              <Globe className="w-4 h-4 shrink-0" />
              <span>Étape 1 · Ouvrir le navigateur TV</span>
            </div>
            <p className="text-sm font-semibold text-white">
              Allez sur {APP_URL.replace('https://', '')}
            </p>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Vérifiez que votre Smart TV est connectée au Wi-Fi, ouvrez son navigateur internet et
              chargez complètement la page d’accueil.
            </p>
          </div>

          <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-2">
            <div className="flex items-center gap-2 text-cyan-300 text-xs font-bold">
              <BookmarkPlus className="w-4 h-4 shrink-0" />
              <span>Étape 2 · Ajouter à l’écran d’accueil</span>
            </div>
            <p className="text-sm font-semibold text-white">
              Menu du navigateur → Ajouter à l’écran
            </p>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Avec la télécommande, ouvrez le menu <strong className="text-slate-200">⋮</strong> ou{' '}
              <strong className="text-slate-200">☰</strong> du navigateur et choisissez{' '}
              <strong className="text-slate-200">Ajouter à l’écran d’accueil</strong>.
            </p>
          </div>

          <div className="bg-[#111722] border border-white/10 rounded-xl p-5 space-y-2">
            <div className="flex items-center gap-2 text-cyan-300 text-xs font-bold">
              <Tv className="w-4 h-4 shrink-0" />
              <span>Étape 3 · Lancer comme une app</span>
            </div>
            <p className="text-sm font-semibold text-white">
              Accès direct depuis l’accueil TV
            </p>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              L’icône GloryGraphic TV reste enregistrée sur votre télé. Cliquez sur{' '}
              <strong className="text-slate-200">Plein écran</strong> lors d’un match pour masquer
              les barres du navigateur.
            </p>
          </div>
        </div>
      </section>

      {/* Sélecteur de marque / navigateur TV */}
      <section aria-label="Tutoriels par Smart TV" className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h2 className="text-xl sm:text-2xl font-display font-bold text-white">
              Instructions détaillées selon votre téléviseur
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Choisissez votre système TV pour afficher uniquement les manipulations correspondantes.
            </p>
          </div>

          <div className="flex items-center bg-[#111722] border border-white/10 rounded-lg p-1 gap-1 overflow-x-auto max-w-full">
            {(
              [
                { id: 'all', label: 'Tous les modèles' },
                { id: 'android', label: 'Android / Google TV' },
                { id: 'fire', label: 'Fire TV (Silk)' },
                { id: 'samsung', label: 'Samsung Tizen' },
                { id: 'lg', label: 'LG webOS' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setBrandFilter(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  brandFilter === tab.id
                    ? 'bg-cyan-400 text-[#0A0E14]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {visibleGuides.map((guide) => (
            <article
              key={guide.id}
              className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-5"
            >
              <div className="space-y-1.5 pb-4 border-b border-white/10">
                <h3 className="text-lg font-display font-bold text-white">{guide.brandTitle}</h3>
                <p className="text-xs text-cyan-300 font-medium">
                  {guide.browserName} · {guide.compatibleModels}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-[#0A0E14] border border-white/10 rounded-lg p-3.5">
                <div>
                  <p className="text-slate-400">Où cliquer dans le navigateur :</p>
                  <p className="text-slate-100 font-semibold mt-0.5">{guide.menuLabel}</p>
                </div>
                <div>
                  <p className="text-slate-400">Option à sélectionner :</p>
                  <p className="text-emerald-300 font-semibold mt-0.5">{guide.actionLabel}</p>
                </div>
              </div>

              <ol className="space-y-2.5 text-xs sm:text-sm text-slate-200 list-decimal list-inside leading-relaxed">
                {guide.steps.map((step, idx) => (
                  <li key={idx} className="pl-1">
                    {step}
                  </li>
                ))}
              </ol>

              <div className="pt-3 border-t border-white/10 text-xs text-slate-300 leading-relaxed">
                <strong className="text-cyan-300">Astuce télécommande :</strong> {guide.remoteTip}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Dépannage & autres appareils */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-3">
          <h3 className="text-base font-display font-bold text-white flex items-center gap-2">
            <Monitor className="w-4 h-4 text-cyan-400 shrink-0" />
            Que faire si « Ajouter à l’écran d’accueil » n’apparaît pas ?
          </h3>
          <ul className="space-y-2 text-xs sm:text-sm text-slate-300 list-disc list-inside leading-relaxed">
            <li>
              Vérifiez que l’adresse commence bien par <strong className="text-white">https://</strong>{' '}
              (obligatoire pour l’installation PWA sur TV).
            </li>
            <li>
              Sur certaines télévisions anciennes dont le navigateur interne bloque les raccourcis
              d’accueil, utilisez <strong className="text-white">Ajouter aux favoris</strong> ou{' '}
              <strong className="text-white">Définir comme page d’accueil du navigateur</strong> :
              GloryGraphic TV s’ouvrira instantanément dès que vous lancerez le navigateur.
            </li>
            <li>
              Sur Android TV sans Google Chrome, installez{' '}
              <strong className="text-white">TV Bro</strong> depuis le Play Store de votre TV : il
              gère très bien la télécommande et les raccourcis d’écran d’accueil.
            </li>
          </ul>
        </div>

        <div className="bg-[#111722] border border-white/10 rounded-xl p-6 space-y-3">
          <h3 className="text-base font-display font-bold text-white flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-cyan-400 shrink-0" />
            Alternative rapide : Caster depuis votre téléphone vers la TV
          </h3>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            Si vous ne souhaitez pas taper d’adresse avec la télécommande de votre téléviseur :
          </p>
          <ol className="space-y-2 text-xs sm:text-sm text-slate-300 list-decimal list-inside leading-relaxed">
            <li>
              Installez GloryGraphic TV sur votre smartphone Android (Chrome →{' '}
              <strong className="text-white">Ajouter à l’écran d’accueil</strong>) ou iPhone
              (Safari → <strong className="text-white">Partager → Sur l’écran d’accueil</strong>).
            </li>
            <li>
              Ouvrez un match en direct, puis utilisez <strong className="text-white">Caster l’écran</strong>{' '}
              (Android) ou <strong className="text-white">Recopie de l’écran AirPlay</strong>{' '}
              (iPhone) vers votre Smart TV connectée au même réseau Wi-Fi.
            </li>
          </ol>
        </div>
      </section>
    </div>
  );
}
