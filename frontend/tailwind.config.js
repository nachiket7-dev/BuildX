import palette from "tailwindcss/colors";

// Hex copies of design-tokens.css, needed because classes such as bg-indigo-500/10 mix in opacity.
// Every hue the app may use maps to one family here, so stray classes stay on the palette.
const accent = {
  50: "#F0F0FF", 100: "#E0E0FF", 200: "#C4C4FF", 300: "#A9A9FA", 400: "#8F8FF7", 500: "#7C7CF4",
  600: "#6E6EE8", 700: "#5656C9", 800: "#3C3C8F", 900: "#28284F", 950: "#1C1C2E",
};
const neutral = {
  50: "#FAFAFA", 100: "#FAFAFA", 200: "#E4E4E9", 300: "#D4D4DB", 400: "#A1A1AA", 500: "#9494A3",
  600: "#52525B", 700: "#3F3F46", 800: "#1F1F23", 900: "#18181B", 950: "#0A0A0B",
};

/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  darkMode: "class",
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
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', '"Fira Code"', "monospace"],
        display: ['"Plus Jakarta Sans"', "Inter", "system-ui", "sans-serif"],
      },
      fontSize: {
        "2xs": ["var(--text-2xs)", "1rem"],
        xs: ["var(--text-xs)", "1.125rem"],
        ui: ["var(--text-ui)", "1.25rem"],
        sm: ["var(--text-sm)", "1.375rem"],
      },
      colors: {
        zinc: neutral,
        slate: neutral,
        gray: neutral,
        indigo: accent,
        purple: accent,
        violet: accent,
        green: palette.emerald,
        yellow: palette.amber,
        blue: palette.sky,
        cyan: palette.sky,
        surface: {
          0: "var(--color-surface-0)",
          1: "var(--color-surface-1)",
          2: "var(--color-surface-2)",
          3: "var(--color-surface-3)",
        },
        default: "var(--color-border)",
        strong: "var(--color-border-strong)",
        danger: {
          DEFAULT: "var(--color-danger)",
          dim: "var(--color-danger-dim)",
        },
        success: {
          DEFAULT: "var(--color-success)",
          dim: "var(--color-success-dim)",
        },
        warning: {
          DEFAULT: "var(--color-warning)",
          dim: "var(--color-warning-dim)",
        },
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          hover: "var(--color-accent-hover)",
          active: "var(--color-accent-active)",
          muted: "var(--color-accent-muted)",
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        bg: {
          DEFAULT: "#0A0A0B",
          surface: "#111113",
          surface2: "#18181B",
          surface3: "#1F1F23",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
    },
  },
  plugins: [],
};
