// src/lib/expedientesPrograms.js
import {
  collection,
  doc,
  getDocs,
  getDoc,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { ensurePersonProfile, addPersonNote } from "@/src/lib/expedientesNotes";

// ===============================
// Catálogo global: programs
// ===============================
export async function fetchProgramsCatalog(max = 300) {
  const colRef = collection(db, "programs");
  const qy = query(colRef, orderBy("name", "asc"), limit(max));
  const snap = await getDocs(qy);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// Crear/editar un programa (si lo usas desde UI)
export async function upsertProgram({ programId, name, description = "", active = true, user }) {
  if (!name?.trim()) throw new Error("name requerido");

  const id = programId || slugify(name);
  const ref = doc(db, "programs", id);
  const now = serverTimestamp();

  const payload = {
    programId: id,
    name: name.trim(),
    description: description || "",
    active: !!active,
    updatedAt: now,
    updatedBy: user?.uid ? { uid: user.uid, name: user.displayName || user.email, email: user.email } : null,
  };

  const snap = await getDoc(ref);
  if (!snap.exists()) {
    payload.createdAt = now;
    payload.createdBy = payload.updatedBy;
    await setDoc(ref, payload, { merge: true });
  } else {
    await setDoc(ref, payload, { merge: true });
  }

  return id;
}

// ===============================
// Inscripciones por temporada:
// seasons/{sid}/programEnrollments/{employeeId}_{programId}
// ===============================
export async function fetchSeasonEnrollmentsByEmployee(seasonId, employeeId, max = 300) {
  const colRef = collection(db, "seasons", String(seasonId), "programEnrollments");
  const qy = query(colRef, where("employeeId", "==", String(employeeId)), limit(max));
  const snap = await getDocs(qy);

  const rows = snap.docs.map((d) => ({ id: d.id, ...d.data(), path: d.ref.path }));
  rows.sort((a, b) => String(b.startDate || "").localeCompare(String(a.startDate || "")));
  return rows;
}

export async function enrollEmployeeInProgram({
  seasonId,
  employeeId,
  programId,
  programName,
  startDateISO, // YYYY-MM-DD
  createdBy, // {uid,name,email}
}) {
  if (!seasonId) throw new Error("seasonId requerido");
  if (!employeeId) throw new Error("employeeId requerido");
  if (!programId) throw new Error("programId requerido");
  if (!programName) throw new Error("programName requerido");

  await ensurePersonProfile(employeeId);

  const enrollmentId = `${employeeId}_${programId}`;
  const ref = doc(db, "seasons", String(seasonId), "programEnrollments", enrollmentId);
  const snap = await getDoc(ref);
  const now = serverTimestamp();

  const payloadBase = {
    seasonId: String(seasonId),
    employeeId: String(employeeId),
    programId: String(programId),
    programName: String(programName),
    startDate: startDateISO || new Date().toISOString().slice(0, 10),
    updatedAt: now,
    updatedBy: createdBy || null,
  };

  if (!snap.exists()) {
    await setDoc(ref, {
      ...payloadBase,
      status: "ACTIVO",
      endDate: null,
      createdAt: now,
      createdBy: createdBy || null,
    });

    await addPersonNote({
      employeeId,
      type: "PROGRAMA_AUTO",
      seasonId: String(seasonId),
      text: `Inscrito a programa: ${programName} (Temporada ${seasonId}).`,
      createdBy,
      meta: {
        action: "ENROLL",
        programId,
        programName,
        enrollmentPath: ref.path,
        status: "ACTIVO",
      },
    });
  } else {
    const cur = snap.data() || {};
    if (cur.status !== "ACTIVO") {
      await updateDoc(ref, {
        ...payloadBase,
        status: "ACTIVO",
        endDate: null,
      });

      await addPersonNote({
        employeeId,
        type: "PROGRAMA_AUTO",
        seasonId: String(seasonId),
        text: `Reactivado en programa: ${programName} (Temporada ${seasonId}).`,
        createdBy,
        meta: {
          action: "REACTIVATE",
          programId,
          programName,
          enrollmentPath: ref.path,
          status: "ACTIVO",
        },
      });
    }
  }

  return enrollmentId;
}

export async function closeEnrollment({
  seasonId,
  enrollmentId,
  employeeId,
  programId,
  programName,
  status, // FINALIZADO | CANCELADO
  createdBy,
}) {
  if (!["FINALIZADO", "CANCELADO"].includes(status)) throw new Error("status inválido");

  const ref = doc(db, "seasons", String(seasonId), "programEnrollments", String(enrollmentId));
  const now = serverTimestamp();

  await updateDoc(ref, {
    status,
    endDate: new Date().toISOString().slice(0, 10),
    updatedAt: now,
    updatedBy: createdBy || null,
  });

  await addPersonNote({
    employeeId,
    type: "PROGRAMA_AUTO",
    seasonId: String(seasonId),
    text:
      status === "FINALIZADO"
        ? `Programa finalizado: ${programName} (Temporada ${seasonId}).`
        : `Programa cancelado: ${programName} (Temporada ${seasonId}).`,
    createdBy,
    meta: {
      action: status === "FINALIZADO" ? "FINISH" : "CANCEL",
      programId,
      programName,
      enrollmentPath: ref.path,
      status,
    },
  });
}

// Helpers
function slugify(s) {
  return String(s || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_")
    .replace(/[^A-Z0-9_]/g, "")
    .slice(0, 40);
}