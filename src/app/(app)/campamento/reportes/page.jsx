"use client";
import { exportToExcel } from "@/src/lib/exportExcel";

export default function CampamentoReportesPage() {
  const rows = [{ reporte: "Campamento - demo", fecha: new Date().toISOString() }];
  return (
    <div className="space-y-4">
      <div className="card p-5 flex items-center justify-between">
        <div>
          <div className="text-lg font-extrabold">Reportes - Campamento</div>
          <div className="text-sm text-bay-text2">Excel siempre</div>
        </div>
        <button className="btn-primary" onClick={() => exportToExcel({ rows, fileName: "SanMartin-Reportes-Campamento.xlsx" })}>
          Descargar Excel
        </button>
      </div>
      <div className="card p-5 text-sm text-bay-text2">Placeholder Fase 0.</div>
    </div>
  );
}
