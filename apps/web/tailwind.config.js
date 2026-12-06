export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "#08090b",
          900: "#0b0d10",
          850: "#0f1216",
          800: "#14181d",
          700: "#1c2128",
          600: "#2a313a",
          500: "#3d4650",
          400: "#5b6672",
          300: "#8b97a5",
          200: "#b9c3ce",
          100: "#e3e8ee",
        },
        accent: { DEFAULT: "#4f8cff", soft: "#1e3a6b", muted: "#2a4a7f" },
        ok: "#39c58a",
        warn: "#e2a33c",
        err: "#e5544b",
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      fontSize: { "2xs": ["11px", "16px"] },
    },
  },
  plugins: [],
};
