import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/app/**/*.{ts,tsx}",
    "./src/components/**/*.{ts,tsx}",
    "./src/lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        stadium: {
          bg: "#090C10",
          surface: "#11161D",
          card: "#161C24",
          border: "#232C38",
          muted: "#8B98A9",
          accent: "#F97316",
          accentHover: "#EA580C",
          live: "#10B981",
          danger: "#EF4444",
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;