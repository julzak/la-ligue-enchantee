"use client";

// Console admin du mercato d'hiver (docs/regles-encheres.md §5).
// Pendant un tour, les mises sont secrètes : on ne voit que qui a enregistré
// une mise. Les mises d'un tour s'affichent une fois le tour dépouillé.

import { useState, useEffect, useCallback } from "react";
import { Snowflake, Loader2, Play, Square, CheckCircle, XCircle, RotateCcw } from "lucide-react";

interface Participant {
  userId: number;
  userName: string;
  rank: number | null;
  totalPoints: number | null;
  budget: number;
  spent?: number;
  remaining?: number;
  transfers?: number;
  hasSubmitted?: boolean | null;
}

interface BidView {
  round: number;
  userId: number;
  userName: string;
  playerInId: number;
  playerInName: string;
  playerOutName: string | null;
  amount: number;
  status: string;
}

interface AdminState {
  auction: { id: number; status: string; currentRound: number } | null;
  rankingMatchday: number | null;
  publishedDay: number;
  effectDay: number;
  participants: Participant[];
  publicBids: BidView[];
}

interface League {
  dbId: number;
  name: string;
}

const STATUS_LABEL: Record<string, string> = {
  open: "Tour ouvert",
  closed: "Tour fermé, à dépouiller",
  tallied: "Tour dépouillé",
  resolved: "Mercato terminé",
};

const OUTCOME: Record<string, { label: string; cls: string }> = {
  won: { label: "Gagnée", cls: "text-vert" },
  lost: { label: "Perdue", cls: "text-rouge" },
  tie: { label: "Égalité", cls: "text-blue-400" },
};

