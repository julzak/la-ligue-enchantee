import { prisma, inParams } from "./prisma";
import { getCurrentSeasonKey } from "./season";
import {
  getLeagueBySlug,
  getLeagueStandings,
  getBestPerformances,
  getWorstPerformances,
  getCurrentMatchday,
  getParticipantDayScores,
  getCupContextForDay,
} from "./db";

// Socle de génération de la synthèse Lia, partagé par la route POST /api/topo
// (déclenchement manuel / regénération) et par la publication d'une journée
// (api/admin/publish, génération automatique). Aucune logique de HTTP ici.

const GEMINI_KEY = process.env.GEMINI_API_KEY ?? "";
const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY ?? "";

export class TopoError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface TopoResult {
  topo: string;
  matchday: number;
  cached: boolean;
  isProvisional: boolean;
}

async function callClaude(prompt: string): Promise<string> {
  if (!ANTHROPIC_KEY) throw new Error("No Anthropic key");
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": ANTHROPIC_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-sonnet-5-5",
      // Sonnet 5.5 : thinking actif par defaut et compte dans max_tokens ;
      // "disabled" renvoie 400, "between_tools" le coupe hors appels d'outils
      // pour garder le budget 600 et content[0] en bloc text.
      thinking: { type: "between_tools" },
      max_tokens: 600,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!res.ok) throw new Error(`Claude: ${res.status}`);
  const data = await res.json();
  const block = (data.content ?? []).find((b: { type?: string; text?: string }) => b.type === "text");
  return (block?.text ?? "").trim();
}

