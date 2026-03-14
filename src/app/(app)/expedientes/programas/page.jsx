// src/app/(app)/expedientes/programas/page.jsx
"use client";

import React, { useMemo, useState } from "react";
import { useAuth } from "@/src/contexts/AuthContext";
import { upsertProgram } from "@/src/lib/expedientesPrograms";

const SEED = [
  { id: "ISEA", name: "ISEA", description: "Programa educativo / vinculación ISEA" },
  { id: "EVENTOS_DEPORTIVOS", name: "EVENTOS DEPORTIVOS", description: "Actividades deportivas y torneos" },
  { id: "EVENTOS_CULTURALES", name: "EVENTOS CULTURALES", description: "Actividades culturales y convivencia" },
  { id: "EVENTOS_SOCIALES", name: "EVENTOS SOCIALES", description: "Eventos sociales / integración" },
  { id: "SALUD_OCUPACIONAL", name: "SALUD OCUPACIONAL", description: "Salud ocupacional / campañas y seguimiento" },
];

export default function ProgramasCatalogoPage() {
  const { user, userProfile } = useAuth(); 
  // userProfile: si tu AuthContext ya lo trae. Si no existe, no pasa nada; solo usamos email.

  const [loading, setLoading] = useState(false);
  const [log, setLog] = useState([]);

  // ✅ Determina si es admin (frontend)
  // Ajuste: si tu userProfile tiene role/active, lo usamos. Si no, te deja ver pero Firestore puede bloquear writes.
  const isAdmin = useMemo(() => {
    const role = userProfile?.role;
    const active = userProfile?.active;
    if (role && typeof active === "boolean") return role === "ADMIN" && active === true;
    // fallback: si aún no tienes userProfile, deja pasar en UI (reglas mandan)
    return true;
  }, [userProfile]);

  async function seedPrograms() {
    setLoading(true);
    setLog([]);

    try {
      for (const p of SEED) {
        await upsertProgram({
          programId: p.id,
          name: p.name,
          description: p.description || "",
          active: true,
          user,
        });
        setLog((prev) => [...prev, `✅ Creado/actualizado: ${p.id} (${p.name})`]);
      }
      setLog((prev) => [...prev, `🎉 Listo. Ya puedes inscribir trabajadores desde Expedientes → Programas.`]);
    } catch (e) {
      setLog((prev) => [
        ...prev,
        `❌ Error: ${String(e?.message || e)}`,
        `Tip: si dice "Missing or insufficient permissions", revisa Rules de /programs (create/update) para ADMIN.`,
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="p-4 space-y-4">
      <div className="card p-4">
        <div className="text-xs font-black tracking-widest">EXPEDIENTES</div>
        <div className="mt-1 text-lg font-bold">Catálogo global de Programas</div>
        <div className="text-sm text-bay-text2 mt-2">
          Esto crea/actualiza documentos en <b>programs</b>. Se usan para el selector en el tab PROGRAMAS.
        </div>

        {!isAdmin ? (
          <div className="mt-4 rounded-xl border p-3 text-sm">
            No tienes permisos de ADMIN para editar el catálogo.
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button className="btn" onClick={seedPrograms} disabled={loading}>
              {loading ? "Creando..." : "Crear programas base"}
            </button>

            <span className="px-2 py-1 rounded-full border text-xs">
              Se crearán {SEED.length} programas
            </span>
          </div>
        )}
      </div>

      <div className="card p-4">
        <div className="text-sm font-bold mb-2">Programas a crear</div>
        <div className="overflow-auto rounded-xl border">
          <table className="w-full">
            <thead className="sticky top-0 bg-white border-b">
              <tr>
                <th className="text-left p-2 text-sm font-semibold">ID</th>
                <th className="text-left p-2 text-sm font-semibold">Nombre</th>
                <th className="text-left p-2 text-sm font-semibold">Descripción</th>
              </tr>
            </thead>
            <tbody>
              {SEED.map((p) => (
                <tr key={p.id} className="border-b last:border-b-0 hover:bg-black/5">
                  <td className="p-2 text-sm font-mono">{p.id}</td>
                  <td className="p-2 text-sm">{p.name}</td>
                  <td className="p-2 text-sm">{p.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {log.length > 0 && (
          <div className="mt-4 space-y-1 text-sm">
            {log.map((x, i) => (
              <div key={i}>{x}</div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}