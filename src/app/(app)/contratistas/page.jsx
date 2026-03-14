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
  writeBatch,
} from "firebase/firestore";

import PageHeader from "@/src/components/PageHeader";
import { db } from "@/src/lib/firebase";
import { useAuth } from "@/src/contexts/AuthContext";
import { useSeason } from "@/src/contexts/SeasonContext";

function pad2(n) {
  return String(n).padStart(2, "0");
}

// ✅ Catálogo base (tu lista)
const BASE_CONTRACTORS = [
  { contractorId: "CTR-01", name: "ANTONIO MENDOZA", originState: "VERACRUZ", originMunicipality: "ORIZABA" },
  { contractorId: "CTR-02", name: "ARMIDA CAMACHO", originState: "SINALOA", originMunicipality: "GUASAVE" },
  { contractorId: "CTR-03", name: "CANDELARIA MENDEZ", originState: "CHIAPAS", originMunicipality: "TAPACHULA" },
  { contractorId: "CTR-04", name: "DAMIAN MATIAS", originState: "CHIAPAS", originMunicipality: "OCOSINGO" },
  { contractorId: "CTR-05", name: "EDUARDO JIMENEZ", originState: "OAXACA", originMunicipality: "MIAHUATLAN" },
  { contractorId: "CTR-06", name: "ELVA PACHECO", originState: "SINALOA", originMunicipality: "LOS MOCHIS" },
  { contractorId: "CTR-07", name: "FATIMA MENDOZA", originState: "VERACRUZ", originMunicipality: "HUATUSCO" },
  { contractorId: "CTR-08", name: "GABINO SANTIZ", originState: "CHIAPAS", originMunicipality: "OXCHUC" },
  { contractorId: "CTR-09", name: "GODOFREDO REYES", originState: "OAXACA", originMunicipality: "ESCOBILLA" },
  { contractorId: "CTR-10", name: "HERBERT COLOHUA", originState: "VERACRUZ", originMunicipality: "TEZONAPA" },
  { contractorId: "CTR-11", name: "HERMINIO RODRIGUEZ", originState: "PUEBLA", originMunicipality: "PUEBLA" },
  { contractorId: "CTR-12", name: "IRINEO MONTALVO", originState: "PUEBLA", originMunicipality: "TEHUACAN" },
  { contractorId: "CTR-13", name: "ISIDRO PEREZ", originState: "CHIAPAS", originMunicipality: "TILA" },
  { contractorId: "CTR-14", name: "JUAN HERNANDEZ", originState: "PUEBLA", originMunicipality: "TEHUACAN" },
  { contractorId: "CTR-15", name: "LAURENTINO ROJAS", originState: "VERACRUZ", originMunicipality: "OMEALCA" },
  { contractorId: "CTR-16", name: "MARIO SOLIS", originState: "VERACRUZ", originMunicipality: "IXHUATLAN DEL CAFÉ" },
  { contractorId: "CTR-17", name: "PEDRO PANDURO", originState: "SINALOA", originMunicipality: "LOS MOCHIS" },
];

