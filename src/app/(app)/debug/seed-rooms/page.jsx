"use client";

import React, { useState } from "react";
import { doc, setDoc, serverTimestamp } from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useAuth } from "@/src/contexts/AuthContext";
import { useSeason } from "@/src/contexts/SeasonContext";

function pad2(n) {
  return String(n).padStart(2, "0");
}

function capacityForRoom(module, n) {
  // A
  if (module === "A") return n <= 5 ? 16 : 24;

  // B
  if (module === "B") return n <= 5 ? 14 : 12;

  // C
  if (module === "C") return (n === 1 || n === 10) ? 18 : 16;

  // D
  if (module === "D") return n <= 5 ? 18 : 28;

  // E, F
  if (module === "E" || module === "F") return 18;

  // G
  if (module === "G") return n <= 5 ? 18 : 28;

  return 18;
}

function typeForRoom(module, n) {
  // Solo para referencia (opcional)
  if (module === "A" && n <= 5) return "SOLTERAS";
  if (module === "A" && n >= 6) return "PAREJAS";

  if (module === "B") return "SOLTEROS";

  if (module === "C") return "SOLTEROS";

  if (module === "D" && n <= 5) return "SOLTEROS";
  if (module === "D" && n >= 6) return "PAREJAS";

  if (module === "E" || module === "F") return "SOLTEROS";

  if (module === "G" && n <= 5) return "SOLTEROS";
  if (module === "G" && n >= 6) return "PAREJAS";

  return "SOLTEROS";
}

export default function SeedRoomsPage() {
  const { user } = useAuth();
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";
  const userTag = user?.email || user?.uid || "system";

  const [log, setLog] = useState("");
  const [busy, setBusy] = useState(false);

  async function seed() {
    setBusy(true);
    setLog("Iniciando...\n");

    const modules = ["A", "B", "C", "D", "E", "F", "G"];

    try {
      for (const m of modules) {
        for (let n = 1; n <= 10; n++) {
          const number = pad2(n);
          const label = `${m}-${number}`;
          const capacity = capacityForRoom(m, n);
          const roomType = typeForRoom(m, n);

          const ref = doc(db, "seasons", sid, "rooms", label);

          await setDoc(
            ref,
            {
              active: true,
              capacity,
              label,
              module: m,
              number,
              type: roomType, // opcional
              updatedAt: serverTimestamp(),
              updatedBy: userTag,
              createdAt: serverTimestamp(),
              createdBy: userTag,
            },
            { merge: true } // ✅ si ya existe, lo actualiza
          );

          setLog((prev) => prev + `OK: ${label} cap=${capacity} type=${roomType}\n`);
        }
      }

      setLog((prev) => prev + "\n✅ Listo. Ya están todos los cuartos en rooms.\n");
    } catch (e) {
      console.error(e);
      setLog((prev) => prev + `\n❌ Error: ${e.message}\n`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-6 space-y-3">
      <div className="text-lg font-extrabold">Seed Rooms</div>
      <div className="text-sm text-bay-text2">
        Esto creará/actualizará <b>seasons/{sid}/rooms</b> (A-01 a G-10) con capacidades reales.
      </div>

      <button className="btn-primary h-[44px] px-6" onClick={seed} disabled={busy}>
        {busy ? "Creando..." : "Crear todos los cuartos"}
      </button>

      <pre className="card p-3 text-xs overflow-auto" style={{ maxHeight: 420 }}>
        {log}
      </pre>

      <div className="text-xs text-bay-text2">
        Cuando termines, puedes borrar esta página <b>debug/seed-rooms</b> para no dejarla en producción.
      </div>
    </div>
  );
}
