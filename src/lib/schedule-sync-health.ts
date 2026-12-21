/**
 * Santé de la synchro du calendrier (code review 2026-12-21, M10). Le cron de
 * 6h échouait en silence (une ligne WARN dans un log que personne ne lit) alors
 * que les verrous de compo dépendent de MATCH_SCHEDULE. Chaque synchro (cron ou
 * bouton admin) écrit son résultat dans un petit fichier ; l'admin affiche un
 * bandeau quand la dernière réussite date de plus de 48 h.
 */
import { promises as fs } from "fs";
import path from "path";

export interface ScheduleSyncStatus {
  lastAttemptAt: string;
  lastAttemptOk: boolean;
  lastSuccessAt: string | null;
}

const STATUS_FILE = path.join(process.cwd(), "tmp", "schedule-sync-status.json");
export const SCHEDULE_SYNC_MAX_AGE_HOURS = 48;

export async function readScheduleSyncStatus(): Promise<ScheduleSyncStatus | null> {
  try {
    return JSON.parse(await fs.readFile(STATUS_FILE, "utf8")) as ScheduleSyncStatus;
  } catch {
    return null;
  }
}

export async function recordScheduleSync(ok: boolean, now = new Date()): Promise<void> {
  try {
    const prev = await readScheduleSyncStatus();
    const next: ScheduleSyncStatus = {
      lastAttemptAt: now.toISOString(),
      lastAttemptOk: ok,
      lastSuccessAt: ok ? now.toISOString() : prev?.lastSuccessAt ?? null,
    };
    await fs.mkdir(path.dirname(STATUS_FILE), { recursive: true });
    await fs.writeFile(STATUS_FILE, JSON.stringify(next));
  } catch (e) {
    // Ne jamais faire échouer une synchro pour un fichier de statut.
    console.error("[schedule-sync-health] écriture du statut impossible:", (e as Error).message);
  }
}

/** Message d'alerte pour l'admin, ou null si tout va bien (ou si aucun statut n'existe encore). */
export function scheduleSyncAlert(status: ScheduleSyncStatus | null, now = new Date()): string | null {
  if (!status) return null;
  const last = status.lastSuccessAt ? new Date(status.lastSuccessAt) : null;
  const ageHours = last ? (now.getTime() - last.getTime()) / 3_600_000 : Infinity;
  if (ageHours <= SCHEDULE_SYNC_MAX_AGE_HOURS) return null;
  const since = last
    ? `depuis le ${last.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}`
    : "depuis la mise en place du suivi";
  return `Calendrier Ligue 1 non synchronisé ${since} : les heures de fermeture des compos peuvent être fausses. Relance la synchro depuis Nouvelle saison et vérifie le token football-data.org (Configuration).`;
}
