import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Shortcuts } from "@/components/Shortcuts";
import { fontVariables } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "Mail",
  description: "Your family's mail, kept at home.",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Mail", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f2ea" },
    { media: "(prefers-color-scheme: dark)", color: "#1c1b18" },
  ],
};

export default function RootLayout({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="en" className={fontVariables}>
      <body className="min-h-dvh bg-paper font-sans text-ink">
        {children}
        {/* In the layout, so it keeps listening while one page gives way to the next. */}
        <Shortcuts />
      </body>
    </html>
  );
}
