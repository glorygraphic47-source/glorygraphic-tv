import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '@/src/hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Hide once already running in standalone installed mode
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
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
        className="flex items-center gap-1.5 min-h-10 px-3 rounded-lg bg-[#111722] hover:bg-white/10 border border-cyan-400/40 text-cyan-300 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-cyan-400"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline">Installer l’app</span>
        <span className="sm:hidden">Installer</span>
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

            {isIOS ? (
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
                  Vous pouvez installer GloryGraphic TV comme une vraie application sans passer par un store :
                </p>
                <ul className="space-y-2 text-xs sm:text-sm text-slate-200">
                  <li className="bg-[#0A0E14] border border-white/10 rounded-lg p-2.5">
                    <strong className="text-cyan-300">Android (Chrome) :</strong> touchez les <strong>3 points ⋮</strong> en haut à droite → <strong>Installer l’application</strong> (ou <em>Ajouter à l’écran d’accueil</em>).
                  </li>
                  <li className="bg-[#0A0E14] border border-white/10 rounded-lg p-2.5">
                    <strong className="text-cyan-300">iPhone / iPad (Safari) :</strong> touchez <strong>Partager</strong> → <strong>Sur l’écran d’accueil</strong>.
                  </li>
                  <li className="bg-[#0A0E14] border border-white/10 rounded-lg p-2.5">
                    <strong className="text-cyan-300">PC / Mac (Chrome ou Edge) :</strong> cliquez sur l’icône <strong>Installer</strong> à droite dans la barre d’adresse.
                  </li>
                </ul>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 w-full min-h-10 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] text-xs font-bold transition-colors"
            >
              Compris
            </button>
          </div>
        </div>
      )}
    </>
  );
};
