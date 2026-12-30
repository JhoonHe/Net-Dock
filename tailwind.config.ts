import type { Config } from "tailwindcss";

/**
 * Los colores semánticos de NetDock se resuelven con los tokens CSS `--nd-*`
 * definidos en `src/styles/tokens.css` (tema `dark` / `light` sobre `<html data-theme>`).
 */
const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: ["selector", '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        "nd-bg-app": "var(--nd-bg-app)",
        "nd-bg-sidebar": "var(--nd-bg-sidebar)",
        "nd-bg-workspace": "var(--nd-bg-workspace)",
        "nd-bg-surface": "var(--nd-bg-surface)",
        "nd-bg-elevated": "var(--nd-bg-elevated)",
        "nd-border": "var(--nd-border)",
        "nd-text-primary": "var(--nd-text-primary)",
        "nd-text-secondary": "var(--nd-text-secondary)",
        "nd-text-muted": "var(--nd-text-muted)",
        "nd-accent-primary": "var(--nd-accent-primary)",
        "nd-accent-primary-hover": "var(--nd-accent-primary-hover)",
        "nd-accent-secondary": "var(--nd-accent-secondary)",
        "nd-status-online": "var(--nd-status-online)",
        "nd-status-offline": "var(--nd-status-offline)",
        "nd-status-warning": "var(--nd-status-warning)",
        "nd-status-danger": "var(--nd-status-danger)",
      },
    },
  },
  plugins: [],
};

export default config;
