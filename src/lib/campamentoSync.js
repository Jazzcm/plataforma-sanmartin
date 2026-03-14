// src/lib/campamentoSync.js
import { doc, deleteDoc, writeBatch } from "firebase/firestore";
import { db } from "@/src/lib/firebase";

/**
 * Libera ocupación del campamento para una persona.
 * Seguro de ejecutar aunque el doc no exista.
 */
export async function releaseCampOccupancyForEmployee(seasonId, employeeId) {
  if (!seasonId || !employeeId) return;

  const ref = doc(db, "seasons", String(seasonId), "campOccupancy", String(employeeId));
  await deleteDoc(ref);
}

/**
 * Libera ocupación del campamento para varias personas.
 * Ideal para bajas por camión de regreso.
 */
export async function releaseCampOccupancyForEmployees(seasonId, employeeIds = []) {
  if (!seasonId || !Array.isArray(employeeIds) || employeeIds.length === 0) return;

  const cleanIds = [...new Set(employeeIds.map((x) => String(x || "").trim()).filter(Boolean))];
  if (!cleanIds.length) return;

  const batch = writeBatch(db);

  for (const employeeId of cleanIds) {
    const ref = doc(db, "seasons", String(seasonId), "campOccupancy", employeeId);
    batch.delete(ref);
  }

  await batch.commit();
}