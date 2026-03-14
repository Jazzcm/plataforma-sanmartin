"use client";

import React, { useMemo, useState } from "react";
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useSeason } from "@/src/contexts/SeasonContext";
import { useAuth } from "@/src/contexts/AuthContext";
import {
  releaseCampOccupancyForEmployee,
  releaseCampOccupancyForEmployees,
} from "@/src/lib/campamentoSync";

// =============================
// Helpers
// =============================
function U(s) {
  return String(s || "").trim().toUpperCase();
}

function normalizeEmployeeCode(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const digitsOnly = s.replace(/[^\d]/g, "");
  if (digitsOnly) return String(Number(digitsOnly)); // quita ceros al inicio
  return s.toUpperCase();
}

function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

const MOTIVOS = [
  "SALUD",
  "CANSANCIO",
  "SALARIO",
  "ASUNTOS PERSONALES",
  "INCONFORMIDAD",
  "CLIMA",
  "INDISCIPLINA",
  "OTRO",
];

const AREAS = [
  "NOMINA",
  "EMPAQUE",
  "MALLAS",
  "CAMPO",
  "COMEDOR",
  "LAVANDERIA",
  "MEDICO",
  "TRABAJO SOCIAL",
  "CAMPAMENTO",
  "OTRO",
];

// =============================
// Datos extra: llegada + días trabajados
// =============================
async function getArrivalDate({ sid, employeeId }) {
  const code = normalizeEmployeeCode(employeeId);
  if (!code) return "";

  try {
    const ref = collection(db, "seasons", sid, "arrivalsPeople");
    const qy = query(ref, where("employeeCode", "==", code), limit(1));
    const snap = await getDocs(qy);
    if (snap.empty) return "";
    const x = snap.docs[0].data() || {};
    return String(x.date || "").trim(); // 👈 aquí tu campo se llama date
  } catch (e) {
    return "";
  }
}

async function countDaysWorked({ sid, employeeId, fromISO, toISO }) {
  const code = normalizeEmployeeCode(employeeId);
  if (!code || !fromISO || !toISO) return 0;

  try {
    const ref = collection(db, "seasons", sid, "workdays");
    // ⚠️ Puede pedir índice (employeeId + date)
    const qy = query(ref, where("employeeId", "==", code), where("date", ">=", fromISO), where("date", "<=", toISO));
    const snap = await getDocs(qy);

    let worked = 0;
    snap.forEach((d) => {
      const x = d.data() || {};
      if (String(x.status || "").toUpperCase() === "WORKED") worked += 1;
    });

    return worked;
  } catch (e) {
    // si falta índice o permisos
    return 0;
  }
}

