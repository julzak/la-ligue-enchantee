import { CLUB_GK_KEY_PREFIX } from "./club-goalkeeper";

/**
 * Éligibilité du joueur ENTRANT d'un joker, côté serveur (code review
 * 2026-12-21, M2). Mêmes règles que la recherche /api/admin/jokers/free, qui
 * ne filtrait que l'affichage : un id forgé passait.
 * - le joueur existe et appartient à un club (clubId > 0) ;
 * - il est de la saison courante quand les joueurs sont scopés par saison ;
 * - gardiens : seuls les pseudo-joueurs « Gardiens [Club] » (LINK `gardiens_*`)
 *   sont autorisés, jamais un gardien nommé (règle 2.1).
 */
export interface JokerCandidate {
  clubId: number;
  seasonId: number | null;
  position: string | null;
  link: string | null;
}

export function jokerIneligibilityReason(
  p: JokerCandidate | null,
  currentSeasonId: number | null
): string | null {
  if (!p || !p.clubId || p.clubId <= 0) return "Joueur inconnu.";
  if (currentSeasonId !== null && p.seasonId !== currentSeasonId) {
    return "Ce joueur n'est pas de la saison en cours.";
  }
  const isGk = (p.position ?? "").toLowerCase().includes("ardien");
  if (isGk && !(p.link ?? "").startsWith(CLUB_GK_KEY_PREFIX)) {
    return "Un gardien se prend par club (« Gardiens [Club] »), pas par joueur.";
  }
  return null;
}
