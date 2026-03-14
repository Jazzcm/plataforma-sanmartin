// src/lib/campamentoOps.js
import { db } from "@/src/lib/firebase";
import { doc, runTransaction, serverTimestamp } from "firebase/firestore";

export async function addOccupantToRoom({ seasonId, roomId, gender }) {
  const roomRef = doc(db, "seasons", seasonId, "campRooms", roomId);
  const summaryRef = doc(db, "seasons", seasonId, "campSummary", "summary");

  await runTransaction(db, async (tx) => {
    const roomSnap = await tx.get(roomRef);
    const sumSnap = await tx.get(summaryRef);
    if (!roomSnap.exists()) throw new Error(`No existe el cuarto ${roomId}`);

    const room = roomSnap.data();
    const capacity = Number(room.capacityPersons || 0);

    const occupiedMen = Number(room.occupiedMen || 0);
    const occupiedWomen = Number(room.occupiedWomen || 0);
    const occupiedTotal = Number(room.occupiedTotal || 0);

    // Validación de cupo
    if (occupiedTotal + 1 > capacity) {
      throw new Error(`El cuarto ${roomId} ya está lleno`);
    }

    // Validación de género permitido si aplica
    const allowed = room.allowedGender || "ANY"; // "MALE" | "FEMALE" | "ANY"
    if (allowed === "MALE" && gender === "M") throw new Error(`El cuarto ${roomId} es solo para HOMBRES`);
    if (allowed === "FEMALE" && gender === "H") throw new Error(`El cuarto ${roomId} es solo para MUJERES`);

    const now = serverTimestamp();

    const newMen = gender === "H" ? occupiedMen + 1 : occupiedMen;
    const newWomen = gender === "M" ? occupiedWomen + 1 : occupiedWomen;
    const newTotal = occupiedTotal + 1;
    const newAvail = Math.max(0, capacity - newTotal);

    tx.update(roomRef, {
      occupiedMen: newMen,
      occupiedWomen: newWomen,
      occupiedTotal: newTotal,
      availableTotal: newAvail,
      updatedAt: now,
    });

    // Summary
    const sum = sumSnap.exists() ? sumSnap.data() : {};
    const sumCap = Number(sum.capacityTotal || 0);
    const sumMen = Number(sum.occupiedMen || 0);
    const sumWomen = Number(sum.occupiedWomen || 0);
    const sumTotal = Number(sum.occupiedTotal || 0);

    const sumNewMen = gender === "H" ? sumMen + 1 : sumMen;
    const sumNewWomen = gender === "M" ? sumWomen + 1 : sumWomen;
    const sumNewTotal = sumTotal + 1;
    const sumNewAvail = Math.max(0, sumCap - sumNewTotal);

    tx.set(
      summaryRef,
      {
        capacityTotal: sumCap, // ya lo llenaremos en fase campamento completa
        occupiedMen: sumNewMen,
        occupiedWomen: sumNewWomen,
        occupiedTotal: sumNewTotal,
        availableTotal: sumNewAvail,
        updatedAt: now,
      },
      { merge: true }
    );
  });
}
