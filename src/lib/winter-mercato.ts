// Mercato d'hiver : accès DB partagé par /api/mercato-hiver (participant) et
// /api/admin/mercato-hiver (admin). Les règles sont dans winter-mercato-core.ts
// (pur, testé) ; ce module ne fait que lire et écrire.
//
// Cycle de vie (statuts AUCTION, type='winter') :
//   open     → tour ouvert, mises enregistrables (la dernière fait foi)
//   closed   → tour fermé par l'admin, prêt à dépouiller
//   tallied  → tour dépouillé, transferts appliqués à TEAM ; l'admin ouvre le
//              tour suivant ou termine le mercato
//   resolved → mercato terminé (terminal)

import { prisma, inParams } from "./prisma";
import { getCurrentSeasonKey } from "./season";
import { getJokerEffectDay, syncLineupForJoker } from "./joker-day";
import { lineFromPosition } from "./auction-resolution";
import type { Line } from "./winter-mercato-core";

export interface WinterAuction {
  id: number;
  leagueId: number;
  status: string;
  currentRound: number;
}

/** Dernier mercato d'hiver de la ligue (terminé compris), ou null. */
export async function getWinterAuction(leagueId: number, activeOnly = false): Promise<WinterAuction | null> {
  const rows = await prisma.$queryRawUnsafe<{ id: number; league_id: number; status: string; current_round: number }[]>(
    `SELECT id, league_id, status, current_round FROM AUCTION
      WHERE league_id = ? AND type = 'winter' ${activeOnly ? "AND status != 'resolved'" : ""}
      ORDER BY id DESC LIMIT 1`,
    leagueId
  );
  if (rows.length === 0) return null;
  return {
    id: Number(rows[0].id),
    leagueId: Number(rows[0].league_id),
    status: rows[0].status,
    currentRound: Number(rows[0].current_round),
  };
}

/** Journée de classement du budget (Admin > Configuration), ou null si non réglée. */
export async function getWinterRankingMatchday(): Promise<number | null> {
  const rows = await prisma.$queryRawUnsafe<{ ranking_matchday: number | null }[]>(
    "SELECT ranking_matchday FROM MERCATO_CONFIG WHERE season = ? AND type = 'winter' LIMIT 1",
    await getCurrentSeasonKey()
  );
  const v = rows[0]?.ranking_matchday;
  return v === null || v === undefined ? null : Number(v);
}

/** Journée d'effet d'un transfert dépouillé maintenant (règle des jokers, §5.4). */
export async function getWinterEffectDay(): Promise<number> {
  return (await getJokerEffectDay()).effectDay;
}

export interface WinterSquadPlayer {
  playerId: number;
  playerName: string;
  position: string;
  line: Line;
  clubName: string;
  dayFirst: number;
  isSubs: number;
}

/** Effectif actif d'un participant à la journée donnée. */
export async function loadSquad(leagueId: number, userId: number, day: number): Promise<WinterSquadPlayer[]> {
  const rows = await prisma.$queryRawUnsafe<{
    player_id: number; fname: string; lname: string; position: string; club_name: string | null;
    day_first: number; is_subs: number;
  }[]>(
    `SELECT t.ID_PLAYER as player_id, p.FNAME as fname, p.LNAME as lname, p.POSITION as position,
            c.NAME as club_name, t.DAY_FIRST as day_first, t.IS_SUBS as is_subs
       FROM TEAM t
       JOIN PLAYER p ON p.ID_PLAYER = t.ID_PLAYER
       LEFT JOIN CLUB c ON c.ID_CLUB = p.ID_CLUB
      WHERE t.ID_LEAGUE = ? AND t.ID_USER = ? AND t.DAY_FIRST <= ? AND t.DAY_LAST >= ?
      ORDER BY p.LNAME`,
    leagueId, userId, day, day
  );
  return rows.map((r) => ({
    playerId: Number(r.player_id),
    playerName: `${r.fname ?? ""} ${r.lname ?? ""}`.trim(),
    position: r.position ?? "",
    line: lineFromPosition(r.position ?? ""),
    clubName: r.club_name ?? "",
    dayFirst: Number(r.day_first),
    isSubs: Number(r.is_subs),
  }));
}

