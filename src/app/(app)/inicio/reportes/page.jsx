"use client";

import { downloadExcel } from "@/src/lib/exportExcel";

export default function InicioReportesPage() {
  const rows = [
    {
      reporte: "Reporte demo",
      generado: new Date().toISOString(),
    },
  ];

  function handleExport() {
    downloadExcel({
      filename: "inicio-reportes",
      sheets: [
        {
          name: "Reportes",
          rows,
        },
      ],
    });
  }

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="text-2xl font-extrabold tracking-tight">
          Reportes de Inicio
        </div>
        <div className="text-sm text-bay-text2 mt-1">
          Exportación rápida de reportes generales.
        </div>

        <div className="mt-4">
          <button className="btn-success" onClick={handleExport}>
            Exportar Excel
          </button>
        </div>
      </div>
    </div>
  );
}
