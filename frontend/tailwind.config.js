/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx,js,jsx}"],
  darkMode: "class",
  theme: {
    extend: {
      // rem-based spacing stays compact; reading text has a laptop-safe floor.
      fontSize: {
        xs: ["max(0.75rem, 11px)", { lineHeight: "1.5" }],
        sm: ["max(0.875rem, 12px)", { lineHeight: "1.5" }],
      },
      colors: {
        // Surfaces (resolved from CSS variables — switch with .dark on <html>)
        bg: {
          base: "rgb(var(--bg-base) / <alpha-value>)",
          panel: "rgb(var(--bg-panel) / <alpha-value>)",
          sidebar: "rgb(var(--bg-sidebar) / <alpha-value>)",
          input: "rgb(var(--bg-input) / <alpha-value>)",
          hover: "rgb(var(--bg-hover) / <alpha-value>)",
        },
        line: {
          DEFAULT: "rgb(var(--line) / <alpha-value>)",
          strong: "rgb(var(--line-strong) / <alpha-value>)",
          subtle: "rgb(var(--line-subtle) / <alpha-value>)",
        },
        ink: {
          primary: "rgb(var(--ink-primary) / <alpha-value>)",
          secondary: "rgb(var(--ink-secondary) / <alpha-value>)",
          muted: "rgb(var(--ink-muted) / <alpha-value>)",
        },
        // Brand accent: fox/lightning copper. Use sparingly for primary
        // actions, active states, and orchestration highlights.
        brand: {
          50: "#fbf5ef",
          100: "#f3e4d2",
          200: "#e3c29d",
          300: "#d19b64",
          400: "#bf7a38",
          500: "#a96528",
          600: "#8d4f1f",
          700: "#6f3d1a",
          800: "#552f18",
          900: "#3f2414",
          950: "#241108",
        },
        accent: {
          DEFAULT: "#a96528",
          hover: "#bf7a38",
        },
      },
      fontFamily: {
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
        mono: [
          "JetBrains Mono",
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "Monaco",
          "Consolas",
          "monospace",
        ],
      },
      boxShadow: {
        glow: "0 0 0 1px rgba(249,115,22,0.35), 0 0 20px -4px rgba(249,115,22,0.32)",
        card: "0 1px 0 0 rgba(255,255,255,0.03) inset, 0 8px 24px -16px rgba(15,23,42,0.08)",
        modal: "0 30px 60px -20px rgba(15,23,42,0.25), 0 18px 36px -18px rgba(15,23,42,0.18)",
      },
      keyframes: {
        "pulse-dot": {
          "0%, 100%": { opacity: "1", transform: "scale(1)" },
          "50%": { opacity: "0.4", transform: "scale(0.85)" },
        },
        shimmer: {
          "0%": { backgroundPosition: "-400px 0" },
          "100%": { backgroundPosition: "400px 0" },
        },
        "modal-in": {
          "0%": { opacity: "0", transform: "scale(0.95)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        "slide-up": {
          "0%": { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        "fade-in": {
          "0%": { opacity: "0" },
          "100%": { opacity: "1" },
        },
      },
      animation: {
        "pulse-dot": "pulse-dot 1.4s ease-in-out infinite",
        shimmer: "shimmer 1.6s linear infinite",
        "modal-in": "modal-in 200ms cubic-bezier(0.16, 1, 0.3, 1)",
        "slide-up": "slide-up 220ms cubic-bezier(0.16, 1, 0.3, 1)",
        "fade-in": "fade-in 150ms ease-out",
      },
    },
  },
  plugins: [],
};