// =============================
// Buscar perfil (robusto)
// Orden recomendado:
// 1) workers/{id}
// 2) workweeks/*/entries (collectionGroup)
// 3) arrivalsPeople
// 4) trucks/*/people
// =============================
async function findWorkerProfile({ sid, employeeId }) {
  const code = normalizeEmployeeCode(employeeId);
  if (!code) return null;

  // 1) workers/{employeeId}
  try {
    const wRef = doc(db, "seasons", sid, "workers", code);
    const wSnap = await getDoc(wRef);
    if (wSnap.exists()) {
      const w = wSnap.data() || {};
      const fullName =
        U(w.fullName) ||
        U(`${w.nombre || ""} ${w.apellidoPaterno || ""} ${w.apellidoMaterno || ""}`) ||
        "-";

      const contractorId = String(w.contractorId || "").trim() || "SIN_CONTRATISTA";
      const contractorName = U(w.contractorName || "SIN CONTRATISTA");
      const state = U(w.state || w.estado || "");

      return { employeeId: code, fullName, contractorId, contractorName, state, source: "WORKERS_DOC" };
    }
  } catch (e) {}

  // 2) workweeks/*/entries (collectionGroup) -> filtrando por PATH para que sea del SID
  try {
    const qE = query(collectionGroup(db, "entries"), where("employeeId", "==", code), limit(10));
    const sE = await getDocs(qE);

    if (!sE.empty) {
      // buscamos el primero que pertenezca al sid actual (por ruta)
      const ok = sE.docs.find((d) => (d.ref.path || "").includes(`seasons/${sid}/workweeks/`)) || sE.docs[0];
      const x = ok.data() || {};

      const fullName =
        U(x.fullName) ||
        U(`${x.nombre || ""} ${x.apellidoPaterno || ""} ${x.apellidoMaterno || ""}`) ||
        "-";

      const contractorId = String(x.contractorId || x?.matchStatus?.contractorId || "").trim() || "SIN_CONTRATISTA";
      const contractorName = U(x.contractorName || x?.matchStatus?.contractorName || "SIN CONTRATISTA");
      const state = U(x.state || x.estado || "");

      return { employeeId: code, fullName, contractorId, contractorName, state, source: "WORKWEEKS_ENTRY" };
    }
  } catch (e) {}

  // 3) arrivalsPeople (employeeCode)
  try {
    const aCol = collection(db, "seasons", sid, "arrivalsPeople");
    const qA = query(aCol, where("employeeCode", "==", code), limit(1));
    const sA = await getDocs(qA);

    if (!sA.empty) {
      const x = sA.docs[0].data() || {};
      const fullName =
        U(x.fullName) ||
        U(`${x.nombre || ""} ${x.apellidoPaterno || ""} ${x.apellidoMaterno || ""}`) ||
        U(`${x.firstName || ""} ${x.lastName || ""}`) ||
        "-";

      const contractorId = String(x.contractorId || x?.contractor?.contractorId || "").trim() || "SIN_CONTRATISTA";
      const contractorName = U(x.contractorName || x?.contractor?.name || "SIN CONTRATISTA");
      const state = U(x.state || x.estado || "");

      return { employeeId: code, fullName, contractorId, contractorName, state, source: "ARRIVALS_PEOPLE" };
    }
  } catch (e) {}

  // 4) trucks/*/people (employeeCode)
  try {
    const qP = query(collectionGroup(db, "people"), where("employeeCode", "==", code), limit(10));
    const sP = await getDocs(qP);

    if (!sP.empty) {
      const ok = sP.docs.find((d) => (d.ref.path || "").includes(`seasons/${sid}/trucks/`)) || sP.docs[0];
      const x = ok.data() || {};

      const fullName =
        U(x.fullName) ||
        U(`${x.nombre || ""} ${x.apellidoPaterno || ""} ${x.apellidoMaterno || ""}`) ||
        U(`${x.firstName || ""} ${x.lastName || ""}`) ||
        "-";

      const contractorId = String(x.contractorId || x?.contractor?.contractorId || "").trim() || "SIN_CONTRATISTA";
      const contractorName = U(x.contractorName || x?.contractor?.name || "SIN CONTRATISTA");
      const state = U(x.state || x.estado || "");

      return { employeeId: code, fullName, contractorId, contractorName, state, source: "TRUCKS_PEOPLE" };
    }
  } catch (e) {}

  return {
    employeeId: code,
    fullName: "-",
    contractorId: "SIN_CONTRATISTA",
    contractorName: "SIN CONTRATISTA",
    state: "",
    source: "NOT_FOUND",
  };
}

