/**
 * Verrou en mémoire par clé (code review 2026-12-21, M1).
 *
 * L'app tourne en UNE seule instance Node (pm2 en mode fork, vérifié le
 * 2026-12-21) : un verrou de process suffit pour sérialiser les gestes
 * concurrents d'une même ligue (deux jokers sur le même joueur libre, double
 * clic qui consommerait deux jokers). Si l'app passe un jour en cluster, il
 * faudra un verrou partagé (GET_LOCK MySQL sur une connexion dédiée).
 */
const tails = new Map<string, Promise<unknown>>();

export async function withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => { release = r; });
  const tail = previous.then(() => mine);
  tails.set(key, tail);
  await previous.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (tails.get(key) === tail) tails.delete(key);
  }
}
