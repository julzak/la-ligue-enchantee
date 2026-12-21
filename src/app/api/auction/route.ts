import { NextResponse } from "next/server";
import { prisma, inParams } from "@/lib/prisma";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { isDeadlinePassed, deadlineErrorMessage } from "@/lib/auction-deadline";
import { isMember } from "@/lib/auction-membership";
import { findDuplicatePlayerIds } from "@/lib/auction-duplicate-bids";
import { validateSummerBids } from "@/lib/auction-validation";
import { findIncompleteSubmissionError } from "@/lib/auction-hard-limits";

// GET: get auction state for current user
export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Non authentifie" }, { status: 401 });

  const userId = (session.user as { userId?: number }).userId;
  if (!userId) return NextResponse.json({ error: "User ID manquant" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const leagueId = Number(searchParams.get("leagueId") ?? 0);

  // Find active auction (any type)
  const auction = await prisma.$queryRawUnsafe<{
    id: number; status: string; current_round: number; budget_per_user: number; players_per_user: number; type: string; round_deadline: Date | null;
  }[]>(
    "SELECT id, status, current_round, budget_per_user, players_per_user, COALESCE(type, 'summer') as type, round_deadline FROM AUCTION WHERE league_id = ? AND status != 'resolved' ORDER BY id DESC LIMIT 1",
    leagueId
  );

  if (auction.length === 0) {
    return NextResponse.json({ auction: null });
  }

  const a = {
    id: Number(auction[0].id),
    status: auction[0].status,
    current_round: Number(auction[0].current_round),
    budget_per_user: Number(auction[0].budget_per_user),
    players_per_user: Number(auction[0].players_per_user),
    type: auction[0].type || "summer",
    round_deadline: auction[0].round_deadline ? new Date(auction[0].round_deadline) : null,
  };

  // Mercato d'hiver : module séparé (/api/mercato-hiver, §5 du règlement).
  // Cette route ne renvoie que l'état pour que la page aiguille vers l'UI hiver.
  if (a.type === "winter") {
    return NextResponse.json({
      auction: {
        id: a.id,
        status: a.status,
        currentRound: a.current_round,
        isOpen: a.status === "open",
        type: a.type,
        roundDeadline: null,
      },
    });
  }

  const userBudgetTotal = a.budget_per_user;

  // My spent budget (won bids)
  const [spentRow] = await prisma.$queryRawUnsafe<{ total: number }[]>(
    "SELECT COALESCE(SUM(amount),0) as total FROM AUCTION_BID WHERE auction_id = ? AND user_id = ? AND status = 'won'",
    a.id, userId
  );
  const spent = Number(spentRow.total);
  const budget = userBudgetTotal - spent;

  // My won players count
  const [wonRow] = await prisma.$queryRawUnsafe<{ cnt: number }[]>(
    "SELECT COUNT(*) as cnt FROM AUCTION_BID WHERE auction_id = ? AND user_id = ? AND status = 'won'",
    a.id, userId
  );
  const playersWon = Number(wonRow.cnt);

  // My bids for current round (include player_out for winter)
  const myBids = await prisma.$queryRawUnsafe<{
    player_id: number; amount: number; status: string; fname: string; lname: string; club_name: string; position: string; player_out_id: number | null;
  }[]>(
    `SELECT b.player_id, b.amount, b.status, p.FNAME as fname, p.LNAME as lname, c.NAME as club_name, p.POSITION as position, b.player_out_id
     FROM AUCTION_BID b JOIN PLAYER p ON b.player_id = p.ID_PLAYER JOIN CLUB c ON p.ID_CLUB = c.ID_CLUB
     WHERE b.auction_id = ? AND b.round = ? AND b.user_id = ?`,
    a.id, a.current_round, userId
  );

  // Get player_out names for winter bids
  const playerOutIds = myBids.map((b) => b.player_out_id).filter((id): id is number => id !== null && id > 0);
  let playerOutNameMap = new Map<number, string>();
  if (playerOutIds.length > 0) {
    const [ph, vs] = inParams(playerOutIds);
    const outPlayers = await prisma.$queryRawUnsafe<{ id: number; fname: string; lname: string }[]>(
      `SELECT ID_PLAYER as id, FNAME as fname, LNAME as lname FROM PLAYER WHERE ID_PLAYER IN (${ph})`, ...vs
    );
    playerOutNameMap = new Map(outPlayers.map((p) => [Number(p.id), `${p.fname} ${p.lname}`.trim()]));
  }

  // My won players (all rounds)
  const wonPlayers = await prisma.$queryRawUnsafe<{
    player_id: number; amount: number; fname: string; lname: string; club_name: string; position: string;
  }[]>(
    `SELECT b.player_id, b.amount, p.FNAME as fname, p.LNAME as lname, c.NAME as club_name, p.POSITION as position
     FROM AUCTION_BID b JOIN PLAYER p ON b.player_id = p.ID_PLAYER JOIN CLUB c ON p.ID_CLUB = c.ID_CLUB
     WHERE b.auction_id = ? AND b.user_id = ? AND b.status = 'won'
     ORDER BY b.amount DESC`,
    a.id, userId
  );

  return NextResponse.json({
    auction: {
      id: Number(a.id),
      status: a.status,
      currentRound: Number(a.current_round),
      isOpen: a.status === "open",
      type: a.type,
      roundDeadline: a.round_deadline ? a.round_deadline.toISOString() : null,
    },
    budget,
    playersWon,
    playersNeeded: a.players_per_user - playersWon,
    myBids: myBids.map((b) => ({
      playerId: Number(b.player_id),
      playerName: `${b.fname} ${b.lname}`.trim(),
      clubName: b.club_name,
      position: b.position,
      amount: Number(b.amount),
      status: b.status,
      playerOutId: b.player_out_id ? Number(b.player_out_id) : null,
      playerOutName: b.player_out_id ? (playerOutNameMap.get(Number(b.player_out_id)) ?? null) : null,
    })),
    wonPlayers: wonPlayers.map((p) => ({
      playerId: Number(p.player_id),
      playerName: `${p.fname} ${p.lname}`.trim(),
      clubName: p.club_name,
      position: p.position,
      amount: Number(p.amount),
    })),
  });
}

// POST: place bids
export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user) return NextResponse.json({ error: "Non authentifie" }, { status: 401 });

  const userId = (session.user as { userId?: number }).userId;
  if (!userId) return NextResponse.json({ error: "User ID manquant" }, { status: 401 });

  const { leagueId, bids, draft } = await request.json() as {
    leagueId: number;
    bids: { playerId: number; amount: number; playerOutId?: number }[];
    // draft=true : brouillon auto-sauvegardé (décision 2026-08-12). Remplace
    // les lignes status='draft' du tour SANS toucher à la mise soumise
    // (status='pending'), qui reste la seule prise en compte au dépouillement.
    draft?: boolean;
  };

  // Garde d'appartenance (même contrôle que /api/auction/results) : sans elle,
  // n'importe quel compte pouvait poster une mise dans l'enchère d'une autre
  // ligue. Mise invisible de la console admin (non comptée dans les soumissions)
  // mais BLOQUANTE au dépouillement (409 "mise(s) sans statut"), sans aucun
  // outil admin pour la retirer. Trouvé en répétition générale P2 (2026-08-09).
  const [memberRow] = await prisma.$queryRawUnsafe<{ cnt: number }[]>(
    "SELECT COUNT(*) as cnt FROM LEAGUE_USER WHERE ID_LEAGUE = ? AND ID_USER = ?",
    leagueId, userId
  );
  if (!isMember(Number(memberRow?.cnt ?? 0))) {
    return NextResponse.json(
      { error: "Tu n'es pas membre de cette ligue" },
      { status: 403 }
    );
  }

  // Find open auction
  const auction = await prisma.$queryRawUnsafe<{
    id: number; status: string; current_round: number; budget_per_user: number; type: string; round_deadline: Date | null;
  }[]>(
    "SELECT id, status, current_round, budget_per_user, COALESCE(type, 'summer') as type, round_deadline FROM AUCTION WHERE league_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1",
    leagueId
  );

  if (auction.length === 0) {
    return NextResponse.json({ error: "Pas d'enchere ouverte" }, { status: 400 });
  }

  const a = {
    id: Number(auction[0].id),
    status: auction[0].status,
    current_round: Number(auction[0].current_round),
    budget_per_user: Number(auction[0].budget_per_user),
    type: auction[0].type || "summer",
    round_deadline: auction[0].round_deadline ? new Date(auction[0].round_deadline) : null,
  };

  // Rejet tolérance 0 si l'heure butoir est dépassée (timestamp serveur fait foi)
  if (isDeadlinePassed(a.round_deadline, new Date())) {
    return NextResponse.json(
      { error: deadlineErrorMessage(a.round_deadline!) },
      { status: 403 }
    );
  }

  if (a.type === "winter") {
    return NextResponse.json({ error: "Le mercato d'hiver se joue depuis son propre formulaire." }, { status: 400 });
  }

  // NOTE (décision 2026-08-10) : le dépassement de budget, l'excès de joueurs
  // (>13 acquis + mise) et les maxima de ligne sont désormais REFUSÉS à la
  // soumission par validateSummerBids (garde-fou ferme). Les minima de ligne
  // et la mise incomplète restent des avertissements (pénalité au dépouillement).

  // Mises entières et > 0 : la colonne est un INT, MySQL arrondissait en silence
  // une mise décimale après le contrôle de budget (code review 2026-12-21).
  if (bids.some((b) => !Number.isInteger(b.amount) || b.amount <= 0)) {
    return NextResponse.json({ error: "Les mises doivent etre des nombres entiers > 0" }, { status: 400 });
  }

  // B3 : garde serveur — une soumission ne peut pas contenir deux mises sur le
  // même playerId. Un payload avec doublon est malformé : il fausserait le
  // décompte de joueurs (quotas, pénalité >13) et le dépouillement (deux lignes
  // AUCTION_BID pour un seul joueur). Rejet explicite, pas une pénalité.
  const duplicateIds = findDuplicatePlayerIds(bids);
  if (duplicateIds.length > 0) {
    return NextResponse.json(
      { error: `Le joueur #${duplicateIds[0]} apparait plusieurs fois dans la soumission : une seule mise par joueur est autorisee.` },
      { status: 400 }
    );
  }

  // Brouillon (décision 2026-08-12) : sauvegarde de l'avancement, été
  // uniquement. Validations minimales (intégrité : amounts > 0 et doublons,
  // déjà passées ci-dessus) : un brouillon peut être incomplet ou non conforme,
  // c'est son rôle. Il n'est JAMAIS lu par le dépouillement (status='pending'
  // uniquement) ni compté comme soumission côté admin.
  if (draft) {
    // Transaction + INSERT IGNORE (fix 2026-08-17) : le DELETE+INSERT nu se
    // faisait percuter par l'autosave suivant (débounce court, requêtes qui se
    // chevauchent) → 1062 sur unique_bid → 500, brouillon perdu (596 erreurs en
    // prod pendant les tours 3-4). IGNORE couvre aussi la collision avec une
    // ligne 'pending' du même joueur : la soumission prime, on ne l'écrase
    // jamais avec un brouillon.
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        "DELETE FROM AUCTION_BID WHERE auction_id = ? AND round = ? AND user_id = ? AND status = 'draft'",
        a.id, a.current_round, userId
      );
      for (const bid of bids) {
        await tx.$executeRawUnsafe(
          "INSERT IGNORE INTO AUCTION_BID (auction_id, round, user_id, player_id, amount, status) VALUES (?, ?, ?, ?, ?, 'draft')",
          a.id, a.current_round, userId, bid.playerId, bid.amount
        );
      }
    });
    return NextResponse.json({ ok: true, draft: true, message: "Brouillon enregistré" });
  }

  {
    // Enchères d'été : composition validée par la fonction PARTAGÉE
    // (B0/B0b/B1/B2-GK). Exactement les mêmes règles que la saisie admin
    // (src/lib/auction-validation.ts) — aucune duplication.
    const error = await validateSummerBids(prisma, a.id, userId, bids);
    if (error) {
      return NextResponse.json({ error: error.error }, { status: error.status });
    }

    // Refus ferme de la mise incomplète (<13, acquis compris) — décision
    // 2026-08-12, PARTICIPANT uniquement (la saisie admin garde la soupape
    // règle 3.2.c). L'avancement se sauvegarde via draft:true ci-dessus.
    const [ownedCntRow] = await prisma.$queryRawUnsafe<{ cnt: number }[]>(
      "SELECT COUNT(*) as cnt FROM AUCTION_BID WHERE auction_id = ? AND user_id = ? AND status = 'won'",
      a.id, userId
    );
    const incompleteError = findIncompleteSubmissionError(Number(ownedCntRow?.cnt ?? 0), bids.length);
    if (incompleteError) {
      return NextResponse.json({ error: incompleteError }, { status: 400 });
    }
  }

  // Delete existing bids for this round (replace). La soumission finale
  // remplace aussi le brouillon : il est consommé par la soumission.
  // Transaction (fix 2026-08-17) : sans elle, un double-clic ou un autosave de
  // brouillon concurrent pouvait percuter le DELETE+INSERT (1062 sur
  // unique_bid) et laisser une soumission partielle. ON DUPLICATE KEY UPDATE
  // absorbe la course résiduelle : la ligne repasse en 'pending' au montant
  // soumis (elle ne peut être qu'un draft concurrent du même joueur).
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      "DELETE FROM AUCTION_BID WHERE auction_id = ? AND round = ? AND user_id = ? AND status IN ('pending', 'draft')",
      a.id, a.current_round, userId
    );
    for (const bid of bids) {
      await tx.$executeRawUnsafe(
        `INSERT INTO AUCTION_BID (auction_id, round, user_id, player_id, amount, status) VALUES (?, ?, ?, ?, ?, 'pending')
         ON DUPLICATE KEY UPDATE amount = VALUES(amount), status = 'pending'`,
        a.id, a.current_round, userId, bid.playerId, bid.amount
      );
    }
  });

  return NextResponse.json({ ok: true, message: `${bids.length} enchere(s) placee(s)` });
}
