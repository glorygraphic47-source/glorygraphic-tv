import { useEffect, useRef, useState } from 'react';
import type { CollectedMatch } from '../types/tv';
import type { MatchVideo, MatchVideoResult } from '../types/matchVideo';

const results = new Map<string, MatchVideoResult>();

export function MatchVideoSearch({ match }: { match: CollectedMatch }) {
  const [result, setResult] = useState<MatchVideoResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<MatchVideo | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const request = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const cacheKey = `${match.id}:${match.phase}:${match.startTimeMs}`;
  const nearKickoff = Number.isFinite(match.startTimeMs) && match.startTimeMs > 0 && Math.abs(clock - match.startTimeMs) <= 6 * 60 * 60_000;

  useEffect(() => {
    setResult(null); setError(''); setSelected(null); setLoading(false);
    return () => { request.current?.abort(); request.current = null; };
  }, [cacheKey]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (selected && dialog.current && !dialog.current.open) dialog.current.showModal();
    if (!selected && dialog.current?.open) dialog.current.close();
  }, [selected]);

  async function search() {
    if (loading) return;
    setError('');
    const cached = results.get(cacheKey);
    if (cached && Date.now() - cached.checkedAt < 5 * 60_000) { setResult(cached); return; }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 30_000);
    setLoading(true); setResult(null);
    try {
      const response = await fetch(`/api/match-videos?matchId=${encodeURIComponent(match.id)}`, { signal: controller.signal });
      const data = await response.json() as MatchVideoResult & { error?: string };
      if (!response.ok) throw new Error(data.error || 'Recherche momentanément indisponible.');
      if (data.matchId !== match.id || !Array.isArray(data.videos)) throw new Error('Réponse vidéo invalide.');
      if (controller.signal.aborted) return;
      if (results.size >= 200) results.delete(results.keys().next().value!);
      results.set(cacheKey, data); setResult(data);
    } catch (e) {
      if (request.current !== controller) return;
      setError(controller.signal.aborted ? 'La recherche a pris trop de temps. Réessayez.' : e instanceof Error ? e.message : 'Recherche indisponible.');
    } finally {
      window.clearTimeout(timer);
      if (request.current === controller) { setLoading(false); request.current = null; }
    }
  }

  if (!['live', 'upcoming'].includes(match.phase)) return null;

  return (
    <div className="mt-3 border-t border-white/10 pt-3 text-sm">
      <button type="button" onClick={search} disabled={loading || !nearKickoff || match.stale}
        className="w-full rounded-lg border border-cyan-400/40 px-3 py-2 text-cyan-200 hover:bg-cyan-400/10 disabled:opacity-50 disabled:cursor-not-allowed">
        {loading ? 'Recherche en cours…' : 'Chercher une diffusion YouTube'}
      </button>
      {!nearKickoff && <p className="mt-2 text-xs text-slate-400">Disponible dans les six heures autour du coup d’envoi.</p>}
      {match.stale && <p className="mt-2 text-xs text-amber-300">Actualisez le programme pour rechercher une diffusion.</p>}
      <div aria-live="polite" aria-atomic="true">
        {error && <p className="mt-2 text-xs text-amber-300" role="alert">{error}</p>}
        {result && !result.videos.length && <p className="mt-2 text-xs text-slate-400">{result.message}</p>}
      </div>
      {result?.videos.map(video => (
        <div key={video.videoId} className="mt-2 rounded-lg bg-white/5 p-3">
          <p className="text-xs font-semibold text-white">{video.channelTitle}</p>
          <p className="mt-1 text-xs text-slate-300">{video.title}</p>
          <p className="mt-1 text-xs text-slate-400">{video.state === 'live' ? 'Direct annoncé par YouTube' : 'Diffusion à venir'}</p>
          <button type="button" onClick={() => setSelected(video)}
            className="mt-2 rounded-lg bg-cyan-400 px-3 py-2 font-bold text-black hover:bg-cyan-300">
            {video.state === 'live' ? 'Ouvrir le lecteur' : 'Voir la diffusion programmée'}
          </button>
        </div>
      ))}
      {result && <p className="mt-2 text-[11px] text-slate-500">Recherche à {new Date(result.checkedAt).toLocaleTimeString('fr-FR')} · Pays : {result.regionCode}</p>}
      <dialog ref={dialog} onCancel={() => setSelected(null)} onClose={() => setSelected(null)}
        aria-label={`Diffusion de ${match.homeTeam} – ${match.awayTeam}`}
        className="fixed m-auto w-[96vw] max-w-4xl max-h-[95dvh] overflow-y-auto rounded-xl border border-white/20 bg-[#0e1422] p-0 text-white backdrop:bg-black/80">
        {selected && <>
          <div className="flex items-center justify-between gap-3 p-4">
            <div><p className="font-bold">{match.homeTeam} – {match.awayTeam}</p><p className="text-xs text-slate-400">{selected.channelTitle} · YouTube</p></div>
            <button type="button" autoFocus onClick={() => setSelected(null)} className="rounded-lg bg-white/10 px-3 py-2">Fermer</button>
          </div>
          <iframe key={selected.videoId}
            src={`https://www.youtube-nocookie.com/embed/${selected.videoId}?playsinline=1&rel=0`}
            title={selected.title} className="aspect-video min-h-[200px] w-full border-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen; web-share"
            referrerPolicy="strict-origin-when-cross-origin" allowFullScreen />
          <div className="space-y-2 p-4 text-xs text-slate-300">
            <p>La lecture dépend de la disponibilité de cette diffusion sur votre appareil et dans votre pays.</p>
            <a className="inline-block rounded-lg border border-white/20 px-3 py-2 text-cyan-200"
              href={selected.watchUrl} target="_blank" rel="noopener noreferrer">Ouvrir cette vidéo sur YouTube</a>
          </div>
        </>}
      </dialog>
    </div>
  );
}
