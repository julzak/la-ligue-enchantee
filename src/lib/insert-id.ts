import { prisma } from "@/lib/prisma";

/**
 * INSERT puis LAST_INSERT_ID() sur la MÊME connexion (code review 2026-12-21).
 * Lancés séparément sur le pool Prisma, les deux requêtes peuvent partir sur
 * deux connexions : LAST_INSERT_ID() renvoie alors 0 ou l'id d'un autre insert.
 * La transaction interactive épingle une connexion (y compris sur MyISAM, où
 * elle n'apporte pas d'atomicité mais garde la connexion).
 */
export async function insertAndGetId(sql: string, ...params: unknown[]): Promise<number> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(sql, ...params);
    const [row] = await tx.$queryRawUnsafe<{ id: bigint | number }[]>("SELECT LAST_INSERT_ID() AS id");
    const id = Number(row?.id ?? 0);
    if (!id) throw new Error("LAST_INSERT_ID() vide après insertion");
    return id;
  });
}
