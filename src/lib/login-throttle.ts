/**
 * Limite d'essais de connexion (code review 2026-12-21, constat C1).
 *
 * Mémoire du process : suffisant avec une seule instance pm2. Un redémarrage
 * remet les compteurs à zéro, ce qui est acceptable.
 * Seuls les ÉCHECS comptent ; une connexion réussie efface le compteur du
 * pseudo. Deux compteurs : par pseudo (protège un compte visé) et par IP
 * (freine un balayage de tous les pseudos), avec un seuil IP plus large car
 * plusieurs joueurs peuvent partager une box.
 */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const MAX_FAILS_PER_LOGIN = 5;
export const MAX_FAILS_PER_IP = 20;
export const TOO_MANY_ATTEMPTS = "TOO_MANY_ATTEMPTS";

interface Bucket { count: number; firstAt: number }

export class LoginThrottle {
  private buckets = new Map<string, Bucket>();
  constructor(private now: () => number = Date.now) {}

  private live(key: string): Bucket | null {
    const b = this.buckets.get(key);
    if (!b) return null;
    if (this.now() - b.firstAt >= LOGIN_WINDOW_MS) {
      this.buckets.delete(key);
      return null;
    }
    return b;
  }

  isBlocked(login: string, ip: string | null): boolean {
    const l = this.live(loginKey(login));
    if (l && l.count >= MAX_FAILS_PER_LOGIN) return true;
    if (ip) {
      const i = this.live(ipKey(ip));
      if (i && i.count >= MAX_FAILS_PER_IP) return true;
    }
    return false;
  }

  recordFailure(login: string, ip: string | null): void {
    for (const key of ip ? [loginKey(login), ipKey(ip)] : [loginKey(login)]) {
      const b = this.live(key);
      if (b) b.count++;
      else this.buckets.set(key, { count: 1, firstAt: this.now() });
    }
    // Ménage léger pour borner la mémoire face à un balayage.
    if (this.buckets.size > 5000) {
      this.buckets.forEach((b, k) => {
        if (this.now() - b.firstAt >= LOGIN_WINDOW_MS) this.buckets.delete(k);
      });
    }
  }

  recordSuccess(login: string): void {
    this.buckets.delete(loginKey(login));
  }
}

function loginKey(login: string): string {
  return "l:" + login.replace(/\s+/g, " ").trim().toLowerCase();
}
function ipKey(ip: string): string {
  return "i:" + ip;
}

/** IP du client derrière Caddy (premier élément de X-Forwarded-For). */
export function clientIp(headers: Record<string, unknown> | undefined): string | null {
  const raw = headers?.["x-forwarded-for"] ?? headers?.["x-real-ip"];
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (typeof v !== "string" || !v) return null;
  return v.split(",")[0].trim() || null;
}

export const loginThrottle = new LoginThrottle();
