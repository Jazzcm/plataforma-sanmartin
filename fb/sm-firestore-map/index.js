const admin = require("firebase-admin");

// Usa service account JSON (descargado desde Firebase Console)
// NO lo pegues aquí en el chat.
const serviceAccount = require("./serviceAccount.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const db = admin.firestore();

// Sanitiza strings (nombres) para que no sean reales
function sanitizeValue(v) {
  if (v === null || v === undefined) return v;
  if (typeof v === "string") {
    // oculta nombres/ids largos
    if (v.length > 6) return v.slice(0, 2) + "***" + v.slice(-2);
    return "***";
  }
  if (Array.isArray(v)) return v.slice(0, 3).map(sanitizeValue);
  if (typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v).slice(0, 30)) out[k] = sanitizeValue(v[k]);
    return out;
  }
  return v;
}

async function sampleCollection(path, sampleSize = 3) {
  const colRef = db.collection(path);
  const snap = await colRef.limit(sampleSize).get();
  const samples = [];
  const fields = new Set();

  snap.forEach((d) => {
    const data = d.data();
    Object.keys(data || {}).forEach((k) => fields.add(k));
    samples.push({
      id: d.id,
      data: sanitizeValue(data),
    });
  });

  return {
    path,
    sampleSize: snap.size,
    fields: Array.from(fields).sort(),
    samples,
  };
}

async function main() {
  const seasonId = "2026-1";

  const report = {
    generatedAt: new Date().toISOString(),
    focusSeason: seasonId,
    checks: {},
  };

  // Colecciones clave que mencionaste
  const targets = [
    `seasons/${seasonId}/arrivalsPeople`,
    `seasons/${seasonId}/bajas`,
    `seasons/${seasonId}/workdays`,
    `seasons/${seasonId}/workweeks`,
    `seasons/${seasonId}/returnTrucks`,
    `seasons/${seasonId}/trucks`,
  ];

  for (const t of targets) {
    try {
      report.checks[t] = await sampleCollection(t, 3);
    } catch (e) {
      report.checks[t] = { path: t, error: e.message };
    }
  }

  // Muestra un ejemplo de subcolección people en trucks y returnTrucks
  // (solo si existen docs)
  try {
    const tSnap = await db.collection(`seasons/${seasonId}/trucks`).limit(1).get();
    if (!tSnap.empty) {
      const truckId = tSnap.docs[0].id;
      report.checks[`seasons/${seasonId}/trucks/${truckId}/people`] =
        await sampleCollection(`seasons/${seasonId}/trucks/${truckId}/people`, 3);
    }
  } catch (e) {}

  try {
    const rSnap = await db.collection(`seasons/${seasonId}/returnTrucks`).limit(1).get();
    if (!rSnap.empty) {
      const rtId = rSnap.docs[0].id;
      report.checks[`seasons/${seasonId}/returnTrucks/${rtId}/people`] =
        await sampleCollection(`seasons/${seasonId}/returnTrucks/${rtId}/people`, 3);
    }
  } catch (e) {}

  console.log(JSON.stringify(report, null, 2));
}

main().catch(console.error);