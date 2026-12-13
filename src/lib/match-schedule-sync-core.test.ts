import { describe, it, expect } from "vitest";
import { isPostponedStatus } from "./match-schedule-sync-core";

// Données réelles football-data.org du 2026-12-13 09h14 UTC, J14 2026-2027 :
// statut TIMED et score null figés depuis le 11/12, alors que les matchs de
// vendredi et samedi étaient joués.
const J14_STALE = [
  { date: "2026-12-11", status: "TIMED", home: null, label: "Auxerre - Toulouse (vendredi, joué)" },
  { date: "2026-12-12", status: "TIMED", home: null, label: "PSG - Paris FC (samedi, joué)" },
  { date: "2026-12-12", status: "TIMED", home: null, label: "Nice - Lens (samedi, joué)" },
];
const SYNC_DAY = "2026-12-13";

// Ancienne règle, conservée ici UNIQUEMENT pour le sanity-check.
function legacyIsPostponed(status: string, homeScore: number | null, date: string, today: string): 0 | 1 {
  const s = status.toUpperCase();
  return s === "POSTPONED" || s === "SUSPENDED" || (homeScore === null && date < today) ? 1 : 0;
}

describe("statut reporté : seul un statut explicite de l'API compte", () => {
  it("sanity-check : l'ancienne règle marquait reportés les matchs joués de la J14", () => {
    for (const m of J14_STALE) expect(legacyIsPostponed(m.status, m.home, m.date, SYNC_DAY), m.label).toBe(1);
  });

  it("données API figées (TIMED, score null, date passée) : pas reporté", () => {
    for (const m of J14_STALE) expect(isPostponedStatus(m.status), m.label).toBe(0);
  });

  it("POSTPONED et SUSPENDED : reporté, quelle que soit la casse", () => {
    expect(isPostponedStatus("POSTPONED")).toBe(1);
    expect(isPostponedStatus("SUSPENDED")).toBe(1);
    expect(isPostponedStatus("postponed")).toBe(1);
  });

  it("autres statuts ou statut absent : pas reporté", () => {
    for (const s of ["SCHEDULED", "TIMED", "IN_PLAY", "PAUSED", "FINISHED", "AWARDED", "", null, undefined]) {
      expect(isPostponedStatus(s)).toBe(0);
    }
  });
});