// =============================
// Page
// =============================
export default function BajasPage() {
  const { seasonId } = useSeason();
  const { user } = useAuth();
  const sid = seasonId || "2026-1";
  const userTag = user?.email || user?.uid || "system";

  // ======================
  // REGISTRO BAJAS (por persona)
  // ======================
  const [rows, setRows] = useState(() => [
    {
      createdDateISO: todayISO(),
      employeeId: "",
      fullName: "",
      contractorId: "",
      contractorName: "",
      state: "",
      arrivalDate: "",
      daysWorked: 0,

      exitDate: todayISO(),
      motivo: "SALUD",
      area: "",
      observaciones: "",
      _loading: false,
      _source: "",
      _statsBusy: false,
    },
  ]);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  function addRow() {
    setRows((prev) => [
      ...prev,
      {
        createdDateISO: todayISO(),
        employeeId: "",
        fullName: "",
        contractorId: "",
        contractorName: "",
        state: "",
        arrivalDate: "",
        daysWorked: 0,

        exitDate: todayISO(),
        motivo: "SALUD",
        area: "",
        observaciones: "",
        _loading: false,
        _source: "",
        _statsBusy: false,
      },
    ]);
  }

  function removeRow(idx) {
    setRows((prev) => prev.filter((_, i) => i !== idx));
  }

  function updateRow(idx, patch) {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  async function refreshStats(idx, exitDateOverride) {
    const code = normalizeEmployeeCode(rows[idx]?.employeeId);
    const exitDate = String(exitDateOverride || rows[idx]?.exitDate || "").trim();
    if (!code || !exitDate) return;

    updateRow(idx, { _statsBusy: true });
    try {
      const arrivalDate = await getArrivalDate({ sid, employeeId: code });
      const fromISO = arrivalDate || "";
      const toISO = exitDate;

      const daysWorked = fromISO ? await countDaysWorked({ sid, employeeId: code, fromISO, toISO }) : 0;

      updateRow(idx, { arrivalDate, daysWorked, _statsBusy: false });
    } catch (e) {
      updateRow(idx, { _statsBusy: false });
    }
  }

  async function autoFill(idx) {
    const code = normalizeEmployeeCode(rows[idx]?.employeeId);
    if (!code) {
      updateRow(idx, {
        fullName: "",
        contractorId: "",
        contractorName: "",
        state: "",
        _source: "",
        arrivalDate: "",
        daysWorked: 0,
      });
      return;
    }

    updateRow(idx, { employeeId: code, _loading: true });
    try {
      const profile = await findWorkerProfile({ sid, employeeId: code });

      updateRow(idx, {
        employeeId: profile.employeeId,
        fullName: profile.fullName,
        contractorId: profile.contractorId,
        contractorName: profile.contractorName,
        state: profile.state,
        _source: profile.source,
        _loading: false,
      });

      // stats: llegada + días trabajados
      await refreshStats(idx);
    } catch (e) {
      console.error(e);
      updateRow(idx, { _loading: false });
    }
  }

  const canSave = useMemo(() => {
    if (!rows.length) return false;
    return rows.every((r) => normalizeEmployeeCode(r.employeeId) && r.exitDate);
  }, [rows]);

  async function saveBajas() {
    setMsg("");
    if (!canSave) {
      setMsg("❌ Revisa: todos los registros deben tener CÓDIGO y FECHA DE SALIDA.");
      return;
    }

    for (const r of rows) {
      if (U(r.motivo) === "INCONFORMIDAD" && !U(r.area)) {
        setMsg("❌ Si eliges INCONFORMIDAD debes seleccionar un ÁREA.");
        return;
      }
    }

    setBusy(true);
    try {
      const batch = writeBatch(db);
      const bajasCol = collection(db, "seasons", sid, "bajas");
      const employeeIdsToRelease = [];

      // 1 baja por día por persona -> ID determinístico
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const employeeId = normalizeEmployeeCode(r.employeeId);
        const exitDate = String(r.exitDate);
        const bajaId = `${employeeId}_${exitDate}`;

        if (employeeId) employeeIdsToRelease.push(employeeId);

        // si no hay stats calculados, los calculamos al guardar (para asegurar)
        let arrivalDate = String(r.arrivalDate || "").trim();
        if (!arrivalDate) arrivalDate = await getArrivalDate({ sid, employeeId });

        let daysWorked = Number(r.daysWorked || 0);
        if (arrivalDate) daysWorked = await countDaysWorked({ sid, employeeId, fromISO: arrivalDate, toISO: exitDate });

        const docRef = doc(bajasCol, bajaId);

        batch.set(
          docRef,
          {
            seasonId: sid,
            employeeId,
            fullName: U(r.fullName || "-"),
            state: U(r.state || ""),
            contractorId: String(r.contractorId || "SIN_CONTRATISTA"),
            contractorName: U(r.contractorName || "SIN CONTRATISTA"),

            createdDateISO: String(r.createdDateISO || todayISO()),
            exitDate,
            motivo: U(r.motivo),
            area: U(r.motivo) === "INCONFORMIDAD" ? U(r.area || "") : null,
            observaciones: String(r.observaciones || "").trim(),

            // NUEVO
            exitType: "MANUAL",
            returnTruckId: null,
            arrivalDate: arrivalDate || "",
            daysWorked: Number(daysWorked || 0),

            createdAt: serverTimestamp(),
            createdBy: userTag,
            updatedAt: serverTimestamp(),
            updatedBy: userTag,
          },
          { merge: true }
        );
      }

      await batch.commit();

      // ✅ liberar automáticamente la ocupación en campamento
      await releaseCampOccupancyForEmployees(sid, employeeIdsToRelease);

      setMsg(`✅ Listo. Bajas registradas: ${rows.length}. (1 baja por día por persona)`);

      setRows([
        {
          createdDateISO: todayISO(),
          employeeId: "",
          fullName: "",
          contractorId: "",
          contractorName: "",
          state: "",
          arrivalDate: "",
          daysWorked: 0,

          exitDate: todayISO(),
          motivo: "SALUD",
          area: "",
          observaciones: "",
          _loading: false,
          _source: "",
          _statsBusy: false,
        },
      ]);
    } catch (e) {
      console.error(e);
      setMsg("❌ No se pudieron guardar las bajas. Revisa permisos/reglas/índices.");
    } finally {
      setBusy(false);
    }
  }

  // ======================
  // CAMIONES DE REGRESO
  // ======================
  const [truckBusy, setTruckBusy] = useState(false);
  const [truckMsg, setTruckMsg] = useState("");
  const [truckDestination, setTruckDestination] = useState("");
  const [truckDepartureDate, setTruckDepartureDate] = useState(todayISO());
  const [truckNotes, setTruckNotes] = useState("");
  const [truckPeople, setTruckPeople] = useState(() => [
    {
      employeeId: "",
      fullName: "",
      contractorId: "",
      contractorName: "",
      arrivalDate: "",
      daysWorked: 0,
      _loading: false,
      _source: "",
      _statsBusy: false,
    },
  ]);

  function addTruckPerson() {
    setTruckPeople((p) => [
      ...p,
      {
        employeeId: "",
        fullName: "",
        contractorId: "",
        contractorName: "",
        arrivalDate: "",
        daysWorked: 0,
        _loading: false,
        _source: "",
        _statsBusy: false,
      },
    ]);
  }

  function removeTruckPerson(idx) {
    setTruckPeople((p) => p.filter((_, i) => i !== idx));
  }

  function updateTruckPerson(idx, patch) {
    setTruckPeople((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  async function refreshTruckStats(idx, departureOverride) {
    const code = normalizeEmployeeCode(truckPeople[idx]?.employeeId);
    const exitDate = String(departureOverride || truckDepartureDate || "").trim();
    if (!code || !exitDate) return;

    updateTruckPerson(idx, { _statsBusy: true });
    try {
      const arrivalDate = await getArrivalDate({ sid, employeeId: code });
      const daysWorked = arrivalDate ? await countDaysWorked({ sid, employeeId: code, fromISO: arrivalDate, toISO: exitDate }) : 0;
      updateTruckPerson(idx, { arrivalDate, daysWorked, _statsBusy: false });
    } catch (e) {
      updateTruckPerson(idx, { _statsBusy: false });
    }
  }

  async function autoFillTruckPerson(idx) {
    const code = normalizeEmployeeCode(truckPeople[idx]?.employeeId);
    if (!code) {
      updateTruckPerson(idx, { fullName: "", contractorId: "", contractorName: "", _source: "", arrivalDate: "", daysWorked: 0 });
      return;
    }

    updateTruckPerson(idx, { employeeId: code, _loading: true });
    try {
      const profile = await findWorkerProfile({ sid, employeeId: code });
      updateTruckPerson(idx, {
        employeeId: profile.employeeId,
        fullName: profile.fullName,
        contractorId: profile.contractorId,
        contractorName: profile.contractorName,
        _source: profile.source,
        _loading: false,
      });

      await refreshTruckStats(idx);
    } catch (e) {
      console.error(e);
      updateTruckPerson(idx, { _loading: false });
    }
  }

  const canSaveTruck = useMemo(() => {
    if (!truckDepartureDate || !U(truckDestination)) return false;
    const ids = truckPeople.map((x) => normalizeEmployeeCode(x.employeeId)).filter(Boolean);
    if (ids.length === 0) return false;
    if (ids.length !== truckPeople.length) return false;
    return true;
  }, [truckDepartureDate, truckDestination, truckPeople]);

  async function saveReturnTruck() {
    setTruckMsg("");
    if (!canSaveTruck) {
      setTruckMsg("❌ Revisa: destino, fecha, y todos los códigos deben estar llenos.");
      return;
    }

    setTruckBusy(true);
    try {
      const batch = writeBatch(db);

      const trucksCol = collection(db, "seasons", sid, "returnTrucks");
      const truckRef = doc(trucksCol);

      // normalizamos + aseguramos stats
      const cleanedPeople = [];
      for (const p of truckPeople) {
        const employeeId = normalizeEmployeeCode(p.employeeId);
        let arrivalDate = String(p.arrivalDate || "").trim();
        if (!arrivalDate) arrivalDate = await getArrivalDate({ sid, employeeId });

        const daysWorked = arrivalDate
          ? await countDaysWorked({ sid, employeeId, fromISO: arrivalDate, toISO: truckDepartureDate })
          : 0;

        cleanedPeople.push({
          employeeId,
          fullName: U(p.fullName || "-"),
          contractorId: String(p.contractorId || "SIN_CONTRATISTA"),
          contractorName: U(p.contractorName || "SIN CONTRATISTA"),
          arrivalDate: arrivalDate || "",
          daysWorked: Number(daysWorked || 0),
        });
      }

      batch.set(
        truckRef,
        {
          seasonId: sid,
          destination: U(truckDestination),
          departureDate: String(truckDepartureDate),
          notes: String(truckNotes || "").trim(),
          headcount: cleanedPeople.length,
          createdAt: serverTimestamp(),
          createdBy: userTag,
          updatedAt: serverTimestamp(),
          updatedBy: userTag,
        },
        { merge: true }
      );

      const peopleCol = collection(db, "seasons", sid, "returnTrucks", truckRef.id, "people");
      for (const person of cleanedPeople) {
        const pRef = doc(peopleCol, person.employeeId);
        batch.set(
          pRef,
          {
            ...person,
            truckId: truckRef.id,
            seasonId: sid,
            createdAt: serverTimestamp(),
            createdBy: userTag,
          },
          { merge: true }
        );

        // 1 baja por día por persona -> ID determinístico
        const bajasCol = collection(db, "seasons", sid, "bajas");
        const bajaId = `${person.employeeId}_${truckDepartureDate}`;
        const bajaRef = doc(bajasCol, bajaId);

        batch.set(
          bajaRef,
          {
            seasonId: sid,
            employeeId: person.employeeId,
            fullName: person.fullName,
            contractorId: person.contractorId,
            contractorName: person.contractorName,
            state: "",

            createdDateISO: todayISO(),
            exitDate: String(truckDepartureDate),
            motivo: "OTRO",
            area: null,
            observaciones: `CAMION_REGRESO | DESTINO=${U(truckDestination)} | TRUCK_ID=${truckRef.id}${
              truckNotes ? ` | ${truckNotes}` : ""
            }`,

            // NUEVO
            exitType: "RETURN_TRUCK",
            returnTruckId: truckRef.id,
            arrivalDate: person.arrivalDate || "",
            daysWorked: Number(person.daysWorked || 0),

            createdAt: serverTimestamp(),
            createdBy: userTag,
            updatedAt: serverTimestamp(),
            updatedBy: userTag,
          },
          { merge: true }
        );
      }

      await batch.commit();

      // ✅ liberar automáticamente ocupación en campamento
      await releaseCampOccupancyForEmployees(
        sid,
        cleanedPeople.map((p) => p.employeeId)
      );

      setTruckMsg(`✅ Camión registrado: ${truckRef.id}. Personas: ${cleanedPeople.length}. (Bajas generadas 1 por día)`);

      setTruckDestination("");
      setTruckDepartureDate(todayISO());
      setTruckNotes("");
      setTruckPeople([
        { employeeId: "", fullName: "", contractorId: "", contractorName: "", arrivalDate: "", daysWorked: 0, _loading: false, _source: "", _statsBusy: false },
      ]);
    } catch (e) {
      console.error(e);
      setTruckMsg("❌ No se pudo guardar el camión. Revisa permisos/reglas/índices.");
    } finally {
      setTruckBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Card principal: Bajas */}
      <div className="card p-6 space-y-4">
        <div className="text-xl font-extrabold">Bajas - Registrar</div>
        <div className="text-sm text-bay-text2">
          Guarda en <b>seasons/{sid}/bajas</b>. Regla: <b>1 baja por día por persona</b> (manual o camión).
        </div>

        {msg ? <div className="text-sm">{msg}</div> : null}

        <div className="text-xs text-bay-text2">
          Tip: escribe el código y sal del campo (TAB/CLICK) para que se jale el perfil. Los días trabajados se calculan con workdays.
        </div>
      </div>

      {/* CAPTURA BAJAS */}
      <div className="card p-6 space-y-4">
        <div className="text-lg font-extrabold">Captura</div>

        <div className="space-y-3">
          {rows.map((r, idx) => {
            const motivo = U(r.motivo);
            const showArea = motivo === "INCONFORMIDAD";

            return (
              <div
                key={`row-${idx}`}
                className="rounded-2xl border p-4 space-y-3"
                style={{ borderColor: "var(--border)" }}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="font-extrabold">Registro #{idx + 1}</div>
                  <div className="flex gap-2">
                    {rows.length > 1 ? (
                      <button className="btn btn-danger h-[36px] px-3" type="button" onClick={() => removeRow(idx)}>
                        Eliminar
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-start">
                  <div className="md:col-span-1">
                    <div className="label">Código</div>
                    <input
                      className="input"
                      placeholder="Ej: 1008"
                      value={r.employeeId}
                      onChange={(e) => updateRow(idx, { employeeId: e.target.value })}
                      onBlur={() => autoFill(idx)}
                    />

                    <div className="mt-1 text-[11px] text-bay-text2" style={{ minHeight: 16 }}>
                      {r._loading ? "Buscando..." : r._source ? `Fuente: ${r._source}` : <span style={{ visibility: "hidden" }}>Fuente: —</span>}
                    </div>
                  </div>

                  <div className="md:col-span-2">
                    <div className="label">Nombre completo</div>
                    <input className="input" value={r.fullName || ""} readOnly />
                  </div>

                  <div className="md:col-span-1">
                    <div className="label">Estado</div>
                    <input className="input" value={r.state || ""} readOnly />
                  </div>

                  <div className="md:col-span-1">
                    <div className="label">ID Contratista</div>
                    <input className="input" value={r.contractorId || ""} readOnly />
                  </div>

                  <div className="md:col-span-1">
                    <div className="label">Contratista</div>
                    <input className="input" value={r.contractorName || ""} readOnly />
                  </div>

                  {/* NUEVO: llegada + días */}
                  <div className="md:col-span-2">
                    <div className="label">Fecha llegada</div>
                    <input className="input" value={r.arrivalDate || ""} readOnly placeholder="(sin llegada)" />
                  </div>

                  <div className="md:col-span-2">
                    <div className="label">Días trabajados (llegada → salida)</div>
                    <input className="input" value={String(Number(r.daysWorked || 0))} readOnly />
                    <div className="mt-1 text-[11px] text-bay-text2" style={{ minHeight: 16 }}>
                      {r._statsBusy ? "Calculando..." : <span style={{ visibility: "hidden" }}>OK</span>}
                    </div>
                  </div>

                  <div className="md:col-span-2">
                    <div className="label">Fecha de registro</div>
                    <input className="input" type="date" value={r.createdDateISO} readOnly />
                  </div>

                  <div className="md:col-span-2">
                    <div className="label">Fecha de salida</div>
                    <input
                      className="input"
                      type="date"
                      value={r.exitDate}
                      onChange={(e) => updateRow(idx, { exitDate: e.target.value })}
                      onBlur={() => refreshStats(idx)}
                    />
                  </div>

                  <div className="md:col-span-2">
                    <div className="label">Motivo</div>
                    <select
                      className="input"
                      value={r.motivo}
                      onChange={(e) => {
                        const v = e.target.value;
                        updateRow(idx, { motivo: v, area: v === "INCONFORMIDAD" ? (r.area || "") : "" });
                      }}
                    >
                      {MOTIVOS.map((m) => (
                        <option key={`m-${m}`} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>

                  {showArea ? (
                    <div className="md:col-span-2">
                      <div className="label">Área (solo si es INCONFORMIDAD)</div>
                      <select className="input" value={r.area || ""} onChange={(e) => updateRow(idx, { area: e.target.value })}>
                        <option value="">Selecciona área</option>
                        {AREAS.map((a) => (
                          <option key={`a-${a}`} value={a}>
                            {a}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="md:col-span-2" />
                  )}

                  <div className="md:col-span-6">
                    <div className="label">Observaciones</div>
                    <textarea
                      className="input"
                      rows={2}
                      placeholder="Escribe observaciones (opcional)"
                      value={r.observaciones}
                      onChange={(e) => updateRow(idx, { observaciones: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex gap-2 flex-wrap">
          <button className="btn btn-status h-[44px] px-4" type="button" onClick={addRow}>
            + Agregar persona
          </button>
          <button className="btn-primary h-[44px] px-6" disabled={busy || !canSave} onClick={saveBajas}>
            {busy ? "Guardando..." : "Guardar bajas"}
          </button>
        </div>

        <div className="text-xs text-bay-text2">
          Se guarda con exitType=MANUAL. Documento ID: <b>employeeId_exitDate</b> (1 baja por día por persona).
        </div>
      </div>

      {/* CAMIONES DE REGRESO */}
      <div className="card p-6 space-y-4">
        <div className="text-xl font-extrabold">Camiones de regreso</div>
        <div className="text-sm text-bay-text2">
          Guarda en <b>seasons/{sid}/returnTrucks</b> y genera bajas (exitType=RETURN_TRUCK) respetando 1 baja por día por persona.
        </div>

        {truckMsg ? <div className="text-sm">{truckMsg}</div> : null}

        <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-start">
          <div className="md:col-span-2">
            <div className="label">Destino</div>
            <input className="input" placeholder="Ej: MIAHUATLAN, OAXACA" value={truckDestination} onChange={(e) => setTruckDestination(e.target.value)} />
          </div>

          <div className="md:col-span-2">
            <div className="label">Fecha salida camión</div>
            <input
              className="input"
              type="date"
              value={truckDepartureDate}
              onChange={(e) => setTruckDepartureDate(e.target.value)}
              onBlur={async () => {
                for (let i = 0; i < truckPeople.length; i++) {
                  await refreshTruckStats(i, truckDepartureDate);
                }
              }}
            />
          </div>

          <div className="md:col-span-2">
            <div className="label">Notas</div>
            <input className="input" placeholder="Opcional" value={truckNotes} onChange={(e) => setTruckNotes(e.target.value)} />
          </div>
        </div>

        <div className="rounded-2xl border p-4 space-y-3" style={{ borderColor: "var(--border)" }}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="font-extrabold">Lista de personas</div>
            <button className="btn btn-status h-[36px] px-3" type="button" onClick={addTruckPerson}>
              + Agregar persona
            </button>
          </div>

          <div className="space-y-3">
            {truckPeople.map((p, idx) => (
              <div key={`tp-${idx}`} className="grid grid-cols-1 md:grid-cols-8 gap-3 items-start">
                <div className="md:col-span-1">
                  <div className="label">Código</div>
                  <input
                    className="input"
                    placeholder="Ej: 1008"
                    value={p.employeeId}
                    onChange={(e) => updateTruckPerson(idx, { employeeId: e.target.value })}
                    onBlur={() => autoFillTruckPerson(idx)}
                  />

                  <div className="mt-1 text-[11px] text-bay-text2" style={{ minHeight: 16 }}>
                    {p._loading ? "Buscando..." : p._source ? `Fuente: ${p._source}` : <span style={{ visibility: "hidden" }}>Fuente: —</span>}
                  </div>
                </div>

                <div className="md:col-span-2">
                  <div className="label">Nombre completo</div>
                  <input className="input" value={p.fullName || ""} readOnly />
                </div>

                <div className="md:col-span-1">
                  <div className="label">ID Contratista</div>
                  <input className="input" value={p.contractorId || ""} readOnly />
                </div>

                <div className="md:col-span-2">
                  <div className="label">Contratista</div>
                  <div className="flex gap-2">
                    <input className="input" value={p.contractorName || ""} readOnly />
                    {truckPeople.length > 1 ? (
                      <button className="btn btn-danger h-[44px] px-3" type="button" onClick={() => removeTruckPerson(idx)}>
                        X
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="md:col-span-1">
                  <div className="label">Llegada</div>
                  <input className="input" value={p.arrivalDate || ""} readOnly />
                </div>

                <div className="md:col-span-1">
                  <div className="label">Días</div>
                  <input className="input" value={String(Number(p.daysWorked || 0))} readOnly />
                  <div className="mt-1 text-[11px] text-bay-text2" style={{ minHeight: 16 }}>
                    {p._statsBusy ? "Calculando..." : <span style={{ visibility: "hidden" }}>OK</span>}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="flex gap-2 flex-wrap">
            <button className="btn-primary h-[44px] px-6" disabled={truckBusy || !canSaveTruck} onClick={saveReturnTruck}>
              {truckBusy ? "Guardando..." : "Guardar camión"}
            </button>
          </div>

          <div className="text-xs text-bay-text2">
            Documento de baja generado por persona: <b>employeeId_departureDate</b> (exitType=RETURN_TRUCK).
          </div>
        </div>
      </div>
    </div>
  );
}