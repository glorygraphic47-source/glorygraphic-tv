import { useEffect, useState } from 'react';
import { BarChart3, Loader2, MapPin, Play } from 'lucide-react';
import { Modal } from '@/src/components/Modal';
import { fetchSingleMatchAnalysis } from '@/src/services/analysisAgent';
import type { CollectedMatch, MatchAnalysis } from '@/src/types/tv';

interface MatchAnalysisModalProps {
  match: CollectedMatch | null;
  cachedAnalysis?: MatchAnalysis;
  onSaveAnalysis: (analysis: MatchAnalysis) => void;
  onWatchMatch: (match: CollectedMatch) => void;
  onClose: () => void;
}

function FormBadge({ char }: { char: string }) {
  const cls =
    char === 'V'
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
      : char === 'N'
        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
        : 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  return (
    <span
      className={`w-6 h-6 rounded border text-[11px] font-bold inline-flex items-center justify-center ${cls}`}
    >
      {char}
    </span>
  );
}

export function MatchAnalysisModal({
  match,
  cachedAnalysis,
  onSaveAnalysis,
  onWatchMatch,
  onClose,
}: MatchAnalysisModalProps) {
  const [loading, setLoading] = useState(false);
  const [analysis, setAnalysis] = useState<MatchAnalysis | null>(cachedAnalysis ?? null);

  useEffect(() => {
    setAnalysis(cachedAnalysis ?? null);
    if (!match || !match.id.startsWith('fm_')) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(!cachedAnalysis);

    const refresh = () => {
      fetchSingleMatchAnalysis(match.id)
        .then((res) => {
          if (cancelled) return;
          if (res) {
            setAnalysis(res);
            onSaveAnalysis(res);
          }
          setLoading(false);
        })
        .catch(() => {
          if (!cancelled) setLoading(false);
        });
    };

    refresh();
    const timer =
      match.phase === 'live'
        ? window.setInterval(refresh, 15_000)
        : undefined;

    return () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
    };
  }, [match?.id, match?.phase, cachedAnalysis, onSaveAnalysis]);

  if (!match) return null;

  return (
    <Modal
      open
      onClose={onClose}
      title={`${match.homeTeam} vs ${match.awayTeam}`}
      subtitle={`${match.sport} · ${match.league} · ${match.statusDetail}`}
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-300">
            <Loader2 className="w-5 h-5 animate-spin text-cyan-400" />
            Analyse statistique en cours…
          </div>
        ) : !analysis ? (
          <div className="rounded-xl bg-[#0A0E14] border border-white/10 p-5 space-y-2 text-sm text-slate-300">
            <p className="font-semibold text-white flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-cyan-400" />
              Fiche du match
            </p>
            <p className="text-xs text-slate-400">
              Compétition : {match.league} · État : {match.statusDetail}
              {match.broadcasterHint ? ` · Diffuseur : ${match.broadcasterHint}` : ''}
            </p>
          </div>
        ) : (
          <>
            {/* Probability bar */}
            <div className="rounded-xl bg-[#0A0E14] border border-white/10 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                  Tendance statistique (Agent Analyse)
                </span>
                <span className="text-xs font-semibold text-white">
                  {analysis.prediction.favoriteLabel}
                </span>
              </div>

              <div className="h-3 rounded-full overflow-hidden flex bg-white/10">
                <div
                  style={{ width: `${analysis.prediction.homePct}%` }}
                  className="bg-cyan-400"
                  title={match.homeTeam}
                />
                <div
                  style={{ width: `${analysis.prediction.drawPct}%` }}
                  className="bg-slate-500"
                  title="Nul"
                />
                <div
                  style={{ width: `${analysis.prediction.awayPct}%` }}
                  className="bg-amber-400"
                  title={match.awayTeam}
                />
              </div>

              <div className="grid grid-cols-3 text-xs font-mono-tabular">
                <span className="text-cyan-300 truncate">
                  1 · {match.homeTeam} ({analysis.prediction.homePct}%)
                </span>
                <span className="text-slate-300 text-center">
                  Nul ({analysis.prediction.drawPct}%)
                </span>
                <span className="text-amber-300 text-right truncate">
                  2 · {match.awayTeam} ({analysis.prediction.awayPct}%)
                </span>
              </div>
            </div>

            {/* Recent Form & H2H */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl bg-[#0A0E14] border border-white/10 p-4 space-y-2.5">
                <p className="text-xs font-bold text-slate-300">Forme récente (5 derniers matchs)</p>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-200 truncate">{match.homeTeam}</span>
                  <div className="flex items-center gap-1">
                    {analysis.homeForm.length > 0 ? (
                      analysis.homeForm.map((c, i) => <FormBadge key={i} char={c} />)
                    ) : (
                      <span className="text-xs text-slate-500">—</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-200 truncate">{match.awayTeam}</span>
                  <div className="flex items-center gap-1">
                    {analysis.awayForm.length > 0 ? (
                      analysis.awayForm.map((c, i) => <FormBadge key={i} char={c} />)
                    ) : (
                      <span className="text-xs text-slate-500">—</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-[#0A0E14] border border-white/10 p-4 space-y-2">
                <p className="text-xs font-bold text-slate-300">Confrontations directes (H2H)</p>
                {analysis.h2h ? (
                  <div className="grid grid-cols-3 gap-2 text-center pt-1">
                    <div className="rounded-lg bg-white/5 p-2">
                      <p className="text-base font-bold font-mono-tabular text-cyan-300">
                        {analysis.h2h.homeWins}
                      </p>
                      <p className="text-[11px] text-slate-400 truncate">{match.homeTeam}</p>
                    </div>
                    <div className="rounded-lg bg-white/5 p-2">
                      <p className="text-base font-bold font-mono-tabular text-slate-200">
                        {analysis.h2h.draws}
                      </p>
                      <p className="text-[11px] text-slate-400">Nuls</p>
                    </div>
                    <div className="rounded-lg bg-white/5 p-2">
                      <p className="text-base font-bold font-mono-tabular text-amber-300">
                        {analysis.h2h.awayWins}
                      </p>
                      <p className="text-[11px] text-slate-400 truncate">{match.awayTeam}</p>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">Aucun historique direct récent.</p>
                )}
              </div>
            </div>

            {/* Live Match Stats */}
            {analysis.liveStats.length > 0 && (
              <div className="rounded-xl bg-[#0A0E14] border border-white/10 p-4 space-y-2">
                <p className="text-xs font-bold text-slate-300">Statistiques du match</p>
                <div className="space-y-1.5">
                  {analysis.liveStats.map((st) => (
                    <div key={st.label} className="flex items-center justify-between text-xs">
                      <span className="font-mono-tabular font-bold text-cyan-300 w-16">{st.home}</span>
                      <span className="text-slate-300 text-center flex-1">{st.label}</span>
                      <span className="font-mono-tabular font-bold text-amber-300 w-16 text-right">
                        {st.away}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Key Facts */}
            {(analysis.facts.length > 0 || analysis.venue) && (
              <div className="rounded-xl bg-[#0A0E14] border border-white/10 p-4 space-y-2">
                <p className="text-xs font-bold text-slate-300">Points clés détectés</p>
                {analysis.venue && (
                  <p className="text-xs text-slate-400 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    Stade : {analysis.venue}
                  </p>
                )}
                <ul className="space-y-1 text-xs text-slate-200 list-disc list-inside">
                  {analysis.facts.map((fact, idx) => (
                    <li key={idx}>{fact}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => {
              onClose();
              onWatchMatch(match);
            }}
            className="min-h-10 flex items-center gap-1.5 px-4 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-[#0A0E14] text-xs font-bold transition-colors"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Lire le match en direct
          </button>
        </div>
      </div>
    </Modal>
  );
}
