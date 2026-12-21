import { describe, it, expect } from "vitest";
import { publishDayError, shouldGenerateChronicle } from "./publish-guard";

describe("garde-fou de publication", () => {
  it("accepte une journée avec des notes", () => {
    expect(publishDayError(15, 230, 14)).toBeNull();
  });
  it("refuse une journée sans aucune note (faute de frappe)", () => {
    expect(publishDayError(16, 0, 15)).toMatch(/Aucune note/);
  });
  it("accepte une journée incomplète (quelques notes seulement)", () => {
    expect(publishDayError(15, 12, 14)).toBeNull();
  });
  it("refuse de sauter une journée (J16 alors que la dernière publiée est J14)", () => {
    expect(publishDayError(16, 200, 14)).toMatch(/J15 avant la J16/);
  });
  it("accepte de republier une ancienne journée (correction de note)", () => {
    expect(publishDayError(12, 200, 15)).toBeNull();
  });
  it("accepte la J1 en début de saison (aucune journée publiée)", () => {
    expect(publishDayError(1, 200, 0)).toBeNull();
  });
  it("refuse un numéro invalide", () => {
    expect(publishDayError(0, 10, 14)).toMatch(/invalide/);
    expect(publishDayError("15", 10, 14)).toMatch(/invalide/);
    expect(publishDayError(15.5, 10, 14)).toMatch(/invalide/);
  });
  it("sanity : l'ancien contrôle (if (!day)) laissait passer J16 sans notes", () => {
    const oldGuard = (d: number) => !d;
    expect(oldGuard(16)).toBe(false);
    expect(publishDayError(16, 0, 15)).not.toBeNull();
  });
});

describe("chronique de Lia à la publication", () => {
  it("régénère pour la dernière journée publiée", () => {
    expect(shouldGenerateChronicle(15, 15)).toBe(true);
  });
  it("ne régénère pas quand on republie une ancienne journée", () => {
    expect(shouldGenerateChronicle(12, 15)).toBe(false);
  });
});
