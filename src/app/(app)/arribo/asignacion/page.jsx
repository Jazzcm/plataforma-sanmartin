"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  addDoc,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useAuth } from "@/src/contexts/AuthContext";
import { useSeason } from "@/src/contexts/SeasonContext";

function todayISO() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function fmtOrigin(origin) {
  const o = origin || {};
  if (!o.state && !o.municipality) return "-";
  if (o.state && o.municipality) return `${o.state}, ${o.municipality}`;
  return o.state || o.municipality;
}

const MODULES = ["A", "B", "C", "D", "E", "F", "G"];
const ROOMS = Array.from({ length: 10 }, (_, i) => String(i + 1).padStart(2, "0"));

export default function ArriboAsignacionPage() {
  const { user } = useAuth();
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";
  const userTag = user?.email || user?.uid || "system";

  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  // Camiones recibidos
  const [receivedTrucks, setReceivedTrucks] = useState([]);
  const [selectedTruckId, setSelectedTruckId] = useState("");

  const selectedTruck = useMemo(
    () => receivedTrucks.find((t) => (t.truckId || t.id) === selectedTruckId) || null,
    [receivedTrucks, selectedTruckId]
  );

  // Contratistas (catálogo)
  const [contractors, setContractors] = useState([]);

  const contractorOptions = useMemo(() => {
    const list = [...(contractors || [])].map((c) => ({
      contractorId: c.contractorId || c.id,
      name: c.name || "",
    }));
    list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return list;
  }, [contractors]);

  // Personas del camión seleccionado
  const [people, setPeople] = useState([]);

  // ======= Rooms + Disponibilidad real =======
  const [rooms, setRooms] = useState([]); // docs de seasons/{sid}/rooms
  const [occMap, setOccMap] = useState({}); // { "A-01": ocupados, ... }

  // Formulario alta persona
  const [form, setForm] = useState({
    employeeCode: "",
    firstName: "",
    lastName: "",
    birthDate: "",
    gender: "H", // H/M
    state: "",
    municipality: "",
    contractorId: "",
    roomModule: "",
    roomNumber: "",
  });

  // =========================
  // Cargar camiones RECIBIDOS
  // =========================
  useEffect(() => {
    if (!sid) return;

    const qTrucks = query(collection(db, "seasons", sid, "trucks"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(
      qTrucks,
      (snap) => {
        const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const rec = all.filter((t) => String(t.status || "").toUpperCase() === "RECIBIDO");
        setReceivedTrucks(rec);

        if (selectedTruckId && !rec.some((t) => (t.truckId || t.id) === selectedTruckId)) {
          setSelectedTruckId("");
        }
      },
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar camiones recibidos. Revisa permisos/conexión.");
      }
    );

    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sid]);

  // =========================
  // Cargar contratistas
  // =========================
  useEffect(() => {
    if (!sid) return;

    const qCtr = query(collection(db, "seasons", sid, "contractors"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(
      qCtr,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setContractors(list.filter((c) => c.active !== false));
      },
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar contratistas. Revisa permisos/conexión.");
      }
    );

    return () => unsub();
  }, [sid]);

  // =========================
  // Cargar rooms (capacidad real)
  // =========================
  useEffect(() => {
    if (!sid) return;

    const qRooms = query(collection(db, "seasons", sid, "rooms"), orderBy("label", "asc"));
    const unsub = onSnapshot(
      qRooms,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setRooms(list.filter((r) => r.active !== false));
      },
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar rooms. Revisa permisos/conexión.");
      }
    );

    return () => unsub();
  }, [sid]);

  // =========================
  // Calcular OCUPACIÓN REAL:
  // - arrivalsPeople (por cuenta propia)
  // - trucks/*/people (personas por camión) de TODOS los camiones
  // =========================
  useEffect(() => {
    if (!sid) return;

    let unsubArrivalsPeople = null;
    let unsubsTruckPeople = [];

    function countFromSnap(snap, acc) {
      snap.docs.forEach((d) => {
        const data = d.data() || {};
        const label = data?.room?.label;
        if (!label) return;
        const k = String(label);
        acc[k] = (acc[k] || 0) + 1;
      });
    }

    let cacheArrivals = null;
    const cacheTrucks = new Map(); // truckId => snap

    function recompute() {
      const acc = {};
      if (cacheArrivals) countFromSnap(cacheArrivals, acc);
      for (const snap of cacheTrucks.values()) countFromSnap(snap, acc);
      setOccMap(acc);
    }

    // 1) arrivalsPeople
    const qA = query(collection(db, "seasons", sid, "arrivalsPeople"));
    unsubArrivalsPeople = onSnapshot(
      qA,
      (snap) => {
        cacheArrivals = snap;
        recompute();
      },
      (e) => console.error("arrivalsPeople occ error", e)
    );

    // 2) trucks (para sus subcolecciones people)
    const qT = query(collection(db, "seasons", sid, "trucks"));
    const unsubTrucks = onSnapshot(
      qT,
      (snap) => {
        const allTrucks = snap.docs.map((d) => d.id);

        for (const [tid] of cacheTrucks.entries()) {
          if (!allTrucks.includes(tid)) cacheTrucks.delete(tid);
        }

        // IMPORTANTE: cerrar listeners anteriores
        unsubsTruckPeople.forEach((u) => u && u());
        unsubsTruckPeople = [];

        allTrucks.forEach((truckId) => {
          const peopleCol = collection(db, "seasons", sid, "trucks", truckId, "people");
          const qP = query(peopleCol);
          const unsubP = onSnapshot(
            qP,
            (peopleSnap) => {
              cacheTrucks.set(truckId, peopleSnap);
              recompute();
            },
            (e) => console.error("truck people occ error", truckId, e)
          );
          unsubsTruckPeople.push(unsubP);
        });
      },
      (e) => console.error("trucks list occ error", e)
    );

    return () => {
      if (unsubArrivalsPeople) unsubArrivalsPeople();
      if (unsubTrucks) unsubTrucks();
      unsubsTruckPeople.forEach((u) => u && u());
    };
  }, [sid]);

  // =========================
  // Cargar people del camión seleccionado
  // =========================
  useEffect(() => {
    setPeople([]);
    if (!sid || !selectedTruckId) return;

    const peopleCol = collection(db, "seasons", sid, "trucks", selectedTruckId, "people");
    const qPeople = query(peopleCol, orderBy("createdAt", "desc"));

    const unsub = onSnapshot(
      qPeople,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setPeople(list);
      },
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar personas del camión. Revisa permisos/conexión.");
      }
    );

    return () => unsub();
  }, [sid, selectedTruckId]);

  // =========================
  // Helpers disponibilidad rooms
  // =========================
  function roomLabelFrom(module, number) {
    if (!module || !number) return "";
    return `${String(module).toUpperCase()}-${String(number).padStart(2, "0")}`;
  }

  function getRoomDocByLabel(label) {
    if (!label) return null;
    return rooms.find((r) => (r.label || r.id) === label || r.id === label) || null;
  }

  function roomOptionText(label) {
    const rm = getRoomDocByLabel(label);
    const cap = Number(rm?.capacity || 0);
    const occ = Number(occMap[label] || 0);
    const free = Math.max(0, cap - occ);
    const full = cap > 0 && free <= 0;
    if (!rm) return `${label}`;
    return `${label} — ${occ}/${cap} ${full ? "(LLENO)" : `(${free} disp.)`}`;
  }

  function isRoomFull(label) {
    const rm = getRoomDocByLabel(label);
    if (!rm) return false;
    const cap = Number(rm.capacity || 0);
    const occ = Number(occMap[label] || 0);
    return cap > 0 && occ >= cap;
  }

  // módulos disponibles (según rooms existentes)
  const availableModules = useMemo(() => {
    const set = new Set();
    rooms.forEach((r) => {
      const label = r.label || r.id;
      const m = String(label).split("-")[0];
      if (m) set.add(m);
    });
    const arr = Array.from(set);
    arr.sort((a, b) => String(a).localeCompare(String(b)));
    return arr.length ? arr : MODULES;
  }, [rooms]);

  // cuartos disponibles por módulo (según rooms existentes)
  const availableRoomNumbers = useMemo(() => {
    const m = form.roomModule;
    if (!m) return ROOMS;

    const nums = rooms
      .map((r) => r.label || r.id)
      .filter((label) => String(label).startsWith(`${m}-`))
      .map((label) => String(label).split("-")[1])
      .filter(Boolean);

    const unique = Array.from(new Set(nums));
    unique.sort((a, b) => String(a).localeCompare(String(b)));
    return unique.length ? unique : ROOMS;
  }, [rooms, form.roomModule]);

  // =========================
  // Helpers UI
  // =========================
  const selectedTruckLabel = useMemo(() => {
    if (!selectedTruck) return "";
    const id = selectedTruck.truckId || selectedTruck.id;
    const scheduled = selectedTruck.scheduledDate || "-";
    const arrival = selectedTruck.arrivalDate || "-";
    const origin = fmtOrigin(selectedTruck.origin);
    return `${id} — Prog: ${scheduled} — Llegó: ${arrival} — ${origin}`;
  }, [selectedTruck]);

  function setField(k, v) {
    setForm((prev) => ({ ...prev, [k]: v }));
  }

  function onSelectTruck(id) {
    setErr("");
    setSelectedTruckId(id);

    const t = receivedTrucks.find((x) => (x.truckId || x.id) === id);
    const o = t?.origin || {};
    setForm((prev) => ({
      ...prev,
      state: prev.state || (o.state || ""),
      municipality: prev.municipality || (o.municipality || ""),
      contractorId: prev.contractorId || "",
    }));
  }

  // =========================
  // Guardar persona
  // =========================
  async function addPerson(e) {
    e.preventDefault();
    if (!selectedTruckId) {
      setErr("Selecciona un camión recibido primero.");
      return;
    }

    const label = roomLabelFrom(form.roomModule, form.roomNumber);

    const payload = {
      truckId: selectedTruckId,

      employeeCode: String(form.employeeCode || "").trim() || null,
      firstName: String(form.firstName || "").trim().toUpperCase(),
      lastName: String(form.lastName || "").trim().toUpperCase(),
      birthDate: form.birthDate || null,
      gender: String(form.gender || "H").toUpperCase(),

      state: String(form.state || "").trim().toUpperCase(),
      municipality: String(form.municipality || "").trim().toUpperCase(),

      contractorId: form.contractorId || null,
      contractorName: contractorOptions.find((c) => c.contractorId === form.contractorId)?.name || null,

      room: {
        module: form.roomModule || null,
        number: form.roomNumber || null,
        label: label || null,
      },

      createdAt: serverTimestamp(),
      createdBy: userTag,
      updatedAt: serverTimestamp(),
      updatedBy: userTag,
    };

    if (!payload.firstName) return setErr("Captura el Nombre.");
    if (!payload.lastName) return setErr("Captura los Apellidos.");
    if (!payload.gender) return setErr("Selecciona el género.");
    if (!payload.state) return setErr("Captura el Estado de origen.");
    if (!payload.municipality) return setErr("Captura el Municipio.");
    if (!payload.contractorId) return setErr("Selecciona el Contratista.");
    if (!payload.room.module || !payload.room.number) return setErr("Selecciona el cuarto (módulo y número).");

    // disponibilidad real
    if (label && isRoomFull(label)) {
      return setErr(`El cuarto ${label} está LLENO. Selecciona otro.`);
    }

    setErr("");
    setBusy(true);
    try {
      const peopleCol = collection(db, "seasons", sid, "trucks", selectedTruckId, "people");
      await addDoc(peopleCol, payload);

      setForm((prev) => ({
        employeeCode: "",
        firstName: "",
        lastName: "",
        birthDate: "",
        gender: "H",
        state: prev.state || "",
        municipality: prev.municipality || "",
        contractorId: prev.contractorId || "",
        roomModule: "",
        roomNumber: "",
      }));
    } catch (e2) {
      console.error(e2);
      setErr("No se pudo guardar la persona. Revisa permisos/reglas.");
    } finally {
      setBusy(false);
    }
  }

  async function removePerson(personId) {
    const ok = window.confirm("¿Eliminar esta persona del camión?");
    if (!ok) return;

    setErr("");
    try {
      await deleteDoc(doc(db, "seasons", sid, "trucks", selectedTruckId, "people", personId));
    } catch (e) {
      console.error(e);
      setErr("No se pudo eliminar. Revisa permisos/reglas.");
    }
  }

  // =========================
  // FIX: Keys únicos en options
  // (esto elimina el error "two children with the same key")
  // =========================
  const roomNumberOptions = useMemo(() => {
    const module = String(form.roomModule || "").toUpperCase();
    const list = (availableRoomNumbers || []).map((num) => {
      const n = String(num).padStart(2, "0");
      const label = roomLabelFrom(module, n);
      const full = isRoomFull(label);
      return { num: n, label, full, key: `roomopt-${module}-${n}` };
    });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableRoomNumbers, form.roomModule, occMap, rooms]);

  return (
    <div className="space-y-5">
      {/* Encabezado */}
      <div className="card p-6">
        <div className="text-xl font-extrabold">Asignación</div>
        <div className="text-sm text-bay-text2 mt-1">
          Camiones recibidos → registra personas que llegaron en ese camión y asígnalas a un dormitorio.
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
          <div style={{ minWidth: 320 }}>
            <div className="label">Seleccionar camión recibido</div>
            <select className="input" value={selectedTruckId} onChange={(e) => onSelectTruck(e.target.value)}>
              <option value="">-- Seleccionar --</option>
              {receivedTrucks.map((t) => {
                const id = t.truckId || t.id;
                const origin = fmtOrigin(t.origin);
                const arrival = t.arrivalDate || "-";
                return (
                  <option key={`trk-${id}`} value={id}>
                    {id} — {arrival} — {origin}
                  </option>
                );
              })}
            </select>
          </div>

          {selectedTruck ? (
            <div>
              <div className="label">&nbsp;</div>
              <div className="h-[44px] flex items-end">
                <span className="chip" style={{ fontWeight: 900 }}>
                  {selectedTruckLabel}
                </span>
              </div>
            </div>
          ) : (
            <div />
          )}
        </div>
      </div>

      {err ? (
        <div className="card p-4 text-sm" style={{ borderColor: "rgba(220,38,38,.35)", background: "rgba(220,38,38,.06)" }}>
          <b style={{ color: "var(--danger)" }}>Error:</b> {err}
        </div>
      ) : null}

      {/* Form + Tabla */}
      {!selectedTruckId ? (
        <div className="card p-6 text-sm text-bay-text2">Selecciona un camión recibido para comenzar.</div>
      ) : (
        <div className="space-y-4">
          {/* Formulario alta */}
          <div
            className="card p-6"
            style={{
              borderColor: "rgba(16,185,129,.22)",
              background: "linear-gradient(180deg, rgba(16,185,129,.05), rgba(255,255,255,0))",
            }}
          >
            <div className="text-base font-extrabold">Registrar persona (camión {selectedTruckId})</div>

            <form onSubmit={addPerson} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <div className="label">Código de empleado</div>
                  <input className="input" value={form.employeeCode} onChange={(e) => setField("employeeCode", e.target.value)} placeholder="Opcional" />
                </div>

                <div>
                  <div className="label">Nombre</div>
                  <input className="input" value={form.firstName} onChange={(e) => setField("firstName", e.target.value)} placeholder="Ej: PEDRO" required />
                </div>

                <div>
                  <div className="label">Apellidos</div>
                  <input className="input" value={form.lastName} onChange={(e) => setField("lastName", e.target.value)} placeholder="Ej: LOPEZ PEREZ" required />
                </div>

                <div>
                  <div className="label">Fecha de nacimiento</div>
                  <input className="input" type="date" value={form.birthDate} onChange={(e) => setField("birthDate", e.target.value)} />
                </div>

                <div>
                  <div className="label">Género</div>
                  <select className="input" value={form.gender} onChange={(e) => setField("gender", e.target.value)}>
                    <option value="H">H</option>
                    <option value="M">M</option>
                  </select>
                </div>

                <div>
                  <div className="label">Estado de origen</div>
                  <input className="input" value={form.state} onChange={(e) => setField("state", e.target.value)} placeholder="Ej: OAXACA" required />
                </div>

                <div>
                  <div className="label">Municipio</div>
                  <input className="input" value={form.municipality} onChange={(e) => setField("municipality", e.target.value)} placeholder="Ej: MIAHUATLAN" required />
                </div>

                <div>
                  <div className="label">Contratista</div>
                  <select className="input" value={form.contractorId} onChange={(e) => setField("contractorId", e.target.value)} required>
                    <option value="">-- Seleccionar --</option>
                    {contractorOptions.map((c) => (
                      <option key={`ctr-${c.contractorId}`} value={c.contractorId}>
                        {c.contractorId} — {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="label">Cuarto (Módulo)</div>
                  <select
                    className="input"
                    value={form.roomModule}
                    onChange={(e) => {
                      const v = e.target.value;
                      setForm((prev) => ({ ...prev, roomModule: v, roomNumber: "" }));
                    }}
                    required
                  >
                    <option value="">-- Seleccionar --</option>
                    {availableModules.map((m) => (
                      <option key={`mod-${m}`} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="label">Cuarto (No.)</div>
                  <select
                    className="input"
                    value={form.roomNumber}
                    onChange={(e) => setField("roomNumber", e.target.value)}
                    required
                    disabled={!form.roomModule}
                  >
                    <option key="roomnum-placeholder" value="">
                      {form.roomModule ? "-- Seleccionar --" : "Selecciona primero módulo"}
                    </option>

                    {/* ✅ KEYS ÚNICOS (ya no habrá r-) */}
                    {roomNumberOptions.map((opt) => (
                      <option key={opt.key} value={opt.num} disabled={opt.full}>
                        {roomOptionText(opt.label)}
                      </option>
                    ))}
                  </select>

                  <div className="text-[11px] text-bay-text2 mt-1">La disponibilidad se calcula en tiempo real (Personas + Camiones).</div>
                </div>

                <div>
                  <div className="label">&nbsp;</div>
                  <div className="flex items-end h-[44px]">
                    <button disabled={busy} className="btn-primary h-[44px] px-6 w-full md:w-auto">
                      {busy ? "Guardando..." : "Guardar"}
                    </button>
                  </div>
                </div>
              </div>

              <div className="text-xs text-bay-text2">
                Fecha actual: <b>{todayISO()}</b> (el registro se guarda en el camión seleccionado).
              </div>
            </form>
          </div>

          {/* Tabla personas */}
          <div className="card p-6">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <div className="text-base font-extrabold">Personas registradas en este camión</div>
                <div className="text-sm text-bay-text2">
                  Ruta — <code>{`seasons/${sid}/trucks/${selectedTruckId}/people`}</code>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="chip" style={{ fontWeight: 900 }}>
                  Total: {people.length}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto mt-4">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th className="py-2 pr-3">Código</th>
                    <th className="py-2 pr-3">Nombre</th>
                    <th className="py-2 pr-3">Apellidos</th>
                    <th className="py-2 pr-3">Nacimiento</th>
                    <th className="py-2 pr-3">Género</th>
                    <th className="py-2 pr-3">Estado</th>
                    <th className="py-2 pr-3">Municipio</th>
                    <th className="py-2 pr-3">Contratista</th>
                    <th className="py-2 pr-3">Cuarto</th>
                    <th className="py-2 pr-3">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {people.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-4 text-bay-text2">
                        Aún no hay personas registradas para este camión.
                      </td>
                    </tr>
                  ) : (
                    people.map((p) => (
                      <tr key={`p-${p.id}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                        <td className="py-2 pr-3 align-middle">{p.employeeCode || "-"}</td>
                        <td className="py-2 pr-3 align-middle font-semibold">{p.firstName || "-"}</td>
                        <td className="py-2 pr-3 align-middle">{p.lastName || "-"}</td>
                        <td className="py-2 pr-3 align-middle">{p.birthDate || "-"}</td>
                        <td className="py-2 pr-3 align-middle">
                          <span className="chip">{(p.gender || "-").toString().toUpperCase()}</span>
                        </td>
                        <td className="py-2 pr-3 align-middle">{p.state || "-"}</td>
                        <td className="py-2 pr-3 align-middle">{p.municipality || "-"}</td>
                        <td className="py-2 pr-3 align-middle">
                          <span className="chip" style={{ fontWeight: 800 }}>
                            {(p.contractorId || "-")}
                            {p.contractorName ? ` — ${p.contractorName}` : ""}
                          </span>
                        </td>
                        <td className="py-2 pr-3 align-middle">
                          <span
                            className="chip"
                            style={{
                              fontWeight: 900,
                              borderColor: "rgba(37,99,235,.25)",
                              background: "rgba(37,99,235,.06)",
                            }}
                          >
                            {p?.room?.label || "-"}
                          </span>
                        </td>
                        <td className="py-2 pr-3 align-middle">
                          <button
                            type="button"
                            className="btn btn-status h-[40px] px-4"
                            onClick={() => removePerson(p.id)}
                            style={{ borderColor: "rgba(220,38,38,.35)", color: "var(--danger)" }}
                          >
                            Eliminar
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
