import React, { useState } from 'react';
import { Download, ExternalLink, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '@/src/hooks/usePWAInstall';

interface PWAInstallButtonProps {
  onOpenSmartTVGuide?: () => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ onOpenSmartTVGuide }) => {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) setShowGuide(false);
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        aria-label="Installer l’application GloryGraphic TV"
        className="min-h-10 px-3 rounded-lg bg-[#111722] hover:bg-white/10 border border-cyan-400/40 text-cyan-300 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400"
      >
        <span className="flex items-center gap-1.5">
          <Download className="w-4 h-4 shrink-0" strokeWidth={2.2} />
          <span className="hidden sm:inline">Installer l’app</span>
          <span className="sm:hidden">Installer</span>
        </span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setShowGuide(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-title"
        >
          <div
            className="w-full max-w-md rounded-xl bg-[#111722] border border-white/15 p-5 shadow-2xl text-slate-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-cyan-400 shrink-0" />
                <h3 id="pwa-install-title" className="text-base font-bold text-white">
                  Installer GloryGraphic TV
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Fermer"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="mt-3 rounded-lg bg-amber-500/10 border border-amber-400/30 p-3 text-xs text-amber-100 space-y-2">
                <p className="font-semibold">
                  L’installation est bloquée dans cette fenêtre d’aperçu.
                </p>
                <p className="text-amber-200/90">
                  Ouvrez directement votre site dans un onglet normal de Chrome, Edge ou Safari pour l’installer :
                </p>
                <a
                  href="https://glorygraphic-tv.vercel.app"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-400 text-[#0A0E14] font-bold"
                >
                  Ouvrir glorygraphic-tv.vercel.app
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}

            {isInstallable ? (
              <div className="mt-3 space-y-3">
                <p className="text-xs sm:text-sm text-slate-300">
                  Votre navigateur est prêt à installer GloryGraphic TV avec votre logo.
                </p>
                <button
                  type="button"
                  onClick={() => void handleClick()}
                  className="w-full min-h-11 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[#0A0E14] text-sm font-bold transition-colors"
                >
                  Installer maintenant
                </button>
              </div>
            ) : isIOS ? (
              <div className="mt-3 space-y-2.5 text-sm text-slate-300">
                <p>Sur iPhone ou iPad (avec Safari) :</p>
                <ol className="list-decimal list-inside space-y-1.5 text-xs sm:text-sm text-slate-200">
                  <li>
                    Touchez le bouton <strong className="text-cyan-300 inline-flex items-center gap-1"><Share className="w-3.5 h-3.5" /> Partager</strong> en bas de Safari.
                  </li>
                  <li>
                    Descendez puis touchez <strong className="text-white">Sur l’écran d’accueil</strong>.
                  </li>
                  <li>
                    Touchez <strong className="text-cyan-300">Ajouter</strong> en haut à droite.
                  </li>
                </ol>
              </div>
            ) : (
              <div className="mt-3 space-y-2.5 text-sm text-slate-300">
                <p className="text-xs sm:text-sm">
                  Si la fenêtre d’installation ne s’est pas ouverte toute seule, voici comment l’installer en 2 clics depuis votre navigateur :
                </p>
                <ul className="space-y-2 text-xs sm:text-sm text-slate-200">
                  <li className="bg-[#0A0E14] border border-white/10 rounded-lg p-2.5">
                    <strong className="text-cyan-300">Sur Android (Chrome) :</strong> touchez les <strong>3 points ⋮</strong> en haut à droite → <strong>Ajouter à l’écran d’accueil</strong> → <strong>Installer</strong>.
                  </li>
                  <li className="bg-[#0A0E14] border border-white/10 rounded-lg p-2.5">
                    <strong className="text-cyan-300">Sur iPhone / iPad (Safari) :</strong> touchez <strong>Partager</strong> → <strong>Sur l’écran d’accueil</strong>.
                  </li>
                  <li className="bg-[#0A0E14] border border-white/10 rounded-lg p-2.5">
                    <strong className="text-cyan-300">Sur PC (Chrome ou Edge) :</strong> cliquez sur la petite icône <strong>Installer (écran avec flèche)</strong> tout à droite de la barre d’adresse, ou menu <strong>⋮ → Caster, enregistrer et partager → Installer la page en tant qu’application</strong>.
                  </li>
                </ul>
              </div>
            )}

            {onOpenSmartTVGuide && (
              <button
                type="button"
                onClick={() => {
                  setShowGuide(false);
                  onOpenSmartTVGuide();
                }}
                className="mt-3 w-full min-h-10 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-cyan-300 text-xs font-semibold transition-colors"
              >
                Voir le guide complet Smart TV (Chrome, Silk, Samsung, LG)
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-3 w-full min-h-10 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] text-xs font-bold transition-colors"
            >
              Compris
            </button>
          </div>
        </div>
      )}
    </>
  );
};