/** Parmi `playerIds`, ceux qui ne sont dans aucun effectif de la ligue à `day`. */
export async function findFreePlayers(leagueId: number, playerIds: number[], day: number): Promise<Set<number>> {
  if (playerIds.length === 0) return new Set();
  const [ph, vs] = inParams(playerIds);
  const taken = await prisma.$queryRawUnsafe<{ id: number }[]>(
    `SELECT DISTINCT ID_PLAYER as id FROM TEAM
      WHERE ID_LEAGUE = ? AND DAY_FIRST <= ? AND DAY_LAST >= ? AND ID_PLAYER IN (${ph})`,
    leagueId, day, day, ...vs
  );
  const takenSet = new Set(taken.map((t) => Number(t.id)));
  return new Set(playerIds.filter((id) => !takenSet.has(id)));
}

/** Ligne (poste) de chaque joueur demandé. */
export async function loadPlayerLines(playerIds: number[]): Promise<Map<number, Line>> {
  if (playerIds.length === 0) return new Map();
  const [ph, vs] = inParams(playerIds);
  const rows = await prisma.$queryRawUnsafe<{ id: number; position: string }[]>(
    `SELECT ID_PLAYER as id, POSITION as position FROM PLAYER WHERE ID_PLAYER IN (${ph})`, ...vs
  );
  return new Map(rows.map((r) => [Number(r.id), lineFromPosition(r.position ?? "")]));
}

/** Budget attribué, dépensé (acquisitions d'hiver) et restant. */
export async function getWinterBudget(auctionId: number, userId: number) {
  const [b] = await prisma.$queryRawUnsafe<{ budget: number }[]>(
    "SELECT budget FROM AUCTION_BUDGET WHERE auction_id = ? AND user_id = ?",
    auctionId, userId
  );
  const [s] = await prisma.$queryRawUnsafe<{ total: number }[]>(
    "SELECT COALESCE(SUM(amount), 0) as total FROM AUCTION_BID WHERE auction_id = ? AND user_id = ? AND status = 'won'",
    auctionId, userId
  );
  const assigned = b ? Number(b.budget) : 0;
  const spent = Number(s?.total ?? 0);
  return { assigned, spent, remaining: assigned - spent, hasBudget: !!b };
}

export interface WinterBidView {
  round: number;
  userId: number;
  userName: string;
  playerInId: number;
  playerInName: string;
  playerInPosition: string;
  playerInClub: string;
  playerOutId: number | null;
  playerOutName: string | null;
  amount: number;
  status: string;
}

/**
 * Mises d'un mercato avec noms. `rounds` restreint aux tours voulus ;
 * `userId` à un participant. Sert à la fois aux mises publiques (tours
 * dépouillés, §5.5) et à la mise active du participant.
 */
export async function loadWinterBids(
  auctionId: number,
  filter: { rounds?: number[]; userId?: number; statuses?: string[] }
): Promise<WinterBidView[]> {
  const where: string[] = ["b.auction_id = ?"];
  const params: unknown[] = [auctionId];
  if (filter.rounds) {
    if (filter.rounds.length === 0) return [];
    const [ph, vs] = inParams(filter.rounds);
    where.push(`b.round IN (${ph})`);
    params.push(...vs);
  }
  if (filter.userId) { where.push("b.user_id = ?"); params.push(filter.userId); }
  if (filter.statuses) {
    if (filter.statuses.length === 0) return [];
    where.push(`b.status IN (${filter.statuses.map(() => "?").join(", ")})`);
    params.push(...filter.statuses);
  }
  const rows = await prisma.$queryRawUnsafe<{
    round: number; user_id: number; user_name: string | null; player_id: number; fname: string; lname: string;
    position: string; club_name: string | null; player_out_id: number | null; out_fname: string | null;
    out_lname: string | null; amount: number; status: string;
  }[]>(
    `SELECT b.round, b.user_id, u.NAME as user_name, b.player_id, p.FNAME as fname, p.LNAME as lname,
            p.POSITION as position, c.NAME as club_name, b.player_out_id,
            po.FNAME as out_fname, po.LNAME as out_lname, b.amount, b.status
       FROM AUCTION_BID b
       JOIN PLAYER p ON p.ID_PLAYER = b.player_id
       LEFT JOIN CLUB c ON c.ID_CLUB = p.ID_CLUB
       LEFT JOIN PLAYER po ON po.ID_PLAYER = b.player_out_id
       LEFT JOIN USER u ON u.ID_USER = b.user_id
      WHERE ${where.join(" AND ")}
      ORDER BY b.round, p.LNAME, b.amount DESC`,
    ...params
  );
  return rows.map((r) => ({
    round: Number(r.round),
    userId: Number(r.user_id),
    userName: (r.user_name ?? "").replace(/<[^>]*>/g, "").trim() || `#${r.user_id}`,
    playerInId: Number(r.player_id),
    playerInName: `${r.fname ?? ""} ${r.lname ?? ""}`.trim(),
    playerInPosition: r.position ?? "",
    playerInClub: r.club_name ?? "",
    playerOutId: r.player_out_id ? Number(r.player_out_id) : null,
    playerOutName: r.player_out_id ? `${r.out_fname ?? ""} ${r.out_lname ?? ""}`.trim() : null,
    amount: Number(r.amount),
    status: r.status,
  }));
}

