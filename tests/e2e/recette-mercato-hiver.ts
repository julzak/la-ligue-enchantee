/**
 * Recette du mercato d'hiver (docs/regles-encheres.md §5) sur la copie
 * locale de la prod (base ligueenc_p2 rafraîchie, ligue 39). JAMAIS la prod.
 *
 * Lancement : app démarrée sur la base p2 (config « recette-p2 » de
 * .claude/launch.json), puis
 *   DATABASE_URL=mysql://recette:recette2026@127.0.0.1:3310/ligueenc_p2 \
 *     E2E_LEAGUE_ID=39 ./node_modules/.bin/tsx tests/e2e/recette-mercato-hiver.ts
 *
 * Script autonome (pas un .e2e.ts de la gate) : il dépend de l'état réel de
 * la saison 2026-2027, pas de la fixture CI.
 */
import { login, apiGet, apiPost, prisma, type Session } from "./harness";

const LEAGUE = Number(process.env.E2E_LEAGUE_ID ?? 39);
let failures = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${!ok && detail !== undefined ? `  → ${JSON.stringify(detail)}` : ""}`);
}

type Squad = { playerId: number; line: string; playerName: string }[];

async function state(s: Session) {
  return (await apiGet(s, `/api/mercato-hiver?leagueId=${LEAGUE}`)).body;
}
const admin = (s: Session, action: string) => apiPost(s, "/api/admin/mercato-hiver", { action, leagueId: LEAGUE });
const bid = (s: Session, bids: unknown[]) => apiPost(s, "/api/mercato-hiver", { leagueId: LEAGUE, bids });

async function freeOfLine(line: string, exclude: number[], effectDay: number): Promise<number[]> {
  const rows = await prisma.$queryRawUnsafe<{ id: number; position: string }[]>(
    `SELECT p.ID_PLAYER as id, p.POSITION as position FROM PLAYER p JOIN CLUB c ON c.ID_CLUB = p.ID_CLUB
      WHERE c.ID_SEASON = 10 AND p.ID_PLAYER NOT IN (
        SELECT ID_PLAYER FROM TEAM WHERE ID_LEAGUE = ? AND DAY_FIRST <= ? AND DAY_LAST >= ?)
      ORDER BY p.ID_PLAYER`,
    LEAGUE, effectDay, effectDay
  );
  const { lineFromPosition } = await import("../../src/lib/auction-resolution");
  return rows.filter((r) => lineFromPosition(r.position) === line && !exclude.includes(Number(r.id))).map((r) => Number(r.id));
}

async function main() {
  // Départ propre : aucun mercato d'hiver sur la ligue.
  await prisma.$executeRawUnsafe("DELETE b FROM AUCTION_BID b JOIN AUCTION a ON a.id = b.auction_id WHERE a.type = 'winter' AND a.league_id = ?", LEAGUE);
  await prisma.$executeRawUnsafe("DELETE b FROM AUCTION_BUDGET b JOIN AUCTION a ON a.id = b.auction_id WHERE a.type = 'winter' AND a.league_id = ?", LEAGUE);
  await prisma.$executeRawUnsafe("DELETE FROM AUCTION WHERE type = 'winter' AND league_id = ?", LEAGUE);

  const adm = await login("Thomas P");
  const A = await login("Martial");
  const B = await login("Mathieu L.");
  const C = await login("Kazu");
  const D = await login("Dimitri S");

  // 1. Aperçu et ouverture
  let g = (await apiGet(adm, `/api/admin/mercato-hiver?leagueId=${LEAGUE}`)).body;
  check("aperçu : classement J14 configuré", g.rankingMatchday === 14, g.rankingMatchday);
  check("aperçu : 18 participants, 1er à 10 pts", g.participants.length === 18 && g.participants[0].budget === 10, g.participants.slice(0, 2));
  // 0. Cycle de test de Pierre : ouvrir, miser, supprimer, rouvrir
  check("création (test)", (await admin(adm, "create")).status === 200);
  {
    const s0 = await state(A);
    const d0 = (s0.squad as Squad).find((p) => p.line === "DEF")!;
    const f0 = (await freeOfLine("DEF", [], s0.effectDay))[0];
    check("mise de test", (await bid(A, [{ playerInId: f0, playerOutId: d0.playerId, amount: 2 }])).status === 200);
    check("suppression du mercato de test", (await admin(adm, "delete")).status === 200);
    const left = await prisma.$queryRawUnsafe<{ n: number }[]>(
      "SELECT COUNT(*) n FROM AUCTION WHERE type = 'winter' AND league_id = ?", LEAGUE
    );
    check("plus aucune trace du mercato de test", Number(left[0].n) === 0);
  }
  check("création", (await admin(adm, "create")).status === 200);
  check("double création refusée", (await admin(adm, "create")).status === 400);

  const sA = await state(A);
  const effectDay: number = sA.effectDay;
  const squadA: Squad = sA.squad;
  check("participant : effectif de 13 joueurs", squadA.length === 13, squadA.length);
  check("participant : budget attribué > 0", sA.budget.assigned >= 10 && sA.budget.remaining === sA.budget.assigned, sA.budget);
  console.log(`      journée d'effet J${effectDay}, budget A ${sA.budget.assigned}`);

  const sC = await state(C);
  const squadC: Squad = sC.squad;
  const sB = await state(B);
  const squadB: Squad = sB.squad;
  const sD = await state(D);

  const aDef = squadA.filter((p) => p.line === "DEF");
  const aAtt = squadA.filter((p) => p.line === "ATT");
  const freeDef = await freeOfLine("DEF", [], effectDay);
  const freeMid = await freeOfLine("MID", [], effectDay);
  const X = freeDef[0];
  const Y = freeMid[0];

  // 2. Enregistrer, modifier, retirer
  check("A enregistre X contre un DEF", (await bid(A, [{ playerInId: X, playerOutId: aDef[0].playerId, amount: 3 }])).status === 200);
  check("A modifie le montant (remplace)", (await bid(A, [{ playerInId: X, playerOutId: aDef[0].playerId, amount: 4 }])).status === 200);
  let mine = (await state(A)).myBids;
  check("une seule mise active à 4 pts", mine.length === 1 && mine[0].amount === 4, mine);
  check("A retire sa mise", (await bid(A, [])).status === 200);
  check("plus aucune mise active", (await state(A)).myBids.length === 0);

  // 3. Refus §5.3
  const r1 = await bid(A, [
    { playerInId: X, playerOutId: aDef[0].playerId, amount: 1 },
    { playerInId: freeDef[1], playerOutId: aDef[0].playerId, amount: 1 },
  ]);
  check("refus : même sortant sur deux lignes", r1.status === 400, r1.body);
  const r2 = await bid(A, [{ playerInId: X, playerOutId: squadC[0].playerId, amount: 1 }]);
  check("refus : sortant hors de son effectif", r2.status === 400, r2.body);
  const r3 = await bid(A, [{ playerInId: squadC[1].playerId, playerOutId: aDef[0].playerId, amount: 1 }]);
  check("refus : recrue déjà dans un effectif", r3.status === 400, r3.body);
  const r4 = await bid(A, [{ playerInId: X, playerOutId: aDef[0].playerId, amount: sA.budget.remaining + 1 }]);
  check("refus : budget dépassé", r4.status === 400, r4.body);
  const gkFree = await freeOfLine("GK", [], effectDay);
  if (gkFree.length) {
    const r5 = await bid(A, [{ playerInId: gkFree[0], playerOutId: aDef[0].playerId, amount: 1 }]);
    check("refus : 2e gardien (GK contre DEF)", r5.status === 400, r5.body);
  }
  const outsider = await apiPost(A, "/api/mercato-hiver", { leagueId: 40, bids: [] });
  check("refus : ligue dont on n'est pas membre", outsider.status === 403, outsider.status);

  // 4. Scénario de tour : égalité sur X (A et B), Y gagné par C sur D
  const bDef = squadB.filter((p) => p.line === "DEF");
  const cMid = squadC.filter((p) => p.line === "MID");
  const dMid = (sD.squad as Squad).filter((p) => p.line === "MID");
  check("A mise 5 sur X", (await bid(A, [{ playerInId: X, playerOutId: aDef[0].playerId, amount: 5 }])).status === 200);
  check("B mise 5 sur X", (await bid(B, [{ playerInId: X, playerOutId: bDef[0].playerId, amount: 5 }])).status === 200);
  check("C mise 4 sur Y", (await bid(C, [{ playerInId: Y, playerOutId: cMid[0].playerId, amount: 4 }])).status === 200);
  check("D mise 2 sur Y", (await bid(D, [{ playerInId: Y, playerOutId: dMid[0].playerId, amount: 2 }])).status === 200);

  // 5. Secret pendant le tour (§5.5)
  g = (await apiGet(adm, `/api/admin/mercato-hiver?leagueId=${LEAGUE}`)).body;
  const raw = JSON.stringify(g);
  check("admin : 4 mises enregistrées signalées", g.participants.filter((p: { hasSubmitted: boolean }) => p.hasSubmitted).length === 4);
  check("admin : aucune mise ni montant exposé pendant le tour", g.publicBids.length === 0 && !raw.includes(`"playerInId":${X}`));
  check("participant : pas de mises publiques pendant le tour", (await state(B)).publicBids.length === 0);

  // 6. Fermeture et dépouillement
  check("fermeture", (await admin(adm, "close-round")).status === 200);
  const late = await bid(A, [{ playerInId: X, playerOutId: aDef[0].playerId, amount: 6 }]);
  check("refus : mise après fermeture", late.status === 400, late.body);
  const teamBefore = await prisma.$queryRawUnsafe<{ n: number }[]>("SELECT COUNT(*) n FROM TEAM WHERE ID_LEAGUE = ?", LEAGUE);
  const sim = await admin(adm, "simulate-round");
  const simRows = (sim.body?.simulation ?? []) as { userId: number; playerInId: number; status: string }[];
  check("simulation : 4 lignes, issues prévues", sim.status === 200 && simRows.length === 4
    && simRows.find((r) => r.userId === C.userId && r.playerInId === Y)?.status === "won", sim.body);
  const teamAfterSim = await prisma.$queryRawUnsafe<{ n: number }[]>("SELECT COUNT(*) n FROM TEAM WHERE ID_LEAGUE = ?", LEAGUE);
  const stillPending = await prisma.$queryRawUnsafe<{ n: number }[]>(
    "SELECT COUNT(*) n FROM AUCTION_BID b JOIN AUCTION a ON a.id = b.auction_id WHERE a.type = 'winter' AND a.league_id = ? AND b.status = 'pending'", LEAGUE
  );
  check("simulation sans effet (TEAM et mises inchangées)", Number(teamBefore[0].n) === Number(teamAfterSim[0].n) && Number(stillPending[0].n) === 4);
  const res = await admin(adm, "resolve-round");
  check("dépouillement", res.status === 200, res.body);
  console.log("      " + res.body?.message);

  const pub = (await state(D)).publicBids as { userId: number; playerInId: number; status: string; amount: number }[];
  check("mises publiques après dépouillement (4)", pub.length === 4, pub.length);
  const st = (u: Session, p: number) => pub.find((b) => b.userId === u.userId && b.playerInId === p)?.status;
  check("égalité X : A et B à égalité, personne n'a X", st(A, X) === "tie" && st(B, X) === "tie");
  check("Y : C gagne, D perd", st(C, Y) === "won" && st(D, Y) === "lost");

  const after = await state(A);
  check("A : points de l'égalité rendus", after.budget.remaining === sA.budget.assigned, after.budget);
  const afterC = await state(C);
  check("C : budget débité de 4", afterC.budget.remaining === sC.budget.assigned - 4, afterC.budget);

  const team = await prisma.$queryRawUnsafe<{ ID_PLAYER: number; DAY_FIRST: number; DAY_LAST: number }[]>(
    "SELECT ID_PLAYER, DAY_FIRST, DAY_LAST FROM TEAM WHERE ID_LEAGUE = ? AND ID_USER = ? AND ID_PLAYER IN (?, ?)",
    LEAGUE, C.userId, Y, cMid[0].playerId
  );
  const yRow = team.find((t) => Number(t.ID_PLAYER) === Y);
  const outRow = team.find((t) => Number(t.ID_PLAYER) === cMid[0].playerId && Number(t.DAY_LAST) === effectDay - 1);
  check(`TEAM : Y entre à J${effectDay}`, !!yRow && Number(yRow.DAY_FIRST) === effectDay, team);
  check(`TEAM : sortant de C finit à J${effectDay - 1}`, !!outRow, team);
  check("effectif de C toujours à 13", afterC.squad.length === 13 && afterC.squad.some((p: { playerId: number }) => p.playerId === Y));
  const xTaken = await prisma.$queryRawUnsafe<{ n: number }[]>(
    "SELECT COUNT(*) n FROM TEAM WHERE ID_LEAGUE = ? AND ID_PLAYER = ? AND DAY_LAST >= ?", LEAGUE, X, effectDay
  );
  check("X reste libre après l'égalité", Number(xTaken[0].n) === 0);

  check("suppression refusée après un dépouillement", (await admin(adm, "delete")).status === 400);

  // 7. Tour 2 : le sortant de C est misable par les autres, terminer
  check("tour 2 ouvert", (await admin(adm, "open-next")).status === 200);
  const r6 = await bid(A, [{ playerInId: cMid[0].playerId, playerOutId: aAtt[0].playerId, amount: 1 }]);
  check("A peut miser sur le joueur libéré par C", r6.status === 200, r6.body);
  check("terminer refusé avec une mise en cours", (await admin(adm, "close-auction")).status === 400);
  check("A retire sa mise", (await bid(A, [])).status === 200);
  check("terminer le mercato", (await admin(adm, "close-auction")).status === 200);
  check("mercato terminé : plus de mise possible", (await bid(A, [{ playerInId: X, playerOutId: aDef[0].playerId, amount: 1 }])).status === 400);
  const auc = (await apiGet(A, `/api/auction?leagueId=${LEAGUE}`)).body;
  check("/api/auction ne propose plus d'enchère", auc.auction === null, auc);

  console.log(failures === 0 ? "\nRECETTE OK" : `\nRECETTE : ${failures} échec(s)`);
  await prisma.$disconnect();
  process.exit(failures ? 1 : 0);
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
