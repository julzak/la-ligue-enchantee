import { describe, it, expect } from "vitest";
import { toExcerpt } from "./forum-recent";

describe("extrait d'un message du forum", () => {
  it("retire le HTML et les espaces multiples", () => {
    expect(toExcerpt("<p>Hello&nbsp;<b>Blek</b></p>\n\n  le roc")).toBe("Hello Blek le roc");
  });
  it("coupe un message long avec une ellipse", () => {
    const out = toExcerpt("a".repeat(200), 20);
    expect(out.length).toBe(20);
    expect(out.endsWith("…")).toBe(true);
  });
  it("retire le markdown (gras, titres, citations)", () => {
    expect(toExcerpt("**Dimitri S** utilise un joker :\n\n> Sortie : **Ortega**")).toBe("Dimitri S utilise un joker : Sortie : Ortega");
  });
  it("garde un message court tel quel", () => {
    expect(toExcerpt("Magnifique")).toBe("Magnifique");
  });
});
