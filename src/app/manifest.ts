import type { MetadataRoute } from "next";

/** Lets phones install TripSplit to the home screen as an app (see public/sw.js for offline). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "TripSplit: plan the route, split the costs",
    short_name: "TripSplit",
    description: "Group trips with multi-stop routes, live balances and a one-tap UPI settle-up.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f6f6fb",
    theme_color: "#4b45e0",
    categories: ["travel", "finance"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
