"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSeason } from "@/src/contexts/SeasonContext";
import { useAuth } from "@/src/contexts/AuthContext";
import { db } from "@/src/lib/firebase";
import {
  collection,
  collectionGroup,
  onSnapshot,
  query,
  orderBy,
} from "firebase/firestore";
import { computeCampStats } from "@/src/lib/campamento";
import { downloadExcel } from "@/src/lib/exportExcel";
import {
  createSeason,
  isValidSeasonId,
  normalizeSeasonId,
} from "@/src/lib/seasonsAdmin";

function StatCard({ title, value, sub }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-bay-text2">{title}</div>
      <div className="text-2xl font-extrabold tracking-tight">{value}</div>
      {sub ? <div className="text-xs text-bay-text2 mt-1">{sub}</div> : null}
    </div>
  );
}

function SectionCard({ title, subtitle, children }) {
  return (
    <div className="card p-5">
      <div className="text-lg font-bold">{title}</div>
      {subtitle ? <div className="text-sm text-bay-text2 mt-1">{subtitle}</div> : null}
      <div className="mt-4">{children}</div>
    </div>
  );
}

function ModuleKPI({ module, metrics = [] }) {
  return (
    <div className="card p-4">
      <div className="font-bold text-base">{module}</div>
      <div className="mt-3 space-y-2">
        {metrics.map((m) => (
          <div key={`${module}-${m.label}`} className="flex items-center justify-between gap-3">
            <div className="text-sm text-bay-text2">{m.label}</div>
            <div className="font-extrabold text-right">{m.value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ReportCard({ title, subtitle, onOpen }) {
  return (
    <div className="card p-4">
      <div className="font-bold">{title}</div>
      <div className="text-sm text-bay-text2 mt-1">{subtitle}</div>
      <div className="mt-4">
        <button className="btn-primary h-[42px] px-4" onClick={onOpen}>
          Abrir reporte
        </button>
      </div>
    </div>
  );
}

function U(v) {
  return String(v || "").trim().toUpperCase();
}

export default function InicioPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { seasonId } = useSeason();
  const { user, profile, role, active } = useAuth();

  const tab = (searchParams.get("tab") || "indicadores").toLowerCase();

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const [campRooms, setCampRooms] = useState([]);
  const [campOccupancy, setCampOccupancy] = useState([]);
  const [bajas, setBajas] = useState([]);

  const [arrivalsPeople, setArrivalsPeople] = useState([]);
  const [trucks, setTrucks] = useState([]);

  const [workdays, setWorkdays] = useState([]);
  const [requisitions, setRequisitions] = useState([]);
  const [commissionWeeks, setCommissionWeeks] = useState([]);

  const [peopleProfiles, setPeopleProfiles] = useState([]);
  const [notes, setNotes] = useState([]);
  const [programEnrollments, setProgramEnrollments] = useState([]);

  const [mattresses, setMattresses] = useState([]);

  const [seasonBusy, setSeasonBusy] = useState(false);
  const [seasonMsg, setSeasonMsg] = useState("");
  const [newSeasonId, setNewSeasonId] = useState("");
  const [newSeasonLabel, setNewSeasonLabel] = useState("");

  const isAdmin = useMemo(() => {
    return role === "ADMIN" && active === true;
  }, [role, active]);

  useEffect(() => {
    if (!seasonId) return;

    setBusy(true);
    setErr("");

    let loaded = {
      campRooms: false,
      campOccupancy: false,
      bajas: false,
      arrivalsPeople: false,
      trucks: false,
      workdays: false,
      requisitions: false,
      commissionWeeks: false,
      peopleProfiles: false,
      notes: false,
      programEnrollments: false,
      mattresses: false,
    };

    const checkDone = () => {
      const done = Object.values(loaded).every(Boolean);
      if (done) setBusy(false);
    };

    const unsubs = [];

    const safeListen = (key, qy, setter, errorText) => {
      const unsub = onSnapshot(
        qy,
        (snap) => {
          setter(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
          loaded[key] = true;
          checkDone();
        },
        () => {
          setErr((prev) => prev || errorText);
          loaded[key] = true;
          checkDone();
        }
      );
      unsubs.push(unsub);
    };

    safeListen(
      "campRooms",
      query(collection(db, "seasons", seasonId, "campRooms"), orderBy("label", "asc")),
      setCampRooms,
      "No se pudieron cargar los cuartos del campamento."
    );

    safeListen(
      "campOccupancy",
      query(collection(db, "seasons", seasonId, "campOccupancy"), orderBy("roomId", "asc")),
      setCampOccupancy,
      "No se pudo cargar la ocupación actual."
    );

    safeListen(
      "bajas",
      query(collection(db, "seasons", seasonId, "bajas"), orderBy("exitDate", "desc")),
      setBajas,
      "No se pudieron cargar las bajas."
    );

    safeListen(
      "arrivalsPeople",
      query(collection(db, "seasons", seasonId, "arrivalsPeople"), orderBy("date", "desc")),
      setArrivalsPeople,
      "No se pudo cargar Arribo."
    );

    safeListen(
      "trucks",
      query(collection(db, "seasons", seasonId, "trucks"), orderBy("arrivalDate", "desc")),
      setTrucks,
      "No se pudieron cargar los camiones."
    );

    safeListen(
      "workdays",
      query(collection(db, "seasons", seasonId, "workdays"), orderBy("date", "desc")),
      setWorkdays,
      "No se pudieron cargar los días trabajados."
    );

    safeListen(
      "requisitions",
      query(collection(db, "seasons", seasonId, "requisitions")),
      setRequisitions,
      "No se pudieron cargar las requisiciones."
    );

    safeListen(
      "commissionWeeks",
      query(collection(db, "seasons", seasonId, "commissionWeeks")),
      setCommissionWeeks,
      "No se pudieron cargar las semanas de comisión."
    );

    safeListen(
      "peopleProfiles",
      query(collection(db, "people")),
      setPeopleProfiles,
      "No se pudieron cargar los perfiles globales."
    );

    safeListen(
      "notes",
      query(collectionGroup(db, "notes")),
      setNotes,
      "No se pudieron cargar las notas de expedientes."
    );

    safeListen(
      "programEnrollments",
      query(collection(db, "seasons", seasonId, "programEnrollments")),
      setProgramEnrollments,
      "No se pudieron cargar los programas del expediente."
    );

    safeListen(
      "mattresses",
      query(collection(db, "seasons", seasonId, "mattresses"), orderBy("updatedAt", "desc")),
      setMattresses,
      "No se pudieron cargar los registros de colchonetas."
    );

    return () => {
      unsubs.forEach((fn) => fn && fn());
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
    return campOccupancy.filter((o) => {
      const employeeId = String(o.employeeId || "").trim();
      return employeeId && !bajasSet.has(employeeId);
    });
  }, [campOccupancy, bajasSet]);

  const campStats = useMemo(
    () => computeCampStats(campRooms, activeOccupancy),
    [campRooms, activeOccupancy]
  );

  const arriboStats = useMemo(() => {
    const totalArrivals = arrivalsPeople.length;

    let totalByTruck = 0;
    let trucksArrived = 0;

    for (const t of trucks) {
      const arrivalTotal =
        Number(t?.arrival?.total) ||
        Number(t?.totals?.totalArrived) ||
        0;

      totalByTruck += arrivalTotal;
      if (arrivalTotal > 0 || U(t.status) === "RECIBIDO") trucksArrived += 1;
    }

    return {
      totalArrivals,
      totalByTruck,
      trucksRegistered: trucks.length,
      trucksArrived,
    };
  }, [arrivalsPeople, trucks]);

  const workdayStats = useMemo(() => {
    let worked = 0;
    let absences = 0;
    let amountSum = 0;

    for (const w of workdays) {
      const status = U(w.status);
      const amount = Number(w.amount || 0);

      if (status === "WORKED" || amount > 0) worked += 1;
      else absences += 1;

      amountSum += amount;
    }

    return {
      totalRows: workdays.length,
      worked,
      absences,
      amountSum,
    };
  }, [workdays]);

  const bajasStats = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    let todayCount = 0;
    let returnTruckCount = 0;

    for (const b of bajas) {
      if (String(b.exitDate || "") === today) todayCount += 1;
      if (U(b.exitType) === "RETURN_TRUCK") returnTruckCount += 1;
    }

    return {
      total: bajas.length,
      today: todayCount,
      returnTruck: returnTruckCount,
    };
  }, [bajas]);

  const planeacionStats = useMemo(() => {
    let abiertas = 0;
    let cerradas = 0;

    for (const r of requisitions) {
      const status = U(r.status);
      if (status === "CLOSED" || status === "CERRADA") cerradas += 1;
      else abiertas += 1;
    }

    return {
      total: requisitions.length,
      abiertas,
      cerradas,
    };
  }, [requisitions]);

  const contratistasStats = useMemo(() => {
    let abiertas = 0;
    let cerradas = 0;

    for (const c of commissionWeeks) {
      const status = U(c.status);
      if (status === "CLOSED") cerradas += 1;
      else abiertas += 1;
    }

    return {
      totalWeeks: commissionWeeks.length,
      abiertas,
      cerradas,
    };
  }, [commissionWeeks]);

  const expedientesStats = useMemo(() => {
    let programasActivos = 0;
    for (const p of programEnrollments) {
      if (U(p.status) === "ACTIVO") programasActivos += 1;
    }

    return {
      profiles: peopleProfiles.length,
      notes: notes.length,
      programEnrollments: programEnrollments.length,
      programasActivos,
    };
  }, [peopleProfiles, notes, programEnrollments]);

  const colchonetasStats = useMemo(() => {
    let entregadas = 0;
    let depositos = 0;
    let devueltas = 0;
    let recuperadas = 0;
    let perdidas = 0;
    let pendientesDevolucion = 0;

    for (const m of mattresses) {
      const delivered = !!m.deliveredAt;
      const deposit = !!m.depositMarkedAt;
      const returned = !!m.returnedAt;
      const recovered = !!m.recoveredWithoutReturn || !!m.recoveredAt;
      const lost = !!m.lostAt;

      if (delivered) entregadas += 1;
      if (deposit) depositos += 1;
      if (returned) devueltas += 1;
      if (recovered) recuperadas += 1;
      if (lost) perdidas += 1;

      if (delivered && !returned && !recovered && !lost) {
        pendientesDevolucion += 1;
      }
    }

    return {
      total: mattresses.length,
      entregadas,
      depositos,
      devueltas,
      recuperadas,
      perdidas,
      pendientesDevolucion,
    };
  }, [mattresses]);

  async function onCreateSeason() {
    setSeasonMsg("");

    const sid = normalizeSeasonId(newSeasonId);

    if (!isValidSeasonId(sid)) {
      setSeasonMsg("❌ Formato inválido. Usa algo como 2026-2");
      return;
    }

    setSeasonBusy(true);
    try {
      await createSeason({
        seasonId: sid,
        label: newSeasonLabel || sid,
        createdBy: user?.email || user?.uid || "system",
      });

      setSeasonMsg(`✅ Temporada creada: ${sid}`);
      setNewSeasonId("");
      setNewSeasonLabel("");
    } catch (e) {
      setSeasonMsg(`❌ ${e?.message || "No se pudo crear la temporada"}`);
    } finally {
      setSeasonBusy(false);
    }
  }

  function onDownloadExcel() {
    const file = `Inicio_${seasonId}.xlsx`;

    const sheetResumen = [
      {
        Temporada: seasonId,
        "Campamento - Capacidad": campStats.summary.capacityTotal,
        "Campamento - Ocupados": campStats.summary.occupiedTotal,
        "Campamento - Disponibles": campStats.summary.availableTotal,

        "Arribo - Personas registradas": arriboStats.totalArrivals,
        "Arribo - Camiones": arriboStats.trucksRegistered,

        "Días - Registros": workdayStats.totalRows,
        "Días - Worked": workdayStats.worked,
        "Días - Faltas": workdayStats.absences,

        "Bajas - Total": bajasStats.total,
        "Bajas - Hoy": bajasStats.today,

        "Planeación - Requisiciones": planeacionStats.total,
        "Comisiones - Semanas": contratistasStats.totalWeeks,

        "Expedientes - Perfiles": expedientesStats.profiles,
        "Expedientes - Notas": expedientesStats.notes,
        "Expedientes - Programas activos": expedientesStats.programasActivos,

        "Colchonetas - Registros": colchonetasStats.total,
        "Colchonetas - Entregadas": colchonetasStats.entregadas,
        "Colchonetas - Depósitos": colchonetasStats.depositos,
        "Colchonetas - Devueltas": colchonetasStats.devueltas,
        "Colchonetas - Recuperadas": colchonetasStats.recuperadas,
        "Colchonetas - No regresó": colchonetasStats.perdidas,
        "Colchonetas - Pendientes devolución": colchonetasStats.pendientesDevolucion,
      },
    ];

    const sheetModulos = [
      { Modulo: "Campamento", Indicador: "Capacidad total", Valor: campStats.summary.capacityTotal },
      { Modulo: "Campamento", Indicador: "Ocupados", Valor: campStats.summary.occupiedTotal },
      { Modulo: "Campamento", Indicador: "Disponibles", Valor: campStats.summary.availableTotal },

      { Modulo: "Arribo", Indicador: "Personas registradas", Valor: arriboStats.totalArrivals },
      { Modulo: "Arribo", Indicador: "Camiones registrados", Valor: arriboStats.trucksRegistered },
      { Modulo: "Arribo", Indicador: "Camiones recibidos", Valor: arriboStats.trucksArrived },

      { Modulo: "Días trabajados", Indicador: "Registros", Valor: workdayStats.totalRows },
      { Modulo: "Días trabajados", Indicador: "Worked", Valor: workdayStats.worked },
      { Modulo: "Días trabajados", Indicador: "Faltas", Valor: workdayStats.absences },

      { Modulo: "Bajas", Indicador: "Total bajas", Valor: bajasStats.total },
      { Modulo: "Bajas", Indicador: "Bajas hoy", Valor: bajasStats.today },
      { Modulo: "Bajas", Indicador: "Por camión", Valor: bajasStats.returnTruck },

      { Modulo: "Planeación", Indicador: "Requisiciones", Valor: planeacionStats.total },
      { Modulo: "Planeación", Indicador: "Abiertas", Valor: planeacionStats.abiertas },
      { Modulo: "Planeación", Indicador: "Cerradas", Valor: planeacionStats.cerradas },

      { Modulo: "Contratistas", Indicador: "Semanas comisión", Valor: contratistasStats.totalWeeks },
      { Modulo: "Contratistas", Indicador: "Abiertas", Valor: contratistasStats.abiertas },
      { Modulo: "Contratistas", Indicador: "Cerradas", Valor: contratistasStats.cerradas },

      { Modulo: "Expedientes", Indicador: "Perfiles globales", Valor: expedientesStats.profiles },
      { Modulo: "Expedientes", Indicador: "Notas", Valor: expedientesStats.notes },
      { Modulo: "Expedientes", Indicador: "Programas activos", Valor: expedientesStats.programasActivos },

      { Modulo: "Colchonetas", Indicador: "Registros", Valor: colchonetasStats.total },
      { Modulo: "Colchonetas", Indicador: "Entregadas", Valor: colchonetasStats.entregadas },
      { Modulo: "Colchonetas", Indicador: "Depósitos", Valor: colchonetasStats.depositos },
      { Modulo: "Colchonetas", Indicador: "Devueltas", Valor: colchonetasStats.devueltas },
      { Modulo: "Colchonetas", Indicador: "Recuperadas", Valor: colchonetasStats.recuperadas },
      { Modulo: "Colchonetas", Indicador: "No regresó", Valor: colchonetasStats.perdidas },
      { Modulo: "Colchonetas", Indicador: "Pendientes devolución", Valor: colchonetasStats.pendientesDevolucion },
    ];

    const sheetReportes = [
      { Modulo: "Inicio", Ruta: "/inicio?tab=reportes" },
      { Modulo: "Planeación", Ruta: "/planeacion/reportes" },
      { Modulo: "Contratistas", Ruta: "/contratistas/reportes" },
      { Modulo: "Arribo", Ruta: "/arribo/reportes" },
      { Modulo: "Colchonetas", Ruta: "/colchonetas" },
      { Modulo: "Días trabajados", Ruta: "/dias-trabajados/reportes" },
      { Modulo: "Bajas", Ruta: "/bajas/reportes" },
      { Modulo: "Expedientes", Ruta: "/expedientes/reportes" },
      { Modulo: "Campamento", Ruta: "/campamento?tab=reportes" },
    ];

    downloadExcel({
      filename: file,
      sheets: [
        { name: "Resumen", rows: sheetResumen },
        { name: "Indicadores", rows: sheetModulos },
        { name: "Reportes", rows: sheetReportes },
      ],
    });
  }

  return (
    <div className="space-y-4">
      <div className="card p-5 flex items-start justify-between gap-4">
        <div>
          <div className="text-2xl font-extrabold tracking-tight">Inicio</div>
          <div className="text-sm text-bay-text2">
            Dashboard — Temporada: <b>{seasonId}</b>
          </div>
        </div>

        <button onClick={onDownloadExcel} className="btn-success" disabled={busy}>
          Descargar Excel
        </button>
      </div>

      {err ? (
        <div className="rounded-xl border border-action-danger/30 bg-action-danger/10 p-4 text-sm text-action-danger">
          {err}
        </div>
      ) : null}

      {busy ? (
        <div className="card p-5 text-sm text-bay-text2">Cargando dashboard…</div>
      ) : null}

      {!busy && tab === "indicadores" ? (
        <>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <StatCard title="Capacidad total campamento" value={campStats.summary.capacityTotal} />
            <StatCard
              title="Ocupación total"
              value={campStats.summary.occupiedTotal}
              sub={`H: ${campStats.summary.occupiedMen} • M: ${campStats.summary.occupiedWomen}`}
            />
            <StatCard title="Espacios disponibles" value={campStats.summary.availableTotal} />
            <StatCard title="Temporada" value={seasonId} />
          </div>

          <SectionCard
            title="Indicadores clave por módulo"
            subtitle="Seguimiento resumido de la temporada actual"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              <ModuleKPI
                module="Planeación"
                metrics={[
                  { label: "Requisiciones", value: planeacionStats.total },
                  { label: "Abiertas", value: planeacionStats.abiertas },
                  { label: "Cerradas", value: planeacionStats.cerradas },
                ]}
              />

              <ModuleKPI
                module="Arribo"
                metrics={[
                  { label: "Personas registradas", value: arriboStats.totalArrivals },
                  { label: "Camiones registrados", value: arriboStats.trucksRegistered },
                  { label: "Camiones recibidos", value: arriboStats.trucksArrived },
                ]}
              />

              <ModuleKPI
                module="Campamento"
                metrics={[
                  { label: "Capacidad total", value: campStats.summary.capacityTotal },
                  { label: "Ocupados", value: campStats.summary.occupiedTotal },
                  { label: "Disponibles", value: campStats.summary.availableTotal },
                ]}
              />

              <ModuleKPI
                module="Días trabajados"
                metrics={[
                  { label: "Registros", value: workdayStats.totalRows },
                  { label: "Worked", value: workdayStats.worked },
                  { label: "Faltas", value: workdayStats.absences },
                ]}
              />

              <ModuleKPI
                module="Bajas"
                metrics={[
                  { label: "Total bajas", value: bajasStats.total },
                  { label: "Bajas hoy", value: bajasStats.today },
                  { label: "Por camión", value: bajasStats.returnTruck },
                ]}
              />

              <ModuleKPI
                module="Contratistas / Comisiones"
                metrics={[
                  { label: "Semanas de comisión", value: contratistasStats.totalWeeks },
                  { label: "Abiertas", value: contratistasStats.abiertas },
                  { label: "Cerradas", value: contratistasStats.cerradas },
                ]}
              />

              <ModuleKPI
                module="Expedientes"
                metrics={[
                  { label: "Perfiles globales", value: expedientesStats.profiles },
                  { label: "Notas", value: expedientesStats.notes },
                  { label: "Programas activos", value: expedientesStats.programasActivos },
                ]}
              />

              <ModuleKPI
                module="Colchonetas"
                metrics={[
                  { label: "Registros", value: colchonetasStats.total },
                  { label: "Entregadas", value: colchonetasStats.entregadas },
                  { label: "Depósitos", value: colchonetasStats.depositos },
                  { label: "Devueltas", value: colchonetasStats.devueltas },
                  { label: "Recuperadas", value: colchonetasStats.recuperadas },
                  { label: "No regresó", value: colchonetasStats.perdidas },
                  { label: "Pendientes devolución", value: colchonetasStats.pendientesDevolucion },
                ]}
              />
            </div>
          </SectionCard>
        </>
      ) : null}

      {!busy && tab === "reportes" ? (
        <>
          <SectionCard
            title="Recopilatorio de reportes"
            subtitle="Accesos rápidos a los reportes de cada módulo"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              <ReportCard
                title="Planeación"
                subtitle="Requisiciones y seguimiento"
                onOpen={() => router.push("/planeacion/reportes")}
              />
              <ReportCard
                title="Contratistas"
                subtitle="Costos, comisiones y desempeño"
                onOpen={() => router.push("/contratistas/reportes")}
              />
              <ReportCard
                title="Arribo"
                subtitle="Personas, camiones y recepción"
                onOpen={() => router.push("/arribo/reportes")}
              />
              <ReportCard
                title="Colchonetas"
                subtitle="Entrega, depósito y devolución"
                onOpen={() => router.push("/colchonetas")}
              />
              <ReportCard
                title="Días trabajados"
                subtitle="Carga semanal, alertas y reportes"
                onOpen={() => router.push("/dias-trabajados/reportes")}
              />
              <ReportCard
                title="Bajas"
                subtitle="Bajas manuales y camiones de regreso"
                onOpen={() => router.push("/bajas/reportes")}
              />
              <ReportCard
                title="Expedientes"
                subtitle="Notas, reincidencias y programas"
                onOpen={() => router.push("/expedientes/reportes")}
              />
              <ReportCard
                title="Campamento"
                subtitle="Ocupación, cuarterías y dormitorios"
                onOpen={() => router.push("/campamento?tab=reportes")}
              />
            </div>
          </SectionCard>

          {isAdmin ? (
            <SectionCard
              title="Administración de temporadas"
              subtitle="Crear una nueva temporada (solo ADMIN)"
            >
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <div className="text-xs text-bay-text2 mb-1">ID temporada</div>
                  <input
                    className="input w-full"
                    placeholder="Ej. 2026-2"
                    value={newSeasonId}
                    onChange={(e) => setNewSeasonId(e.target.value)}
                  />
                </div>

                <div>
                  <div className="text-xs text-bay-text2 mb-1">Etiqueta</div>
                  <input
                    className="input w-full"
                    placeholder="Ej. Temporada 2026-2"
                    value={newSeasonLabel}
                    onChange={(e) => setNewSeasonLabel(e.target.value)}
                  />
                </div>

                <div className="flex items-end">
                  <button
                    className="btn-primary h-[44px] px-5"
                    onClick={onCreateSeason}
                    disabled={seasonBusy}
                  >
                    {seasonBusy ? "Creando..." : "Crear temporada"}
                  </button>
                </div>
              </div>

              {seasonMsg ? <div className="mt-3 text-sm">{seasonMsg}</div> : null}
            </SectionCard>
          ) : null}
        </>
      ) : null}
    </div>
  );
}