"use client";

import React, { useState } from "react";
import {
  collection,
  collectionGroup,
  getDocs,
  orderBy,
  query,
  where,
} from "firebase/firestore";
import { db } from "@/src/lib/firebase";
import { useSeason } from "@/src/contexts/SeasonContext";

// =============================
// Helpers fecha (ISO YYYY-MM-DD)
// =============================
function parseISO(iso) {
  if (!iso) return null;
  const [y, m, d] = String(iso).split("-").map((x) => Number(x));
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

function toISODate(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDays(dateObj, n) {
  const x = new Date(dateObj);
  x.setDate(x.getDate() + n);
  return x;
}

function startOfWorkWeekThursday(iso) {
  const d = parseISO(iso);
  if (!d) return null;

  const dow = d.getDay(); // 0..6
  const diff = (dow - 4 + 7) % 7; // 0..6
  const start = addDays(d, -diff);
  return toISODate(start);
}

function safeUpper(s) {
  return String(s || "").trim().toUpperCase();
}

// =============================
// Match flexible para employeeCode
// =============================
function normalizeEmployeeCode(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const digitsOnly = s.replace(/[^\d]/g, "");
  if (digitsOnly) return String(Number(digitsOnly)); // quita ceros al inicio
  return s.toUpperCase();
}

function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

// =============================
// Lógica alertas
// =============================
function computeConsecutiveAbsences(daysSorted) {
  let maxStreak = 0;
  let streak = 0;

  for (const d of daysSorted) {
    if (d.status === "WORKED") {
      streak = 0;
      continue;
    }
    if (d.status === "OFF") {
      // domingo sin monto: no cuenta como falta y no rompe
      continue;
    }
    if (d.status === "ABSENT") {
      streak += 1;
      if (streak > maxStreak) maxStreak = streak;
    }
  }

  return maxStreak;
}

function computeWeeklyAbsences(daysSorted) {
  const weekMap = {};
  for (const d of daysSorted) {
    if (d.status !== "ABSENT") continue;
    const wk = startOfWorkWeekThursday(d.date);
    if (!wk) continue;
    weekMap[wk] = (weekMap[wk] || 0) + 1;
  }
  const maxAbsencesInAWeek = Math.max(0, ...Object.values(weekMap));
  return { maxAbsencesInAWeek, weekMap };
}

// =============================
// ✅ StatusMatch: “EN_CAMPO” vs “NO_EN_CAMPO”
// Fuente: ARRIBO (arrivalsPeople + trucks/*/people)
// =============================
async function getInFieldSet({ sid, employeeIds }) {
  const set = new Set();
  const uniq = Array.from(new Set((employeeIds || []).map(normalizeEmployeeCode))).filter(Boolean);
  if (uniq.length === 0) return set;

  // 1) arrivalsPeople.employeeCode
  for (const chunk of chunkArray(uniq, 10)) {
    const ref = collection(db, "seasons", sid, "arrivalsPeople");
    const qy = query(ref, where("employeeCode", "in", chunk));
    const snap = await getDocs(qy);
    snap.forEach((d) => {
      const x = d.data() || {};
      const code = normalizeEmployeeCode(x.employeeCode);
      if (code) set.add(code);
    });
  }

  // 2) trucks/*/people (collectionGroup people) employeeCode
  for (const chunk of chunkArray(uniq, 10)) {
    const qy = query(collectionGroup(db, "people"), where("employeeCode", "in", chunk));
    const snap = await getDocs(qy);
    snap.forEach((d) => {
      const path = d.ref.path || "";
      if (!path.includes(`seasons/${sid}/trucks/`)) return;
      const x = d.data() || {};
      const code = normalizeEmployeeCode(x.employeeCode);
      if (code) set.add(code);
    });
  }

  return set;
}

export default function DiasTrabajadosAlertasPage() {
  const { seasonId } = useSeason();
  const sid = seasonId || "2026-1";

  // ======================
  // UI state
  // ======================
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const [alerts, setAlerts] = useState([]);

  // Ranking 30 días
  const [rankBusy, setRankBusy] = useState(false);
  const [rankMsg, setRankMsg] = useState("");
  const [ranking, setRanking] = useState([]);

  // ✅ estilos de header sticky con fondo sólido (evita “encimado”)
  // Nota: usamos blanco (no transparente) + zIndex + sombra
  const stickyTheadStyle = {
    position: "sticky",
    top: 0,
    zIndex: 20,
    background: "#ffffff",
    boxShadow: "0 1px 0 var(--border)",
  };

  const stickyTrStyle = {
    background: "#ffffff",
  };

  // ======================
  // Buscar alertas (rango)
  // ======================
  async function handleSearchAlerts() {
    if (!from || !to) {
      setMsg("❌ Selecciona Desde/Hasta.");
      return;
    }
    if (to < from) {
      setMsg("❌ El rango es inválido (Hasta no puede ser menor que Desde).");
      return;
    }

    setBusy(true);
    setMsg("");
    setAlerts([]);

    try {
      const ref = collection(db, "seasons", sid, "workdays");
      const qy = query(ref, where("date", ">=", from), where("date", "<=", to), orderBy("date", "asc"));
      const snap = await getDocs(qy);

      // Agrupar por empleado
      const map = new Map(); // employeeId -> { fullName, contractorName, days:[] }

      snap.forEach((docu) => {
        const x = docu.data() || {};
        const employeeId = normalizeEmployeeCode(x.employeeId);
        if (!employeeId) return;

        const fullName =
          safeUpper(x.fullName) ||
          safeUpper(`${x.nombre || ""} ${x.apellidoPaterno || ""} ${x.apellidoMaterno || ""}`);

        const contractorName =
          safeUpper(x.contractorName) ||
          safeUpper(x.contractor?.name) ||
          safeUpper(x.contractor) ||
          safeUpper(x.contractorId) ||
          "SIN_CONTRATISTA";

        if (!map.has(employeeId)) {
          map.set(employeeId, {
            employeeId,
            fullName: fullName || "-",
            contractorName: contractorName || "SIN_CONTRATISTA",
            days: [],
          });
        }

        const rec = map.get(employeeId);

        if (contractorName && contractorName !== "SIN_CONTRATISTA") rec.contractorName = contractorName;
        if (fullName && rec.fullName === "-") rec.fullName = fullName;

        rec.days.push({
          date: String(x.date || ""),
          status: String(x.status || ""),
          amount: Number(x.amount || 0),
        });
      });

      // ✅ calcular statusMatch para los employeeIds encontrados
      const employeeIds = Array.from(map.keys());
      const inFieldSet = await getInFieldSet({ sid, employeeIds });

      // Calcular alertas
      const list = [];

      for (const rec of map.values()) {
        rec.days.sort((a, b) => String(a.date).localeCompare(String(b.date)));

        const totalAbsences = rec.days.filter((d) => d.status === "ABSENT").length;
        const consecutiveAbsences = computeConsecutiveAbsences(rec.days);
        const { maxAbsencesInAWeek } = computeWeeklyAbsences(rec.days);

        const status = [];
        if (consecutiveAbsences >= 3) status.push("3+ SEGUIDAS");
        if (maxAbsencesInAWeek > 3) status.push(">3 EN SEMANA");

        if (status.length > 0) {
          const statusMatch = inFieldSet.has(rec.employeeId) ? "EN_CAMPO" : "NO_EN_CAMPO";

          list.push({
            employeeId: rec.employeeId,
            fullName: rec.fullName || "-",
            contractorName: rec.contractorName || "SIN_CONTRATISTA",
            totalAbsences,
            consecutiveAbsences,
            maxAbsencesInAWeek,
            status,
            statusMatch,
          });
        }
      }

      list.sort((a, b) => {
        if (b.consecutiveAbsences !== a.consecutiveAbsences) return b.consecutiveAbsences - a.consecutiveAbsences;
        if (b.maxAbsencesInAWeek !== a.maxAbsencesInAWeek) return b.maxAbsencesInAWeek - a.maxAbsencesInAWeek;
        return b.totalAbsences - a.totalAbsences;
      });

      setAlerts(list);
      setMsg(`✅ Listo. Alertas encontradas: ${list.length}. (Rango ${from} → ${to})`);
    } catch (e) {
      console.error(e);
      setMsg("❌ No se pudieron calcular alertas. Revisa permisos/índices en Firestore.");
    } finally {
      setBusy(false);
    }
  }

  // ======================
  // Ranking 30 días (scroll)
  // ======================
  async function handleLoadRanking30d() {
    setRankBusy(true);
    setRankMsg("");
    setRanking([]);

    try {
      const today = new Date();
      const toISO = toISODate(today);
      const fromISO = toISODate(addDays(today, -30));

      const ref = collection(db, "seasons", sid, "workdays");
      const qy = query(ref, where("date", ">=", fromISO), where("date", "<=", toISO), orderBy("date", "asc"));
      const snap = await getDocs(qy);

      const map = new Map(); // employeeId -> {absences30, fullName, contractorName}

      snap.forEach((d) => {
        const x = d.data() || {};
        if (String(x.status || "") !== "ABSENT") return;

        const employeeId = normalizeEmployeeCode(x.employeeId);
        if (!employeeId) return;

        const fullName =
          safeUpper(x.fullName) ||
          safeUpper(`${x.nombre || ""} ${x.apellidoPaterno || ""} ${x.apellidoMaterno || ""}`);

        const contractorName =
          safeUpper(x.contractorName) ||
          safeUpper(x.contractor?.name) ||
          safeUpper(x.contractor) ||
          safeUpper(x.contractorId) ||
          "SIN_CONTRATISTA";

        if (!map.has(employeeId)) {
          map.set(employeeId, {
            employeeId,
            fullName: fullName || "-",
            contractorName: contractorName || "SIN_CONTRATISTA",
            absences30: 0,
            statusMatch: "NO_EN_CAMPO", // se calcula después
          });
        }

        const rec = map.get(employeeId);
        rec.absences30 += 1;

        if (fullName && rec.fullName === "-") rec.fullName = fullName;
        if (contractorName && contractorName !== "SIN_CONTRATISTA") rec.contractorName = contractorName;
      });

      // ✅ statusMatch por padrón actual (arribo)
      const employeeIds = Array.from(map.keys());
      const inFieldSet = await getInFieldSet({ sid, employeeIds });
      for (const rec of map.values()) {
        rec.statusMatch = inFieldSet.has(rec.employeeId) ? "EN_CAMPO" : "NO_EN_CAMPO";
      }

      const list = Array.from(map.values()).sort((a, b) => b.absences30 - a.absences30);
      setRanking(list);
      setRankMsg(`✅ Ranking listo. Periodo: ${fromISO} → ${toISO}. Personas: ${list.length}.`);
    } catch (e) {
      console.error(e);
      setRankMsg("❌ No se pudo cargar el ranking 30 días. Revisa permisos/índices.");
    } finally {
      setRankBusy(false);
    }
  }

  const statusBadge = (s) => {
    const t = String(s || "").toUpperCase();
    const style = {
      fontWeight: 900,
      padding: "6px 10px",
      borderRadius: 999,
      border: "1px solid var(--border)",
      background: "var(--card)",
      display: "inline-flex",
      alignItems: "center",
      gap: 8,
    };

    if (t.includes("SEGUIDAS")) return <span className="chip" style={style}>🔴 {t}</span>;
    if (t.includes("SEMANA")) return <span className="chip" style={style}>🟠 {t}</span>;
    return <span className="chip" style={style}>🟣 {t}</span>;
  };

  const matchChip = (statusMatch) => {
    const t = String(statusMatch || "").toUpperCase();
    const isIn = t === "EN_CAMPO";
    return (
      <span
        className="chip"
        style={{
          fontWeight: 900,
          opacity: isIn ? 1 : 0.7,
          border: "1px solid var(--border)",
        }}
      >
        {isIn ? "✅ EN_CAMPO" : "— NO_EN_CAMPO"}
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Card principal: Alertas por rango */}
      <div className="card p-6 space-y-4">
        <div className="text-xl font-extrabold">Alertas</div>
        <div className="text-sm text-bay-text2">
          Calcula alertas usando <b>workdays</b> (faltas seguidas, faltas por semana Jue→Mié).
          Domingo sin monto es <b>OFF</b> (no falta). Si hay monto en domingo, cuenta como <b>WORKED</b>.
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <div>
            <div className="label">Desde</div>
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <div className="label">Hasta</div>
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>

          <div className="md:col-span-2 flex gap-2 flex-wrap">
            <button className="btn-primary h-[44px] px-6" disabled={busy} onClick={handleSearchAlerts}>
              {busy ? "Buscando..." : "Buscar alertas"}
            </button>

            <button
              type="button"
              className="btn btn-status h-[44px] px-4"
              onClick={() => {
                setFrom("");
                setTo("");
                setMsg("");
                setAlerts([]);
              }}
            >
              Limpiar
            </button>
          </div>
        </div>

        {msg ? <div className="text-sm">{msg}</div> : null}

        {/* ✅ SCROLL + HEADER STICKY con fondo blanco */}
        <div
          className="overflow-x-auto"
          style={{
            maxHeight: 520,
            overflowY: "auto",
            overflowX: "auto",
            border: "1px solid var(--border)",
            borderRadius: 16,
          }}
        >
          <table className="w-full text-sm">
            <thead style={stickyTheadStyle}>
              <tr className="text-left" style={stickyTrStyle}>
                <th className="py-2 pr-3">Código</th>
                <th className="py-2 pr-3">Nombre completo</th>
                <th className="py-2 pr-3">Contratista</th>
                <th className="py-2 pr-3">Acampado</th>
                <th className="py-2 pr-3">Faltas (rango)</th>
                <th className="py-2 pr-3">Faltas seguidas</th>
                <th className="py-2 pr-3">Max faltas en una semana</th>
                <th className="py-2 pr-3">Estatus</th>
              </tr>
            </thead>
            <tbody>
              {alerts.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-4 text-bay-text2">
                    Selecciona un rango y presiona “Buscar alertas”.
                  </td>
                </tr>
              ) : (
                alerts.map((r) => (
                  <tr key={`a-${r.employeeId}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                    <td className="py-3 pr-3 font-semibold">{r.employeeId}</td>
                    <td className="py-3 pr-3 font-semibold">{r.fullName}</td>
                    <td className="py-3 pr-3">{r.contractorName || "SIN_CONTRATISTA"}</td>
                    <td className="py-3 pr-3">{matchChip(r.statusMatch)}</td>
                    <td className="py-3 pr-3">
                      <span className="chip" style={{ fontWeight: 900 }}>{Number(r.totalAbsences || 0)}</span>
                    </td>
                    <td className="py-3 pr-3">
                      <span className="chip" style={{ fontWeight: 900 }}>{Number(r.consecutiveAbsences || 0)}</span>
                    </td>
                    <td className="py-3 pr-3">
                      <span className="chip" style={{ fontWeight: 900 }}>{Number(r.maxAbsencesInAWeek || 0)}</span>
                    </td>
                    <td className="py-3 pr-3">
                      <div className="flex flex-wrap gap-2">
                        {(r.status || []).map((s) => (
                          <span key={`${r.employeeId}-${s}`}>{statusBadge(s)}</span>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="text-xs text-bay-text2">
          Reglas: <b>3+</b> faltas seguidas (ignorando domingos OFF), y/o <b>más de 3</b> faltas en una semana (Jue→Mié).
        </div>
      </div>

      {/* Card: Ranking 30 días (CON SCROLL + HEADER STICKY con fondo blanco) */}
      <div className="card p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <div className="text-xl font-extrabold">Ranking de faltas últimos 30 días</div>
            <div className="text-sm text-bay-text2">
              Top de personas con más <b>FALTAS</b> en los últimos 30 días (con scroll).
            </div>
          </div>

          <button className="btn-primary h-[44px] px-6" disabled={rankBusy} onClick={handleLoadRanking30d}>
            {rankBusy ? "Cargando..." : "Cargar ranking"}
          </button>
        </div>

        {rankMsg ? <div className="text-sm">{rankMsg}</div> : null}

        {/* ✅ SCROLL + HEADER STICKY con fondo blanco */}
        <div
          className="overflow-x-auto"
          style={{
            maxHeight: 420,
            overflowY: "auto",
            overflowX: "auto",
            border: "1px solid var(--border)",
            borderRadius: 16,
          }}
        >
          <table className="w-full text-sm">
            <thead style={stickyTheadStyle}>
              <tr className="text-left" style={stickyTrStyle}>
                <th className="py-2 px-3">#</th>
                <th className="py-2 px-3">Código</th>
                <th className="py-2 px-3">Nombre completo</th>
                <th className="py-2 px-3">Contratista</th>
                <th className="py-2 px-3">Acampado</th>
                <th className="py-2 px-3">Faltas (30d)</th>
              </tr>
            </thead>

            <tbody>
              {ranking.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-4 px-3 text-bay-text2">
                    Presiona “Cargar ranking”.
                  </td>
                </tr>
              ) : (
                ranking.map((r, idx) => (
                  <tr key={`rk-${r.employeeId}`} className="border-t" style={{ borderColor: "var(--border)" }}>
                    <td className="py-3 px-3 font-semibold">{idx + 1}</td>
                    <td className="py-3 px-3 font-semibold">{r.employeeId}</td>
                    <td className="py-3 px-3">{r.fullName}</td>
                    <td className="py-3 px-3">{r.contractorName || "SIN_CONTRATISTA"}</td>
                    <td className="py-3 px-3">{matchChip(r.statusMatch)}</td>
                    <td className="py-3 px-3">
                      <span className="chip" style={{ fontWeight: 900 }}>{Number(r.absences30 || 0)}</span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="text-xs text-bay-text2">
          Nota: este ranking depende de que existan registros diarios en <b>workdays</b>.
        </div>
      </div>
    </div>
  );
}
