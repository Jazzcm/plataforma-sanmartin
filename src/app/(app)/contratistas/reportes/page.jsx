"use client";

import React, { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { collection, getDocs, orderBy, query } from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useSeason } from "@/src/contexts/SeasonContext";

// ========= Esquema comisión 2026-1 =========
function getRateByHeadcount(n) {
  const x = Number(n || 0);
  if (x <= 45) return 5.1;
  if (x <= 90) return 6.15;
  if (x <= 135) return 7.3;
  return 8.8;
}

function money(n) {
  const v = Number(n || 0);
  return v.toLocaleString("es-MX", { style: "currency", currency: "MXN" });
}

function U(s) {
  return String(s || "").trim().toUpperCase();
}

function safeStr(s, fallback = "") {
  const v = String(s ?? "").trim();
  return v ? v : fallback;
}

function isWeekIdLikeWxx(id) {
  return /^W\d{2}$/i.test(String(id || "").trim());
}

// ✅ Lee contratista desde matchStatus MAP del entry
function getContractorFromEntry(entry) {
  const contractorId = safeStr(entry?.matchStatus?.contractorId, "SIN_CONTRATISTA");
  const contractorName = U(entry?.matchStatus?.contractorName || "SIN CONTRATISTA");
  return { contractorId, contractorName };
}

// ✅ Excel helper simple (sin depender de tu lib)
function exportJsonToExcel(rows, filename) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Reporte");
  XLSX.writeFile(wb, filename);
}

