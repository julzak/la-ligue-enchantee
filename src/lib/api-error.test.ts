import { describe, it, expect } from "vitest";
import { apiErrorDetail } from "./api-error";

describe("détail d'erreur renvoyé au navigateur", () => {
  it("masque une erreur Prisma (SQL, tables)", () => {
    const e = new Error("Invalid `prisma.$executeRawUnsafe()` invocation:\nRaw query failed. Code: `1062`. Message: `Duplicate entry '12-3' for key 'TEAM_DAY.PRIMARY'`");
    e.name = "PrismaClientKnownRequestError";
    expect(apiErrorDetail(e)).not.toMatch(/TEAM_DAY|Duplicate/);
  });
  it("masque aussi un message Prisma sous une Error générique", () => {
    expect(apiErrorDetail(new Error("Raw query failed. Code: `1054`. Message: `Unknown column 'x'`"))).not.toMatch(/Unknown column/);
  });
  it("garde un message métier", () => {
    expect(apiErrorDetail(new Error("Tour fermé"))).toBe("Tour fermé");
  });
  it("sanity : l'ancien calcul renvoyait la table au navigateur", () => {
    const msg = "Invalid invocation:\nRaw query failed. Message: `Duplicate entry for key 'TEAM_DAY.PRIMARY'`";
    expect(msg.split("\n").slice(-3).join(" ")).toMatch(/TEAM_DAY/);
    expect(apiErrorDetail(new Error(msg))).not.toMatch(/TEAM_DAY/);
  });
});
