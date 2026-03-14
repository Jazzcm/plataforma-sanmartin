"use client";

import { AuthProvider } from "@/src/contexts/AuthContext";
import { SeasonProvider } from "@/src/contexts/SeasonContext";

export default function Providers({ children }) {
  return (
    <AuthProvider>
      <SeasonProvider>{children}</SeasonProvider>
    </AuthProvider>
  );
}
