"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSeason } from "@/src/contexts/SeasonContext";
import { downloadExcel } from "@/src/lib/exportExcel";
import {
  U,
  fetchArriboCamionRoster,
  fetchArriboPropioRoster,
  fetchPeopleIndexMap,
} from "@/src/lib/expedientes.helpers";

const ui = {
  card: "bg-white rounded-2xl shadow-sm ring-1 ring-black/5",
  subcard: "bg-white rounded-xl shadow-sm ring-1 ring-black/5",
  tableWrap: "bg-white rounded-2xl shadow-sm ring-1 ring-black/5 overflow-auto",
  th: "text-left p-3 text-sm font-semibold",
  td: "p-3 text-sm",
  input: "bg-white border border-black/10 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-black/10",
  select: "bg-white border border-black/10 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-black/10",
  btn: "px-4 py-2 rounded-xl bg-white ring-1 ring-black/10 hover:bg-black/5 disabled:opacity-50",
  chip: "px-2 py-1 rounded-full ring-1 ring-black/10 text-xs",
};

export default function ExpedientesListPage() {
  const { seasonId = "2026-1" } = useSeason();

  const [loading, setLoading] = useState(true);

  // Filtros
  const [qText, setQText] = useState("");
  const [status, setStatus] = useState("ALL"); // ALL | ACTIVO | BAJA | DESCONOCIDO

  // Data final (solo roster Arribo)
  const [rows, setRows] = useState([]);

  async function load() {
    setLoading(true);

    // 1) Población base = Arribo (propio + camión)
    const [rosterPropio, rosterCamion] = await Promise.all([
      fetchArriboPropioRoster(seasonId, 2500),
      fetchArriboCamionRoster(seasonId, 200, 800),
    ]);

    // Unificar por employeeId
    const rosterMap = new Map();
    for (const r of [...rosterPropio, ...rosterCamion]) {
      const id = String(r.employeeId || "").trim();
      if (!id) continue;

      const prev = rosterMap.get(id);
      if (!prev) rosterMap.set(id, r);
      else {
        rosterMap.set(id, {
          ...prev,
          ...r,
          fullName: r.fullName || prev.fullName,
          contractorName: r.contractorName || prev.contractorName,
          arrivalDate: r.arrivalDate || prev.arrivalDate,
        });
      }
    }

    // 2) Enriquecer desde peopleIndex (rápido)
    const indexMap = await fetchPeopleIndexMap(seasonId, 5000);

    const merged = [];
    for (const [employeeId, r] of rosterMap.entries()) {
      const idx = indexMap.get(employeeId);

      merged.push({
        employeeId,
        fullName: idx?.fullName || r.fullName || "-",
        contractorName: idx?.contractorName || r.contractorName || "-",
        status: idx?.status || "DESCONOCIDO",
        lastArrivalDate: idx?.lastArrivalDate || r.arrivalDate || null,
        exitDate: idx?.exitDate || null,
        daysWorked: idx?.daysWorked ?? 0,
        absences: idx?.absences ?? 0,
        source: r.source,
      });
    }

    merged.sort((a, b) => U(a.fullName).localeCompare(U(b.fullName)));

    setRows(merged);
    setLoading(false);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seasonId]);

  const filtered = useMemo(() => {
    const t = U(qText);

    let out = rows;
    if (status !== "ALL") out = out.filter((r) => r.status === status);
    if (!t) return out;

    return out.filter((r) => {
      return (
        U(r.employeeId).includes(t) ||
        U(r.fullName).includes(t) ||
        U(r.contractorName).includes(t) ||
        U(r.status).includes(t)
      );
    });
  }, [rows, qText, status]);

  function onExport() {
    const exportRows = filtered.map((r) => ({
      seasonId,
      employeeId: r.employeeId,
      fullName: r.fullName || "",
      contractorName: r.contractorName || "",
      status: r.status || "",
      lastArrivalDate: r.lastArrivalDate || "",
      exitDate: r.exitDate || "",
      daysWorked: r.daysWorked ?? 0,
      absences: r.absences ?? 0,
      sourceArribo: r.source || "",
    }));

    downloadExcel({
      filename: `Expedientes_${seasonId}_${new Date().toISOString().slice(0, 10)}`,
      sheets: [{ name: "Expedientes", rows: exportRows }],
    });
  }

  return (
    <div className="p-4 space-y-4">
      {/* Filtros */}
      <div className={`${ui.card} p-4`}>
        <div className="flex flex-wrap gap-3 items-end">
          <div className="flex flex-col gap-1">
            <div className="text-sm opacity-70">Buscar</div>
            <input
              className={`${ui.input} w-[340px]`}
              placeholder="Código, nombre, contratista..."
              value={qText}
              onChange={(e) => setQText(e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1">
            <div className="text-sm opacity-70">Estatus</div>
            <select className={ui.select} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="ALL">Todos</option>
              <option value="ACTIVO">ACTIVO</option>
              <option value="BAJA">BAJA</option>
              <option value="DESCONOCIDO">DESCONOCIDO</option>
            </select>
          </div>

          <button className={`ml-auto ${ui.btn}`} onClick={onExport} disabled={loading || filtered.length === 0}>
            Exportar Excel
          </button>
        </div>

        <div className="mt-2 text-xs opacity-70">
          Población base: <b>solo registrados en Arribo</b> · Registros: <b>{filtered.length}</b>
        </div>
      </div>

      {/* Tabla */}
      <div className={ui.tableWrap}>
        <table className="w-full">
          <thead className="sticky top-0 bg-white/95 backdrop-blur border-b border-black/5">
            <tr>
              <th className={ui.th}>Código</th>
              <th className={ui.th}>Nombre</th>
              <th className={ui.th}>Contratista</th>
              <th className={ui.th}>Estatus</th>
              <th className={ui.th}>Última llegada</th>
              <th className={ui.th}>Días/Faltas</th>
              <th className={ui.th}></th>
            </tr>
          </thead>

          <tbody className="divide-y divide-black/5">
            {loading ? (
              <tr><td className="p-4 text-sm opacity-70" colSpan={7}>Cargando...</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td className="p-4 text-sm opacity-70" colSpan={7}>Sin resultados</td></tr>
            ) : (
              filtered.map((r) => (
                <tr key={r.employeeId} className="hover:bg-black/5">
                  <td className={`${ui.td} font-mono`}>{r.employeeId}</td>
                  <td className={ui.td}>{r.fullName || "-"}</td>
                  <td className={ui.td}>{r.contractorName || "-"}</td>
                  <td className={ui.td}>
                    <span className={ui.chip}>{r.status || "DESCONOCIDO"}</span>
                  </td>
                  <td className={ui.td}>{r.lastArrivalDate || "-"}</td>
                  <td className={ui.td}>{(r.daysWorked ?? 0)}/{(r.absences ?? 0)}</td>
                  <td className={`${ui.td} text-right`}>
                    <Link className="underline" href={`/expedientes/${r.employeeId}`}>Ver</Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}