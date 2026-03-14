"use client";

import { exportToExcel } from "@/src/lib/exportExcel";

export default function InicioReportesPage() {
  const rows = [{ reporte: "Reporte demo", generado: new Date().toISOString() }];

  return (
    <div className="space-y-4">
      <div className="card p-5 flex items-center justify-between">
        <div>
          <div className="text-lg font-extrabold">Reportes - Inicio</div>
          <div className="text-sm text-bay-text2">Todos los reportes serán descargables en Excel</div>
        </div>

        <button className="btn-primary" onClick={() => exportToExcel({ rows, fileName: "SanMartin-Reportes-Inicio.xlsx" })}>
          Descargar Excel
        </button>
      </div>

      <div className="card p-5 text-sm text-bay-text2">
        Aquí listaremos los reportes del Dashboard (multi-temporada) en fases posteriores.
      </div>
    </div>
  );
}
