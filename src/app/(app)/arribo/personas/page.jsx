"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useAuth } from "@/src/contexts/AuthContext";
import { useSeason } from "@/src/contexts/SeasonContext";

const NO_CONTRACTOR_ID = "SIN_CONTRATISTA";

function todayISO() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** Convierte string | Date | Firestore Timestamp -> Date|null */
function toDateSafe(v) {
  if (!v) return null;
  if (typeof v === "object" && v?.seconds != null) return new Date(v.seconds * 1000);
  if (typeof v?.toDate === "function") return v.toDate();
  if (v instanceof Date) return v;
  if (typeof v === "string") {
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function fmtDateMX(v) {
  const d = toDateSafe(v);
  if (!d) return "-";
  return d.toLocaleDateString("es-MX");
}

function contractorLabelFromRow(r) {
  const c = r.contractor || {};
  if (!c?.contractorId || c?.contractorId === NO_CONTRACTOR_ID) return "SIN CONTRATISTA";
  const name = (c.name || "").trim();
  const id = (c.contractorId || "").trim();
  return name ? `${name}${id ? ` (${id})` : ""}` : id || "SIN CONTRATISTA";
}

function roomLabelFromRow(r) {
  const label = r?.room?.label;
  return label ? String(label) : "-";
}

function splitRoomLabel(label) {
  // "A-01" => { module:"A", number:"01" }
  if (!label) return { module: "", number: "" };
  const s = String(label).trim();
  const parts = s.split("-");
  if (parts.length >= 2) return { module: parts[0], number: parts[1] };
  return { module: s, number: "" };
}

export default function ArriboPersonasPage() {
  const { user } = useAuth();
  const { seasonId } = useSeason();

  const sid = seasonId || "2026-1";
  const userTag = user?.email || user?.uid || "system";

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // ======= Catálogo de contratistas =======
  const [contractors, setContractors] = useState([]);

  useEffect(() => {
    if (!sid) return;

    const qCons = query(collection(db, "seasons", sid, "contractors"), orderBy("name", "asc"));
    const unsub = onSnapshot(
      qCons,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setContractors(list);
      },
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar contratistas. Revisa permisos/conexión.");
      }
    );

    return () => unsub();
  }, [sid]);

  // ======= Catálogo de cuartos (rooms) =======
  const [rooms, setRooms] = useState([]);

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

  // ======= Form (persona) =======
  const [date, setDate] = useState(todayISO());
  const [employeeCode, setEmployeeCode] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [gender, setGender] = useState("H"); // H/M
  const [birthDate, setBirthDate] = useState("");
  const [contractorId, setContractorId] = useState(NO_CONTRACTOR_ID);

  // ✅ Layout: módulo + cuarto (número)
  const [roomModule, setRoomModule] = useState(""); // A,B,C...
  const [roomNumber, setRoomNumber] = useState(""); // "01".."10"

  const contractorSelected = useMemo(() => {
    if (!contractorId || contractorId === NO_CONTRACTOR_ID) return null;
    return contractors.find((c) => (c.contractorId || c.id) === contractorId) || null;
  }, [contractorId, contractors]);

  const availableModules = useMemo(() => {
    const set = new Set();
    for (const r of rooms) {
      const m = String(r.module || "").toUpperCase().trim();
      if (m) set.add(m);
      else {
        const label = r.label || r.id;
        const sp = splitRoomLabel(label);
        if (sp.module) set.add(String(sp.module).toUpperCase());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rooms]);

  const roomsByModule = useMemo(() => {
    const m = String(roomModule || "").toUpperCase();
    const list = rooms
      .filter((r) => String(r.module || splitRoomLabel(r.label || r.id).module || "").toUpperCase() === m)
      .sort((a, b) => String(a.label || a.id).localeCompare(String(b.label || b.id)));
    return list;
  }, [rooms, roomModule]);

  const selectedRoomLabel = useMemo(() => {
    if (!roomModule || !roomNumber) return "";
    const label = `${String(roomModule).toUpperCase()}-${String(roomNumber).padStart(2, "0")}`;
    return label;
  }, [roomModule, roomNumber]);

  const selectedRoom = useMemo(() => {
    if (!selectedRoomLabel) return null;
    return rooms.find((x) => (x.label || x.id) === selectedRoomLabel || x.id === selectedRoomLabel) || null;
  }, [rooms, selectedRoomLabel]);

  function buildRoomPayloadFromRoomDoc(roomDoc) {
    if (!roomDoc) return null;
    const mod = String(roomDoc.module || splitRoomLabel(roomDoc.label || roomDoc.id).module || "").toUpperCase();
    const num = String(roomDoc.number || splitRoomLabel(roomDoc.label || roomDoc.id).number || "");
    const label = String(roomDoc.label || roomDoc.id || `${mod}-${num}`);

    return {
      module: mod,
      number: num,
      label,
      createdAt: serverTimestamp(),
      createdBy: userTag,
      updatedAt: serverTimestamp(),
      updatedBy: userTag,
    };
  }

  // ======= Historial =======
  const [rows, setRows] = useState([]);

  useEffect(() => {
    if (!sid) return;

    const qPeople = query(collection(db, "seasons", sid, "arrivalsPeople"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(
      qPeople,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setRows(list);
      },
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar arrivalsPeople. Revisa permisos/conexión.");
      }
    );

    return () => unsub();
  }, [sid]);

  // ✅ Ocupación real por cuarto (arrivalsPeople.room.label)
  const roomOccupancy = useMemo(() => {
    const map = {};
    for (const r of rows) {
      const label = r?.room?.label;
      if (!label) continue;
      const k = String(label);
      map[k] = (map[k] || 0) + 1;
    }
    return map;
  }, [rows]);

  function roomOptionText(rm) {
    const label = rm.label || rm.id;
    const cap = Number(rm.capacity || 0);
    const occ = Number(roomOccupancy[label] || 0);
    const free = Math.max(0, cap - occ);
    const full = cap > 0 && free <= 0;
    return `${label} — ${occ}/${cap} ${full ? "(LLENO)" : `(${free} disp.)`}`;
  }

  function isRoomFull(label, currentLabel) {
    const rm = rooms.find((x) => (x.label || x.id) === label || x.id === label);
    if (!rm) return false;
    const cap = Number(rm.capacity || 0);
    const occ = Number(roomOccupancy[rm.label || rm.id] || 0);
    const isFull = cap > 0 && occ >= cap;

    if (currentLabel && (rm.label || rm.id) === currentLabel) return false;
    return isFull;
  }

  // ======= Estado de edición (código + cuarto) =======
  const [editingId, setEditingId] = useState("");
  const [editingCode, setEditingCode] = useState("");
  const [editingRoomModule, setEditingRoomModule] = useState("");
  const [editingRoomNumber, setEditingRoomNumber] = useState("");

  function startEdit(r) {
    setEditingId(r.id);
    setEditingCode(r.employeeCode || "");
    const sp = splitRoomLabel(r?.room?.label || "");
    setEditingRoomModule(sp.module || "");
    setEditingRoomNumber(sp.number || "");
    setErr("");
  }

  function cancelEdit() {
    setEditingId("");
    setEditingCode("");
    setEditingRoomModule("");
    setEditingRoomNumber("");
    setErr("");
  }

  async function saveEdit(r) {
    setErr("");
    try {
      const updates = {
        employeeCode: (editingCode || "").trim(),
        updatedAt: serverTimestamp(),
        updatedBy: userTag,
      };

      const currentRoomLabel = r?.room?.label ? String(r.room.label) : "";

      if (!editingRoomModule || !editingRoomNumber) {
        updates.room = null;
      } else {
        const label = `${String(editingRoomModule).toUpperCase()}-${String(editingRoomNumber).padStart(2, "0")}`;

        if (isRoomFull(label, currentRoomLabel)) {
          setErr(`El cuarto ${label} ya está lleno. Elige otro.`);
          return;
        }

        const rd = rooms.find((x) => (x.label || x.id) === label || x.id === label) || null;
        updates.room = buildRoomPayloadFromRoomDoc(rd);
      }

      await updateDoc(doc(db, "seasons", sid, "arrivalsPeople", r.id), updates);
      cancelEdit();
    } catch (e) {
      console.error(e);
      setErr("No se pudo actualizar. Revisa permisos/reglas.");
    }
  }

  async function savePerson(e) {
    e.preventDefault();
    setErr("");
    setBusy(true);

    try {
      if (selectedRoomLabel && isRoomFull(selectedRoomLabel, null)) {
        setErr(`El cuarto ${selectedRoomLabel} ya está lleno. Elige otro.`);
        setBusy(false);
        return;
      }

      const payload = {
        date,
        employeeCode: (employeeCode || "").trim(),
        firstName: (firstName || "").trim().toUpperCase(),
        lastName: (lastName || "").trim().toUpperCase(),
        gender: gender === "M" ? "M" : "H",
        birthDate: birthDate || "",

        contractor:
          contractorId && contractorId !== NO_CONTRACTOR_ID
            ? {
                contractorId: contractorSelected?.contractorId || contractorSelected?.id || contractorId,
                name: contractorSelected?.name || "",
              }
            : { contractorId: NO_CONTRACTOR_ID, name: "SIN CONTRATISTA" },

        ...(selectedRoom ? { room: buildRoomPayloadFromRoomDoc(selectedRoom) } : {}),

        createdAt: serverTimestamp(),
        createdBy: userTag,
        updatedAt: serverTimestamp(),
        updatedBy: userTag,
      };

      await addDoc(collection(db, "seasons", sid, "arrivalsPeople"), payload);

      setEmployeeCode("");
      setFirstName("");
      setLastName("");
      setGender("H");
      setBirthDate("");
      setContractorId(NO_CONTRACTOR_ID);
      setRoomModule("");
      setRoomNumber("");
    } catch (e2) {
      console.error(e2);
      setErr("No se pudo guardar la persona. Revisa permisos/reglas o conexión.");
    } finally {
      setBusy(false);
    }
  }

  async function removeRow(id) {
    const ok = window.confirm("¿Eliminar este registro?");
    if (!ok) return;

    setErr("");
    try {
      await deleteDoc(doc(db, "seasons", sid, "arrivalsPeople", id));
      if (editingId === id) cancelEdit();
    } catch (e) {
      console.error(e);
      setErr("No se pudo eliminar. Revisa permisos/reglas.");
    }
  }

  // si cambia módulo en alta, limpiamos número
  useEffect(() => {
    setRoomNumber("");
  }, [roomModule]);

  const EDIT_MODULE_W = "w-[70px]";
  const EDIT_ROOM_W = "w-[190px]";

  return (
    <div className="space-y-4">
      {/* ALTA */}
      <div className="card p-5">
        <div className="text-lg font-bold">Arribo - Personas</div>
        <div className="text-sm text-bay-text2">
          Ruta: <code>{`seasons/${sid}/arrivalsPeople`}</code>
        </div>

        <form onSubmit={savePerson} className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <div className="label">Fecha</div>
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </div>

          <div>
            <div className="label">Código de empleado</div>
            <input className="input" value={employeeCode} onChange={(e) => setEmployeeCode(e.target.value)} placeholder="Opcional" />
          </div>

          <div>
            <div className="label">Género</div>
            <select className="input" value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="H">H</option>
              <option value="M">M</option>
            </select>
          </div>

          <div>
            <div className="label">Nombre</div>
            <input className="input" value={firstName} onChange={(e) => setFirstName(e.target.value)} placeholder="Ej: PEDRO" required />
          </div>

          <div>
            <div className="label">Apellidos</div>
            <input className="input" value={lastName} onChange={(e) => setLastName(e.target.value)} placeholder="Ej: LOPEZ LOPEZ" required />
          </div>

          <div>
            <div className="label">Fecha de nacimiento</div>
            <input className="input" type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
          </div>

          {/* Contratista */}
          <div>
            <div className="label">Contratista</div>
            <select className="input" value={contractorId} onChange={(e) => setContractorId(e.target.value)}>
              <option value={NO_CONTRACTOR_ID}>SIN CONTRATISTA</option>
              {contractors.map((c) => {
                const id = c.contractorId || c.id;
                return (
                  <option key={id} value={id}>
                    {c.name || id}
                  </option>
                );
              })}
            </select>
          </div>

          {/* ✅ Módulo + Cuarto + Guardar con MISMO ANCHO (simétricos) */}
          <div className="md:col-span-2">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="w-full">
                <div className="label">Módulo (opcional)</div>
                <select className="input w-full" value={roomModule} onChange={(e) => setRoomModule(e.target.value)}>
                  <option value="">--</option>
                  {availableModules.map((m) => (
                    <option key={`mod-${m}`} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div className="w-full">
                <div className="label">Cuarto (opcional)</div>
                <select
                  className="input w-full"
                  value={roomNumber}
                  onChange={(e) => setRoomNumber(e.target.value)}
                  disabled={!roomModule}
                >
                  <option value="">{roomModule ? "--" : "Selecciona módulo"}</option>
                  {roomsByModule.map((rm) => {
                    const label = rm.label || rm.id;
                    const sp = splitRoomLabel(label);
                    const num = sp.number || rm.number || "";
                    const full = isRoomFull(label, null);
                    return (
                      <option key={`room-${rm.id}`} value={String(num)} disabled={full}>
                        {roomOptionText(rm)}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="w-full flex items-end">
                <button disabled={busy} className="btn-primary h-[44px] px-10 w-full">
                  {busy ? "Guardando..." : "Guardar"}
                </button>
              </div>
            </div>

            <div className="text-xs text-bay-text2 mt-2">
              La disponibilidad se calcula en tiempo real con base en cuántas personas ya tienen asignado ese cuarto.
            </div>
          </div>
        </form>
      </div>

      {err ? (
        <div className="card p-4 text-sm" style={{ borderColor: "rgba(220,38,38,.35)", background: "rgba(220,38,38,.06)" }}>
          <b style={{ color: "var(--danger)" }}>Error:</b> {err}
        </div>
      ) : null}

      {/* LISTA */}
      <div className="card p-5">
        <div className="text-sm text-bay-text2 mb-3">Historial — arrivalsPeople</div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2 pr-3">Fecha</th>
                <th className="py-2 pr-3">Código</th>
                <th className="py-2 pr-3">Nombre</th>
                <th className="py-2 pr-3">Apellidos</th>
                <th className="py-2 pr-3">Género</th>
                <th className="py-2 pr-3">Nacimiento</th>
                <th className="py-2 pr-3">Contratista</th>
                <th className="py-2 pr-3">Cuarto</th>
                <th className="py-2 pr-3">Acciones</th>
              </tr>
            </thead>

            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-4 text-bay-text2">
                    Aún no hay registros.
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const isEditing = editingId === r.id;
                  const codeDisplay = (r.employeeCode || "").trim() ? r.employeeCode : "-";
                  const currentRoomLabel = r?.room?.label ? String(r.room.label) : "";

                  const editRoomsByModule = rooms
                    .filter(
                      (rm) =>
                        String(rm.module || splitRoomLabel(rm.label || rm.id).module || "").toUpperCase() ===
                        String(editingRoomModule || "").toUpperCase()
                    )
                    .sort((a, b) => String(a.label || a.id).localeCompare(String(b.label || b.id)));

                  return (
                    <tr key={r.id} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="py-3 pr-3 align-middle">{fmtDateMX(r.date)}</td>

                      <td className="py-3 pr-3 align-middle">
                        {!isEditing ? (
                          <span className="chip" style={{ fontWeight: 700 }}>
                            {codeDisplay}
                          </span>
                        ) : (
                          <input
                            className="input h-[38px] w-[180px]"
                            value={editingCode}
                            onChange={(e) => setEditingCode(e.target.value)}
                            placeholder="Ej: 12345"
                            autoFocus
                          />
                        )}
                      </td>

                      <td className="py-3 pr-3 align-middle font-semibold">{r.firstName || "-"}</td>
                      <td className="py-3 pr-3 align-middle">{r.lastName || "-"}</td>
                      <td className="py-3 pr-3 align-middle">
                        <span className="chip">{r.gender || "-"}</span>
                      </td>
                      <td className="py-3 pr-3 align-middle">{fmtDateMX(r.birthDate)}</td>

                      <td className="py-3 pr-3 align-middle">
                        <span className="text-bay-text2" style={{ fontWeight: 600 }}>
                          {contractorLabelFromRow(r)}
                        </span>
                      </td>

                      <td className="py-3 pr-3 align-middle">
                        {!isEditing ? (
                          <span className="chip" style={{ fontWeight: 800 }}>
                            {roomLabelFromRow(r)}
                          </span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <select
                              className={`input h-[38px] ${EDIT_MODULE_W}`}
                              value={editingRoomModule}
                              onChange={(e) => {
                                setEditingRoomModule(e.target.value);
                                setEditingRoomNumber("");
                              }}
                            >
                              <option value="">--</option>
                              {availableModules.map((m) => (
                                <option key={`edit-mod-${r.id}-${m}`} value={m}>
                                  {m}
                                </option>
                              ))}
                            </select>

                            <select
                              className={`input h-[38px] ${EDIT_ROOM_W}`}
                              value={editingRoomNumber}
                              onChange={(e) => setEditingRoomNumber(e.target.value)}
                              disabled={!editingRoomModule}
                            >
                              <option value="">--</option>
                              {editRoomsByModule.map((rm) => {
                                const label = rm.label || rm.id;
                                const sp = splitRoomLabel(label);
                                const num = sp.number || rm.number || "";
                                const full = isRoomFull(label, currentRoomLabel);
                                return (
                                  <option key={`edit-room-${r.id}-${rm.id}`} value={String(num)} disabled={full}>
                                    {roomOptionText(rm)}
                                  </option>
                                );
                              })}
                            </select>
                          </div>
                        )}
                      </td>

                      <td className="py-3 pr-3 align-middle">
                        <div className="flex items-center gap-2 flex-wrap">
                          {!isEditing ? (
                            <button type="button" className="btn btn-status h-[40px] px-4" onClick={() => startEdit(r)}>
                              Editar
                            </button>
                          ) : (
                            <>
                              <button type="button" className="btn-primary h-[40px] px-4" onClick={() => saveEdit(r)}>
                                Guardar
                              </button>
                              <button type="button" className="btn btn-status h-[40px] px-4" onClick={cancelEdit}>
                                Cancelar
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            className="btn btn-status h-[40px] px-4"
                            onClick={() => removeRow(r.id)}
                            style={{ borderColor: "rgba(220,38,38,.35)", color: "var(--danger)" }}
                          >
                            Eliminar
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-2 text-xs text-bay-text2">
          Tip: “Editar” habilita el <b>código</b> y la <b>asignación de cuarto</b>. Los cuartos llenos se bloquean automáticamente.
        </div>
      </div>
    </div>
  );
}