async function callGemini(modelId: string, prompt: string): Promise<string> {
  // Flash 3.x : thinking actif PAR DÉFAUT, il faut le couper explicitement sinon
  // il consomme les 600 tokens et la synthèse sort tronquée (MAX_TOKENS).
  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: 600,
    thinkingConfig: { thinkingBudget: 0 },
  };
  const body: Record<string, unknown> = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig,
  };
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent?key=${GEMINI_KEY}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
  );
  if (!res.ok) {
    // Le corps de la réponse porte la cause (clé invalide, paramètre refusé...).
    // Sans lui, les 400 de décembre 2026 étaient indiagnosticables (code review
    // 2026-12-21, H2). L'URL (qui contient la clé) n'est jamais loguée.
    const detail = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 400);
    const err = new Error(`Gemini ${modelId}: ${res.status} ${res.statusText} ${detail}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  const parts: { text?: string }[] = data.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.text ?? "").join("").trim();
}

// Génère (ou renvoie le cache de) la synthèse Lia pour une ligue, sur la journée
// courante. `force` bypass le cache pour regénérer. Lève TopoError(404) si la
// ligue est inconnue, TopoError(503) si tous les modèles sont indisponibles.
export async function generateTopo(slug: string, force = false): Promise<TopoResult> {
  const league = await getLeagueBySlug(slug);
  if (!league) {
    throw new TopoError("Ligue non trouvée", 404);
  }

  const [standings, bestPerfs, worstPerfs, currentDay] = await Promise.all([
    getLeagueStandings(league.dbId),
    getBestPerformances(undefined, 5),
    getWorstPerformances(undefined, 5),
    getCurrentMatchday(),
  ]);

  const cupContext = await getCupContextForDay(currentDay);

  // Check how many matches are played this matchday
  const matchCounts = await prisma.$queryRawUnsafe<{ total: number; played: number }[]>(
    "SELECT COUNT(*) as total, SUM(home_score IS NOT NULL) as played FROM MATCH_SCHEDULE WHERE season = ? AND matchday = ?",
    await getCurrentSeasonKey(), currentDay
  );
  const totalMatches = Number(matchCounts[0]?.total ?? 9);
  const playedMatches = Number(matchCounts[0]?.played ?? 0);
  const isIncomplete = playedMatches < totalMatches && playedMatches > 0;

  // Check if already generated for this matchday
  // TOPO est scopé par saison (code review M6) : sans ça, la J14 de la saison
  // passée servait de cache à la J14 de la saison en cours.
  const seasonKey = await getCurrentSeasonKey();
  const existing = await prisma.$queryRawUnsafe<{ content: string; is_provisional: number }[]>(
    "SELECT content, is_provisional FROM TOPO WHERE season = ? AND matchday = ? AND league_slug = ? LIMIT 1",
    seasonKey,
    currentDay,
    slug
  );

  // If a final (non-provisional) topo exists, return it
  // If a provisional topo exists but the day is now complete, allow regeneration
  // If `force === true`, always regenerate (bypass cache)
  if (existing.length > 0 && !force) {
    const wasProvisional = existing[0].is_provisional === 1;
    if (!wasProvisional || isIncomplete) {
      return {
        topo: existing[0].content,
        matchday: currentDay,
        cached: true,
        isProvisional: wasProvisional,
      };
    }
    // wasProvisional && !isIncomplete → day is now complete, regenerate final version
  }

  // Build context for the LLM
  const top5 = standings.standings.slice(0, 5);
  const bottom3 = standings.standings.slice(-3);
  const progressions = standings.standings.filter((s) => s.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 3);
  const drops = standings.standings.filter((s) => s.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, 3);

  const dayRanked = [...standings.standings].sort((a, b) => b.lastMatchdayPoints - a.lastMatchdayPoints);
  const dayBest = dayRanked[0];
  const dayWorst = dayRanked[dayRanked.length - 1];

  // Get player details for ALL participants (so Lia knows exactly who owns what)
  const participantDetails: string[] = [];
  for (const p of dayRanked) {
    const dayScores = await getParticipantDayScores(league.dbId, p.userId, currentDay);
    const sorted = [...dayScores].sort((a, b) => b.total - a.total);
    const realPlayers = sorted.filter((s) => !s.playerName.startsWith("Gardiens"));
    const topPlayers = realPlayers.slice(0, 3).map((s) => `${s.playerName}: ${s.total} pts${s.goals > 0 ? ` [${s.goals} but${s.goals > 1 ? "s" : ""}]` : ""}${s.passes > 0 ? ` [${s.passes} passe${s.passes > 1 ? "s" : ""}]` : ""}`);
    const worstPlayers = realPlayers.slice(-2).map((s) => `${s.playerName}: ${s.total} pts`);
    participantDetails.push(`${p.userName} (${p.lastMatchdayPoints} pts, ${p.rank}e) :\n  Meilleurs : ${topPlayers.join(", ")}\n  Pires : ${worstPlayers.join(", ")}`);
  }

  // Build cup section if this day had a cup round
  let cupSection = "";
  if (cupContext && cupContext.matches.length > 0) {
    const participantIds = new Set(standings.standings.map((s) => s.userId));
    const cupUserIds = Array.from(new Set(
      cupContext.matches.flatMap((m) => [m.user1Id, m.user2Id].filter((id): id is number => id !== null))
    ));
    const cupUsers = cupUserIds.length > 0
      ? await (async () => { const [ph, vs] = inParams(cupUserIds); return prisma.$queryRawUnsafe<{ ID_USER: number; NAME: string }[]>(
          `SELECT ID_USER, NAME FROM USER WHERE ID_USER IN (${ph})`, ...vs); })()
      : [];
    const nameOf = new Map(cupUsers.map((u) => [
      Number(u.ID_USER),
      (u.NAME ?? "").replace(/<[^>]*>/g, "").trim(),
    ]));

    // Only include matches involving at least one participant from this league
    const relevantMatches = cupContext.matches.filter((m) =>
      (m.user1Id && participantIds.has(m.user1Id)) ||
      (m.user2Id && participantIds.has(m.user2Id))
    );

    if (relevantMatches.length > 0) {
      const winners: string[] = [];
      const losers: string[] = [];
      const pending: string[] = [];
      for (const m of relevantMatches) {
        const n1 = m.user1Id ? nameOf.get(m.user1Id) ?? `#${m.user1Id}` : "—";
        const n2 = m.user2Id ? nameOf.get(m.user2Id) ?? `#${m.user2Id}` : "—";
        const s1 = m.score1 !== null ? m.score1.toFixed(1) : "?";
        const s2 = m.score2 !== null ? m.score2.toFixed(1) : "?";
        if (m.winnerId === null) {
          pending.push(`Match en cours : ${n1} (${s1} pts) vs ${n2} (${s2} pts)`);
          continue;
        }
        const winnerIsUser1 = m.winnerId === m.user1Id;
        const winnerName = winnerIsUser1 ? n1 : n2;
        const loserName = winnerIsUser1 ? n2 : n1;
        const winnerScore = winnerIsUser1 ? s1 : s2;
        const loserScore = winnerIsUser1 ? s2 : s1;
        winners.push(`${winnerName} (${winnerScore} pts)`);
        losers.push(`${loserName} (${loserScore} pts)`);
      }
      const sectionParts: string[] = [];
      if (winners.length > 0) {
        sectionParts.push(`QUALIFIÉS pour le tour suivant : ${winners.join(" ; ")}`);
        sectionParts.push(`ÉLIMINÉS de la Coupe : ${losers.join(" ; ")}`);
      }
      if (pending.length > 0) sectionParts.push(pending.join("\n"));
      cupSection = `\n🏆 Coupe Enchantée - ${cupContext.round} (J${cupContext.matchday}) :\n${sectionParts.join("\n")}\n`;
    }
  }

  const context = `
Ligue : ${league.name}
Journée : ${currentDay}
${cupSection}

Classement général (top 5) :
${top5.map((s) => `${s.rank}. ${s.userName} - ${s.totalPoints} pts (J${currentDay}: ${s.lastMatchdayPoints} pts)`).join("\n")}

Bas du classement :
${bottom3.map((s) => `${s.rank}. ${s.userName} - ${s.totalPoints} pts (J${currentDay}: ${s.lastMatchdayPoints} pts)`).join("\n")}

Meilleur score de la journée : ${dayBest?.userName} avec ${dayBest?.lastMatchdayPoints} pts
Pire score de la journée : ${dayWorst?.userName} avec ${dayWorst?.lastMatchdayPoints} pts

Progressions au classement :
${progressions.map((s) => `${s.userName} : +${s.delta} places (maintenant ${s.rank}e)`).join("\n") || "Aucune"}

Chutes au classement :
${drops.map((s) => `${s.userName} : ${s.delta} places (maintenant ${s.rank}e)`).join("\n") || "Aucune"}

Meilleures performances joueurs L1 :
${bestPerfs.map((p) => `${p.playerName} (${p.club}) - ${p.points} pts (${p.detail})`).join("\n")}

Pires performances joueurs L1 :
${worstPerfs.map((p) => `${p.playerName} (${p.club}) - ${p.points} pts`).join("\n")}

Total journée : ${standings.pointsJournee.toFixed(1)} pts pour ${standings.standings.length} participants

Détail par participant (meilleurs/pires joueurs L1 de LEUR effectif) :
${participantDetails.join("\n\n")}
`;

  // Modèles STABLES uniquement (pas de preview : retrait possible sans préavis).
  // 3.8 Flash en primaire : respecte la consigne 4-5 phrases et les faits (test
  // scripts/test-topo-cup-fix.ts, 2026-09-24), là où 2.5 Pro déborde en 3-4
  // paragraphes. Repli 3.6 Flash (testé le 2026-11-11). 2.5 Pro (arrêt le
  // 01/12/2026) et 3.5 Flash (retiré, routé vers 3.6) ont été retirés de la chaîne.
  const MODELS = ["gemini-3.8-flash", "gemini-3.6-flash"];

  const prompt = `Tu es Lia, la chroniqueuse IA de La Ligue Enchantée, un jeu de fantasy football entre potes qui dure depuis 20 ans. Écris la synthèse de la journée ${currentDay} pour la ${league.name}.

Ton style :
- Élégant, mordant, drôle. Style chronique sportive british avec une pointe d'ironie française.
- JAMAIS de long tirets (—), JAMAIS les mots "pauvre", "misérables", "misérable", "pathétique", "néant", "hécatombe", "décombres", "abysses". Le chambrage est fin et spirituel, jamais misérabiliste.
- Sois SYNTHÉTIQUE : 4-5 phrases max, chaque phrase doit porter un fait + une punchline.
- IMPORTANT : utilise UNIQUEMENT les joueurs listés dans le détail par participant ci-dessous. Ne devine PAS quels joueurs appartiennent à qui — c'est indiqué explicitement. Ne fais AUCUNE déduction basée sur le club réel d'un joueur.
- Les "Gardiens [Club]" sont des joueurs fictifs (forfait), ignore-les dans tes commentaires. Cite les vrais joueurs par leur NOM uniquement.
- Tu relies les performances des participants aux joueurs de LEUR effectif. Invente des vannes contextuelles.
- Tu cites les noms des participants ET les noms des joueurs de L1 (pas leur club).
- Tu donnes la nouvelle position au classement quand il y a un mouvement.
- 1-2 emojis max, bien placés.
- 3e personne uniquement (pas de "tu" ni "vous").
- Pas de formules de politesse, pas d'intro. Attaque direct.
- Si une section "Coupe Enchantée" est présente dans les données, consacre-lui 1 phrase dédiée. RÈGLE STRICTE : pour citer un qualifié, recopie EXACTEMENT un nom de la ligne "QUALIFIÉS pour le tour suivant". Pour citer un éliminé, recopie EXACTEMENT un nom de la ligne "ÉLIMINÉS de la Coupe". N'inverse JAMAIS qualifié/éliminé. Ne déduis PAS le résultat à partir des scores ou des performances de joueurs : copie les noms tels quels. Place ensuite une punchline.

Voici les données de la journée :
${context}
${isIncomplete ? `\nATTENTION : cette journée est incomplète (${playedMatches}/${totalMatches} matchs joués, ${totalMatches - playedMatches} reporté(s)). Mentionne-le brièvement en fin de synthèse.\n` : ""}
Écris UNIQUEMENT le texte de la synthèse, rien d'autre.`;

  // Try primary model with retries, then fallback
  let text = "";
  for (const modelId of MODELS) {
    const maxRetries = modelId === MODELS[0] ? 3 : 1;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        text = await callGemini(modelId, prompt);
        if (text) break;
      } catch (modelErr: unknown) {
        const msg = (modelErr as Error).message ?? "";
        console.error(`Topo: ${modelId} attempt ${attempt}/${maxRetries} failed: ${msg.slice(0, 500)}`);
        // Une erreur 4xx (hors 429) se reproduira à l'identique : inutile
        // d'attendre et de réessayer, on passe au modèle suivant.
        const status = (modelErr as { status?: number }).status;
        if (status && status >= 400 && status < 500 && status !== 429) break;
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 3000 * attempt));
        }
      }
    }
    if (text) break;
  }
  // Filet de secours (payant, déclenché seulement si TOUT Gemini est indisponible)
  if (!text && ANTHROPIC_KEY) {
    try {
      text = await callClaude(prompt);
      if (text) console.log("Topo: fallback Claude Sonnet 5.5 OK");
      else console.error("Topo: fallback Claude Sonnet 5.5 a renvoyé un texte vide");
    } catch (e: unknown) {
      console.error("Topo: Claude fallback failed:", (e as Error).message);
    }
  }

  if (!text) {
    throw new TopoError("Tous les modèles IA sont indisponibles. Réessayez dans quelques minutes.", 503);
  }

  // Save to DB (mark as provisional if matchday incomplete)
  await prisma.$executeRawUnsafe(
    "INSERT INTO TOPO (season, matchday, league_slug, content, is_provisional) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE content = VALUES(content), is_provisional = VALUES(is_provisional), created_at = CURRENT_TIMESTAMP",
    seasonKey,
    currentDay,
    slug,
    text,
    isIncomplete ? 1 : 0
  );

  return { topo: text, matchday: currentDay, cached: false, isProvisional: isIncomplete };
}
