"use client";

import React, { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useAuth } from "@/src/contexts/AuthContext";
import { useSeason } from "@/src/contexts/SeasonContext";
import { useSearchParams } from "next/navigation";

// Semana: JUE -> MIE
const DAY_KEYS = ["Jue", "Vie", "Sab", "Dom", "Lun", "Mar", "Mie"];
const DAY_KEYS_NO_SUNDAY = ["Jue", "Vie", "Sab", "Lun", "Mar", "Mie"];

function toNumber(v) {
  if (v == null || v === "") return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function normalizeCell(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return null;
  return n;
}

// ✅ Normaliza headers (sin acentos, mayúsculas, espacios)
function normHeaderKey(s) {
  return String(s ?? "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

function findHeaderRow(rows) {
  for (let i = 0; i < Math.min(rows.length, 80); i++) {
    const r = rows[i] || [];
    const joined = r.map((x) => normHeaderKey(x)).join("|");
    if (joined.includes("ID") && joined.includes("JUE")) return i;
  }
  return -1;
}

function parseISO(d) {
  if (!d) return null;
  const [y, m, day] = d.split("-").map((x) => Number(x));
  if (!y || !m || !day) return null;
  return new Date(y, m - 1, day);
}

function toISODate(d) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

function extractWeekIdFromTitle(title, fallbackFrom) {
  const s = String(title || "");
  const m = s.match(/SEMANA\s*#\s*(\d+)/i);
  if (m) {
    const num = String(m[1]).padStart(2, "0");
    return `W${num}`;
  }
  if (fallbackFrom) return `W_${fallbackFrom}`;
  return "W00";
}

function buildDayDateMap(rangeFromISO) {
  const start = parseISO(rangeFromISO);
  if (!start) return null;

  const map = {};
  DAY_KEYS.forEach((k, idx) => {
    map[k] = toISODate(addDays(start, idx));
  });
  return map;
}

function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * ✅ Match flexible del código:
 * - trim
 * - si es numérico: quita ceros al inicio (01017 -> 1017)
 * - si trae cosas raras: intenta quedarse con dígitos; si no, deja el texto
 */
function normalizeEmployeeCode(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const digitsOnly = s.replace(/[^\d]/g, "");
  if (digitsOnly) return String(Number(digitsOnly)); // quita ceros al inicio
  return s.toUpperCase();
}

/**
 * ✅ Evita el error de React:
 * Convierte cualquier forma de "contratista" a string.
 */
function getContractorLabel(x) {
  if (!x) return "SIN CONTRATISTA";

  // Primero: contractorName string directo
  if (typeof x.contractorName === "string" && x.contractorName.trim()) return x.contractorName;

  // contractorId string directo
  if (typeof x.contractorId === "string" && x.contractorId.trim()) return x.contractorId;

  // A veces guardan contractorName como objeto/map (malo pero pasa)
  if (x.contractorName && typeof x.contractorName === "object") {
    const name = x.contractorName.contractorName || x.contractorName.name || "";
    const id = x.contractorName.contractorId || "";
    const label = String(name || id || "").trim();
    return label ? label : "SIN CONTRATISTA";
  }

  // A veces guardan contractor como objeto
  if (x.contractor && typeof x.contractor === "object") {
    const name = x.contractor.contractorName || x.contractor.name || "";
    const id = x.contractor.contractorId || "";
    const label = String(name || id || "").trim();
    return label ? label : "SIN CONTRATISTA";
  }

  // Último fallback: contractor (string)
  if (typeof x.contractor === "string" && x.contractor.trim()) return x.contractor;

  return "SIN CONTRATISTA";
}

/**
 * ✅ Normaliza matchStatus para que SIEMPRE sea string:
 * - Si ya viene "MATCH"/"NO_MATCH" => lo devuelve
 * - Si viene objeto/map => intenta leer .status o .matchStatus, si no, devuelve ""
 */
function normalizeMatchStatus(v) {
  if (!v) return "";
  if (typeof v === "string") return v;
  if (typeof v === "object") {
    const maybe =
      v.matchStatus || v.status || v.state || v.value || ""; // por si trae campos raros
    return typeof maybe === "string" ? maybe : "";
  }
  return "";
}

// =========================================
// 🔗 Contratista por employeeCode desde ARRIBO
// arrivalsPeople y trucks/*/people
// =========================================
async function getContractorMapForCodes({ sid, codes }) {
  const map = new Map();
  const uniq = Array.from(
    new Set((codes || []).filter(Boolean).map((x) => normalizeEmployeeCode(x)))
  ).filter(Boolean);

  if (uniq.length === 0) return map;

  // arrivalsPeople (employeeCode)
  for (const chunk of chunkArray(uniq, 10)) {
    const ref = collection(db, "seasons", sid, "arrivalsPeople");
    const qy = query(ref, where("employeeCode", "in", chunk));
    const snap = await getDocs(qy);

    snap.forEach((d) => {
      const x = d.data() || {};
      const code = normalizeEmployeeCode(x.employeeCode);
      if (!code) return;

      const cId = String(x?.contractor?.contractorId || x.contractorId || "").trim();
      const cName = String(x?.contractor?.name || x.contractorName || "").trim();

      map.set(code, {
        contractorId: cId || "",
        contractorName: (cName || "").toUpperCase(),
        source: "ARRIVALS_PEOPLE",
      });
    });
  }

  // trucks/*/people (collectionGroup people) (employeeCode)
  for (const chunk of chunkArray(uniq, 10)) {
    const qy = query(collectionGroup(db, "people"), where("employeeCode", "in", chunk));
    const snap = await getDocs(qy);

    snap.forEach((d) => {
      const path = d.ref.path || "";
      if (!path.includes(`seasons/${sid}/trucks/`)) return;

      const x = d.data() || {};
      const code = normalizeEmployeeCode(x.employeeCode);
      if (!code) return;

      const cId = String(x.contractorId || x?.contractor?.contractorId || "").trim();
      const cName = String(x.contractorName || x?.contractor?.name || "").trim();

      const prev = map.get(code);
      if (!prev) {
        map.set(code, {
          contractorId: cId || "",
          contractorName: (cName || "").toUpperCase(),
          source: "TRUCKS_PEOPLE",
        });
      } else {
        map.set(code, {
          contractorId: prev.contractorId || cId || "",
          contractorName: prev.contractorName || (cName || "").toUpperCase() || "",
          source: prev.source || "TRUCKS_PEOPLE",
        });
      }
    });
  }

  return map;
}

export default function DiasTrabajadosPage() {
  const { user } = useAuth();
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";
  const userTag = user?.email || user?.uid || "system";

  // ✅ Tabs vienen del menú lateral (SideBar): /dias-trabajados?tab=carga|alertas|reportes
  const search = useSearchParams();
  const tab = (search.get("tab") || "carga").toLowerCase();

  // ======================
  // UI: Carga Excel
  // ======================
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const [rangeFrom, setRangeFrom] = useState("");
  const [rangeTo, setRangeTo] = useState("");
  const [replaceIfExists, setReplaceIfExists] = useState(false);

  // ======================
  // Semanas cargadas (lista)
  // ======================
  const [weeks, setWeeks] = useState([]);
  const [selectedWeekId, setSelectedWeekId] = useState("");

  // ======================
  // Detalle de semana (entries)
  // ======================
  const [weekEntries, setWeekEntries] = useState([]);

  // Filtros Detalle de semana
  const [qText, setQText] = useState("");
  const [qContractor, setQContractor] = useState("");
  const [qFrom, setQFrom] = useState("");
  const [qTo, setQTo] = useState("");

  // ======================
  // Reporte por periodo (workdays)
  // ======================
  const [periodFrom, setPeriodFrom] = useState("");
  const [periodTo, setPeriodTo] = useState("");
  const [periodRows, setPeriodRows] = useState([]);
  const [periodBusy, setPeriodBusy] = useState(false);
  const [periodMsg, setPeriodMsg] = useState("");

  // ======================
  // ALERTAS
  // ======================
  const [alertsFrom, setAlertsFrom] = useState("");
  const [alertsTo, setAlertsTo] = useState("");
  const [alertsBusy, setAlertsBusy] = useState(false);
  const [alertsMsg, setAlertsMsg] = useState("");
  const [alertsRows, setAlertsRows] = useState([]);
  const [ranking30, setRanking30] = useState([]); // top faltas 30 días

  // ======================
  // Cargar semanas
  // ======================
  useEffect(() => {
    if (!sid) return;

    const ref = collection(db, "seasons", sid, "workweeks");
    const qy = query(ref, orderBy("rangeFrom", "desc"));

    const unsub = onSnapshot(
      qy,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setWeeks(list);
        if (!selectedWeekId && list.length) setSelectedWeekId(list[0].id);
      },
      (e) => console.error(e)
    );

    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sid]);

  // ======================
  // Cargar entries semana seleccionada
  // ======================
  useEffect(() => {
    if (!sid || !selectedWeekId) {
      setWeekEntries([]);
      return;
    }

    const ref = collection(db, "seasons", sid, "workweeks", selectedWeekId, "entries");
    const qy = query(ref, orderBy("fullName", "asc"));

    const unsub = onSnapshot(
      qy,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setWeekEntries(list);
      },
      (e) => console.error(e)
    );

    return () => unsub();
  }, [sid, selectedWeekId]);

  const selectedWeek = useMemo(
    () => weeks.find((w) => w.id === selectedWeekId) || null,
    [weeks, selectedWeekId]
  );

  // ======================
  // Filtro detalle semana
  // ======================
  const filteredEntries = useMemo(() => {
    const text = String(qText || "").trim().toUpperCase();
    const contractorQ = String(qContractor || "").trim().toUpperCase();
    const from = qFrom || "";
    const to = qTo || "";

    return (weekEntries || []).filter((r) => {
      const id = String(r.employeeId || r.id || "").toUpperCase();
      const full = String(r.fullName || "").toUpperCase();
      const contractor = String(getContractorLabel(r)).toUpperCase();

      const rf = String(r.rangeFrom || "");
      const rt = String(r.rangeTo || "");

      if (text) {
        const okText = id.includes(text) || full.includes(text);
        if (!okText) return false;
      }

      if (contractorQ) {
        if (!contractor.includes(contractorQ)) return false;
      }

      if (from && rt && rt < from) return false;
      if (to && rf && rf > to) return false;

      return true;
    });
  }, [weekEntries, qText, qContractor, qFrom, qTo]);

  // ======================
  // Guardar Excel (con MATCH)
  // ======================
  async function handleProcess() {
    if (!file) return;

    if (!rangeFrom || !rangeTo) {
      setMsg("❌ Debes seleccionar el rango (Desde/Hasta) del archivo antes de cargar.");
      return;
    }

    const fromD = parseISO(rangeFrom);
    const toD = parseISO(rangeTo);
    if (!fromD || !toD) {
      setMsg("❌ Rango inválido. Usa el selector de fechas.");
      return;
    }

    const diffDays = Math.round((toD - fromD) / (1000 * 60 * 60 * 24));
    if (diffDays !== 6) {
      setMsg("❌ El rango debe ser exactamente de JUEVES a MIÉRCOLES (7 días).");
      return;
    }

    setBusy(true);
    setMsg("");

    try {
      // ======================
      // 1) Cargar PADRÓN (workers) UNA SOLA VEZ
      // ======================
      const workersRef = collection(db, "seasons", sid, "workers");
      const workersSnap = await getDocs(workersRef);

      const workersMap = new Map();
      workersSnap.forEach((d) => {
        const w = d.data() || {};
        const code = normalizeEmployeeCode(w.employeeId || d.id);
        if (!code) return;
        workersMap.set(code, { id: d.id, ...w });
      });

      // ======================
      // 2) Leer Excel
      // ======================
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });

      const firstSheetName = wb.SheetNames[0];
      const firstSheet = wb.Sheets[firstSheetName];
      const a1 = firstSheet?.["A1"]?.v;

      const weekId = extractWeekIdFromTitle(a1, rangeFrom);
      const weekRef = doc(db, "seasons", sid, "workweeks", weekId);
      const existing = await getDoc(weekRef);

      if (existing.exists() && !replaceIfExists) {
        setMsg(`❌ Ya existe la semana ${weekId}. Marca "Reemplazar semana si ya existe" si deseas sustituirla.`);
        setBusy(false);
        return;
      }

      const dayDateMap = buildDayDateMap(rangeFrom);

      // Si reemplaza: borra entries
      if (existing.exists() && replaceIfExists) {
        const entriesRef = collection(db, "seasons", sid, "workweeks", weekId, "entries");
        const snap = await getDocs(query(entriesRef, limit(3000)));
        if (!snap.empty) {
          let delBatch = writeBatch(db);
          let delCount = 0;
          for (const d of snap.docs) {
            delBatch.delete(d.ref);
            delCount++;
            if (delCount >= 450) {
              await delBatch.commit();
              delBatch = writeBatch(db);
              delCount = 0;
            }
          }
          if (delCount > 0) await delBatch.commit();
        }
      }

      // Parse Excel -> parsed[]
      const parsed = [];
      const codesSet = new Set();

      for (const sheetName of wb.SheetNames) {
        const ws = wb.Sheets[sheetName];
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });

        const headerRowIndex = findHeaderRow(rows);
        if (headerRowIndex === -1) continue;

        const headerRaw = rows[headerRowIndex].map((h) => String(h ?? "").trim());
        const headerNorm = headerRaw.map((h) => normHeaderKey(h));

        const colIndex = {};
        headerNorm.forEach((h, idx) => (colIndex[h] = idx));

        const idxId = colIndex["ID"];
        const idxNombre = colIndex["NOMBRE"];

        if (idxId == null || idxNombre == null) continue;

        const dayIdx = {};
        for (const d of DAY_KEYS) {
          const dn = normHeaderKey(d);
          dayIdx[d] = colIndex[dn] ?? null;
        }

        for (let rr = headerRowIndex + 1; rr < rows.length; rr++) {
          const row = rows[rr];
          const idRaw = row?.[idxId];
          if (idRaw == null || idRaw === "") break;

          const employeeId = normalizeEmployeeCode(idRaw);
          if (!employeeId) continue;

          const nombre = String(row?.[idxNombre] ?? "").trim();
          const fullName = String(nombre || "").replace(/\s+/g, " ").trim();

          const amounts = {};
          for (const d of DAY_KEYS) {
            const idx = dayIdx[d];
            amounts[d] = idx == null ? null : normalizeCell(row?.[idx]);
          }

          const daysWorked = DAY_KEYS.reduce((acc, d) => acc + (toNumber(amounts[d]) > 0 ? 1 : 0), 0);
          const absences = DAY_KEYS_NO_SUNDAY.reduce((acc, d) => acc + (toNumber(amounts[d]) > 0 ? 0 : 1), 0);

          parsed.push({
            employeeId,
            fullName,
            amounts,
            daysWorked,
            absences,
            sourceSheet: sheetName,
          });

          codesSet.add(employeeId);
        }
      }

      // ======================
      // 3) Contratista por ARRIBO
      // ======================
      const codes = Array.from(codesSet);
      const contractorMap = await getContractorMapForCodes({ sid, codes });

      // ======================
      // 4) Guardar entries + workdays con matchStatus/commissionEligible
      // ======================
      let writes = [];
      let writeCount = 0;
      let totalSaved = 0;

      async function commitChunk() {
        if (writes.length === 0) return;
        const batch = writeBatch(db);
        for (const w of writes) batch.set(w.ref, w.data, w.options);
        await batch.commit();
        writes = [];
        writeCount = 0;
      }

      for (const p of parsed) {
        const worker = workersMap.get(p.employeeId) || null;
        const arribo = contractorMap.get(p.employeeId) || null;

        const matchSource = worker ? "WORKERS" : arribo ? "ARRIBO" : "NONE";
        const matchStatus = matchSource === "NONE" ? "NO_MATCH" : "MATCH";
        const commissionEligible = matchStatus === "MATCH";

        // Contratista final (prioridad: ARRIBO > WORKERS)
        let contractorId = "";
        let contractorName = "";

        if (!commissionEligible) {
          contractorId = "NO_MATCH";
          contractorName = "NO MATCH";
        } else if (arribo?.contractorId || arribo?.contractorName) {
          contractorId = arribo.contractorId || "SIN_CONTRATISTA";
          contractorName = (arribo.contractorName || "SIN CONTRATISTA").toUpperCase();
        } else {
          const wId = String(worker?.contractorId || worker?.contractor?.contractorId || "").trim();
          const wName = String(worker?.contractorName || worker?.contractor?.name || "").trim();
          contractorId = wId || "SIN_CONTRATISTA";
          contractorName = (wName || "SIN CONTRATISTA").toUpperCase();
        }

        // weekly entry
        const entryRef = doc(db, "seasons", sid, "workweeks", weekId, "entries", p.employeeId);

        writes.push({
          ref: entryRef,
          data: {
            seasonId: sid,
            weekId,
            employeeId: p.employeeId,
            fullName: (p.fullName || "").toUpperCase(),
            sourceSheet: p.sourceSheet,
            rangeFrom,
            rangeTo,

            daysWorked: p.daysWorked,
            absences: p.absences,
            amounts: p.amounts,

            matchStatus,
            matchSource,
            commissionEligible,
            contractorId,
            contractorName,

            createdAt: serverTimestamp(),
            createdBy: userTag,
            updatedAt: serverTimestamp(),
            updatedBy: userTag,
          },
          options: { merge: true },
        });

        writeCount++;
        totalSaved++;

        // workdays
        for (const d of DAY_KEYS) {
          const dateISO = dayDateMap?.[d];
          if (!dateISO) continue;

          const amount = toNumber(p.amounts[d]);
          let status = "ABSENT";
          if (amount > 0) status = "WORKED";
          else status = d === "Dom" ? "OFF" : "ABSENT";

          const dayRef = doc(db, "seasons", sid, "workdays", `${p.employeeId}_${dateISO}`);

          writes.push({
            ref: dayRef,
            data: {
              seasonId: sid,
              employeeId: p.employeeId,
              date: dateISO,
              dayKey: d,
              status,
              amount: amount > 0 ? amount : 0,

              fullName: (p.fullName || "").toUpperCase(),

              matchStatus,
              matchSource,
              commissionEligible,
              contractorId,
              contractorName,

              weekId,
              rangeFrom,
              rangeTo,
              sourceSheet: p.sourceSheet,

              updatedAt: serverTimestamp(),
              updatedBy: userTag,
              createdAt: serverTimestamp(),
              createdBy: userTag,
            },
            options: { merge: true },
          });

          writeCount++;
          if (writeCount >= 450) await commitChunk();
        }

        if (writeCount >= 450) await commitChunk();
      }

      await commitChunk();

      // metadata de semana
      await setDoc(
        weekRef,
        {
          seasonId: sid,
          weekId,
          rangeFrom,
          rangeTo,
          endDate: rangeTo,
          fileName: file?.name || "",
          sourceFileName: file?.name || "",
          records: totalSaved,
          createdAt: serverTimestamp(),
          createdBy: userTag,
          updatedAt: serverTimestamp(),
          updatedBy: userTag,
        },
        { merge: true }
      );

      setSelectedWeekId(weekId);
      setMsg(`Listo ✅ Semana ${weekId} guardada. Registros: ${totalSaved}. Rango: ${rangeFrom} → ${rangeTo}.`);
    } catch (e) {
      console.error(e);
      setMsg("Error ❌ No se pudo procesar el Excel. Revisa consola y reglas/permisos.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteWeek(weekId) {
    const ok = window.confirm(`¿Eliminar la semana ${weekId}?\n\nEsto borrará metadata y entries de esa semana.`);
    if (!ok) return;

    try {
      const entriesRef = collection(db, "seasons", sid, "workweeks", weekId, "entries");
      const snap = await getDocs(query(entriesRef, limit(3000)));
      if (!snap.empty) {
        let b = writeBatch(db);
        let c = 0;
        for (const d of snap.docs) {
          b.delete(d.ref);
          c++;
          if (c >= 450) {
            await b.commit();
            b = writeBatch(db);
            c = 0;
          }
        }
        if (c > 0) await b.commit();
      }

      await deleteDoc(doc(db, "seasons", sid, "workweeks", weekId));

      if (selectedWeekId === weekId) {
        setSelectedWeekId("");
        setWeekEntries([]);
      }
    } catch (e) {
      console.error(e);
      alert("No se pudo eliminar la semana. Revisa permisos/reglas.");
    }
  }

  async function loadPeriod() {
    if (!periodFrom || !periodTo) {
      setPeriodMsg("❌ Selecciona Desde/Hasta.");
      return;
    }
    setPeriodBusy(true);
    setPeriodMsg("");
    setPeriodRows([]);

    try {
      const ref = collection(db, "seasons", sid, "workdays");
      const qy = query(ref, where("date", ">=", periodFrom), where("date", "<=", periodTo), orderBy("date", "asc"));
      const snap = await getDocs(qy);

      const map = new Map();
      snap.forEach((d) => {
        const x = d.data() || {};
        const id = String(x.employeeId || "");
        if (!id) return;

        if (!map.has(id)) {
          map.set(id, {
            employeeId: id,
            fullName: x.fullName || "",
            contractorName: String(getContractorLabel(x)),
            matchStatus: normalizeMatchStatus(x.matchStatus) || "",
            commissionEligible: !!x.commissionEligible,
            worked: 0,
            absences: 0,
            off: 0,
          });
        }

        const rec = map.get(id);
        if (x.status === "WORKED") rec.worked += 1;
        else if (x.status === "ABSENT") rec.absences += 1;
        else if (x.status === "OFF") rec.off += 1;

        if (!rec.fullName && x.fullName) rec.fullName = x.fullName;
        if ((!rec.contractorName || rec.contractorName === "SIN CONTRATISTA") && x) rec.contractorName = String(getContractorLabel(x));
        if (!rec.matchStatus && x.matchStatus) rec.matchStatus = normalizeMatchStatus(x.matchStatus) || "";
      });

      const list = Array.from(map.values()).sort((a, b) => String(a.fullName).localeCompare(String(b.fullName)));
      setPeriodRows(list);
      setPeriodMsg(`✅ Listo. Registros encontrados: ${snap.size}. Empleados: ${list.length}.`);
    } catch (e) {
      console.error(e);
      setPeriodMsg("❌ No se pudo cargar el periodo. Revisa índices/permisos.");
    } finally {
      setPeriodBusy(false);
    }
  }

  async function loadAlerts() {
    if (!alertsFrom || !alertsTo) {
      setAlertsMsg("❌ Selecciona Desde/Hasta.");
      return;
    }

    setAlertsBusy(true);
    setAlertsMsg("");
    setAlertsRows([]);
    setRanking30([]);

    try {
      const ref = collection(db, "seasons", sid, "workdays");
      const qy = query(ref, where("date", ">=", alertsFrom), where("date", "<=", alertsTo), orderBy("date", "asc"));
      const snap = await getDocs(qy);

      const byEmp = new Map();
      snap.forEach((d) => {
        const x = d.data() || {};
        const id = String(x.employeeId || "").trim();
        if (!id) return;

        if (!byEmp.has(id)) {
          byEmp.set(id, {
            employeeId: id,
            fullName: x.fullName || "",
            contractorName: String(getContractorLabel(x)),
            matchStatus: normalizeMatchStatus(x.matchStatus) || "",
            days: [],
          });
        }
        const rec = byEmp.get(id);
        rec.days.push({ date: x.date, status: x.status });
        if (!rec.fullName && x.fullName) rec.fullName = x.fullName;
        if ((!rec.contractorName || rec.contractorName === "SIN CONTRATISTA") && x) rec.contractorName = String(getContractorLabel(x));
        if (!rec.matchStatus && x.matchStatus) rec.matchStatus = normalizeMatchStatus(x.matchStatus) || "";
      });

      const alerts = [];

      for (const rec of byEmp.values()) {
        const abs = rec.days.filter((d) => d.status === "ABSENT").length;

        let maxConsecAbs = 0;
        let streak = 0;
        for (const d of rec.days) {
          if (d.status === "ABSENT") {
            streak += 1;
            if (streak > maxConsecAbs) maxConsecAbs = streak;
          } else {
            streak = 0; // WORKED u OFF rompen la racha
          }
        }

        const flags = [];
        if (maxConsecAbs >= 3) flags.push(`3+ días seguidos sin trabajar (${maxConsecAbs})`);
        if (abs >= 3) flags.push(`3+ faltas en el rango (${abs})`);
        if (String(rec.matchStatus || "").toUpperCase() === "NO_MATCH") flags.push("NO_MATCH (no cuenta comisión)");

        if (flags.length) {
          alerts.push({
            employeeId: rec.employeeId,
            fullName: rec.fullName || "",
            contractorName: rec.contractorName || "SIN CONTRATISTA",
            absences: abs,
            maxConsecAbs,
            flags: flags.join(" · "),
          });
        }
      }

      alerts.sort((a, b) => String(a.fullName).localeCompare(String(b.fullName)));
      setAlertsRows(alerts);

      // Ranking 30 días
      const toD = parseISO(alertsTo);
      const from30 = toD ? toISODate(addDays(toD, -29)) : "";
      if (from30) {
        const q30 = query(ref, where("date", ">=", from30), where("date", "<=", alertsTo), orderBy("date", "asc"));
        const s30 = await getDocs(q30);

        const m30 = new Map();
        s30.forEach((dd) => {
          const x = dd.data() || {};
          const id = String(x.employeeId || "").trim();
          if (!id) return;

          if (!m30.has(id)) {
            m30.set(id, {
              employeeId: id,
              fullName: x.fullName || "",
              contractorName: String(getContractorLabel(x)),
              absences: 0,
            });
          }
          const rec = m30.get(id);
          if (x.status === "ABSENT") rec.absences += 1;

          if (!rec.fullName && x.fullName) rec.fullName = x.fullName;
          if ((!rec.contractorName || rec.contractorName === "SIN CONTRATISTA") && x) rec.contractorName = String(getContractorLabel(x));
        });

        const top = Array.from(m30.values())
          .filter((x) => x.absences > 0)
          .sort((a, b) => b.absences - a.absences)
          .slice(0, 200);

        setRanking30(top);
      }

      setAlertsMsg(`✅ Alertas encontradas: ${alerts.length}`);
    } catch (e) {
      console.error(e);
      setAlertsMsg("❌ No se pudieron cargar alertas. Revisa índices/permisos.");
    } finally {
      setAlertsBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {tab === "carga" ? (
        <>
          <div className="card p-6 space-y-4">
            <div className="text-xl font-extrabold">Carga semanal (Excel)</div>
            <div className="text-sm text-bay-text2">
              Semana: JUE→MIÉ. Domingo no cuenta como falta (si hay monto en domingo, sí cuenta como trabajado).
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <div className="label">Desde (Jueves) — YYYY-MM-DD</div>
                <input className="input" type="date" value={rangeFrom} onChange={(e) => setRangeFrom(e.target.value)} />
              </div>

              <div>
                <div className="label">Hasta (Miércoles) — YYYY-MM-DD</div>
                <input className="input" type="date" value={rangeTo} onChange={(e) => setRangeTo(e.target.value)} />
              </div>

              <div className="flex items-end gap-3 flex-wrap">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={replaceIfExists}
                    onChange={(e) => setReplaceIfExists(e.target.checked)}
                  />
                  Reemplazar semana si ya existe
                </label>
              </div>
            </div>

            <input className="input" type="file" accept=".xlsx,.xls" onChange={(e) => setFile(e.target.files?.[0] || null)} />

            <button className="btn-primary h-[44px] px-6" disabled={!file || busy} onClick={handleProcess}>
              {busy ? "Procesando..." : "Procesar y guardar"}
            </button>

            {msg ? <div className="text-sm">{msg}</div> : null}
          </div>

          <div className="card p-6">
            <div className="text-xl font-extrabold">Semanas cargadas</div>
            <div className="text-sm text-bay-text2">Ruta — seasons/{sid}/workweeks</div>

            <div className="overflow-x-auto mt-4">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th className="py-2 pr-3">Semana</th>
                    <th className="py-2 pr-3">Rango</th>
                    <th className="py-2 pr-3">Registros</th>
                    <th className="py-2 pr-3">Archivo</th>
                    <th className="py-2 pr-3">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {weeks.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-4 text-bay-text2">
                        Aún no hay semanas cargadas.
                      </td>
                    </tr>
                  ) : (
                    weeks.map((w) => {
                      const active = w.id === selectedWeekId;
                      return (
                        <tr key={`wk-${w.id}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                          <td className="py-3 pr-3 font-semibold">{w.id}</td>
                          <td className="py-3 pr-3">{w.rangeFrom ? `${w.rangeFrom} → ${w.rangeTo}` : "-"}</td>
                          <td className="py-3 pr-3">{Number(w.records || 0)}</td>
                          <td className="py-3 pr-3">{w.fileName || w.sourceFileName || "-"}</td>
                          <td className="py-3 pr-3">
                            <div className="flex gap-2">
                              <button
                                type="button"
                                className={active ? "btn btn-status" : "btn btn-ghost"}
                                onClick={() => setSelectedWeekId(w.id)}
                              >
                                {active ? "Seleccionada" : "Seleccionar"}
                              </button>
                              <button type="button" className="btn btn-danger" onClick={() => deleteWeek(w.id)}>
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

            <div className="text-xs text-bay-text2 mt-3">
              Tip: si deseas sustituir un archivo, marca “Reemplazar semana si ya existe” y vuelve a cargar el Excel.
            </div>
          </div>

          <div className="card p-6">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <div className="text-xl font-extrabold">Detalle de semana</div>
                <div className="text-sm text-bay-text2">
                  Semana: <b>{selectedWeekId || "-"}</b> — Ruta seasons/{sid}/workweeks/{selectedWeekId || "-"}/entries
                </div>
                {selectedWeek ? (
                  <div className="text-xs text-bay-text2 mt-1">
                    Rango: <b>{selectedWeek.rangeFrom}</b> → <b>{selectedWeek.rangeTo}</b>
                  </div>
                ) : null}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-5 gap-3" style={{ minWidth: 520 }}>
                <div className="md:col-span-2">
                  <div className="label">Buscar (código o nombre)</div>
                  <input
                    className="input"
                    placeholder="Ej: 12345 o JUAN PEREZ"
                    value={qText}
                    onChange={(e) => setQText(e.target.value)}
                  />
                </div>

                <div>
                  <div className="label">Contratista</div>
                  <input
                    className="input"
                    placeholder="Ej: CTR-08 o GABINO"
                    value={qContractor}
                    onChange={(e) => setQContractor(e.target.value)}
                  />
                </div>

                <div>
                  <div className="label">Desde</div>
                  <input className="input" type="date" value={qFrom} onChange={(e) => setQFrom(e.target.value)} />
                </div>

                <div>
                  <div className="label">Hasta</div>
                  <input className="input" type="date" value={qTo} onChange={(e) => setQTo(e.target.value)} />
                </div>

                <div className="flex items-end">
                  <button
                    type="button"
                    className="btn btn-status h-[44px] px-4 w-full"
                    onClick={() => {
                      setQText("");
                      setQContractor("");
                      setQFrom("");
                      setQTo("");
                    }}
                  >
                    Limpiar
                  </button>
                </div>
              </div>
            </div>

            <div
              className="overflow-x-auto mt-4"
              style={{
                maxHeight: 520,
                overflowY: "auto",
                border: "1px solid var(--border)",
                borderRadius: 12,
              }}
            >
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left" style={{ position: "sticky", top: 0, background: "var(--card)", zIndex: 5 }}>
                    <th className="py-2 pr-3">Código</th>
                    <th className="py-2 pr-3">Nombre completo</th>
                    <th className="py-2 pr-3">Días trabajados</th>
                    <th className="py-2 pr-3">Faltas</th>
                    <th className="py-2 pr-3">Contratista</th>
                    <th className="py-2 pr-3">Match</th>
                    <th className="py-2 pr-3">Hoja</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEntries.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-4 text-bay-text2">
                        Sin resultados.
                      </td>
                    </tr>
                  ) : (
                    filteredEntries.map((row) => {
                      const id = row.employeeId || row.id;
                      const ms = normalizeMatchStatus(row.matchStatus) || "";
                      const isNoMatch = String(ms).toUpperCase() === "NO_MATCH";
                      return (
                        <tr key={`row-${id}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                          <td className="py-3 pr-3 font-semibold">{id}</td>
                          <td className="py-3 pr-3 font-semibold">{row.fullName || "-"}</td>
                          <td className="py-3 pr-3">
                            <span className="chip" style={{ fontWeight: 900 }}>
                              {Number(row.daysWorked || 0)}
                            </span>
                          </td>
                          <td className="py-3 pr-3">
                            <span className="chip" style={{ fontWeight: 900 }}>
                              {Number(row.absences || 0)}
                            </span>
                          </td>
                          <td className="py-3 pr-3">{String(getContractorLabel(row))}</td>
                          <td className="py-3 pr-3">
                            <span className="chip" style={{ fontWeight: 900, opacity: isNoMatch ? 0.6 : 1 }}>
                              {ms || "-"}
                            </span>
                          </td>
                          <td className="py-3 pr-3">{row.sourceSheet || "-"}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="text-xs text-bay-text2 mt-3">
              Nota: Domingo solo cuenta como trabajado si hay monto. Si no hay monto, se guarda como OFF (no falta).
              Registros con <b>NO_MATCH</b> no serán elegibles para comisión.
            </div>
          </div>
        </>
      ) : null}

      {tab === "alertas" ? (
        <div className="card p-6 space-y-4">
          <div className="text-xl font-extrabold">Alertas</div>
          <div className="text-sm text-bay-text2">
            Reglas: (1) 3+ días seguidos sin trabajar, (2) 3+ faltas en el rango, (3) ranking faltas últimos 30 días.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <div className="label">Desde</div>
              <input className="input" type="date" value={alertsFrom} onChange={(e) => setAlertsFrom(e.target.value)} />
            </div>
            <div>
              <div className="label">Hasta</div>
              <input className="input" type="date" value={alertsTo} onChange={(e) => setAlertsTo(e.target.value)} />
            </div>
            <div className="flex items-end gap-2">
              <button className="btn-primary h-[44px] px-6" disabled={alertsBusy} onClick={loadAlerts}>
                {alertsBusy ? "Cargando..." : "Buscar alertas"}
              </button>
            </div>
          </div>

          {alertsMsg ? <div className="text-sm">{alertsMsg}</div> : null}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left">
                  <th className="py-2 pr-3">Código</th>
                  <th className="py-2 pr-3">Nombre completo</th>
                  <th className="py-2 pr-3">Contratista</th>
                  <th className="py-2 pr-3">Faltas</th>
                  <th className="py-2 pr-3">Faltas seguidas</th>
                  <th className="py-2 pr-3">Estatus</th>
                </tr>
              </thead>
              <tbody>
                {alertsRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-4 text-bay-text2">
                      Selecciona un rango y presiona “Buscar alertas”.
                    </td>
                  </tr>
                ) : (
                  alertsRows.map((a) => (
                    <tr key={`al-${a.employeeId}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="py-3 pr-3 font-semibold">{a.employeeId}</td>
                      <td className="py-3 pr-3 font-semibold">{a.fullName || "-"}</td>
                      <td className="py-3 pr-3">{String(a.contractorName || "SIN CONTRATISTA")}</td>
                      <td className="py-3 pr-3">{a.absences}</td>
                      <td className="py-3 pr-3">{a.maxConsecAbs}</td>
                      <td className="py-3 pr-3">{a.flags}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="card p-5">
            <div className="text-lg font-extrabold">Ranking: más faltas últimos 30 días</div>
            <div className="text-sm text-bay-text2">
              Se calcula con workdays (ABSENT) del rango [hasta - 29 días, hasta].
            </div>

            <div
              className="mt-3"
              style={{ maxHeight: 380, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 12 }}
            >
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left" style={{ position: "sticky", top: 0, background: "var(--card)", zIndex: 5 }}>
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 pr-3">Código</th>
                    <th className="py-2 pr-3">Nombre</th>
                    <th className="py-2 pr-3">Contratista</th>
                    <th className="py-2 pr-3">Faltas</th>
                  </tr>
                </thead>
                <tbody>
                  {ranking30.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-4 text-bay-text2">
                        Selecciona “Hasta” y busca alertas para generar el ranking.
                      </td>
                    </tr>
                  ) : (
                    ranking30.map((r, idx) => (
                      <tr key={`rk-${r.employeeId}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                        <td className="py-2 pr-3">{idx + 1}</td>
                        <td className="py-2 pr-3 font-semibold">{r.employeeId}</td>
                        <td className="py-2 pr-3">{r.fullName || "-"}</td>
                        <td className="py-2 pr-3">{String(r.contractorName || "SIN CONTRATISTA")}</td>
                        <td className="py-2 pr-3">
                          <span className="chip" style={{ fontWeight: 900 }}>
                            {r.absences}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {tab === "reportes" ? (
        <div className="card p-6 space-y-4">
          <div className="text-xl font-extrabold">Historial por periodo (cualquier rango)</div>
          <div className="text-sm text-bay-text2">
            Selecciona un rango y verás trabajados/faltas por trabajador (se consulta en seasons/{sid}/workdays).
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <div className="label">Desde</div>
              <input className="input" type="date" value={periodFrom} onChange={(e) => setPeriodFrom(e.target.value)} />
            </div>
            <div>
              <div className="label">Hasta</div>
              <input className="input" type="date" value={periodTo} onChange={(e) => setPeriodTo(e.target.value)} />
            </div>
            <div className="flex items-end gap-2">
              <button className="btn-primary h-[44px] px-6" disabled={periodBusy} onClick={loadPeriod}>
                {periodBusy ? "Cargando..." : "Ver periodo"}
              </button>
            </div>
          </div>

          {periodMsg ? <div className="text-sm">{periodMsg}</div> : null}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left">
                  <th className="py-2 pr-3">Código</th>
                  <th className="py-2 pr-3">Nombre completo</th>
                  <th className="py-2 pr-3">Trabajados</th>
                  <th className="py-2 pr-3">Faltas</th>
                  <th className="py-2 pr-3">Contratista</th>
                  <th className="py-2 pr-3">Match</th>
                  <th className="py-2 pr-3">OFF (Dom)</th>
                </tr>
              </thead>
              <tbody>
                {periodRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-4 text-bay-text2">
                      Selecciona un rango y presiona “Ver periodo”.
                    </td>
                  </tr>
                ) : (
                  periodRows.map((r) => {
                    const ms = normalizeMatchStatus(r.matchStatus) || "";
                    return (
                      <tr key={`per-${r.employeeId}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                        <td className="py-3 pr-3 font-semibold">{r.employeeId}</td>
                        <td className="py-3 pr-3 font-semibold">{r.fullName || "-"}</td>
                        <td className="py-3 pr-3">
                          <span className="chip" style={{ fontWeight: 900 }}>
                            {r.worked}
                          </span>
                        </td>
                        <td className="py-3 pr-3">
                          <span className="chip" style={{ fontWeight: 900 }}>
                            {r.absences}
                          </span>
                        </td>
                        <td className="py-3 pr-3">{String(r.contractorName || "SIN CONTRATISTA")}</td>
                        <td className="py-3 pr-3">{ms || "-"}</td>
                        <td className="py-3 pr-3">
                          <span className="chip" style={{ fontWeight: 900 }}>
                            {r.off}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
