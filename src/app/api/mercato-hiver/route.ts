import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isMember } from "@/lib/auction-membership";
import { jsonError500 } from "@/lib/api-error";
import { validateWinterBids, type WinterBidInput } from "@/lib/winter-mercato-core";
import {
  getWinterAuction,
  getWinterEffectDay,
  loadSquad,
  findFreePlayers,
  loadPlayerLines,
  getWinterBudget,
  loadWinterBids,
  talliedRounds,
} from "@/lib/winter-mercato";

// Mercato d'hiver, côté participant (docs/regles-encheres.md §5).
// GET  : état du mercato, budget, effectif, mise active, mises publiques.
// POST : enregistre la mise active (remplace la précédente) ; bids vide =
//        retirer sa mise. Autorisé tant que le tour est ouvert (§5.3).

async function auth(leagueId: number) {
  const session = await getServerSession(authOptions);
  const userId = (session?.user as { userId?: number } | undefined)?.userId;
  if (!userId) return { error: NextResponse.json({ error: "Non authentifié" }, { status: 401 }) };
  const [row] = await prisma.$queryRawUnsafe<{ cnt: number }[]>(
    "SELECT COUNT(*) as cnt FROM LEAGUE_USER WHERE ID_LEAGUE = ? AND ID_USER = ?",
    leagueId, userId
  );
  if (!isMember(Number(row?.cnt ?? 0))) {
    return { error: NextResponse.json({ error: "Tu n'es pas membre de cette ligue" }, { status: 403 }) };
  }
  return { userId };
}

export async function GET(request: Request) {
  const leagueId = Number(new URL(request.url).searchParams.get("leagueId") ?? 0);
  if (!leagueId) return NextResponse.json({ error: "leagueId requis" }, { status: 400 });
  const a = await auth(leagueId);
  if (a.error) return a.error;
  const userId = a.userId;

  const auction = await getWinterAuction(leagueId);
  if (!auction) return NextResponse.json({ auction: null });

  const effectDay = await getWinterEffectDay();
  const [budget, squad, myBids, publicBids] = await Promise.all([
    getWinterBudget(auction.id, userId),
    loadSquad(leagueId, userId, effectDay),
    auction.status === "open" || auction.status === "closed"
      ? loadWinterBids(auction.id, { rounds: [auction.currentRound], userId, statuses: ["pending"] })
      : Promise.resolve([]),
    loadWinterBids(auction.id, { rounds: talliedRounds(auction) }),
  ]);

  return NextResponse.json({
    auction: {
      id: auction.id,
      status: auction.status,
      currentRound: auction.currentRound,
      isOpen: auction.status === "open",
    },
    effectDay,
    budget,
    squad,
    myBids,
    publicBids,
  });
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { leagueId?: number; bids?: WinterBidInput[] };
    const leagueId = Number(body.leagueId ?? 0);
    if (!leagueId || !Array.isArray(body.bids)) {
      return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
    }
    const a = await auth(leagueId);
    if (a.error) return a.error;
    const userId = a.userId;

    const auction = await getWinterAuction(leagueId, true);
    if (!auction || auction.status !== "open") {
      return NextResponse.json({ error: "Aucun tour de mercato d'hiver ouvert" }, { status: 400 });
    }
    const bids = body.bids.map((b) => ({
      playerInId: Number(b.playerInId),
      playerOutId: Number(b.playerOutId),
      amount: Number(b.amount),
    }));

    if (bids.length > 0) {
      const budget = await getWinterBudget(auction.id, userId);
      if (!budget.hasBudget) {
        return NextResponse.json({ error: "Aucun budget d'hiver ne t'a été attribué : contacte un admin." }, { status: 400 });
      }
      const effectDay = await getWinterEffectDay();
      const inIds = bids.map((b) => b.playerInId);
      const [squadRows, freeIds, inLines] = await Promise.all([
        loadSquad(leagueId, userId, effectDay),
        findFreePlayers(leagueId, inIds, effectDay),
        loadPlayerLines(inIds),
      ]);
      const error = validateWinterBids(bids, {
        remainingBudget: budget.remaining,
        squad: new Map(squadRows.map((s) => [s.playerId, s.line])),
        inLines,
        freePlayerIds: freeIds,
      });
      if (error) return NextResponse.json({ error }, { status: 400 });
    }

    // La dernière sauvegarde fait foi : remplacement atomique de la mise active.
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        "DELETE FROM AUCTION_BID WHERE auction_id = ? AND round = ? AND user_id = ? AND status = 'pending'",
        auction.id, auction.currentRound, userId
      );
      for (const b of bids) {
        await tx.$executeRawUnsafe(
          `INSERT INTO AUCTION_BID (auction_id, round, user_id, player_id, amount, status, player_out_id)
           VALUES (?, ?, ?, ?, ?, 'pending', ?)
           ON DUPLICATE KEY UPDATE amount = VALUES(amount), status = 'pending', player_out_id = VALUES(player_out_id)`,
          auction.id, auction.currentRound, userId, b.playerInId, b.amount, b.playerOutId
        );
      }
    });

    return NextResponse.json({
      ok: true,
      message: bids.length === 0
        ? "Mise retirée"
        : `Mise enregistrée : ${bids.length} transfert${bids.length > 1 ? "s" : ""}, ${bids.reduce((s, b) => s + b.amount, 0)} pts`,
    });
  } catch (e) {
    return jsonError500("[mercato-hiver]", e, "Échec de l'enregistrement de la mise");
  }
}
