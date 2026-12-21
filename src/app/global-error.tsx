"use client";

// Filet ultime si le layout racine lui-même plante : HTML minimal, sans
// dépendre des styles du site (code review 2026-12-21, H4).
export default function GlobalError() {
  return (
    <html lang="fr">
      <body style={{ background: "#0b0d10", color: "#e5e7eb", fontFamily: "system-ui, sans-serif", textAlign: "center", padding: "4rem 1rem" }}>
        <h1 style={{ fontSize: "1.25rem" }}>La Ligue Enchantée ne répond pas pour l&apos;instant</h1>
        <p style={{ fontSize: "0.9rem", opacity: 0.7 }}>Recharge la page dans un instant. Si le problème continue, préviens un admin.</p>
        <button onClick={() => window.location.reload()} style={{ marginTop: "1rem", padding: "0.5rem 1rem", borderRadius: 8 }}>
          Recharger
        </button>
      </body>
    </html>
  );
}
