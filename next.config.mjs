/** @type {import('next').NextConfig} */
const nextConfig = {
  // Logos de clubs et de ligues : servis avant avec max-age=0, le navigateur
  // revalidait chaque logo à chaque page (code review 2026-12-21). Un logo
  // remplacé met jusqu'à 7 jours à se rafraîchir, sauf renommage du fichier.
  async headers() {
    return ["/clubs/:path*", "/leagues/:path*"].map((source) => ({
      source,
      headers: [{ key: "Cache-Control", value: "public, max-age=604800" }],
    }));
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
