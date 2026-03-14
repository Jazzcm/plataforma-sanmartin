"use client";

import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import { db } from "@/src/lib/firebase";

// ===============================
// Utils
// ===============================
export function U(s) {
  return String(s || "").trim().toUpperCase();
}

export function safeDate(v) {
  // Firestore Timestamp | string | null | {_seconds}
  if (!v) return null;
  if (typeof v === "string") return v;
  if (v?.toDate) return v.toDate().toISOString().slice(0, 10);
  if (typeof v === "object" && v._seconds) {
    const d = new Date(v._seconds * 1000);
    return d.toISOString().slice(0, 10);
  }
  return null;
}

export function fullNameFromArrivalsDoc(d) {
  const first = d?.firstName || d?.nombre || "";
  const last = d?.lastName || "";
  return `${String(first).trim()} ${String(last).trim()}`.trim();
}

export function computeCurrentStatus({ bajaExitDate }) {
  return bajaExitDate ? "BAJA" : "ACTIVO";
}

// ===============================
// Expedientes - Población base (ARRIBO)
// ===============================

/**
 * Fuente 1 (Arribo propio): seasons/{sid}/arrivalsPeople
 * OJO: aquí el id se llama employeeCode
 */
export async function fetchArriboPropioRoster(seasonId, max = 2500) {
  const col = collection(db, "seasons", seasonId, "arrivalsPeople");
  const qy = query(col, orderBy("date", "desc"), limit(max));
  const snap = await getDocs(qy);

  return snap.docs
    .map((d) => {
      const x = d.data();
      const employeeId = String(x.employeeCode || "").trim();
      if (!employeeId) return null;

      return {
        employeeId,
        source: "PROPIO",
        fullName: fullNameFromArrivalsDoc(x) || null,
        arrivalDate: safeDate(x.date),
        contractorId: x.contractor?.contractorId || null,
        contractorName: x.contractor?.name || null,
        gender: x.gender || null,
        birthDate: x.birthDate || null,
        docPath: d.ref.path,
      };
    })
    .filter(Boolean);
}

/**
 * Fuente 2 (Arribo camión): seasons/{sid}/trucks/{truckId}/people
 * Nota: algunas subcolecciones están vacías, pero cuando hay personas ahí,
 * el employeeId está dentro del doc person.
 * La fecha real del camión viene del padre: seasons/{sid}/trucks/{truckId}.arrivalDate
 */
export async function fetchArriboCamionRoster(seasonId, maxTrucks = 200, maxPeoplePerTruck = 600) {
  const trucksCol = collection(db, "seasons", seasonId, "trucks");
  const trucksSnap = await getDocs(query(trucksCol, limit(maxTrucks)));

  // Carga arrivalDate por camión (en memoria)
  const truckArrivalById = new Map();
  trucksSnap.forEach((t) => {
    const td = t.data();
    truckArrivalById.set(t.id, safeDate(td.arrivalDate) || null);
  });

  // Leemos people subcollection por camión (si está vacía, regresa 0)
  const roster = [];
  for (const t of trucksSnap.docs) {
    const truckId = t.id;
    const peopleCol = collection(db, "seasons", seasonId, "trucks", truckId, "people");
    const peopleSnap = await getDocs(query(peopleCol, limit(maxPeoplePerTruck)));

    peopleSnap.forEach((p) => {
      const x = p.data();
      const employeeId = String(x.employeeId || x.employeeCode || p.id || "").trim();
      if (!employeeId) return;

      roster.push({
        employeeId,
        source: "CAMION",
        truckId,
        fullName: x.fullName || null,
        arrivalDate: truckArrivalById.get(truckId) || null,
        contractorId: x.contractorId || null,
        contractorName: x.contractorName || null,
        docPath: p.ref.path,
      });
    });
  }

  return roster;
}

/**
 * PeopleIndex (rápido): seasons/{sid}/peopleIndex
 * OJO: peopleIndex puede incluir gente de workdays; nosotros filtramos con roster de Arribo.
 */
export async function fetchPeopleIndexMap(seasonId, max = 4000) {
  const col = collection(db, "seasons", seasonId, "peopleIndex");
  const snap = await getDocs(query(col, orderBy("fullName"), limit(max)));

  const map = new Map();
  snap.docs.forEach((d) => {
    map.set(d.id, { id: d.id, ...d.data() }); // id = employeeId
  });

  return map;
}

// ===============================
// Detalle por persona (Temporada actual)
// ===============================

export async function fetchArrivalsPropio(seasonId, employeeId) {
  const col = collection(db, "seasons", seasonId, "arrivalsPeople");
  const qy = query(col, where("employeeCode", "==", employeeId), orderBy("date", "asc"));
  const snap = await getDocs(qy);

  return snap.docs.map((d) => {
    const x = d.data();
    return {
      source: "PROPIO",
      date: safeDate(x.date),
      contractor: x.contractor || null,
      fullName: fullNameFromArrivalsDoc(x) || null,
      docPath: d.ref.path,
    };
  });
}

