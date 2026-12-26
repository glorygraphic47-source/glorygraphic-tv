import { useState } from 'react';
import { Download, Monitor, Share, Smartphone, Tv } from 'lucide-react';
import { Modal } from '@/src/components/Modal';
import { usePWAInstall } from '@/src/hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) {
        setShowGuide(true);
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className="min-h-10 px-3 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] text-xs font-extrabold transition whitespace-nowrap shrink-0 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
        title="Ajouter l’icône GloryGraphic TV sur votre écran d’accueil"
      >
        <span className="flex items-center gap-1.5">
          <Download className="w-4 h-4 shrink-0" strokeWidth={2.4} />
          <span>{isInstallable ? 'Installer l’app' : 'Icône d’accueil'}</span>
        </span>
      </button>

      <Modal
        open={showGuide}
        onClose={() => setShowGuide(false)}
        title="Ajouter GloryGraphic TV sur l’écran d’accueil"
        subtitle="Accédez à l’application en un clic comme une vraie application, sans retaper le lien"
        maxWidth="max-w-lg"
      >
        <div className="space-y-3 text-xs sm:text-sm text-slate-200">
          {isInIframe && (
            <div className="rounded-xl bg-amber-950/40 border border-amber-500/40 p-3 text-xs text-amber-200">
              Ouvrez votre site directement dans Chrome, Edge ou Safari (pas dans une fenêtre d’aperçu) pour ajouter l’icône sur l’écran d’accueil.
            </div>
          )}

          {isIOS ? (
            <div className="rounded-xl bg-[#0A0E14] border border-cyan-400/40 p-4 space-y-2">
              <p className="font-bold text-white flex items-center gap-2">
                <Share className="w-4 h-4 text-cyan-400 shrink-0" strokeWidth={2.2} />
                <span>Sur iPhone / iPad (Safari)</span>
              </p>
              <ol className="list-decimal list-inside space-y-1 text-xs text-slate-300">
                <li>
                  Appuyez sur le bouton <strong>Partager</strong> (icône carré avec flèche vers le haut) dans Safari.
                </li>
                <li>
                  Faites défiler vers le bas et touchez <strong>« Sur l’écran d’accueil »</strong>.
                </li>
                <li>
                  Appuyez sur <strong>Ajouter</strong> : l’icône <strong>GloryTV</strong> apparaît sur votre écran.
                </li>
              </ol>
            </div>
          ) : (
            <div className="rounded-xl bg-[#0A0E14] border border-cyan-400/40 p-4 space-y-2">
              <p className="font-bold text-white flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-cyan-400 shrink-0" strokeWidth={2.2} />
                <span>Sur Téléphone Android (Chrome / Samsung / Opera)</span>
              </p>
              <ol className="list-decimal list-inside space-y-1 text-xs text-slate-300">
                <li>
                  Touchez le menu <strong>⋮</strong> (ou <strong>≡</strong>) en haut à droite de votre navigateur.
                </li>
                <li>
                  Choisissez <strong>« Ajouter à l’écran d’accueil »</strong> ou <strong>« Installer l’application »</strong>.
                </li>
                <li>
                  Validez : l’icône <strong>GloryTV</strong> se place directement sur votre écran d’accueil.
                </li>
              </ol>
            </div>
          )}

          <div className="rounded-xl bg-[#0A0E14] border border-white/10 p-4 space-y-2">
            <p className="font-bold text-white flex items-center gap-2">
              <Tv className="w-4 h-4 text-emerald-400 shrink-0" strokeWidth={2.2} />
              <span>Sur Smart TV</span>
            </p>
            <p className="text-xs text-slate-300">
              Dans le navigateur de votre télé, ouvrez le menu (ou l’icône étoile/signet) et sélectionnez{' '}
              <strong>« Ajouter aux favoris »</strong> ou <strong>« Épingler à l’écran d’accueil »</strong> pour l’ouvrir d’un seul clic avec la télécommande.
            </p>
          </div>

          <div className="rounded-xl bg-[#0A0E14] border border-white/10 p-4 space-y-2">
            <p className="font-bold text-white flex items-center gap-2">
              <Monitor className="w-4 h-4 text-violet-400 shrink-0" strokeWidth={2.2} />
              <span>Sur Ordinateur (Chrome / Edge)</span>
            </p>
            <p className="text-xs text-slate-300">
              Cliquez sur l’icône d’installation à droite dans la barre d’adresse, ou ouvrez le menu <strong>⋮</strong> →{' '}
              <strong>« Installer GloryGraphic TV »</strong>.
            </p>
          </div>
        </div>
      </Modal>
    </>
  );
}
