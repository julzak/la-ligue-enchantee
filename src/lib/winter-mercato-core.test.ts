import { describe, it, expect } from "vitest";
import {
  computeWinterBudgets,
  budgetForRank,
  findQuotaError,
  findBlockingTransfer,
  validateWinterBids,
  resolveWinterRound,
  type Line,
  type WinterValidationContext,
} from "./winter-mercato-core";

// Effectif type de 13 : 1 GK, 4 DEF, 5 MIL, 3 ATT (ids 1..13).
function squad13(): Map<number, Line> {
  const m = new Map<number, Line>();
  m.set(1, "GK");
  [2, 3, 4, 5].forEach((id) => m.set(id, "DEF"));
  [6, 7, 8, 9, 10].forEach((id) => m.set(id, "MID"));
  [11, 12, 13].forEach((id) => m.set(id, "ATT"));
  return m;
}

function ctx(over: Partial<WinterValidationContext> = {}): WinterValidationContext {
  return {
    remainingBudget: 20,
    squad: squad13(),
    inLines: new Map<number, Line>([[101, "DEF"], [102, "ATT"], [103, "MID"], [104, "GK"], [105, "ATT"]]),
    freePlayerIds: new Set([101, 102, 103, 104, 105]),
    ...over,
  };
}

describe("budget §5.1 : classement au rang partagé", () => {
  it("barème 10 puis +2 par rang", () => {
    expect([1, 2, 3, 18].map(budgetForRank)).toEqual([10, 12, 14, 44]);
  });

  it("égalité de points = même budget, le suivant saute un rang", () => {
    const rows = computeWinterBudgets([1, 2, 3, 4, 5], new Map([[1, 300], [2, 250], [3, 250], [4, 200]]));
    expect(rows.map((r) => [r.userId, r.rank, r.budget])).toEqual([
      [1, 1, 10], [2, 2, 12], [3, 2, 12], [4, 4, 16], [5, 5, 18],
    ]);
  });

  it("sanity : l'ancien calcul (rang = index) donnait des budgets différents à deux ex aequo", () => {
    const legacy = (n: number) => Array.from({ length: n }, (_, i) => 10 + i * 2);
    const rows = computeWinterBudgets([1, 2, 3], new Map([[1, 100], [2, 100], [3, 50]]));
    expect(legacy(3)[0]).not.toBe(legacy(3)[1]); // le bug que ce test garde
    expect(rows[0].budget).toBe(rows[1].budget);
  });
});

describe("validation §5.3", () => {
  it("accepte une mise conforme, poste libre (DEF contre ATT)", () => {
    expect(validateWinterBids([{ playerInId: 101, playerOutId: 11, amount: 5 }], ctx())).toBeNull();
  });

  it("refuse un dépassement de budget", () => {
    expect(validateWinterBids(
      [{ playerInId: 101, playerOutId: 2, amount: 15 }, { playerInId: 102, playerOutId: 11, amount: 6 }],
      ctx()
    )).toMatch(/dépasse ton budget/);
  });

  it("refuse un même sortant sur deux lignes", () => {
    expect(validateWinterBids(
      [{ playerInId: 101, playerOutId: 2, amount: 1 }, { playerInId: 103, playerOutId: 2, amount: 1 }],
      ctx()
    )).toMatch(/une seule ligne/);
  });

  it("refuse un sortant absent de l'effectif", () => {
    expect(validateWinterBids([{ playerInId: 101, playerOutId: 999, amount: 1 }], ctx())).toMatch(/ton effectif/);
  });

  it("refuse une recrue non libre", () => {
    expect(validateWinterBids(
      [{ playerInId: 101, playerOutId: 2, amount: 1 }],
      ctx({ freePlayerIds: new Set() })
    )).toMatch(/pas libre/);
  });

  it("refuse une recrue en double et un montant nul", () => {
    expect(validateWinterBids(
      [{ playerInId: 101, playerOutId: 2, amount: 1 }, { playerInId: 101, playerOutId: 3, amount: 1 }],
      ctx()
    )).toMatch(/deux fois/);
    expect(validateWinterBids([{ playerInId: 101, playerOutId: 2, amount: 0 }], ctx())).toMatch(/au moins 1/);
  });

  it("refuse un 2e gardien (GK contre DEF)", () => {
    expect(validateWinterBids([{ playerInId: 104, playerOutId: 2, amount: 1 }], ctx())).toMatch(/gardien/);
  });

  it("accepte gardien contre gardien", () => {
    expect(validateWinterBids([{ playerInId: 104, playerOutId: 1, amount: 1 }], ctx())).toBeNull();
  });
});