export default function ContratistasPage() {
  const auth = useAuth();
  const { user } = auth || {};
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";

  // ✅ detección admin (sin romper si tu AuthContext no trae estos campos)
  const isAdmin =
    Boolean(auth?.isAdmin) ||
    String(auth?.role || "").toUpperCase() === "ADMIN" ||
    String(user?.role || "").toUpperCase() === "ADMIN";

  const [rows, setRows] = useState([]);
  const [qText, setQText] = useState("");
  const [busy, setBusy] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [err, setErr] = useState("");

  // Form (crear/editar)
  const [editingId, setEditingId] = useState(null);
  const [name, setName] = useState("");
  const [originState, setOriginState] = useState("");
  const [originMunicipality, setOriginMunicipality] = useState("");
  const [phone, setPhone] = useState("");
  const [costPerPerson, setCostPerPerson] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (!sid) return;

    const q = query(
      collection(db, "seasons", sid, "contractors"),
      orderBy("createdAt", "desc")
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setRows(list);
      },
      (e) => {
        console.error(e);
        setErr("No se pudo leer contratistas. Revisa conexión/permisos.");
      }
    );

    return () => unsub();
  }, [sid]);

  function resetForm() {
    setEditingId(null);
    setName("");
    setOriginState("");
    setOriginMunicipality("");
    setPhone("");
    setCostPerPerson("");
    setNotes("");
  }

  // ✅ Botón: cargar catálogo base en Firestore (sin sobreescribir si ya existe)
  async function seedBaseCatalog() {
    if (!isAdmin) {
      window.alert("Solo ADMIN puede cargar el catálogo base.");
      return;
    }

    const ok = window.confirm(
      `Esto cargará ${BASE_CONTRACTORS.length} contratistas base (CTR-01 a CTR-17) en:\nseasons/${sid}/contractors\n\nSi alguno ya existe, NO se sobreescribe.\n\n¿Continuar?`
    );
    if (!ok) return;

    setErr("");
    setSeeding(true);

    try {
      const batch = writeBatch(db);

      // 1) Para no sobreescribir, leemos existencia uno por uno (son pocos)
      let toCreate = 0;

      for (const c of BASE_CONTRACTORS) {
        const ref = doc(db, "seasons", sid, "contractors", c.contractorId);
        const snap = await getDoc(ref);

        if (!snap.exists()) {
          toCreate += 1;
          batch.set(
            ref,
            {
              contractorId: c.contractorId,
              name: c.name,
              originState: c.originState,
              originMunicipality: c.originMunicipality,
              phone: "",
              costPerPerson: null,
              notes: "",
              active: true,
              createdAt: serverTimestamp(),
              createdBy: user?.email || user?.uid || "system",
              updatedAt: serverTimestamp(),
              updatedBy: user?.email || user?.uid || "system",
            },
            { merge: true }
          );
        }
      }

      if (toCreate === 0) {
        window.alert("El catálogo base ya está cargado (no había registros nuevos).");
      } else {
        await batch.commit();
        window.alert(`Listo: se cargaron ${toCreate} contratistas base.`);
      }

      // 2) Ajusta el contador para nuevos contratistas: mínimo 18
      //    (si ya existía y era mayor, se conserva)
      const counterRef = doc(db, "seasons", sid, "counters", "contractors");
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(counterRef);
        if (!snap.exists()) {
          tx.set(counterRef, { next: 18, updatedAt: serverTimestamp() }, { merge: true });
          return;
        }
        const currentNext = Number(snap.data()?.next || 1);
        if (currentNext < 18) {
          tx.set(counterRef, { next: 18, updatedAt: serverTimestamp() }, { merge: true });
        } else {
          tx.set(counterRef, { updatedAt: serverTimestamp() }, { merge: true });
        }
      });
    } catch (e) {
      console.error(e);
      setErr("No se pudo cargar el catálogo base. Revisa permisos/reglas o conexión.");
    } finally {
      setSeeding(false);
    }
  }

  async function createOrUpdate(e) {
    e.preventDefault();
    setErr("");

    if (!isAdmin) {
      window.alert("Solo ADMIN puede crear/editar contratistas.");
      return;
    }

    const cleanName = (name || "").trim();
    if (!cleanName) {
      setErr("El nombre del contratista es obligatorio.");
      return;
    }

    setBusy(true);
    try {
      if (editingId) {
        // ✅ UPDATE
        const ref = doc(db, "seasons", sid, "contractors", editingId);
        await updateDoc(ref, {
          name: cleanName,
          originState: (originState || "").trim(),
          originMunicipality: (originMunicipality || "").trim(),
          phone: (phone || "").trim(),
          costPerPerson: costPerPerson === "" ? null : Number(costPerPerson || 0),
          notes: (notes || "").trim(),
          updatedAt: serverTimestamp(),
          updatedBy: user?.email || user?.uid || "system",
        });
        resetForm();
        return;
      }

      // ✅ CREATE (con contador) usando formato CTR-XX (consistente con tu catálogo)
      const counterRef = doc(db, "seasons", sid, "counters", "contractors");

      await runTransaction(db, async (tx) => {
        const counterSnap = await tx.get(counterRef);

        let next = 1;
        if (!counterSnap.exists()) {
          // si no existe, empezamos en 18 para no chocar con CTR-01..17
          next = 18;
          tx.set(counterRef, { next: 19, updatedAt: serverTimestamp() });
        } else {
          const data = counterSnap.data();
          next = Number(data?.next || 18);
          if (next < 18) next = 18;
          tx.update(counterRef, { next: next + 1, updatedAt: serverTimestamp() });
        }

        const contractorId = `CTR-${pad2(next)}`;
        const ref = doc(db, "seasons", sid, "contractors", contractorId);

        tx.set(
          ref,
          {
            contractorId,
            name: cleanName,
            originState: (originState || "").trim(),
            originMunicipality: (originMunicipality || "").trim(),
            phone: (phone || "").trim(),
            costPerPerson: costPerPerson === "" ? null : Number(costPerPerson || 0),
            notes: (notes || "").trim(),
            active: true,
            createdAt: serverTimestamp(),
            createdBy: user?.email || user?.uid || "system",
            updatedAt: serverTimestamp(),
            updatedBy: user?.email || user?.uid || "system",
          },
          { merge: true }
        );
      });

      resetForm();
    } catch (e2) {
      console.error(e2);
      setErr("No se pudo guardar el contratista. Revisa permisos/reglas o conexión.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(row) {
    if (!isAdmin) {
      window.alert("Solo ADMIN puede activar/desactivar contratistas.");
      return;
    }
    setErr("");
    try {
      const id = row.contractorId || row.id;
      const ref = doc(db, "seasons", sid, "contractors", id);
      await updateDoc(ref, {
        active: !row.active,
        updatedAt: serverTimestamp(),
        updatedBy: user?.email || user?.uid || "system",
      });
    } catch (e) {
      console.error(e);
      setErr("No se pudo actualizar el estatus del contratista.");
    }
  }

  async function removeContractor(row) {
    if (!isAdmin) {
      window.alert("Solo ADMIN puede eliminar contratistas.");
      return;
    }

    const id = row.contractorId || row.id;
    const ok = window.confirm(
      `¿Eliminar el contratista ${id}?\n\nEsto borrará el documento en Firestore.`
    );
    if (!ok) return;

    setErr("");
    try {
      await deleteDoc(doc(db, "seasons", sid, "contractors", id));
    } catch (e) {
      console.error(e);
      setErr("No se pudo eliminar. Revisa permisos/reglas.");
    }
  }

  function startEdit(row) {
    if (!isAdmin) {
      window.alert("Solo ADMIN puede editar contratistas.");
      return;
    }
    setErr("");
    const id = row.contractorId || row.id;
    setEditingId(id);
    setName(row.name || "");
    setOriginState(row.originState || "");
    setOriginMunicipality(row.originMunicipality || "");
    setPhone(row.phone || "");
    setCostPerPerson(row.costPerPerson ?? "");
    setNotes(row.notes || "");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const filtered = useMemo(() => {
    const t = (qText || "").trim().toLowerCase();
    if (!t) return rows;

    return rows.filter((r) => {
      const id = String(r.contractorId || r.id || "").toLowerCase();
      const name = String(r.name || "").toLowerCase();
      const st = String(r.originState || "").toLowerCase();
      const mun = String(r.originMunicipality || "").toLowerCase();
      const phone = String(r.phone || "").toLowerCase();
      return (
        id.includes(t) ||
        name.includes(t) ||
        st.includes(t) ||
        mun.includes(t) ||
        phone.includes(t)
      );
    });
  }, [rows, qText]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Contratistas"
        subtitle={`Catálogo — Temporada: ${sid}${isAdmin ? " (ADMIN)" : ""}`}
      />

      {/* Header tools */}
      <div className="card p-5 flex items-center justify-between gap-4 flex-wrap">
        <div>
          <div className="text-sm text-bay-text2">
            Ruta: <code>{`seasons/${sid}/contractors`}</code>
          </div>

          {isAdmin ? (
            <div className="mt-2 flex items-center gap-2 flex-wrap">
              <button
                type="button"
                className="btn h-[40px] px-4"
                onClick={seedBaseCatalog}
                disabled={seeding}
              >
                {seeding ? "Cargando catálogo..." : "Cargar catálogo base (CTR-01..CTR-17)"}
              </button>
              <div className="text-xs text-bay-text2">
                (No sobreescribe si ya existen)
              </div>
            </div>
          ) : (
            <div className="text-xs text-bay-text2 mt-2">
              Nota: tu usuario está en modo lectura (solo ADMIN edita).
            </div>
          )}
        </div>

        <input
          className="input"
          style={{ width: 340 }}
          placeholder="Buscar (CTR, nombre, estado, municipio, teléfono...)"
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
          {editingId ? (
            <>
              Editando: <b className="font-semibold">{editingId}</b>
            </>
          ) : (
            "Alta de contratista"
          )}
        </div>

        <form
          onSubmit={createOrUpdate}
          className="grid gap-3"
          style={{ gridTemplateColumns: "repeat(12, 1fr)" }}
        >
          <div style={{ gridColumn: "span 4" }}>
            <div className="label">Nombre</div>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej: Juan Pérez / Contratista Oaxaca"
              disabled={!isAdmin || busy}
              required
            />
          </div>

          <div style={{ gridColumn: "span 3" }}>
            <div className="label">Estado (origen)</div>
            <input
              className="input"
              value={originState}
              onChange={(e) => setOriginState(e.target.value)}
              placeholder="Ej: Oaxaca"
              disabled={!isAdmin || busy}
            />
          </div>

          <div style={{ gridColumn: "span 3" }}>
            <div className="label">Municipio (origen)</div>
            <input
              className="input"
              value={originMunicipality}
              onChange={(e) => setOriginMunicipality(e.target.value)}
              placeholder="Ej: Huajuapan"
              disabled={!isAdmin || busy}
            />
          </div>

          <div style={{ gridColumn: "span 2" }}>
            <div className="label">Teléfono</div>
            <input
              className="input"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Opcional"
              disabled={!isAdmin || busy}
            />
          </div>

          <div style={{ gridColumn: "span 2" }}>
            <div className="label">Costo por persona</div>
            <input
              className="input"
              type="number"
              min={0}
              value={costPerPerson}
              onChange={(e) => setCostPerPerson(e.target.value)}
              placeholder="Opcional"
              disabled={!isAdmin || busy}
            />
          </div>

          <div style={{ gridColumn: "span 10" }}>
            <div className="label">Notas</div>
            <input
              className="input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Opcional"
              disabled={!isAdmin || busy}
            />
          </div>

          <div style={{ gridColumn: "span 12" }} className="flex items-center justify-end gap-2">
            {editingId ? (
              <>
                <button
                  type="button"
                  className="btn h-[44px] px-6"
                  onClick={resetForm}
                  disabled={busy}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn-primary h-[44px] px-8"
                  disabled={!isAdmin || busy}
                >
                  {busy ? "Guardando..." : "Guardar cambios"}
                </button>
              </>
            ) : (
              <button
                type="submit"
                className="btn-primary h-[44px] px-10"
                disabled={!isAdmin || busy}
              >
                {busy ? "Creando..." : "Crear contratista"}
              </button>
            )}
          </div>
        </form>
      </div>

      {/* List */}
      <div className="card p-5">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2 pr-3 font-semibold text-bay-text2">ID</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Nombre</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Origen</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Teléfono</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Costo</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Activo</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Acciones</th>
              </tr>
            </thead>

            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-4 text-bay-text2">
                    No hay contratistas (o no hay resultados con el filtro).
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const id = r.contractorId || r.id;
                  const origin = [r.originState, r.originMunicipality].filter(Boolean).join(" / ");
                  return (
                    <tr key={id} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="py-3 pr-3 align-middle font-semibold">{id}</td>
                      <td className="py-3 pr-3 align-middle">{r.name || "-"}</td>
                      <td className="py-3 pr-3 align-middle">{origin || "-"}</td>
                      <td className="py-3 pr-3 align-middle">{r.phone || "-"}</td>
                      <td className="py-3 pr-3 align-middle">
                        {r.costPerPerson === null || r.costPerPerson === undefined
                          ? "-"
                          : Number(r.costPerPerson)}
                      </td>
                      <td className="py-3 pr-3 align-middle">
                        <span className="chip">{r.active ? "SI" : "NO"}</span>
                      </td>

                      <td className="py-3 pr-3 align-middle">
                        <div className="flex items-center gap-2 flex-wrap min-h-[44px]">
                          <button
                            type="button"
                            className="btn h-[40px] px-4"
                            onClick={() => startEdit(r)}
                            disabled={!isAdmin}
                          >
                            Editar
                          </button>

                          <button
                            type="button"
                            className="btn h-[40px] px-4"
                            onClick={() => toggleActive(r)}
                            disabled={!isAdmin}
                            style={{
                              borderColor: r.active ? "rgba(220,38,38,.35)" : "rgba(22,163,74,.35)",
                              color: r.active ? "var(--danger)" : "var(--success)",
                            }}
                          >
                            {r.active ? "Desactivar" : "Activar"}
                          </button>

                          <button
                            type="button"
                            className="btn h-[40px] px-4"
                            onClick={() => removeContractor(r)}
                            disabled={!isAdmin}
                            style={{
                              borderColor: "rgba(220,38,38,.35)",
                              color: "var(--danger)",
                            }}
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

        <div className="mt-3 text-xs text-bay-text2">
          Nota: este es el <b>catálogo</b>. En la siguiente fase conectamos contratistas con Arribo
          para KPIs y ranking automático.
        </div>
      </div>
    </div>
  );
}
