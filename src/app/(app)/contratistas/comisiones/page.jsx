"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useSeason } from "@/src/contexts/SeasonContext";
import { useAuth } from "@/src/contexts/AuthContext";
import { downloadExcel as exportExcel } from "@/src/lib/exportExcel";

// ========= Esquema comisión 2026-1 =========
function getRateByHeadcount(n) {
  const x = Number(n || 0);
  if (x <= 45) return 5.1;
  if (x <= 90) return 6.15;
  if (x <= 135) return 7.3;
  return 8.8;
}

function money(n) {
  const v = Number(n || 0);
  return v.toLocaleString("es-MX", { style: "currency", currency: "MXN" });
}

function U(s) {
  return String(s || "").trim().toUpperCase();
}

function normalizeEmployeeCode(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const digitsOnly = s.replace(/[^\d]/g, "");
  if (digitsOnly) return String(Number(digitsOnly));
  return s.toUpperCase();
}

function safeContractorFromEntry(e) {
  // En tu sistema: a veces contractorId/Name vienen directos,
  // o vienen dentro de matchStatus (como objeto).
  const ms = e?.matchStatus;
  const msStr = typeof ms === "string" ? U(ms) : "";

  const contractorId =
    String(e?.contractorId || "") ||
    String(ms?.contractorId || ms?.contractorID || ms?.id || "") ||
    "";

  const contractorName =
    String(e?.contractorName || "") ||
    String(ms?.contractorName || ms?.name || "") ||
    "";

  // Si matchStatus string dice NO_MATCH, lo dejamos vacío y luego filtramos
  if (msStr === "NO_MATCH") return { contractorId: "", contractorName: "" };

  return {
    contractorId: (contractorId || "").trim(),
    contractorName: U(contractorName || ""),
  };
}

// ===== writeBatch max 500 ops =====
async function commitBatches(items, chunkSize = 450) {
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const b = writeBatch(db);
    for (const it of chunk) {
      b.set(it.ref, it.data, it.options || { merge: true });
    }
    await b.commit();
  }
}

