// src/lib/expedientesNotes.js
import {
  addDoc,
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from "firebase/firestore";
import { db } from "@/src/lib/firebase";

/**
 * Crea/asegura un documento "people/{employeeId}" mínimo.
 * No rompe nada, solo deja un perfil global base para notas/historial.
 */
export async function ensurePersonProfile(employeeId, payload = {}) {
  const ref = doc(db, "people", String(employeeId));
  const snap = await getDoc(ref);

  if (!snap.exists()) {
    await setDoc(
      ref,
      {
        employeeId: String(employeeId),
        createdAt: serverTimestamp(),
        ...payload,
      },
      { merge: true }
    );
  } else if (payload && Object.keys(payload).length) {
    await setDoc(ref, { ...payload, updatedAt: serverTimestamp() }, { merge: true });
  }

  return ref;
}

/**
 * Agrega una nota en people/{employeeId}/notes
 */
export async function addPersonNote({
  employeeId,
  type,
  text,
  seasonId,
  createdBy, // { uid, name, email }
  meta = {}, // opcional: { contractorId, contractorName, ... }
}) {
  if (!employeeId) throw new Error("employeeId requerido");
  if (!type) throw new Error("type requerido");
  if (!text || !String(text).trim()) throw new Error("text requerido");

  // Asegura perfil base
  await ensurePersonProfile(employeeId);

  const notesCol = collection(db, "people", String(employeeId), "notes");
  const docRef = await addDoc(notesCol, {
    employeeId: String(employeeId),
    type,
    text: String(text).trim(),
    seasonId: seasonId || null,
    createdAt: serverTimestamp(),
    createdBy: createdBy || null,
    meta: meta || {},
  });

  return docRef;
}

/**
 * Lista notas de una persona (últimas N)
 */
export async function fetchPersonNotes(employeeId, max = 200) {
  const notesCol = collection(db, "people", String(employeeId), "notes");
  const qy = query(notesCol, orderBy("createdAt", "desc"), limit(max));
  const snap = await getDocs(qy);

  return snap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id,
      ...x,
      createdAtISO: toISO(x.createdAt),
    };
  });
}

/**
 * Reporte global por rango usando collectionGroup("notes").
 * Filtros opcionales: type, seasonId.
 */
export async function fetchNotesReport({ dateFrom, dateTo, type, seasonId, max = 5000 }) {
  // dateFrom/dateTo: Date
  const notesGroup = collectionGroup(db, "notes");

  const clauses = [];

  if (dateFrom instanceof Date) clauses.push(where("createdAt", ">=", Timestamp.fromDate(dateFrom)));
  if (dateTo instanceof Date) clauses.push(where("createdAt", "<=", Timestamp.fromDate(dateTo)));

  if (type && type !== "ALL") clauses.push(where("type", "==", type));
  if (seasonId && seasonId !== "ALL") clauses.push(where("seasonId", "==", seasonId));

  // Para rangos en Firestore, normalmente necesitas orderBy(createdAt)
  const qy = query(notesGroup, ...clauses, orderBy("createdAt", "desc"), limit(max));

  const snap = await getDocs(qy);

  return snap.docs.map((d) => {
    const x = d.data();
    // d.ref.path = people/{employeeId}/notes/{noteId}
    return {
      id: d.id,
      path: d.ref.path,
      employeeId: x.employeeId || extractEmployeeIdFromPath(d.ref.path),
      type: x.type || "",
      text: x.text || "",
      seasonId: x.seasonId || "",
      createdAtISO: toISO(x.createdAt),
      createdByName: x.createdBy?.name || x.createdBy?.email || "",
      createdByUid: x.createdBy?.uid || "",
      meta: x.meta || {},
    };
  });
}

// Helpers
function extractEmployeeIdFromPath(path) {
  // "people/123/notes/abc"
  const parts = String(path || "").split("/").filter(Boolean);
  const idx = parts.indexOf("people");
  if (idx >= 0 && parts[idx + 1]) return parts[idx + 1];
  return "";
}

function toISO(ts) {
  try {
    if (!ts) return "";
    if (typeof ts === "string") return ts;
    if (ts.toDate) return ts.toDate().toISOString();
    return "";
  } catch {
    return "";
  }
}