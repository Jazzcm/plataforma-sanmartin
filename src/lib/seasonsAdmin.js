// src/lib/seasonsAdmin.js
import { db } from "@/src/lib/firebase";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";

function S(v) {
  return String(v ?? "").trim();
}

export function normalizeSeasonId(raw) {
  const s = S(raw).toUpperCase();
  // formato recomendado: 2026-1
  return s;
}

export function isValidSeasonId(raw) {
  const s = normalizeSeasonId(raw);
  return /^\d{4}-\d{1,2}$/.test(s);
}

export async function listSeasons() {
  const ref = collection(db, "seasons");
  const snap = await getDocs(query(ref, orderBy("seasonId", "desc")));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function createSeason({
  seasonId,
  label,
  createdBy,
}) {
  const sid = normalizeSeasonId(seasonId);

  if (!isValidSeasonId(sid)) {
    throw new Error("Formato inválido. Usa algo como 2026-1");
  }

  const ref = doc(db, "seasons", sid);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    throw new Error(`La temporada ${sid} ya existe`);
  }

  const payload = {
    seasonId: sid,
    label: S(label) || sid,
    active: true,
    status: "OPEN",
    createdAt: serverTimestamp(),
    createdBy: createdBy || null,
    updatedAt: serverTimestamp(),
    updatedBy: createdBy || null,
  };

  await setDoc(ref, payload, { merge: true });
  return sid;
}