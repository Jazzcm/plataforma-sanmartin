"use client";

import React, { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { collection, getDocs, orderBy, query, where } from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useSeason } from "@/src/contexts/SeasonContext";

function U(s) {
  return String(s || "").trim().toUpperCase();
}

function exportJsonToExcel(rows, filename) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Bajas");
  XLSX.writeFile(wb, filename);
}

function buildRangeQuery(ref, dateField, from, to) {
  const parts = [];
  if (from) parts.push(where(dateField, ">=", from));
  if (to) parts.push(where(dateField, "<=", to));
  parts.push(orderBy(dateField, "desc"));
  return query(ref, ...parts);
}

export default function BajasBuscadorPage() {
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const [qCode, setQCode] = useState("");
  const [qName, setQName] = useState("");
  const [qContractor, setQContractor] = useState("");
  const [qState, setQState] = useState("");
  const [qMotivo, setQMotivo] = useState("");
  const [qExitType, setQExitType] = useState("");

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [rows, setRows] = useState([]);

  async function search() {
    setMsg("");
    setRows([]);
    setBusy(true);

    try {
      const ref = collection(db, "seasons", sid, "bajas");

      let qy = buildRangeQuery(ref, "exitDate", from, to);
      if (qMotivo) qy = query(qy, where("motivo", "==", U(qMotivo)));
      if (qState) qy = query(qy, where("state", "==", U(qState)));
      if (qExitType) qy = query(qy, where("exitType", "==", U(qExitType)));

      const snap = await getDocs(qy);
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

      const codeF = U(qCode);
      const nameF = U(qName);
      const contractorF = U(qContractor);

      const filtered = list.filter((r) => {
        const employeeId = U(r.employeeId);
        const fullName = U(r.fullName);
        const contractorId = U(r.contractorId);
        const contractorName = U(r.contractorName);

        if (codeF && !employeeId.includes(codeF)) return false;
        if (nameF && !fullName.includes(nameF)) return false;

        if (contractorF) {
          const ok = contractorId.includes(contractorF) || contractorName.includes(contractorF);
          if (!ok) return false;
        }

        return true;
      });

      setRows(filtered);
      setMsg(`✅ Listo. Resultados: ${filtered.length}.`);
    } catch (e) {
      console.error(e);
      setMsg("❌ No se pudo buscar. Revisa índices/permisos.");
    } finally {
      setBusy(false);
    }
  }

  const excelRows = useMemo(() => {
    return (rows || []).map((r) => ({
      Temporada: sid,
      FechaSalida: r.exitDate || "",
      FechaLlegada: r.arrivalDate || "",
      DiasTrabajados: Number(r.daysWorked || 0),

      Codigo: r.employeeId || "",
      NombreCompleto: r.fullName || "",
      Estado: r.state || "",
      ContratistaID: r.contractorId || "",
      ContratistaNombre: r.contractorName || "",

      Motivo: r.motivo || "",
      Area: r.area || "",
      TipoSalida: r.exitType || "",
      ReturnTruckId: r.returnTruckId || "",
      Observaciones: r.observaciones || "",

      CreadoPor: r.createdBy || "",
      ActualizadoPor: r.updatedBy || "",
    }));
  }, [rows, sid]);

  function exportExcel() {
    exportJsonToExcel(excelRows, `SanMartin-Bajas_${sid}_${from || "SIN_DESDE"}_a_${to || "SIN_HASTA"}.xlsx`);
  }

  return (
    <div className="space-y-5">
      <div className="card p-6 space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="text-xl font-extrabold">Bajas - Buscador</div>
            <div className="text-sm text-bay-text2">
              Regla: <b>1 baja por día por persona</b>. Incluye llegada y días trabajados. Exportable a Excel.
            </div>
          </div>

          <button className="btn-primary h-[44px] px-6" disabled={!rows.length} onClick={exportExcel}>
            Exportar Excel
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-8 gap-3 items-end">
          <div className="md:col-span-2">
            <div className="label">Desde (fecha salida)</div>
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>

          <div className="md:col-span-2">
            <div className="label">Hasta (fecha salida)</div>
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>

          <div className="md:col-span-2">
            <div className="label">Código</div>
            <input className="input" placeholder="Ej: 1008" value={qCode} onChange={(e) => setQCode(e.target.value)} />
          </div>

          <div className="md:col-span-2">
            <div className="label">Nombre</div>
            <input className="input" placeholder="Ej: JUAN" value={qName} onChange={(e) => setQName(e.target.value)} />
          </div>

          <div className="md:col-span-2">
            <div className="label">Contratista (ID o nombre)</div>
            <input className="input" placeholder="Ej: CTR-05 o EDUARDO" value={qContractor} onChange={(e) => setQContractor(e.target.value)} />
          </div>

          <div className="md:col-span-2">
            <div className="label">Estado</div>
            <input className="input" placeholder="Ej: OAXACA" value={qState} onChange={(e) => setQState(e.target.value)} />
          </div>

          <div className="md:col-span-2">
            <div className="label">Motivo</div>
            <input className="input" placeholder="Ej: SALUD / INCONFORMIDAD" value={qMotivo} onChange={(e) => setQMotivo(e.target.value)} />
          </div>

          <div className="md:col-span-2">
            <div className="label">Tipo salida</div>
            <select className="input" value={qExitType} onChange={(e) => setQExitType(e.target.value)}>
              <option value="">Todos</option>
              <option value="MANUAL">MANUAL</option>
              <option value="RETURN_TRUCK">RETURN_TRUCK</option>
            </select>
          </div>

          <div className="md:col-span-2 flex gap-2">
            <button className="btn-primary h-[44px] px-6" disabled={busy} onClick={search}>
              {busy ? "Buscando..." : "Buscar"}
            </button>
            <button
              type="button"
              className="btn btn-status h-[44px] px-4"
              onClick={() => {
                setFrom("");
                setTo("");
                setQCode("");
                setQName("");
                setQContractor("");
                setQState("");
                setQMotivo("");
                setQExitType("");
                setRows([]);
                setMsg("");
              }}
            >
              Limpiar
            </button>
          </div>
        </div>

        {msg ? <div className="text-sm">{msg}</div> : null}

        <div className="overflow-x-auto" style={{ maxHeight: 520, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 16 }}>
          <table className="w-full text-sm">
            <thead style={{ position: "sticky", top: 0, zIndex: 20, background: "#fff", boxShadow: "0 1px 0 var(--border)" }}>
              <tr className="text-left" style={{ background: "#fff" }}>
                <th className="py-2 px-3">Salida</th>
                <th className="py-2 px-3">Código</th>
                <th className="py-2 px-3">Nombre</th>
                <th className="py-2 px-3">Estado</th>
                <th className="py-2 px-3">Contratista</th>
                <th className="py-2 px-3">ID</th>
                <th className="py-2 px-3">Llegada</th>
                <th className="py-2 px-3">Días</th>
                <th className="py-2 px-3">Motivo</th>
                <th className="py-2 px-3">Tipo</th>
                <th className="py-2 px-3">Camión</th>
                <th className="py-2 px-3">Área</th>
                <th className="py-2 px-3">Obs</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={13} className="py-4 px-3 text-bay-text2">Usa los filtros y presiona “Buscar”.</td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={`b-${r.id}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                    <td className="py-3 px-3 font-semibold">{r.exitDate || "-"}</td>
                    <td className="py-3 px-3 font-semibold">{r.employeeId || "-"}</td>
                    <td className="py-3 px-3">{r.fullName || "-"}</td>
                    <td className="py-3 px-3">{r.state || "-"}</td>
                    <td className="py-3 px-3">{r.contractorName || "SIN CONTRATISTA"}</td>
                    <td className="py-3 px-3">{r.contractorId || "SIN_CONTRATISTA"}</td>
                    <td className="py-3 px-3">{r.arrivalDate || "-"}</td>
                    <td className="py-3 px-3"><span className="chip" style={{ fontWeight: 900 }}>{Number(r.daysWorked || 0)}</span></td>
                    <td className="py-3 px-3">{r.motivo || "-"}</td>
                    <td className="py-3 px-3">{r.exitType || "-"}</td>
                    <td className="py-3 px-3">{r.returnTruckId || "-"}</td>
                    <td className="py-3 px-3">{r.area || "-"}</td>
                    <td className="py-3 px-3">{r.observaciones || ""}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="text-xs text-bay-text2">
          Nombre/contratista se filtra en cliente (Firestore no soporta “contiene”). Si Firestore pide índice para filtros, crea el índice sugerido.
        </div>
      </div>
    </div>
  );
}