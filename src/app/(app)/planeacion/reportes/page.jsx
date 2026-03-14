"use client";

import React from "react";
import { useSeason } from "@/src/contexts/SeasonContext";

export default function PlaneacionReportesPage() {
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";

  return (
    <div className="space-y-4">
      <div className="card p-5 flex items-center justify-between gap-4 flex-wrap">
        <div>
          <div className="text-lg font-bold">Planeación - Reportes</div>
          <div className="text-sm text-bay-text2">Temporada: {sid}</div>
        </div>

        <button className="btn-primary h-[44px] px-6" type="button">
          Descargar Excel
        </button>
      </div>

      <div className="card p-5 text-sm text-bay-text2">
        Placeholder: aquí iremos armando reportes por rango de fechas, estatus y exportación Excel real.
      </div>
    </div>
  );
}
