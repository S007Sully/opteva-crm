import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "opteva CRM", short_name: "opteva", description: "Inbox, leads and pipeline.",
    start_url: "/", scope: "/", display: "standalone", orientation: "portrait",
    background_color: "#182b63", theme_color: "#182b63",
    icons: [
      { src: "/pwa-icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [{ name: "Inbox", url: "/inbox" }, { name: "Lead lists", url: "/lists" }, { name: "Tasks", url: "/tasks" }],
  };
}
