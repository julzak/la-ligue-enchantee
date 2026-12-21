import { notFound, redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { isUserAdmin } from "@/lib/admin-auth";
import {
  getLeagueBySlug,
  getUserById,
  getParticipantTeam,
  getCurrentMatchday,
  getRosterDayScores,
} from "@/lib/db";
import { MonEquipeContent } from "@/app/ligue/[slug]/mon-equipe/MonEquipeContent";

export default async function AdminEquipeUserPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ league?: string; leagueId?: string; day?: string }>;
}) {
  // Page admin : elle montre la compo enregistrée d'un participant, y compris
  // pour une journée à venir. Accès admin requis (code review 2026-12-21, H1).
  const session = await getServerSession(authOptions);
  const viewerId = (session?.user as { userId?: number } | undefined)?.userId;
  if (!viewerId || !(await isUserAdmin(viewerId))) redirect("/login");

  const { userId: userIdStr } = await params;
  const { league: slug, leagueId: leagueIdStr, day: dayStr } = await searchParams;

  if (!slug || !leagueIdStr) notFound();

  const leagueDbId = Number(leagueIdStr);
  const userId = Number(userIdStr);

  const league = await getLeagueBySlug(slug);
  if (!league) notFound();

  const user = await getUserById(userId);
  if (!user) notFound();

  const currentDay = await getCurrentMatchday();
  // Use the day param if provided, otherwise default to current matchday
  const dayParsed = dayStr ? Number(dayStr) : NaN;
  const targetDay = Number.isInteger(dayParsed) && dayParsed >= 1 ? dayParsed : currentDay;

  const team = await getParticipantTeam(leagueDbId, userId, targetDay);
  // Le résumé « dernière journée » porte sur la dernière journée publiée,
  // comme la page Mon équipe : avec la journée affichée (souvent à venir),
  // il tombait à 0.
  const lastDayScores = currentDay > 0
    ? await getRosterDayScores(team.map((p) => p.playerId), currentDay)
    : [];

  // Mode admin : pas de lock cote UI (le backend bypass deja la deadline
  // pour les admins editant une autre equipe). On laisse aussi la borne
  // haute large pour que l'admin puisse remonter en avance si besoin.
  const maxDay = Math.max(currentDay + 2, targetDay);

  return (
    <div className="space-y-4">
      <div className="bg-surface rounded-lg border border-gold/20 px-4 py-3">
        <p className="text-sm text-gold">
          Mode admin : modification de l&apos;équipe de <strong>{user.cleanName}</strong> pour la <strong>Journée {targetDay}</strong>
        </p>
      </div>
      <MonEquipeContent
        key={targetDay}
        team={team}
        lastDayScores={lastDayScores}
        currentDay={currentDay}
        selectedDay={targetDay}
        maxDay={maxDay}
        lockedClubIds={[]}
        leagueId={leagueDbId}
        userName={user.cleanName}
        adminOverrideUserId={userId}
      />
    </div>
  );
}
