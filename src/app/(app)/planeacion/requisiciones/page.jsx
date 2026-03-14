"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useAuth } from "@/src/contexts/AuthContext";
import { useSeason } from "@/src/contexts/SeasonContext";

const SPECIAL_REQ_ID = "SIN_REQUISICION";

function pad2(n) {
  return String(n).padStart(2, "0");
}

function todayISO() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export default function PlaneacionRequisicionesPage() {
  const { user } = useAuth();
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";

  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [qText, setQText] = useState("");

  // Form
  const [requestDate, setRequestDate] = useState(todayISO());
  const [neededDate, setNeededDate] = useState(todayISO());
  const [crop, setCrop] = useState("");
  const [area, setArea] = useState("");
  const [quantity, setQuantity] = useState(0);
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (!sid) return;
    const q = query(collection(db, "seasons", sid, "requisitions"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setRows(list);
      },
      (e) => {
        console.error(e);
        setErr("No se pudo leer requisiciones. Revisa conexión/permisos.");
      }
    );
    return () => unsub();
  }, [sid]);

  async function createReq(e) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const counterRef = doc(db, "seasons", sid, "counters", "requisitions");

      await runTransaction(db, async (tx) => {
        const counterSnap = await tx.get(counterRef);

        let next = 1;
        if (!counterSnap.exists()) {
          tx.set(counterRef, { next: 2, updatedAt: serverTimestamp() });
          next = 1;
        } else {
          const data = counterSnap.data();
          next = Number(data?.next || 1);
          tx.update(counterRef, { next: next + 1, updatedAt: serverTimestamp() });
        }

        const reqId = `REQ-${sid}-${pad2(next)}`;
        const reqRef = doc(db, "seasons", sid, "requisitions", reqId);

        const qty = Math.max(0, Number(quantity || 0));

        tx.set(
          reqRef,
          {
            reqId,
            requestDate,
            neededDate,
            crop: (crop || "").trim(),
            area: (area || "").trim(),
            quantity: qty,
            covered: 0,
            status: "PENDIENTE",
            notes: (notes || "").trim(),
            createdAt: serverTimestamp(),
            createdBy: user?.email || user?.uid || "system",
            updatedAt: serverTimestamp(),
            updatedBy: user?.email || user?.uid || "system",
          },
          { merge: true }
        );
      });

      // Limpieza mínima
      setCrop("");
      setArea("");
      setQuantity(0);
      setNotes("");
    } catch (e2) {
      console.error(e2);
      setErr("No se pudo crear la requisición. Revisa permisos/reglas o conexión.");
    } finally {
      setBusy(false);
    }
  }

  async function removeReq(reqId) {
    // ✅ Bloqueo UI extra por seguridad (SIN_REQUISICION no se borra)
    if (reqId === SPECIAL_REQ_ID) {
      window.alert("SIN_REQUISICION es una requisición del sistema y no se puede eliminar.");
      return;
    }

    const ok = window.confirm(`¿Eliminar la requisición ${reqId}?\n\nEsto borrará el documento en Firestore.`);
    if (!ok) return;

    setErr("");
    try {
      await deleteDoc(doc(db, "seasons", sid, "requisitions", reqId));
    } catch (e) {
      console.error(e);
      setErr("No se pudo eliminar. Revisa permisos/reglas.");
    }
  }

  async function editReq(req) {
    // ✅ Bloqueo UI extra por seguridad (SIN_REQUISICION no se edita)
    if (req?.reqId === SPECIAL_REQ_ID || req?.id === SPECIAL_REQ_ID) {
      window.alert("SIN_REQUISICION es una requisición del sistema y no se puede editar.");
      return;
    }

    try {
      const ref = doc(db, "seasons", sid, "requisitions", req.reqId);
      const snap = await getDoc(ref);
      const current = snap.data() || {};

      const newNotes = window.prompt("Editar notas:", current.notes || "");
      if (newNotes === null) return;

      await updateDoc(ref, {
        notes: String(newNotes),
        updatedAt: serverTimestamp(),
        updatedBy: user?.email || user?.uid || "system",
      });
    } catch (e) {
      console.error(e);
      setErr("No se pudo editar la requisición.");
    }
  }

  const filtered = useMemo(() => {
    const t = (qText || "").trim().toLowerCase();
    if (!t) return rows;

    return rows.filter((r) => {
      const reqId = String(r.reqId || r.id || "").toLowerCase();
      const crop = String(r.crop || "").toLowerCase();
      const area = String(r.area || "").toLowerCase();
      const status = String(r.status || "").toLowerCase();
      return reqId.includes(t) || crop.includes(t) || area.includes(t) || status.includes(t);
    });
  }, [rows, qText]);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="card p-5 flex items-center justify-between gap-4 flex-wrap">
        <div>
          <div className="text-lg font-bold">Planeación - Requisiciones</div>
          <div className="text-sm text-bay-text2">Temporada: {sid}</div>
        </div>

        <input
          className="input"
          style={{ width: 320 }}
          placeholder="Buscar (REQ, cultivo, área, estatus...)"
          value={qText}
          onChange={(e) => setQText(e.target.value)}
        />
      </div>

      {err ? (
        <div
          className="card p-4 text-sm"
          style={{
            borderColor: "rgba(220,38,38,.35)",
            background: "rgba(220,38,38,.06)",
          }}
        >
          <b style={{ color: "var(--danger)" }}>Error:</b> {err}
        </div>
      ) : null}

      {/* Form */}
      <div className="card p-5">
        <div className="text-sm text-bay-text2 mb-3">
          Ruta: <code>{`seasons/${sid}/requisitions`}</code>
        </div>

        <form onSubmit={createReq} className="grid gap-3" style={{ gridTemplateColumns: "repeat(12, 1fr)" }}>
          <div style={{ gridColumn: "span 2" }}>
            <div className="label">Fecha requisición</div>
            <input className="input" type="date" value={requestDate} onChange={(e) => setRequestDate(e.target.value)} required />
          </div>

          <div style={{ gridColumn: "span 2" }}>
            <div className="label">Fecha requerida</div>
            <input className="input" type="date" value={neededDate} onChange={(e) => setNeededDate(e.target.value)} required />
          </div>

          <div style={{ gridColumn: "span 3" }}>
            <div className="label">Cultivo</div>
            <input className="input" value={crop} onChange={(e) => setCrop(e.target.value)} placeholder="Ej: Uva" required />
          </div>

          <div style={{ gridColumn: "span 3" }}>
            <div className="label">Área</div>
            <input className="input" value={area} onChange={(e) => setArea(e.target.value)} placeholder="Ej: Bloque A" required />
          </div>

          <div style={{ gridColumn: "span 2" }}>
            <div className="label">Personas</div>
            <input className="input" type="number" min={0} value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
          </div>

          <div style={{ gridColumn: "span 10" }}>
            <div className="label">Notas</div>
            <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Opcional" />
          </div>

          <div style={{ gridColumn: "span 2" }} className="flex items-end justify-end">
            <button disabled={busy} className="btn-primary h-[44px] px-10">
              {busy ? "Creando..." : "Crear"}
            </button>
          </div>
        </form>
      </div>

      {/* List */}
      <div className="card p-5">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2 pr-3 font-semibold text-bay-text2">Requisición</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Req</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Necesaria</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Cultivo</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Área</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Personas</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Cubierta</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Faltante</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Estatus</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Acciones</th>
              </tr>
            </thead>

            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-4 text-bay-text2">
                    Aún no hay requisiciones (o no hay resultados con el filtro).
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const reqId = r.reqId || r.id;
                  const isSystem = reqId === SPECIAL_REQ_ID;

                  const qty = Number(r.quantity || 0);
                  const covered = Number(r.covered || 0);
                  const remaining = Math.max(0, qty - covered);

                  return (
                    <tr key={reqId} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="py-3 pr-3 align-middle font-semibold">{reqId}</td>
                      <td className="py-3 pr-3 align-middle">{r.requestDate || "-"}</td>
                      <td className="py-3 pr-3 align-middle">{r.neededDate || "-"}</td>
                      <td className="py-3 pr-3 align-middle">{r.crop || "-"}</td>
                      <td className="py-3 pr-3 align-middle">{r.area || "-"}</td>
                      <td className="py-3 pr-3 align-middle">{qty}</td>
                      <td className="py-3 pr-3 align-middle">{covered}</td>
                      <td className="py-3 pr-3 align-middle">{remaining}</td>

                      <td className="py-3 pr-3 align-middle">
                        <span className="chip">{(r.status || "-").replace("_", " ")}</span>
                      </td>

                      <td className="py-3 pr-3 align-middle">
                        {isSystem ? (
                          <div className="text-xs text-bay-text2">Sistema (solo lectura)</div>
                        ) : (
                          <div className="flex items-center gap-2 flex-wrap min-h-[44px]">
                            <button
                              type="button"
                              className="btn btn-status h-[40px] px-4"
                              onClick={() => editReq(r)}
                            >
                              Editar
                            </button>

                            <button
                              type="button"
                              className="btn btn-status h-[40px] px-4"
                              onClick={() => removeReq(reqId)}
                              style={{
                                borderColor: "rgba(220,38,38,.35)",
                                color: "var(--danger)",
                              }}
                            >
                              Eliminar
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-3 text-xs text-bay-text2">
          Nota: <b>SIN_REQUISICION</b> es una requisición del sistema para sobrantes y llegadas por cuenta propia; no se puede editar ni eliminar.
          <br />
          El estatus y lo cubierto se actualizan automáticamente desde Arribo.
        </div>
      </div>
    </div>
  );
}