/** Tours dépouillés (dont les mises sont publiques, §5.5). */
export function talliedRounds(auction: WinterAuction): number[] {
  const last = auction.status === "tallied" || auction.status === "resolved"
    ? auction.currentRound
    : auction.currentRound - 1;
  return Array.from({ length: Math.max(0, last) }, (_, i) => i + 1);
}

/**
 * Applique à TEAM les transferts gagnés d'un tour (§5.4) : le sortant finit à
 * effectDay−1, la recrue entre à effectDay (DAY_LAST 38, IS_SUBS du sortant),
 * puis la compo de effectDay est alignée (même geste qu'un joker).
 * Idempotent : un transfert déjà appliqué (recrue présente à effectDay) est
 * ignoré, ce qui permet de rejouer un dépouillement interrompu (TEAM MyISAM).
 */
export async function applyWinterTransfers(
  auction: WinterAuction,
  round: number,
  effectDay: number
): Promise<{ applied: number; skipped: string[] }> {
  const won = await prisma.$queryRawUnsafe<{ user_id: number; player_id: number; player_out_id: number | null }[]>(
    "SELECT user_id, player_id, player_out_id FROM AUCTION_BID WHERE auction_id = ? AND round = ? AND status = 'won'",
    auction.id, round
  );
  let applied = 0;
  const skipped: string[] = [];
  for (const w of won) {
    const userId = Number(w.user_id);
    const inId = Number(w.player_id);
    const outId = Number(w.player_out_id ?? 0);
    const already = await prisma.team.findFirst({
      where: { leagueId: auction.leagueId, userId, playerId: inId, dayFirst: { lte: effectDay }, dayLast: { gte: effectDay } },
    });
    const outRow = await prisma.team.findFirst({
      where: { leagueId: auction.leagueId, userId, playerId: outId, dayFirst: { lte: effectDay }, dayLast: { gte: effectDay } },
    });
    if (already && !outRow) continue; // transfert déjà complet
    if (!already && !outRow) {
      skipped.push(`user ${userId} : sortant #${outId} absent de l'effectif, recrue #${inId} non appliquée`);
      continue;
    }
    // Recrue d'abord, sortant ensuite (code review 2026-12-21, M3). TEAM est en
    // MyISAM, sans transaction : si le process meurt entre les deux écritures,
    // le rejeu voit la recrue en place et le sortant encore actif, et termine
    // le transfert. Dans l'ordre inverse, le rejeu ne trouvait plus le sortant
    // et la recrue était perdue.
    if (!already) {
      await prisma.$executeRawUnsafe(
        "INSERT INTO TEAM (ID_LEAGUE, ID_USER, ID_PLAYER, DAY_FIRST, DAY_LAST, IS_SUBS) VALUES (?, ?, ?, ?, 38, ?)",
        auction.leagueId, userId, inId, effectDay, outRow!.isSubs
      );
    }
    await prisma.$executeRawUnsafe(
      "UPDATE TEAM SET DAY_LAST = ? WHERE ID_LEAGUE = ? AND ID_USER = ? AND ID_PLAYER = ? AND DAY_FIRST = ?",
      effectDay - 1, auction.leagueId, userId, outId, outRow!.dayFirst
    );
    await syncLineupForJoker({ leagueId: auction.leagueId, userId, playerOutId: outId, playerInId: inId, effectDay });
    applied++;
  }
  return { applied, skipped };
}
