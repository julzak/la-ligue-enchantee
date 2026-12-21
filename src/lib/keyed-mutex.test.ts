import { describe, it, expect } from "vitest";
import { withKeyLock } from "./keyed-mutex";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Reproduit le contrôle « joueur libre » puis l'écriture, avec une pause
// entre les deux comme les requêtes DB réelles.
async function takeFreePlayer(store: Set<number>, playerId: number, lock: boolean) {
  const run = async () => {
    const free = !store.has(playerId);
    await sleep(5);
    if (!free) return false;
    store.add(playerId);
    return true;
  };
  return lock ? withKeyLock("joker:39", run) : run();
}

describe("verrou par ligue des jokers", () => {
  it("deux demandes simultanées sur le même joueur libre : une seule passe", async () => {
    const team = new Set<number>();
    const r = await Promise.all([takeFreePlayer(team, 7, true), takeFreePlayer(team, 7, true)]);
    expect(r.filter(Boolean)).toHaveLength(1);
  });

  it("sanity : sans verrou, les deux passaient", async () => {
    const team = new Set<number>();
    const r = await Promise.all([takeFreePlayer(team, 7, false), takeFreePlayer(team, 7, false)]);
    expect(r.filter(Boolean)).toHaveLength(2);
  });

  it("une erreur libère le verrou pour la suite", async () => {
    await expect(withKeyLock("k", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(await withKeyLock("k", async () => 42)).toBe(42);
  });

  it("deux ligues différentes ne s'attendent pas", async () => {
    const order: string[] = [];
    await Promise.all([
      withKeyLock("joker:39", async () => { await sleep(20); order.push("39"); }),
      withKeyLock("joker:40", async () => { order.push("40"); }),
    ]);
    expect(order).toEqual(["40", "39"]);
  });
});
