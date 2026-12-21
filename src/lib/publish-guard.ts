/**
 * Garde-fou de publication (code review 2026-12-21, M7). Publier une journée
 * sans aucune note (faute de frappe J16 au lieu de J15) faisait passer tout le
 * site à cette journée avec 0 point partout, sans annulation possible.
 * On ne bloque PAS une journée incomplète (matchs reportés) : seulement une
 * journée sans la moindre note pour les joueurs de la saison.
 */
export function publishDayError(day: unknown, notesForDay: number, latestPublishedDay: number): string | null {
  if (typeof day !== "number" || !Number.isInteger(day) || day < 1 || day > 38) {
    return "Journée invalide";
  }
  if (day > latestPublishedDay + 1) {
    return `La dernière journée publiée est la J${latestPublishedDay} : publie la J${latestPublishedDay + 1} avant la J${day}.`;
  }
  if (notesForDay === 0) {
    return `Aucune note saisie pour la J${day} : rien n'a été publié. Vérifie le numéro de journée.`;
  }
  return null;
}

/**
 * Lia ne régénère la chronique que pour la dernière journée publiée : la
 * chronique décrit le classement courant. Republier une ancienne journée
 * (correction de note) écrasait la chronique de la journée courante.
 */
export function shouldGenerateChronicle(publishedDay: number, latestPublishedDay: number): boolean {
  return publishedDay >= latestPublishedDay;
}
