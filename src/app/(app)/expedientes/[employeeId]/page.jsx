"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { useSeason } from "@/src/contexts/SeasonContext";
import { useAuth } from "@/src/contexts/AuthContext";
import { downloadExcel } from "@/src/lib/exportExcel";

import {
  computeCurrentStatus,
  fetchArrivalsCamion,
  fetchArrivalsPropio,
  fetchBajaDirecta,
  fetchBajasReturnTruck,
  fetchWorkdaysSummary,
  mergeSeasonHistory,
} from "@/src/lib/expedientes.helpers";

import { addPersonNote, fetchPersonNotes } from "@/src/lib/expedientesNotes";

import {
  fetchProgramsCatalog,
  fetchSeasonEnrollmentsByEmployee,
  enrollEmployeeInProgram,
  closeEnrollment,
} from "@/src/lib/expedientesPrograms";

const ui = {
  card: "card p-4",
  subcard: "rounded-xl border p-3 bg-white",
  th: "text-left p-2 text-sm font-semibold",
  td: "p-2 text-sm",
  chip: "px-2 py-1 rounded-full border text-xs",
  tab: "px-3 py-2 rounded-xl border text-sm hover:bg-black/5",
  tabActive: "px-3 py-2 rounded-xl bg-black text-white text-sm",
  input: "w-full rounded-xl border px-3 py-2 bg-white",
  select: "rounded-xl border px-3 py-2 bg-white",
  btn: "btn",
};

const NOTE_TYPES = [
  { value: "MALA_CONDUCTA", label: "Mala conducta" },
  { value: "BUENA_CONDUCTA", label: "Buena conducta" },
  { value: "SEGUIMIENTO", label: "Seguimiento" },
  { value: "PROGRAMA_AUTO", label: "Programa/Proyecto (auto)" },
];