export default function MercatoHiverPage() {
  const [leagues, setLeagues] = useState<League[]>([]);
  const [leagueId, setLeagueId] = useState(0);
  const [data, setData] = useState<AdminState | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [simulation, setSimulation] = useState<{ rows: BidView[]; effectDay: number } | null>(null);

  useEffect(() => {
    fetch("/api/admin/jokers/leagues")
      .then((r) => r.json())
      .then((d) => setLeagues(d.leagues ?? []))
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    if (!leagueId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/mercato-hiver?leagueId=${leagueId}`);
      const d = await res.json();
      if (!res.ok) setMessage({ text: d.error ?? "Erreur de chargement", ok: false });
      else setData(d);
    } catch {
      setMessage({ text: "Erreur de chargement", ok: false });
    }
    setLoading(false);
  }, [leagueId]);

  useEffect(() => { setMessage(null); setSimulation(null); load(); }, [load]);

  async function act(action: string, confirmText: string) {
    if (confirmText && !confirm(confirmText)) return;
    setBusy(true);
    setMessage(null);
    setSimulation(null);
    try {
      const res = await fetch("/api/admin/mercato-hiver", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, leagueId }),
      });
      const d = await res.json();
      setMessage({ text: d.message ?? d.error ?? "OK", ok: res.ok && !!d.ok });
      if (d.simulation) setSimulation({ rows: d.simulation, effectDay: d.effectDay });
    } catch {
      setMessage({ text: "Erreur réseau", ok: false });
    }
    setBusy(false);
    load();
  }

  const a = data?.auction ?? null;
  const active = a && a.status !== "resolved";
  const submittedCount = data?.participants.filter((p) => p.hasSubmitted).length ?? 0;
  const rounds = Array.from(new Set((data?.publicBids ?? []).map((b) => b.round))).sort((x, y) => y - x);
  const btn = "h-9 px-4 rounded text-sm flex items-center gap-2 disabled:opacity-40";

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="font-serif text-2xl text-white mb-1 flex items-center gap-2">
          <Snowflake className="w-6 h-6 text-blue-400" />
          Mercato d&apos;hiver
        </h1>
        <p className="text-sm text-muted">
          1 IN = 1 OUT, budget selon le classement, tours ouverts et fermés à la main. Règles : section 5 du règlement des enchères.
        </p>
        <p className="text-xs text-muted mt-1">
          Journée de classement et gel des jokers :{" "}
          <a href="/admin/config" className="text-gold hover:underline">Configuration → Mercato d&apos;hiver</a>.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <select
          value={leagueId}
          onChange={(e) => setLeagueId(Number(e.target.value))}
          className="bg-surface-2 border border-white/[0.07] rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-blue-400"
        >
          <option value={0}>Sélectionner une ligue</option>
          {leagues.map((l) => <option key={l.dbId} value={l.dbId}>{l.name}</option>)}
        </select>
        {a && (
          <span className="text-sm text-white">
            Tour {a.currentRound} · <span className="text-blue-400">{STATUS_LABEL[a.status] ?? a.status}</span>
          </span>
        )}
      </div>

      {message && (
        <div className={`px-4 py-2 rounded text-sm ${message.ok ? "bg-vert/10 text-vert" : "bg-rouge/10 text-rouge"}`}>
          {message.text}
        </div>
      )}

      {loading && !data ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-blue-400" /></div>
      ) : leagueId > 0 && data && (
        <>
          <div className="text-xs text-muted space-y-0.5">
            <p>
              Classement du budget : {data.rankingMatchday ? `J${data.rankingMatchday}` : <span className="text-rouge">non réglé en Configuration</span>}
              {" "}· dernière journée publiée : J{data.publishedDay}
            </p>
            <p>Un tour dépouillé maintenant s&apos;applique aux effectifs à partir de la J{data.effectDay}.</p>
          </div>

          <div className="flex flex-wrap gap-3">
            {!active && (
              <button
                disabled={busy || !data.rankingMatchday}
                onClick={() => act("create", `Ouvrir le mercato d'hiver (tour 1) ? Les budgets sont figés sur le classement J${data.rankingMatchday}.`)}
                className={`${btn} bg-blue-500 text-white hover:bg-blue-500/80`}
              >
                <Snowflake className="w-4 h-4" /> Ouvrir le mercato d&apos;hiver
              </button>
            )}
            {a?.status === "open" && (
              <button
                disabled={busy}
                onClick={() => act("close-round", `Fermer le tour ${a.currentRound} ? Plus personne ne pourra modifier sa mise.`)}
                className={`${btn} bg-blue-400 text-night hover:bg-blue-400/80`}
              >
                <Square className="w-4 h-4" /> Fermer le tour
              </button>
            )}
            {a?.status === "closed" && (
              <>
                <button
                  disabled={busy}
                  onClick={() => act("resolve-round", `Dépouiller le tour ${a.currentRound} ? Les transferts gagnés s'appliquent aux effectifs à partir de la J${data.effectDay}. Action irréversible.`)}
                  className={`${btn} bg-vert text-white hover:bg-vert/80`}
                >
                  <CheckCircle className="w-4 h-4" /> Dépouiller le tour
                </button>
                <button
                  disabled={busy}
                  onClick={() => act("simulate-round", "")}
                  className={`${btn} bg-surface-2 border border-blue-400/30 text-blue-400 hover:bg-blue-400/10`}
                >
                  Simuler le dépouillement (sans effet)
                </button>
                <button
                  disabled={busy}
                  onClick={() => act("reopen-round", `Rouvrir le tour ${a.currentRound} aux mises ?`)}
                  className={`${btn} bg-surface-2 border border-white/[0.07] text-muted hover:text-white`}
                >
                  <RotateCcw className="w-4 h-4" /> Rouvrir le tour
                </button>
              </>
            )}
            {a?.status === "tallied" && (
              <button
                disabled={busy}
                onClick={() => act("open-next", `Ouvrir le tour ${a.currentRound + 1} ?`)}
                className={`${btn} bg-vert text-white hover:bg-vert/80`}
              >
                <Play className="w-4 h-4" /> Ouvrir le tour {a.currentRound + 1}
              </button>
            )}
            {active && !data.publicBids.length && a.status !== "tallied" && (
              <button
                disabled={busy}
                onClick={() => act("delete", "Supprimer ce mercato d'hiver (mises et budgets) ? À utiliser pour effacer un mercato de test : aucun effectif n'a encore été modifié.")}
                className={`${btn} bg-surface-2 border border-rouge/30 text-rouge hover:bg-rouge/10`}
              >
                Supprimer (test)
              </button>
            )}
            {active && (
              <button
                disabled={busy}
                onClick={() => act("close-auction", "Terminer définitivement le mercato d'hiver ? Plus aucun tour ne pourra être ouvert.")}
                className={`${btn} bg-rouge/80 text-white hover:bg-rouge`}
              >
                <XCircle className="w-4 h-4" /> Terminer le mercato
              </button>
            )}
          </div>

          {simulation && (
            <div>
              <h3 className="text-sm font-medium text-white mb-2">
                Simulation du dépouillement · rien n&apos;est écrit · effet prévu à la J{simulation.effectDay}
              </h3>
              <div className="bg-surface rounded-lg border border-blue-400/30 overflow-x-auto">
                <table className="w-full text-sm">
                  <tbody>
                    {simulation.rows.length === 0 && (
                      <tr><td className="px-3 py-2 text-muted">Aucune mise sur ce tour.</td></tr>
                    )}
                    {simulation.rows.map((b) => (
                      <tr key={`${b.userId}-${b.playerInId}`} className={`border-b border-white/[0.04] ${b.status === "won" ? "bg-vert/5" : ""}`}>
                        <td className="px-3 py-1.5 text-white">{b.playerInName}</td>
                        <td className="px-3 py-1.5 text-muted">{b.userName}</td>
                        <td className="px-3 py-1.5 text-muted">{b.playerOutName ?? "-"}</td>
                        <td className="px-3 py-1.5 text-right text-blue-400 tabular-nums">{b.amount}</td>
                        <td className={`px-3 py-1.5 text-right text-xs ${OUTCOME[b.status]?.cls ?? "text-muted"}`}>
                          {OUTCOME[b.status]?.label ?? b.status}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div>
            <h3 className="text-sm font-medium text-white mb-2">
              Participants · budgets {a ? "attribués" : `prévus (classement J${data.rankingMatchday ?? "?"})`}
              {a && (a.status === "open" || a.status === "closed") && (
                <span className="text-muted font-normal"> · {submittedCount}/{data.participants.length} ont enregistré une mise</span>
              )}
            </h3>
            <div className="bg-surface rounded-lg border border-white/[0.07] overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wider text-muted border-b border-white/[0.07]">
                    <th className="text-left px-3 py-2">Rang</th>
                    <th className="text-left px-3 py-2">Participant</th>
                    <th className="text-right px-3 py-2">Pts J{data.rankingMatchday ?? "?"}</th>
                    <th className="text-right px-3 py-2">Budget</th>
                    {a && <th className="text-right px-3 py-2">Dépensé</th>}
                    {a && <th className="text-right px-3 py-2">Reste</th>}
                    {a && <th className="text-right px-3 py-2">Transferts</th>}
                    {a && (a.status === "open" || a.status === "closed") && <th className="text-right px-3 py-2">Mise du tour</th>}
                  </tr>
                </thead>
                <tbody>
                  {data.participants.map((p) => (
                    <tr key={p.userId} className="border-b border-white/[0.04]">
                      <td className="px-3 py-1.5 text-muted">{p.rank ?? "-"}</td>
                      <td className="px-3 py-1.5 text-white">{p.userName}</td>
                      <td className="px-3 py-1.5 text-right text-muted tabular-nums">{p.totalPoints ?? "-"}</td>
                      <td className="px-3 py-1.5 text-right text-blue-400 tabular-nums">{p.budget}</td>
                      {a && <td className="px-3 py-1.5 text-right tabular-nums">{p.spent}</td>}
                      {a && <td className="px-3 py-1.5 text-right tabular-nums">{p.remaining}</td>}
                      {a && <td className="px-3 py-1.5 text-right tabular-nums">{p.transfers}</td>}
                      {a && (a.status === "open" || a.status === "closed") && (
                        <td className={`px-3 py-1.5 text-right text-xs ${p.hasSubmitted ? "text-vert" : "text-muted"}`}>
                          {p.hasSubmitted ? "Enregistrée" : "Aucune"}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {rounds.map((round) => (
            <div key={round}>
              <h3 className="text-sm font-medium text-white mb-2">Tour {round} · toutes les mises (publiques)</h3>
              <div className="bg-surface rounded-lg border border-white/[0.07] overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-[10px] uppercase tracking-wider text-muted border-b border-white/[0.07]">
                      <th className="text-left px-3 py-2">Entrant</th>
                      <th className="text-left px-3 py-2">Participant</th>
                      <th className="text-left px-3 py-2">Sortant</th>
                      <th className="text-right px-3 py-2">Pts</th>
                      <th className="text-right px-3 py-2">Issue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.publicBids
                      .filter((b) => b.round === round)
                      .map((b) => (
                        <tr key={`${b.userId}-${b.playerInId}`} className={`border-b border-white/[0.04] ${b.status === "won" ? "bg-vert/5" : ""}`}>
                          <td className="px-3 py-1.5 text-white">{b.playerInName}</td>
                          <td className="px-3 py-1.5 text-muted">{b.userName}</td>
                          <td className="px-3 py-1.5 text-muted">{b.playerOutName ?? "-"}</td>
                          <td className="px-3 py-1.5 text-right text-blue-400 tabular-nums">{b.amount}</td>
                          <td className={`px-3 py-1.5 text-right text-xs ${OUTCOME[b.status]?.cls ?? "text-muted"}`}>
                            {OUTCOME[b.status]?.label ?? b.status}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
