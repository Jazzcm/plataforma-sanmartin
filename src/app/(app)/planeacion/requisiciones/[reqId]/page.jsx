"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { doc, getDoc, onSnapshot } from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useSeason } from "@/src/contexts/SeasonContext";

export default function RequisicionDetallePage() {
  const router = useRouter();
  const params = useParams();
  const reqId = decodeURIComponent(params?.reqId || "");

  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";

  const [req, setReq] = useState(null);
  const [trucks, setTrucks] = useState([]);
  const [err, setErr] = useState("");

  // 1) Suscripción a la requisición
  useEffect(() => {
    if (!sid || !reqId) return;

    const ref = doc(db, "seasons", sid, "requisitions", reqId);

    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          setReq(null);
          setErr("No existe esta requisición.");
          return;
        }
        setErr("");
        setReq({ id: snap.id, ...snap.data() });
      },
      (e) => {
        console.error(e);
        setErr("No se pudo cargar la requisición. Revisa conexión/permisos.");
      }
    );

    return () => unsub();
  }, [sid, reqId]);

  // 2) Cargar camiones que la cubren (desde coveredByTruck)
  useEffect(() => {
    async function loadTrucks() {
      try {
        setTrucks([]);

        const map = req?.coveredByTruck || {};
        const entries = Object.entries(map); // [[truckId, qty], ...]
        if (!entries.length) return;

        const results = await Promise.all(
          entries.map(async ([truckId, qty]) => {
            const tRef = doc(db, "seasons", sid, "trucks", truckId);
            const tSnap = await getDoc(tRef);

            if (!tSnap.exists()) {
              return {
                truckId,
                qty: Number(qty || 0),
                missing: true,
              };
            }

            const data = tSnap.data();
            return {
              truckId,
              qty: Number(qty || 0),
              status: data?.status || "-",
              scheduledDate: data?.scheduledDate || "-",
              arrivalDate: data?.arrivalDate || "-",
              missing: false,
            };
          })
        );

        // Orden: primero RECIBIDO, luego EN_CAMINO, luego PROGRAMADO, luego CANCELADO
        const order = { RECIBIDO: 1, EN_CAMINO: 2, PROGRAMADO: 3, CANCELADO: 4 };
        results.sort((a, b) => (order[a.status] || 99) - (order[b.status] || 99));

        setTrucks(results);
      } catch (e) {
        console.error(e);
        setErr("No se pudieron cargar los camiones asociados.");
      }
    }

    if (!req) return;
    loadTrucks();
  }, [req, sid]);

  const computed = useMemo(() => {
    const qty = Number(req?.quantity || 0);
    const covered = Number(req?.covered || 0);
    const remaining = Math.max(0, qty - covered);

    const coveredFromMap = Object.values(req?.coveredByTruck || {}).reduce(
      (acc, v) => acc + Number(v || 0),
      0
    );

    return { qty, covered, remaining, coveredFromMap };
  }, [req]);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="card p-5 flex items-center justify-between gap-3 flex-wrap">
        <div>
          <div className="text-lg font-bold">Detalle de requisición</div>
          <div className="text-sm text-bay-text2">
            <b>{reqId}</b> — Temporada: {sid}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button type="button" className="btn h-[40px] px-4" onClick={() => router.back()}>
            Regresar
          </button>

          <Link className="btn h-[40px] px-4" href="/planeacion?tab=requisiciones">
            Ver listado
          </Link>

          <Link className="btn h-[40px] px-4" href="/arribo?tab=camiones">
            Ir a Arribo
          </Link>
        </div>
      </div>

      {err ? (
        <div className="card p-4 text-sm" style={{ borderColor: "rgba(220,38,38,.35)", background: "rgba(220,38,38,.06)" }}>
          <b style={{ color: "var(--danger)" }}>Error:</b> {err}
        </div>
      ) : null}

      {!req ? (
        <div className="card p-5 text-sm text-bay-text2">Cargando requisición…</div>
      ) : (
        <>
          {/* Datos generales */}
          <div className="card p-5">
            <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(12, 1fr)" }}>
              <div style={{ gridColumn: "span 3" }}>
                <div className="label">Fecha requisición</div>
                <div className="text-sm">{req.requestDate || "-"}</div>
              </div>

              <div style={{ gridColumn: "span 3" }}>
                <div className="label">Fecha requerida</div>
                <div className="text-sm">{req.neededDate || "-"}</div>
              </div>

              <div style={{ gridColumn: "span 3" }}>
                <div className="label">Cultivo</div>
                <div className="text-sm">{req.crop || "-"}</div>
              </div>

              <div style={{ gridColumn: "span 3" }}>
                <div className="label">Área</div>
                <div className="text-sm">{req.area || "-"}</div>
              </div>

              <div style={{ gridColumn: "span 2" }}>
                <div className="label">Solicitada</div>
                <div className="text-sm font-semibold">{computed.qty}</div>
              </div>

              <div style={{ gridColumn: "span 2" }}>
                <div className="label">Cubierta</div>
                <div className="text-sm font-semibold">{computed.covered}</div>
              </div>

              <div style={{ gridColumn: "span 2" }}>
                <div className="label">Faltante</div>
                <div className="text-sm font-semibold">{computed.remaining}</div>
              </div>

              <div style={{ gridColumn: "span 3" }}>
                <div className="label">Estatus</div>
                <div className="text-sm">
                  <span className="chip">{String(req.status || "-").replace("_", " ")}</span>
                </div>
              </div>

              <div style={{ gridColumn: "span 12" }}>
                <div className="label">Notas</div>
                <div className="text-sm" style={{ color: "var(--text2)" }}>
                  {req.notes || "-"}
                </div>
              </div>
            </div>

            {/* Validación útil */}
            <div className="mt-4 text-xs text-bay-text2">
              Validación: suma por camión (coveredByTruck) = <b>{computed.coveredFromMap}</b> — valor guardado (covered) ={" "}
              <b>{computed.covered}</b>
              {computed.coveredFromMap !== computed.covered ? (
                <span style={{ color: "var(--danger)" }}> — ⚠️ No coincide (lo corregiremos en la integración automática).</span>
              ) : null}
            </div>
          </div>

          {/* Camiones relacionados */}
          <div className="card p-5">
            <div className="text-sm text-bay-text2 mb-3">
              Camiones que cubren esta requisición (desde <code>coveredByTruck</code>)
            </div>

            {trucks.length === 0 ? (
              <div className="text-sm text-bay-text2">Aún no hay camiones asignados a esta requisición.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left">
                      <th className="py-2 pr-3 font-semibold text-bay-text2">Camión</th>
                      <th className="py-2 pr-3 font-semibold text-bay-text2">Aporta</th>
                      <th className="py-2 pr-3 font-semibold text-bay-text2">Estatus camión</th>
                      <th className="py-2 pr-3 font-semibold text-bay-text2">Programado</th>
                      <th className="py-2 pr-3 font-semibold text-bay-text2">Arribo</th>
                      <th className="py-2 pr-3 font-semibold text-bay-text2">Acción</th>
                    </tr>
                  </thead>

                  <tbody>
                    {trucks.map((t) => (
                      <tr key={t.truckId} className="border-t" style={{ borderColor: "var(--border)" }}>
                        <td className="py-3 pr-3 align-middle font-semibold">{t.truckId}</td>
                        <td className="py-3 pr-3 align-middle">{t.qty}</td>
                        <td className="py-3 pr-3 align-middle">
                          {t.missing ? (
                            <span className="chip" style={{ borderColor: "rgba(220,38,38,.35)", color: "var(--danger)" }}>
                              NO EXISTE
                            </span>
                          ) : (
                            <span className="chip">{String(t.status || "-").replace("_", " ")}</span>
                          )}
                        </td>
                        <td className="py-3 pr-3 align-middle">{t.scheduledDate || "-"}</td>
                        <td className="py-3 pr-3 align-middle">{t.arrivalDate || "-"}</td>
                        <td className="py-3 pr-3 align-middle">
                          <Link className="btn h-[40px] px-4" href={`/arribo?tab=camiones`}>
                            Ver en Arribo
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
