// src/lib/folios.js
import { db } from "@/src/lib/firebase";
import { doc, runTransaction, serverTimestamp } from "firebase/firestore";

/**
 * Incrementa un contador y devuelve el consecutivo anterior (1,2,3...)
 * counterPath: doc ref
 */
export async function nextSequence(counterDocRef) {
  return await runTransaction(db, async (tx) => {
    const snap = await tx.get(counterDocRef);
    const now = serverTimestamp();

    if (!snap.exists()) {
      tx.set(counterDocRef, { next: 2, updatedAt: now });
      return 1;
    }

    const data = snap.data();
    const current = Number(data?.next || 1);
    tx.update(counterDocRef, { next: current + 1, updatedAt: now });
    return current;
  });
}

export function formatTruckId(seasonId, seq) {
  const n = String(seq).padStart(2, "0");
  return `${seasonId}-${n}`;
}
