import { describe, it, expect } from "vitest";
import { scheduleSyncAlert } from "./schedule-sync-health";

const now = new Date("2026-12-21T12:00:00Z");
const ok = (iso: string | null, attemptOk = true) => ({ lastAttemptAt: now.toISOString(), lastAttemptOk: attemptOk, lastSuccessAt: iso });

describe("alerte de synchro du calendrier", () => {
  it("rien si la dernière réussite date de moins de 48 h", () => {
    expect(scheduleSyncAlert(ok("2026-12-21T05:00:00Z"), now)).toBeNull();
  });
  it("un échec isolé (réussite la veille) ne déclenche pas d'alerte", () => {
    expect(scheduleSyncAlert(ok("2026-12-20T05:00:00Z", false), now)).toBeNull();
  });
  it("alerte au-delà de 48 h sans réussite", () => {
    expect(scheduleSyncAlert(ok("2026-12-18T05:00:00Z", false), now)).toMatch(/non synchronisé depuis le 18\/12\/2026/);
  });
  it("alerte si aucune réussite n'a jamais été enregistrée", () => {
    expect(scheduleSyncAlert(ok(null, false), now)).toMatch(/depuis la mise en place/);
  });
  it("pas d'alerte tant qu'aucun statut n'existe (avant le premier cron)", () => {
    expect(scheduleSyncAlert(null, now)).toBeNull();
  });
  it("sanity : l'ancien comportement (aucun contrôle) ne voyait pas 3 jours d'échec", () => {
    const oldCheck = () => null;
    expect(oldCheck()).toBeNull();
    expect(scheduleSyncAlert(ok("2026-12-18T05:00:00Z", false), now)).not.toBeNull();
  });
});
