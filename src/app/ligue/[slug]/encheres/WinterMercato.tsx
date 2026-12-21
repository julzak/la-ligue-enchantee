"use client";

// Mercato d'hiver, côté participant (docs/regles-encheres.md §5).
// La mise enregistrée est la mise active : on la modifie ou on la retire
// autant de fois qu'on veut tant que le tour est ouvert, la dernière
// sauvegarde fait foi (demande Pierre du 2026-12-21).

import { useState, useEffect, useCallback, useMemo } from "react";
import { Loader2, Search, Plus, X, ArrowRightLeft, Save, Trash2, Lock } from "lucide-react";
import { lineFromPosition } from "@/lib/auction-resolution";
import { findBlockingTransfer, type Line } from "@/lib/winter-mercato-core";

interface SquadPlayer {
  playerId: number;
  playerName: string;
  position: string;
  line: Line;
  clubName: string;
}

interface BidView {
  round: number;
  userId: number;
  userName: string;
  playerInId: number;
  playerInName: string;
  playerInPosition: string;
  playerInClub: string;
  playerOutId: number | null;
  playerOutName: string | null;
  amount: number;
  status: string;
}

interface WinterState {
  auction: { id: number; status: string; currentRound: number; isOpen: boolean } | null;
  effectDay: number;
  budget: { assigned: number; spent: number; remaining: number; hasBudget: boolean };
  squad: SquadPlayer[];
  myBids: BidView[];
  publicBids: BidView[];
}

interface Row {
  playerInId: number;
  playerInName: string;
  playerInPosition: string;
  playerInClub: string;
  amount: number;
  playerOutId: number | null;
}

interface FreePlayer {
  id: number;
  name: string;
  position: string;
  clubName: string;
}

const LINE_SHORT: Record<Line, string> = { GK: "G", DEF: "DEF", MID: "MIL", ATT: "ATT" };
const LINE_ORDER: Line[] = ["GK", "DEF", "MID", "ATT"];

function serialize(rows: { playerInId: number; amount: number; playerOutId: number | null }[]): string {
  return JSON.stringify(
    [...rows].sort((a, b) => a.playerInId - b.playerInId).map((r) => [r.playerInId, r.amount, r.playerOutId])
  );
}

function rowsFromBids(bids: BidView[]): Row[] {
  return bids.map((b) => ({
    playerInId: b.playerInId,
    playerInName: b.playerInName,
    playerInPosition: b.playerInPosition,
    playerInClub: b.playerInClub,
    amount: b.amount,
    playerOutId: b.playerOutId,
  }));
}

const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  won: { label: "Gagnée", cls: "text-vert" },
  lost: { label: "Perdue", cls: "text-rouge" },
  tie: { label: "Égalité", cls: "text-blue-400" },
};

