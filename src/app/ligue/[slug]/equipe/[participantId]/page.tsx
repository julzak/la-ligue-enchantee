import { notFound } from "next/navigation";
import {
  getLeagueBySlug,
  getUserById,
  getParticipantTeam,
  getLeagueStandings,
  getInterleagueStandings,
  getCurrentMatchday,
  getParticipantDayScores,
  getParticipantCumulativeStats,
} from "@/lib/db";
import { EquipeContent } from "./EquipeContent";

export default async function EquipeParticipantPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; participantId: string }>;
  searchParams: Promise<{ j?: string }>;
}) {
  const { slug, participantId: participantIdStr } = await params;
  const { j } = await searchParams;

  const league = await getLeagueBySlug(slug);
  if (!league) notFound();

  const participantId = Number(participantIdStr);
  const participant = await getUserById(participantId);
  if (!participant) notFound();

  const currentDay = await getCurrentMatchday();

  // Default to current matchday when no ?j= is provided (show day results, not cumul)
  const showCumul = j === "cumul";
  // ?j= invalide (texte, 0, négatif) : on retombe sur la journée courante au
  // lieu d'envoyer NaN à Prisma (500, code review 2026-12-21, H4).
  const jParsed = j ? Number(j) : NaN;
  const selectedJournee = !showCumul && Number.isInteger(jParsed) && jParsed >= 1 ? jParsed : currentDay;

  const [team, standingsData, interleagueData] = await Promise.all([
    getParticipantTeam(league.dbId, participantId, selectedJournee),
    getLeagueStandings(league.dbId),
    getInterleagueStandings(),
  ]);

  // Fetch day scores or cumulative stats
  const dayScores = !showCumul
    ? await getParticipantDayScores(league.dbId, participantId, selectedJournee)
    : null;

  // Titulaires = compo réellement comptée ce jour-là (getParticipantTeam
  // retombe sur la dernière compo sauvegardée, pensée pour l'éditeur)
  const dayLineup = dayScores?.length ? new Map(dayScores.map((s) => [s.playerId, s.indx])) : null;
  const teamForDay = dayLineup
    ? team
        .map((p) => ({ ...p, isStarter: dayLineup.has(p.playerId), indx: dayLineup.get(p.playerId) ?? 99 }))
        .sort((a, b) => a.indx - b.indx)
    : team;

  const cumulativeStats = showCumul
    ? await getParticipantCumulativeStats(league.dbId, participantId, currentDay)
    : null;

  // Find this participant's rank in league standings
  const leagueStanding = standingsData.standings.find((s) => s.userId === participantId);
  const leagueRank = leagueStanding?.rank ?? null;

  // Find interleague rank
  const interRank = interleagueData.find((s) => s.userId === participantId);
  const interleagueRank = interRank?.rank ?? null;

  return (
    <EquipeContent
      slug={slug}
      participantId={participantId}
      participantName={participant.cleanName}
      participantTrophies={participant.trophies}
      team={teamForDay}
      dayScores={dayScores}
      cumulativeStats={cumulativeStats}
      selectedJournee={showCumul ? null : selectedJournee}
      currentMatchday={currentDay}
      leagueRank={leagueRank}
      interleagueRank={interleagueRank}
    />
  );
}