export default function ContratistasComisionesPage() {
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";
  const { user } = useAuth();

  // ✅ ADMIN real desde Firestore users/{uid}.role
  const [isAdmin, setIsAdmin] = useState(false);
  const [roleLoaded, setRoleLoaded] = useState(false);

  const userTag = user?.email || user?.uid || "system";

  // ======================
  // Cargar rol desde Firestore
  // ======================
  useEffect(() => {
    let mounted = true;

    async function loadRole() {
      try {
        setRoleLoaded(false);
        setIsAdmin(false);

        if (!user?.uid) {
          if (!mounted) return;
          setRoleLoaded(true);
          return;
        }

        const uRef = doc(db, "users", user.uid);
        const uSnap = await getDoc(uRef);

        const role = uSnap.exists() ? U(uSnap.data()?.role) : "";
        const admin = role === "ADMIN";

        if (!mounted) return;
        setIsAdmin(admin);
        setRoleLoaded(true);
      } catch (e) {
        console.error(e);
        if (!mounted) return;
        setIsAdmin(false);
        setRoleLoaded(true);
      }
    }

    loadRole();
    return () => {
      mounted = false;
    };
  }, [user?.uid]);

  // ======================
  // Semanas (workweeks)
  // ======================
  const [weeks, setWeeks] = useState([]);
  const [selectedWeekId, setSelectedWeekId] = useState("");
  const [selectedWeekIds, setSelectedWeekIds] = useState([]); // multi

  const selectedWeek = useMemo(
    () => weeks.find((w) => w.id === selectedWeekId) || null,
    [weeks, selectedWeekId]
  );

  // ======================
  // Estado UI
  // ======================
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  // Entries (para calcular)
  const [entries, setEntries] = useState([]);

  // commissionWeeks semanal
  const [weekContractors, setWeekContractors] = useState([]);
  const [weekMeta, setWeekMeta] = useState(null);

  // Expand contractor -> workers
  const [expandedId, setExpandedId] = useState("");
  const [workersCache, setWorkersCache] = useState({}); // { contractorId: workers[] }
  const [workersBusy, setWorkersBusy] = useState(false);

  // Filtro
  const [qContractor, setQContractor] = useState("");

  // Multi-semana resumen
  const [periodBusy, setPeriodBusy] = useState(false);
  const [periodMsg, setPeriodMsg] = useState("");
  const [periodRows, setPeriodRows] = useState([]); // acumulado por contratista
  const [periodWeeksTotals, setPeriodWeeksTotals] = useState([]); // totales por semana
  const [periodUniqueBusy, setPeriodUniqueBusy] = useState(false);

  // ======================
  // Cargar semanas
  // ======================
  useEffect(() => {
    let mounted = true;

    async function loadWeeks() {
      try {
        const ref = collection(db, "seasons", sid, "workweeks");
        const qy = query(ref, orderBy("rangeFrom", "desc"));
        const snap = await getDocs(qy);
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

        if (!mounted) return;
        setWeeks(list);

        if (!selectedWeekId && list.length) {
          setSelectedWeekId(list[0].id);
        }
      } catch (e) {
        console.error(e);
      }
    }

    loadWeeks();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sid]);

  // ======================
  // Cargar entries de semana (para calcular)
  // ======================
  async function loadWeekEntriesForCalc(weekId) {
    const ref = collection(db, "seasons", sid, "workweeks", weekId, "entries");
    const snap = await getDocs(ref);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }

  // ======================
  // Leer commissionWeeks (semana)
  // ======================
  async function loadCommissionWeek(weekId) {
    const metaRef = doc(db, "seasons", sid, "commissionWeeks", weekId);
    const metaSnap = await getDoc(metaRef);
    const meta = metaSnap.exists() ? { id: metaSnap.id, ...metaSnap.data() } : null;

    const cRef = collection(db, "seasons", sid, "commissionWeeks", weekId, "contractors");
    const cSnap = await getDocs(cRef);
    const list = cSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    return { meta, list };
  }

  // ======================
  // Cargar vista semanal al cambiar semana
  // ======================
  useEffect(() => {
    let mounted = true;

    async function run() {
      if (!selectedWeekId) return;
      setBusy(true);
      setMsg("");
      setExpandedId("");
      setWorkersCache({});
      setWeekContractors([]);
      setWeekMeta(null);

      try {
        const { meta, list } = await loadCommissionWeek(selectedWeekId);

        if (!mounted) return;
        setWeekMeta(meta);
        setWeekContractors(list);

        if (!meta) {
          setMsg(`ℹ️ Semana ${selectedWeekId}: Aún no se han calculado comisiones. Presiona “Calcular comisiones”.`);
        } else {
          setMsg(
            `✅ Semana ${selectedWeekId}: Comisiones cargadas. Contratistas: ${list.length}. Estado: ${meta.status || "OPEN"}.`
          );
        }
      } catch (e) {
        console.error(e);
        if (!mounted) return;
        setMsg("❌ No se pudieron cargar comisiones de la semana. Revisa permisos.");
      } finally {
        if (mounted) setBusy(false);
      }
    }

    run();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedWeekId, sid]);

  // ======================
  // Calcular comisiones (BOTÓN)
  // ======================
  async function handleCalculateCommissions() {
    if (!selectedWeekId) return;

    setBusy(true);
    setMsg("");

    try {
      const list = await loadWeekEntriesForCalc(selectedWeekId);
      setEntries(list);

      if (!list.length) {
        setMsg("⚠️ No hay entries en esa semana.");
        setBusy(false);
        return;
      }

      const rangeFrom = selectedWeek?.rangeFrom || list[0]?.rangeFrom || "";
      const rangeTo = selectedWeek?.rangeTo || list[0]?.rangeTo || "";

      // Agrupar elegibles por contractor
      const map = new Map(); // contractorId -> rec
      const workersByContractor = new Map(); // contractorId -> Map(employeeId -> worker)

      for (const e of list) {
        const employeeId = normalizeEmployeeCode(e.employeeId || e.id);
        if (!employeeId) continue;

        const daysWorked = Number(e.daysWorked || 0);
        if (daysWorked <= 0) continue;

        // matchStatus NO_MATCH
        const ms = e.matchStatus;
        const msStr = typeof ms === "string" ? U(ms) : "";
        if (msStr === "NO_MATCH") continue;

        const { contractorId, contractorName } = safeContractorFromEntry(e);
        const cId = (contractorId || "").trim();
        const cName = contractorName || "";

        if (!cId) continue; // si no hay contractor, no entra a comisión

        if (!map.has(cId)) {
          map.set(cId, {
            contractorId: cId,
            contractorName: cName || "SIN CONTRATISTA",
            headcount: 0,
            totalDays: 0,
            rate: 0,
            commission: 0,
          });
          workersByContractor.set(cId, new Map());
        }

        const rec = map.get(cId);
        rec.totalDays += daysWorked;

        const fullName = U(
          e.fullName || `${e.nombre || ""} ${e.apellidoPaterno || ""} ${e.apellidoMaterno || ""}`
        );

        const wMap = workersByContractor.get(cId);
        if (!wMap.has(employeeId)) {
          wMap.set(employeeId, {
            employeeId,
            fullName: fullName || "-",
            daysWorked,
          });
        } else {
          const prev = wMap.get(employeeId);
          wMap.set(employeeId, {
            ...prev,
            daysWorked: Number(prev.daysWorked || 0) + daysWorked,
          });
        }
      }

      const contractors = Array.from(map.values()).map((r) => {
        const wMap = workersByContractor.get(r.contractorId);
        const headcount = wMap ? wMap.size : 0;
        const rate = getRateByHeadcount(headcount);
        const commission = Number(r.totalDays || 0) * rate;

        return {
          ...r,
          headcount,
          rate,
          commission,
        };
      });

      contractors.sort((a, b) => Number(b.commission || 0) - Number(a.commission || 0));

      // Guardar meta semana
      const metaRef = doc(db, "seasons", sid, "commissionWeeks", selectedWeekId);

      const existingMetaSnap = await getDoc(metaRef);
      const existingMeta = existingMetaSnap.exists() ? existingMetaSnap.data() : null;
      const status = existingMeta?.status || "OPEN";

      const totals = {
        contractors: contractors.length,
        headcount: contractors.reduce((acc, x) => acc + Number(x.headcount || 0), 0),
        totalDays: contractors.reduce((acc, x) => acc + Number(x.totalDays || 0), 0),
        totalCommission: contractors.reduce((acc, x) => acc + Number(x.commission || 0), 0),
      };

      await setDoc(
        metaRef,
        {
          seasonId: sid,
          weekId: selectedWeekId,
          rangeFrom: rangeFrom || "",
          rangeTo: rangeTo || "",
          status,
          totals,
          calculatedAt: serverTimestamp(),
          calculatedBy: userTag,
          updatedAt: serverTimestamp(),
          updatedBy: userTag,
          source: "workweeks_entries",
        },
        { merge: true }
      );

      // Guardar contractors + workers
      const writes = [];

      for (const c of contractors) {
        const cRef = doc(db, "seasons", sid, "commissionWeeks", selectedWeekId, "contractors", c.contractorId);

        writes.push({
          ref: cRef,
          data: {
            seasonId: sid,
            weekId: selectedWeekId,
            contractorId: c.contractorId,
            contractorName: c.contractorName,
            headcount: c.headcount,
            totalDays: c.totalDays,
            rate: c.rate,
            commission: c.commission,
            status,
            calculatedAt: serverTimestamp(),
            calculatedBy: userTag,
            updatedAt: serverTimestamp(),
            updatedBy: userTag,
          },
          options: { merge: true },
        });

        const wMap = workersByContractor.get(c.contractorId) || new Map();
        for (const w of wMap.values()) {
          const wRef = doc(
            db,
            "seasons",
            sid,
            "commissionWeeks",
            selectedWeekId,
            "contractors",
            c.contractorId,
            "workers",
            w.employeeId
          );

          writes.push({
            ref: wRef,
            data: {
              seasonId: sid,
              weekId: selectedWeekId,
              contractorId: c.contractorId,
              contractorName: c.contractorName,
              employeeId: w.employeeId,
              fullName: w.fullName || "-",
              daysWorked: Number(w.daysWorked || 0),
              updatedAt: serverTimestamp(),
              updatedBy: userTag,
              createdAt: serverTimestamp(),
              createdBy: userTag,
            },
            options: { merge: true },
          });
        }
      }

      await commitBatches(writes, 450);

      // Recargar vista semanal
      const { meta, list: savedList } = await loadCommissionWeek(selectedWeekId);
      setWeekMeta(meta);
      setWeekContractors(savedList);

      setMsg(
        `✅ Comisiones calculadas y guardadas. Semana ${selectedWeekId}. Contratistas: ${totals.contractors}. ` +
          `Personas: ${totals.headcount}. Días: ${totals.totalDays}. Comisión: ${money(totals.totalCommission)}.`
      );
    } catch (e) {
      console.error(e);
      setMsg("❌ Error al calcular/guardar comisiones. Revisa consola y permisos.");
    } finally {
      setBusy(false);
    }
  }

  // ======================
  // Cerrar / Reabrir (Opción C)
  // ======================
  async function setWeekStatus(nextStatus) {
    if (!selectedWeekId) return;

    // Reabrir solo ADMIN
    if (nextStatus === "OPEN" && !isAdmin) {
      setMsg("⛔ Solo ADMIN puede reabrir una semana.");
      return;
    }

    try {
      setBusy(true);
      setMsg("");

      const metaRef = doc(db, "seasons", sid, "commissionWeeks", selectedWeekId);
      await setDoc(
        metaRef,
        {
          status: nextStatus,
          updatedAt: serverTimestamp(),
          updatedBy: userTag,
          ...(nextStatus === "CLOSED"
            ? { closedAt: serverTimestamp(), closedBy: userTag }
            : { reopenedAt: serverTimestamp(), reopenedBy: userTag }),
        },
        { merge: true }
      );

      // actualizar status en contractors
      const cRef = collection(db, "seasons", sid, "commissionWeeks", selectedWeekId, "contractors");
      const cSnap = await getDocs(cRef);
      const writes = cSnap.docs.map((d) => ({
        ref: d.ref,
        data: {
          status: nextStatus,
          updatedAt: serverTimestamp(),
          updatedBy: userTag,
        },
        options: { merge: true },
      }));
      await commitBatches(writes, 450);

      const { meta, list } = await loadCommissionWeek(selectedWeekId);
      setWeekMeta(meta);
      setWeekContractors(list);

      setMsg(`✅ Semana ${selectedWeekId} ahora está: ${nextStatus}`);
    } catch (e) {
      console.error(e);
      setMsg("❌ No se pudo cambiar el estado. Revisa permisos.");
    } finally {
      setBusy(false);
    }
  }

  // ======================
  // Click contratista -> cargar workers
  // ======================
  async function toggleContractor(contractorId) {
    if (!selectedWeekId || !contractorId) return;

    const next = expandedId === contractorId ? "" : contractorId;
    setExpandedId(next);

    if (!next) return;
    if (workersCache[next]) return;

    try {
      setWorkersBusy(true);

      const wRef = collection(
        db,
        "seasons",
        sid,
        "commissionWeeks",
        selectedWeekId,
        "contractors",
        contractorId,
        "workers"
      );
      const wSnap = await getDocs(wRef);
      const list = wSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => String(a.fullName || "").localeCompare(String(b.fullName || "")));

      setWorkersCache((prev) => ({ ...prev, [contractorId]: list }));
    } catch (e) {
      console.error(e);
      setMsg("❌ No se pudieron cargar workers del contratista. Revisa permisos.");
    } finally {
      setWorkersBusy(false);
    }
  }

  // ======================
  // Excel por contratista / semana
  // ======================
  function exportContractorWeekExcel(contractor) {
    const contractorId = contractor?.contractorId || contractor?.id;
    const list = workersCache[contractorId] || [];

    const rows = list.map((w) => ({
      Semana: selectedWeekId,
      Desde: weekMeta?.rangeFrom || selectedWeek?.rangeFrom || "",
      Hasta: weekMeta?.rangeTo || selectedWeek?.rangeTo || "",
      ContratistaId: contractorId,
      Contratista: contractor?.contractorName || "",
      Codigo: w.employeeId || w.id,
      NombreCompleto: w.fullName || "",
      DaysWorked: Number(w.daysWorked || 0),
      Temporada: sid,
    }));

    exportExcel(rows, `SanMartin-Comision_${sid}_${selectedWeekId}_${contractorId}.xlsx`);
  }

  // ======================
  // Filtro weekly contractors
  // ======================
  const weekFiltered = useMemo(() => {
    const f = U(qContractor);
    const src = weekContractors || [];
    if (!f) return src;

    return src.filter((c) => {
      const id = String(c.contractorId || c.id || "");
      const name = U(c.contractorName || "");
      return id.includes(f) || name.includes(f);
    });
  }, [weekContractors, qContractor]);

  // Totales semana
  const weekTotals = useMemo(() => {
    const list = weekFiltered || [];
    return {
      contractors: list.length,
      headcount: list.reduce((acc, x) => acc + Number(x.headcount || 0), 0),
      totalDays: list.reduce((acc, x) => acc + Number(x.totalDays || 0), 0),
      totalCommission: list.reduce((acc, x) => acc + Number(x.commission || 0), 0),
    };
  }, [weekFiltered]);

  // ======================
  // MULTI-SEMANAS
  // ======================
  async function loadPeriodSummary() {
    if (!selectedWeekIds.length) {
      setPeriodMsg("❌ Selecciona al menos 1 semana.");
      return;
    }

    setPeriodBusy(true);
    setPeriodMsg("");
    setPeriodRows([]);
    setPeriodWeeksTotals([]);

    try {
      const perWeek = [];
      const agg = new Map();

      for (const wid of selectedWeekIds) {
        const metaRef = doc(db, "seasons", sid, "commissionWeeks", wid);
        const metaSnap = await getDoc(metaRef);
        const meta = metaSnap.exists() ? metaSnap.data() : null;

        const cRef = collection(db, "seasons", sid, "commissionWeeks", wid, "contractors");
        const cSnap = await getDocs(cRef);
        const list = cSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

        const t = {
          weekId: wid,
          rangeFrom: meta?.rangeFrom || "",
          rangeTo: meta?.rangeTo || "",
          contractors: list.length,
          headcount: list.reduce((a, x) => a + Number(x.headcount || 0), 0),
          totalDays: list.reduce((a, x) => a + Number(x.totalDays || 0), 0),
          totalCommission: list.reduce((a, x) => a + Number(x.commission || 0), 0),
        };
        perWeek.push(t);

        for (const c of list) {
          const cid = String(c.contractorId || c.id || "SIN_CONTRATISTA");
          const cname = U(c.contractorName || "SIN CONTRATISTA");

          if (!agg.has(cid)) {
            agg.set(cid, {
              contractorId: cid,
              contractorName: cname,
              weeks: {},
              totalDays: 0,
              totalCommission: 0,
              headcountUnique: null,
            });
          }

          const rec = agg.get(cid);
          rec.weeks[wid] = {
            headcount: Number(c.headcount || 0),
            totalDays: Number(c.totalDays || 0),
            rate: Number(c.rate || 0),
            commission: Number(c.commission || 0),
          };
          rec.totalDays += Number(c.totalDays || 0);
          rec.totalCommission += Number(c.commission || 0);
        }
      }

      perWeek.sort((a, b) => String(a.weekId).localeCompare(String(b.weekId)));
      const out = Array.from(agg.values()).sort((a, b) => b.totalCommission - a.totalCommission);

      setPeriodWeeksTotals(perWeek);
      setPeriodRows(out);

      setPeriodMsg(`✅ Resumen listo. Semanas: ${selectedWeekIds.length}. Contratistas: ${out.length}.`);
    } catch (e) {
      console.error(e);
      setPeriodMsg("❌ No se pudo cargar el resumen multi-semanas. Revisa permisos.");
    } finally {
      setPeriodBusy(false);
    }
  }

  async function computeUniqueHeadcountForPeriod() {
    if (!selectedWeekIds.length || !periodRows.length) {
      setPeriodMsg("⚠️ Primero carga el resumen del periodo.");
      return;
    }

    setPeriodUniqueBusy(true);
    setPeriodMsg("⏳ Calculando headcount único del periodo…");

    try {
      const updated = [];

      for (const c of periodRows) {
        const set = new Set();

        for (const wid of selectedWeekIds) {
          if (!c.weeks?.[wid]) continue;

          const wRef = collection(
            db,
            "seasons",
            sid,
            "commissionWeeks",
            wid,
            "contractors",
            c.contractorId,
            "workers"
          );
          const wSnap = await getDocs(wRef);
          wSnap.forEach((d) => set.add(d.id));
        }

        updated.push({ ...c, headcountUnique: set.size });
      }

      updated.sort((a, b) => b.totalCommission - a.totalCommission);

      setPeriodRows(updated);
      setPeriodMsg("✅ Headcount único calculado (unión real de trabajadores del periodo).");
    } catch (e) {
      console.error(e);
      setPeriodMsg("❌ No se pudo calcular headcount único. Revisa permisos.");
    } finally {
      setPeriodUniqueBusy(false);
    }
  }

  // ======================
  // UI helpers
  // ======================
  const weekStatus = U(weekMeta?.status || "OPEN");
  const isClosed = weekStatus === "CLOSED";

  return (
    <div className="space-y-5">
      {/* ===================== VISTA SEMANAL ===================== */}
      <div className="card p-6 space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="text-xl font-extrabold">Comisiones semanales - Contratistas</div>            
            {(weekMeta?.rangeFrom || selectedWeek?.rangeFrom) ? (
              <div className="text-xs text-bay-text2 mt-1">
                Rango: <b>{weekMeta?.rangeFrom || selectedWeek?.rangeFrom}</b> →{" "}
                <b>{weekMeta?.rangeTo || selectedWeek?.rangeTo}</b> · Estado: <b>{weekStatus}</b>
              </div>
            ) : null}

            <div className="text-xs text-bay-text2 mt-1">
              Rol: <b>{roleLoaded ? (isAdmin ? "ADMIN" : "USER") : "cargando..."}</b>
            </div>
          </div>

          <div className="flex gap-2 flex-wrap">
            <button
              className="btn-primary h-[44px] px-6"
              disabled={busy || !selectedWeekId || isClosed}
              onClick={handleCalculateCommissions}
            >
              {busy ? "Calculando..." : isClosed ? "Semana cerrada" : "Calcular comisiones"}
            </button>

            <button
              className="btn btn-danger h-[44px] px-4"
              disabled={busy || !selectedWeekId || isClosed}
              onClick={() => setWeekStatus("CLOSED")}
            >
              Cerrar semana
            </button>

            <button
              className="btn h-[44px] px-4"
              disabled={busy || !selectedWeekId || !isClosed || !roleLoaded || !isAdmin}
              onClick={() => setWeekStatus("OPEN")}
              title={!isAdmin ? "Solo ADMIN puede reabrir" : ""}
            >
              Reabrir (ADMIN)
            </button>
          </div>
        </div>

        {msg ? <div className="text-sm">{msg}</div> : null}

        <div className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
          <div className="md:col-span-2">
            <div className="label">Semana</div>
            <select className="input" value={selectedWeekId} onChange={(e) => setSelectedWeekId(e.target.value)}>
              {weeks.length === 0 ? <option value="">Sin semanas</option> : null}
              {weeks.map((w) => (
                <option key={`wk-${w.id}`} value={w.id}>
                  {w.id} {w.rangeFrom ? `(${w.rangeFrom}→${w.rangeTo})` : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <div className="label">Filtrar contratista (ID o nombre)</div>
            <input
              className="input"
              placeholder="Ej: CTR-05 o EDUARDO"
              value={qContractor}
              onChange={(e) => setQContractor(e.target.value)}
            />
          </div>

          <div className="md:col-span-2">
            <div className="label">Resumen (filtrado)</div>
            <div className="text-sm">
              <span className="chip" style={{ fontWeight: 900 }}>
                Contratistas: {weekTotals.contractors}
              </span>{" "}
              <span className="chip" style={{ fontWeight: 900 }}>
                Personas: {weekTotals.headcount}
              </span>{" "}
              <span className="chip" style={{ fontWeight: 900 }}>
                Días: {weekTotals.totalDays}
              </span>{" "}
              <span className="chip" style={{ fontWeight: 900 }}>
                Comisión: {money(weekTotals.totalCommission)}
              </span>
            </div>
          </div>
        </div>

        {/* Tabla semanal */}
        <div
          className="overflow-x-auto"
          style={{
            maxHeight: 520,
            overflowY: "auto",
            border: "1px solid var(--border)",
            borderRadius: 16,
          }}
        >
          <table className="w-full text-sm">
            <thead
              style={{
                position: "sticky",
                top: 0,
                zIndex: 20,
                background: "#fff",
                boxShadow: "0 1px 0 var(--border)",
              }}
            >
              <tr className="text-left" style={{ background: "#fff" }}>
                <th className="py-2 px-3">Contratista</th>
                <th className="py-2 px-3">ID</th>
                <th className="py-2 px-3">Personas (semana)</th>
                <th className="py-2 px-3">Días trabajados</th>
                <th className="py-2 px-3">Tarifa</th>
                <th className="py-2 px-3">Comisión</th>
                <th className="py-2 px-3">Detalle</th>
              </tr>
            </thead>
            <tbody>
              {weekFiltered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-4 px-3 text-bay-text2">
                    No hay datos para la semana seleccionada. (Si aún no calculas, presiona “Calcular comisiones”.)
                  </td>
                </tr>
              ) : (
                weekFiltered.map((c) => {
                  const cid = String(c.contractorId || c.id || "");
                  const expanded = expandedId === cid;

                  return (
                    <React.Fragment key={`c-${cid}`}>
                      <tr className="border-t" style={{ borderColor: "var(--border)" }}>
                        <td className="py-3 px-3 font-semibold">{c.contractorName}</td>
                        <td className="py-3 px-3">{cid}</td>
                        <td className="py-3 px-3">
                          <span className="chip" style={{ fontWeight: 900 }}>
                            {Number(c.headcount || 0)}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <span className="chip" style={{ fontWeight: 900 }}>
                            {Number(c.totalDays || 0)}
                          </span>
                        </td>
                        <td className="py-3 px-3">{money(c.rate).replace(".00", "")} / día</td>
                        <td className="py-3 px-3 font-extrabold">{money(c.commission)}</td>
                        <td className="py-3 px-3">
                          <div className="flex gap-2 flex-wrap">
                            <button type="button" className={expanded ? "btn btn-status" : "btn btn-ghost"} onClick={() => toggleContractor(cid)}>
                              {expanded ? "Ocultar" : "Ver"}
                            </button>

                            <button
                              type="button"
                              className="btn"
                              disabled={!workersCache[cid]}
                              onClick={() => exportContractorWeekExcel({ contractorId: cid, contractorName: c.contractorName })}
                            >
                              Excel
                            </button>
                          </div>
                        </td>
                      </tr>

                      {expanded ? (
                        <tr className="border-t" style={{ borderColor: "var(--border)" }}>
                          <td colSpan={7} className="p-3">
                            <div className="rounded-2xl border p-3" style={{ borderColor: "var(--border)" }}>
                              <div className="flex items-center justify-between gap-3 flex-wrap">
                                <div className="font-extrabold">
                                  {c.contractorName} — {cid}
                                </div>
                                <div className="text-sm text-bay-text2">
                                  {workersBusy ? "Cargando trabajadores…" : `Trabajadores: ${(workersCache[cid] || []).length}`}
                                </div>
                              </div>

                              <div className="mt-3" style={{ maxHeight: 320, overflow: "auto", border: "1px solid var(--border)", borderRadius: 12 }}>
                                <table className="w-full text-sm">
                                  <thead style={{ position: "sticky", top: 0, background: "#fff", zIndex: 10, boxShadow: "0 1px 0 var(--border)" }}>
                                    <tr className="text-left" style={{ background: "#fff" }}>
                                      <th className="py-2 px-3">Código</th>
                                      <th className="py-2 px-3">Nombre</th>
                                      <th className="py-2 px-3">DaysWorked</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {(workersCache[cid] || []).length === 0 ? (
                                      <tr>
                                        <td colSpan={3} className="py-3 px-3 text-bay-text2">
                                          {workersBusy ? "Cargando…" : "Sin trabajadores."}
                                        </td>
                                      </tr>
                                    ) : (
                                      (workersCache[cid] || []).map((w) => (
                                        <tr key={`w-${cid}-${w.employeeId || w.id}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                                          <td className="py-2 px-3 font-semibold">{w.employeeId || w.id}</td>
                                          <td className="py-2 px-3">{w.fullName || "-"}</td>
                                          <td className="py-2 px-3">
                                            <span className="chip" style={{ fontWeight: 900 }}>
                                              {Number(w.daysWorked || 0)}
                                            </span>
                                          </td>
                                        </tr>
                                      ))
                                    )}
                                  </tbody>
                                </table>
                              </div>

                              <div className="text-xs text-bay-text2 mt-2">
                                Tip: Para exportar, primero abre el detalle (botón “Ver”) para que cargue la lista y se habilite “Excel”.
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        
      </div>

      {/* ===================== VISTA MULTI-SEMANAS ===================== */}
      <div className="card p-6 space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <div className="text-xl font-extrabold">Periodo (multi-semanas)</div>
          
          </div>

          <div className="flex gap-2 flex-wrap">
            <button className="btn-primary h-[44px] px-6" disabled={periodBusy || !selectedWeekIds.length} onClick={loadPeriodSummary}>
              {periodBusy ? "Cargando…" : "Cargar resumen"}
            </button>

            <button className="btn h-[44px] px-4" disabled={periodUniqueBusy || !periodRows.length} onClick={computeUniqueHeadcountForPeriod}>
              {periodUniqueBusy ? "Calculando…" : "Headcount único (periodo)"}
            </button>

            <button
              type="button"
              className="btn btn-status h-[44px] px-4"
              onClick={() => {
                setSelectedWeekIds([]);
                setPeriodRows([]);
                setPeriodWeeksTotals([]);
                setPeriodMsg("");
              }}
            >
              Limpiar
            </button>
          </div>
        </div>

        {periodMsg ? <div className="text-sm">{periodMsg}</div> : null}

        <div className="rounded-2xl border p-3" style={{ borderColor: "var(--border)" }}>
          <div className="font-extrabold">Selecciona semanas</div>

          <div className="mt-3 grid grid-cols-2 md:grid-cols-6 gap-2">
            {weeks.length === 0 ? (
              <div className="text-sm text-bay-text2">No hay semanas.</div>
            ) : (
              weeks.map((w) => {
                const checked = selectedWeekIds.includes(w.id);
                return (
                  <label key={`mw-${w.id}`} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const on = e.target.checked;
                        setSelectedWeekIds((prev) => {
                          if (on) return Array.from(new Set([...prev, w.id])).sort((a, b) => String(a).localeCompare(String(b)));
                          return prev.filter((x) => x !== w.id);
                        });
                      }}
                    />
                    <span className="font-semibold">{w.id}</span>
                  </label>
                );
              })
            )}
          </div>
        </div>

        {periodWeeksTotals.length ? (
          <div className="rounded-2xl border p-3" style={{ borderColor: "var(--border)" }}>
            <div className="font-extrabold">Totales por semana</div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th className="py-2 px-3">Semana</th>
                    <th className="py-2 px-3">Rango</th>
                    <th className="py-2 px-3">Contratistas</th>
                    <th className="py-2 px-3">Personas</th>
                    <th className="py-2 px-3">Días</th>
                    <th className="py-2 px-3">Comisión</th>
                  </tr>
                </thead>
                <tbody>
                  {periodWeeksTotals.map((w) => (
                    <tr key={`pt-${w.weekId}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="py-2 px-3 font-semibold">{w.weekId}</td>
                      <td className="py-2 px-3">{w.rangeFrom ? `${w.rangeFrom}→${w.rangeTo}` : "-"}</td>
                      <td className="py-2 px-3">{w.contractors}</td>
                      <td className="py-2 px-3">{w.headcount}</td>
                      <td className="py-2 px-3">{w.totalDays}</td>
                      <td className="py-2 px-3 font-extrabold">{money(w.totalCommission)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        <div
          className="overflow-x-auto"
          style={{
            maxHeight: 520,
            overflowY: "auto",
            border: "1px solid var(--border)",
            borderRadius: 16,
          }}
        >
          <table className="w-full text-sm">
            <thead style={{ position: "sticky", top: 0, zIndex: 20, background: "#fff", boxShadow: "0 1px 0 var(--border)" }}>
              <tr className="text-left" style={{ background: "#fff" }}>
                <th className="py-2 px-3">Contratista</th>
                <th className="py-2 px-3">ID</th>
                <th className="py-2 px-3">Headcount único (periodo)</th>
                <th className="py-2 px-3">Días (acum)</th>
                <th className="py-2 px-3">Comisión (acum)</th>
              </tr>
            </thead>
            <tbody>
              {periodRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-4 px-3 text-bay-text2">
                    Selecciona semanas y presiona “Cargar resumen”.
                  </td>
                </tr>
              ) : (
                periodRows.map((c) => (
                  <tr key={`pr-${c.contractorId}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                    <td className="py-3 px-3 font-semibold">{c.contractorName}</td>
                    <td className="py-3 px-3">{c.contractorId}</td>
                    <td className="py-3 px-3">
                      <span className="chip" style={{ fontWeight: 900, opacity: c.headcountUnique == null ? 0.6 : 1 }}>
                        {c.headcountUnique == null ? "— (calcular)" : c.headcountUnique}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <span className="chip" style={{ fontWeight: 900 }}>{Number(c.totalDays || 0)}</span>
                    </td>
                    <td className="py-3 px-3 font-extrabold">{money(c.totalCommission)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

      </div>
    </div>
  );
}