export async function fetchArrivalsCamion(seasonId, employeeId) {
  // Busca en cualquier subcolección llamada "people"
  // y luego filtra los paths que estén dentro de /seasons/{sid}/trucks/
  const qy = query(collectionGroup(db, "people"), where("employeeId", "==", employeeId), limit(800));
  const snap = await getDocs(qy);

  const rows = [];
  for (const docSnap of snap.docs) {
    const p = docSnap.ref.path;
    if (!p.includes(`/seasons/${seasonId}/`)) continue;
    if (!p.includes(`/trucks/`)) continue;
    if (p.includes(`/returnTrucks/`)) continue;

    const parts = p.split("/");
    const idx = parts.indexOf("trucks");
    const truckId = idx >= 0 ? parts[idx + 1] : null;

    let arrivalDate = null;
    if (truckId) {
      const truckRef = doc(db, "seasons", seasonId, "trucks", truckId);
      const truckSnap = await getDoc(truckRef);
      arrivalDate = truckSnap.exists() ? safeDate(truckSnap.data().arrivalDate) : null;
    }

    rows.push({
      source: "CAMION",
      date: arrivalDate,
      truckId,
      docPath: p,
    });
  }

  rows.sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  return rows;
}

export async function fetchBajaDirecta(seasonId, employeeId) {
  const col = collection(db, "seasons", seasonId, "bajas");
  const qy = query(col, where("employeeId", "==", employeeId), orderBy("exitDate", "asc"));
  const snap = await getDocs(qy);
  return snap.docs.map((d) => ({ id: d.id, ...d.data(), docPath: d.ref.path }));
}

export async function fetchBajasReturnTruck(seasonId, employeeId) {
  const qy = query(collectionGroup(db, "people"), where("employeeId", "==", employeeId), limit(800));
  const snap = await getDocs(qy);

  const rows = [];
  for (const docSnap of snap.docs) {
    const p = docSnap.ref.path;
    if (!p.includes(`/seasons/${seasonId}/`)) continue;
    if (!p.includes(`/returnTrucks/`)) continue;

    const parts = p.split("/");
    const idx = parts.indexOf("returnTrucks");
    const returnTruckId = idx >= 0 ? parts[idx + 1] : null;

    let departureDate = null;
    if (returnTruckId) {
      const rtRef = doc(db, "seasons", seasonId, "returnTrucks", returnTruckId);
      const rtSnap = await getDoc(rtRef);
      departureDate = rtSnap.exists() ? safeDate(rtSnap.data().departureDate) : null;
    }

    rows.push({
      source: "RETURN_TRUCK",
      exitDate: departureDate,
      returnTruckId,
      docPath: p,
    });
  }

  rows.sort((a, b) => (a.exitDate || "").localeCompare(b.exitDate || ""));
  return rows;
}

export async function fetchWorkdaysSummary(seasonId, employeeId, dateFrom, dateTo) {
  const col = collection(db, "seasons", seasonId, "workdays");
  const clauses = [where("employeeId", "==", employeeId)];
  if (dateFrom) clauses.push(where("date", ">=", dateFrom));
  if (dateTo) clauses.push(where("date", "<=", dateTo));

  const qy = query(col, ...clauses, limit(6000));
  const snap = await getDocs(qy);

  let daysWorked = 0;
  let absences = 0;
  let amountSum = 0;

  snap.forEach((d) => {
    const x = d.data();
    const amt = Number(x.amount || 0);
    amountSum += amt;
    if (amt > 0) daysWorked += 1;
    else absences += 1;
  });

  return { daysWorked, absences, amountSum };
}

export function mergeSeasonHistory({ seasonId, arrivalsPropio, arrivalsCamion, bajaDocs, returnBajas, workSummary }) {
  const arrivals = [...(arrivalsPropio || []), ...(arrivalsCamion || [])].filter((x) => x.date);
  arrivals.sort((a, b) => a.date.localeCompare(b.date));

  const bajaDirecta = (bajaDocs || [])
    .map((b) => ({
      source: b.exitType === "CAMION" ? "RETURN_TRUCK" : "PROPIO",
      exitDate: safeDate(b.exitDate),
      motivo: b.motivo || null,
      observaciones: b.observaciones || null,
      returnTruckId: b.returnTruckId || null,
      arrivalDate: b.arrivalDate || null,
      daysWorked: typeof b.daysWorked === "number" ? b.daysWorked : null,
      contractorName: b.contractorName || null,
      docPath: b.docPath,
    }))
    .filter((x) => x.exitDate);

  const bajaReturn = (returnBajas || []).filter((x) => x.exitDate);

  const bajas = [...bajaDirecta, ...bajaReturn];
  bajas.sort((a, b) => (a.exitDate || "").localeCompare(b.exitDate || ""));

  const lastBaja = bajas[bajas.length - 1] || null;

  return {
    seasonId,
    arrivals,
    bajas,
    workSummary: workSummary || null,
    lastArrival: arrivals[arrivals.length - 1]?.date || null,
    lastExit: lastBaja?.exitDate || null,
  };
}