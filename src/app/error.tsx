"use client";

// Page d'erreur de l'app (code review 2026-12-21, H4). Avant elle, toute erreur
// serveur affichait l'écran générique « Application error ». Le cas le plus
// fréquent chez un joueur : un onglet resté ouvert pendant une mise à jour du
// site, que le rechargement complet règle.
export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
      <h1 className="text-xl text-white font-serif">Oups, la page n&apos;a pas pu s&apos;afficher</h1>
      <p className="text-sm text-muted">
        Le site a peut-être été mis à jour pendant que la page était ouverte. Recharge-la ; si le problème
        continue, préviens un admin.
      </p>
      <div className="flex gap-2 justify-center">
        <button
          onClick={() => window.location.reload()}
          className="px-4 py-2 rounded-lg bg-gold text-black text-sm font-medium"
        >
          Recharger la page
        </button>
        <button onClick={() => reset()} className="px-4 py-2 rounded-lg bg-surface-2 text-white text-sm">
          Réessayer
        </button>
      </div>
    </div>
  );
}
