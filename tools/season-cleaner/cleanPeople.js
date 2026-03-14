const admin = require("firebase-admin");

const serviceAccount = require("./serviceAccount.json");

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const db = admin.firestore();
const seasonId = process.argv[2];
const execute = process.argv.includes("--execute");

if (!seasonId) {
  console.log("Uso:");
  console.log("  node cleanPeople.js 2026-1");
  console.log("  node cleanPeople.js 2026-1 --execute");
  process.exit(1);
}

const BATCH_SIZE = 400;

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function deleteRefs(refs, dryRun = true) {
  if (!refs.length) return 0;
  if (dryRun) return refs.length;

  let total = 0;
  const groups = chunk(refs, BATCH_SIZE);

  for (const group of groups) {
    const batch = db.batch();
    group.forEach((ref) => batch.delete(ref));
    await batch.commit();
    total += group.length;
  }

  return total;
}

async function run() {
  const dryRun = !execute;

  console.log("========================================");
  console.log("LIMPIEZA DE PEOPLE / NOTES");
  console.log("Temporada filtro en notes:", seasonId);
  console.log("Modo:", dryRun ? "SIMULACIÓN" : "EJECUCIÓN REAL");
  console.log("========================================");

  const peopleSnap = await db.collection("people").get();
  console.log("People encontrados:", peopleSnap.size);

  const noteRefsToDelete = [];
  const peopleRefsToDelete = [];

  for (const personDoc of peopleSnap.docs) {
    const notesSnap = await personDoc.ref.collection("notes").get();

    for (const noteDoc of notesSnap.docs) {
      const data = noteDoc.data() || {};
      if (String(data.seasonId || "").trim() === seasonId) {
        noteRefsToDelete.push(noteDoc.ref);
      }
    }
  }

  console.log(`${dryRun ? "[SIMULACIÓN]" : "[BORRADO]"} Notes a eliminar: ${noteRefsToDelete.length}`);
  await deleteRefs(noteRefsToDelete, dryRun);

  // volver a revisar people para ver cuáles quedaron sin notes
  for (const personDoc of peopleSnap.docs) {
    const notesRemaining = await personDoc.ref.collection("notes").limit(1).get();
    if (notesRemaining.empty) {
      peopleRefsToDelete.push(personDoc.ref);
    }
  }

  console.log(`${dryRun ? "[SIMULACIÓN]" : "[BORRADO]"} People a eliminar (sin notes): ${peopleRefsToDelete.length}`);
  await deleteRefs(peopleRefsToDelete, dryRun);

  console.log("========================================");
  console.log(`${dryRun ? "TOTAL A BORRAR" : "TOTAL BORRADO"} NOTES: ${noteRefsToDelete.length}`);
  console.log(`${dryRun ? "TOTAL A BORRAR" : "TOTAL BORRADO"} PEOPLE: ${peopleRefsToDelete.length}`);
  console.log("========================================");
}

run().catch((err) => {
  console.error("ERROR:", err);
  process.exit(1);
});