export default function ContratistasReportesPage() {
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";

  // ======================
  // Semanas disponibles
  // ======================
  const [weeks, setWeeks] = useState([]);
  const [selectedWeekIds, setSelectedWeekIds] = useState([]);

  // ======================
  // UI state
  // ======================
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const [qContractor, setQContractor] = useState("");
  const [expandedContractorId, setExpandedContractorId] = useState(null);

  // data calculada (resultado final)
  const [report, setReport] = useState(null);

  // ======================
  // Cargar semanas
  // ======================
  useEffect(() => {
    let mounted = true;

    async function loadWeeks() {
      try {
        const ref = collection(db, "seasons", sid, "workweeks");
        const qy = query(ref, orderBy("rangeFrom", "asc"));
        const snap = await getDocs(qy);

        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((w) => w?.id)
          .sort((a, b) => String(a.rangeFrom || a.id).localeCompare(String(b.rangeFrom || b.id)));

        if (!mounted) return;
        setWeeks(list);

        // default: seleccionar la última semana
        if (list.length && (!selectedWeekIds || selectedWeekIds.length === 0)) {
          const last = list[list.length - 1];
          setSelectedWeekIds([last.id]);
        }
      } catch (e) {
        console.error(e);
      }
    }

    loadWeeks();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sid]);

  const selectedWeeks = useMemo(() => {
    const set = new Set(selectedWeekIds || []);
    return (weeks || []).filter((w) => set.has(w.id));
  }, [weeks, selectedWeekIds]);

  const selectedWeeksLabel = useMemo(() => {
    if (!selectedWeeks.length) return "-";
    if (selectedWeeks.length === 1) return selectedWeeks[0].id;
    return `${selectedWeeks.length} semanas`;
  }, [selectedWeeks]);

  // ======================
  // ✅ Botones rápidos
  // ======================
  function selectCurrentWeek() {
    if (!weeks || weeks.length === 0) return;
    const last = weeks[weeks.length - 1];
    setSelectedWeekIds([last.id]);
  }

  function selectLastNWeeks(n) {
    if (!weeks || weeks.length === 0) return;
    const slice = weeks.slice(Math.max(0, weeks.length - n));
    setSelectedWeekIds(slice.map((w) => w.id));
  }

  function selectAllWeeks() {
    setSelectedWeekIds((weeks || []).map((w) => w.id));
  }

  function clearWeeks() {
    setSelectedWeekIds([]);
  }

  // ======================
  // Loader de entries por semana(s)
  // ======================
  async function loadEntriesForWeeks(weekIds) {
    const out = []; // [{weekId, entry}]
    for (const wk of weekIds) {
      const ref = collection(db, "seasons", sid, "workweeks", wk, "entries");
      const snap = await getDocs(ref);
      snap.forEach((d) => out.push({ _weekIdFromPath: wk, id: d.id, ...d.data() }));
    }
    return out;
  }

  // ======================
  // Comparativa semana anterior
  // ======================
  function getPrevWeekId(currentWeekId) {
    const m = String(currentWeekId || "").match(/^W(\d{2})$/i);
    if (!m) return null;
    const n = Number(m[1]);
    if (!Number.isFinite(n) || n <= 1) return null;
    const prev = String(n - 1).padStart(2, "0");
    return `W${prev}`;
  }

  // ======================
  // Generar reporte
  // ======================
  async function handleGenerateReport() {
    if (!selectedWeekIds || selectedWeekIds.length === 0) {
      setMsg("❌ Selecciona al menos 1 semana.");
      return;
    }

    setBusy(true);
    setMsg("");
    setReport(null);
    setExpandedContractorId(null);

    try {
      const weekIds = [...selectedWeekIds];

      // 1) Cargar entries de semanas seleccionadas
      const entries = await loadEntriesForWeeks(weekIds);

      // 2) Si es 1 semana, preparar semana anterior (si existe)
      let prevEntries = [];
      let prevWeekId = null;
      if (weekIds.length === 1 && isWeekIdLikeWxx(weekIds[0])) {
        prevWeekId = getPrevWeekId(weekIds[0]);
        if (prevWeekId) {
          const existsPrev = (weeks || []).some((w) => w.id === prevWeekId);
          if (existsPrev) {
            prevEntries = await loadEntriesForWeeks([prevWeekId]);
          }
        }
      }

      // 3) Construir por contratista
      const byContractor = new Map();

      function upsertContractor(contractorId, contractorName) {
        if (!byContractor.has(contractorId)) {
          byContractor.set(contractorId, {
            contractorId,
            contractorName,
            _empSetPeriod: new Set(),
            _empSetByWeek: new Map(), // weekId -> Set()
            byWeek: new Map(), // weekId -> { totalDays }
            totalDays: 0,
            workersMap: new Map(), // employeeId -> { employeeId, fullName, daysWorked }
            compare: null,
          });
        } else {
          const rec = byContractor.get(contractorId);
          if (!rec.contractorName || rec.contractorName === "SIN CONTRATISTA") {
            rec.contractorName = contractorName;
          }
        }
        return byContractor.get(contractorId);
      }

      // Procesar entries seleccionados
      for (const e of entries) {
        const daysWorked = Number(e.daysWorked || 0);
        if (!(daysWorked > 0)) continue; // ✅ solo cuenta si trabajó

        const employeeId = safeStr(e.employeeId || e.id, "");
        if (!employeeId) continue;

        const { contractorId, contractorName } = getContractorFromEntry(e);
        if (!contractorId || contractorId === "SIN_CONTRATISTA") continue;

        const rec = upsertContractor(contractorId, contractorName);

        // ✅ weekId confiable: preferimos e.weekId, si no existe usamos el de la ruta
        const weekId = safeStr(e.weekId, safeStr(e._weekIdFromPath, ""));

        // periodo
        rec._empSetPeriod.add(employeeId);
        rec.totalDays += daysWorked;

        // por semana
        if (!rec._empSetByWeek.has(weekId)) rec._empSetByWeek.set(weekId, new Set());
        rec._empSetByWeek.get(weekId).add(employeeId);

        if (!rec.byWeek.has(weekId)) rec.byWeek.set(weekId, { weekId, totalDays: 0 });
        rec.byWeek.get(weekId).totalDays += daysWorked;

        // workers periodo (acumulado)
        const fullName = U(e.fullName || "");
        if (!rec.workersMap.has(employeeId)) {
          rec.workersMap.set(employeeId, { employeeId, fullName: fullName || "-", daysWorked: 0 });
        }
        const wrk = rec.workersMap.get(employeeId);
        wrk.daysWorked += daysWorked;
        if ((!wrk.fullName || wrk.fullName === "-") && fullName) wrk.fullName = fullName;
      }

      // 4) Calcular rate/commission por semana + totales periodo
      const contractorsList = Array.from(byContractor.values()).map((c) => {
        const weeksOut = [];
        for (const [wkId, wkRec] of c.byWeek.entries()) {
          const hcSet = c._empSetByWeek.get(wkId) || new Set();
          const headcount = hcSet.size;
          const rate = getRateByHeadcount(headcount);
          const commission = Number(wkRec.totalDays || 0) * rate;
          weeksOut.push({
            weekId: wkId,
            headcount,
            totalDays: Number(wkRec.totalDays || 0),
            rate,
            commission,
          });
        }
        weeksOut.sort((a, b) => String(a.weekId).localeCompare(String(b.weekId)));

        const headcountUniquePeriod = c._empSetPeriod.size;
        const totalDays = Number(c.totalDays || 0);

        // ✅ comisión del periodo = sumatoria de comisiones semanales
        const totalCommission = weeksOut.reduce((acc, x) => acc + Number(x.commission || 0), 0);

        const workers = Array.from(c.workersMap.values()).sort((a, b) =>
          String(a.fullName).localeCompare(String(b.fullName))
        );

        return {
          contractorId: c.contractorId,
          contractorName: c.contractorName,
          headcountUniquePeriod,
          totalDays,
          totalCommission,
          weeks: weeksOut,
          workers,
          compare: null,
        };
      });

      // 5) Comparativa vs semana anterior (solo si seleccionaste 1 semana)
      if (selectedWeekIds.length === 1 && prevWeekId && prevEntries.length) {
        function buildSetByContractor(entriesArr) {
          const m = new Map(); // contractorId -> Set(employeeId)
          for (const e of entriesArr) {
            const daysWorked = Number(e.daysWorked || 0);
            if (!(daysWorked > 0)) continue;

            const employeeId = safeStr(e.employeeId || e.id, "");
            if (!employeeId) continue;

            const { contractorId } = getContractorFromEntry(e);
            if (!contractorId || contractorId === "SIN_CONTRATISTA") continue;

            if (!m.has(contractorId)) m.set(contractorId, new Set());
            m.get(contractorId).add(employeeId);
          }
          return m;
        }

        const prevMap = buildSetByContractor(prevEntries);
        const curMap = buildSetByContractor(entries);

        for (const c of contractorsList) {
          const prevSet = prevMap.get(c.contractorId) || new Set();
          const curSet = curMap.get(c.contractorId) || new Set();

          let retained = 0;
          for (const id of curSet) if (prevSet.has(id)) retained += 1;

          const newCount = Array.from(curSet).filter((id) => !prevSet.has(id)).length;
          const leftCount = Array.from(prevSet).filter((id) => !curSet.has(id)).length;

          const headcountPrev = prevSet.size;
          const headcountCur = curSet.size;

          const retentionPct = headcountPrev > 0 ? Math.round((retained / headcountPrev) * 1000) / 10 : null;

          c.compare = {
            prevWeekId,
            headcountPrev,
            headcountCur,
            newCount,
            leftCount,
            retainedCount: retained,
            retentionPct,
          };
        }
      }

      // 6) Totales generales
      const totals = {
        contractors: contractorsList.length,
        headcountUniquePeriod: contractorsList.reduce((acc, c) => acc + Number(c.headcountUniquePeriod || 0), 0),
        totalDays: contractorsList.reduce((acc, c) => acc + Number(c.totalDays || 0), 0),
        totalCommission: contractorsList.reduce((acc, c) => acc + Number(c.totalCommission || 0), 0),
      };

      contractorsList.sort((a, b) => Number(b.totalCommission || 0) - Number(a.totalCommission || 0));

      setReport({
        weekIds: [...selectedWeekIds],
        prevWeekId: selectedWeekIds.length === 1 ? prevWeekId : null,
        totals,
        contractors: contractorsList,
      });

      setMsg(`✅ Reporte listo. Semanas: ${selectedWeeksLabel}. Contratistas: ${totals.contractors}.`);
    } catch (e) {
      console.error(e);
      setMsg("❌ No se pudo generar el reporte. Revisa permisos/índices.");
    } finally {
      setBusy(false);
    }
  }

  // ======================
  // Filtro por contratista (ID o nombre)
  // ======================
  const filteredContractors = useMemo(() => {
    if (!report?.contractors) return [];
    const f = U(qContractor);
    if (!f) return report.contractors;

    return report.contractors.filter((c) => {
      const id = U(c.contractorId);
      const name = U(c.contractorName);
      return id.includes(f) || name.includes(f);
    });
  }, [report, qContractor]);

  // ======================
  // Excel export (general)
  // ======================
  function exportGeneralExcel() {
    if (!report?.contractors?.length) return;

    const rows = report.contractors.map((c) => ({
      Temporada: sid,
      PeriodoSemanas: report.weekIds.join(", "),
      ContratistaID: c.contractorId,
      ContratistaNombre: c.contractorName,
      HeadcountUnicoPeriodo: c.headcountUniquePeriod,
      TotalDiasPeriodo: c.totalDays,
      ComisionTotalPeriodo: c.totalCommission,
      SemanaAnterior: c.compare?.prevWeekId || "",
      HeadcountSemanaAnterior: c.compare?.headcountPrev ?? "",
      HeadcountSemanaActual: c.compare?.headcountCur ?? "",
      NuevosVsSemanaAnterior: c.compare?.newCount ?? "",
      SeFueronVsSemanaAnterior: c.compare?.leftCount ?? "",
      Retenidos: c.compare?.retainedCount ?? "",
      RetencionPct: c.compare?.retentionPct != null ? `${c.compare.retentionPct}%` : "",
    }));

    exportJsonToExcel(rows, `SanMartin-Contratistas-ReporteGeneral_${sid}_${report.weekIds.join("_")}.xlsx`);
  }

  // ======================
  // Excel export (detalle por contratista)
  // ======================
  function exportContractorDetailExcel(contractor) {
    if (!contractor) return;

    const rows = (contractor.workers || []).map((w) => ({
      Temporada: sid,
      PeriodoSemanas: report?.weekIds?.join(", ") || "",
      ContratistaID: contractor.contractorId,
      ContratistaNombre: contractor.contractorName,
      EmployeeId: w.employeeId,
      NombreCompleto: w.fullName,
      DiasTrabajadosPeriodo: w.daysWorked,
    }));

    exportJsonToExcel(
      rows,
      `SanMartin-ContratistaDetalle_${sid}_${contractor.contractorId}_${(report?.weekIds || []).join("_")}.xlsx`
    );
  }

  // UI helper: toggle semana
  function toggleWeek(id) {
    setSelectedWeekIds((prev) => {
      const set = new Set(prev || []);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      return Array.from(set);
    });
  }

  return (
    <div className="space-y-5">
      <div className="card p-6 space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="text-xl font-extrabold">Reportes - Contratistas</div>           
          </div>

          <div className="flex gap-2 flex-wrap items-center">
            {/* ✅ Botones rápidos */}
            <button className="btn btn-status h-[44px] px-4" type="button" onClick={selectCurrentWeek}>
              Solo semana actual
            </button>
            <button className="btn btn-status h-[44px] px-4" type="button" onClick={() => selectLastNWeeks(4)}>
              Últimas 4 semanas
            </button>
            <button className="btn btn-status h-[44px] px-4" type="button" onClick={selectAllWeeks}>
              Toda la temporada
            </button>

            {/* Existentes */}
            <button className="btn btn-status h-[44px] px-4" type="button" onClick={clearWeeks}>
              Limpiar
            </button>
            <button
              className="btn-primary h-[44px] px-6"
              disabled={busy || !selectedWeekIds.length}
              onClick={handleGenerateReport}
            >
              {busy ? "Generando..." : "Generar reporte"}
            </button>
          </div>
        </div>

        {msg ? <div className="text-sm">{msg}</div> : null}

        <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-start">
          <div className="md:col-span-4">
            <div className="label">Semanas (puedes seleccionar varias)</div>

            <div
              className="rounded-2xl border p-3"
              style={{
                borderColor: "var(--border)",
                maxHeight: 240,
                overflowY: "auto",
                background: "var(--card)",
              }}
            >
              {weeks.length === 0 ? (
                <div className="text-sm text-bay-text2">No hay semanas.</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {weeks.map((w) => {
                    const checked = (selectedWeekIds || []).includes(w.id);
                    return (
                      <label key={`wk-${w.id}`} className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={checked} onChange={() => toggleWeek(w.id)} />
                        <span className="font-semibold">{w.id}</span>
                        <span className="text-bay-text2">{w.rangeFrom ? `(${w.rangeFrom} → ${w.rangeTo})` : ""}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="text-xs text-bay-text2 mt-2">
              Tip: si seleccionas <b>solo 1 semana</b> (W02, W03…), el reporte te mostrará la comparación contra la
              semana anterior (W01, W02…).
            </div>
          </div>

          <div className="md:col-span-2">
            <div className="label">Filtrar contratista (ID o nombre)</div>
            <input
              className="input"
              placeholder="Ej: CTR-05 o EDUARDO"
              value={qContractor}
              onChange={(e) => setQContractor(e.target.value)}
            />

            <div className="label mt-3">Acciones</div>
            <button className="btn-primary h-[44px] px-6 w-full" disabled={!report?.contractors?.length} onClick={exportGeneralExcel}>
              Exportar Excel (general)
            </button>

            {report?.totals ? (
              <div className="mt-3 text-sm">
                <div className="label">Resumen</div>
                <div className="flex flex-wrap gap-2">
                  <span className="chip" style={{ fontWeight: 900 }}>
                    Contratistas: {report.totals.contractors}
                  </span>
                  <span className="chip" style={{ fontWeight: 900 }}>
                    Headcount único: {report.totals.headcountUniquePeriod}
                  </span>
                  <span className="chip" style={{ fontWeight: 900 }}>
                    Días: {report.totals.totalDays}
                  </span>
                  <span className="chip" style={{ fontWeight: 900 }}>
                    Comisión: {money(report.totals.totalCommission)}
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* TABLA PRINCIPAL */}
      <div className="card p-6 space-y-4">
        <div className="text-xl font-extrabold">Resumen por contratista</div>
        <div className="text-sm text-bay-text2">
          Periodo: <b>{selectedWeeksLabel}</b>.       
        </div>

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
                zIndex: 30,
                background: "#fff",
                boxShadow: "0 1px 0 var(--border)",
              }}
            >
              <tr className="text-left" style={{ background: "#fff" }}>
                <th className="py-2 px-3">Contratista</th>
                <th className="py-2 px-3">ID</th>
                <th className="py-2 px-3">Headcount único (periodo)</th>
                <th className="py-2 px-3">Días (periodo)</th>
                <th className="py-2 px-3">Comisión (periodo)</th>
                <th className="py-2 px-3">Comparativa vs semana anterior</th>
                <th className="py-2 px-3">Acción</th>
              </tr>
            </thead>

            <tbody>
              {!report ? (
                <tr>
                  <td colSpan={7} className="py-4 px-3 text-bay-text2">
                    Selecciona semanas y presiona <b>“Generar reporte”</b>.
                  </td>
                </tr>
              ) : filteredContractors.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-4 px-3 text-bay-text2">
                    Sin resultados con el filtro.
                  </td>
                </tr>
              ) : (
                filteredContractors.map((c) => {
                  const isOpen = expandedContractorId === c.contractorId;

                  return (
                    <React.Fragment key={`ctr-${c.contractorId}`}>
                      <tr className="border-t" style={{ borderColor: "var(--border)" }}>
                        <td className="py-3 px-3 font-semibold">{c.contractorName}</td>
                        <td className="py-3 px-3">{c.contractorId}</td>
                        <td className="py-3 px-3">
                          <span className="chip" style={{ fontWeight: 900 }}>
                            {c.headcountUniquePeriod}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <span className="chip" style={{ fontWeight: 900 }}>
                            {c.totalDays}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-extrabold">{money(c.totalCommission)}</td>

                        <td className="py-3 px-3">
                          {c.compare ? (
                            <div className="text-xs">
                              <div>
                                <b>{c.compare.prevWeekId}</b> → <b>{report.weekIds[0]}</b>
                              </div>
                              <div className="text-bay-text2">
                                Prev: {c.compare.headcountPrev} · Actual: {c.compare.headcountCur}
                              </div>
                              <div className="text-bay-text2">
                                Nuevos: {c.compare.newCount} · Se fueron: {c.compare.leftCount} · Retenidos: {c.compare.retainedCount}
                                {c.compare.retentionPct != null ? ` · Retención: ${c.compare.retentionPct}%` : ""}
                              </div>
                            </div>
                          ) : (
                            <span className="text-bay-text2 text-xs">Selecciona 1 semana (Wxx) para ver comparativa.</span>
                          )}
                        </td>

                        <td className="py-3 px-3">
                          <div className="flex gap-2 flex-wrap">
                            <button
                              className={isOpen ? "btn btn-status" : "btn btn-ghost"}
                              type="button"
                              onClick={() => setExpandedContractorId(isOpen ? null : c.contractorId)}
                            >
                              {isOpen ? "Ocultar detalle" : "Ver detalle"}
                            </button>

                            <button
                              className="btn btn-status"
                              type="button"
                              onClick={() => exportContractorDetailExcel(c)}
                              disabled={!c.workers?.length}
                            >
                              Excel (detalle)
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isOpen ? (
                        <tr className="border-t" style={{ borderColor: "var(--border)" }}>
                          <td colSpan={7} className="py-4 px-3">
                            <div className="text-sm font-extrabold mb-2">
                              Detalle trabajadores — {c.contractorName} ({c.contractorId})
                            </div>

                            <div
                              className="overflow-x-auto"
                              style={{
                                maxHeight: 360,
                                overflowY: "auto",
                                border: "1px solid var(--border)",
                                borderRadius: 12,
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
                                    <th className="py-2 px-3">Nombre</th>
                                    <th className="py-2 px-3">Días trabajados (periodo)</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {!c.workers || c.workers.length === 0 ? (
                                    <tr>
                                      <td colSpan={3} className="py-4 px-3 text-bay-text2">
                                        Sin trabajadores.
                                      </td>
                                    </tr>
                                  ) : (
                                    c.workers.map((w) => (
                                      <tr key={`w-${c.contractorId}-${w.employeeId}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                                        <td className="py-3 px-3 font-semibold">{w.employeeId}</td>
                                        <td className="py-3 px-3">{w.fullName || "-"}</td>
                                        <td className="py-3 px-3">
                                          <span className="chip" style={{ fontWeight: 900 }}>
                                            {Number(w.daysWorked || 0)}
                                          </span>
                                        </td>
                                      </tr>
                                    ))
                                  )}
                                </tbody>
                              </table>
                            </div>

                            <div className="text-xs text-bay-text2 mt-2">
                              Nota: el detalle muestra <b>días trabajados acumulados</b> dentro del periodo seleccionado (1 o varias semanas).
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="text-xs text-bay-text2">
          Comisión del periodo = <b>suma de comisión semanal</b> (tarifa calculada por semana con su headcount semanal).
        </div>
      </div>
    </div>
  );
}
