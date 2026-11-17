import { useEffect, useState } from 'react';
import {
  ExternalLink,
  Maximize2,
  Minimize2,
  Play,
  Radio,
  Tv,
  X,
  ShieldCheck,
  RotateCcw
} from 'lucide-react';
import type { FamelackChannel } from '@/src/services/famelackApi';
import type { ChannelHealth, CollectedMatch } from '@/src/types/tv';
import { harvestMatchStreams, type HarvestedStream } from '@/src/services/streamHarvesterAgent';

interface LiveStreamModalProps {
  channel: FamelackChannel | null;
  match: CollectedMatch | null;
  sportsChannels: FamelackChannel[];
  allChannels: FamelackChannel[];
  channelHealth: Record<string, ChannelHealth>;
  countryName?: string;
  onSelectChannel: (channel: FamelackChannel) => void;
  onClose: () => void;
}

export function LiveStreamModal({
  channel,
  match,
  allChannels,
  onClose,
}: LiveStreamModalProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeStreamIndex, setActiveStreamIndex] = useState(0);
  const [harvestedStreams, setHarvestedStreams] = useState<HarvestedStream[]>([]);
  const [isDemoMode, setIsDemoMode] = useState(false);

  // Dès qu'un match est ouvert, l'Agent 3 moissonne automatiquement les 10 à 15 flux
  useEffect(() => {
    if (match) {
      const streams = harvestMatchStreams(match, allChannels);
      setHarvestedStreams(streams);
      setActiveStreamIndex(0);
      setIsDemoMode(false);
    } else if (channel) {
      setHarvestedStreams([]);
    }
  }, [match, channel, allChannels]);

  if (!channel && !match) return null;

  const currentStream = harvestedStreams[activeStreamIndex];
  
  // URL active à lire dans l'Iframe
  const activeVideoUrl = isDemoMode
    ? 'https://storage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4'
    : currentStream
    ? currentStream.streamUrl
    : channel?.huhuPlayUrl || channel?.sources?.streams?.[0] || 'about:blank';

  const modalTitle = match
    ? `${match.homeTeam} vs ${match.awayTeam}`
    : channel?.name || 'Diffusion Directe';

  const modalSubtitle = match
    ? `${match.league} · ${currentStream ? currentStream.provider : 'Direct'}`
    : channel?.groupLabel || 'Chaîne TV';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-2 sm:p-5"
      role="dialog"
      aria-modal="true"
    >
      <div className="relative w-full max-w-5xl bg-[#0c121e] border border-white/15 rounded-2xl overflow-hidden flex flex-col shadow-2xl">
        
        {/* BARRE DE CONTRÔLE SUPÉRIEURE */}
        <div className="flex items-center justify-between bg-white/[0.04] border-b border-white/10 px-4 py-3 gap-3">
          <div className="min-w-0 flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0"></span>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-white truncate">{modalTitle}</h3>
              <p className="text-xs text-cyan-300 font-mono truncate">{modalSubtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsDemoMode((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10 text-xs text-slate-300 transition"
              title="Tester avec un flux vidéo public"
            >
              {isDemoMode ? 'Flux en direct' : 'Démo flux'}
            </button>

            <a
              href={activeVideoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-black text-xs font-bold transition flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Plein écran externe</span>
            </a>

            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white flex items-center justify-center transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* CADRE VIDÉO PRINCIPAL */}
        <div className="relative w-full aspect-video bg-black flex items-center justify-center overflow-hidden">
          {isDemoMode ? (
            <video
              src={activeVideoUrl}
              controls
              autoPlay
              className="w-full h-full object-contain"
            />
          ) : (
            <iframe
              src={activeVideoUrl}
              title={modalTitle}
              className="w-full h-full border-0"
              allow="autoplay; fullscreen; encrypted-media"
              allowFullScreen
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            />
          )}

          {/* Badge indicateur de source active */}
          <div className="absolute top-3 left-3 bg-black/70 backdrop-blur border border-white/10 px-2.5 py-1 rounded text-[11px] font-mono text-white flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Agent 3 : {currentStream ? currentStream.label : 'Flux direct'}</span>
          </div>
        </div>

        {/* ===== BARRE DES 10 À 15 SERVEURS MULTI-LANGUES (STYLE FCTV33) ===== */}
        {match && harvestedStreams.length > 0 && (
          <div className="p-3.5 bg-white/[0.02] border-t border-white/10 space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5" />
                Serveurs & Chaînes Récoltés par l'Agent ({harvestedStreams.length} disponibles) :
              </span>
              <span className="text-[11px] font-mono text-slate-500">
                Cliquez pour zapper de serveur instantanément
              </span>
            </div>

            {/* RANGÉE DE PUCES DE SERVEURS CLIQUEURS (CAL FR, FUBO US, TD ARABIC...) */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
              {harvestedStreams.map((st, idx) => {
                const isActive = idx === activeStreamIndex && !isDemoMode;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      setIsDemoMode(false);
                      setActiveStreamIndex(idx);
                    }}
                    className={`min-h-9 px-3 rounded-lg text-xs font-bold whitespace-nowrap transition flex items-center gap-1.5 shrink-0 ${
                      isActive
                        ? 'bg-red-500 text-white shadow-lg shadow-red-500/30 border border-red-400'
                        : 'bg-[#111722] hover:bg-white/10 border border-white/10 text-slate-200'
                    }`}
                  >
                    <span>{st.countryFlag}</span>
                    <span>{st.label}</span>
                    <span className="text-[10px] opacity-75 font-mono">({st.quality})</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
