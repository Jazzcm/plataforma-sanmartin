/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,jsx}",
    "./src/**/*.{js,jsx}",
  ],
  theme: {
    extend: {
      colors: {
        bay: {
          yellow: "#F4B400",
          black: "#111111",
          white: "#FFFFFF",
          text: "#1F1F1F",
          text2: "#4B5563",
          border: "#E5E7EB",
          bg2: "#F9FAFB",
        },
        action: {
          primary: "#2563EB",
          primaryHover: "#1D4ED8",
          success: "#16A34A",
          successHover: "#15803D",
          warn: "#EA580C",
          warnHover: "#C2410C",
          danger: "#DC2626",
          dangerHover: "#B91C1C",
        },
        module: {
          m1: "#2563EB",
          m2: "#16A34A",
          m3: "#DC2626",
          m4: "#92400E",
          m5: "#EA580C",
          m6: "#7C3AED",
          m7: "#374151",
          m8: "#0F766E",
          m8Hover: "#0D665F",
          // M9 Campamento (Sky)
          m9: "#0EA5E9",
          m9Hover: "#0284C7",
        },
      },
      boxShadow: {
        soft: "0 10px 30px rgba(0,0,0,0.06)",
      },
      borderRadius: {
        xl2: "1.25rem",
      },
    },
  },
  plugins: [],
};
