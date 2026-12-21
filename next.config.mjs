/** @type {import('next').NextConfig} */
const nextConfig = {
  // Build à part (code review M11) : le déploiement construit dans
  // .next-build (NEXT_DIST_DIR) puis bascule sur .next seulement si le build
  // réussit. En service, NEXT_DIST_DIR n'est pas défini : on lit .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Logos de clubs et de ligues : servis avant avec max-age=0, le navigateur
  // revalidait chaque logo à chaque page (code review 2026-12-21). Un logo
  // remplacé met jusqu'à 7 jours à se rafraîchir, sauf renommage du fichier.
  // En-têtes de sécurité sur tout le site (code review 2026-12-21, basse) :
  // pas d'intégration du site dans une iframe tierce, pas de devinette de type
  // MIME, HTTPS forcé un an. Pas de CSP stricte : elle demanderait d'auditer
  // chaque script inline et chaque image distante.
  poweredByHeader: false,
  async headers() {
    const security = [
      { key: "Strict-Transport-Security", value: "max-age=31536000" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ];
    return [
      { source: "/:path*", headers: security },
      ...["/clubs/:path*", "/leagues/:path*"].map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: "public, max-age=604800" }],
      })),
    ];
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "img.sofascore.com",
      },
    ],
  },
};

export default nextConfig;
