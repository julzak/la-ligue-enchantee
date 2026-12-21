/**
 * Contrôle de forme d'une compo avant toute écriture (code review 2026-12-21,
 * M4). TEAM_DAY est en MyISAM : la route supprime l'ancienne compo puis insère
 * la nouvelle, sans transaction possible. Un joueur en double faisait échouer
 * l'insertion sur la clé primaire APRÈS la suppression, et la compo du
 * participant disparaissait. On refuse donc ces cas avant d'écrire.
 */
export function findLineupShapeError(starters: { playerId: number; indx: number }[]): string | null {
  if (starters.length !== 11) return "Exactement 11 titulaires requis";
  const ids = new Set<number>();
  for (const s of starters) {
    if (!Number.isInteger(s.playerId) || s.playerId <= 0) return "Joueur invalide dans la composition";
    if (ids.has(s.playerId)) return "Un même joueur figure deux fois dans la composition";
    ids.add(s.playerId);
  }
  return null;
}
