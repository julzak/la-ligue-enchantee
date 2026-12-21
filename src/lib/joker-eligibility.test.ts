import { describe, it, expect } from "vitest";
import { jokerIneligibilityReason } from "./joker-eligibility";

const base = { clubId: 5, seasonId: 10, position: "Attaquant", link: null };

describe("éligibilité du joueur entrant d'un joker", () => {
  it("accepte un joueur de champ de la saison", () => {
    expect(jokerIneligibilityReason(base, 10)).toBeNull();
  });
  it("accepte le pseudo-joueur Gardiens [Club]", () => {
    expect(jokerIneligibilityReason({ ...base, position: "Gardien", link: "gardiens_marseille" }, 10)).toBeNull();
  });
  it("refuse un gardien nommé", () => {
    expect(jokerIneligibilityReason({ ...base, position: "Gardien", link: "mandanda" }, 10)).toMatch(/par club/);
  });
  it("refuse un joueur d'une autre saison", () => {
    expect(jokerIneligibilityReason({ ...base, seasonId: 9 }, 10)).toMatch(/saison/);
  });
  it("refuse un id inexistant ou sans club", () => {
    expect(jokerIneligibilityReason(null, 10)).toMatch(/inconnu/);
    expect(jokerIneligibilityReason({ ...base, clubId: 0 }, 10)).toMatch(/inconnu/);
  });
  it("mode legacy (joueurs non scopés) : la saison n'est pas contrôlée", () => {
    expect(jokerIneligibilityReason({ ...base, seasonId: null }, null)).toBeNull();
  });
  it("sanity : l'ancien contrôle (« pas dans TEAM » seulement) acceptait le gardien nommé", () => {
    const oldCheck = (takenIds: Set<number>, id: number) => !takenIds.has(id);
    expect(oldCheck(new Set(), 1234)).toBe(true);
    expect(jokerIneligibilityReason({ ...base, position: "Gardien", link: "mandanda" }, 10)).not.toBeNull();
  });
});
