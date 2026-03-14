"use client";

import React, { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, orderBy, query } from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useSeason } from "@/src/contexts/SeasonContext";

function fmtOrigin(origin) {
  const o = origin || {};
  if (!o.state && !o.municipality) return "-";
  if (o.state && o.municipality) return `${o.state}, ${o.municipality}`;
  return o.state || o.municipality;
}

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function normStatus(s) {
  return String(s || "").toUpperCase().trim() || "-";
}

function asISODate(v) {
  // Regresa YYYY-MM-DD o "" si no se puede
  if (!v) return "";
  if (typeof v === "string") {
    // esperamos YYYY-MM-DD
    const s = v.trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
  }
  if (typeof v === "object" && v?.seconds != null) {
    const d = new Date(v.seconds * 1000);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }
  return "";
}

function fmtDate(v) {
  const iso = asISODate(v);
  return iso || "-";
}

// reglas de validación básicas
function validateTotals(totals) {
  const planned = toNum(totals?.planned);
  const men = toNum(totals?.men);
  const women = toNum(totals?.women);
  const rejected = toNum(totals?.rejected);
  const totalArrived = toNum(totals?.totalArrived);

  const sumArrived = men + women;
  const okArrived = totalArrived === sumArrived;
  const okPlanned = planned === 0 ? true : (totalArrived + rejected) <= planned;

  const issues = [];
  if (!okArrived) issues.push(`totalArrived (${totalArrived}) ≠ H+M (${sumArrived})`);
  if (!okPlanned) issues.push(`(Llegaron+Rechazados) > Planeado`);

  return { ok: issues.length === 0, issues };
}

function contractorLabel(c) {
  if (!c) return "";
  const id = String(c.contractorId || "").trim();
  const name = String(c.name || "").trim();
  if (!id && !name) return "";
  if (name && id) return `${id} — ${name}`;
  return id || name;
}

