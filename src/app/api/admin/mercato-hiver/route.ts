import { NextResponse } from "next/server";
import { jsonError500 } from "@/lib/api-error";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin-auth";
import { getCurrentMatchday } from "@/lib/db";
import { computeWinterBudgets, resolveWinterRound } from "@/lib/winter-mercato-core";
import {
  getWinterAuction,
  getWinterRankingMatchday,
  getWinterEffectDay,
  loadWinterBids,
  talliedRounds,
  applyWinterTransfers,
} from "@/lib/winter-mercato";

// Console admin du mercato d'hiver (docs/regles-encheres.md §5).
// Pendant un tour (open/closed), les mises restent SECRÈTES pour l'admin :
// seul l'état « a enregistré une mise » est exposé (§5.5, remontée Pierre du
// 2026-12-21). Les mises d'un tour deviennent visibles une fois dépouillé.
// Aucun tirage au sort : égalité = personne (§5.4).

async function loadMembers(leagueId: number) {
  const rows = await prisma.$queryRawUnsafe<{ userId: number; userName: string | null }[]>(
    `SELECT lu.ID_USER as userId, u.NAME as userName
       FROM LEAGUE_USER lu JOIN USER u ON u.ID_USER = lu.ID_USER
      WHERE lu.ID_LEAGUE = ?`,
    leagueId
  );
  return rows.map((r) => ({
    userId: Number(r.userId),
    userName: (r.userName ?? "").replace(/<[^>]*>/g, "").trim() || `#${r.userId}`,
  }));
}

async function loadTotals(leagueId: number, day: number) {
  const rows = await prisma.$queryRawUnsafe<{ userId: number; total: number }[]>(
    "SELECT ID_USER as userId, SUM(PTS_TOT) as total FROM STATS_USER WHERE ID_LEAGUE = ? AND DAY <= ? GROUP BY ID_USER",
    leagueId, day
  );
  return new Map(rows.map((r) => [Number(r.userId), Number(r.total)]));
}

export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const leagueId = Number(new URL(request.url).searchParams.get("leagueId") ?? 0);
  if (!leagueId) return NextResponse.json({ auction: null, participants: [] });

  const [rankingMatchday, publishedDay, effectDay, members, auction] = await Promise.all([
    getWinterRankingMatchday(),
    getCurrentMatchday(),
    getWinterEffectDay(),
    loadMembers(leagueId),
    getWinterAuction(leagueId),
  ]);
  const names = new Map(members.map((m) => [m.userId, m.userName]));

  // Classement de référence (aperçu avant ouverture, rang affiché après).
  const preview = rankingMatchday
    ? computeWinterBudgets(members.map((m) => m.userId), await loadTotals(leagueId, rankingMatchday))
    : [];
  const previewByUser = new Map(preview.map((p) => [p.userId, p]));

  if (!auction) {
    return NextResponse.json({
      auction: null,
      rankingMatchday,
      publishedDay,
      effectDay,
      participants: preview.map((p) => ({
        userId: p.userId,
        userName: names.get(p.userId) ?? `#${p.userId}`,
        rank: p.rank,
        totalPoints: p.totalPoints,
        budget: p.budget,
      })),
      publicBids: [],
    });
  }

  const [budgets, won, submitted] = await Promise.all([
    prisma.$queryRawUnsafe<{ user_id: number; budget: number }[]>(
      "SELECT user_id, budget FROM AUCTION_BUDGET WHERE auction_id = ?", auction.id
    ),
    prisma.$queryRawUnsafe<{ user_id: number; spent: number; cnt: number }[]>(
      `SELECT user_id, SUM(amount) as spent, COUNT(*) as cnt FROM AUCTION_BID
        WHERE auction_id = ? AND status = 'won' GROUP BY user_id`, auction.id
    ),
    prisma.$queryRawUnsafe<{ user_id: number }[]>(
      `SELECT DISTINCT user_id FROM AUCTION_BID
        WHERE auction_id = ? AND round = ? AND status = 'pending'`, auction.id, auction.currentRound
    ),
  ]);
  const wonMap = new Map(won.map((w) => [Number(w.user_id), { spent: Number(w.spent), cnt: Number(w.cnt) }]));
  const submittedSet = new Set(submitted.map((s) => Number(s.user_id)));
  const roundInProgress = auction.status === "open" || auction.status === "closed";

  const participants = budgets
    .map((b) => {
      const userId = Number(b.user_id);
      const w = wonMap.get(userId) ?? { spent: 0, cnt: 0 };
      const p = previewByUser.get(userId);
      return {
        userId,
        userName: names.get(userId) ?? `#${userId}`,
        rank: p?.rank ?? null,
        totalPoints: p?.totalPoints ?? null,
        budget: Number(b.budget),
        spent: w.spent,
        remaining: Number(b.budget) - w.spent,
        transfers: w.cnt,
        hasSubmitted: roundInProgress ? submittedSet.has(userId) : null,
      };
    })
    .sort((a, b) => a.budget - b.budget || a.userName.localeCompare(b.userName, "fr"));

  return NextResponse.json({
    auction: {
      id: auction.id,
      status: auction.status,
      currentRound: auction.currentRound,
    },
    rankingMatchday,
    publishedDay,
    effectDay,
    participants,
    publicBids: await loadWinterBids(auction.id, { rounds: talliedRounds(auction) }),
  });
}

