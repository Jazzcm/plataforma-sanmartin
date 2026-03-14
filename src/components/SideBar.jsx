// src/components/SideBar.jsx
"use client";

import React, { useMemo } from "react";
import { usePathname, useSearchParams, useRouter } from "next/navigation";
import { SIDEBAR_MODULES as MODULES } from "@/src/config/sidebarModules";

export default function SideBar() {
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();

  const tab = (search.get("tab") || "").toLowerCase();

  const moduleKey = useMemo(() => {
    const p =
      (pathname || "")
        .split("?")[0]
        .split("/")
        .filter(Boolean)[0] || "inicio";
    return MODULES[p] ? p : "inicio";
  }, [pathname]);

  const mod = MODULES[moduleKey];

  const activeTab = useMemo(() => {
    const parts = (pathname || "").split("?")[0].split("/").filter(Boolean);

    if (moduleKey === "contratistas") {
      const sub = (parts[1] || "catalogo").toLowerCase();
      return sub || "catalogo";
    }

    if (moduleKey === "arribo") {
      const sub = (parts[1] || "camiones").toLowerCase();
      return sub || "camiones";
    }

    if (moduleKey === "colchonetas") {
      const sub = (parts[1] || "entregas").toLowerCase();
      return sub || "entregas";
    }

    if (moduleKey === "dias-trabajados") {
      const sub = (parts[1] || "").toLowerCase();
      if (!sub) return "carga";
      if (sub === "alertas") return "alertas";
      if (sub === "reportes") return "reportes";
      if (sub === "buscador") return "buscador";
      return "carga";
    }

    if (moduleKey === "bajas") {
      const sub = (parts[1] || "").toLowerCase();
      if (!sub) return "registro";
      if (sub === "reportes") return "reportes";
      if (sub === "buscador") return "buscador";
      return "registro";
    }

    if (moduleKey === "expedientes") {
      const sub = (parts[1] || "").toLowerCase();
      if (!sub) return "buscar";
      if (sub === "reportes") return "reportes";
      if (sub === "programas") return "programas";
      return "buscar";
    }

    // ✅ Campamento explícito por query param
    if (moduleKey === "campamento") {
      if (!tab) return "ocupacion";
      if (tab === "ocupacion") return "ocupacion";
      if (tab === "cuarterias") return "cuarterias";
      if (tab === "dormitorios") return "dormitorios";
      if (tab === "reportes") return "reportes";
      return "ocupacion";
    }

    return tab || (mod.items[0]?.tab || "");
  }, [moduleKey, pathname, tab, mod.items]);

  function goToTab(nextTab) {
    if (moduleKey === "contratistas") {
      if (nextTab === "catalogo") return router.push("/contratistas");
      return router.push(`/contratistas/${nextTab}`);
    }

    if (moduleKey === "arribo") {
      if (nextTab === "camiones") return router.push("/arribo/camiones");
      if (nextTab === "personas") return router.push("/arribo/personas");
      if (nextTab === "asignacion") return router.push("/arribo/asignacion");
      if (nextTab === "reportes") return router.push("/arribo/reportes");
      return router.push("/arribo/camiones");
    }

    if (moduleKey === "colchonetas") {
      if (nextTab === "entregas") return router.push("/colchonetas");
      if (nextTab === "reportes") return router.push("/colchonetas/reportes");
      return router.push("/colchonetas");
    }

    if (moduleKey === "dias-trabajados") {
      if (nextTab === "carga") return router.push("/dias-trabajados");
      if (nextTab === "alertas") return router.push("/dias-trabajados/alertas");
      if (nextTab === "reportes") return router.push("/dias-trabajados/reportes");
      if (nextTab === "buscador") return router.push("/dias-trabajados/buscador");
      return router.push("/dias-trabajados");
    }

    if (moduleKey === "bajas") {
      if (nextTab === "registro") return router.push("/bajas");
      if (nextTab === "reportes") return router.push("/bajas/reportes");
      if (nextTab === "buscador") return router.push("/bajas/buscador");
      return router.push("/bajas");
    }

    if (moduleKey === "expedientes") {
      if (nextTab === "buscar") return router.push("/expedientes");
      if (nextTab === "reportes") return router.push("/expedientes/reportes");
      if (nextTab === "programas") return router.push("/expedientes/programas");
      return router.push("/expedientes");
    }

    // ✅ Campamento explícito por query param
    if (moduleKey === "campamento") {
      return router.push(`/campamento?tab=${nextTab}`);
    }

    router.push(`/${moduleKey}?tab=${nextTab}`);
  }

  return (
    <aside className="w-full md:w-[260px]">
      <div className="card p-4">
        <div className="text-xs font-black tracking-widest">MENÚ</div>
        <div className="mt-1 text-sm text-bay-text2">
          Módulo: <b>{mod.label}</b>
        </div>

        <div className="mt-4 space-y-2">
          {mod.items.map((it) => {
            const isActive = it.tab === activeTab;

            return (
              <button
                key={it.key}
                type="button"
                onClick={() => goToTab(it.tab)}
                className="w-full text-left"
              >
                <div
                  className="flex items-center gap-2 rounded-xl border px-4 py-3 font-semibold"
                  style={{
                    borderColor: isActive ? mod.color : "var(--border)",
                    background: "#fff",
                    boxShadow: isActive ? "0 0 0 3px rgba(37, 99, 235, .10)" : "none",
                    cursor: "pointer",
                  }}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ background: isActive ? mod.color : "var(--border)" }}
                  />
                  <span>{it.label}</span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="mt-4 text-xs text-bay-text2">
          Tip: este menú cambia según el módulo donde estés.
        </div>
      </div>
    </aside>
  );
}