export default function ExpedienteDetailPage() {
  const { employeeId } = useParams();
  const { seasonId = "2026-1" } = useSeason();
  const { user } = useAuth();

  const [tab, setTab] = useState("HISTORIAL");
  const [loading, setLoading] = useState(true);

  const [history, setHistory] = useState(null);
  const [status, setStatus] = useState("DESCONOCIDO");
  const [headerName, setHeaderName] = useState(employeeId);

  // Notas
  const [notesLoading, setNotesLoading] = useState(false);
  const [notes, setNotes] = useState([]);
  const [noteType, setNoteType] = useState("SEGUIMIENTO");
  const [noteText, setNoteText] = useState("");

  // Programas
  const [programsLoading, setProgramsLoading] = useState(false);
  const [catalog, setCatalog] = useState([]);
  const [enrollments, setEnrollments] = useState([]);
  const [programId, setProgramId] = useState("");
  const [startDateISO, setStartDateISO] = useState(new Date().toISOString().slice(0, 10));
  const [programNote, setProgramNote] = useState("");

  const createdBy = useMemo(() => {
    return {
      uid: user?.uid || null,
      name: user?.displayName || user?.email || "SIN_NOMBRE",
      email: user?.email || null,
    };
  }, [user]);

  async function load() {
    setLoading(true);

    const [aPropio, aCamion, bajaDocs, bajaRT, workSummary] = await Promise.all([
      fetchArrivalsPropio(seasonId, employeeId),
      fetchArrivalsCamion(seasonId, employeeId),
      fetchBajaDirecta(seasonId, employeeId),
      fetchBajasReturnTruck(seasonId, employeeId),
      fetchWorkdaysSummary(seasonId, employeeId),
    ]);

    const nameFromBaja = bajaDocs?.[0]?.fullName;
    const nameFromArribo = aPropio?.[0]?.fullName;
    setHeaderName(nameFromBaja || nameFromArribo || employeeId);

    const merged = mergeSeasonHistory({
      seasonId,
      arrivalsPropio: aPropio,
      arrivalsCamion: aCamion,
      bajaDocs,
      returnBajas: bajaRT,
      workSummary,
    });

    setHistory(merged);
    setStatus(computeCurrentStatus({ bajaExitDate: merged.lastExit }));

    setLoading(false);
  }

  async function loadNotes() {
    setNotesLoading(true);
    try {
      const list = await fetchPersonNotes(employeeId, 300);
      setNotes(list);
    } finally {
      setNotesLoading(false);
    }
  }

  async function loadPrograms() {
    setProgramsLoading(true);
    try {
      const [cat, enr] = await Promise.all([
        fetchProgramsCatalog(300),
        fetchSeasonEnrollmentsByEmployee(seasonId, employeeId, 300),
      ]);
      const onlyActive = (cat || []).filter((p) => p.active !== false);
      setCatalog(onlyActive);

      setEnrollments(enr || []);

      // si no hay selección, preselecciona el primero
      if (!programId && onlyActive.length) setProgramId(onlyActive[0].id);
    } finally {
      setProgramsLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employeeId, seasonId]);

  useEffect(() => {
    if (tab === "CONDUCTA") loadNotes();
    if (tab === "PROGRAMAS") loadPrograms();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, employeeId, seasonId]);

  const lastArrival = useMemo(() => history?.lastArrival || "-", [history]);
  const lastExit = useMemo(() => history?.lastExit || "-", [history]);

  async function onAddNote() {
    if (!noteText.trim()) return;

    const meta = {
      contractorName: history?.contractorName || null,
      contractorId: history?.contractorId || null,
    };

    setNotesLoading(true);
    try {
      await addPersonNote({
        employeeId,
        type: noteType,
        text: noteText,
        seasonId,
        createdBy,
        meta,
      });
      setNoteText("");
      await loadNotes();
    } finally {
      setNotesLoading(false);
    }
  }

  function exportNotesExcel() {
    const rows = (notes || []).map((n) => ({
      employeeId: n.employeeId || employeeId,
      type: n.type || "",
      seasonId: n.seasonId || "",
      createdAt: n.createdAtISO || "",
      createdBy: n.createdBy?.name || n.createdBy?.email || "",
      text: n.text || "",
    }));

    downloadExcel({
      filename: `Notas_${employeeId}_${seasonId}_${new Date().toISOString().slice(0, 10)}`,
      sheets: [{ name: "Notas", rows }],
    });
  }

  // -----------------------
  // PROGRAMAS actions
  // -----------------------
  const selectedProgram = useMemo(() => catalog.find((p) => p.id === programId), [catalog, programId]);

  async function onEnroll() {
    if (!programId) return;
    const programName = selectedProgram?.name || programId;

    setProgramsLoading(true);
    try {
      await enrollEmployeeInProgram({
        seasonId,
        employeeId,
        programId,
        programName,
        startDateISO,
        createdBy,
      });

      // opcional: nota manual extra relacionada
      if (programNote.trim()) {
        await addPersonNote({
          employeeId,
          type: "SEGUIMIENTO",
          seasonId,
          text: `Programa ${programName}: ${programNote.trim()}`,
          createdBy,
          meta: { programId, programName, action: "NOTE" },
        });
        setProgramNote("");
      }

      await loadPrograms();
      // refresca conducta si estabas viéndola luego
      // (no lo forzamos para ahorrar lecturas)
    } finally {
      setProgramsLoading(false);
    }
  }

  async function onClose(enr, nextStatus) {
    setProgramsLoading(true);
    try {
      await closeEnrollment({
        seasonId,
        enrollmentId: enr.id,
        employeeId,
        programId: enr.programId,
        programName: enr.programName,
        status: nextStatus, // FINALIZADO | CANCELADO
        createdBy,
      });
      await loadPrograms();
    } finally {
      setProgramsLoading(false);
    }
  }

  function exportProgramsExcel() {
    const rows = (enrollments || []).map((e) => ({
      seasonId: e.seasonId,
      employeeId: e.employeeId,
      programId: e.programId,
      programName: e.programName,
      status: e.status,
      startDate: e.startDate,
      endDate: e.endDate,
      updatedBy: e.updatedBy?.name || e.updatedBy?.email || "",
    }));

    downloadExcel({
      filename: `Programas_${employeeId}_${seasonId}_${new Date().toISOString().slice(0, 10)}`,
      sheets: [{ name: "Programas", rows }],
    });
  }

  return (
    <div className="p-4 space-y-4">
      {/* Header */}
      <div className={ui.card}>
        <div className="flex flex-wrap gap-3 items-center">
          <div className="flex flex-col">
            <div className="text-xs font-black tracking-widest">EXPEDIENTE</div>
            <div className="mt-1 text-lg font-bold">{headerName}</div>
            <div className="text-xs text-bay-text2 font-mono">{employeeId}</div>
          </div>

          <div className="ml-auto flex items-center gap-2">
            <span className={ui.chip}>Temporada {seasonId}</span>
            <span className={ui.chip}>
              Estatus: <b>{status}</b>
            </span>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 flex-wrap">
        {["HISTORIAL", "CONDUCTA", "PROGRAMAS"].map((t) => (
          <button key={t} className={tab === t ? ui.tabActive : ui.tab} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className={ui.card}>
        {loading ? (
          <div className="text-bay-text2">Cargando...</div>
        ) : tab === "HISTORIAL" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 text-xs">
              <span className={ui.chip}>
                Última llegada: <b>{lastArrival}</b>
              </span>
              <span className={ui.chip}>
                Última salida: <b>{lastExit}</b>
              </span>
            </div>

            <div className={ui.subcard}>
              <div className="text-sm font-bold mb-2">Arribos (propio + camión)</div>
              {history?.arrivals?.length ? (
                <div className="overflow-auto rounded-xl border">
                  <table className="w-full">
                    <thead className="sticky top-0 bg-white border-b">
                      <tr>
                        <th className={ui.th}>Fecha</th>
                        <th className={ui.th}>Origen</th>
                        <th className={ui.th}>Camión</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.arrivals.map((x, i) => (
                        <tr key={i} className="hover:bg-black/5 border-b last:border-b-0">
                          <td className={ui.td}>{x.date || "-"}</td>
                          <td className={ui.td}>{x.source}</td>
                          <td className={ui.td}>{x.truckId || "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-sm text-bay-text2">Sin arribos encontrados</div>
              )}
            </div>

            <div className={ui.subcard}>
              <div className="text-sm font-bold mb-2">Bajas (manual + camión regreso)</div>
              {history?.bajas?.length ? (
                <div className="overflow-auto rounded-xl border">
                  <table className="w-full">
                    <thead className="sticky top-0 bg-white border-b">
                      <tr>
                        <th className={ui.th}>Fecha salida</th>
                        <th className={ui.th}>Origen</th>
                        <th className={ui.th}>Camión</th>
                        <th className={ui.th}>Motivo</th>
                        <th className={ui.th}>Días (baja)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.bajas.map((x, i) => (
                        <tr key={i} className="hover:bg-black/5 border-b last:border-b-0">
                          <td className={ui.td}>{x.exitDate || "-"}</td>
                          <td className={ui.td}>{x.source}</td>
                          <td className={ui.td}>{x.returnTruckId || "-"}</td>
                          <td className={ui.td}>{x.motivo || "-"}</td>
                          <td className={ui.td}>
                            {typeof x.daysWorked === "number" ? x.daysWorked : "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-sm text-bay-text2">Sin bajas encontradas</div>
              )}
            </div>

            <div className={ui.subcard}>
              <div className="text-sm font-bold mb-2">Resumen días trabajados (workdays)</div>
              {history?.workSummary ? (
                <div className="text-sm space-y-1">
                  <div>
                    <b>Días trabajados:</b> {history.workSummary.daysWorked}
                  </div>
                  <div>
                    <b>Faltas (amount=0):</b> {history.workSummary.absences}
                  </div>
                  <div>
                    <b>Suma amount:</b> {history.workSummary.amountSum}
                  </div>
                </div>
              ) : (
                <div className="text-sm text-bay-text2">Sin datos</div>
              )}
            </div>
          </div>
        ) : tab === "CONDUCTA" ? (
          <div className="space-y-4">
            <div className={ui.subcard}>
              <div className="text-sm font-bold mb-2">Agregar nota</div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-1">
                  <div className="text-xs text-bay-text2 mb-1">Tipo</div>
                  <select className={ui.select} value={noteType} onChange={(e) => setNoteType(e.target.value)}>
                    {NOTE_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <div className="text-xs text-bay-text2 mb-1">Texto</div>
                  <input
                    className={ui.input}
                    placeholder="Escribe la nota..."
                    value={noteText}
                    onChange={(e) => setNoteText(e.target.value)}
                  />
                </div>
              </div>

              <div className="mt-3 flex gap-2">
                <button className={ui.btn} onClick={onAddNote} disabled={notesLoading || !noteText.trim()}>
                  Guardar nota
                </button>
                <button className={ui.btn} onClick={exportNotesExcel} disabled={notesLoading || (notes?.length || 0) === 0}>
                  Exportar notas (Excel)
                </button>
              </div>
            </div>

            <div className={ui.subcard}>
              <div className="text-sm font-bold mb-2">Historial de notas</div>

              {notesLoading ? (
                <div className="text-sm text-bay-text2">Cargando notas...</div>
              ) : (notes?.length || 0) === 0 ? (
                <div className="text-sm text-bay-text2">Sin notas todavía</div>
              ) : (
                <div className="overflow-auto rounded-xl border">
                  <table className="w-full">
                    <thead className="sticky top-0 bg-white border-b">
                      <tr>
                        <th className={ui.th}>Fecha</th>
                        <th className={ui.th}>Tipo</th>
                        <th className={ui.th}>Usuario</th>
                        <th className={ui.th}>Texto</th>
                        <th className={ui.th}>Temporada</th>
                      </tr>
                    </thead>
                    <tbody>
                      {notes.map((n) => (
                        <tr key={n.id} className="hover:bg-black/5 border-b last:border-b-0">
                          <td className={ui.td}>{n.createdAtISO ? n.createdAtISO.slice(0, 10) : "-"}</td>
                          <td className={ui.td}>
                            <span className={ui.chip}>{n.type}</span>
                          </td>
                          <td className={ui.td}>{n.createdBy?.name || n.createdBy?.email || "-"}</td>
                          <td className={ui.td}>{n.text}</td>
                          <td className={ui.td}>{n.seasonId || "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className={ui.subcard}>
              <div className="text-sm font-bold mb-2">Programas / Proyectos (Temporada {seasonId})</div>

              {programsLoading ? (
                <div className="text-sm text-bay-text2">Cargando...</div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                    <div className="md:col-span-2">
                      <div className="text-xs text-bay-text2 mb-1">Programa</div>
                      <select className={ui.select} value={programId} onChange={(e) => setProgramId(e.target.value)}>
                        {catalog.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <div className="text-[11px] text-bay-text2 mt-1">
                        Catálogo global en <b>programs</b>
                      </div>
                    </div>

                    <div>
                      <div className="text-xs text-bay-text2 mb-1">Fecha inicio</div>
                      <input
                        className={ui.input}
                        type="date"
                        value={startDateISO}
                        onChange={(e) => setStartDateISO(e.target.value)}
                      />
                    </div>

                    <div className="flex gap-2">
                      <button className={ui.btn} onClick={onEnroll} disabled={programsLoading || !programId}>
                        Inscribir
                      </button>
                      <button className={ui.btn} onClick={exportProgramsExcel} disabled={programsLoading || enrollments.length === 0}>
                        Exportar
                      </button>
                    </div>
                  </div>

                  <div className="mt-3">
                    <div className="text-xs text-bay-text2 mb-1">Nota opcional (seguimiento)</div>
                    <input
                      className={ui.input}
                      placeholder="Ej. Se le asigna tutor / objetivo / compromiso..."
                      value={programNote}
                      onChange={(e) => setProgramNote(e.target.value)}
                    />
                  </div>
                </>
              )}
            </div>

            <div className={ui.subcard}>
              <div className="text-sm font-bold mb-2">Inscripciones</div>

              {programsLoading ? (
                <div className="text-sm text-bay-text2">Cargando...</div>
              ) : enrollments.length === 0 ? (
                <div className="text-sm text-bay-text2">Sin programas asignados en esta temporada</div>
              ) : (
                <div className="overflow-auto rounded-xl border">
                  <table className="w-full">
                    <thead className="sticky top-0 bg-white border-b">
                      <tr>
                        <th className={ui.th}>Programa</th>
                        <th className={ui.th}>Status</th>
                        <th className={ui.th}>Inicio</th>
                        <th className={ui.th}>Fin</th>
                        <th className={ui.th}>Acciones</th>
                      </tr>
                    </thead>
                    <tbody>
                      {enrollments.map((e) => (
                        <tr key={e.id} className="hover:bg-black/5 border-b last:border-b-0">
                          <td className={ui.td}>{e.programName}</td>
                          <td className={ui.td}>
                            <span className={ui.chip}>{e.status}</span>
                          </td>
                          <td className={ui.td}>{e.startDate || "-"}</td>
                          <td className={ui.td}>{e.endDate || "-"}</td>
                          <td className={ui.td}>
                            <div className="flex gap-2 flex-wrap">
                              <button
                                className={ui.btn}
                                disabled={programsLoading || e.status !== "ACTIVO"}
                                onClick={() => onClose(e, "FINALIZADO")}
                              >
                                Finalizar
                              </button>
                              <button
                                className={ui.btn}
                                disabled={programsLoading || e.status !== "ACTIVO"}
                                onClick={() => onClose(e, "CANCELADO")}
                              >
                                Cancelar
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="text-xs text-bay-text2">
              Cada acción crea una nota automática <b>PROGRAMA_AUTO</b> en el expediente.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}