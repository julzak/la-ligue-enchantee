import { NextResponse } from "next/server";

/**
 * Réponse 500 avec un détail lisible. Les erreurs Prisma (requête SQL, noms de
 * tables et de colonnes) ne sont plus renvoyées au navigateur : elles restent
 * dans les logs serveur (code review 2026-12-21). Les erreurs métier gardent
 * leur message.
 */
export function apiErrorDetail(e: unknown): string {
  if (!(e instanceof Error)) return "";
  if (e.name.startsWith("Prisma") || /prisma|Raw query failed/i.test(e.message)) {
    return "erreur de base de données (détail dans les logs du serveur)";
  }
  return e.message.split("\n").slice(-3).join(" ").trim();
}

export function jsonError500(tag: string, e: unknown, prefix: string) {
  console.error(tag, e);
  const detail = apiErrorDetail(e);
  return NextResponse.json(
    { error: `${prefix} : ${detail || "erreur inconnue"}` },
    { status: 500 }
  );
}
