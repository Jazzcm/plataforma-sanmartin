"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import Topbar from "@/src/components/TopBar";
import Sidebar from "@/src/components/SideBar";
import { useAuth } from "@/src/contexts/AuthContext";
import { useSeason } from "@/src/contexts/SeasonContext";

export default function AppLayout({ children }) {
  const router = useRouter();
  const { user, loading: authLoading, active } = useAuth();
  const { ready: seasonReady } = useSeason();

  // ✅ Redirects SIEMPRE en useEffect (nunca en render)
  useEffect(() => {
    if (authLoading) return;

    // si no hay sesión -> login
    if (!user) {
      router.replace("/login");
      return;
    }

    // si está logueado pero no está activo -> login
    if (active === false) {
      router.replace("/login");
      return;
    }
  }, [authLoading, user, active, router]);

  // Mientras carga auth/temporada, no renderizamos layout completo (evita renders “raros”)
  if (authLoading || !seasonReady) {
    return (
      <div style={{ padding: 24 }}>
        <div className="card" style={{ padding: 18 }}>
          <div style={{ fontWeight: 900 }}>Cargando…</div>
          <div style={{ color: "#4B5563", marginTop: 6 }}>
            Preparando sesión y temporada.
          </div>
        </div>
      </div>
    );
  }

  // Si no hay user (por el redirect), no renderizamos nada
  if (!user) return null;

  return (
    <div>
      <Topbar />
      <div style={{ display: "flex" }}>
        <Sidebar />
        <main style={{ flex: 1, padding: 18, background: "#FFFFFF" }}>
          {children}
        </main>
      </div>
    </div>
  );
}
