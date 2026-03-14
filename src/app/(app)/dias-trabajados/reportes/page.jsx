"use client";

import React, { useMemo, useState } from "react";
import {
  collection,
  collectionGroup,
  getDocs,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useSeason } from "@/src/contexts/SeasonContext";
import { downloadExcel as exportExcel } from "@/src/lib/exportExcel";

function U(s) {
  return String(s || "").trim().toUpperCase();
}

// =============================
// Match flexible para employeeCode
// =============================
function normalizeEmployeeCode(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const digitsOnly = s.replace(/[^\d]/g, "");
  if (digitsOnly) return String(Number(digitsOnly)); // quita ceros al inicio
  return s.toUpperCase();
}

function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

// =============================
// ✅ StatusMatch: EN_CAMPO vs NO_EN_CAMPO
// Fuente: ARRIBO (arrivalsPeople + trucks/*/people)
// =============================
async function getInFieldSet({ sid, employeeIds }) {
  const set = new Set();
  const uniq = Array.from(new Set((employeeIds || []).map(normalizeEmployeeCode))).filter(Boolean);
  if (uniq.length === 0) return set;

  // 1) arrivalsPeople.employeeCode
  for (const chunk of chunkArray(uniq, 10)) {
    const ref = collection(db, "seasons", sid, "arrivalsPeople");
    const qy = query(ref, where("employeeCode", "in", chunk));
    const snap = await getDocs(qy);
    snap.forEach((d) => {
      const x = d.data() || {};
      const code = normalizeEmployeeCode(x.employeeCode);
      if (code) set.add(code);
    });
  }

  // 2) trucks/*/people (collectionGroup people) employeeCode
  for (const chunk of chunkArray(uniq, 10)) {
    const qy = query(collectionGroup(db, "people"), where("employeeCode", "in", chunk));
    const snap = await getDocs(qy);
    snap.forEach((d) => {
      const path = d.ref.path || "";
      if (!path.includes(`seasons/${sid}/trucks/`)) return;
      const x = d.data() || {};
      const code = normalizeEmployeeCode(x.employeeCode);
      if (code) set.add(code);
    });
  }

  return set;
}

