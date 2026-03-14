"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  deleteDoc,
  setDoc,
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

function computeReqStatus(quantity, covered) {
  const q = Math.max(0, Number(quantity || 0));
  const c = Math.max(0, Number(covered || 0));
  if (c <= 0) return "PENDIENTE";
  if (c >= q) return "CUBIERTO";
  return "PARCIAL";
}

/**
 * ✅ Asigna automáticamente el total (aceptados) a requisiciones seleccionadas
 * y manda sobrante a SIN_REQUISICION.
 */
function autoAllocateCoverage({ selectedReqIds, reqs, totalAccepted }) {
  const selectedSet = new Set(selectedReqIds || []);
  const map = {};
  let remaining = Math.max(0, Number(totalAccepted || 0));

  // Solo requisiciones seleccionadas (menos SIN_REQUISICION), en el orden actual
  const selectedReqs = (reqs || [])
    .filter((r) => selectedSet.has(r.reqId || r.id))
    .filter((r) => (r.reqId || r.id) !== SPECIAL_REQ_ID);

  for (const r of selectedReqs) {
    const rid = r.reqId || r.id;
    const qty = Number(r.quantity || 0);
    const covered = Number(r.covered || 0);
    const faltante = Math.max(0, qty - covered);

    const assign = Math.min(faltante, remaining);
    map[rid] = assign;
    remaining -= assign;
    if (remaining <= 0) break;
  }

  // cualquier seleccionada que no haya tocado queda en 0
  for (const rid of selectedReqIds || []) {
    if (rid === SPECIAL_REQ_ID) continue;
    if (map[rid] == null) map[rid] = 0;
  }

  // ✅ Sobrante -> SIN_REQUISICION
  if (remaining > 0) {
    map[SPECIAL_REQ_ID] = (map[SPECIAL_REQ_ID] || 0) + remaining;
  } else {
    if ((selectedReqIds || []).includes(SPECIAL_REQ_ID)) {
      map[SPECIAL_REQ_ID] = 0;
    }
  }

  return map;
}

function SectionTitle({ n, title, subtitle }) {
  return (
    <div className="flex items-start justify-between gap-3 flex-wrap">
      <div className="min-w-[240px]">
        <div className="flex items-center gap-2">
          <span
            className="chip"
            style={{
              fontWeight: 900,
              borderColor: "rgba(37,99,235,.25)",
              background: "rgba(37,99,235,.06)",
            }}
          >
            {n}
          </span>
          <div className="text-xl font-extrabold">{title}</div>
        </div>
        {subtitle ? <div className="text-sm text-bay-text2 mt-1">{subtitle}</div> : null}
      </div>

      <div
        className="hidden md:block"
        style={{
          height: 1,
          flex: 1,
          marginTop: 16,
          background: "linear-gradient(90deg, rgba(37,99,235,.18), rgba(0,0,0,0))",
        }}
      />
    </div>
  );
}

/** Helpers modal */
function statusIsReceived(s) {
  return String(s || "").toUpperCase() === "RECIBIDO";
}

function fmtOrigin(origin) {
  const o = origin || {};
  if (!o.state && !o.municipality) return "-";
  if (o.state && o.municipality) return `${o.state}, ${o.municipality}`;
  return o.state || o.municipality;
}

