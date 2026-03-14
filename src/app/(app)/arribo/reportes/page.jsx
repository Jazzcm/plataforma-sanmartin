"use client";

import React, { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, query, orderBy } from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useSeason } from "@/src/contexts/SeasonContext";

function toISODate(v) {
  // v: "YYYY-MM-DD" | Date | Timestamp | null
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
  if (typeof v?.toDate === "function") {
    return toISODate(v.toDate());
  }
  return "";
}

function fmtOriginFromStateMunicipality(state, municipality) {
  const s = String(state || "").trim().toUpperCase();
  const m = String(municipality || "").trim().toUpperCase();
  if (!s && !m) return "-";
  if (s && m) return `${s}, ${m}`;
  return s || m;
}

function safeUpper(v) {
  return String(v || "").trim().toUpperCase();
}

/**
 * Fuerza a Excel a tratar el valor como TEXTO al abrir CSV.
 * Excel suele convertir "2026-1-11" o "04/01/2026" a fecha automáticamente.
 * Con ="" lo mantiene como texto.
 */
function excelForceText(v) {
  const s = String(v ?? "");
  if (!s || s.trim() === "-" || s.trim() === "") return s; // no tocar placeholders
  return `="${s}"`;
}

function csvEscape(v) {
  const s = String(v ?? "");
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadCSV(filename, rows) {
  // rows: array of array (cells)
  const bom = "\uFEFF"; // Excel-friendly UTF-8 BOM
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

/* =========================
   Mini gráficas SVG (sin libs)
========================= */

function BarChart({ title, items, height = 140 }) {
  // items: [{ label, value }]
  const max = Math.max(1, ...items.map((x) => Number(x.value) || 0));
  const w = 520;
  const padL = 160;
  const padR = 18;
  const padT = 22;
  const padB = 18;
  const innerW = w - padL - padR;
  const innerH = height - padT - padB;
  const rowH = items.length ? innerH / items.length : innerH;

  return (
    <div className="card p-5">
      <div className="text-sm font-extrabold">{title}</div>
      <div className="mt-3 overflow-x-auto">
        <svg width={w} height={height} role="img" aria-label={title}>
          {items.map((it, i) => {
            const v = Number(it.value) || 0;
            const bw = (v / max) * innerW;
            const y = padT + i * rowH + 6;
            return (
              <g key={`bar-${it.label}-${i}`}>
                <text x={8} y={y + 12} fontSize="12" fill="currentColor">
                  {it.label}
                </text>
                <rect x={padL} y={y} width={bw} height={14} rx={7} />
                <text x={padL + bw + 8} y={y + 12} fontSize="12" fill="currentColor">
                  {v}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="text-xs text-bay-text2 mt-2">Top basado en el resultado filtrado.</div>
    </div>
  );
}

function LineChart({ title, points, height = 160 }) {
  // points: [{ label, value }] label = "YYYY-MM-DD"
  const max = Math.max(1, ...points.map((p) => Number(p.value) || 0));
  const w = 680;
  const padL = 40;
  const padR = 18;
  const padT = 22;
  const padB = 32;
  const innerW = w - padL - padR;
  const innerH = height - padT - padB;

  const xs = points.map((_, i) =>
    points.length === 1 ? padL : padL + (i * innerW) / (points.length - 1)
  );
  const ys = points.map(
    (p) => padT + innerH - ((Number(p.value) || 0) / max) * innerH
  );

  const d = points
    .map((_, i) => `${i === 0 ? "M" : "L"} ${xs[i].toFixed(2)} ${ys[i].toFixed(2)}`)
    .join(" ");

  return (
    <div className="card p-5">
      <div className="text-sm font-extrabold">{title}</div>
      <div className="mt-3 overflow-x-auto">
        <svg width={w} height={height} role="img" aria-label={title}>
          {/* eje */}
          <line
            x1={padL}
            y1={padT + innerH}
            x2={padL + innerW}
            y2={padT + innerH}
            stroke="currentColor"
            opacity="0.2"
          />
          <line
            x1={padL}
            y1={padT}
            x2={padL}
            y2={padT + innerH}
            stroke="currentColor"
            opacity="0.2"
          />

          {/* línea */}
          <path d={d} fill="none" stroke="currentColor" strokeWidth="2" />

          {/* puntos */}
          {points.map((p, i) => (
            <g key={`pt-${p.label}-${i}`}>
              <circle cx={xs[i]} cy={ys[i]} r="3" />
            </g>
          ))}

          {/* labels (cada 3) */}
          {points.map((p, i) => {
            if (points.length > 10 && i % 3 !== 0 && i !== points.length - 1) return null;
            return (
              <text
                key={`xl-${p.label}-${i}`}
                x={xs[i] - 18}
                y={padT + innerH + 22}
                fontSize="10"
                fill="currentColor"
                opacity="0.75"
              >
                {p.label.slice(5)}
              </text>
            );
          })}

          {/* max */}
          <text x={8} y={padT + 10} fontSize="10" fill="currentColor" opacity="0.75">
            max {max}
          </text>
        </svg>
      </div>
      <div className="text-xs text-bay-text2 mt-2">
        Llegadas por día con base en la fecha calculada del registro.
      </div>
    </div>
  );
}

/* =========================
   Página
========================= */

export default function ArriboReportesPage() {
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";

  const [err, setErr] = useState("");

  // trucks (para filtros y para “fecha/origen”)
  const [trucks, setTrucks] = useState([]);

  // arrivalsPeople
  const [arrivalsPeople, setArrivalsPeople] = useState([]);

  // truck people: map truckId -> array people
  const [truckPeopleMap, setTruckPeopleMap] = useState({}); // { [truckId]: [people...] }

  // ======= filtros UI =======
  const [search, setSearch] = useState("");
  const [truckFilter, setTruckFilter] = useState("TODOS");
  const [contractorFilter, setContractorFilter] = useState("TODOS");
  const [originFilter, setOriginFilter] = useState("TODOS");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  // =========================
  // Cargar trucks
  // =========================
  useEffect(() => {
    if (!sid) return;
    const qTr = query(collection(db, "seasons", sid, "trucks"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(
      qTr,
      (snap) => {
        setTrucks(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar camiones. Revisa permisos/conexión.");
      }
    );
    return () => unsub();
  }, [sid]);

  // =========================
  // Cargar arrivalsPeople
  // =========================
  useEffect(() => {
    if (!sid) return;
    const qA = query(collection(db, "seasons", sid, "arrivalsPeople"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(
      qA,
      (snap) => {
        setArrivalsPeople(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar arrivalsPeople. Revisa permisos/conexión.");
      }
    );
    return () => unsub();
  }, [sid]);

  // =========================
  // Cargar trucks/*/people (todos los camiones)
  // =========================
  useEffect(() => {
    if (!sid) return;

    let unsubs = [];
    let alive = true;

    // reset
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

  // =========================
  // Helpers: truck lookup
  // =========================
  const truckById = useMemo(() => {
    const map = new Map();
    trucks.forEach((t) => {
      const id = String(t.truckId || t.id);
      map.set(id, t);
    });
    return map;
  }, [trucks]);

  function truckDateISO(truckId) {
    const t = truckById.get(String(truckId));
    // preferimos arrivalDate; si no hay, scheduledDate
    return toISODate(t?.arrivalDate) || toISODate(t?.scheduledDate) || "";
  }

  function truckOriginText(truckId) {
    const t = truckById.get(String(truckId));
    const origin = t?.origin || {};
    return fmtOriginFromStateMunicipality(origin.state, origin.municipality);
  }

  // =========================
  // Unificar dataset
  // =========================
  const allPeople = useMemo(() => {
    const list = [];

    // arrivalsPeople
    arrivalsPeople.forEach((p) => {
      const contractorId = p?.contractor?.contractorId || "";
      const contractorName = p?.contractor?.name || "";
      const originText = fmtOriginFromStateMunicipality(p?.state, p?.municipality);
      const dateISO = toISODate(p?.date) || toISODate(p?.createdAt) || "";

      list.push({
        source: "SOLO",
        personId: p.id,
        truckId: "",
        dateISO,
        employeeCode: p.employeeCode || "",
        firstName: p.firstName || "",
        lastName: p.lastName || "",
        gender: p.gender || "",
        birthDate: p.birthDate || "",
        state: safeUpper(p?.state || ""),
        municipality: safeUpper(p?.municipality || ""),
        originText: originText === "-" ? fmtOriginFromStateMunicipality(p?.state, p?.municipality) : originText,
        contractorId: contractorId || "SIN_CONTRATISTA",
        contractorName,
        roomLabel: p?.room?.label || "",
      });
    });

    // truck people
    Object.keys(truckPeopleMap).forEach((truckId) => {
      const people = truckPeopleMap[truckId] || [];
      people.forEach((p) => {
        const dateISO = truckDateISO(truckId) || toISODate(p?.createdAt) || "";
        const originText = fmtOriginFromStateMunicipality(p?.state, p?.municipality) || truckOriginText(truckId);

        list.push({
          source: "CAMION",
          personId: p.id,
          truckId,
          dateISO,
          employeeCode: p.employeeCode || "",
          firstName: p.firstName || "",
          lastName: p.lastName || "",
          gender: p.gender || "",
          birthDate: p.birthDate || "",
          state: safeUpper(p?.state || ""),
          municipality: safeUpper(p?.municipality || ""),
          originText: originText === "-" ? truckOriginText(truckId) : originText,
          contractorId: p.contractorId || "",
          contractorName: p.contractorName || "",
          roomLabel: p?.room?.label || "",
        });
      });
    });

    // ordenar por fecha desc
    list.sort((a, b) => String(b.dateISO || "").localeCompare(String(a.dateISO || "")));
    return list;
  }, [arrivalsPeople, truckPeopleMap, truckById]);

  // =========================
  // Opciones filtros
  // =========================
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

  const originOptions = useMemo(() => {
    const set = new Set();
    allPeople.forEach((p) => {
      const o = String(p.originText || "").trim();
      if (o && o !== "-") set.add(o);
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

  // =========================
  // Aplicar filtros
  // =========================
  const filtered = useMemo(() => {
    const s = safeUpper(search);
    return allPeople.filter((p) => {
      if (truckFilter !== "TODOS") {
        if (String(p.truckId || "") !== String(truckFilter)) return false;
      }
      if (contractorFilter !== "TODOS") {
        if (String(p.contractorId || "") !== String(contractorFilter)) return false;
      }
      if (originFilter !== "TODOS") {
        if (String(p.originText || "") !== String(originFilter)) return false;
      }
      if (fromDate || toDate) {
        if (!p.dateISO || !inRange(p.dateISO)) return false;
      }
      if (s) {
        const hay =
          safeUpper(p.employeeCode).includes(s) ||
          safeUpper(p.firstName).includes(s) ||
          safeUpper(p.lastName).includes(s) ||
          safeUpper(p.originText).includes(s) ||
          safeUpper(p.contractorId).includes(s) ||
          safeUpper(p.contractorName).includes(s) ||
          safeUpper(p.truckId).includes(s);
        if (!hay) return false;
      }
      return true;
    });
  }, [allPeople, truckFilter, contractorFilter, originFilter, fromDate, toDate, search]);

  // =========================
  // Indicadores y gráficas
  // =========================
  const indicadores = useMemo(() => {
    const total = filtered.length;
    let h = 0,
      m = 0;
    filtered.forEach((p) => {
      const g = safeUpper(p.gender);
      if (g === "H") h++;
      else if (g === "M") m++;
    });
    return { total, h, m };
  }, [filtered]);

  const topContractors = useMemo(() => {
    const map = new Map();
    filtered.forEach((p) => {
      const id = String(p.contractorId || "SIN_CONTRATISTA");
      map.set(id, (map.get(id) || 0) + 1);
    });
    const arr = Array.from(map.entries()).map(([label, value]) => ({ label, value }));
    arr.sort((a, b) => b.value - a.value);
    return arr.slice(0, 6);
  }, [filtered]);

  const topOrigins = useMemo(() => {
    const map = new Map();
    filtered.forEach((p) => {
      const o = String(p.originText || "-");
      const state = o.includes(",") ? o.split(",")[0].trim() : o.trim();
      if (!state || state === "-") return;
      map.set(state, (map.get(state) || 0) + 1);
    });
    const arr = Array.from(map.entries()).map(([label, value]) => ({ label, value }));
    arr.sort((a, b) => b.value - a.value);
    return arr.slice(0, 6);
  }, [filtered]);

  const last14DaysSeries = useMemo(() => {
    const today = new Date();
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const iso = toISODate(d);
      days.push(iso);
    }
    const map = new Map(days.map((d) => [d, 0]));
    filtered.forEach((p) => {
      const iso = p.dateISO;
      if (map.has(iso)) map.set(iso, map.get(iso) + 1);
    });
    return days.map((d) => ({ label: d, value: map.get(d) || 0 }));
  }, [filtered]);

  // =========================
  // Export (CSV compatible con Excel)
  // =========================
  function exportExcelCSV() {
    const header = [
      "Fuente",
      "Camion",
      "Fecha",
      "Codigo",
      "Nombre",
      "Apellidos",
      "Genero",
      "Nacimiento",
      "Origen",
      "ContratistaId",
      "ContratistaNombre",
      "Cuarto",
    ];

    const rows = filtered.map((p) => [
      p.source,
      // ✅ Camion como TEXTO en Excel (evita que lo convierta a fecha)
      p.truckId ? excelForceText(p.truckId) : "-",
      p.dateISO || "-",
      p.employeeCode || "",
      p.firstName || "",
      p.lastName || "",
      p.gender || "",
      p.birthDate || "",
      p.originText || "",
      p.contractorId || "",
      p.contractorName || "",
      p.roomLabel || "",
    ]);

    downloadCSV(`arribo_reportes_${sid}`, [header, ...rows]);
  }

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="text-lg font-extrabold">Reportes</div>
        <div className="text-sm text-bay-text2 mt-1">
          Buscador global de llegadas (camiones + por cuenta propia) + exportación.
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <div className="md:col-span-2">
            <div className="label">Buscar (nombre, código, origen, contratista, camión)</div>
            <input
              className="input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ej: PEDRO, 12345, OAXACA, 2026-1-11..."
            />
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

          <div className="md:col-span-2">
            <div className="label">Origen (estado/municipio)</div>
            <select className="input" value={originFilter} onChange={(e) => setOriginFilter(e.target.value)}>
              {originOptions.map((o) => (
                <option key={`org-${o}`} value={o}>
                  {o}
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

          <div className="md:col-span-4 flex items-center justify-between gap-3 flex-wrap mt-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="chip" style={{ fontWeight: 900 }}>
                Resultados: {filtered.length}
              </span>
              <span className="chip">H: {indicadores.h}</span>
              <span className="chip">M: {indicadores.m}</span>
              <span className="chip" style={{ fontWeight: 900 }}>
                Total: {indicadores.total}
              </span>
            </div>

            <button type="button" className="btn-primary h-[44px] px-6" onClick={exportExcelCSV}>
              Exportar Excel (CSV)
            </button>
          </div>

          <div className="md:col-span-4 text-xs text-bay-text2 -mt-1">
            Nota: Se exporta como CSV (Excel lo abre directo). Incluye ambas fuentes: CAMION y SOLO.
          </div>
        </div>
      </div>

      {err ? (
        <div
          className="card p-4 text-sm"
          style={{ borderColor: "rgba(220,38,38,.35)", background: "rgba(220,38,38,.06)" }}
        >
          <b style={{ color: "var(--danger)" }}>Error:</b> {err}
        </div>
      ) : null}

      {/* Tabla */}
      <div className="card p-5">
        <div className="text-sm text-bay-text2 mb-3">
          Rutas: <code>{`seasons/${sid}/arrivalsPeople`}</code> + <code>{`seasons/${sid}/trucks/*/people`}</code>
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
                <th className="py-2 pr-3">Género</th>
                <th className="py-2 pr-3">Origen</th>
                <th className="py-2 pr-3">Contratista</th>
                <th className="py-2 pr-3">Cuarto</th>
              </tr>
            </thead>

            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-4 text-bay-text2">
                    No hay resultados con esos filtros.
                  </td>
                </tr>
              ) : (
                filtered.map((p, idx) => (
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
                      <span className="chip">{p.gender || "-"}</span>
                    </td>

                    <td className="py-3 pr-3 align-middle">{p.originText || "-"}</td>

                    <td className="py-3 pr-3 align-middle">
                      <span className="chip" style={{ fontWeight: 800 }}>
                        {p.contractorId || "-"}
                        {p.contractorName ? ` — ${p.contractorName}` : ""}
                      </span>
                    </td>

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
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Gráficas / indicadores */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <BarChart title="Top contratistas (personas)" items={topContractors} />
        <BarChart title="Top estados de origen (personas)" items={topOrigins} />
        <div className="lg:col-span-2">
          <LineChart title="Llegadas por día (últimos 14 días)" points={last14DaysSeries} />
        </div>
      </div>
    </div>
  );
}
