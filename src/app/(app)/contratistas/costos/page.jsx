// src/app/contratistas/costos/page.jsx
"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";
import PageHeader from "@/src/components/PageHeader";
import { db } from "@/src/lib/firebase";
import { useAuth } from "@/src/contexts/AuthContext";
import { useSeason } from "@/src/contexts/SeasonContext";

function n0(v) {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

function money2(v) {
  const x = n0(v);
  return Math.round(x * 100) / 100;
}

function sumCosts(costs) {
  const transporte = n0(costs?.transporte);
  const comida = n0(costs?.comida);
  const logistica = n0(costs?.logistica);
  const otros = n0(costs?.otros);
  return money2(transporte + comida + logistica + otros);
}

/**
 * Reparte costos:
 * - Shared: transporte + comida + logistica + otros (compartidos del camión)
 * - Viaticos: por contratista (solo a ese contratista)
 * - Todo se divide SOLO entre aceptados
 */
function allocateCosts({ arrival, editedCosts, editedViaticos }) {
  const acceptedTotal = n0(arrival?.accepted?.total);

  const contractors = Array.isArray(arrival?.contractors) ? arrival.contractors : [];

  const sharedTotal = sumCosts(editedCosts);
  const costPerPersonGlobal = acceptedTotal > 0 ? money2(sharedTotal / acceptedTotal) : 0;

  const byContractor = contractors
    .filter((c) => n0(c?.acceptedTotal) > 0)
    .map((c) => {
      const contractorId = String(c?.contractorId || "").trim();
      const accepted = n0(c?.acceptedTotal);

      // Viáticos para este contratista (si no hay, 0)
      const v = n0(editedViaticos?.[contractorId]);

      // Reparto de shared proporcional por # aceptados del contratista
      const sharedForContractor =
        acceptedTotal > 0 ? money2(sharedTotal * (accepted / acceptedTotal)) : 0;

      const totalCost = money2(sharedForContractor + v);

      return {
        contractorId,
        name: String(c?.name || "").trim(),
        acceptedTotal: accepted,
        sharedTotal: sharedForContractor,
        totalViaticos: money2(v),
        totalCost,
        costPerPersonGlobal,
        costPerPerson: accepted > 0 ? money2(totalCost / accepted) : 0,
      };
    });

  return {
    acceptedTotal,
    sharedTotal,
    costPerPersonGlobal,
    byContractor,
  };
}

export default function ContratistasCostosPage() {
  const { user } = useAuth();
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";

  const [rows, setRows] = useState([]);
  const [err, setErr] = useState("");

  // Drawer/Editor
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(null);

  // Form state (costos)
  const [cTransporte, setCTransporte] = useState(0);
  const [cComida, setCComida] = useState(0);
  const [cLogistica, setCLogistica] = useState(0);
  const [cOtros, setCOtros] = useState(0);

  // Viáticos por contratista: { CTR-05: 2000, CTR-02: 1500 }
  const [viaticosMap, setViaticosMap] = useState({});

  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!sid) return;

    const q = query(collection(db, "seasons", sid, "arrivals"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setRows(list);
      },
      (e) => {
        console.error(e);
        setErr("No se pudo leer arrivals. Revisa conexión/permisos/reglas.");
      }
    );

    return () => unsub();
  }, [sid]);

  function openEditor(arr) {
    setSelected(arr);

    const costs = arr?.costs || {};
    setCTransporte(n0(costs?.transporte));
    setCComida(n0(costs?.comida));
    setCLogistica(n0(costs?.logistica));
    setCOtros(n0(costs?.otros));

    const v = arr?.viaticosByContractor || {};
    setViaticosMap({ ...v });

    setOpen(true);
  }

  function closeEditor() {
    setOpen(false);
    setSelected(null);
    setSaving(false);
    setViaticosMap({});
    setCTransporte(0);
    setCComida(0);
    setCLogistica(0);
    setCOtros(0);
  }

  const computedForSelected = useMemo(() => {
    if (!selected) return null;

    const editedCosts = {
      transporte: n0(cTransporte),
      comida: n0(cComida),
      logistica: n0(cLogistica),
      otros: n0(cOtros),
    };

    return allocateCosts({
      arrival: selected,
      editedCosts,
      editedViaticos: viaticosMap,
    });
  }, [selected, cTransporte, cComida, cLogistica, cOtros, viaticosMap]);

  async function saveCosts() {
    if (!selected) return;

    setErr("");
    setSaving(true);

    try {
      const arrivalRef = doc(db, "seasons", sid, "arrivals", selected.id);

      const editedCosts = {
        transporte: money2(cTransporte),
        comida: money2(cComida),
        logistica: money2(cLogistica),
        otros: money2(cOtros),
      };

      const total = sumCosts(editedCosts);

      // Limpiar viáticos: solo claves con contractorId y número
      const cleanViaticos = {};
      Object.entries(viaticosMap || {}).forEach(([k, v]) => {
        const key = String(k || "").trim();
        if (!key) return;
        const val = money2(v);
        if (val !== 0) cleanViaticos[key] = val;
      });

      const alloc = allocateCosts({
        arrival: selected,
        editedCosts,
        editedViaticos: cleanViaticos,
      });

      await updateDoc(arrivalRef, {
        costs: {
          ...editedCosts,
          total,
          updatedAt: serverTimestamp(),
          updatedBy: user?.email || user?.uid || "system",
        },

        viaticosByContractor: cleanViaticos,

        costing: {
          allocated: {
            acceptedTotal: alloc.acceptedTotal,
            sharedTotal: alloc.sharedTotal,
            costPerPersonGlobal: alloc.costPerPersonGlobal,
            byContractor: alloc.byContractor,
          },
        },

        updatedAt: serverTimestamp(),
        updatedBy: user?.email || user?.uid || "system",
      });

      closeEditor();
    } catch (e) {
      console.error(e);
      setErr("No se pudo guardar costos. Revisa permisos/reglas o conexión.");
      setSaving(false);
    }
  }

  // =========================
  // Resúmenes para la vista
  // =========================
  const summary = useMemo(() => {
    const acceptedTotal = rows.reduce((acc, r) => acc + n0(r?.accepted?.total), 0);
    const totalCost = rows.reduce((acc, r) => acc + n0(r?.costs?.total), 0);
    const costPerPerson = acceptedTotal > 0 ? money2(totalCost / acceptedTotal) : 0;

    // Acumulado por contratista
    const byC = {};
    rows.forEach((r) => {
      const allocList = r?.costing?.allocated?.byContractor;
      if (!Array.isArray(allocList)) return;

      allocList.forEach((x) => {
        const id = String(x?.contractorId || "").trim();
        if (!id) return;
        if (!byC[id]) {
          byC[id] = {
            contractorId: id,
            name: x?.name || "",
            acceptedTotal: 0,
            totalCost: 0,
          };
        }
        byC[id].acceptedTotal += n0(x?.acceptedTotal);
        byC[id].totalCost += n0(x?.totalCost);
      });
    });

    const byContractor = Object.values(byC)
      .map((x) => ({
        ...x,
        costPerPerson: x.acceptedTotal > 0 ? money2(x.totalCost / x.acceptedTotal) : 0,
      }))
      .sort((a, b) => (b.totalCost || 0) - (a.totalCost || 0));

    return {
      acceptedTotal,
      totalCost: money2(totalCost),
      costPerPerson,
      byContractor,
    };
  }, [rows]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Contratistas - Costos"
        subtitle={`Costos por camión / acumulados por contratista — Temporada: ${sid}`}
        right={
          <div className="text-right">
            <div className="text-xs text-bay-text2">Costo general (aceptados)</div>
            <div className="text-lg font-extrabold">
              ${summary.costPerPerson} / persona
            </div>
          </div>
        }
      />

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

      {/* Resumen general */}
      <div className="card p-5 grid gap-4" style={{ gridTemplateColumns: "repeat(12, 1fr)" }}>
        <div style={{ gridColumn: "span 4" }}>
          <div className="text-xs text-bay-text2">Aceptados (total)</div>
          <div className="text-xl font-extrabold">{summary.acceptedTotal}</div>
        </div>
        <div style={{ gridColumn: "span 4" }}>
          <div className="text-xs text-bay-text2">Costo total (arrivals)</div>
          <div className="text-xl font-extrabold">${summary.totalCost}</div>
        </div>
        <div style={{ gridColumn: "span 4" }}>
          <div className="text-xs text-bay-text2">Costo general / persona</div>
          <div className="text-xl font-extrabold">${summary.costPerPerson}</div>
        </div>

        <div style={{ gridColumn: "span 12" }} className="text-sm text-bay-text2">
          Ruta: <code>{`seasons/${sid}/arrivals`}</code> (se calcula con base en <b>aceptados</b>).
        </div>
      </div>

      {/* Tabla por contratista (acumulado) */}
      <div className="card p-5">
        <div className="font-bold mb-3">Acumulado por contratista</div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2 pr-3 font-semibold text-bay-text2">Contratista</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Aceptados</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Costo total</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Costo / persona</th>
              </tr>
            </thead>
            <tbody>
              {summary.byContractor.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-4 text-bay-text2">
                    Aún no hay costos asignados por contratista (o no hay arrivals con acceptedTotal).
                  </td>
                </tr>
              ) : (
                summary.byContractor.map((x) => (
                  <tr key={x.contractorId} className="border-t" style={{ borderColor: "var(--border)" }}>
                    <td className="py-3 pr-3 align-middle font-semibold">
                      {x.contractorId} — {x.name || "-"}
                    </td>
                    <td className="py-3 pr-3 align-middle">{x.acceptedTotal}</td>
                    <td className="py-3 pr-3 align-middle">${money2(x.totalCost)}</td>
                    <td className="py-3 pr-3 align-middle">${x.costPerPerson}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Tabla por camión/arrival */}
      <div className="card p-5">
        <div className="font-bold mb-3">Costos por camión (arrivals)</div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2 pr-3 font-semibold text-bay-text2">Arrival</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Fecha</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Origen</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Aceptados</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Costo total</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">$ / persona</th>
                <th className="py-2 pr-3 font-semibold text-bay-text2">Acciones</th>
              </tr>
            </thead>

            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-4 text-bay-text2">
                    Aún no hay arrivals.
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const accepted = n0(r?.accepted?.total);
                  const totalCost = n0(r?.costs?.total);
                  const cpp = accepted > 0 ? money2(totalCost / accepted) : 0;

                  const origin = `${r?.originState || "-"} / ${r?.originMunicipality || "-"}`;

                  return (
                    <tr key={r.id} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="py-3 pr-3 align-middle font-semibold">{r.arrivalId || r.id}</td>
                      <td className="py-3 pr-3 align-middle">{r.date || "-"}</td>
                      <td className="py-3 pr-3 align-middle">{origin}</td>
                      <td className="py-3 pr-3 align-middle">{accepted}</td>
                      <td className="py-3 pr-3 align-middle">${money2(totalCost)}</td>
                      <td className="py-3 pr-3 align-middle">${cpp}</td>
                      <td className="py-3 pr-3 align-middle">
                        <button className="btn btn-status h-[40px] px-4" onClick={() => openEditor(r)}>
                          Editar costos
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-3 text-xs text-bay-text2">
          Nota: los costos se capturan cuando llegue el camión o después. Siempre se calcula contra <b>aceptados</b>.
        </div>
      </div>

      {/* Drawer simple */}
      {open && selected ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,.35)" }}
          onClick={closeEditor}
        >
          <div
            className="card w-full max-w-3xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-lg font-extrabold">
                  Editar costos — {selected.arrivalId || selected.id}
                </div>
                <div className="text-sm text-bay-text2">
                  Aceptados: <b>{n0(selected?.accepted?.total)}</b> (H:{n0(selected?.accepted?.men)} / M:{n0(selected?.accepted?.women)})
                </div>
              </div>

              <button className="btn btn-status h-[40px] px-4" onClick={closeEditor}>
                Cerrar
              </button>
            </div>

            <div className="mt-4 grid gap-3" style={{ gridTemplateColumns: "repeat(12, 1fr)" }}>
              <div style={{ gridColumn: "span 3" }}>
                <div className="label">Transporte</div>
                <input className="input" type="number" min={0} value={cTransporte} onChange={(e) => setCTransporte(e.target.value)} />
              </div>

              <div style={{ gridColumn: "span 3" }}>
                <div className="label">Comida</div>
                <input className="input" type="number" min={0} value={cComida} onChange={(e) => setCComida(e.target.value)} />
              </div>

              <div style={{ gridColumn: "span 3" }}>
                <div className="label">Logística</div>
                <input className="input" type="number" min={0} value={cLogistica} onChange={(e) => setCLogistica(e.target.value)} />
              </div>

              <div style={{ gridColumn: "span 3" }}>
                <div className="label">Otros</div>
                <input className="input" type="number" min={0} value={cOtros} onChange={(e) => setCOtros(e.target.value)} />
              </div>

              <div style={{ gridColumn: "span 12" }} className="mt-1 text-sm text-bay-text2">
                Total compartido: <b>${computedForSelected?.sharedTotal ?? 0}</b> — Costo/persona global:{" "}
                <b>${computedForSelected?.costPerPersonGlobal ?? 0}</b>
              </div>
            </div>

            <div className="mt-4">
              <div className="font-bold">Viáticos por contratista (solo a aceptados de ese contratista)</div>
              <div className="text-sm text-bay-text2 mb-2">
                Puedes capturarlos aunque el camión ya esté recibido.
              </div>

              <div className="space-y-2">
                {(Array.isArray(selected?.contractors) ? selected.contractors : []).map((c) => {
                  const contractorId = String(c?.contractorId || "").trim();
                  const accepted = n0(c?.acceptedTotal);
                  if (!contractorId) return null;

                  return (
                    <div key={contractorId} className="grid gap-2 items-center" style={{ gridTemplateColumns: "2fr 1fr 1fr" }}>
                      <div className="text-sm">
                        <b>{contractorId}</b> — {c?.name || "-"}{" "}
                        <span className="text-bay-text2">(aceptados: {accepted})</span>
                      </div>

                      <input
                        className="input"
                        type="number"
                        min={0}
                        value={n0(viaticosMap?.[contractorId])}
                        onChange={(e) =>
                          setViaticosMap((prev) => ({
                            ...(prev || {}),
                            [contractorId]: e.target.value,
                          }))
                        }
                        placeholder="Viáticos"
                      />

                      <div className="text-sm text-bay-text2">
                        $/persona (contratista):{" "}
                        <b>
                          $
                          {(() => {
                            const found = computedForSelected?.byContractor?.find((x) => x.contractorId === contractorId);
                            return found?.costPerPerson ?? 0;
                          })()}
                        </b>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button className="btn btn-status h-[44px] px-6" onClick={closeEditor} disabled={saving}>
                Cancelar
              </button>
              <button className="btn-primary h-[44px] px-10" onClick={saveCosts} disabled={saving}>
                {saving ? "Guardando..." : "Guardar costos"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
