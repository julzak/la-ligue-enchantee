import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { leagueSlug } from "@/lib/season-key";
import { generateTopo } from "@/lib/topo";
import { recomputeStatsForDay } from "@/lib/publish-stats";
import { prisma } from "@/lib/prisma";
import { getSeasonFilters } from "@/lib/season";
import { getCurrentMatchday } from "@/lib/db";
import { publishDayError, shouldGenerateChronicle } from "@/lib/publish-guard";

// POST: publish a matchday (recalculate STATS_USER for all leagues)
export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  try {
    const { day } = await request.json() as { day: number };

    // Garde-fou (code review M7) : une journée sans aucune note pour les
    // joueurs de la saison n'est pas publiée (faute de frappe sur le numéro).
    let notesForDay = 0;
    if (typeof day === "number" && Number.isInteger(day)) {
      const seasonId = ((await getSeasonFilters()).player as { seasonId?: number }).seasonId;
      const rows = seasonId === undefined
        ? await prisma.$queryRawUnsafe<{ n: bigint }[]>("SELECT COUNT(*) AS n FROM SCORE WHERE DAY = ?", day)
        : await prisma.$queryRawUnsafe<{ n: bigint }[]>(
            "SELECT COUNT(*) AS n FROM SCORE s JOIN PLAYER p ON p.ID_PLAYER = s.ID_PLAYER WHERE s.DAY = ? AND p.ID_SEASON = ?",
            day,
            seasonId
          );
      notesForDay = Number(rows[0]?.n ?? 0);
    }
    const latestDay = await getCurrentMatchday();
    const guardError = publishDayError(day, notesForDay, latestDay);
    if (guardError) return NextResponse.json({ error: guardError }, { status: 400 });

    const leagues = await recomputeStatsForDay(day);

    // Génération automatique des synthèses Lia (remplace le déclenchement manuel).
    // En tâche de fond et ESPACÉ : le free tier de Gemini 2.5 Pro plafonne à ~2
    // requêtes/minute. On génère les ligues séquentiellement avec un délai pour
    // qu'elles passent (presque) toutes sur Pro plutôt que de retomber sur Flash.
    // Ne bloque JAMAIS la réponse de publication ; un échec est loggé, pas propagé.
    // La chronique décrit le classement courant : republier une ANCIENNE
    // journée (correction de note) ne doit pas écraser celle de la dernière.
    const chronicle = shouldGenerateChronicle(day, latestDay);
    const slugsToGenerate = chronicle ? leagues.map((l) => leagueSlug(l.name)) : [];
    void (async () => {
      for (let i = 0; i < slugsToGenerate.length; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, 35_000)); // respect du quota Pro
        try {
          await generateTopo(slugsToGenerate[i], true);
          console.log(`[publish] synthèse Lia générée: ${slugsToGenerate[i]} (J${day})`);
        } catch (e) {
          console.error(`[publish] synthèse Lia échouée (${slugsToGenerate[i]}):`, (e as Error).message);
        }
      }
    })();

    return NextResponse.json({ ok: true, day, message: `Journée ${day} publiée pour ${leagues.length} ligues${chronicle ? "" : " (chronique de Lia inchangée : ce n'est pas la dernière journée publiée)"}` });
  } catch (error) {
    console.error("Publish error:", error);
    return NextResponse.json({ error: "Erreur publication" }, { status: 500 });
  }
}
