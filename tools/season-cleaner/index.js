/* tools/season-cleaner/index.js */
const admin = require("firebase-admin");

const serviceAccount = require("./serviceAccount.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const db = admin.firestore();

const BATCH_SIZE = 400;

function argValue(name, fallback = "") {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function deleteDocRefs(docRefs, dryRun = true) {
  if (!docRefs.length) return 0;

  if (dryRun) return docRefs.length;

  let deleted = 0;
  const groups = chunk(docRefs, BATCH_SIZE);

  for (const group of groups) {
    const batch = db.batch();
    group.forEach((ref) => batch.delete(ref));
    await batch.commit();
    deleted += group.length;
  }

  return deleted;
}

async function collectDirectDocs(collectionPath) {
  const snap = await db.collection(collectionPath).get();
  return snap.docs;
}

async function collectTruckPeople(seasonId) {
  const trucksSnap = await db.collection(`seasons/${seasonId}/trucks`).get();
  const refs = [];

  for (const truckDoc of trucksSnap.docs) {
    const peopleSnap = await truckDoc.ref.collection("people").get();
    peopleSnap.docs.forEach((d) => refs.push(d.ref));
  }

  return refs;
}

async function collectReturnTruckPeople(seasonId) {
  const trucksSnap = await db.collection(`seasons/${seasonId}/returnTrucks`).get();
  const refs = [];

  for (const truckDoc of trucksSnap.docs) {
    const peopleSnap = await truckDoc.ref.collection("people").get();
    peopleSnap.docs.forEach((d) => refs.push(d.ref));
  }

  return refs;
}

async function collectCommissionNested(seasonId) {
  const contractorRefs = [];
  const workerRefs = [];

  const weeksSnap = await db.collection(`seasons/${seasonId}/commissionWeeks`).get();

  for (const weekDoc of weeksSnap.docs) {
    const contractorsSnap = await weekDoc.ref.collection("contractors").get();

    for (const contractorDoc of contractorsSnap.docs) {
      contractorRefs.push(contractorDoc.ref);

      const workersSnap = await contractorDoc.ref.collection("workers").get();
      workersSnap.docs.forEach((w) => workerRefs.push(w.ref));
    }
  }

  return { contractorRefs, workerRefs };
}

// ✅ AJUSTADO: usa seasonId en lugar de lastSeasonId
async function collectPeopleProfilesBySeason(seasonId) {
  const peopleSnap = await db.collection("people").where("seasonId", "==", seasonId).get();

  const noteRefs = [];
  const peopleRefs = [];

  for (const personDoc of peopleSnap.docs) {
    peopleRefs.push(personDoc.ref);

    const notesSnap = await personDoc.ref.collection("notes").get();
    notesSnap.docs.forEach((n) => noteRefs.push(n.ref));
  }

  return { peopleRefs, noteRefs };
}

async function countAndDelete(label, refs, dryRun) {
  const count = refs.length;
  console.log(`${dryRun ? "[SIMULACIÓN]" : "[BORRADO]"} ${label}: ${count}`);
  if (!count) return 0;
  return await deleteDocRefs(refs, dryRun);
}

async function run() {
  const seasonId = argValue("season");
  const dryRun = !hasFlag("execute");
  const includeCampRooms = hasFlag("include-camprooms");
  const deleteSeasonRoot = hasFlag("delete-season-root");
  const includePeopleProfiles = hasFlag("include-people");

  if (!seasonId) {
    console.log("Falta --season=2026-1");
    console.log("Ejemplo simulación:");
    console.log("  node index.js --season=2026-1");
    console.log("Ejemplo borrado real:");
    console.log("  node index.js --season=2026-1 --execute");
    process.exit(1);
  }

  console.log("========================================");
  console.log("LIMPIEZA DE TEMPORADA");
  console.log("Temporada:", seasonId);
  console.log("Modo:", dryRun ? "SIMULACIÓN" : "EJECUCIÓN REAL");
  console.log("Incluir campRooms:", includeCampRooms ? "SI" : "NO");
  console.log("Eliminar doc raíz season:", deleteSeasonRoot ? "SI" : "NO");
  console.log("Eliminar people global por seasonId:", includePeopleProfiles ? "SI" : "NO");
  console.log("========================================");

  let total = 0;

  // 1) Subcolecciones profundas
  const truckPeopleRefs = await collectTruckPeople(seasonId);
  total += await countAndDelete("trucks/*/people", truckPeopleRefs, dryRun);

  const returnTruckPeopleRefs = await collectReturnTruckPeople(seasonId);
  total += await countAndDelete("returnTrucks/*/people", returnTruckPeopleRefs, dryRun);

  const { contractorRefs, workerRefs } = await collectCommissionNested(seasonId);
  total += await countAndDelete("commissionWeeks/*/contractors/*/workers", workerRefs, dryRun);
  total += await countAndDelete("commissionWeeks/*/contractors", contractorRefs, dryRun);

  // 2) Colecciones operativas
  const directCollections = [
    "campOccupancy",
    "mattresses",
    "workdays",
    "workweeks",
    "bajas",
    "returnTrucks",
    "arrivalsPeople",
    "trucks",
    "requisitions",
    "commissionWeeks",
    "programEnrollments",
  ];

  for (const col of directCollections) {
    const docs = await collectDirectDocs(`seasons/${seasonId}/${col}`);
    total += await countAndDelete(col, docs.map((d) => d.ref), dryRun);
  }

  // 3) Opcionales
  if (includeCampRooms) {
    const campRoomsDocs = await collectDirectDocs(`seasons/${seasonId}/campRooms`);
    total += await countAndDelete("campRooms", campRoomsDocs.map((d) => d.ref), dryRun);
  }

  if (includePeopleProfiles) {
    const { peopleRefs, noteRefs } = await collectPeopleProfilesBySeason(seasonId);
    total += await countAndDelete("people/*/notes (por seasonId)", noteRefs, dryRun);
    total += await countAndDelete("people (por seasonId)", peopleRefs, dryRun);
  }

  if (deleteSeasonRoot) {
    const seasonRef = db.doc(`seasons/${seasonId}`);
    const seasonSnap = await seasonRef.get();
    if (seasonSnap.exists) {
      total += await countAndDelete("season root doc", [seasonRef], dryRun);
    } else {
      console.log(`${dryRun ? "[SIMULACIÓN]" : "[BORRADO]"} season root doc: 0`);
    }
  }

  console.log("========================================");
  console.log(`${dryRun ? "TOTAL A BORRAR" : "TOTAL BORRADO"}: ${total}`);
  console.log("========================================");
}

run().catch((err) => {
  console.error("ERROR:", err);
  process.exit(1);
});
