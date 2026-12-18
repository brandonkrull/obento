import type { MetadataRoute } from "next";

// Lets the family add their mail to a phone's home screen, with its own icon (icon.svg, apple-icon.png).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Mail",
    short_name: "Mail",
    description: "Your family's mail, kept at home.",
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
