"use client";

import { downloadExcel } from "@/src/lib/exportExcel";

export default function CampamentoReportesPage() {
  const rows = [
    {
      reporte: "Campamento - demo",
      fecha: new Date().toISOString(),
    },
  ];

  function handleExport() {
    downloadExcel({
      filename: "campamento-reportes",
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
          Reportes de Campamento
        </div>
        <div className="text-sm text-bay-text2 mt-1">
          Exportación rápida de reportes del módulo.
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
