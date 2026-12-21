// Retour visuel pendant le rendu serveur d'un onglet de ligue (code review
// 2026-12-21) : sans lui, un clic ne montrait rien pendant 150 à 300 ms.
export default function LigueLoading() {
  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-3 animate-pulse" aria-busy="true" aria-label="Chargement">
      <div className="h-6 w-48 rounded bg-surface-2" />
      <div className="h-24 rounded-lg bg-surface" />
      <div className="h-10 rounded bg-surface" />
      <div className="h-10 rounded bg-surface" />
      <div className="h-10 rounded bg-surface" />
    </div>
  );
}