export default function ArriboCamionesPage() {
  const { user } = useAuth();
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";
  const userTag = user?.email || user?.uid || "system";

  const [rows, setRows] = useState([]);
  const [reqs, setReqs] = useState([]);
  const [contractors, setContractors] = useState([]);

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // =========================
  // MODAL DETALLE HISTORIAL
  // =========================
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailTruck, setDetailTruck] = useState(null);

  function openTruckDetail(truck) {
    if (!truck) return;
    if (!statusIsReceived(truck.status)) return; // solo recibidos
    setDetailTruck(truck);
    setDetailOpen(true);
  }

  function closeTruckDetail() {
    setDetailOpen(false);
    setDetailTruck(null);
  }

  // cerrar con ESC
  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") closeTruckDetail();
    }
    if (detailOpen) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailOpen]);

  // =========================
  // 1) PROGRAMAR CAMIÓN (por contratista)
  // =========================
  const [scheduledDate, setScheduledDate] = useState(todayISO());
  const [originState, setOriginState] = useState("");
  const [originMunicipality, setOriginMunicipality] = useState("");

  // filas de contratistas del camión al programar
  const [progContractors, setProgContractors] = useState([{ contractorId: "", name: "", planned: 0 }]);

  const plannedTotal = useMemo(() => {
    return progContractors.reduce((acc, c) => acc + Math.max(0, Number(c.planned || 0)), 0);
  }, [progContractors]);

  function addProgContractorRow() {
    setProgContractors((prev) => [...prev, { contractorId: "", name: "", planned: 0 }]);
  }

  function removeProgContractorRow(idx) {
    setProgContractors((prev) => prev.filter((_, i) => i !== idx));
  }

  function updateProgRow(idx, patch) {
    setProgContractors((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  }

  // =========================
  // 2) SELECCIONAR / RECIBIR
  // =========================
  const [selectedTruckId, setSelectedTruckId] = useState("");
  const selectedTruck = useMemo(
    () => rows.find((r) => (r.truckId || r.id) === selectedTruckId) || null,
    [rows, selectedTruckId]
  );

  // Confirmación: accepted por contratista
  const [acceptedByContractor, setAcceptedByContractor] = useState([]);

  const acceptedTotals = useMemo(() => {
    const men = acceptedByContractor.reduce((acc, c) => acc + Math.max(0, Number(c.acceptedMen || 0)), 0);
    const women = acceptedByContractor.reduce((acc, c) => acc + Math.max(0, Number(c.acceptedWomen || 0)), 0);
    const total = men + women;
    return { men, women, total };
  }, [acceptedByContractor]);

  // Requisiciones seleccionadas + cobertura auto
  const [selectedReqIds, setSelectedReqIds] = useState([]);
  const [reqQty, setReqQty] = useState({}); // { [reqId]: number } (auto)

  function toggleReq(reqId) {
    setSelectedReqIds((prev) => {
      const exists = prev.includes(reqId);
      return exists ? prev.filter((x) => x !== reqId) : [...prev, reqId];
    });
  }

  // =========================
  // ASEGURAR SIN_REQUISICION
  // =========================
  useEffect(() => {
    if (!sid) return;

    (async () => {
      try {
        const ref = doc(db, "seasons", sid, "requisitions", SPECIAL_REQ_ID);
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          await setDoc(
            ref,
            {
              reqId: SPECIAL_REQ_ID,
              requestDate: todayISO(),
              neededDate: todayISO(),
              crop: "SIN REQUISICION",
              area: "SIN REQUISICION",
              quantity: 999999,
              covered: 0,
              status: "PARCIAL",
              notes: "Requisición especial para sobrantes y llegadas por cuenta propia.",
              createdAt: serverTimestamp(),
              createdBy: userTag,
              updatedAt: serverTimestamp(),
              updatedBy: userTag,
            },
            { merge: true }
          );
        }
      } catch (e) {
        console.error(e);
        setErr("No se pudo asegurar SIN_REQUISICION. Revisa permisos/reglas.");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sid]);

  // =========================
  // CARGAS FIRESTORE
  // =========================
  useEffect(() => {
    if (!sid) return;

    const qTrucks = query(collection(db, "seasons", sid, "trucks"), orderBy("createdAt", "desc"));
    const unsubTrucks = onSnapshot(
      qTrucks,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setRows(list);
      },
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar camiones. Revisa permisos/conexión.");
      }
    );

    const qReqs = query(collection(db, "seasons", sid, "requisitions"), orderBy("createdAt", "desc"));
    const unsubReqs = onSnapshot(
      qReqs,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setReqs(list);
      },
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar requisiciones. Revisa permisos/conexión.");
      }
    );

    const qCtr = query(collection(db, "seasons", sid, "contractors"), orderBy("createdAt", "desc"));
    const unsubCtr = onSnapshot(
      qCtr,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        const act = list.filter((c) => c.active !== false);
        setContractors(act);
      },
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar contratistas. Revisa permisos/conexión.");
      }
    );

    return () => {
      unsubTrucks();
      unsubReqs();
      unsubCtr();
    };
  }, [sid]);

  // Cuando seleccionas un camión:
  useEffect(() => {
    if (!selectedTruck) return;

    const arr = selectedTruck.acceptedByContractor || selectedTruck.contractorsAccepted || [];
    if (Array.isArray(arr) && arr.length) {
      setAcceptedByContractor(
        arr.map((c) => ({
          contractorId: c.contractorId || "",
          name: c.name || "",
          planned: Number(c.planned || 0),
          acceptedMen: Number(c.acceptedMen || 0),
          acceptedWomen: Number(c.acceptedWomen || 0),
          acceptedTotal: Number(c.acceptedTotal || 0),
        }))
      );
    } else {
      const plannedList = Array.isArray(selectedTruck.contractors) ? selectedTruck.contractors : [];
      setAcceptedByContractor(
        plannedList.map((c) => ({
          contractorId: c.contractorId || "",
          name: c.name || "",
          planned: Number(c.planned || 0),
          acceptedMen: 0,
          acceptedWomen: 0,
          acceptedTotal: 0,
        }))
      );
    }

    const rc = selectedTruck.reqCoverage || {};
    const ids = Object.keys(rc);
    setSelectedReqIds(ids);
    setReqQty(rc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTruckId]); // intencional

  function addAcceptedContractor(contractorId) {
    if (!contractorId) return;
    const found = contractors.find((c) => (c.contractorId || c.id) === contractorId);
    if (!found) return;

    setAcceptedByContractor((prev) => {
      if (prev.some((x) => x.contractorId === contractorId)) return prev;
      return [
        ...prev,
        {
          contractorId,
          name: found.name || "",
          planned: 0,
          acceptedMen: 0,
          acceptedWomen: 0,
          acceptedTotal: 0,
        },
      ];
    });
  }

  function removeAcceptedContractor(contractorId) {
    setAcceptedByContractor((prev) => prev.filter((x) => x.contractorId !== contractorId));
  }

  function updateAccepted(contractorId, patch) {
    setAcceptedByContractor((prev) =>
      prev.map((c) => {
        if (c.contractorId !== contractorId) return c;
        const next = { ...c, ...patch };
        const m = Math.max(0, Number(next.acceptedMen || 0));
        const w = Math.max(0, Number(next.acceptedWomen || 0));
        next.acceptedMen = m;
        next.acceptedWomen = w;
        next.acceptedTotal = m + w;
        next.planned = Math.max(0, Number(next.planned || 0));
        return next;
      })
    );
  }

  // ✅ AUTO-LLENADO requisiciones con accepted total
  useEffect(() => {
    const totalAccepted = Number(acceptedTotals.total || 0);

    if (!selectedReqIds.length && totalAccepted <= 0) {
      setReqQty({});
      return;
    }

    const auto = autoAllocateCoverage({
      selectedReqIds,
      reqs,
      totalAccepted,
    });

    setReqQty(auto);

    const sobra = Number(auto[SPECIAL_REQ_ID] || 0);

    if (sobra > 0) {
      setSelectedReqIds((prev) => {
        if (prev.includes(SPECIAL_REQ_ID)) return prev;
        return [...prev, SPECIAL_REQ_ID];
      });
    }
  }, [selectedReqIds, acceptedTotals.total, reqs]);

  // =========================
  // CREAR CAMIÓN (PROGRAMADO)
  // =========================
  async function createTruck(e) {
    e.preventDefault();
    setErr("");
    setBusy(true);

    try {
      const cleaned = progContractors
        .map((c) => ({
          contractorId: (c.contractorId || "").trim(),
          name: (c.name || "").trim(),
          planned: Math.max(0, Number(c.planned || 0)),
        }))
        .filter((c) => c.contractorId && c.planned > 0);

      if (cleaned.length === 0) {
        setErr("Agrega al menos 1 contratista con programados > 0.");
        setBusy(false);
        return;
      }

      const counterRef = doc(db, "seasons", sid, "counters", "trucks");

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

        const truckId = `${sid}-${pad2(next)}`;
        const truckRef = doc(db, "seasons", sid, "trucks", truckId);

        tx.set(
          truckRef,
          {
            truckId,
            status: "PROGRAMADO",
            scheduledDate,
            arrivalDate: null,
            arrivalId: null,

            origin: {
              state: (originState || "").trim().toUpperCase(),
              municipality: (originMunicipality || "").trim().toUpperCase(),
            },

            planned: {
              total: cleaned.reduce((acc, c) => acc + Number(c.planned || 0), 0),
            },

            contractors: cleaned.map((c) => ({
              contractorId: c.contractorId,
              name: c.name,
              planned: Number(c.planned || 0),
            })),

            acceptedByContractor: [],
            accepted: { men: 0, women: 0, total: 0 },

            reqCoverage: {},
            reqCoverageApplied: {},

            createdAt: serverTimestamp(),
            createdBy: userTag,
            updatedAt: serverTimestamp(),
            updatedBy: userTag,
          },
          { merge: true }
        );
      });

      setOriginState("");
      setOriginMunicipality("");
      setProgContractors([{ contractorId: "", name: "", planned: 0 }]);
    } catch (e2) {
      console.error(e2);
      setErr("No se pudo crear el camión. Revisa permisos/reglas o conexión.");
    } finally {
      setBusy(false);
    }
  }

  // ✅ CANCELAR
  async function cancelTruck(truckId) {
    setErr("");
    try {
      const ref = doc(db, "seasons", sid, "trucks", truckId);
      await updateDoc(ref, {
        status: "CANCELADO",
        updatedAt: serverTimestamp(),
        updatedBy: userTag,
      });
    } catch (e) {
      console.error(e);
      setErr("No se pudo cancelar el camión.");
    }
  }

  // ✅ CONFIRMAR ARRIBO + REQUISICIONES + ARRIVAL DOC
  async function confirmArrival() {
    if (!selectedTruckId) {
      setErr("Selecciona un camión primero.");
      return;
    }

    const totalAccepted = Number(acceptedTotals.total || 0);
    if (totalAccepted <= 0) {
      setErr("Captura al menos 1 persona aceptada (Aceptados Total > 0).");
      return;
    }

    setErr("");
    setBusy(true);

    try {
      const newReqCoverage = {};
      for (const rid of Object.keys(reqQty || {})) {
        const qty = Number(reqQty[rid] || 0);
        if (qty > 0) newReqCoverage[rid] = qty;
      }

      const truckRef = doc(db, "seasons", sid, "trucks", selectedTruckId);

      // ✅ NUEVO: contador para folios de arribo ARR-2026-1-01
      const arrivalsCounterRef = doc(db, "seasons", sid, "counters", "arrivals");

      await runTransaction(db, async (tx) => {
        // =========================
        // 1) READS primero (OBLIGATORIO)
        // =========================
        const truckSnap = await tx.get(truckRef);
        if (!truckSnap.exists()) throw new Error("Camión no existe");
        const truck = truckSnap.data() || {};

        const prevApplied = truck.reqCoverageApplied || {};
        const allReqIds = new Set([...Object.keys(prevApplied), ...Object.keys(newReqCoverage)]);

        // ✅ Si estás usando contador de arrivals, LÉELO aquí (antes de escribir nada)
        const counterRef = doc(db, "seasons", sid, "counters", "arrivals");
        const counterSnap = await tx.get(counterRef);

        // ✅ Lee TODAS las requisiciones que vas a actualizar (antes de cualquier write)
        const reqSnaps = {};
        for (const reqId of allReqIds) {
          const reqRef = doc(db, "seasons", sid, "requisitions", reqId);
          const reqSnap = await tx.get(reqRef);
          reqSnaps[reqId] = { reqRef, reqSnap };
        }

        // =========================
        // 2) Calcula folio consecutivo (SIN ESCRIBIR AÚN)
        // =========================
        let nextSeq = 1;
        if (!counterSnap.exists()) {
          nextSeq = 1;
        } else {
          nextSeq = Number(counterSnap.data()?.seq || 0) + 1;
        }

        const arrivalId = `ARR-${sid}-${pad2(nextSeq)}`;
        const arrivalRef = doc(db, "seasons", sid, "arrivals", arrivalId);

        // normalización acceptedByContractor
        const cleanAcceptedBy = (acceptedByContractor || [])
          .filter((c) => c.contractorId)
          .map((c) => ({
            contractorId: c.contractorId,
            name: c.name || "",
            planned: Math.max(0, Number(c.planned || 0)),
            acceptedMen: Math.max(0, Number(c.acceptedMen || 0)),
            acceptedWomen: Math.max(0, Number(c.acceptedWomen || 0)),
            acceptedTotal: Math.max(0, Number(c.acceptedTotal || 0)),
          }));

        const origin = truck.origin || {};
        const planned = truck.planned || {};

        // =========================
        // 3) WRITES al final (después de todas las lecturas)
        // =========================

        // 3.1) Actualiza contador arrivals
        if (!counterSnap.exists()) {
          tx.set(counterRef, { seq: 1, updatedAt: serverTimestamp() }, { merge: true });
        } else {
          tx.set(counterRef, { seq: nextSeq, updatedAt: serverTimestamp() }, { merge: true });
        }

        // 3.2) Actualiza requisiciones (con los reqSnaps ya leídos)
        for (const reqId of allReqIds) {
          const prev = Number(prevApplied[reqId] || 0);
          const next = Number(newReqCoverage[reqId] || 0);
          const delta = next - prev;
          if (delta === 0) continue;

          const bundle = reqSnaps[reqId];
          if (!bundle?.reqSnap?.exists()) continue;

          const reqData = bundle.reqSnap.data() || {};
          const quantity = Number(reqData.quantity || 0);
          const coveredNow = Number(reqData.covered || 0);

          let coveredNext = coveredNow + delta;
          coveredNext = Math.max(0, coveredNext);
          coveredNext = Math.min(quantity, coveredNext);

          const statusNext = computeReqStatus(quantity, coveredNext);

          tx.update(bundle.reqRef, {
            covered: coveredNext,
            status: statusNext,
            updatedAt: serverTimestamp(),
            updatedBy: userTag,
          });
        }

        // 3.3) Actualiza truck a RECIBIDO + folio
        tx.update(truckRef, {
          status: "RECIBIDO",
          arrivalDate: todayISO(),
          arrivalId,

          acceptedByContractor: cleanAcceptedBy,
          accepted: {
            men: Math.max(0, Number(acceptedTotals.men || 0)),
            women: Math.max(0, Number(acceptedTotals.women || 0)),
            total: Math.max(0, Number(acceptedTotals.total || 0)),
          },

          reqCoverage: newReqCoverage,
          reqCoverageApplied: newReqCoverage,

          updatedAt: serverTimestamp(),
          updatedBy: userTag,
        });

        // 3.4) Crea/actualiza doc arrivals/{arrivalId}
        tx.set(
          arrivalRef,
          {
            arrivalId,
            truckId: selectedTruckId,
            date: todayISO(),
            scheduledDate: truck.scheduledDate || null,

            originState: origin.state || "",
            originMunicipality: origin.municipality || "",

            plannedTotal: Math.max(0, Number(planned.total || 0)),
            accepted: {
              men: Math.max(0, Number(acceptedTotals.men || 0)),
              women: Math.max(0, Number(acceptedTotals.women || 0)),
              total: Math.max(0, Number(acceptedTotals.total || 0)),
            },

            contractors: cleanAcceptedBy,
            reqCoverage: newReqCoverage,

            createdAt: truck.createdAt || serverTimestamp(),
            createdBy: truck.createdBy || userTag,
            updatedAt: serverTimestamp(),
            updatedBy: userTag,
          },
          { merge: true }
        );
      });


      setSelectedTruckId("");
      setSelectedReqIds([]);
      setReqQty({});
      setAcceptedByContractor([]);
    } catch (e) {
      console.error(e);
      setErr("No se pudo confirmar el arribo o integrar requisiciones. Revisa permisos/reglas.");
    } finally {
      setBusy(false);
    }
  }

  async function removeTruck(truckId) {
    const ok = window.confirm(`¿Eliminar el camión ${truckId}?\n\nEsto borrará el registro del camión en Firestore.`);
    if (!ok) return;

    setErr("");
    try {
      await deleteDoc(doc(db, "seasons", sid, "trucks", truckId));
    } catch (e) {
      console.error(e);
      setErr("No se pudo eliminar el camión. Revisa permisos/reglas.");
    }
  }

  // ✅ Pendientes
  const pendingTrucks = useMemo(() => rows.filter((r) => ["PROGRAMADO", "EN_CAMINO"].includes(r.status)), [rows]);

  const contractorOptions = useMemo(() => {
    const list = [...(contractors || [])];
    list.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    return list.map((c) => ({
      contractorId: c.contractorId || c.id,
      name: c.name || "",
    }));
  }, [contractors]);

  // =========================
  // DATOS PARA MODAL
  // =========================
  const detailData = useMemo(() => {
    const t = detailTruck;
    if (!t) return null;

    const o = t.origin || {};
    const acc = t.accepted || {};

    const acceptedList =
      Array.isArray(t.acceptedByContractor) && t.acceptedByContractor.length
        ? t.acceptedByContractor
        : Array.isArray(t.contractors)
        ? t.contractors
        : [];

    // normalizar desglose por contratista
    const byCtr = acceptedList
      .map((c) => {
        const planned = Number(c.planned || 0);
        const acceptedMen = Number(c.acceptedMen || 0);
        const acceptedWomen = Number(c.acceptedWomen || 0);

        const acceptedTotal =
          c.acceptedTotal != null
            ? Number(c.acceptedTotal || 0)
            : (acceptedMen || acceptedWomen)
            ? acceptedMen + acceptedWomen
            : Math.max(0, planned);

        return {
          contractorId: c.contractorId || "",
          name: c.name || "",
          planned,
          acceptedMen: Math.max(0, acceptedMen),
          acceptedWomen: Math.max(0, acceptedWomen),
          acceptedTotal: Math.max(0, acceptedTotal),
        };
      })
      .filter((c) => c.contractorId);

    // ✅ Totales: si accepted viene en 0, calculamos por suma de contratistas
    const accMen = Number(acc.men || 0);
    const accWomen = Number(acc.women || 0);
    const accTotal = Number(acc.total || 0);

    const sumMen = byCtr.reduce((a, c) => a + Number(c.acceptedMen || 0), 0);
    const sumWomen = byCtr.reduce((a, c) => a + Number(c.acceptedWomen || 0), 0);
    const sumTotal = byCtr.reduce((a, c) => a + Number(c.acceptedTotal || 0), 0);

    const totalsFromAccepted = accMen + accWomen + accTotal > 0;

    const totals = totalsFromAccepted
      ? {
          men: Math.max(accMen, 0),
          women: Math.max(accWomen, 0),
          total: Math.max(accTotal || accMen + accWomen, 0),
        }
      : {
          men: sumMen,
          women: sumWomen,
          total: sumTotal || sumMen + sumWomen,
        };

    // ✅ Requisiciones cubiertas por este camión
    const coverage =
      t.reqCoverageApplied && Object.keys(t.reqCoverageApplied).length ? t.reqCoverageApplied : t.reqCoverage || {};

    const coverageRows = Object.entries(coverage || {})
      .map(([reqId, qty]) => {
        const amount = Number(qty || 0);
        const meta = (reqs || []).find((r) => (r.reqId || r.id) === reqId) || null;
        return {
          reqId,
          crop: meta?.crop || (reqId === SPECIAL_REQ_ID ? "SIN REQUISICION" : "-"),
          area: meta?.area || (reqId === SPECIAL_REQ_ID ? "SIN REQUISICION" : "-"),
          amount: Math.max(0, amount),
        };
      })
      .filter((r) => r.amount > 0)
      .sort((a, b) => String(a.reqId).localeCompare(String(b.reqId)));

    const coverageTotal = coverageRows.reduce((a, r) => a + Number(r.amount || 0), 0);

    return {
      truckId: t.truckId || t.id,
      status: t.status || "-",
      scheduledDate: t.scheduledDate || "-",
      arrivalDate: t.arrivalDate || "-",
      arrivalId: t.arrivalId || (t.status === "RECIBIDO" ? "-" : "-"),
      origin: fmtOrigin(o),
      totals,
      byCtr,
      coverageRows,
      coverageTotal,
    };
  }, [detailTruck, reqs]);

  return (
    <div className="space-y-5">
      {/* =========================
          1) PROGRAMAR
      ========================= */}
      <div
        className="card p-6"
        style={{
          borderColor: "rgba(37,99,235,.22)",
          background: "linear-gradient(180deg, rgba(37,99,235,.05), rgba(255,255,255,0))",
        }}
      >
        <SectionTitle
          n="1"
          title="Programar salida del camión"
          subtitle="Programación por contratista (puede haber uno o más contratistas por camión)."
        />

        <form onSubmit={createTruck} className="mt-5 space-y-4">
          <div className="flex items-center gap-3 flex-wrap">
            <div>
              <div className="label">Fecha programada</div>
              <input
                className="input"
                type="date"
                value={scheduledDate}
                onChange={(e) => setScheduledDate(e.target.value)}
                required
              />
            </div>

            <div>
              <div className="label">Origen - Estado</div>
              <input
                className="input"
                value={originState}
                onChange={(e) => setOriginState(e.target.value)}
                placeholder="Ej: OAXACA"
                required
              />
            </div>

            <div>
              <div className="label">Origen - Municipio</div>
              <input
                className="input"
                value={originMunicipality}
                onChange={(e) => setOriginMunicipality(e.target.value)}
                placeholder="Ej: MIAHUATLAN"
                required
              />
            </div>

            <div>
              <div className="label">Programados (Total)</div>
              <input className="input" value={plannedTotal} readOnly />
            </div>

            <button
              type="button"
              className="btn btn-status h-[44px] px-5"
              onClick={addProgContractorRow}
            >
              + Agregar contratista
            </button>

            <button disabled={busy} className="btn-primary h-[44px] px-6">
              {busy ? "Creando..." : "Crear camión"}
            </button>
          </div>

          <div className="text-sm text-bay-text2">Contratistas del camión:</div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left">
                  <th className="py-2 pr-3">Contratista</th>
                  <th className="py-2 pr-3">Nombre</th>
                  <th className="py-2 pr-3">Programados</th>
                  <th className="py-2 pr-3">Acción</th>
                </tr>
              </thead>
              <tbody>
                {progContractors.map((row, idx) => {
                  const key = `prog-${idx}`;
                  return (
                    <tr key={key} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="py-2 pr-3">
                        <select
                          className="input"
                          value={row.contractorId}
                          onChange={(e) => {
                            const val = e.target.value;
                            const found = contractorOptions.find((x) => x.contractorId === val);
                            updateProgRow(idx, { contractorId: val, name: found?.name || "" });
                          }}
                        >
                          <option value="">-- Seleccionar --</option>
                          {contractorOptions.map((c) => (
                            <option key={`opt-${c.contractorId}`} value={c.contractorId}>
                              {c.contractorId} — {c.name}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="py-2 pr-3">
                        <input className="input" value={row.name || ""} readOnly />
                      </td>

                      <td className="py-2 pr-3">
                        <input
                          className="input"
                          type="number"
                          min={0}
                          value={row.planned}
                          onChange={(e) => updateProgRow(idx, { planned: e.target.value })}
                        />
                      </td>

                      <td className="py-2 pr-3">
                        <button
                          type="button"
                          className="btn btn-status h-[40px] px-4"
                          onClick={() => removeProgContractorRow(idx)}
                          style={{ borderColor: "rgba(220,38,38,.35)", color: "var(--danger)" }}
                        >
                          Quitar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </form>
      </div>

      {err ? (
        <div
          className="card p-4 text-sm"
          style={{ borderColor: "rgba(220,38,38,.35)", background: "rgba(220,38,38,.06)" }}
        >
          <b style={{ color: "var(--danger)" }}>Error:</b> {err}
        </div>
      ) : null}

      {/* =========================
          2) CAMIONES POR CONFIRMAR
      ========================= */}
      <div
        className="card p-6"
        style={{
          borderColor: "rgba(2,132,199,.20)",
          background: "linear-gradient(180deg, rgba(2,132,199,.04), rgba(255,255,255,0))",
        }}
      >
        <SectionTitle
          n="2"
          title="Camiones por confirmar"
          subtitle="Estatus: PROGRAMADO / EN_CAMINO. Selecciona un camión para capturar aceptados y requisiciones."
        />

        <div className="overflow-x-auto mt-4">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2 pr-3">No. Camión</th>
                <th className="py-2 pr-3">Fecha</th>
                <th className="py-2 pr-3">Origen</th>
                <th className="py-2 pr-3">Programados (Total)</th>
                <th className="py-2 pr-3">Contratistas</th>
                <th className="py-2 pr-3">Estatus</th>
                <th className="py-2 pr-3">Acción</th>
              </tr>
            </thead>
            <tbody>
              {pendingTrucks.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-4 text-bay-text2">
                    No hay camiones pendientes por confirmar.
                  </td>
                </tr>
              ) : (
                pendingTrucks.map((r) => {
                  const id = r.truckId || r.id;
                  const o = r.origin || {};
                  const p = r.planned || {};
                  const active = selectedTruckId === id;
                  const ctrs = Array.isArray(r.contractors) ? r.contractors : [];

                  return (
                    <tr key={id} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="py-3 pr-3 align-middle font-semibold">{id}</td>
                      <td className="py-3 pr-3 align-middle">{r.scheduledDate || "-"}</td>
                      <td className="py-3 pr-3 align-middle">
                        {o.state ? `${o.state}${o.municipality ? `, ${o.municipality}` : ""}` : "-"}
                      </td>
                      <td className="py-3 pr-3 align-middle">{Number(p.total || 0)}</td>

                      <td className="py-3 pr-3 align-middle">
                        {ctrs.length === 0 ? (
                          <span className="text-bay-text2">-</span>
                        ) : (
                          <div className="flex items-center gap-2 flex-wrap">
                            {ctrs.map((c, idx) => (
                              <span
                                key={`${id}-ctr-${c.contractorId || idx}`}
                                className="chip"
                                style={{ fontWeight: 800 }}
                              >
                                {c.contractorId}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3 pr-3 align-middle">
                        <span className="chip">{(r.status || "-").replace("_", " ")}</span>
                      </td>

                      <td className="py-3 pr-3 align-middle">
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            className="btn btn-status h-[40px] px-4"
                            onClick={() => setSelectedTruckId(id)}
                            style={{
                              borderColor: active ? "var(--primary)" : "var(--border)",
                              boxShadow: active ? "0 0 0 3px rgba(37,99,235,.10)" : "none",
                            }}
                          >
                            {active ? "Seleccionado" : "Seleccionar"}
                          </button>

                          <button
                            type="button"
                            className="btn btn-status h-[40px] px-4"
                            onClick={() => cancelTruck(id)}
                            style={{ borderColor: "rgba(220,38,38,.35)", color: "var(--danger)" }}
                          >
                            Cancelar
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
      </div>

      {/* =========================
          3) CONFIRMAR ARRIBO
      ========================= */}
      <div
        className="card p-6"
        style={{
          borderColor: "rgba(16,185,129,.22)",
          background: "linear-gradient(180deg, rgba(16,185,129,.05), rgba(255,255,255,0))",
        }}
      >
        <SectionTitle
          n="3"
          title="Confirmar arribo"
          subtitle="Captura aceptados por contratista y luego cubre requisiciones. El cálculo usa Aceptados Total."
        />

        {!selectedTruck ? (
          <div className="text-sm text-bay-text2 mt-4">Selecciona un camión en la sección 2.</div>
        ) : (
          <div className="space-y-4 mt-4">
            <div className="text-sm">
              Camión: <b>{selectedTruckId}</b> — Fecha programada:{" "}
              <b>{selectedTruck.scheduledDate || "-"}</b>
            </div>

            <div className="text-sm text-bay-text2">Aceptados por contratista:</div>

            <div className="flex items-center gap-3 flex-wrap">
              <div style={{ minWidth: 260 }}>
                <div className="label">Agregar contratista (si faltara)</div>
                <select
                  className="input"
                  defaultValue=""
                  onChange={(e) => {
                    addAcceptedContractor(e.target.value);
                    e.target.value = "";
                  }}
                >
                  <option value="">-- Seleccionar --</option>
                  {contractorOptions.map((c) => (
                    <option key={`add-${c.contractorId}`} value={c.contractorId}>
                      {c.contractorId} — {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="label">Aceptados Total</div>
                <input className="input" value={acceptedTotals.total} readOnly />
              </div>

              <button
                type="button"
                disabled={busy}
                className="btn-primary h-[44px] px-6 self-center"
                onClick={confirmArrival}
              >
                {busy ? "Guardando..." : "Confirmar RECIBIDO"}
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th className="py-2 pr-3">Contratista</th>
                    <th className="py-2 pr-3">Nombre</th>
                    <th className="py-2 pr-3">Programados</th>
                    <th className="py-2 pr-3">Aceptado H</th>
                    <th className="py-2 pr-3">Aceptado M</th>
                    <th className="py-2 pr-3">Aceptados Total</th>
                    <th className="py-2 pr-3">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {acceptedByContractor.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-3 text-bay-text2">
                        No hay contratistas cargados en este camión. Agrega uno arriba.
                      </td>
                    </tr>
                  ) : (
                    acceptedByContractor.map((c) => (
                      <tr
                        key={`acc-${c.contractorId}`}
                        className="border-t"
                        style={{ borderColor: "var(--border)" }}
                      >
                        <td className="py-2 pr-3 align-middle">{c.contractorId}</td>
                        <td className="py-2 pr-3 align-middle">{c.name}</td>
                        <td className="py-2 pr-3 align-middle">{Number(c.planned || 0)}</td>

                        <td className="py-2 pr-3 align-middle">
                          <input
                            className="input"
                            type="number"
                            min={0}
                            value={c.acceptedMen}
                            onChange={(e) =>
                              updateAccepted(c.contractorId, { acceptedMen: e.target.value })
                            }
                          />
                        </td>

                        <td className="py-2 pr-3 align-middle">
                          <input
                            className="input"
                            type="number"
                            min={0}
                            value={c.acceptedWomen}
                            onChange={(e) =>
                              updateAccepted(c.contractorId, { acceptedWomen: e.target.value })
                            }
                          />
                        </td>

                        <td className="py-2 pr-3 align-middle">
                          <span className="chip" style={{ fontWeight: 900 }}>
                            {Number(c.acceptedTotal || 0)}
                          </span>
                        </td>

                        <td className="py-2 pr-3 align-middle">
                          <button
                            type="button"
                            className="btn btn-status h-[40px] px-4"
                            onClick={() => removeAcceptedContractor(c.contractorId)}
                            style={{ borderColor: "rgba(220,38,38,.35)", color: "var(--danger)" }}
                          >
                            Quitar
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="text-xs text-bay-text2">
              Totales aceptados: <b>{acceptedTotals.men}</b> H / <b>{acceptedTotals.women}</b> M /{" "}
              <b>{acceptedTotals.total}</b> Total
            </div>

            <div className="text-sm text-bay-text2 mt-2">
              Requisiciones a cubrir (el sobrante se va automático a <b>SIN REQUISICION</b>):
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th className="py-2 pr-3">Sel</th>
                    <th className="py-2 pr-3">ReqId</th>
                    <th className="py-2 pr-3">Cultivo</th>
                    <th className="py-2 pr-3">Área</th>
                    <th className="py-2 pr-3">Solicitada</th>
                    <th className="py-2 pr-3">Cubierta actual</th>
                    <th className="py-2 pr-3">Faltante</th>
                    <th className="py-2 pr-3">Cubrir (este camión)</th>
                  </tr>
                </thead>
                <tbody>
                  {reqs.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-3 text-bay-text2">
                        No hay requisiciones registradas.
                      </td>
                    </tr>
                  ) : (
                    reqs.map((r) => {
                      const rid = r.reqId || r.id;
                      const checked = selectedReqIds.includes(rid);

                      const qty = Number(r.quantity || 0);
                      const covered = Number(r.covered || 0);
                      const faltante = Math.max(0, qty - covered);

                      const willCover = Number(reqQty[rid] || 0);

                      return (
                        <tr
                          key={`req-${rid}`}
                          className="border-t"
                          style={{ borderColor: "var(--border)" }}
                        >
                          <td className="py-2 pr-3 align-middle">
                            <input type="checkbox" checked={checked} onChange={() => toggleReq(rid)} />
                          </td>
                          <td className="py-2 pr-3 align-middle font-semibold">{rid}</td>
                          <td className="py-2 pr-3 align-middle">{r.crop || "-"}</td>
                          <td className="py-2 pr-3 align-middle">{r.area || "-"}</td>
                          <td className="py-2 pr-3 align-middle">{qty}</td>
                          <td className="py-2 pr-3 align-middle">{covered}</td>
                          <td className="py-2 pr-3 align-middle">{faltante}</td>
                          <td className="py-2 pr-3 align-middle">
                            <span className="chip" style={{ fontWeight: 800, opacity: checked ? 1 : 0.35 }}>
                              {checked ? willCover : 0}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="text-xs text-bay-text2">
              El cálculo de requisiciones usa <b>aceptados total</b> (solo aceptados).
            </div>
          </div>
        )}
      </div>

      {/* =========================
          4) HISTORIAL
      ========================= */}
      <div className="card p-6">
        <div className="text-base font-extrabold">Historial</div>
        <div className="text-sm text-bay-text2">
          Ruta — <code>{`seasons/${sid}/trucks`}</code>
        </div>

        <div className="overflow-x-auto mt-4">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2 pr-3">No. Camión</th>
                <th className="py-2 pr-3">Fecha</th>
                <th className="py-2 pr-3">Estatus</th>
                <th className="py-2 pr-3">Fecha arribo</th>
                <th className="py-2 pr-3">Folio arribo</th>
                <th className="py-2 pr-3">Aceptados (H/M/T)</th>
                <th className="py-2 pr-3">Contratistas</th>
                <th className="py-2 pr-3">Requisiciones</th>
                <th className="py-2 pr-3">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-4 text-bay-text2">
                    Aún no hay camiones.
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const id = r.truckId || r.id;
                  const acc = r.accepted || {};
                  const rc = r.reqCoverage || {};
                  const reqIds = Object.keys(rc);

                  const ctrs =
                    Array.isArray(r.acceptedByContractor) && r.acceptedByContractor.length
                      ? r.acceptedByContractor
                      : Array.isArray(r.contractors)
                      ? r.contractors
                      : [];

                  const arrivalId = r.arrivalId || (r.status === "RECIBIDO" ? "-" : "-");
                  const isRec = statusIsReceived(r.status);

                  return (
                    <tr
                      key={`hist-${id}`}
                      className="border-t"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <td className="py-3 pr-3 align-middle font-semibold">
                        <button
                          type="button"
                          onClick={() => openTruckDetail(r)}
                          className="underline"
                          style={{
                            cursor: isRec ? "pointer" : "default",
                            color: isRec ? "var(--primary)" : "inherit",
                            opacity: isRec ? 1 : 0.6,
                            textDecorationColor: isRec ? "rgba(37,99,235,.45)" : "transparent",
                          }}
                          title={isRec ? "Ver detalle del camión" : "Solo disponible cuando está RECIBIDO"}
                        >
                          {id}
                        </button>
                      </td>

                      <td className="py-3 pr-3 align-middle">{r.scheduledDate || "-"}</td>

                      <td className="py-3 pr-3 align-middle">
                        <span className="chip">{(r.status || "-").replace("_", " ")}</span>
                      </td>

                      <td className="py-3 pr-3 align-middle">{r.arrivalDate || "-"}</td>

                      <td className="py-3 pr-3 align-middle">
                        <span className="chip" style={{ fontWeight: 900 }}>
                          {arrivalId}
                        </span>
                      </td>

                      <td className="py-3 pr-3 align-middle">
                        {Number(acc.men || 0)}/{Number(acc.women || 0)}/{Number(acc.total || 0)}
                      </td>

                      <td className="py-3 pr-3 align-middle">
                        {ctrs.length === 0 ? (
                          <span className="text-bay-text2">-</span>
                        ) : (
                          <div className="flex items-center gap-2 flex-wrap">
                            {ctrs.map((c, idx) => {
                              const k = `${id}-ctrtag-${c.contractorId || idx}`;
                              const tagText =
                                c.acceptedTotal != null
                                  ? `${c.contractorId}:${Number(c.acceptedTotal || 0)}`
                                  : `${c.contractorId}:${Number(c.planned || 0)}`;
                              return (
                                <span key={k} className="chip" style={{ fontWeight: 800 }}>
                                  {tagText}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </td>

                      <td className="py-3 pr-3 align-middle">
                        {reqIds.length === 0 ? (
                          <span className="text-bay-text2">-</span>
                        ) : (
                          <div className="flex items-center gap-2 flex-wrap">
                            {reqIds.map((rid) => (
                              <span key={`${id}-reqtag-${rid}`} className="chip" style={{ fontWeight: 800 }}>
                                {rid}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-3 pr-3 align-middle">
                        <div className="flex items-center gap-2 flex-wrap min-h-[44px]">
                          <button
                            type="button"
                            className="btn btn-status h-[40px] px-4"
                            onClick={() => cancelTruck(id)}
                            style={{ borderColor: "rgba(220,38,38,.35)", color: "var(--danger)" }}
                          >
                            Cancelar
                          </button>

                          <button
                            type="button"
                            className="btn btn-status h-[40px] px-4"
                            onClick={() => setSelectedTruckId(id)}
                          >
                            Editar
                          </button>

                          <button
                            type="button"
                            className="btn btn-status h-[40px] px-4"
                            onClick={() => removeTruck(id)}
                            style={{ borderColor: "rgba(220,38,38,.35)", color: "var(--danger)" }}
                          >
                            Eliminar
                          </button>
                        </div>

                        <div className="mt-1 text-xs text-bay-text2">
                          Tip: “Editar” vuelve a cargar el camión arriba para corregir aceptados / requisiciones.
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* =========================
          MODAL DETALLE CAMIÓN
      ========================= */}
      {detailOpen && detailData ? (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4"
          style={{ background: "rgba(15, 23, 42, 0.45)" }}
          onClick={closeTruckDetail}
        >
          <div
            className="w-full max-w-5xl card p-0 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
            style={{ maxHeight: "90vh" }}
          >
            <div
              className="p-5 flex items-start justify-between gap-3 border-b"
              style={{ borderColor: "var(--border)" }}
            >
              <div>
                <div className="text-2xl font-extrabold">Detalle del camión</div>
                <div className="text-sm text-bay-text2">
                  <b>No. Camión:</b> {detailData.truckId} <span className="opacity-60">•</span>{" "}
                  <b>Folio:</b> {detailData.arrivalId}
                </div>
              </div>

              <button className="btn btn-status h-[42px] px-5" onClick={closeTruckDetail}>
                Cerrar
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto" style={{ maxHeight: "calc(90vh - 86px)" }}>
              {/* Tarjetas superiores */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div
                  className="card p-4"
                  style={{ background: "rgba(37,99,235,.04)", borderColor: "rgba(37,99,235,.18)" }}
                >
                  <div className="text-sm font-extrabold mb-3">Información general</div>

                  <div className="grid grid-cols-2 gap-y-3 text-sm">
                    <div className="text-bay-text2">Estatus</div>
                    <div className="font-bold text-right">{detailData.status}</div>

                    <div className="text-bay-text2">Fecha programada</div>
                    <div className="font-bold text-right">{detailData.scheduledDate}</div>

                    <div className="text-bay-text2">Fecha de llegada</div>
                    <div className="font-bold text-right">{detailData.arrivalDate}</div>

                    <div className="text-bay-text2">Origen</div>
                    <div className="font-bold text-right">{detailData.origin}</div>
                  </div>
                </div>

                <div
                  className="card p-4"
                  style={{ background: "rgba(16,185,129,.04)", borderColor: "rgba(16,185,129,.18)" }}
                >
                  <div className="text-sm font-extrabold mb-3">Totales recibidos (aceptados)</div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="chip" style={{ fontWeight: 900 }}>
                      H: {detailData.totals.men}
                    </span>
                    <span className="chip" style={{ fontWeight: 900 }}>
                      M: {detailData.totals.women}
                    </span>
                    <span
                      className="chip"
                      style={{
                        fontWeight: 900,
                        borderColor: "rgba(37,99,235,.25)",
                        background: "rgba(37,99,235,.06)",
                      }}
                    >
                      Total: {detailData.totals.total}
                    </span>
                  </div>

                  <div className="text-xs text-bay-text2 mt-2">
                    Nota: estos totales son los que alimentan requisiciones (Aceptados Total).
                  </div>
                </div>
              </div>

              {/* Desglose por contratista */}
              <div className="card p-4">
                <div className="text-sm font-extrabold mb-3">Desglose por contratista</div>

                {detailData.byCtr.length === 0 ? (
                  <div className="text-sm text-bay-text2">Este camión no tiene desglose por contratista.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left">
                          <th className="py-2 pr-3">Contratista</th>
                          <th className="py-2 pr-3">Nombre</th>
                          <th className="py-2 pr-3">Programados</th>
                          <th className="py-2 pr-3">Recibidos H</th>
                          <th className="py-2 pr-3">Recibidos M</th>
                          <th className="py-2 pr-3">Recibidos Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailData.byCtr.map((c) => (
                          <tr
                            key={`ctr-${detailData.truckId}-${c.contractorId}`}
                            className="border-t"
                            style={{ borderColor: "var(--border)" }}
                          >
                            <td className="py-2 pr-3 font-semibold">{c.contractorId}</td>
                            <td className="py-2 pr-3">{c.name}</td>
                            <td className="py-2 pr-3">{c.planned}</td>
                            <td className="py-2 pr-3">{c.acceptedMen}</td>
                            <td className="py-2 pr-3">{c.acceptedWomen}</td>
                            <td className="py-2 pr-3">
                              <span className="chip" style={{ fontWeight: 900 }}>
                                {c.acceptedTotal}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Requisiciones cubiertas */}
              <div className="card p-4">
                <div className="text-sm font-extrabold mb-3">Requisiciones cubiertas por este camión</div>

                {detailData.coverageRows.length === 0 ? (
                  <div className="text-sm text-bay-text2">
                    Este camión no tiene requisiciones cubiertas registradas.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left">
                          <th className="py-2 pr-3">ReqId</th>
                          <th className="py-2 pr-3">Cultivo</th>
                          <th className="py-2 pr-3">Área</th>
                          <th className="py-2 pr-3">Cubierto (este camión)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detailData.coverageRows.map((r) => (
                          <tr
                            key={`cov-${detailData.truckId}-${r.reqId}`}
                            className="border-t"
                            style={{ borderColor: "var(--border)" }}
                          >
                            <td className="py-2 pr-3 font-semibold">{r.reqId}</td>
                            <td className="py-2 pr-3">{r.crop}</td>
                            <td className="py-2 pr-3">{r.area}</td>
                            <td className="py-2 pr-3">
                              <span className="chip" style={{ fontWeight: 900 }}>
                                {r.amount}
                              </span>
                            </td>
                          </tr>
                        ))}

                        <tr className="border-t" style={{ borderColor: "var(--border)" }}>
                          <td className="py-2 pr-3 font-extrabold" colSpan={3}>
                            Total cubierto
                          </td>
                          <td className="py-2 pr-3">
                            <span
                              className="chip"
                              style={{
                                fontWeight: 900,
                                borderColor: "rgba(37,99,235,.25)",
                                background: "rgba(37,99,235,.06)",
                              }}
                            >
                              {detailData.coverageTotal}
                            </span>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <button className="btn btn-status h-[44px] px-6" onClick={closeTruckDetail}>
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