type Action = "create" | "close-round" | "reopen-round" | "resolve-round" | "open-next" | "close-auction" | "simulate-round" | "delete";

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  try {
    const { action, leagueId } = await request.json() as { action: Action; leagueId: number };
    if (!leagueId) return NextResponse.json({ error: "leagueId requis" }, { status: 400 });
    const fail = (error: string) => NextResponse.json({ error }, { status: 400 });

    if (action === "create") {
      if (await getWinterAuction(leagueId, true)) return fail("Un mercato d'hiver est déjà en cours pour cette ligue.");
      const rankingMatchday = await getWinterRankingMatchday();
      if (!rankingMatchday) {
        return fail("Journée de classement non réglée : Admin > Configuration > Mercato d'hiver.");
      }
      const publishedDay = await getCurrentMatchday();
      if (publishedDay < rankingMatchday) {
        return fail(`La J${rankingMatchday} n'est pas encore publiée (dernière publiée : J${publishedDay}).`);
      }
      const members = await loadMembers(leagueId);
      const budgets = computeWinterBudgets(members.map((m) => m.userId), await loadTotals(leagueId, rankingMatchday));
      if (budgets.length === 0) return fail("Aucun participant dans cette ligue.");

      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          "INSERT INTO AUCTION (league_id, status, current_round, budget_per_user, players_per_user, type) VALUES (?, 'open', 1, 0, 0, 'winter')",
          leagueId
        );
        const [row] = await tx.$queryRawUnsafe<{ id: number }[]>("SELECT LAST_INSERT_ID() as id");
        for (const b of budgets) {
          await tx.$executeRawUnsafe(
            "INSERT INTO AUCTION_BUDGET (auction_id, user_id, budget) VALUES (?, ?, ?)",
            Number(row.id), b.userId, b.budget
          );
        }
      });
      return NextResponse.json({ ok: true, message: `Mercato d'hiver ouvert, tour 1 (budgets au classement J${rankingMatchday}).` });
    }

    const auction = await getWinterAuction(leagueId, true);
    if (!auction) return fail("Pas de mercato d'hiver en cours.");
    const setStatus = (status: string, from: string) =>
      prisma.$executeRawUnsafe("UPDATE AUCTION SET status = ? WHERE id = ? AND status = ?", status, auction.id, from);

    if (action === "close-round") {
      if (auction.status !== "open") return fail("Le tour n'est pas ouvert.");
      await setStatus("closed", "open");
      return NextResponse.json({ ok: true, message: `Tour ${auction.currentRound} fermé : les mises sont verrouillées.` });
    }

    if (action === "reopen-round") {
      if (auction.status !== "closed") return fail("Le tour n'est pas fermé.");
      await setStatus("open", "closed");
      return NextResponse.json({ ok: true, message: `Tour ${auction.currentRound} rouvert.` });
    }

    // Test sans effet (demande Julien 2026-12-21, pour les essais de Pierre) :
    // aperçu du dépouillement du tour fermé, AUCUNE écriture. Réservé au tour
    // fermé pour ne pas révéler les mises pendant qu'on peut encore miser.
    if (action === "simulate-round") {
      if (auction.status !== "closed") return fail("Ferme le tour avant de simuler son dépouillement.");
      const pendingViews = await loadWinterBids(auction.id, { rounds: [auction.currentRound], statuses: ["pending"] });
      const ids = await prisma.$queryRawUnsafe<{ id: number; user_id: number; player_id: number; amount: number }[]>(
        "SELECT id, user_id, player_id, amount FROM AUCTION_BID WHERE auction_id = ? AND round = ? AND status = 'pending'",
        auction.id, auction.currentRound
      );
      const outcome = resolveWinterRound(ids.map((b) => ({
        id: Number(b.id), userId: Number(b.user_id), playerInId: Number(b.player_id), amount: Number(b.amount),
      })));
      const byKey = new Map(ids.map((b) => [`${Number(b.user_id)}-${Number(b.player_id)}`, outcome.get(Number(b.id))]));
      return NextResponse.json({
        ok: true,
        message: `Simulation du tour ${auction.currentRound} : rien n'a été écrit, les effectifs sont inchangés.`,
        simulation: pendingViews.map((v) => ({ ...v, status: byKey.get(`${v.userId}-${v.playerInId}`) ?? "pending" })),
        effectDay: await getWinterEffectDay(),
      });
    }

    // Suppression d'un mercato de test : possible tant qu'aucun tour n'a été
    // dépouillé (aucune écriture TEAM). Après un dépouillement, les effectifs
    // ont changé : on ne supprime pas, on termine le mercato.
    if (action === "delete") {
      const [done] = await prisma.$queryRawUnsafe<{ cnt: number }[]>(
        "SELECT COUNT(*) as cnt FROM AUCTION_BID WHERE auction_id = ? AND status IN ('won', 'lost', 'tie')",
        auction.id
      );
      if (Number(done?.cnt ?? 0) > 0 || auction.status === "tallied") {
        return fail("Un tour a déjà été dépouillé et les effectifs ont changé : ce mercato ne peut plus être supprimé.");
      }
      await prisma.$transaction([
        prisma.$executeRawUnsafe("DELETE FROM AUCTION_BID WHERE auction_id = ?", auction.id),
        prisma.$executeRawUnsafe("DELETE FROM AUCTION_BUDGET WHERE auction_id = ?", auction.id),
        prisma.$executeRawUnsafe("DELETE FROM AUCTION WHERE id = ? AND type = 'winter'", auction.id),
      ]);
      return NextResponse.json({ ok: true, message: "Mercato d'hiver supprimé : mises et budgets effacés, aucun effectif touché." });
    }

    if (action === "resolve-round") {
      if (auction.status !== "closed") return fail("Ferme le tour avant de le dépouiller.");
      const pending = await prisma.$queryRawUnsafe<{ id: number; user_id: number; player_id: number; amount: number }[]>(
        "SELECT id, user_id, player_id, amount FROM AUCTION_BID WHERE auction_id = ? AND round = ? AND status = 'pending'",
        auction.id, auction.currentRound
      );
      const outcome = resolveWinterRound(pending.map((b) => ({
        id: Number(b.id), userId: Number(b.user_id), playerInId: Number(b.player_id), amount: Number(b.amount),
      })));
      await prisma.$transaction(async (tx) => {
        for (const [id, status] of Array.from(outcome.entries())) {
          await tx.$executeRawUnsafe("UPDATE AUCTION_BID SET status = ? WHERE id = ? AND status = 'pending'", status, id);
        }
      });
      // TEAM (MyISAM) hors transaction : applyWinterTransfers est idempotent,
      // un dépouillement interrompu se rejoue en relançant l'action (statut
      // toujours 'closed' tant que le passage à 'tallied' n'a pas eu lieu).
      const effectDay = await getWinterEffectDay();
      const { applied, skipped } = await applyWinterTransfers(auction, auction.currentRound, effectDay);
      await setStatus("tallied", "closed");
      const counts = { won: 0, lost: 0, tie: 0 };
      outcome.forEach((s) => { counts[s]++; });
      return NextResponse.json({
        ok: true,
        message: `Tour ${auction.currentRound} dépouillé : ${counts.won} transfert(s) gagné(s), ${counts.tie} mise(s) à égalité, ${counts.lost} perdue(s). ${applied} transfert(s) appliqué(s) aux effectifs à partir de la J${effectDay}.`
          + (skipped.length ? ` Non appliqués : ${skipped.join(" ; ")}` : ""),
      });
    }

    if (action === "open-next") {
      if (auction.status !== "tallied") return fail("Dépouille le tour en cours avant d'ouvrir le suivant.");
      await prisma.$executeRawUnsafe(
        "UPDATE AUCTION SET status = 'open', current_round = current_round + 1 WHERE id = ? AND status = 'tallied'",
        auction.id
      );
      return NextResponse.json({ ok: true, message: `Tour ${auction.currentRound + 1} ouvert.` });
    }

    if (action === "close-auction") {
      if (auction.status !== "tallied") {
        const [p] = await prisma.$queryRawUnsafe<{ cnt: number }[]>(
          "SELECT COUNT(*) as cnt FROM AUCTION_BID WHERE auction_id = ? AND round = ? AND status = 'pending'",
          auction.id, auction.currentRound
        );
        if (Number(p?.cnt ?? 0) > 0) {
          return fail("Des mises sont enregistrées sur le tour en cours : ferme-le et dépouille-le avant de terminer.");
        }
      }
      await prisma.$executeRawUnsafe("UPDATE AUCTION SET status = 'resolved' WHERE id = ?", auction.id);
      return NextResponse.json({
        ok: true,
        message: "Mercato d'hiver terminé. Pense à régler la fin du gel des jokers dans Configuration.",
      });
    }

    return fail("Action inconnue");
  } catch (e) {
    return jsonError500("[admin/mercato-hiver]", e, "Échec de l'opération mercato d'hiver");
  }
}
