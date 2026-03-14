"use client";

import React, { useEffect, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";

// Importa tus pantallas reales del módulo Arribo
const CamionesPage = dynamic(() => import("./camiones/page.jsx"), { ssr: false });
const PersonasPage = dynamic(() => import("./personas/page.jsx"), { ssr: false });
const AsignacionPage = dynamic(() => import("./asignacion/page.jsx"), { ssr: false });
const ReportesPage = dynamic(() => import("./reportes/page.jsx"), { ssr: false });

const VALID_TABS = new Set(["camiones", "personas", "asignacion", "reportes"]);

export default function ArriboPage() {
  const sp = useSearchParams();
  const router = useRouter();

  const tab = (sp.get("tab") || "camiones").toLowerCase();

  // Si llega un tab inválido, corregimos la URL automáticamente
  useEffect(() => {
    if (!VALID_TABS.has(tab)) {
      router.replace("/arribo?tab=camiones");
    }
  }, [tab, router]);

  const View = useMemo(() => {
    if (tab === "camiones") return <CamionesPage />;
    if (tab === "personas") return <PersonasPage />;
    if (tab === "asignacion") return <AsignacionPage />;
    if (tab === "reportes") return <ReportesPage />;
    return <CamionesPage />;
  }, [tab]);

  return <div className="space-y-4">{View}</div>;
}
