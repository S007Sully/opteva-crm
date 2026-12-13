import type { MetadataRoute } from "next";
import { brand } from "@/lib/brand";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: `${brand.name} CRM`, short_name: brand.name, description: "Your business workspace",
    start_url: "/", display: "standalone", background_color: brand.navy, theme_color: brand.navy,
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  };
}
