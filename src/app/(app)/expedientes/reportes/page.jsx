"use client";

import React, { useMemo, useState } from "react";
import { downloadExcel } from "@/src/lib/exportExcel";
import { useSeason } from "@/src/contexts/SeasonContext";
import { fetchNotesReport } from "@/src/lib/expedientesNotes";

const NOTE_TYPES = [
  { value: "ALL", label: "Todos" },
  { value: "MALA_CONDUCTA", label: "Mala conducta" },
  { value: "BUENA_CONDUCTA", label: "Buena conducta" },
  { value: "SEGUIMIENTO", label: "Seguimiento" },
  { value: "PROGRAMA_AUTO", label: "Programa/Proyecto (auto)" },
];

export default function ExpedientesReportesPage() {
  const { seasonId = "2026-1" } = useSeason();

  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState([]);

  const [type, setType] = useState("ALL");
  const [seasonFilter, setSeasonFilter] = useState(seasonId);
  const [dateFrom, setDateFrom] = useState(new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10));
  const [dateTo, setDateTo] = useState(new Date().toISOString().slice(0, 10));

  async function run() {
    setLoading(true);
    try {
      const df = dateFrom ? new Date(`${dateFrom}T00:00:00`) : null;
      const dt = dateTo ? new Date(`${dateTo}T23:59:59`) : null;

      const data = await fetchNotesReport({
        dateFrom: df,
        dateTo: dt,
        type,
        seasonId: seasonFilter || "ALL",
        max: 5000,
      });

      setRows(data);
    } finally {
      setLoading(false);
    }
  }

  const rankingByPerson = useMemo(() => {
    const map = new Map();
    for (const r of rows) {
      const k = String(r.employeeId || "").trim();
      if (!k) continue;
      map.set(k, (map.get(k) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([employeeId, count]) => ({ employeeId, count }))
      .sort((a, b) => b.count - a.count);
  }, [rows]);

  function exportExcelAll() {
    downloadExcel({
      filename: `Expedientes_Reportes_${new Date().toISOString().slice(0, 10)}`,
      sheets: [
        {
          name: "Notas",
          rows: rows.map((r) => ({
            employeeId: r.employeeId,
            type: r.type,
            seasonId: r.seasonId,
            createdAt: r.createdAtISO,
            createdBy: r.createdByName,
            text: r.text,
            path: r.path,
          })),
        },
        {
          name: "Ranking_Persona",
          rows: rankingByPerson,
        },
      ],
    });
  }

  return (
    <div className="p-4 space-y-4">
      <div className="card p-4">
        <div className="text-lg font-bold">Expedientes - Reportes</div>
        <div className="text-sm text-bay-text2 mt-1">
          Reportes basados en notas guardadas en <b>people/{`{employeeId}`}/notes</b>.
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
          <div>
            <div className="text-xs text-bay-text2 mb-1">Desde</div>
            <input className="w-full rounded-xl border px-3 py-2 bg-white" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </div>

          <div>
            <div className="text-xs text-bay-text2 mb-1">Hasta</div>
            <input className="w-full rounded-xl border px-3 py-2 bg-white" type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </div>

          <div>
            <div className="text-xs text-bay-text2 mb-1">Tipo</div>
            <select className="w-full rounded-xl border px-3 py-2 bg-white" value={type} onChange={(e) => setType(e.target.value)}>
              {NOTE_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="text-xs text-bay-text2 mb-1">Temporada</div>
            <input
              className="w-full rounded-xl border px-3 py-2 bg-white"
              value={seasonFilter}
              onChange={(e) => setSeasonFilter(e.target.value)}
              placeholder="2026-1 o ALL"
            />
            <div className="text-[11px] text-bay-text2 mt-1">Usa ALL para todas</div>
          </div>

          <div className="flex gap-2">
            <button className="btn" onClick={run} disabled={loading}>
              Generar
            </button>
            <button className="btn" onClick={exportExcelAll} disabled={loading || rows.length === 0}>
              Exportar Excel
            </button>
          </div>
        </div>

        <div className="mt-3 text-xs text-bay-text2">
          Registros encontrados: <b>{rows.length}</b>
        </div>
      </div>

      <div className="card p-4">
        <div className="text-sm font-bold">Ranking por reincidencias (por persona)</div>
        {loading ? (
          <div className="text-sm text-bay-text2 mt-2">Cargando...</div>
        ) : rankingByPerson.length === 0 ? (
          <div className="text-sm text-bay-text2 mt-2">Sin datos</div>
        ) : (
          <div className="mt-3 overflow-auto rounded-xl border">
            <table className="w-full">
              <thead className="sticky top-0 bg-white border-b">
                <tr>
                  <th className="text-left p-2 text-sm font-semibold">employeeId</th>
                  <th className="text-left p-2 text-sm font-semibold">Notas</th>
                </tr>
              </thead>
              <tbody>
                {rankingByPerson.slice(0, 100).map((r) => (
                  <tr key={r.employeeId} className="hover:bg-black/5 border-b last:border-b-0">
                    <td className="p-2 text-sm font-mono">{r.employeeId}</td>
                    <td className="p-2 text-sm">{r.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card p-4">
        <div className="text-sm font-bold">Detalle de notas</div>
        {loading ? (
          <div className="text-sm text-bay-text2 mt-2">Cargando...</div>
        ) : rows.length === 0 ? (
          <div className="text-sm text-bay-text2 mt-2">Sin notas</div>
        ) : (
          <div className="mt-3 overflow-auto rounded-xl border">
            <table className="w-full">
              <thead className="sticky top-0 bg-white border-b">
                <tr>
                  <th className="text-left p-2 text-sm font-semibold">Fecha</th>
                  <th className="text-left p-2 text-sm font-semibold">employeeId</th>
                  <th className="text-left p-2 text-sm font-semibold">Tipo</th>
                  <th className="text-left p-2 text-sm font-semibold">Temporada</th>
                  <th className="text-left p-2 text-sm font-semibold">Usuario</th>
                  <th className="text-left p-2 text-sm font-semibold">Texto</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 500).map((r) => (
                  <tr key={r.path} className="hover:bg-black/5 border-b last:border-b-0">
                    <td className="p-2 text-sm">{r.createdAtISO ? r.createdAtISO.slice(0, 10) : "-"}</td>
                    <td className="p-2 text-sm font-mono">{r.employeeId}</td>
                    <td className="p-2 text-sm">
                      <span className="px-2 py-1 rounded-full border text-xs">{r.type}</span>
                    </td>
                    <td className="p-2 text-sm">{r.seasonId || "-"}</td>
                    <td className="p-2 text-sm">{r.createdByName || "-"}</td>
                    <td className="p-2 text-sm">{r.text}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="p-2 text-xs text-bay-text2">
              Mostrando hasta 500 filas en pantalla (Excel exporta todo lo cargado).
            </div>
          </div>
        )}
      </div>
    </div>
  );
} 