export default function ArriboResumenPage() {
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";

  const [err, setErr] = useState("");
  const [trucks, setTrucks] = useState([]);

  // ======= filtros UI =======
  const [statusFilter, setStatusFilter] = useState("TODOS");
  const [search, setSearch] = useState("");
  const [contractorFilter, setContractorFilter] = useState("TODOS");
  const [fromDate, setFromDate] = useState(""); // YYYY-MM-DD
  const [toDate, setToDate] = useState("");     // YYYY-MM-DD

  // ======= cargar camiones =======
  useEffect(() => {
    if (!sid) return;

    const qTrucks = query(collection(db, "seasons", sid, "trucks"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(
      qTrucks,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setTrucks(list);
      },
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar camiones. Revisa permisos/conexión.");
      }
    );

    return () => unsub();
  }, [sid]);

  // ======= opciones status =======
  const statusOptions = useMemo(() => {
    const set = new Set(trucks.map((t) => normStatus(t.status)));
    const arr = Array.from(set).filter(Boolean).sort();
    return ["TODOS", ...arr];
  }, [trucks]);

  // ======= catálogo de contratistas a partir de trucks.contractors[] =======
  const contractorOptions = useMemo(() => {
    const map = new Map(); // id => {contractorId,name}
    trucks.forEach((t) => {
      const arr = Array.isArray(t.contractors) ? t.contractors : [];
      arr.forEach((c) => {
        const id = String(c?.contractorId || c?.id || "").trim();
        const name = String(c?.name || "").trim();
        if (!id && !name) return;
        const key = id || name;
        if (!map.has(key)) map.set(key, { contractorId: id || key, name: name || "" });
      });
    });
    const list = Array.from(map.values());
    list.sort((a, b) => contractorLabel(a).localeCompare(contractorLabel(b)));
    return ["TODOS", ...list.map((c) => c.contractorId || contractorLabel(c))];
  }, [trucks]);

  // ======= date filtering =======
  function truckDateISO(t) {
    // usamos arrivalDate; si no hay, scheduledDate; si no, ""
    return asISODate(t.arrivalDate) || asISODate(t.scheduledDate) || "";
  }

  function inRange(iso) {
    if (!iso) return false;
    if (fromDate && iso < fromDate) return false;
    if (toDate && iso > toDate) return false;
    return true;
  }

  // ======= filtrado =======
  const filtered = useMemo(() => {
    const s = search.trim().toUpperCase();

    return trucks.filter((t) => {
      const st = normStatus(t.status);
      if (statusFilter !== "TODOS" && st !== statusFilter) return false;

      // contratista: match si el camión trae contractorId en contractors[]
      if (contractorFilter !== "TODOS") {
        const arr = Array.isArray(t.contractors) ? t.contractors : [];
        const has = arr.some((c) => String(c?.contractorId || c?.id || "").trim() === contractorFilter);
        if (!has) return false;
      }

      // fechas (si el usuario puso al menos una)
      if (fromDate || toDate) {
        const iso = truckDateISO(t);
        if (!iso || !inRange(iso)) return false;
      }

      // búsqueda
      if (s) {
        const id = String(t.truckId || t.id || "").toUpperCase();
        const origin = fmtOrigin(t.origin).toUpperCase();

        // también buscamos dentro de contractors
        const ctrArr = Array.isArray(t.contractors) ? t.contractors : [];
        const ctrText = ctrArr
          .map((c) => contractorLabel({ contractorId: c?.contractorId || c?.id, name: c?.name }))
          .join(" | ")
          .toUpperCase();

        if (!id.includes(s) && !origin.includes(s) && !ctrText.includes(s)) return false;
      }

      return true;
    });
  }, [trucks, statusFilter, contractorFilter, fromDate, toDate, search]);

  // ======= indicadores =======
  const indicadores = useMemo(() => {
    const acc = {
      trucks: filtered.length,
      planned: 0,
      men: 0,
      women: 0,
      rejected: 0,
      arrived: 0,
      ok: 0,
      issues: 0,
    };

    filtered.forEach((t) => {
      const totals = t.totals || {};
      const v = validateTotals(totals);

      acc.planned += toNum(totals.planned);
      acc.men += toNum(totals.men);
      acc.women += toNum(totals.women);
      acc.rejected += toNum(totals.rejected);
      acc.arrived += toNum(totals.totalArrived);

      if (v.ok) acc.ok += 1;
      else acc.issues += 1;
    });

    return acc;
  }, [filtered]);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="card p-5">
        <div className="text-lg font-extrabold">Resumen</div>
        <div className="text-sm text-bay-text2 mt-1">
          Totales por camión (H/M, rechazados, total) + validación de consistencia.
        </div>

        {/* ✅ filtros (subidos) */}
        <div className="mt-3 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <div>
            <div className="label">Estatus</div>
            <select className="input" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              {statusOptions.map((s) => (
                <option key={`st-${s}`} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="label">Contratista</div>
            <select className="input" value={contractorFilter} onChange={(e) => setContractorFilter(e.target.value)}>
              {contractorOptions.map((c) => (
                <option key={`ctr-${c}`} value={c}>
                  {c === "TODOS" ? "TODOS" : c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="label">Desde</div>
            <input className="input" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </div>

          <div>
            <div className="label">Hasta</div>
            <input className="input" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </div>

          <div className="md:col-span-4">
            <div className="label">Buscar (camión / origen / contratista)</div>
            <input
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ej: 2026-1-11 o OAXACA o contratista"
            />
          </div>

          {/* ✅ Indicadores debajo */}
          <div className="md:col-span-4">
            <div className="label">Indicadores</div>
            <div className="flex gap-2 flex-wrap">
              <span className="chip" style={{ fontWeight: 900 }}>Camiones: {indicadores.trucks}</span>
              <span className="chip">Planeado: {indicadores.planned}</span>
              <span className="chip">H: {indicadores.men}</span>
              <span className="chip">M: {indicadores.women}</span>
              <span className="chip">Rech: {indicadores.rejected}</span>
              <span className="chip" style={{ fontWeight: 900 }}>Llegaron: {indicadores.arrived}</span>
              <span
                className="chip"
                style={{
                  fontWeight: 900,
                  borderColor: indicadores.issues ? "rgba(220,38,38,.35)" : "rgba(16,185,129,.35)",
                  background: indicadores.issues ? "rgba(220,38,38,.06)" : "rgba(16,185,129,.06)",
                }}
              >
                OK: {indicadores.ok} | Alertas: {indicadores.issues}
              </span>
            </div>
            <div className="text-xs text-bay-text2 mt-1">
              Los indicadores se calculan con base en los camiones filtrados (y sus <code>trucks.totals</code>).
            </div>
          </div>
        </div>
      </div>

      {err ? (
        <div className="card p-4 text-sm" style={{ borderColor: "rgba(220,38,38,.35)", background: "rgba(220,38,38,.06)" }}>
          <b style={{ color: "var(--danger)" }}>Error:</b> {err}
        </div>
      ) : null}

      {/* Tabla */}
      <div className="card p-5">
        <div className="text-sm text-bay-text2 mb-3">
          Ruta — <code>{`seasons/${sid}/trucks`}</code>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2 pr-3">Camión</th>
                <th className="py-2 pr-3">Estatus</th>
                <th className="py-2 pr-3">Programado</th>
                <th className="py-2 pr-3">Llegó</th>
                <th className="py-2 pr-3">Origen</th>
                <th className="py-2 pr-3">Planeado</th>
                <th className="py-2 pr-3">H</th>
                <th className="py-2 pr-3">M</th>
                <th className="py-2 pr-3">Rech</th>
                <th className="py-2 pr-3">Llegaron</th>
                <th className="py-2 pr-3">Validación</th>
              </tr>
            </thead>

            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-4 text-bay-text2">
                    No hay camiones para mostrar con estos filtros.
                  </td>
                </tr>
              ) : (
                filtered.map((t) => {
                  const id = t.truckId || t.id;
                  const st = normStatus(t.status);
                  const totals = t.totals || {};
                  const v = validateTotals(totals);

                  const planned = toNum(totals.planned);
                  const men = toNum(totals.men);
                  const women = toNum(totals.women);
                  const rejected = toNum(totals.rejected);
                  const arrived = toNum(totals.totalArrived);

                  return (
                    <tr key={`sum-${id}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="py-3 pr-3 align-middle">
                        <span className="chip" style={{ fontWeight: 900 }}>{id}</span>
                      </td>

                      <td className="py-3 pr-3 align-middle">
                        <span className="chip">{st}</span>
                      </td>

                      <td className="py-3 pr-3 align-middle">{fmtDate(t.scheduledDate)}</td>
                      <td className="py-3 pr-3 align-middle">{fmtDate(t.arrivalDate)}</td>
                      <td className="py-3 pr-3 align-middle">{fmtOrigin(t.origin)}</td>

                      <td className="py-3 pr-3 align-middle">{planned || "-"}</td>
                      <td className="py-3 pr-3 align-middle">{men || "-"}</td>
                      <td className="py-3 pr-3 align-middle">{women || "-"}</td>
                      <td className="py-3 pr-3 align-middle">{rejected || "-"}</td>
                      <td className="py-3 pr-3 align-middle" style={{ fontWeight: 900 }}>{arrived || "-"}</td>

                      <td className="py-3 pr-3 align-middle">
                        {v.ok ? (
                          <span
                            className="chip"
                            style={{
                              fontWeight: 900,
                              borderColor: "rgba(16,185,129,.35)",
                              background: "rgba(16,185,129,.06)",
                            }}
                          >
                            OK
                          </span>
                        ) : (
                          <span
                            className="chip"
                            title={v.issues.join(" | ")}
                            style={{
                              fontWeight: 900,
                              borderColor: "rgba(220,38,38,.35)",
                              background: "rgba(220,38,38,.06)",
                              color: "var(--danger)",
                            }}
                          >
                            Revisar
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-2 text-xs text-bay-text2">
          Nota: este resumen usa <b>trucks.totals</b>. Si un camión no tiene totals, verás guiones/cero.
        </div>
      </div>
    </div>
  );
}
