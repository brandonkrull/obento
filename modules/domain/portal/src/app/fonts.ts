// Fraunces (headings) and Inter (everything else), from files in src/fonts so nothing is fetched at build or run
// time. Each comes in two subsets; the latin-ext family is chained after the latin one in the font stack
// (globals.css), so accented letters outside latin still render in the same face.

import localFont from "next/font/local";

export const fraunces = localFont({
  src: "../fonts/fraunces-latin.woff2",
  weight: "400 600",
  style: "normal",
  display: "swap",
  variable: "--font-fraunces",
  fallback: ["Georgia", "serif"],
});

export const frauncesExt = localFont({
  src: "../fonts/fraunces-latin-ext.woff2",
  weight: "400 600",
  style: "normal",
  display: "swap",
  preload: false,
  variable: "--font-fraunces-ext",
});

export const inter = localFont({
  src: "../fonts/inter-latin.woff2",
  weight: "400 600",
  style: "normal",
  display: "swap",
  variable: "--font-inter",
  fallback: ["system-ui", "sans-serif"],
});

export const interExt = localFont({
  src: "../fonts/inter-latin-ext.woff2",
  weight: "400 600",
  style: "normal",
  display: "swap",
  preload: false,
  variable: "--font-inter-ext",
});

export const fontVariables = [fraunces, frauncesExt, inter, interExt].map((font) => font.variable).join(" ");
