import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        border: "#d7dee8",
        surface: "#f6f8fb",
        ink: "#162033",
        muted: "#5c6b80"
      }
    }
  },
  plugins: []
};

export default config;
