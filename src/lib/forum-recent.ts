import { prisma } from "@/lib/prisma";

/**
 * Derniers messages du forum d'une ligue, pour l'encart « Perles du forum » du
 * classement. Il affichait trois extraits figés de la saison 2025-2026 (code
 * review 2026-12-21).
 */
export interface ForumExcerpt {
  topicId: number;
  title: string;
  author: string;
  excerpt: string;
}

export function toExcerpt(content: string, max = 110): string {
  const text = content
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\*\*|__|~~|`/g, "") // gras, souligné, barré, code (markdown du forum)
    .replace(/(^|\s)[#>]+\s/g, " ") // titres et citations
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export async function getRecentForumExcerpts(leagueDbId: number, limit = 3): Promise<ForumExcerpt[]> {
  const rows = await prisma.$queryRawUnsafe<{ topic_id: number; title: string; name: string | null; content: string }[]>(
    `SELECT p.topic_id, t.title, u.NAME AS name, p.content
       FROM FORUM_POST p
       JOIN FORUM_TOPIC t ON t.id = p.topic_id
       LEFT JOIN USER u ON u.ID_USER = p.author_id
      WHERE t.league_id = ?
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT ?`,
    leagueDbId,
    limit
  );
  return rows
    .map((r) => ({
      topicId: Number(r.topic_id),
      title: r.title,
      author: (r.name ?? "").replace(/<[^>]*>/g, "").trim() || "Anonyme",
      excerpt: toExcerpt(r.content ?? ""),
    }))
    .filter((r) => r.excerpt.length > 0);
}
