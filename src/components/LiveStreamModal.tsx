import { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { AlertTriangle, Expand, ExternalLink, Tv } from 'lucide-react';
import { Modal } from '@/src/components/Modal';
import { flagEmoji, type FamelackChannel } from '@/src/services/famelackApi';
import { STREAM_PORTALS } from '@/src/services/matchAgent';
import type { CollectedMatch } from '@/src/types/tv';

interface LiveStreamModalProps {
  channel: FamelackChannel | null;
  match: CollectedMatch | null;
  sportsChannels: FamelackChannel[];
  countryName?: string;
  onSelectChannel: (channel: FamelackChannel) => void;
  onClose: () => void;
}

type PlayableSource = { kind: 'hls' | 'youtube'; url: string; label: string };

function extractSources(ch: FamelackChannel | null): PlayableSource[] {
  if (!ch) return [];
  return [
    ...(ch.sources.streams ?? []).map((url, idx) => ({
      kind: 'hls' as const,
      url,
      label: `Flux HLS ${idx + 1}`,
    })),
    ...(ch.sources.youtube ?? []).map((url, idx) => ({
      kind: 'youtube' as const,
      url,
      label: `YouTube ${idx + 1}`,
    })),
  ];
}

export function LiveStreamModal({
  channel,
  match,
  sportsChannels,
  countryName,
  onSelectChannel,
  onClose,
}: LiveStreamModalProps) {
  const [sourceIndex, setSourceIndex] = useState(0);
  const [streamError, setStreamError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // If user opened a match without selecting a specific channel yet, pick the best matching sports channel
  const activeChannel = useMemo(() => {
    if (channel) return channel;
    if (!match || sportsChannels.length === 0) return null;

    const hint = (match.broadcasterHint || '').toLowerCase();
    if (hint) {
      const matched = sportsChannels.find((c) => c.name.toLowerCase().includes(hint));
      if (matched) return matched;
    }
    const frenchSport = sportsChannels.find((c) => c.languages.includes('fra'));
    return frenchSport ?? sportsChannels[0];
  }, [channel, match, sportsChannels]);

  const sources = useMemo(() => extractSources(activeChannel), [activeChannel]);
  const current = sources[sourceIndex];

  useEffect(() => {
    setSourceIndex(0);
    setStreamError(null);
  }, [activeChannel?.nanoid, match?.id]);

  useEffect(() => {
    setStreamError(null);
    const video = videoRef.current;
    if (!current || current.kind !== 'hls' || !video) return;

    let hls: Hls | null = null;
    const onFail = () => {
      setStreamError('Ce flux est indisponible ou géo-restreint. Essayez un autre flux ou portail ci-dessous.');
    };

    if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: true });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) onFail();
      });
      hls.loadSource(current.url);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = current.url;
      video.addEventListener('error', onFail, { once: true });
    } else {
      onFail();
    }

    video.play().catch(() => {});

    return () => {
      hls?.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [current?.url, current?.kind]);

  if (!channel && !match) return null;

  const title = match
    ? `${match.homeTeam} vs ${match.awayTeam}`
    : activeChannel?.name ?? 'Lecteur TV';

  const subtitle = match
    ? `${match.league} · ${match.statusDetail}${activeChannel ? ` · Chaîne : ${activeChannel.name}` : ''}`
    : activeChannel
      ? `${flagEmoji(activeChannel.country)} ${countryName ?? activeChannel.country.toUpperCase()} · Direct`
      : '';

  const handleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  };

  const suggestedSports = sportsChannels.slice(0, 8);

  return (
    <Modal open onClose={onClose} title={title} subtitle={subtitle} maxWidth="max-w-4xl">
      <div className="space-y-4">
        <div
          ref={containerRef}
          className="relative w-full aspect-video rounded-xl overflow-hidden bg-black border border-white/10"
        >
          {current?.kind === 'youtube' ? (
            <iframe
              key={current.url}
              src={`${current.url}${current.url.includes('?') ? '&' : '?'}autoplay=1`}
              title={title}
              className="absolute inset-0 w-full h-full border-0"
              allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
              allowFullScreen
            />
          ) : current?.kind === 'hls' ? (
            <video
              ref={videoRef}
              controls
              playsInline
              autoPlay
              className="absolute inset-0 w-full h-full bg-black"
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-400 p-6 text-center">
              <Tv className="w-8 h-8 text-cyan-400" />
              <p className="text-sm font-medium text-slate-200">
                Aucun flux direct HLS intégré sur cette sélection.
              </p>
              <p className="text-xs text-slate-400">
                Choisissez une chaîne sportive ci-dessous ou ouvrez l’un des portails partenaires.
              </p>
            </div>
          )}

          {streamError && (
            <div className="absolute inset-x-0 bottom-0 px-4 py-2.5 bg-black/85 border-t border-white/10 text-amber-300 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{streamError}</span>
            </div>
          )}
        </div>

        {/* Source switcher & fullscreen */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            {sources.map((src, i) => (
              <button
                key={src.url}
                type="button"
                onClick={() => setSourceIndex(i)}
                className={`min-h-10 px-3.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                  i === sourceIndex
                    ? 'bg-cyan-400 text-[#0A0E14] border-cyan-400'
                    : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                }`}
              >
                {src.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleFullscreen}
              className="min-h-10 flex items-center gap-1.5 px-3.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
            >
              <Expand className="w-3.5 h-3.5" />
              Plein écran
            </button>
            {current && (
              <a
                href={current.url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-10 flex items-center gap-1.5 px-3.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] text-xs font-bold transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Ouvrir le flux
              </a>
            )}
          </div>
        </div>

        {/* If opened from a match, allow switching between live sports channels or opening FCTV33 / Huhu.to / Crifty TV */}
        {match && (
          <div className="pt-4 border-t border-white/10 space-y-3">
            {suggestedSports.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-300">
                  Changer de chaîne sportive en direct :
                </p>
                <div className="flex flex-wrap gap-2">
                  {suggestedSports.map((sc) => {
                    const selected = activeChannel?.nanoid === sc.nanoid;
                    return (
                      <button
                        key={sc.nanoid}
                        type="button"
                        onClick={() => onSelectChannel(sc)}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                          selected
                            ? 'bg-cyan-400/15 border-cyan-400/50 text-cyan-200'
                            : 'bg-white/[0.03] border-white/10 text-slate-300 hover:text-white'
                        }`}
                      >
                        {flagEmoji(sc.country)} {sc.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-300">
                Portails externes pour ce match :
              </p>
              <div className="flex flex-wrap gap-2">
                {STREAM_PORTALS.map((portal) => (
                  <a
                    key={portal.id}
                    href={portal.searchUrl(`${match.homeTeam} ${match.awayTeam}`)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition-colors"
                  >
                    <ExternalLink className="w-3 h-3 text-cyan-400" />
                    {portal.name}
                  </a>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
