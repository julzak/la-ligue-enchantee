// Mercato d'hiver : règles PURES (docs/regles-encheres.md §5, spec du
// 2026-12-21). Aucune dépendance DB ou React : importable par les routes
// /api/mercato-hiver, /api/admin/mercato-hiver, l'UI participant et vitest.
//
// Séparé du moteur d'été (auction-engine.ts) : l'hiver n'a ni quota de
// 13 joueurs, ni pénalité de composition, ni complétion d'office. Une mise
// non conforme est REFUSÉE à l'enregistrement (§5.3), jamais pénalisée.

import type { Line } from "./auction-engine";

export type { Line };

/** Quotas d'effectif (§5.3), identiques à l'effectif d'été (règle 2.1). */
export const WINTER_SQUAD_LIMITS: Record<Line, { min: number; max: number }> = {
  GK: { min: 1, max: 1 },
  DEF: { min: 3, max: 6 },
  MID: { min: 3, max: 6 },
  ATT: { min: 1, max: 4 },
};

const LINES: Line[] = ["GK", "DEF", "MID", "ATT"];

export const LINE_LABEL: Record<Line, string> = {
  GK: "gardien",
  DEF: "défenseurs",
  MID: "milieux",
  ATT: "attaquants",
};

// ── Budget (§5.1) ──────────────────────────────────────────────────────────

export interface WinterBudgetRow {
  userId: number;
  totalPoints: number;
  rank: number;
  budget: number;
}

/** Barème : 1er = 10, puis +2 par rang. */
export function budgetForRank(rank: number): number {
  return 10 + (rank - 1) * 2;
}

/**
 * Classement au rang partagé (compétition : 1, 2, 3, 3, 5) puis budget.
 * Un membre sans aucune ligne de stats compte pour 0 point.
 * `totals` est indexé par userId ; `participantIds` liste tous les membres.
 */
export function computeWinterBudgets(
  participantIds: number[],
  totals: Map<number, number>
): WinterBudgetRow[] {
  // Arrondi au dixième : PTS_TOT est décimal, deux totaux affichés égaux
  // doivent être traités comme une égalité.
  const rows = Array.from(new Set(participantIds)).map((userId) => ({
    userId,
    totalPoints: Math.round((totals.get(userId) ?? 0) * 10) / 10,
  }));
  rows.sort((a, b) => b.totalPoints - a.totalPoints || a.userId - b.userId);
  const out: WinterBudgetRow[] = [];
  rows.forEach((r, i) => {
    const prev = out[i - 1];
    const rank = prev && prev.totalPoints === r.totalPoints ? prev.rank : i + 1;
    out.push({ ...r, rank, budget: budgetForRank(rank) });
  });
  return out;
}

// ── Validation d'une mise (§5.3) ───────────────────────────────────────────

export interface WinterBidInput {
  playerInId: number;
  playerOutId: number;
  amount: number;
}

export interface WinterValidationContext {
  /** Budget restant (budget attribué − acquisitions d'hiver). */
  remainingBudget: number;
  /** Effectif du participant à la journée d'effet : id → ligne. */
  squad: Map<number, Line>;
  /** Ligne de chaque joueur recruté (id → ligne). */
  inLines: Map<number, Line>;
  /** Joueurs recrutés libres dans la ligue (absents de tout effectif). */
  freePlayerIds: Set<number>;
}

/**
 * Pire cas des quotas : chaque transfert peut être gagné ou non au
 * dépouillement. Pour une ligne L, le maximum atteignable est l'effectif
 * actuel + les recrues de L dont le sortant n'est pas de L ; le minimum est
 * l'effectif − les sortants de L dont la recrue n'est pas de L. Une ligne déjà
 * hors quota avant la mise n'est bloquante que si la mise l'aggrave.
 */
export function findQuotaError(
  squad: Map<number, Line>,
  transfers: { inLine: Line; outLine: Line }[]
): string | null {
  const count: Record<Line, number> = { GK: 0, DEF: 0, MID: 0, ATT: 0 };
  squad.forEach((line) => { count[line]++; });
  for (const line of LINES) {
    const gain = transfers.filter((t) => t.inLine === line && t.outLine !== line).length;
    const loss = transfers.filter((t) => t.outLine === line && t.inLine !== line).length;
    const { min, max } = WINTER_SQUAD_LIMITS[line];
    const worstMax = count[line] + gain;
    const worstMin = count[line] - loss;
    if (gain > 0 && worstMax > max && worstMax > count[line]) {
      return `Quota dépassé : tu pourrais finir avec ${worstMax} ${LINE_LABEL[line]} (maximum ${max}) si toutes ces recrues sont gagnées.`;
    }
    if (loss > 0 && worstMin < min && worstMin < count[line]) {
      return `Quota non tenu : tu pourrais finir avec ${worstMin} ${LINE_LABEL[line]} (minimum ${min}) si seuls ces départs sont appliqués.`;
    }
  }
  return null;
}

