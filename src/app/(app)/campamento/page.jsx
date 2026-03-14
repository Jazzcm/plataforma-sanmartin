"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSeason } from "@/src/contexts/SeasonContext";
import { db } from "@/src/lib/firebase";
import { collection, onSnapshot, query, orderBy } from "firebase/firestore";
import { computeCampStats } from "@/src/lib/campamento";
import { downloadExcel } from "@/src/lib/exportExcel";

function Chip({ color = "bg-bay-border", text = "" }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-1 text-xs font-semibold ${color}`}>
      {text}
    </span>
  );
}

function StatCard({ title, value, sub }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-bay-text2">{title}</div>
      <div className="text-2xl font-extrabold tracking-tight">{value}</div>
      {sub ? <div className="text-xs text-bay-text2 mt-1">{sub}</div> : null}
    </div>
  );
}

export default function CampamentoPage() {
  const { seasonId } = useSeason();
  const searchParams = useSearchParams();
  const tab = (searchParams.get("tab") || "ocupacion").toLowerCase();

  const [busy, setBusy] = useState(false);
  const [rooms, setRooms] = useState([]);
  const [occupancy, setOccupancy] = useState([]);
  const [bajas, setBajas] = useState([]);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!seasonId) return;

    setBusy(true);
    setErr("");

    const roomsRef = collection(db, "seasons", seasonId, "campRooms");
    const occupancyRef = collection(db, "seasons", seasonId, "campOccupancy");
    const bajasRef = collection(db, "seasons", seasonId, "bajas");

    const qRooms = query(roomsRef, orderBy("label", "asc"));
    const qOccupancy = query(occupancyRef, orderBy("roomId", "asc"));
    const qBajas = query(bajasRef, orderBy("exitDate", "desc"));

    let roomsLoaded = false;
    let occupancyLoaded = false;
    let bajasLoaded = false;

    const checkDone = () => {
      if (roomsLoaded && occupancyLoaded && bajasLoaded) setBusy(false);
    };

    const stopRooms = onSnapshot(
      qRooms,
      (snap) => {
        setRooms(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        roomsLoaded = true;
        checkDone();
      },
      () => {
        setErr("No se pudieron cargar los dormitorios del campamento.");
        roomsLoaded = true;
        checkDone();
      }
    );

    const stopOccupancy = onSnapshot(
      qOccupancy,
      (snap) => {
        setOccupancy(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        occupancyLoaded = true;
        checkDone();
      },
      () => {
        setErr("No se pudo cargar la ocupación actual del campamento.");
        occupancyLoaded = true;
        checkDone();
      }
    );

    const stopBajas = onSnapshot(
      qBajas,
      (snap) => {
        setBajas(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        bajasLoaded = true;
        checkDone();
      },
      () => {
        setErr("No se pudieron cargar las bajas del campamento.");
        bajasLoaded = true;
        checkDone();
      }
    );

    return () => {
      stopRooms();
      stopOccupancy();
      stopBajas();
    };
  }, [seasonId]);

  const bajasSet = useMemo(() => {
    const s = new Set();
    for (const b of bajas) {
      const employeeId = String(b.employeeId || "").trim();
      if (employeeId) s.add(employeeId);
    }
    return s;
  }, [bajas]);

  const activeOccupancy = useMemo(() => {
    return occupancy.filter((o) => {
      const employeeId = String(o.employeeId || "").trim();
      return employeeId && !bajasSet.has(employeeId);
    });
  }, [occupancy, bajasSet]);

  const stats = useMemo(() => computeCampStats(rooms, activeOccupancy), [rooms, activeOccupancy]);

  function onDownloadExcel() {
    const file = `Campamento_${seasonId}.xlsx`;

    const sheetSummary = [
      {
        Temporada: seasonId,
        "Cuartos totales": stats.summary.roomsTotal,
        "Capacidad total": stats.summary.capacityTotal,
        "Ocupados H": stats.summary.occupiedMen,
        "Ocupados M": stats.summary.occupiedWomen,
        "Ocupados Total": stats.summary.occupiedTotal,
        Disponibles: stats.summary.availableTotal,
        "% Ocupación": stats.summary.occupancyPct,
        "Cuartos llenos": stats.summary.fullRooms,
        "Cuartos vacíos": stats.summary.emptyRooms,
        "Cuartos sobreocupados": stats.summary.overCapacityRooms,
        "Bajas registradas": bajas.length,
      },
    ];

    const sheetCuarterias = stats.quarters.map((q) => ({
      Cuartería: q.quarter,
      "Cuartos totales": q.roomsCount,
      Capacidad: q.capacity,
      "Ocupados H": q.occupiedMen,
      "Ocupados M": q.occupiedWomen,
      "Ocupados Total": q.occupiedTotal,
      Disponibles: q.available,
      "% Ocupación": q.occupancyPct,
      "Cuartos llenos": q.fullRooms,
      "Cuartos vacíos": q.emptyRooms,
      "Sobreocupados": q.overCapacityRooms,
    }));

    const sheetDormitorios = stats.rooms.map((r) => ({
      Dormitorio: r.label || r.roomId || r.id,
      Cuartería: r.quarter || "",
      Tipo: r.type || "",
      "Género permitido": r.allowedGender || r.sex || "",
      Capacidad: r.capacityPersons || 0,
      "Ocupados H": r.occupiedMen || 0,
      "Ocupados M": r.occupiedWomen || 0,
      "Ocupados Total": r.occupiedTotal || 0,
      Disponibles: r.availableTotal || 0,
      "% Ocupación": r.occupancyPct || 0,
      "Lleno": r.isFull ? "SI" : "NO",
      "Vacío": r.isEmpty ? "SI" : "NO",
      "Sobreocupado": r.isOverCapacity ? "SI" : "NO",
      "Camas faltantes": r.missingBeds || 0,
      Estado: r.status || "ACTIVO",
    }));

    const sheetOcupacion = stats.occupancyRows.map((o) => ({
      employeeId: o.employeeId || "",
      Nombre: o.fullName || "",
      Contratista: o.contractorName || "",
      Cuarto: o.roomId || "",
      Cama: o.bed ?? "",
      Sexo: o.gender || "",
      Estado: o.status || "ASIGNADO",
    }));

    const sheetBajas = bajas.map((b) => ({
      employeeId: b.employeeId || "",
      fullName: b.fullName || "",
      contractorName: b.contractorName || "",
      exitDate: b.exitDate || "",
      motivo: b.motivo || "",
      exitType: b.exitType || "",
    }));

    downloadExcel({
      filename: file,
      sheets: [
        { name: "Resumen", rows: sheetSummary },
        { name: "Cuarterias", rows: sheetCuarterias },
        { name: "Dormitorios", rows: sheetDormitorios },
        { name: "Ocupacion_Activa", rows: sheetOcupacion },
        { name: "Bajas", rows: sheetBajas },
      ],
    });
  }

  return (
    <div className="space-y-4">
      <div className="card p-5 flex items-start justify-between gap-4">
        <div>
          <div className="text-2xl font-extrabold tracking-tight">Campamento</div>
          <div className="text-sm text-bay-text2">
            Ocupación por cuartería y dormitorio — Temporada: <b>{seasonId}</b>
          </div>
          <div className="text-xs text-bay-text2 mt-1">
            Fuente: <code>campRooms</code> + <code>campOccupancy</code> + <code>bajas</code> en tiempo real
          </div>
        </div>

        <button
          onClick={onDownloadExcel}
          className="btn-success"
          disabled={busy}
          title="Descargar reporte en Excel"
        >
          Descargar Excel
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 xl:grid-cols-8 gap-3">
        <StatCard title="Cuartos" value={stats.summary.roomsTotal} />
        <StatCard title="Capacidad total" value={stats.summary.capacityTotal} />
        <StatCard
          title="Ocupación total"
          value={stats.summary.occupiedTotal}
          sub={`H: ${stats.summary.occupiedMen} • M: ${stats.summary.occupiedWomen}`}
        />
        <StatCard title="Disponibles" value={stats.summary.availableTotal} />
        <StatCard title="% Ocupación" value={`${stats.summary.occupancyPct}%`} />
        <StatCard title="Cuartos llenos" value={stats.summary.fullRooms} />
        <StatCard title="Cuartos vacíos" value={stats.summary.emptyRooms} />
        <StatCard title="Sobreocupados" value={stats.summary.overCapacityRooms} />
      </div>

      {err ? (
        <div className="rounded-xl border border-action-danger/30 bg-action-danger/10 p-4 text-sm text-action-danger">
          {err}
        </div>
      ) : null}

      {busy ? (
        <div className="card p-5 text-sm text-bay-text2">Cargando campamento…</div>
      ) : null}

      {!busy && tab === "ocupacion" ? (
        <>
          <div className="card p-5">
            <div className="text-lg font-bold">Ocupación general</div>
            <div className="text-sm text-bay-text2 mt-1">
              Resumen por cuartería calculado automáticamente
            </div>

            <div className="mt-4 overflow-auto">
              <table className="table w-full">
                <thead>
                  <tr>
                    <th>Cuartería</th>
                    <th>Cuartos</th>
                    <th>Capacidad</th>
                    <th>Ocupados H</th>
                    <th>Ocupados M</th>
                    <th>Ocupados</th>
                    <th>Disponibles</th>
                    <th>%</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.quarters.map((q) => (
                    <tr key={q.quarter} className="hover:bg-bay-bg2">
                      <td className="font-semibold">{q.quarter}</td>
                      <td>{q.roomsCount}</td>
                      <td>{q.capacity}</td>
                      <td>{q.occupiedMen}</td>
                      <td>{q.occupiedWomen}</td>
                      <td>{q.occupiedTotal}</td>
                      <td className="font-bold">{q.available}</td>
                      <td>{q.occupancyPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card p-5">
            <div className="text-lg font-bold">Ocupación activa por persona</div>
            <div className="text-sm text-bay-text2 mt-1">
              Personas actualmente asignadas a un cuarto y sin baja registrada
            </div>

            <div className="mt-4 overflow-auto">
              <table className="table w-full">
                <thead>
                  <tr>
                    <th>employeeId</th>
                    <th>Nombre</th>
                    <th>Contratista</th>
                    <th>Cuarto</th>
                    <th>Cama</th>
                    <th>Sexo</th>
                    <th>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.occupancyRows.map((o, idx) => (
                    <tr key={`${o.employeeId || "row"}_${idx}`} className="hover:bg-bay-bg2">
                      <td className="font-mono">{o.employeeId || "-"}</td>
                      <td>{o.fullName || "-"}</td>
                      <td>{o.contractorName || "-"}</td>
                      <td>{o.roomId || "-"}</td>
                      <td>{o.bed ?? "-"}</td>
                      <td>{o.gender || "-"}</td>
                      <td>{o.status || "ASIGNADO"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}

      {!busy && tab === "cuarterias" ? (
        <div className="card p-5">
          <div className="text-lg font-bold">Cuarterías (A–G)</div>
          <div className="text-sm text-bay-text2 mt-1">
            Resumen por cuartería con ocupación y disponibles
          </div>

          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
            {stats.quarters.map((q) => (
              <div key={q.quarter} className="card p-4">
                <div className="flex items-center justify-between">
                  <div className="text-xl font-extrabold">{q.quarter}</div>
                  <Chip
                    color={
                      q.available > 0
                        ? "bg-action-success/10 text-action-success"
                        : "bg-action-danger/10 text-action-danger"
                    }
                    text={q.available > 0 ? `Disponibles: ${q.available}` : "Sin cupo"}
                  />
                </div>

                <div className="text-sm text-bay-text2 mt-2">
                  Cuartos: <b>{q.roomsCount}</b> • Capacidad: <b>{q.capacity}</b> • Ocupados: <b>{q.occupiedTotal}</b>
                </div>
                <div className="text-sm text-bay-text2 mt-1">
                  H {q.occupiedMen} / M {q.occupiedWomen} • {q.occupancyPct}% ocupación
                </div>
                <div className="text-sm text-bay-text2 mt-1">
                  Llenos: <b>{q.fullRooms}</b> • Vacíos: <b>{q.emptyRooms}</b> • Sobreocupados: <b>{q.overCapacityRooms}</b>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {!busy && tab === "dormitorios" ? (
        <div className="card p-5">
          <div className="text-lg font-bold">Dormitorios</div>
          <div className="text-sm text-bay-text2 mt-1">
            Detalle por dormitorio
          </div>

          <div className="mt-4 overflow-auto">
            <table className="table w-full">
              <thead>
                <tr>
                  <th>Dormitorio</th>
                  <th>Cuartería</th>
                  <th>Tipo</th>
                  <th>Género</th>
                  <th>Capacidad</th>
                  <th>H</th>
                  <th>M</th>
                  <th>Total</th>
                  <th>Disponibles</th>
                  <th>%</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {stats.rooms.map((r) => (
                  <tr key={r.id} className="hover:bg-bay-bg2">
                    <td className="font-semibold">{r.label || r.roomId || r.id}</td>
                    <td>{r.quarter || "-"}</td>
                    <td>{r.type || "-"}</td>
                    <td>{r.allowedGender || r.sex || "-"}</td>
                    <td>{r.capacityPersons || 0}</td>
                    <td>{r.occupiedMen || 0}</td>
                    <td>{r.occupiedWomen || 0}</td>
                    <td>{r.occupiedTotal || 0}</td>
                    <td className="font-bold">{r.availableTotal || 0}</td>
                    <td>{r.occupancyPct || 0}%</td>
                    <td>
                      {r.isOverCapacity ? (
                        <Chip color="bg-action-danger/10 text-action-danger" text="Sobreocupado" />
                      ) : r.isFull ? (
                        <Chip color="bg-bay-bg2 text-bay-text" text="Lleno" />
                      ) : r.isEmpty ? (
                        <Chip color="bg-bay-bg2 text-bay-text2" text="Vacío" />
                      ) : (
                        <Chip color="bg-action-success/10 text-action-success" text="Disponible" />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {!busy && tab === "reportes" ? (
        <div className="card p-5">
          <div className="text-lg font-bold">Reportes</div>
          <div className="text-sm text-bay-text2 mt-1">
            Exporta resumen, cuarterías, dormitorios, ocupación activa y bajas.
          </div>

          <div className="mt-4">
            <button className="btn-success" onClick={onDownloadExcel}>
              Descargar Excel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}