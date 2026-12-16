import type { MetadataRoute } from "next";
import { portalEnv } from "@/server/portal";

// Built per request so PORTAL_TITLE comes from the running container, not the build.
export const dynamic = "force-dynamic";

// Lets the family add the home screen to a phone's home screen.
export default function manifest(): MetadataRoute.Manifest {
  const { title } = portalEnv();
  return {
    name: title,
    short_name: title,
    description: "The home screen of your family's computer.",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f2ea",
    theme_color: "#f6f2ea",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png" },
    ],
  };
}
