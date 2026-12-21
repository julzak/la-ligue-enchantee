import { describe, it, expect } from "vitest";
import { findLineupShapeError } from "./lineup-validation";

const eleven = Array.from({ length: 11 }, (_, i) => ({ playerId: 100 + i, indx: i + 1 }));

describe("forme d'une compo avant écriture", () => {
  it("accepte 11 joueurs distincts", () => {
    expect(findLineupShapeError(eleven)).toBeNull();
  });
  it("refuse un joueur en double", () => {
    const dup = eleven.map((s, i) => (i === 10 ? { ...s, playerId: 100 } : s));
    expect(findLineupShapeError(dup)).toMatch(/deux fois/);
  });
  it("refuse un id invalide", () => {
    expect(findLineupShapeError(eleven.map((s, i) => (i === 0 ? { ...s, playerId: 0 } : s)))).toMatch(/invalide/);
  });
  it("refuse un nombre de titulaires différent de 11", () => {
    expect(findLineupShapeError(eleven.slice(0, 10))).toMatch(/11/);
  });
  it("sanity : l'ancien contrôle (nombre seulement) laissait passer le doublon", () => {
    const dup = eleven.map((s, i) => (i === 10 ? { ...s, playerId: 100 } : s));
    expect(dup.length === 11).toBe(true);
    expect(findLineupShapeError(dup)).not.toBeNull();
  });
});
