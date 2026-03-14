const admin = require("firebase-admin");
const serviceAccount = require("./serviceAccount.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const db = admin.firestore();
const sid = "2026-1";

function safeDate(v) {
  if (!v) return null;
  if (typeof v === "string") return v;
  if (v?.toDate) return v.toDate().toISOString().slice(0, 10);
  if (typeof v === "object" && v._seconds) {
    const d = new Date(v._seconds * 1000);
    return d.toISOString().slice(0, 10);
  }
  return null;
}

async function main() {
  const people = new Map(); // employeeId -> data

  // 1) ArrivalsPeople (employeeCode)
  const arrivalsSnap = await db.collection(`seasons/${sid}/arrivalsPeople`).get();
  arrivalsSnap.forEach(d => {
    const x = d.data();
    const employeeId = String(x.employeeCode || "").trim();
    if (!employeeId) return;

    const fullName = `${(x.firstName || "").trim()} ${(x.lastName || "").trim()}`.trim();
    const arrivalDate = safeDate(x.date);

    if (!people.has(employeeId)) people.set(employeeId, {});
    const p = people.get(employeeId);

    p.employeeId = employeeId;
    p.fullName = p.fullName || fullName || null;
    p.contractorName = p.contractorName || x.contractor?.name || null;
    p.lastArrivalDate = p.lastArrivalDate ? (p.lastArrivalDate > arrivalDate ? p.lastArrivalDate : arrivalDate) : arrivalDate;
  });

  // 2) Workdays
  const workdaysSnap = await db.collection(`seasons/${sid}/workdays`).get();
  workdaysSnap.forEach(d => {
    const x = d.data();
    const employeeId = String(x.employeeId || "").trim();
    if (!employeeId) return;

    if (!people.has(employeeId)) people.set(employeeId, {});
    const p = people.get(employeeId);

    p.employeeId = employeeId;
    p.fullName = p.fullName || x.fullName || null;
    p.contractorName = p.contractorName || null;

    // Resumen por amount
    p._daysWorked = p._daysWorked || 0;
    p._absences = p._absences || 0;
    const amt = Number(x.amount || 0);
    if (amt > 0) p._daysWorked += 1;
    else p._absences += 1;
  });

  // 3) Bajas
  const bajasSnap = await db.collection(`seasons/${sid}/bajas`).get();
  bajasSnap.forEach(d => {
    const x = d.data();
    const employeeId = String(x.employeeId || "").trim();
    if (!employeeId) return;

    if (!people.has(employeeId)) people.set(employeeId, {});
    const p = people.get(employeeId);

    p.employeeId = employeeId;
    p.fullName = p.fullName || x.fullName || null;
    p.contractorName = p.contractorName || x.contractorName || null;
    p.exitDate = x.exitDate || p.exitDate || null;
  });

  // 4) Escribir peopleIndex
  const batchSize = 450;
  let batch = db.batch();
  let i = 0;

  for (const [employeeId, p] of people.entries()) {
    const status = p.exitDate ? "BAJA" : "ACTIVO"; // si no hay baja => activo (en esta temporada)
    const ref = db.doc(`seasons/${sid}/peopleIndex/${employeeId}`);

    batch.set(ref, {
      employeeId,
      fullName: p.fullName || null,
      contractorName: p.contractorName || null,
      status,
      lastArrivalDate: p.lastArrivalDate || null,
      exitDate: p.exitDate || null,
      daysWorked: Number(p._daysWorked || 0),
      absences: Number(p._absences || 0),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });

    i += 1;
    if (i % batchSize === 0) {
      await batch.commit();
      batch = db.batch();
      console.log("Committed", i);
    }
  }

  await batch.commit();
  console.log("DONE. Total:", i);
}

main().catch(console.error);