"use client";

import React, { useMemo, useState } from "react";
import {
  collection,
  getDocs,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useSeason } from "@/src/contexts/SeasonContext";

// =============================
// Helpers
// =============================
function U(s) {
  return String(s || "").trim().toUpperCase();
}

function parseISO(iso) {
  if (!iso) return null;
  const [y, m, d] = String(iso).split("-").map((x) => Number(x));
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

function toISODate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDays(dateObj, n) {
  const x = new Date(dateObj);
  x.setDate(x.getDate() + n);
  return x;
}

// Semana Jue->Mie
function startOfWorkWeekThursday(iso) {
  const d = parseISO(iso);
  if (!d) return null;
  const dow = d.getDay(); // 0..6
  const diff = (dow - 4 + 7) % 7; // 0..6
  const start = addDays(d, -diff);
  return toISODate(start);
}

function money(n) {
  const v = Number(n || 0);
  return v.toLocaleString("es-MX", { style: "currency", currency: "MXN" });
}

export default function BajasReportesPage() {
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";

  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [rows, setRows] = useState([]); // bajas
  const [trucks, setTrucks] = useState([]); // returnTrucks

  const [costPerBaja, setCostPerBaja] = useState(0);

  const [truckDetailId, setTruckDetailId] = useState("");
  const [truckDetailRows, setTruckDetailRows] = useState([]);
  const [truckDetailBusy, setTruckDetailBusy] = useState(false);

  function buildRangeQuery(ref, dateField, from, to) {
    const parts = [];
    if (from) parts.push(where(dateField, ">=", from));
    if (to) parts.push(where(dateField, "<=", to));
    parts.push(orderBy(dateField, "desc"));
    return query(ref, ...parts);
  }

  async function load() {
    setBusy(true);
    setMsg("");
    setRows([]);
    setTrucks([]);
    setTruckDetailId("");
    setTruckDetailRows([]);

    try {
      // ========= BAJAS =========
      const ref = collection(db, "seasons", sid, "bajas");
      const qy = buildRangeQuery(ref, "exitDate", from, to);
      const snap = await getDocs(qy);
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setRows(list);

      // ========= CAMIONES =========
      const tRef = collection(db, "seasons", sid, "returnTrucks");
      const tq = buildRangeQuery(tRef, "departureDate", from, to);
      const tSnap = await getDocs(tq);
      const tList = tSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setTrucks(tList);

      setMsg(`✅ Listo. Bajas: ${list.length}. Camiones: ${tList.length}.`);
    } catch (e) {
      console.error(e);
      setMsg("❌ No se pudo cargar reportes. Revisa permisos/índices.");
    } finally {
      setBusy(false);
    }
  }

  async function loadTruckDetail(truckId) {
    if (!truckId) return;
    setTruckDetailBusy(true);
    setTruckDetailId(truckId);
    setTruckDetailRows([]);

    try {
      const peopleRef = collection(db, "seasons", sid, "returnTrucks", truckId, "people");
      const snap = await getDocs(peopleRef);
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => String(a.fullName || "").localeCompare(String(b.fullName || "")));
      setTruckDetailRows(list);
    } catch (e) {
      console.error(e);
      setTruckDetailRows([]);
    } finally {
      setTruckDetailBusy(false);
    }
  }

  // =============================
  // Totales
  // =============================
  const totals = useMemo(() => {
    const total = rows.length;

    const byMotivo = new Map();
    const byArea = new Map();
    const byContractor = new Map();
    const byExitType = new Map();

    let sumDaysWorked = 0;

    for (const r of rows) {
      const motivo = U(r.motivo || "SIN_MOTIVO");
      byMotivo.set(motivo, (byMotivo.get(motivo) || 0) + 1);

      const area = U(r.area || "");
      if (motivo === "INCONFORMIDAD") {
        const key = area || "SIN_AREA";
        byArea.set(key, (byArea.get(key) || 0) + 1);
      }

      const cId = String(r.contractorId || "SIN_CONTRATISTA");
      const cName = U(r.contractorName || "SIN CONTRATISTA");
      const cKey = `${cId} | ${cName}`;
      byContractor.set(cKey, (byContractor.get(cKey) || 0) + 1);

      const et = U(r.exitType || "SIN_TIPO");
      byExitType.set(et, (byExitType.get(et) || 0) + 1);

      sumDaysWorked += Number(r.daysWorked || 0);
    }

    const toList = (m) =>
      Array.from(m.entries())
        .map(([k, v]) => ({ key: k, count: v }))
        .sort((a, b) => b.count - a.count);

    return {
      total,
      sumDaysWorked,
      avgDaysWorked: total ? sumDaysWorked / total : 0,
      byMotivo: toList(byMotivo),
      byArea: toList(byArea),
      byContractor: toList(byContractor),
      byExitType: toList(byExitType),
    };
  }, [rows]);

  // =============================
  // 1) Comparativa semanal por contratista
  // =============================
  const weekOptions = useMemo(() => {
    const set = new Set();
    for (const r of rows) {
      const wk = startOfWorkWeekThursday(r.exitDate);
      if (wk) set.add(wk);
    }
    return Array.from(set).sort((a, b) => String(b).localeCompare(String(a)));
  }, [rows]);

  const [selectedWeekStart, setSelectedWeekStart] = useState("");

  const weekComparison = useMemo(() => {
    const wk0 = selectedWeekStart || (weekOptions[0] || "");
    if (!wk0) return { wk0: "", wk1: "", rows: [] };

    const wk0Date = parseISO(wk0);
    const wk1 = wk0Date ? toISODate(addDays(wk0Date, -7)) : "";

    const current = new Map(); // contractorKey -> Set(employeeId)
    const prev = new Map();

    for (const r of rows) {
      const wk = startOfWorkWeekThursday(r.exitDate);
      const cId = String(r.contractorId || "SIN_CONTRATISTA");
      const cName = U(r.contractorName || "SIN CONTRATISTA");
      const key = `${cId} | ${cName}`;
      const emp = String(r.employeeId || "");
      if (!emp) continue;

      if (wk === wk0) {
        if (!current.has(key)) current.set(key, new Set());
        current.get(key).add(emp);
      } else if (wk === wk1) {
        if (!prev.has(key)) prev.set(key, new Set());
        prev.get(key).add(emp);
      }
    }

    const allKeys = new Set([...current.keys(), ...prev.keys()]);
    const out = Array.from(allKeys).map((key) => {
      const curSet = current.get(key) || new Set();
      const prevSet = prev.get(key) || new Set();

      let nuevos = 0;
      for (const x of curSet) if (!prevSet.has(x)) nuevos++;

      let seFueron = 0;
      for (const x of prevSet) if (!curSet.has(x)) seFueron++;

      return {
        key,
        headcountCurrent: curSet.size,
        headcountPrev: prevSet.size,
        nuevos,
        seFueron,
        delta: curSet.size - prevSet.size,
      };
    });

    out.sort((a, b) => b.headcountCurrent - a.headcountCurrent);
    return { wk0, wk1, rows: out };
  }, [rows, weekOptions, selectedWeekStart]);

  // =============================
  // 2) Top motivos por contratista
  // =============================
  const motivosPorContratista = useMemo(() => {
    const map = new Map();

    for (const r of rows) {
      const cId = String(r.contractorId || "SIN_CONTRATISTA");
      const cName = U(r.contractorName || "SIN CONTRATISTA");
      const key = `${cId} | ${cName}`;
      const motivo = U(r.motivo || "SIN_MOTIVO");

      if (!map.has(key)) map.set(key, new Map());
      const m = map.get(key);
      m.set(motivo, (m.get(motivo) || 0) + 1);
    }

    const out = Array.from(map.entries()).map(([key, m]) => {
      const top = Array.from(m.entries())
        .map(([motivo, count]) => ({ motivo, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5);

      return { key, top, totalAll: Array.from(m.values()).reduce((a, b) => a + b, 0) };
    });

    out.sort((a, b) => b.totalAll - a.totalAll);
    return out;
  }, [rows]);

  // =============================
  // 3) Costo estimado por baja
  // =============================
  const costSummary = useMemo(() => {
    const c = Number(costPerBaja || 0);

    const byContractor = new Map();
    for (const r of rows) {
      const cId = String(r.contractorId || "SIN_CONTRATISTA");
      const cName = U(r.contractorName || "SIN CONTRATISTA");
      const key = `${cId} | ${cName}`;
      byContractor.set(key, (byContractor.get(key) || 0) + 1);
    }

    const list = Array.from(byContractor.entries())
      .map(([key, count]) => ({ key, count, cost: count * c }))
      .sort((a, b) => b.cost - a.cost);

    const totalCost = rows.length * c;
    return { totalCost, list };
  }, [rows, costPerBaja]);

  const truckTotals = useMemo(() => {
    const totalTrucks = trucks.length;
    const totalPeople = trucks.reduce((acc, t) => acc + Number(t.headcount || 0), 0);

    const byDest = new Map();
    for (const t of trucks) {
      const d = U(t.destination || "SIN_DESTINO");
      byDest.set(d, (byDest.get(d) || 0) + 1);
    }

    const byDestList = Array.from(byDest.entries())
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count);

    return { totalTrucks, totalPeople, byDestList };
  }, [trucks]);

  return (
    <div className="space-y-5">
      <div className="card p-6 space-y-4">
        <div className="text-xl font-extrabold">Bajas - Reportes</div>
        <div className="text-sm text-bay-text2">
          Resumen por motivo/contratista/semana + camiones. Incluye <b>llegada</b> y <b>días trabajados</b>.
        </div>

        <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
          <div className="md:col-span-2">
            <div className="label">Desde</div>
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="md:col-span-2">
            <div className="label">Hasta</div>
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>

          <div className="md:col-span-2 flex gap-2">
            <button className="btn-primary h-[44px] px-6" disabled={busy} onClick={load}>
              {busy ? "Cargando..." : "Generar"}
            </button>
            <button
              className="btn btn-status h-[44px] px-4"
              type="button"
              onClick={() => {
                setFrom("");
                setTo("");
                setRows([]);
                setTrucks([]);
                setMsg("");
                setTruckDetailId("");
                setTruckDetailRows([]);
              }}
            >
              Limpiar
            </button>
          </div>
        </div>

        {msg ? <div className="text-sm">{msg}</div> : null}

        <div className="flex flex-wrap gap-2">
          <span className="chip" style={{ fontWeight: 900 }}>Total bajas: {totals.total}</span>
          <span className="chip" style={{ fontWeight: 900 }}>Prom días trabajados: {totals.avgDaysWorked.toFixed(1)}</span>
          <span className="chip" style={{ fontWeight: 900 }}>Camiones: {truckTotals.totalTrucks}</span>
          <span className="chip" style={{ fontWeight: 900 }}>Personas en camiones: {truckTotals.totalPeople}</span>
        </div>

        {totals.byExitType.length ? (
          <div className="text-sm">
            <div className="font-extrabold mb-2">Bajas por tipo</div>
            <div className="flex flex-wrap gap-2">
              {totals.byExitType.map((x) => (
                <span key={`et-${x.key}`} className="chip" style={{ fontWeight: 900 }}>
                  {x.key}: {x.count}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* 1) Comparativa semanal */}
      <div className="card p-6 space-y-4">
        <div className="flex items-end justify-between gap-3 flex-wrap">
          <div>
            <div className="text-lg font-extrabold">Bajas por contratista vs semana anterior</div>
            <div className="text-sm text-bay-text2">
              Semana definida Jue→Mié. Compara sets de empleados por contratista.
            </div>
          </div>

          <div className="w-full md:w-[280px]">
            <div className="label">Semana base (inicio Jueves)</div>
            <select
              className="input"
              value={selectedWeekStart || (weekComparison.wk0 || "")}
              onChange={(e) => setSelectedWeekStart(e.target.value)}
              disabled={!weekOptions.length}
            >
              {weekOptions.length === 0 ? <option value="">Sin semanas</option> : null}
              {weekOptions.map((w) => (
                <option key={`wk-${w}`} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="text-xs text-bay-text2">
          Semana actual: <b>{weekComparison.wk0 || "-"}</b> | Semana anterior: <b>{weekComparison.wk1 || "-"}</b>
        </div>

        <div className="overflow-x-auto" style={{ maxHeight: 520, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 16 }}>
          <table className="w-full text-sm">
            <thead style={{ position: "sticky", top: 0, zIndex: 20, background: "#fff", boxShadow: "0 1px 0 var(--border)" }}>
              <tr className="text-left" style={{ background: "#fff" }}>
                <th className="py-2 px-3">Contratista</th>
                <th className="py-2 px-3">Bajas semana</th>
                <th className="py-2 px-3">Bajas semana anterior</th>
                <th className="py-2 px-3">Nuevos</th>
                <th className="py-2 px-3">Se fueron</th>
                <th className="py-2 px-3">Δ</th>
              </tr>
            </thead>
            <tbody>
              {weekComparison.rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-4 px-3 text-bay-text2">Sin datos.</td>
                </tr>
              ) : (
                weekComparison.rows.map((r) => (
                  <tr key={`cmp-${r.key}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                    <td className="py-3 px-3 font-semibold">{r.key}</td>
                    <td className="py-3 px-3"><span className="chip" style={{ fontWeight: 900 }}>{r.headcountCurrent}</span></td>
                    <td className="py-3 px-3"><span className="chip" style={{ fontWeight: 900 }}>{r.headcountPrev}</span></td>
                    <td className="py-3 px-3"><span className="chip" style={{ fontWeight: 900 }}>{r.nuevos}</span></td>
                    <td className="py-3 px-3"><span className="chip" style={{ fontWeight: 900 }}>{r.seFueron}</span></td>
                    <td className="py-3 px-3 font-semibold">{r.delta}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 2) Top motivos */}
      <div className="card p-6 space-y-4">
        <div className="text-lg font-extrabold">Top motivos por contratista</div>
        <div className="text-sm text-bay-text2">Para cada contratista muestra los motivos más frecuentes de baja.</div>

        <div className="overflow-x-auto" style={{ maxHeight: 520, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 16 }}>
          <table className="w-full text-sm">
            <thead style={{ position: "sticky", top: 0, zIndex: 20, background: "#fff", boxShadow: "0 1px 0 var(--border)" }}>
              <tr className="text-left" style={{ background: "#fff" }}>
                <th className="py-2 px-3">Contratista</th>
                <th className="py-2 px-3">Total bajas</th>
                <th className="py-2 px-3">Top motivos</th>
              </tr>
            </thead>
            <tbody>
              {motivosPorContratista.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-4 px-3 text-bay-text2">Sin datos.</td>
                </tr>
              ) : (
                motivosPorContratista.map((c) => (
                  <tr key={`mot-${c.key}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                    <td className="py-3 px-3 font-semibold">{c.key}</td>
                    <td className="py-3 px-3"><span className="chip" style={{ fontWeight: 900 }}>{c.totalAll}</span></td>
                    <td className="py-3 px-3">
                      <div className="flex flex-wrap gap-2">
                        {c.top.map((m) => (
                          <span key={`${c.key}-${m.motivo}`} className="chip" style={{ fontWeight: 900 }}>
                            {m.motivo}: {m.count}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3) Costo estimado */}
      <div className="card p-6 space-y-4">
        <div className="flex items-end justify-between gap-3 flex-wrap">
          <div>
            <div className="text-lg font-extrabold">Costo estimado por bajas</div>
            <div className="text-sm text-bay-text2">Ingresa un costo promedio por baja y calcula costo total y por contratista.</div>
          </div>

          <div className="w-full md:w-[280px]">
            <div className="label">Costo promedio por baja (MXN)</div>
            <input className="input" type="number" value={costPerBaja} onChange={(e) => setCostPerBaja(Number(e.target.value || 0))} placeholder="Ej: 500" />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <span className="chip" style={{ fontWeight: 900 }}>Total costo estimado: {money(costSummary.totalCost)}</span>
        </div>

        <div className="overflow-x-auto" style={{ maxHeight: 520, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 16 }}>
          <table className="w-full text-sm">
            <thead style={{ position: "sticky", top: 0, zIndex: 20, background: "#fff", boxShadow: "0 1px 0 var(--border)" }}>
              <tr className="text-left" style={{ background: "#fff" }}>
                <th className="py-2 px-3">Contratista</th>
                <th className="py-2 px-3">Bajas</th>
                <th className="py-2 px-3">Costo</th>
              </tr>
            </thead>
            <tbody>
              {costSummary.list.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-4 px-3 text-bay-text2">Sin datos.</td>
                </tr>
              ) : (
                costSummary.list.map((r) => (
                  <tr key={`cost-${r.key}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                    <td className="py-3 px-3 font-semibold">{r.key}</td>
                    <td className="py-3 px-3"><span className="chip" style={{ fontWeight: 900 }}>{r.count}</span></td>
                    <td className="py-3 px-3 font-extrabold">{money(r.cost)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Camiones */}
      <div className="card p-6 space-y-4">
        <div className="text-xl font-extrabold">Camiones de regreso - Reporte</div>
        <div className="text-sm text-bay-text2">Total camiones, destinos y detalle por camión.</div>

        <div className="flex flex-wrap gap-2">
          <span className="chip" style={{ fontWeight: 900 }}>Camiones: {truckTotals.totalTrucks}</span>
          <span className="chip" style={{ fontWeight: 900 }}>Personas: {truckTotals.totalPeople}</span>
        </div>

        {truckTotals.byDestList.length ? (
          <div className="text-sm">
            <div className="font-extrabold mb-2">Camiones por destino</div>
            <div className="flex flex-wrap gap-2">
              {truckTotals.byDestList.map((d) => (
                <span key={`dest-${d.key}`} className="chip" style={{ fontWeight: 900 }}>
                  {d.key}: {d.count}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        <div className="overflow-x-auto" style={{ maxHeight: 520, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 16 }}>
          <table className="w-full text-sm">
            <thead style={{ position: "sticky", top: 0, zIndex: 20, background: "#fff", boxShadow: "0 1px 0 var(--border)" }}>
              <tr className="text-left" style={{ background: "#fff" }}>
                <th className="py-2 px-3">Fecha salida</th>
                <th className="py-2 px-3">Destino</th>
                <th className="py-2 px-3">Personas</th>
                <th className="py-2 px-3">Truck ID</th>
                <th className="py-2 px-3">Detalle</th>
              </tr>
            </thead>
            <tbody>
              {trucks.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-4 px-3 text-bay-text2">Sin camiones en el periodo.</td>
                </tr>
              ) : (
                trucks.map((t) => (
                  <tr key={`t-${t.id}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                    <td className="py-3 px-3 font-semibold">{t.departureDate || "-"}</td>
                    <td className="py-3 px-3">{t.destination || "-"}</td>
                    <td className="py-3 px-3"><span className="chip" style={{ fontWeight: 900 }}>{Number(t.headcount || 0)}</span></td>
                    <td className="py-3 px-3">{t.id}</td>
                    <td className="py-3 px-3">
                      <button className="btn btn-status h-[36px] px-3" type="button" onClick={() => loadTruckDetail(t.id)}>
                        Ver detalle
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {truckDetailId ? (
          <div className="rounded-2xl border p-4 space-y-3" style={{ borderColor: "var(--border)" }}>
            <div className="font-extrabold">Detalle camión: {truckDetailId}</div>

            {truckDetailBusy ? (
              <div className="text-sm text-bay-text2">Cargando detalle...</div>
            ) : (
              <div className="overflow-x-auto" style={{ maxHeight: 420, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 16 }}>
                <table className="w-full text-sm">
                  <thead style={{ position: "sticky", top: 0, zIndex: 20, background: "#fff", boxShadow: "0 1px 0 var(--border)" }}>
                    <tr className="text-left" style={{ background: "#fff" }}>
                      <th className="py-2 px-3">Código</th>
                      <th className="py-2 px-3">Nombre</th>
                      <th className="py-2 px-3">Contratista</th>
                      <th className="py-2 px-3">ID</th>
                      <th className="py-2 px-3">Llegada</th>
                      <th className="py-2 px-3">Días</th>
                    </tr>
                  </thead>
                  <tbody>
                    {truckDetailRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-4 px-3 text-bay-text2">Sin personas.</td>
                      </tr>
                    ) : (
                      truckDetailRows.map((p) => (
                        <tr key={`p-${p.id}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                          <td className="py-3 px-3 font-semibold">{p.employeeId}</td>
                          <td className="py-3 px-3">{p.fullName}</td>
                          <td className="py-3 px-3">{p.contractorName || "SIN CONTRATISTA"}</td>
                          <td className="py-3 px-3">{p.contractorId || "SIN_CONTRATISTA"}</td>
                          <td className="py-3 px-3">{p.arrivalDate || "-"}</td>
                          <td className="py-3 px-3"><span className="chip" style={{ fontWeight: 900 }}>{Number(p.daysWorked || 0)}</span></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* Resumen motivo/area */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="card p-6 space-y-3">
          <div className="text-lg font-extrabold">Por motivo</div>
          {totals.byMotivo.length === 0 ? (
            <div className="text-sm text-bay-text2">Sin datos.</div>
          ) : (
            <div className="space-y-2">
              {totals.byMotivo.map((x) => (
                <div key={`m-${x.key}`} className="flex items-center justify-between">
                  <div className="text-sm">{x.key}</div>
                  <span className="chip" style={{ fontWeight: 900 }}>{x.count}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card p-6 space-y-3">
          <div className="text-lg font-extrabold">Inconformidad por área</div>
          {totals.byArea.length === 0 ? (
            <div className="text-sm text-bay-text2">Sin datos (o no hay INCONFORMIDAD).</div>
          ) : (
            <div className="space-y-2">
              {totals.byArea.map((x) => (
                <div key={`a-${x.key}`} className="flex items-center justify-between">
                  <div className="text-sm">{x.key}</div>
                  <span className="chip" style={{ fontWeight: 900 }}>{x.count}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}