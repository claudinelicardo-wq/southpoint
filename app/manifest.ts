import type { MetadataRoute } from "next";

// PWA manifest — lets staff install South Point to the tablet home screen. It
// then launches full-screen and caches the app shell, so it opens instantly and
// feels like a native app rather than a browser tab.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "South Point Cafe & Lounge",
    short_name: "South Point",
    description:
      "Point of sale, inventory, and operations for South Point Cafe & Lounge.",
    start_url: "/dashboard",
    display: "standalone",
    orientation: "any",
    background_color: "#fffdf6",
    theme_color: "#3a4fbf",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      // Extra padding keeps the wordmark inside Android's circular/squircle crop.
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