describe("quotas au pire cas (gagné ou perdu au dépouillement)", () => {
  it("bloque si un sous-ensemble de transferts gagnés dépasse un quota", () => {
    // 3 ATT : ATT contre DEF (+1 ATT) et DEF contre ATT (-1 ATT) se compensent
    // si les deux passent, mais si seul le premier passe : 4 ATT (ok) ;
    // avec 4 ATT au départ, le premier seul donnerait 5 → refus.
    const s = squad13();
    s.set(10, "ATT"); // 1 GK, 4 DEF, 4 MIL, 4 ATT
    const err = findQuotaError(s, [
      { inLine: "ATT", outLine: "DEF" },
      { inLine: "DEF", outLine: "ATT" },
    ]);
    expect(err).toMatch(/5 attaquants/);
  });

  it("sanity : une vérification sur l'état final seul (tous gagnés) laissait passer ce cas", () => {
    const s = squad13();
    s.set(10, "ATT");
    const finalOnly = (sq: Map<number, Line>, t: { inLine: Line; outLine: Line }[]) => {
      const c: Record<Line, number> = { GK: 0, DEF: 0, MID: 0, ATT: 0 };
      sq.forEach((l) => c[l]++);
      t.forEach((x) => { c[x.inLine]++; c[x.outLine]--; });
      return c.ATT <= 4;
    };
    expect(finalOnly(s, [{ inLine: "ATT", outLine: "DEF" }, { inLine: "DEF", outLine: "ATT" }])).toBe(true);
  });

  it("bloque un minimum non tenu (dernier défenseur au-dessus de 3)", () => {
    const s = squad13();
    s.set(5, "MID"); // 3 DEF
    expect(findQuotaError(s, [{ inLine: "MID", outLine: "DEF" }])).toMatch(/2 défenseurs/);
  });

  it("une ligne déjà hors quota ne bloque que si la mise l'aggrave", () => {
    const s = squad13();
    s.set(9, "ATT");
    s.set(10, "ATT"); // 5 ATT (legacy)
    expect(findQuotaError(s, [{ inLine: "MID", outLine: "ATT" }])).toBeNull();
    expect(findQuotaError(s, [{ inLine: "ATT", outLine: "DEF" }])).toMatch(/6 attaquants/);
    expect(findQuotaError(s, [{ inLine: "DEF", outLine: "ATT" }])).toBeNull();
  });
});

describe("dépouillement §5.4", () => {
  it("plus haute mise gagne, les autres perdent", () => {
    const r = resolveWinterRound([
      { id: 1, userId: 10, playerInId: 500, amount: 8 },
      { id: 2, userId: 11, playerInId: 500, amount: 5 },
    ]);
    expect(r.get(1)).toBe("won");
    expect(r.get(2)).toBe("lost");
  });

  it("égalité au plus haut = personne, mises inférieures perdues", () => {
    const r = resolveWinterRound([
      { id: 1, userId: 10, playerInId: 500, amount: 8 },
      { id: 2, userId: 11, playerInId: 500, amount: 8 },
      { id: 3, userId: 12, playerInId: 500, amount: 3 },
    ]);
    expect([r.get(1), r.get(2), r.get(3)]).toEqual(["tie", "tie", "lost"]);
  });

  it("sanity : résultat déterministe (l'ancien tirage au sort attribuait l'égalité au hasard)", () => {
    const bids = [
      { id: 1, userId: 10, playerInId: 500, amount: 8 },
      { id: 2, userId: 11, playerInId: 500, amount: 8 },
    ];
    for (let i = 0; i < 20; i++) {
      const r = resolveWinterRound(bids);
      expect(Array.from(r.values()).includes("won")).toBe(false);
    }
  });
});

describe("contrôle mise par mise (précision de Pierre, 2026-12-21)", () => {
  // Exemple de Pierre : 3 ATT. ATT contre MIL, ATT contre MIL, MIL contre ATT.
  // Si les deux premiers passent et pas le 3e : 5 ATT. C'est le 2e qui est bloqué.
  const pierre = [
    { inLine: "ATT" as Line, outLine: "MID" as Line },
    { inLine: "ATT" as Line, outLine: "MID" as Line },
    { inLine: "MID" as Line, outLine: "ATT" as Line },
  ];

  it("désigne le 2e transfert dans l'exemple de Pierre", () => {
    const r = findBlockingTransfer(squad13(), pierre);
    expect(r?.index).toBe(1);
    expect(r?.message).toMatch(/5 attaquants/);
  });

  it("le 1er transfert seul reste enregistrable", () => {
    expect(findBlockingTransfer(squad13(), pierre.slice(0, 1))).toBeNull();
  });

  it("le refus serveur nomme le transfert bloqué", () => {
    const err = validateWinterBids(
      [
        { playerInId: 101, playerOutId: 6, amount: 1 },
        { playerInId: 102, playerOutId: 7, amount: 1 },
        { playerInId: 103, playerOutId: 11, amount: 1 },
      ],
      ctx({ inLines: new Map<number, Line>([[101, "ATT"], [102, "ATT"], [103, "MID"]]) })
    );
    expect(err).toMatch(/^Transfert n°2 bloqué/);
  });

  it("sanity : un contrôle sur l'ensemble au solde net (+2 ATT -1 ATT = 4) laissait passer l'exemple", () => {
    const net = 3 + pierre.filter((t) => t.inLine === "ATT").length - pierre.filter((t) => t.outLine === "ATT").length;
    expect(net).toBe(4);
  });
});