export function WinterMercato({ leagueDbId }: { leagueDbId: number }) {
  const [state, setState] = useState<WinterState | null>(null);
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<Row[]>([]);
  const [saved, setSaved] = useState<string>(serialize([]));
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<FreePlayer[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const load = useCallback(async (resetEditor: boolean) => {
    try {
      const res = await fetch(`/api/mercato-hiver?leagueId=${leagueDbId}`);
      const data = await res.json();
      if (!res.ok) {
        setMessage({ text: data.error ?? "Erreur de chargement", ok: false });
        return;
      }
      setState(data);
      if (resetEditor) {
        const r = rowsFromBids(data.myBids ?? []);
        setRows(r);
        setSaved(serialize(r));
      }
    } catch {
      setMessage({ text: "Erreur réseau", ok: false });
    } finally {
      setLoading(false);
    }
  }, [leagueDbId]);

  useEffect(() => { load(true); }, [load]);

  useEffect(() => {
    if (search.length < 2) { setResults([]); return; }
    const t = setTimeout(() => {
      fetch(`/api/admin/jokers/free?leagueId=${leagueDbId}&search=${encodeURIComponent(search)}`)
        .then((r) => r.json())
        .then((d) => setResults(d.players ?? []))
        .catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [leagueDbId, search]);

  const squadById = useMemo(() => new Map((state?.squad ?? []).map((s) => [s.playerId, s])), [state]);
  const usedOuts = new Set(rows.map((r) => r.playerOutId).filter((id): id is number => !!id));
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const remaining = state?.budget.remaining ?? 0;
  const dirty = serialize(rows) !== saved;

  // Contrôles affichés en direct ; le serveur refait tout (§5.3).
  const problems: string[] = [];
  if (rows.some((r) => !r.playerOutId)) problems.push("Choisis un joueur à libérer pour chaque recrue.");
  if (total > remaining) problems.push(`Ta mise (${total} pts) dépasse ton budget restant (${remaining} pts).`);
  const blocking = rows.every((r) => r.playerOutId && squadById.has(r.playerOutId))
    ? findBlockingTransfer(
        new Map((state?.squad ?? []).map((s) => [s.playerId, s.line])),
        rows.map((r) => ({ inLine: lineFromPosition(r.playerInPosition), outLine: squadById.get(r.playerOutId!)!.line }))
      )
    : null;
  const blockedId = blocking ? rows[blocking.index].playerInId : null;
  if (blocking) {
    problems.push(`Transfert n°${blocking.index + 1} (${rows[blocking.index].playerInName}) bloqué. ${blocking.message}`);
  }

  function addPlayer(p: FreePlayer) {
    if (rows.some((r) => r.playerInId === p.id) || squadById.has(p.id)) return;
    setRows((prev) => [...prev, {
      playerInId: p.id, playerInName: p.name, playerInPosition: p.position, playerInClub: p.clubName,
      amount: 1, playerOutId: null,
    }]);
    setSearch("");
    setResults([]);
  }

  function update(id: number, patch: Partial<Row>) {
    setRows((prev) => prev.map((r) => (r.playerInId === id ? { ...r, ...patch } : r)));
  }

  async function submit(payload: Row[]) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/mercato-hiver", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leagueId: leagueDbId,
          bids: payload.map((r) => ({ playerInId: r.playerInId, playerOutId: r.playerOutId, amount: r.amount })),
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setMessage({ text: data.message, ok: true });
        setSavedAt(new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }));
        await load(true);
      } else {
        setMessage({ text: data.error ?? "Erreur", ok: false });
      }
    } catch {
      setMessage({ text: "Erreur réseau", ok: false });
    }
    setBusy(false);
  }

  if (loading) {
    return <div className="flex justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-blue-400" /></div>;
  }
  if (!state?.auction) {
    return <p className="text-center text-muted py-20">Aucun mercato d&apos;hiver en cours pour cette ligue.</p>;
  }

  const { auction, budget, squad, myBids, publicBids, effectDay } = state;
  const statusLabel = auction.status === "open" ? "Tour ouvert"
    : auction.status === "closed" ? "Tour fermé, dépouillement à venir"
    : auction.status === "tallied" ? "Tour dépouillé, prochain tour à venir"
    : "Mercato terminé";
  const roundsDone = Array.from(new Set(publicBids.map((b) => b.round))).sort((a, b) => b - a);

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <div className="bg-surface rounded-lg border border-white/[0.07] p-5">
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <ArrowRightLeft className="w-5 h-5 text-blue-400" />
          <h2 className="font-serif text-xl text-white">Mercato d&apos;hiver, tour {auction.currentRound}</h2>
          <span className={`text-xs px-2 py-1 rounded ${auction.isOpen ? "bg-vert/20 text-vert" : "bg-white/[0.06] text-muted"}`}>
            {statusLabel}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-3 text-center">
          <div>
            <span className="text-2xl font-serif font-bold text-blue-400 tabular-nums">{budget.remaining}</span>
            <p className="text-xs text-muted mt-1">pts restants</p>
          </div>
          <div>
            <span className="text-2xl font-serif font-bold text-white tabular-nums">{budget.assigned}</span>
            <p className="text-xs text-muted mt-1">budget d&apos;hiver</p>
          </div>
          <div>
            <span className="text-2xl font-serif font-bold text-white tabular-nums">J{effectDay}</span>
            <p className="text-xs text-muted mt-1">journée d&apos;effet si dépouillé maintenant</p>
          </div>
        </div>
        <p className="text-xs text-muted text-center mt-3">
          Chaque recrue libère un joueur de ton effectif (1 IN = 1 OUT). Le poste est libre, les quotas
          (1 G, 3 à 6 DEF, 3 à 6 MIL, 1 à 4 ATT) doivent tenir quoi qu&apos;il arrive au dépouillement.
          Égalité de mise : personne n&apos;a le joueur, les points sont rendus.
        </p>
      </div>

      {message && (
        <div className={`px-4 py-2 rounded text-sm ${message.ok ? "bg-vert/10 text-vert" : "bg-rouge/10 text-rouge"}`}>
          {message.text}
        </div>
      )}

      {auction.isOpen && budget.hasBudget && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-serif text-base text-white">Ma mise</h3>
            <span className={`text-xs ${dirty ? "text-amber-400" : "text-muted"}`}>
              {dirty
                ? "Modifications non enregistrées"
                : myBids.length > 0
                  ? `Mise active enregistrée${savedAt ? ` à ${savedAt}` : ""}`
                  : "Aucune mise enregistrée"}
            </span>
          </div>

          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
            <input
              type="text"
              placeholder="Chercher un joueur libre..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-surface-2 border border-white/[0.07] rounded pl-9 pr-3 py-2 text-sm text-white placeholder:text-muted focus:outline-none focus:border-blue-400"
            />
          </div>
          {results.length > 0 && (
            <div className="bg-surface rounded-lg border border-white/[0.07] max-h-56 overflow-y-auto">
              {results.filter((p) => !rows.some((r) => r.playerInId === p.id)).map((p) => (
                <button
                  key={p.id}
                  onClick={() => addPlayer(p)}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-white hover:bg-white/[0.03] border-b border-white/[0.04] last:border-b-0"
                >
                  <Plus className="w-3 h-3 text-vert" />
                  <span className="text-[10px] text-muted w-8">{LINE_SHORT[lineFromPosition(p.position)]}</span>
                  <span className="flex-1 text-left truncate">{p.name}</span>
                  <span className="text-[10px] text-muted">{p.clubName}</span>
                </button>
              ))}
            </div>
          )}

          {rows.length > 0 && (
            <div className="bg-surface rounded-lg border border-blue-400/20 overflow-hidden">
              {rows.map((r) => (
                <div key={r.playerInId} className={`px-4 py-2 border-b border-white/[0.04] last:border-b-0 space-y-1.5 ${r.playerInId === blockedId ? "bg-rouge/10" : ""}`}>
                  <div className="flex items-center gap-2">
                    <button onClick={() => setRows((prev) => prev.filter((x) => x.playerInId !== r.playerInId))} className="text-rouge hover:text-rouge/70" aria-label="Retirer cette recrue">
                      <X className="w-4 h-4" />
                    </button>
                    <span className="text-[10px] text-muted w-8">{LINE_SHORT[lineFromPosition(r.playerInPosition)]}</span>
                    <span className="text-sm text-white flex-1 truncate">{r.playerInName}</span>
                    <span className="text-[10px] text-muted hidden sm:inline">{r.playerInClub}</span>
                    <input
                      type="number"
                      min={1}
                      value={r.amount}
                      onChange={(e) => update(r.playerInId, { amount: Math.max(1, parseInt(e.target.value) || 1) })}
                      className="w-16 h-7 rounded bg-surface-2 border border-white/[0.07] text-sm text-blue-400 font-bold text-center tabular-nums focus:outline-none focus:border-blue-400"
                    />
                    <span className="text-[10px] text-muted">pts</span>
                  </div>
                  <div className="flex items-center gap-2 pl-6">
                    <ArrowRightLeft className="w-3.5 h-3.5 text-rouge shrink-0" />
                    <select
                      value={r.playerOutId ?? ""}
                      onChange={(e) => update(r.playerInId, { playerOutId: Number(e.target.value) || null })}
                      className="flex-1 bg-surface-2 border border-white/[0.07] rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-blue-400"
                    >
                      <option value="">Joueur à libérer...</option>
                      {LINE_ORDER.flatMap((line) => squad
                        .filter((s) => s.line === line && (!usedOuts.has(s.playerId) || s.playerId === r.playerOutId))
                        .map((s) => (
                          <option key={s.playerId} value={s.playerId}>
                            {LINE_SHORT[s.line]} {s.playerName} ({s.clubName})
                          </option>
                        )))}
                    </select>
                  </div>
                </div>
              ))}
              <div className="px-4 py-3 bg-surface-2 text-sm text-muted">
                Total : <strong className="text-white">{total}</strong> pts sur {remaining} restants
              </div>
            </div>
          )}

          {problems.length > 0 && rows.length > 0 && (
            <ul className="text-xs text-rouge space-y-1">
              {problems.map((p) => <li key={p}>{p}</li>)}
            </ul>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => submit(rows)}
              disabled={busy || !dirty || rows.length === 0 || problems.length > 0}
              className="h-9 px-4 bg-blue-500 text-white font-semibold rounded text-sm hover:opacity-90 flex items-center gap-2 disabled:opacity-40"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Enregistrer ma mise
            </button>
            {dirty && (
              <button
                onClick={() => { const r = rowsFromBids(myBids); setRows(r); }}
                disabled={busy}
                className="h-9 px-4 bg-surface-2 border border-white/[0.07] text-muted rounded text-sm hover:text-white"
              >
                Annuler les modifications
              </button>
            )}
            {myBids.length > 0 && (
              <button
                onClick={() => { if (confirm("Retirer ta mise de ce tour ? Tu pourras en enregistrer une nouvelle tant que le tour est ouvert.")) submit([]); }}
                disabled={busy}
                className="h-9 px-4 bg-surface-2 border border-rouge/30 text-rouge rounded text-sm flex items-center gap-2 hover:bg-rouge/10"
              >
                <Trash2 className="w-4 h-4" /> Retirer ma mise
              </button>
            )}
          </div>
        </div>
      )}

      {auction.isOpen && !budget.hasBudget && (
        <p className="text-sm text-rouge">Aucun budget d&apos;hiver ne t&apos;a été attribué : contacte un admin.</p>
      )}

      {!auction.isOpen && myBids.length > 0 && (
        <div>
          <h3 className="font-serif text-base text-white mb-2 flex items-center gap-2">
            <Lock className="w-4 h-4 text-muted" /> Ma mise du tour {auction.currentRound} (verrouillée)
          </h3>
          <div className="bg-surface rounded-lg border border-white/[0.07]">
            {myBids.map((b) => (
              <div key={b.playerInId} className="flex items-center gap-2 px-4 py-2 border-b border-white/[0.04] last:border-b-0 text-sm">
                <span className="text-white flex-1 truncate">{b.playerInName}</span>
                <span className="text-xs text-muted truncate">contre {b.playerOutName}</span>
                <span className="text-blue-400 font-bold tabular-nums">{b.amount}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <h3 className="font-serif text-base text-white mb-2">Mon effectif à la J{effectDay}</h3>
        <div className="bg-surface rounded-lg border border-white/[0.07] grid sm:grid-cols-2">
          {LINE_ORDER.flatMap((line) => squad.filter((s) => s.line === line)).map((s) => (
            <div key={s.playerId} className="flex items-center gap-2 px-4 py-1.5 border-b border-white/[0.04] text-sm">
              <span className="text-[10px] text-muted w-8">{LINE_SHORT[s.line]}</span>
              <span className="text-white flex-1 truncate">{s.playerName}</span>
              <span className="text-[10px] text-muted truncate">{s.clubName}</span>
            </div>
          ))}
        </div>
      </div>

      {roundsDone.map((round) => (
        <div key={round}>
          <h3 className="font-serif text-base text-white mb-2">Résultats du tour {round}</h3>
          <div className="bg-surface rounded-lg border border-white/[0.07] overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-muted border-b border-white/[0.07]">
                  <th className="text-left px-3 py-2">Participant</th>
                  <th className="text-left px-3 py-2">Entrant</th>
                  <th className="text-left px-3 py-2">Sortant</th>
                  <th className="text-right px-3 py-2">Pts</th>
                  <th className="text-right px-3 py-2">Issue</th>
                </tr>
              </thead>
              <tbody>
                {publicBids
                  .filter((b) => b.round === round)
                  .sort((a, b) => a.playerInName.localeCompare(b.playerInName, "fr") || b.amount - a.amount)
                  .map((b) => (
                    <tr key={`${b.userId}-${b.playerInId}`} className={`border-b border-white/[0.04] ${b.status === "won" ? "bg-vert/5" : ""}`}>
                      <td className="px-3 py-1.5 text-muted">{b.userName}</td>
                      <td className="px-3 py-1.5 text-white">{b.playerInName}</td>
                      <td className="px-3 py-1.5 text-muted">{b.playerOutName ?? "-"}</td>
                      <td className="px-3 py-1.5 text-right text-blue-400 tabular-nums">{b.amount}</td>
                      <td className={`px-3 py-1.5 text-right text-xs ${STATUS_LABEL[b.status]?.cls ?? "text-muted"}`}>
                        {STATUS_LABEL[b.status]?.label ?? b.status}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}