export default function DiasReportesPage() {
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [qText, setQText] = useState("");
  const [qContractor, setQContractor] = useState("");

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [rows, setRows] = useState([]);

  async function loadPeriod() {
    if (!from || !to) {
      setMsg("❌ Selecciona Desde/Hasta.");
      return;
    }
    if (to < from) {
      setMsg("❌ Rango inválido (Hasta no puede ser menor que Desde).");
      return;
    }

    setBusy(true);
    setMsg("");
    setRows([]);

    try {
      const ref = collection(db, "seasons", sid, "workdays");
      const qy = query(
        ref,
        where("date", ">=", from),
        where("date", "<=", to),
        orderBy("date", "asc")
      );

      const snap = await getDocs(qy);

      // Agrupar por empleado
      const map = new Map(); // employeeId -> summary

      snap.forEach((d) => {
        const x = d.data() || {};
        const employeeId = normalizeEmployeeCode(x.employeeId);
        if (!employeeId) return;

        const fullName =
          U(x.fullName) ||
          U(`${x.nombre || ""} ${x.apellidoPaterno || ""} ${x.apellidoMaterno || ""}`) ||
          "-";

        const contractorName =
          U(x.contractorName) ||
          U(x.contractor?.name) ||
          U(x.contractor) ||
          U(x.contractorId) ||
          "SIN_CONTRATISTA";

        if (!map.has(employeeId)) {
          map.set(employeeId, {
            employeeId,
            fullName,
            contractorName,
            worked: 0,
            absences: 0,            
            statusMatch: "NO_EN_CAMPO", // se calcula después
          });
        }

        const rec = map.get(employeeId);

        // Mantener contratista si llega uno “real”
        if (contractorName && contractorName !== "SIN_CONTRATISTA") rec.contractorName = contractorName;

        if (x.status === "WORKED") rec.worked += 1;
        else if (x.status === "ABSENT") rec.absences += 1;
        else if (x.status === "OFF") rec.off += 1;

        // Mejorar nombre si estaba en "-"
        if ((!rec.fullName || rec.fullName === "-") && fullName && fullName !== "-") rec.fullName = fullName;
      });

      // ✅ statusMatch: validar si está en campo con padrón (arribo)
      const employeeIds = Array.from(map.keys());
      const inFieldSet = await getInFieldSet({ sid, employeeIds });
      for (const rec of map.values()) {
        rec.statusMatch = inFieldSet.has(rec.employeeId) ? "EN_CAMPO" : "NO_EN_CAMPO";
      }

      const list = Array.from(map.values()).sort((a, b) => String(a.fullName).localeCompare(String(b.fullName)));

      setRows(list);
      setMsg(`✅ Listo. Días en rango: ${snap.size}. Empleados: ${list.length}.`);
    } catch (e) {
      console.error(e);
      setMsg("❌ No se pudo cargar el periodo. Revisa índices/permisos.");
    } finally {
      setBusy(false);
    }
  }

  const filtered = useMemo(() => {
    const t = U(qText);
    const c = U(qContractor);

    return (rows || []).filter((r) => {
      const id = U(r.employeeId);
      const full = U(r.fullName);
      const contractor = U(r.contractorName);

      if (t) {
        const ok = id.includes(t) || full.includes(t);
        if (!ok) return false;
      }
      if (c) {
        if (!contractor.includes(c)) return false;
      }
      return true;
    });
  }, [rows, qText, qContractor]);

  const matchChip = (statusMatch) => {
    const t = String(statusMatch || "").toUpperCase();
    const isIn = t === "EN_CAMPO";
    return (
      <span
        className="chip"
        style={{
          fontWeight: 900,
          opacity: isIn ? 1 : 0.7,
          border: "1px solid var(--border)",
        }}
      >
        {isIn ? "✅ EN_CAMPO" : "— NO_EN_CAMPO"}
      </span>
    );
  };

  function handleDownloadExcel() {
    const excelRows = filtered.map((r) => ({
      Codigo: r.employeeId,
      NombreCompleto: r.fullName,
      Contratista: r.contractorName,
      Acampado: r.statusMatch,
      Trabajados: r.worked,
      Faltas: r.absences,      
      Desde: from,
      Hasta: to,
      Temporada: sid,
    }));

    exportExcel(excelRows, `SanMartin-Reporte-DiasTrabajados_${sid}_${from}_a_${to}.xlsx`);
  }

  return (
    <div className="space-y-5">
      <div className="card p-6 space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="text-xl font-extrabold">Reportes - Días trabajados</div>
            <div className="text-sm text-bay-text2">
              Consulta por rango en <b>seasons/{sid}/workdays</b>. Domingo OFF no cuenta como falta.
            </div>
          </div>

          <button className="btn-primary h-[44px] px-6" disabled={!filtered.length} onClick={handleDownloadExcel}>
            Descargar Excel
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          {/* Desde */}
          <div className="md:col-span-2">
            <div className="label">Desde</div>
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>

          {/* Hasta */}
          <div className="md:col-span-2">
            <div className="label">Hasta</div>
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>

          {/* Buscar */}
          <div className="md:col-span-4">
            <div className="label">Buscar (código o nombre)</div>
            <input
              className="input"
              placeholder="Ej: 12345 o JUAN PEREZ"
              value={qText}
              onChange={(e) => setQText(e.target.value)}
            />
          </div>

          {/* Contratista */}
          <div className="md:col-span-2">
            <div className="label">Contratista</div>
            <input
              className="input"
              placeholder="Ej: CTR-05 o EDUARDO"
              value={qContractor}
              onChange={(e) => setQContractor(e.target.value)}
            />
          </div>

          {/* Botones */}
          <div className="md:col-span-2 flex gap-2">
            <button className="btn-primary h-[44px] px-6 w-full" disabled={busy} onClick={loadPeriod}>
              {busy ? "Cargando..." : "Ver periodo"}
            </button>

            <button
              type="button"
              className="btn btn-status h-[44px] px-4 w-full"
              onClick={() => {
                setQText("");
                setQContractor("");
              }}
            >
              Limpiar
            </button>
          </div>
        </div>

        {msg ? <div className="text-sm">{msg}</div> : null}

        <div
          className="overflow-x-auto"
          style={{
            maxHeight: 520,
            overflowY: "auto",
            border: "1px solid var(--border)",
            borderRadius: 16,
          }}
        >
          <table className="w-full text-sm">
            <thead
              style={{
                position: "sticky",
                top: 0,
                zIndex: 20,
                background: "#fff",
                boxShadow: "0 1px 0 var(--border)",
              }}
            >
              <tr className="text-left" style={{ background: "#fff" }}>
                <th className="py-2 px-3">Código</th>
                <th className="py-2 px-3">Nombre completo</th>
                <th className="py-2 px-3">Trabajados</th>
                <th className="py-2 px-3">Faltas</th>               
                <th className="py-2 px-3">Contratista</th>
                <th className="py-2 px-3">Acampado</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-4 px-3 text-bay-text2">
                    Selecciona un rango y presiona “Ver periodo”.
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr key={`rep-${r.employeeId}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                    <td className="py-3 px-3 font-semibold">{r.employeeId}</td>
                    <td className="py-3 px-3 font-semibold">{r.fullName}</td>
                    <td className="py-3 px-3">
                      <span className="chip" style={{ fontWeight: 900 }}>{Number(r.worked || 0)}</span>
                    </td>
                    <td className="py-3 px-3">
                      <span className="chip" style={{ fontWeight: 900 }}>{Number(r.absences || 0)}</span>
                    </td>                    
                    <td className="py-3 px-3">{r.contractorName || "SIN_CONTRATISTA"}</td>
                    <td className="py-3 px-3">{matchChip(r.statusMatch)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="text-xs text-bay-text2">
          Nota: Este reporte depende de que existan registros diarios en <b>workdays</b>.
        </div>
      </div>
    </div>
  );
}
