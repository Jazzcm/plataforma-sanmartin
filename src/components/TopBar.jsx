"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import BrandLogo from "@/src/components/BrandLogo";
import { useAuth } from "@/src/contexts/AuthContext";
import { useSeason } from "@/src/contexts/SeasonContext";
import { APP_NAME } from "@/src/lib/constants";

const modules = [
  { key: "inicio", label: "Inicio", href: "/inicio", bg: "#2563EB" },
  { key: "contratistas", label: "Contratistas", href: "/contratistas", bg: "#DC2626" },
  { key: "planeacion", label: "Planeación", href: "/planeacion", bg: "#16A34A" },
  { key: "arribo", label: "Arribo", href: "/arribo", bg: "#92400E" },
  { key: "colchonetas", label: "Colchonetas", href: "/colchonetas", bg: "#EA580C" },
  { key: "dias", label: "Días trabajados", href: "/dias-trabajados", bg: "#7C3AED" },
  { key: "bajas", label: "Bajas", href: "/bajas", bg: "#374151" },
  { key: "expedientes", label: "Expedientes", href: "/expedientes", bg: "#0F766E" },
  { key: "campamento", label: "Campamento", href: "/campamento", bg: "#0EA5E9" },
];

export default function Topbar() {
  const pathname = usePathname();
  const { logout, role } = useAuth();
  const { seasonId, setSeasonId, ready } = useSeason();

  return (
    <div
      className="sticky top-0 z-40"
      style={{ borderBottom: "1px solid #E5E7EB", background: "#FFFFFF" }}
    >
      {/* Header superior */}
      <div className="flex items-center justify-between px-4 py-4">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="text-xl font-extrabold tracking-tight leading-none">{APP_NAME}</div>
          <span className="chip" style={{ padding: "8px 12px", fontSize: 12 }}>
            {role || "—"}
          </span>

          <div className="flex items-center gap-2">
            <span
              className="chip"
              style={{
                background: "#FFFFFF",
                color: "#4B5563",
                padding: "8px 12px",
                fontSize: 13,
              }}
            >
              Temporada
            </span>

            <select
              className="input"
              style={{
                width: 140,
                padding: "10px 12px",
                height: 44,
                fontSize: 14,
              }}
              value={seasonId}
              disabled={!ready}
              onChange={(e) => setSeasonId(e.target.value)}
            >
              <option value="2026-1">2026-1</option>
              <option value="2026-2">2026-2</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <BrandLogo size={46} />
          <button
            onClick={logout}
            className="btn btn-secondary"
            style={{ height: 44, padding: "10px 16px", fontSize: 14, fontWeight: 800 }}
          >
            Cerrar sesión
          </button>
        </div>
      </div>

      {/* Menú de módulos: más grande */}
      <div className="flex flex-wrap gap-2 px-4 pb-4">
        {modules.map((m) => {
          const active = pathname?.startsWith(m.href);
          return (
            <Link
              key={m.key}
              href={m.href}
              className="btn"
              style={{
                height: 46,
                padding: "0 18px",
                fontSize: 15,
                fontWeight: 700, // menos pesado que 800/900 pero se ve firme
                borderColor: active ? "transparent" : "#E5E7EB",
                background: active ? m.bg : "#FFFFFF",
                color: active ? "#FFFFFF" : "#1F1F1F",
              }}
            >
              {m.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
