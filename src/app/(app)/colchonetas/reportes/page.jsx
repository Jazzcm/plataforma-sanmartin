"use client";

import React, { useEffect, useMemo, useState } from "react";
import PageHeader from "@/src/components/PageHeader";
import { useSeason } from "@/src/contexts/SeasonContext";
import { collection, onSnapshot, orderBy, query } from "firebase/firestore";
import { db } from "@/src/lib/firebase";

/* =========================
   Helpers
========================= */

function safeUpper(v) {
  return String(v || "").trim().toUpperCase();
}

function toISODate(v) {
  if (!v) return "";
  if (typeof v === "string") {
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
  if (v instanceof Date) {
    const yyyy = v.getFullYear();
    const mm = String(v.getMonth() + 1).padStart(2, "0");
    const dd = String(v.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }
  if (typeof v?.toDate === "function") return toISODate(v.toDate());
  return "";
}

function fmtOriginFromStateMunicipality(state, municipality) {
  const s = safeUpper(state);
  const m = safeUpper(municipality);
  if (!s && !m) return "-";
  if (s && m) return `${s}, ${m}`;
  return s || m;
}

function csvEscape(v) {
  const s = String(v ?? "");
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

// ✅ Excel: fuerza texto para evitar que convierta "2026-1-11" en fecha
function excelText(v) {
  const s = String(v ?? "").trim();
  if (!s || s === "-") return "-";
  return `="${s}"`;
}

function downloadCSV(filename, rows) {
  const bom = "\uFEFF";
  const csv = rows.map((r) => r.map(csvEscape).join(",")).join("\n");
  const blob = new Blob([bom + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function mattressDocIdFor(p) {
  const src = p.source; // "CAMION" | "PROPIA"
  const tid = p.truckId || "NA";
  return `${src}__${tid}__${p.personId}`;
}

/* =========================
   Page
========================= */

export default function ColchonetasReportesPage() {
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";

  const [err, setErr] = useState("");

  // datasets base
  const [trucks, setTrucks] = useState([]);
  const [arrivalsPeople, setArrivalsPeople] = useState([]);
  const [truckPeopleMap, setTruckPeopleMap] = useState({});
  const [mattresses, setMattresses] = useState([]);

  // filtros UI
  const [repType, setRepType] = useState("PENDIENTE_ENTREGA");
  const [search, setSearch] = useState("");
  const [truckFilter, setTruckFilter] = useState("TODOS");
  const [contractorFilter, setContractorFilter] = useState("TODOS");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  /* =========================
     Load trucks
  ========================= */
  useEffect(() => {
    if (!sid) return;
    const qTr = query(collection(db, "seasons", sid, "trucks"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(
      qTr,
      (snap) => setTrucks(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar camiones. Revisa permisos/conexión.");
      }
    );
    return () => unsub();
  }, [sid]);

  /* =========================
     Load arrivalsPeople
  ========================= */
  useEffect(() => {
    if (!sid) return;
    const qA = query(collection(db, "seasons", sid, "arrivalsPeople"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(
      qA,
      (snap) => setArrivalsPeople(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar arrivalsPeople. Revisa permisos/conexión.");
      }
    );
    return () => unsub();
  }, [sid]);

  /* =========================
     Load mattresses
  ========================= */
  useEffect(() => {
    if (!sid) return;
    const qM = query(collection(db, "seasons", sid, "mattresses"), orderBy("updatedAt", "desc"));
    const unsub = onSnapshot(
      qM,
      (snap) => setMattresses(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar registros de colchonetas. Revisa permisos/conexión.");
      }
    );
    return () => unsub();
  }, [sid]);

  /* =========================
     Load trucks//people (all)
  ========================= */
  useEffect(() => {
    if (!sid) return;

    let unsubs = [];
    let alive = true;

    setTruckPeopleMap({});

    const allTruckIds = trucks.map((t) => String(t.truckId || t.id));

    allTruckIds.forEach((truckId) => {
      const colP = collection(db, "seasons", sid, "trucks", truckId, "people");
      const qP = query(colP, orderBy("createdAt", "desc"));

      const unsub = onSnapshot(
        qP,
        (snap) => {
          if (!alive) return;
          const list = snap.docs.map((d) => ({ id: d.id, ...d.data(), __truckId: truckId }));
          setTruckPeopleMap((prev) => ({ ...prev, [truckId]: list }));
        },
        (e) => console.error("No se pudo cargar people de truck", truckId, e)
      );

      unsubs.push(unsub);
    });

    return () => {
      alive = false;
      unsubs.forEach((u) => u && u());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sid, trucks]);

  /* =========================
     truck lookup
  ========================= */
  const truckById = useMemo(() => {
    const map = new Map();
    trucks.forEach((t) => map.set(String(t.truckId || t.id), t));
    return map;
  }, [trucks]);

  function truckDateISO(truckId) {
    const t = truckById.get(String(truckId));
    return toISODate(t?.arrivalDate) || toISODate(t?.scheduledDate) || "";
  }

  function truckOriginText(truckId) {
    const t = truckById.get(String(truckId));
    const o = t?.origin || {};
    return fmtOriginFromStateMunicipality(o.state, o.municipality);
  }

  /* =========================
     unify dataset (people)
  ========================= */
  const allPeople = useMemo(() => {
    const list = [];

    // PROPIA
    arrivalsPeople.forEach((p) => {
      const contractorId = p?.contractor?.contractorId || "SIN_CONTRATISTA";
      const contractorName =
        p?.contractor?.name || (contractorId === "SIN_CONTRATISTA" ? "SIN CONTRATISTA" : "");
      const originText = fmtOriginFromStateMunicipality(p?.state, p?.municipality);
      const dateISO = toISODate(p?.date) || toISODate(p?.createdAt) || "";

      list.push({
        source: "PROPIA",
        personId: p.id,
        truckId: "",
        dateISO,
        employeeCode: p.employeeCode || "",
        firstName: p.firstName || "",
        lastName: p.lastName || "",
        originText: originText || "-",
        contractorId,
        contractorName,
        roomLabel: p?.room?.label || "",
        __fullName: `${safeUpper(p.firstName)} ${safeUpper(p.lastName)}`.trim(),
      });
    });

    // CAMION
    Object.keys(truckPeopleMap).forEach((truckId) => {
      const people = truckPeopleMap[truckId] || [];
      people.forEach((p) => {
        const dateISO = truckDateISO(truckId) || toISODate(p?.createdAt) || "";
        const originLocal = fmtOriginFromStateMunicipality(p?.state, p?.municipality);
        const originText = originLocal && originLocal !== "-" ? originLocal : truckOriginText(truckId);

        list.push({
          source: "CAMION",
          personId: p.id,
          truckId,
          dateISO,
          employeeCode: p.employeeCode || "",
          firstName: p.firstName || "",
          lastName: p.lastName || "",
          originText: originText || "-",
          contractorId: p.contractorId || "SIN_CONTRATISTA",
          contractorName: p.contractorName || (p.contractorId ? "" : "SIN CONTRATISTA"),
          roomLabel: p?.room?.label || "",
          __fullName: `${safeUpper(p.firstName)} ${safeUpper(p.lastName)}`.trim(),
        });
      });
    });

    list.sort((a, b) => String(b.dateISO || "").localeCompare(String(a.dateISO || "")));
    return list;
  }, [arrivalsPeople, truckPeopleMap, truckById]);

  /* =========================
     mattresses map
  ========================= */
  const mattressById = useMemo(() => {
    const map = new Map();
    mattresses.forEach((m) => map.set(String(m.id), m));
    return map;
  }, [mattresses]);

  function getRec(p) {
    return mattressById.get(mattressDocIdFor(p)) || null;
  }

  /* =========================
     Options
  ========================= */
  const truckOptions = useMemo(() => {
    const ids = trucks.map((t) => String(t.truckId || t.id));
    return ["TODOS", ...ids];
  }, [trucks]);

  const contractorOptions = useMemo(() => {
    const set = new Set();
    allPeople.forEach((p) => {
      const id = String(p.contractorId || "").trim();
      if (id) set.add(id);
    });
    const arr = Array.from(set);
    arr.sort((a, b) => a.localeCompare(b));
    return ["TODOS", ...arr];
  }, [allPeople]);

  function inRange(iso) {
    if (!iso) return false;
    if (fromDate && iso < fromDate) return false;
    if (toDate && iso > toDate) return false;
    return true;
  }

  /* =========================
     Report rows
  ========================= */
  const reportRows = useMemo(() => {
    const s = safeUpper(search);

    const base = allPeople.filter((p) => {
      if (truckFilter !== "TODOS") {
        if (String(p.truckId || "") !== String(truckFilter)) return false;
      }

      if (contractorFilter !== "TODOS") {
        if (String(p.contractorId || "") !== String(contractorFilter)) return false;
      }

      if (fromDate || toDate) {
        if (!p.dateISO || !inRange(p.dateISO)) return false;
      }

      if (s) {
        const hay =
          safeUpper(p.truckId).includes(s) ||
          safeUpper(p.employeeCode).includes(s) ||
          safeUpper(p.__fullName).includes(s) ||
          safeUpper(p.contractorId).includes(s) ||
          safeUpper(p.contractorName).includes(s) ||
          safeUpper(p.roomLabel).includes(s);
        if (!hay) return false;
      }

      return true;
    });

    const typed = base.filter((p) => {
      const rec = getRec(p);
      const delivered = !!rec?.deliveredAt;
      const deposit = !!rec?.depositMarkedAt;
      const returned = !!rec?.returnedAt;
      const recovered = !!rec?.recoveredWithoutReturn;

      if (repType === "PENDIENTE_ENTREGA") return !delivered;
      if (repType === "ENTREGADAS") return delivered;
      if (repType === "DEPOSITO_MARCADO") return deposit;

      // ✅ “DEVUELTAS” incluye devueltas + recuperadas sin devolución
      if (repType === "DEVUELTAS") return returned || recovered;

      return true;
    });

    typed.sort((a, b) => String(b.dateISO || "").localeCompare(String(a.dateISO || "")));
    return typed;
  }, [allPeople, repType, search, truckFilter, contractorFilter, fromDate, toDate, mattressById]);

  /* =========================
     Export
  ========================= */
  function exportReportCSV() {
    const header = [
      "Temporada",
      "TipoReporte",
      "Fuente",
      "Camion",
      "Fecha",
      "Codigo",
      "Nombre",
      "Apellidos",
      "ContratistaId",
      "ContratistaNombre",
      "Origen",
      "Cuarto",
      "Entregada",
      "DepositoMarcado",
      "Devuelta",
      "RecuperadaSinDevolucion",
      "CondicionDev",
      "ReembolsoFinal",
    ];

    const rows = reportRows.map((p) => {
      const rec = getRec(p);
      return [
        sid,
        repType,
        p.source,
        p.truckId ? excelText(p.truckId) : "-",
        p.dateISO || "-",
        p.employeeCode || "",
        p.firstName || "",
        p.lastName || "",
        p.contractorId || "",
        p.contractorName || "",
        p.originText || "",
        p.roomLabel || "",
        rec?.deliveredAt ? "SI" : "NO",
        rec?.depositMarkedAt ? "SI" : "NO",
        rec?.returnedAt ? "SI" : "NO",
        rec?.recoveredWithoutReturn ? "SI" : "NO",
        rec?.condition || "",
        rec?.refundAmount != null ? String(rec.refundAmount) : "",
      ];
    });

    downloadCSV(`colchonetas_reportes_${repType}_${sid}`, [header, ...rows]);
  }

  const repLabel =
    repType === "PENDIENTE_ENTREGA"
      ? "Pendientes de entrega"
      : repType === "ENTREGADAS"
        ? "Colchonetas entregadas"
        : repType === "DEPOSITO_MARCADO"
          ? "Depósito marcado"
          : "Devueltas (incluye recuperadas)";

  return (
    <div className="space-y-4">
      <PageHeader
        title="Colchonetas — Reportes"
        subtitle={`Reportes y exportación (CSV) — Temporada: ${sid}`}
      />

      {err ? (
        <div
          className="card p-4 text-sm"
          style={{ borderColor: "rgba(220,38,38,.35)", background: "rgba(220,38,38,.06)" }}
        >
          <b style={{ color: "var(--danger)" }}>Error:</b> {err}
        </div>
      ) : null}

      <div className="card p-5">
        <div className="text-lg font-extrabold">Reportes</div>
        <div className="text-sm text-bay-text2 mt-1">
          Genera reportes por estatus y descárgalos en Excel (CSV). El camión se exporta como texto para que Excel no lo convierta en fecha.
          En “Devueltas” también se incluyen las <b>Recuperadas sin devolución</b>.
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <div>
            <div className="label">Tipo de reporte</div>
            <select className="input" value={repType} onChange={(e) => setRepType(e.target.value)}>
              <option value="PENDIENTE_ENTREGA">Pendientes de entrega</option>
              <option value="ENTREGADAS">Entregadas</option>
              <option value="DEPOSITO_MARCADO">Depósito marcado</option>
              <option value="DEVUELTAS">Devueltas (incluye recuperadas)</option>
            </select>
          </div>

          <div>
            <div className="label">Camión</div>
            <select className="input" value={truckFilter} onChange={(e) => setTruckFilter(e.target.value)}>
              {truckOptions.map((t) => (
                <option key={`trk-${t}`} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="label">Contratista</div>
            <select className="input" value={contractorFilter} onChange={(e) => setContractorFilter(e.target.value)}>
              {contractorOptions.map((c) => (
                <option key={`ctr-${c}`} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="label">Buscar (camión, código, nombre, contratista, cuarto)</div>
            <input
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ej: 2026-1-11, 12345, JUAN PEREZ, CTR-05, A-01..."
            />
          </div>

          <div>
            <div className="label">Desde</div>
            <input className="input" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </div>

          <div>
            <div className="label">Hasta</div>
            <input className="input" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </div>

          <div className="md:col-span-2 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="chip" style={{ fontWeight: 900 }}>
                {repLabel}: {reportRows.length}
              </span>
              <span className="chip">Temporada: {sid}</span>
            </div>

            <button type="button" className="btn-primary h-[44px] px-6" onClick={exportReportCSV}>
              Descargar Excel (CSV)
            </button>
          </div>

          <div className="md:col-span-4 text-xs text-bay-text2 -mt-1">
            Tip: Si filtras por fechas, se usa la fecha calculada del registro (camión: arrivalDate/scheduledDate; propia: date/createdAt).
          </div>
        </div>
      </div>

      <div className="card p-5">
        <div className="text-sm text-bay-text2 mb-3">
          Fuentes: <code>{`seasons/${sid}/arrivalsPeople`}</code> + <code>{`seasons/${sid}/trucks/*/people`}</code> +{" "}
          <code>{`seasons/${sid}/mattresses`}</code>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2 pr-3">Fuente</th>
                <th className="py-2 pr-3">Camión</th>
                <th className="py-2 pr-3">Fecha</th>
                <th className="py-2 pr-3">Código</th>
                <th className="py-2 pr-3">Nombre</th>
                <th className="py-2 pr-3">Apellidos</th>
                <th className="py-2 pr-3">Contratista</th>
                <th className="py-2 pr-3">Origen</th>
                <th className="py-2 pr-3">Cuarto</th>
                <th className="py-2 pr-3">Estatus</th>
              </tr>
            </thead>

            <tbody>
              {reportRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-4 text-bay-text2">
                    No hay resultados con esos filtros.
                  </td>
                </tr>
              ) : (
                reportRows.map((p, idx) => {
                  const rec = getRec(p);
                  const delivered = !!rec?.deliveredAt;
                  const deposit = !!rec?.depositMarkedAt;
                  const returned = !!rec?.returnedAt;
                  const recovered = !!rec?.recoveredWithoutReturn;

                  const status = recovered
                    ? "RECUPERADA (sin devolución) — Reembolso: $0"
                    : returned
                      ? `DEVUELTA (${rec?.condition || "-"}) — Reembolso: $${rec?.refundAmount ?? 0}`
                      : delivered
                        ? "ENTREGADA — Pendiente devolución"
                        : "PENDIENTE ENTREGA";

                  return (
                    <tr
                      key={`rep-${p.source}-${p.truckId || "NA"}-${p.personId}-${idx}`}
                      className="border-t"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <td className="py-3 pr-3 align-middle">
                        <span className="chip" style={{ fontWeight: 900 }}>
                          {p.source}
                        </span>
                      </td>

                      <td className="py-3 pr-3 align-middle">
                        {p.truckId ? <span className="chip">{p.truckId}</span> : <span className="text-bay-text2">-</span>}
                      </td>

                      <td className="py-3 pr-3 align-middle">{p.dateISO || "-"}</td>
                      <td className="py-3 pr-3 align-middle">{p.employeeCode || "-"}</td>
                      <td className="py-3 pr-3 align-middle font-semibold">{p.firstName || "-"}</td>
                      <td className="py-3 pr-3 align-middle">{p.lastName || "-"}</td>

                      <td className="py-3 pr-3 align-middle">
                        <span className="chip" style={{ fontWeight: 800 }}>
                          {p.contractorId || "-"}
                          {p.contractorName ? ` — ${p.contractorName}` : ""}
                        </span>
                      </td>

                      <td className="py-3 pr-3 align-middle">{p.originText || "-"}</td>

                      <td className="py-3 pr-3 align-middle">
                        <span
                          className="chip"
                          style={{
                            fontWeight: 900,
                            borderColor: "rgba(37,99,235,.25)",
                            background: "rgba(37,99,235,.06)",
                          }}
                        >
                          {p.roomLabel || "-"}
                        </span>
                      </td>

                      <td className="py-3 pr-3 align-middle">
                        <div className="text-xs">
                          <div style={{ fontWeight: 900 }}>{status}</div>
                          <div className="text-bay-text2 mt-1">
                            Entrega: {delivered ? "SI" : "NO"} · Depósito: {deposit ? "SI" : "NO"} · Devuelta: {returned ? "SI" : "NO"} · Recuperada: {recovered ? "SI" : "NO"}
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
