import { describe, it, expect } from "vitest";
import { LoginThrottle, MAX_FAILS_PER_LOGIN, MAX_FAILS_PER_IP, LOGIN_WINDOW_MS, clientIp } from "./login-throttle";

function clock(start = 0) {
  let t = start;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

describe("limite d'essais de connexion", () => {
  it("bloque un pseudo après 5 échecs, quelle que soit l'IP", () => {
    const c = clock();
    const th = new LoginThrottle(c.now);
    for (let i = 0; i < MAX_FAILS_PER_LOGIN; i++) {
      expect(th.isBlocked("Thomas P", `1.1.1.${i}`)).toBe(false);
      th.recordFailure("Thomas P", `1.1.1.${i}`);
    }
    expect(th.isBlocked("thomas  p", "9.9.9.9")).toBe(true);
    expect(th.isBlocked("Martial", "9.9.9.9")).toBe(false);
  });

  it("se débloque après 15 minutes", () => {
    const c = clock();
    const th = new LoginThrottle(c.now);
    for (let i = 0; i < MAX_FAILS_PER_LOGIN; i++) th.recordFailure("Kazu", null);
    expect(th.isBlocked("Kazu", null)).toBe(true);
    c.advance(LOGIN_WINDOW_MS);
    expect(th.isBlocked("Kazu", null)).toBe(false);
  });

  it("une connexion réussie efface les échecs du pseudo", () => {
    const th = new LoginThrottle(clock().now);
    for (let i = 0; i < MAX_FAILS_PER_LOGIN - 1; i++) th.recordFailure("Kazu", null);
    th.recordSuccess("Kazu");
    th.recordFailure("Kazu", null);
    expect(th.isBlocked("Kazu", null)).toBe(false);
  });

  it("bloque une IP qui balaie beaucoup de pseudos", () => {
    const th = new LoginThrottle(clock().now);
    for (let i = 0; i < MAX_FAILS_PER_IP; i++) th.recordFailure(`pseudo${i}`, "6.6.6.6");
    expect(th.isBlocked("pseudo-neuf", "6.6.6.6")).toBe(true);
    expect(th.isBlocked("pseudo-neuf", "7.7.7.7")).toBe(false);
  });

  it("sanity : sans limite (ancien comportement), 100 essais sur un pseudo passaient tous", () => {
    let blocked = 0;
    const oldBehaviour = { isBlocked: () => false };
    for (let i = 0; i < 100; i++) if (oldBehaviour.isBlocked()) blocked++;
    expect(blocked).toBe(0);
    const th = new LoginThrottle(clock().now);
    let refused = 0;
    for (let i = 0; i < 100; i++) {
      if (th.isBlocked("Admin", "5.5.5.5")) { refused++; continue; }
      th.recordFailure("Admin", "5.5.5.5");
    }
    expect(refused).toBe(100 - MAX_FAILS_PER_LOGIN);
  });

  it("lit l'IP derrière le proxy", () => {
    expect(clientIp({ "x-forwarded-for": "8.8.8.8, 10.0.0.1" })).toBe("8.8.8.8");
    expect(clientIp({})).toBeNull();
  });
});
