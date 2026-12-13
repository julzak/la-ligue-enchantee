// ── Statut « reporté » d'un match synchronisé depuis football-data.org ──────
// Un match n'est reporté QUE si l'API le dit explicitement (POSTPONED ou
// SUSPENDED). Avant le 2026-12-13, la synchro marquait aussi reporté tout match
// à date passée sans score : quand football-data a cessé de mettre à jour ses
// données (J14 2026-2027 : statut TIMED et score null figés depuis le 11/12),
// les matchs de vendredi et samedi, déjà joués, sont passés en « reporté » au
// cron de 6h. Un match reporté sans score sort du verrouillage
// (getLockedClubIds) : les titulaires redevenaient modifiables (signalement
// Pierre 2026-12-13). Un vrai report que l'API ne signale pas reste verrouillé
// à sa date d'origine (côté sûr) : l'admin le marque à la main.
export function isPostponedStatus(status: string | null | undefined): 0 | 1 {
  const s = (status ?? "").toUpperCase();
  return s === "POSTPONED" || s === "SUSPENDED" ? 1 : 0;
}
