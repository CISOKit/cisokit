import type { Config } from "tailwindcss";
import {
  tokenColors,
  tokenDensity,
  tokenDuration,
  tokenEasing,
  tokenElevation,
  tokenSpacing,
} from "./src/design/tailwind-tokens";

export default {
  darkMode: "class",
  content: [
    "./pages/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./app/**/*.{ts,tsx}",
    "./src/**/*.{ts,tsx}",
  ],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      fontFamily: {
        sans: [
          "'Instrument Sans'",
          "-apple-system",
          "BlinkMacSystemFont",
          "system-ui",
          "sans-serif",
        ],
        mono: ["'IBM Plex Mono'", "ui-monospace", "monospace"],
        // Editorial serif for MARKETING SURFACES ONLY (landing, pricing, solutions,
        // about, breach-report). Do NOT use in the authenticated app:the app
        // is sans-only by design. Applied via the `font-serif` utility on <h1>/<h2>
        // in public pages. See mem://constraints/marketing-design-antipatterns.
        serif: ["'Instrument Serif'", "ui-serif", "Georgia", "serif"],
      },
      colors: {
        // Auto-generated from src/design/tokens.json. Run `npm run build:tokens`.
        // Brand reference values: brand/tokens.css. Primary is navy, accent is violet.
        ...tokenColors,
        // Semantic status roles: `text-success`, `bg-danger-soft`, `border-warning/40`.
        // Full color variables (`var(--color-success)`) exist for non-Tailwind CSS.
        status: {
          success: "rgb(var(--success) / <alpha-value>)",
          warning: "rgb(var(--warning) / <alpha-value>)",
          danger: "rgb(var(--danger) / <alpha-value>)",
          info: "rgb(var(--info) / <alpha-value>)",
        },
        sidebar: {
          DEFAULT: "rgb(var(--sidebar-background) / <alpha-value>)",
          foreground: "rgb(var(--sidebar-foreground) / <alpha-value>)",
          primary: "rgb(var(--sidebar-primary) / <alpha-value>)",
          "primary-foreground": "rgb(var(--sidebar-primary-foreground) / <alpha-value>)",
          accent: "rgb(var(--sidebar-accent) / <alpha-value>)",
          "accent-foreground": "rgb(var(--sidebar-accent-foreground) / <alpha-value>)",
          border: "rgb(var(--sidebar-border) / <alpha-value>)",
          ring: "rgb(var(--sidebar-ring) / <alpha-value>)",
        },
      },
      fontSize: {
        hero: ["4rem", { lineHeight: "1.05", letterSpacing: "-0.04em", fontWeight: "800" }],
        display: ["2.75rem", { lineHeight: "1.1", letterSpacing: "-0.035em", fontWeight: "700" }],
        metric: ["2rem", { lineHeight: "1", letterSpacing: "-0.04em", fontWeight: "800" }],
        micro: ["0.625rem", { lineHeight: "1.4", letterSpacing: "0.08em", fontWeight: "600" }],
        "2xs": ["0.625rem", { lineHeight: "1.4" }],
        "3xs": ["0.5rem", { lineHeight: "1.4" }],
      },
      // Named rhythm steps sit ALONGSIDE Tailwind's numeric scale: `gap-stack`,
      // `p-section`, `py-band`. Generated from tokens.json:see build-tokens.ts.
      spacing: tokenSpacing,
      // Three elevation rungs. `shadow-panel|overlay|modal`:nothing else.
      boxShadow: tokenElevation,
      transitionDuration: tokenDuration,
      transitionTimingFunction: tokenEasing,
      // Control heights: `h-control-md`, `min-h-row`.
      height: tokenDensity,
      minHeight: tokenDensity,
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "collapsible-down": {
          from: { height: "0", opacity: "0" },
          to: { height: "var(--radix-collapsible-content-height)", opacity: "1" },
        },
        "collapsible-up": {
          from: { height: "var(--radix-collapsible-content-height)", opacity: "1" },
          to: { height: "0", opacity: "0" },
        },
        "fade-in": {
          "0%": { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "scale-in": {
          "0%": { opacity: "0", transform: "scale(0.97)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        "slide-in-right": {
          "0%": { transform: "translateX(100%)" },
          "100%": { transform: "translateX(0)" },
        },
        "ambient-pulse": {
          "0%, 100%": { opacity: "0.4" },
          "50%": { opacity: "0.7" },
        },
        "count-up": {
          "0%": { opacity: "0", transform: "translateY(12px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "grid-fade": {
          "0%": { opacity: "0" },
          "100%": { opacity: "0.03" },
        },
        scanline: {
          "0%": { transform: "translateY(-100%)" },
          "100%": { transform: "translateY(100%)" },
        },
        "pulse-ring": {
          "0%": { boxShadow: "0 0 0 0 rgb(var(--warning) / 0.55)" },
          "70%": { boxShadow: "0 0 0 10px rgb(var(--warning) / 0)" },
          "100%": { boxShadow: "0 0 0 0 rgb(var(--warning) / 0)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "collapsible-down": "collapsible-down 0.25s cubic-bezier(0.16,1,0.3,1)",
        "collapsible-up": "collapsible-up 0.2s cubic-bezier(0.4,0,0.2,1)",
        "fade-in": "fade-in 0.3s ease-out",
        "scale-in": "scale-in 0.2s ease-out",
        "slide-in-right": "slide-in-right 0.3s ease-out",
        "ambient-pulse": "ambient-pulse 3s ease-in-out infinite",
        "count-up": "count-up 0.6s cubic-bezier(0.16,1,0.3,1)",
        "grid-fade": "grid-fade 0.8s ease-out forwards",
        scanline: "scanline 4s linear infinite",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
} satisfies Config;