/**
 * Contrôle mise par mise (précision de Pierre du 2026-12-21) : on ajoute les
 * transferts un à un dans l'ordre de la mise et on s'arrête au premier qui
 * crée un scénario hors quota (pire cas sur les transferts déjà acceptés plus
 * celui-ci). C'est ce transfert qui est bloqué. Le pire cas ne fait que
 * croître quand on ajoute un transfert, donc les suivants n'ont pas besoin
 * d'être examinés.
 */
export function findBlockingTransfer(
  squad: Map<number, Line>,
  transfers: { inLine: Line; outLine: Line }[]
): { index: number; message: string } | null {
  for (let i = 0; i < transfers.length; i++) {
    const err = findQuotaError(squad, transfers.slice(0, i + 1));
    if (err) return { index: i, message: err };
  }
  return null;
}

/** Première erreur bloquante de la mise, ou null si elle est enregistrable. */
export function validateWinterBids(
  bids: WinterBidInput[],
  ctx: WinterValidationContext
): string | null {
  for (const b of bids) {
    if (!Number.isInteger(b.amount) || b.amount < 1) {
      return "Chaque mise doit être un nombre entier de points, au moins 1.";
    }
    if (!b.playerInId || !b.playerOutId) {
      return "Chaque recrue doit désigner un joueur à libérer (1 IN = 1 OUT).";
    }
  }
  const ins = new Set<number>();
  const outs = new Set<number>();
  for (const b of bids) {
    if (ins.has(b.playerInId)) return "Un même joueur figure deux fois dans ta mise.";
    ins.add(b.playerInId);
    if (outs.has(b.playerOutId)) {
      return "Un joueur à libérer ne peut figurer que sur une seule ligne de ta mise.";
    }
    outs.add(b.playerOutId);
  }
  for (const b of bids) {
    if (!ctx.squad.has(b.playerOutId)) {
      return "Le joueur à libérer ne fait pas partie de ton effectif.";
    }
    if (ctx.squad.has(b.playerInId) || !ctx.freePlayerIds.has(b.playerInId)) {
      return "Un joueur de ta mise n'est pas libre dans la ligue.";
    }
    if (!ctx.inLines.has(b.playerInId)) return "Joueur inconnu dans ta mise.";
  }
  const total = bids.reduce((s, b) => s + b.amount, 0);
  if (total > ctx.remainingBudget) {
    return `Ta mise totale (${total} pts) dépasse ton budget restant (${ctx.remainingBudget} pts).`;
  }
  const blocking = findBlockingTransfer(
    ctx.squad,
    bids.map((b) => ({ inLine: ctx.inLines.get(b.playerInId)!, outLine: ctx.squad.get(b.playerOutId)! }))
  );
  return blocking ? `Transfert n°${blocking.index + 1} bloqué. ${blocking.message}` : null;
}

// ── Dépouillement (§5.4) ───────────────────────────────────────────────────

export interface WinterPendingBid {
  id: number;
  userId: number;
  playerInId: number;
  amount: number;
}

export type WinterOutcome = "won" | "lost" | "tie";

/**
 * Attribution par joueur : la plus haute mise gagne ; égalité au plus haut =
 * personne (« tie », points rendus), les mises inférieures sont perdues.
 * Aucun aléatoire (tirage au sort retiré, §7 du 2026-06-10 et 2026-12-21).
 */
export function resolveWinterRound(bids: WinterPendingBid[]): Map<number, WinterOutcome> {
  const byPlayer = new Map<number, WinterPendingBid[]>();
  for (const b of bids) {
    const arr = byPlayer.get(b.playerInId) ?? [];
    arr.push(b);
    byPlayer.set(b.playerInId, arr);
  }
  const outcome = new Map<number, WinterOutcome>();
  byPlayer.forEach((list) => {
    const top = Math.max(...list.map((b) => b.amount));
    const topBids = list.filter((b) => b.amount === top);
    for (const b of list) {
      if (b.amount < top) outcome.set(b.id, "lost");
      else outcome.set(b.id, topBids.length === 1 ? "won" : "tie");
    }
  });
  return outcome;
}
