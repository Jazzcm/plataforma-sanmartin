"use client";

import React, { useEffect, useMemo, useState } from "react";
import PageHeader from "@/src/components/PageHeader";
import { useSeason } from "@/src/contexts/SeasonContext";
import { useAuth } from "@/src/contexts/AuthContext";
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import { db } from "@/src/lib/firebase";

/* =========================
   Helpers
========================= */

function safeUpper(v) {
  return String(v || "").trim().toUpperCase();
}

function toISODate(v) {
  if (!v) return "";
  if (typeof v === "string") {
    const s = v.trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
  }
  if (typeof v === "object" && v?.seconds != null) {
    const d = new Date(v.seconds * 1000);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }
  if (v instanceof Date) {
    const yyyy = v.getFullYear();
    const mm = String(v.getMonth() + 1).padStart(2, "0");
    const dd = String(v.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }
  if (typeof v?.toDate === "function") return toISODate(v.toDate());
  return "";
}

function fmtOriginFromStateMunicipality(state, municipality) {
  const s = safeUpper(state);
  const m = safeUpper(municipality);
  if (!s && !m) return "-";
  if (s && m) return `${s}, ${m}`;
  return s || m;
}

function fmtTodayMX() {
  const d = new Date();
  return d.toLocaleDateString("es-MX");
}

function csvEscape(v) {
  const s = String(v ?? "");
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

// ✅ Excel: fuerza texto para evitar que convierta "2026-1-11" en fecha
function excelText(v) {
  const s = String(v ?? "").trim();
  if (!s || s === "-") return "-";
  return `="${s}"`;
}

function downloadCSV(filename, rows) {
  const bom = "\uFEFF"; // Excel-friendly UTF-8 BOM
  const csv = rows.map((r) => r.map(csvEscape).join(",")).join("\n");
  const blob = new Blob([bom + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function mattressDocIdFor(p) {
  const src = p.source; // "CAMION" | "PROPIA"
  const tid = p.truckId || "NA";
  return `${src}__${tid}__${p.personId}`;
}

function groupKeyFor(p) {
  if (p.source === "CAMION") return `CAMION__${p.truckId || "NA"}`;
  return "PROPIA__NA";
}

function refundFromCondition(condition) {
  const c = safeUpper(condition);
  if (c === "BUENO") return 300;
  if (c === "REGULAR") return 150;
  return 0;
}

/* =========================
   Mini Modal (sin librerías)
========================= */
function Modal({ open, title, children, onClose }) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center"
      style={{ background: "rgba(0,0,0,.35)" }}
      onMouseDown={(e) => {
        // cerrar al click fuera
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        className="card"
        style={{
          width: "min(720px, calc(100vw - 24px))",
          padding: 18,
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="text-base font-extrabold">{title}</div>
          <button type="button" className="btn btn-status h-[36px] px-4" onClick={onClose}>
            Cerrar
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}

/* =========================
   Página
========================= */

export default function ColchonetasPage() {
  const { seasonId } = useSeason();
  const { user } = useAuth();
  const sid = seasonId || "2026-1";
  const userTag = user?.email || user?.uid || "system";

  const [err, setErr] = useState("");

  const [trucks, setTrucks] = useState([]);
  const [arrivalsPeople, setArrivalsPeople] = useState([]);
  const [truckPeopleMap, setTruckPeopleMap] = useState({});
  const [mattresses, setMattresses] = useState([]);

  const [tab, setTab] = useState("ENTREGA"); // ENTREGA | DEPOSITO | DEVOLUCION

  const [deliverSel, setDeliverSel] = useState({});
  const [depositSel, setDepositSel] = useState({});

  // impresión
  const [printMode, setPrintMode] = useState(false);
  const [printMeta, setPrintMeta] = useState({
    title: "",
    season: "",
    groupLabel: "",
    date: "",
  });
  const [printRows, setPrintRows] = useState([]);

  // devolución buscador (solo texto)
  const [returnSearch, setReturnSearch] = useState("");

  // ✅ Modal Estado (por persona)
  const [estadoModalOpen, setEstadoModalOpen] = useState(false);
  const [estadoPerson, setEstadoPerson] = useState(null);
  const [estadoCondition, setEstadoCondition] = useState("BUENO");
  const [estadoExtraDiscount, setEstadoExtraDiscount] = useState("");
  const [estadoExtraReason, setEstadoExtraReason] = useState("");

  /* =========================
     Load trucks
  ========================= */
  useEffect(() => {
    if (!sid) return;
    const qTr = query(collection(db, "seasons", sid, "trucks"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(
      qTr,
      (snap) => setTrucks(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar camiones. Revisa permisos/conexión.");
      }
    );
    return () => unsub();
  }, [sid]);

  /* =========================
     Load arrivalsPeople
  ========================= */
  useEffect(() => {
    if (!sid) return;
    const qA = query(collection(db, "seasons", sid, "arrivalsPeople"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(
      qA,
      (snap) => setArrivalsPeople(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar arrivalsPeople. Revisa permisos/conexión.");
      }
    );
    return () => unsub();
  }, [sid]);

  /* =========================
     Load trucks//people (all)
  ========================= */
  useEffect(() => {
    if (!sid) return;

    let unsubs = [];
    let alive = true;

    setTruckPeopleMap({});

    const allTruckIds = trucks.map((t) => String(t.truckId || t.id));

    allTruckIds.forEach((truckId) => {
      const colP = collection(db, "seasons", sid, "trucks", truckId, "people");
      const qP = query(colP, orderBy("createdAt", "desc"));

      const unsub = onSnapshot(
        qP,
        (snap) => {
          if (!alive) return;
          const list = snap.docs.map((d) => ({ id: d.id, ...d.data(), __truckId: truckId }));
          setTruckPeopleMap((prev) => ({ ...prev, [truckId]: list }));
        },
        (e) => console.error("No se pudo cargar people de truck", truckId, e)
      );

      unsubs.push(unsub);
    });

    return () => {
      alive = false;
      unsubs.forEach((u) => u && u());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sid, trucks]);

  /* =========================
     Load mattresses
  ========================= */
  useEffect(() => {
    if (!sid) return;

    const qM = query(collection(db, "seasons", sid, "mattresses"), orderBy("updatedAt", "desc"));
    const unsub = onSnapshot(
      qM,
      (snap) => setMattresses(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (e) => {
        console.error(e);
        setErr("No se pudieron cargar registros de colchonetas. Revisa permisos/conexión.");
      }
    );

    return () => unsub();
  }, [sid]);

  /* =========================
     truck lookup
  ========================= */
  const truckById = useMemo(() => {
    const map = new Map();
    trucks.forEach((t) => map.set(String(t.truckId || t.id), t));
    return map;
  }, [trucks]);

  function truckDateISO(truckId) {
    const t = truckById.get(String(truckId));
    return toISODate(t?.arrivalDate) || toISODate(t?.scheduledDate) || "";
  }

  function truckOriginText(truckId) {
    const t = truckById.get(String(truckId));
    const o = t?.origin || {};
    return fmtOriginFromStateMunicipality(o.state, o.municipality);
  }

  /* =========================
     unify dataset (people)
  ========================= */
  const allPeople = useMemo(() => {
    const list = [];

    // PROPIA
    arrivalsPeople.forEach((p) => {
      const contractorId = p?.contractor?.contractorId || "SIN_CONTRATISTA";
      const contractorName = p?.contractor?.name || (contractorId === "SIN_CONTRATISTA" ? "SIN CONTRATISTA" : "");
      const originText = fmtOriginFromStateMunicipality(p?.state, p?.municipality);
      const dateISO = toISODate(p?.date) || toISODate(p?.createdAt) || "";

      list.push({
        source: "PROPIA",
        personId: p.id,
        truckId: "",
        dateISO,
        employeeCode: p.employeeCode || "",
        firstName: p.firstName || "",
        lastName: p.lastName || "",
        gender: p.gender || "",
        originText: originText || "-",
        contractorId,
        contractorName,
        roomLabel: p?.room?.label || "",
        __fullName: `${safeUpper(p.firstName)} ${safeUpper(p.lastName)}`.trim(),
      });
    });

    // CAMION
    Object.keys(truckPeopleMap).forEach((truckId) => {
      const people = truckPeopleMap[truckId] || [];
      people.forEach((p) => {
        const dateISO = truckDateISO(truckId) || toISODate(p?.createdAt) || "";
        const originLocal = fmtOriginFromStateMunicipality(p?.state, p?.municipality);
        const originText = originLocal && originLocal !== "-" ? originLocal : truckOriginText(truckId);

        list.push({
          source: "CAMION",
          personId: p.id,
          truckId,
          dateISO,
          employeeCode: p.employeeCode || "",
          firstName: p.firstName || "",
          lastName: p.lastName || "",
          gender: p.gender || "",
          originText: originText || "-",
          contractorId: p.contractorId || "SIN_CONTRATISTA",
          contractorName: p.contractorName || (p.contractorId ? "" : "SIN CONTRATISTA"),
          roomLabel: p?.room?.label || "",
          __fullName: `${safeUpper(p.firstName)} ${safeUpper(p.lastName)}`.trim(),
        });
      });
    });

    list.sort((a, b) => String(b.dateISO || "").localeCompare(String(a.dateISO || "")));
    return list;
  }, [arrivalsPeople, truckPeopleMap, truckById]);

  /* =========================
     mattresses map
  ========================= */
  const mattressById = useMemo(() => {
    const map = new Map();
    mattresses.forEach((m) => map.set(String(m.id), m));
    return map;
  }, [mattresses]);

  function getMattressRec(p) {
    const id = mattressDocIdFor(p);
    return mattressById.get(id) || null;
  }

  function hasDelivered(p) {
    const rec = getMattressRec(p);
    return !!rec?.deliveredAt;
  }

  function hasDepositMarked(p) {
    const rec = getMattressRec(p);
    return !!rec?.depositMarkedAt;
  }

  /* =========================
     Section datasets
  ========================= */
  const entregaPeople = useMemo(() => allPeople.filter((p) => !hasDelivered(p)), [allPeople, mattressById]);

  const depositoPeople = useMemo(() => allPeople.filter((p) => hasDelivered(p) && !hasDepositMarked(p)), [allPeople, mattressById]);

  const devolucionPeople = useMemo(() => allPeople, [allPeople]);

  function groupPeopleBySection(list) {
    const groups = new Map();

    list.forEach((p) => {
      const gk = groupKeyFor(p);
      if (!groups.has(gk)) {
        if (gk.startsWith("CAMION__")) {
          const tid = gk.split("__")[1] || "";
          const date = truckDateISO(tid) || "-";
          const origin = truckOriginText(tid) || "-";
          groups.set(gk, {
            key: gk,
            title: `Camión ${tid} — ${date} — ${origin}`,
            truckId: tid,
            source: "CAMION",
            rows: [],
          });
        } else {
          groups.set(gk, {
            key: gk,
            title: "Llegaron por su cuenta",
            truckId: "",
            source: "PROPIA",
            rows: [],
          });
        }
      }
      groups.get(gk).rows.push(p);
    });

    const arr = Array.from(groups.values());
    arr.sort((a, b) => {
      const aIsPropia = a.source === "PROPIA";
      const bIsPropia = b.source === "PROPIA";
      if (aIsPropia && !bIsPropia) return 1;
      if (!aIsPropia && bIsPropia) return -1;
      const ad = truckDateISO(a.truckId) || "";
      const bd = truckDateISO(b.truckId) || "";
      return bd.localeCompare(ad);
    });

    return arr;
  }

  const entregaGroups = useMemo(() => groupPeopleBySection(entregaPeople), [entregaPeople]);
  const depositoGroups = useMemo(() => groupPeopleBySection(depositoPeople), [depositoPeople]);

  /* =========================
     Selection helpers
  ========================= */
  function toggleSel(mapSetter, map, personKey, checked) {
    mapSetter({ ...map, [personKey]: !!checked });
  }

  function selectedKeys(map) {
    return Object.keys(map).filter((k) => map[k]);
  }

  /* =========================
     Firestore writers
  ========================= */
  async function ensureBaseRecord(p) {
    const id = mattressDocIdFor(p);
    const ref = doc(db, "seasons", sid, "mattresses", id);

    await setDoc(
      ref,
      {
        id,
        source: p.source,
        truckId: p.truckId || null,
        personId: p.personId,
        employeeCode: p.employeeCode || "",
        firstName: p.firstName || "",
        lastName: p.lastName || "",
        contractorId: p.contractorId || "",
        contractorName: p.contractorName || "",
        originText: p.originText || "",
        dateISO: p.dateISO || "",
        roomLabel: p.roomLabel || "",
        updatedAt: serverTimestamp(),
        updatedBy: userTag,
      },
      { merge: true }
    );

    return { id, ref };
  }

  async function applyEntregaSelected(group) {
    setErr("");
    const rows = group.rows || [];
    const keys = selectedKeys(deliverSel);

    const selectedPeople = rows.filter((p) => keys.includes(mattressDocIdFor(p)));
    if (selectedPeople.length === 0) return setErr("Selecciona al menos 1 persona para registrar entrega.");

    try {
      for (const p of selectedPeople) {
        const { ref } = await ensureBaseRecord(p);
        await setDoc(
          ref,
          {
            deliveredAt: serverTimestamp(),
            deliveredBy: userTag,
            updatedAt: serverTimestamp(),
            updatedBy: userTag,
          },
          { merge: true }
        );
      }

      const next = { ...deliverSel };
      selectedPeople.forEach((p) => delete next[mattressDocIdFor(p)]);
      setDeliverSel(next);
    } catch (e) {
      console.error(e);
      setErr("No se pudo registrar la entrega. Revisa permisos/reglas.");
    }
  }

  async function applyDepositoSelected(group) {
    setErr("");
    const rows = group.rows || [];
    const keys = selectedKeys(depositSel);

    const selectedPeople = rows.filter((p) => keys.includes(mattressDocIdFor(p)));
    if (selectedPeople.length === 0) return setErr("Selecciona al menos 1 persona para registrar depósito.");

    try {
      for (const p of selectedPeople) {
        const { ref } = await ensureBaseRecord(p);

        await setDoc(
          ref,
          {
            depositAmount: 300,
            depositMarkedAt: serverTimestamp(),
            depositMarkedBy: userTag,
            updatedAt: serverTimestamp(),
            updatedBy: userTag,
          },
          { merge: true }
        );
      }

      const next = { ...depositSel };
      selectedPeople.forEach((p) => delete next[mattressDocIdFor(p)]);
      setDepositSel(next);
    } catch (e) {
      console.error(e);
      setErr("No se pudo registrar el depósito. Revisa permisos/reglas.");
    }
  }

  async function registerReturnWithFields(p, fields) {
    // RETURN normal con datos del modal
    setErr("");
    try {
      const { ref } = await ensureBaseRecord(p);

      const cond = safeUpper(fields?.condition || "BUENO");
      const baseRefund = refundFromCondition(cond);
      const extra = Number(fields?.extraDiscount || 0) || 0;
      const finalRefund = Math.max(0, baseRefund - extra);

      await setDoc(
        ref,
        {
          returnedAt: serverTimestamp(),
          returnedBy: userTag,
          condition: cond,
          baseRefundAmount: baseRefund,
          extraDiscount: extra,
          extraDiscountReason: String(fields?.extraReason || "").trim(),
          refundAmount: finalRefund,
          updatedAt: serverTimestamp(),
          updatedBy: userTag,
        },
        { merge: true }
      );
    } catch (e) {
      console.error(e);
      setErr("No se pudo registrar la devolución. Revisa permisos/reglas.");
    }
  }

  async function registerReturn(p, mode) {
    // mode: "RECOVERED" | "LOST"
    setErr("");
    try {
      const { ref } = await ensureBaseRecord(p);

      if (mode === "RECOVERED") {
        await setDoc(
          ref,
          {
            recoveredAt: serverTimestamp(),
            recoveredBy: userTag,
            recoveredWithoutReturn: true,
            refundAmount: 0,
            condition: "RECUPERADA",
            updatedAt: serverTimestamp(),
            updatedBy: userTag,
          },
          { merge: true }
        );
        return;
      }

      if (mode === "LOST") {
        await setDoc(
          ref,
          {
            lostAt: serverTimestamp(),
            lostBy: userTag,
            refundAmount: 0,
            updatedAt: serverTimestamp(),
            updatedBy: userTag,
          },
          { merge: true }
        );
        return;
      }
    } catch (e) {
      console.error(e);
      setErr("No se pudo registrar el estatus. Revisa permisos/reglas.");
    }
  }

  /* =========================
     Print
  ========================= */
  function buildPrintList(group) {
    setPrintMeta({
      title: "San Martín — Descuento de Colchoneta",
      season: sid,
      groupLabel: group.source === "CAMION" ? `Camión: ${group.truckId}` : "Llegaron por su cuenta",
      date: fmtTodayMX(),
    });
    setPrintRows(group.rows || []);
    setPrintMode(true);
    setTimeout(() => window.print(), 120);
  }

  useEffect(() => {
    function onAfterPrint() {
      setPrintMode(false);
      setPrintRows([]);
      setPrintMeta({ title: "", season: "", groupLabel: "", date: "" });
    }
    window.addEventListener("afterprint", onAfterPrint);
    return () => window.removeEventListener("afterprint", onAfterPrint);
  }, []);

  /* =========================
     Devolución search (solo buscador)
  ========================= */
  const devolucionFiltered = useMemo(() => {
    const s = safeUpper(returnSearch);
    const list = devolucionPeople.filter((p) => {
      if (!s) return true;
      const hay =
        safeUpper(p.truckId).includes(s) ||
        safeUpper(p.employeeCode).includes(s) ||
        safeUpper(p.__fullName).includes(s) ||
        safeUpper(p.contractorId).includes(s) ||
        safeUpper(p.contractorName).includes(s) ||
        safeUpper(p.roomLabel).includes(s);
      return hay;
    });

    list.sort((a, b) => String(b.dateISO || "").localeCompare(String(a.dateISO || "")));
    return list.slice(0, 200);
  }, [returnSearch, devolucionPeople]);

  /* =========================
     Export
  ========================= */
  function exportEstadoCuentaCSV() {
    const header = [
      "Fuente",
      "Camion",
      "Fecha",
      "Codigo",
      "Nombre",
      "Apellidos",
      "Origen",
      "ContratistaId",
      "ContratistaNombre",
      "Cuarto",
      "Entregada",
      "DepositoMarcado",
      "DepositAmount",
      "Devuelta",
      "Condicion",
      "BaseRefund",
      "ExtraDiscount",
      "ExtraReason",
      "RefundFinal",
      "RecuperadaSinDevolucion",
      "Perdida",
    ];

    const rows = allPeople.map((p) => {
      const id = mattressDocIdFor(p);
      const rec = mattressById.get(id);

      return [
        p.source,
        p.truckId ? excelText(p.truckId) : "-",
        p.dateISO || "-",
        p.employeeCode || "",
        p.firstName || "",
        p.lastName || "",
        p.originText || "",
        p.contractorId || "",
        p.contractorName || "",
        p.roomLabel || "",
        rec?.deliveredAt ? "SI" : "NO",
        rec?.depositMarkedAt ? "SI" : "NO",
        rec?.depositAmount != null ? String(rec.depositAmount) : "",
        rec?.returnedAt ? "SI" : "NO",
        rec?.condition || "",
        rec?.baseRefundAmount != null ? String(rec.baseRefundAmount) : "",
        rec?.extraDiscount != null ? String(rec.extraDiscount) : "",
        rec?.extraDiscountReason || "",
        rec?.refundAmount != null ? String(rec.refundAmount) : "",
        rec?.recoveredWithoutReturn ? "SI" : "NO",
        rec?.lostAt ? "SI" : "NO",
      ];
    });

    downloadCSV(`colchonetas_estado_cuenta_${sid}`, [header, ...rows]);
  }

  /* =========================
     UI components
  ========================= */
  function PersonRowEntrega({ p, section }) {
    const key = mattressDocIdFor(p);
    const selMap = section === "ENTREGA" ? deliverSel : depositSel;
    const setSel = section === "ENTREGA" ? setDeliverSel : setDepositSel;

    return (
      <tr className="border-t" style={{ borderColor: "var(--border)" }}>
        <td className="py-2 pr-3 align-middle">
          <input
            type="checkbox"
            checked={!!selMap[key]}
            onChange={(e) => toggleSel(setSel, selMap, key, e.target.checked)}
          />
        </td>
        <td className="py-2 pr-3 align-middle">
          {p.source === "CAMION" ? <span className="chip">{p.truckId}</span> : <span className="text-bay-text2">-</span>}
        </td>
        <td className="py-2 pr-3 align-middle">{p.dateISO || "-"}</td>
        <td className="py-2 pr-3 align-middle">{p.employeeCode || "-"}</td>
        <td className="py-2 pr-3 align-middle font-semibold">{p.firstName || "-"}</td>
        <td className="py-2 pr-3 align-middle">{p.lastName || "-"}</td>
        <td className="py-2 pr-3 align-middle">{p.originText || "-"}</td>
        <td className="py-2 pr-3 align-middle">
          <span className="chip" style={{ fontWeight: 800 }}>
            {p.contractorId || "-"}
            {p.contractorName ? ` — ${p.contractorName}` : ""}
          </span>
        </td>
        <td className="py-2 pr-3 align-middle">
          <span
            className="chip"
            style={{
              fontWeight: 900,
              borderColor: "rgba(37,99,235,.25)",
              background: "rgba(37,99,235,.06)",
            }}
          >
            {p.roomLabel || "-"}
          </span>
        </td>
      </tr>
    );
  }

  function PrintTable({ meta, rows }) {
    return (
      <div className="print-only print-root">
        <div className="print-head">
          <div className="print-title">{meta.title}</div>
          <div className="print-sub">
            Temporada: <b>{meta.season}</b> · {meta.groupLabel} · Fecha: <b>{meta.date}</b>
          </div>
        </div>

        <table className="print-table">
          <thead>
            <tr>
              <th className="col-firma">Firma</th>
              <th className="col-codigo">Código</th>
              <th className="col-nombre">Nombre</th>
              <th className="col-apellidos">Apellidos</th>
              <th className="col-origen">Origen</th>
              <th className="col-cuarto">Cuarto</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p, i) => (
              <tr key={`pr-${p.source}-${p.truckId || "NA"}-${p.personId}-${i}`}>
                <td className="col-firma">
                  <div className="firma-line" />
                </td>
                <td className="col-codigo">{p.employeeCode || "-"}</td>
                <td className="col-nombre">{p.firstName || "-"}</td>
                <td className="col-apellidos">{p.lastName || "-"}</td>
                <td className="col-origen">{p.originText || "-"}</td>
                <td className="col-cuarto">{p.roomLabel || "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  function openEstadoModal(p) {
    const rec = getMattressRec(p);

    setEstadoPerson(p);
    setEstadoCondition(rec?.condition && ["BUENO", "REGULAR", "MALO"].includes(safeUpper(rec.condition)) ? safeUpper(rec.condition) : "BUENO");
    setEstadoExtraDiscount(rec?.extraDiscount != null ? String(rec.extraDiscount) : "");
    setEstadoExtraReason(rec?.extraDiscountReason || "");
    setEstadoModalOpen(true);
  }

  function closeEstadoModal() {
    setEstadoModalOpen(false);
    setEstadoPerson(null);
    setEstadoCondition("BUENO");
    setEstadoExtraDiscount("");
    setEstadoExtraReason("");
  }

  async function saveEstadoModal() {
    if (!estadoPerson) return;

    const rec = getMattressRec(estadoPerson);
    const delivered = !!rec?.deliveredAt;
    const returned = !!rec?.returnedAt;
    const recovered = !!rec?.recoveredWithoutReturn;
    const lost = !!rec?.lostAt;

    if (!delivered) {
      setErr("No puedes registrar devolución si no tiene ENTREGA.");
      return;
    }
    if (returned || recovered || lost) {
      setErr("Este registro ya tiene un estatus final (devuelta/recuperada/perdida).");
      return;
    }

    await registerReturnWithFields(estadoPerson, {
      condition: estadoCondition,
      extraDiscount: estadoExtraDiscount,
      extraReason: estadoExtraReason,
    });

    closeEstadoModal();
  }

  return (
    <div className="space-y-4">
      <style>{`
        @page { size: letter portrait; margin: 10mm; }
        @media print {
          body * { visibility: hidden !important; }
          .print-only, .print-only * { visibility: visible !important; }
          .print-only.print-root {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
          }
          .card { box-shadow: none !important; }
          table, tr, td, th { page-break-inside: avoid !important; }
        }

        .print-root { width: 100%; margin: 0 auto; color: #111827; }
        .print-head { text-align: center; margin-bottom: 10px; }
        .print-title { font-size: 16px; font-weight: 900; margin-bottom: 4px; }
        .print-sub { font-size: 11px; opacity: 0.9; }

        .print-table { width: 100%; border-collapse: collapse; font-size: 9.5px; }
        .print-table thead th { text-align: left; padding: 6px 6px; border-bottom: 1px solid rgba(0,0,0,.35); font-weight: 800; }
        .print-table tbody td { padding: 6px 6px; border-bottom: 1px solid rgba(0,0,0,.18); vertical-align: middle; }

        .col-firma { width: 34%; }
        .col-codigo { width: 11%; }
        .col-nombre { width: 14%; font-weight: 800; }
        .col-apellidos { width: 18%; }
        .col-origen { width: 16%; }
        .col-cuarto { width: 7%; }

        .firma-line { width: 100%; height: 14px; border-bottom: 1px solid rgba(0,0,0,.45); }

        .print-only { display: none; }
        @media print { .print-only { display: block; } }

        .summary-row { display: flex; align-items: center; gap: 10px; padding: 2px 0; }
        .summary-row .arrow { width: 18px; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; opacity: 0.85; transform: translateY(-1px); }
        details[open] .summary-row .arrow { transform: rotate(90deg) translateY(-1px); transform-origin: center; }
        summary { list-style: none; }
        summary::-webkit-details-marker { display: none; }
      `}</style>

      <PageHeader title="Colchonetas" subtitle={`Entrega / Depósito / Devolución — Temporada: ${sid}`} />

      {err ? (
        <div
          className="card p-4 text-sm"
          style={{ borderColor: "rgba(220,38,38,.35)", background: "rgba(220,38,38,.06)" }}
        >
          <b style={{ color: "var(--danger)" }}>Error:</b> {err}
        </div>
      ) : null}

      {printMode ? <PrintTable meta={printMeta} rows={printRows} /> : null}

      {/* Modal Estado */}
      <Modal
        open={estadoModalOpen}
        title="Estado de devolución"
        onClose={closeEstadoModal}
      >
        {estadoPerson ? (
          <div className="space-y-4">
            <div className="card p-4" style={{ background: "rgba(17,24,39,.03)" }}>
              <div className="text-sm" style={{ fontWeight: 900 }}>
                {estadoPerson.firstName || "-"} {estadoPerson.lastName || "-"}
              </div>
              <div className="text-xs text-bay-text2 mt-1">
                Código: <b>{estadoPerson.employeeCode || "-"}</b> · Camión:{" "}
                <b>{estadoPerson.truckId || "-"}</b> · Cuarto: <b>{estadoPerson.roomLabel || "-"}</b>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div>
                <div className="label">Estado de devolución</div>
                <select className="input" value={estadoCondition} onChange={(e) => setEstadoCondition(e.target.value)}>
                  <option value="BUENO">BUENO (reembolso $300)</option>
                  <option value="REGULAR">REGULAR (reembolso $150)</option>
                  <option value="MALO">MALO (reembolso $0)</option>
                </select>
              </div>

              <div>
                <div className="label">Descuento adicional (opcional)</div>
                <input
                  className="input"
                  type="number"
                  value={estadoExtraDiscount}
                  onChange={(e) => setEstadoExtraDiscount(e.target.value)}
                  placeholder="Ej: 50"
                />
              </div>

              <div className="text-xs text-bay-text2">
                Reembolso = según estado (300/150/0) - descuento (nunca negativo)
              </div>

              <div className="md:col-span-3">
                <div className="label">Motivo descuento adicional (opcional)</div>
                <input
                  className="input"
                  value={estadoExtraReason}
                  onChange={(e) => setEstadoExtraReason(e.target.value)}
                  placeholder="Ej: Adeudo comedor"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button type="button" className="btn btn-status h-[44px] px-6" onClick={closeEstadoModal}>
                Cancelar
              </button>
              <button type="button" className="btn-primary h-[44px] px-6" onClick={saveEstadoModal}>
                Guardar devolución
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Tabs */}
      <div className="card p-4 no-print">
        <div className="flex items-center gap-2 flex-wrap">
          {["ENTREGA", "DEPOSITO", "DEVOLUCION"].map((t) => (
            <button
              key={`tab-${t}`}
              type="button"
              className={t === tab ? "btn-primary h-[40px] px-4" : "btn btn-status h-[40px] px-4"}
              onClick={() => setTab(t)}
            >
              {t === "ENTREGA" ? "Entrega" : t === "DEPOSITO" ? "Depósito" : "Devolución"}
            </button>
          ))}

          <div className="ml-auto flex items-center gap-2">
            <button type="button" className="btn btn-status h-[40px] px-4" onClick={exportEstadoCuentaCSV}>
              Exportar estado (CSV)
            </button>
          </div>
        </div>

        <div className="text-xs text-bay-text2 mt-2">
          Entrega: solo pendientes. Depósito: entregadas sin depósito. Devolución: buscador + control de recuperadas/pérdidas y devolución con modal.
        </div>
      </div>

      {/* ENTREGA */}
      {tab === "ENTREGA" ? (
        <div className="space-y-4 no-print">
          <div className="card p-5">
            <div className="text-lg font-extrabold">Entrega</div>
            <div className="text-sm text-bay-text2 mt-1">
              Aquí aparecen únicamente las personas a las que <b>NO</b> se les ha entregado colchoneta.
            </div>
          </div>

          {entregaGroups.length === 0 ? (
            <div className="card p-6 text-sm text-bay-text2">No hay pendientes de entrega.</div>
          ) : (
            entregaGroups.map((g) => (
              <div key={`ent-${g.key}`} className="card p-5">
                <details>
                  <summary className="cursor-pointer select-none">
                    <div className="summary-row">
                      <span className="arrow">▶</span>
                      <div className="flex-1">
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <div className="font-extrabold">{g.title}</div>
                          <div className="flex items-center gap-2">
                            <span className="chip" style={{ fontWeight: 900 }}>
                              Pendientes: {g.rows.length}
                            </span>
                            <button
                              type="button"
                              className="btn btn-status h-[36px] px-4"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                buildPrintList(g);
                              }}
                            >
                              Imprimir
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </summary>

                  <div className="mt-4 flex items-center gap-2 flex-wrap">
                    <button type="button" className="btn-primary h-[44px] px-6" onClick={() => applyEntregaSelected(g)}>
                      Aplicar entrega seleccionados
                    </button>
                  </div>

                  <div className="overflow-x-auto mt-4">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left">
                          <th className="py-2 pr-3">Entregar</th>
                          <th className="py-2 pr-3">Camión</th>
                          <th className="py-2 pr-3">Fecha</th>
                          <th className="py-2 pr-3">Código</th>
                          <th className="py-2 pr-3">Nombre</th>
                          <th className="py-2 pr-3">Apellidos</th>
                          <th className="py-2 pr-3">Origen</th>
                          <th className="py-2 pr-3">Contratista</th>
                          <th className="py-2 pr-3">Cuarto</th>
                        </tr>
                      </thead>
                      <tbody>
                        {g.rows.map((p, idx) => (
                          <PersonRowEntrega key={`ent-row-${g.key}-${p.personId}-${idx}`} p={p} section="ENTREGA" />
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </div>
            ))
          )}
        </div>
      ) : null}

      {/* DEPÓSITO */}
      {tab === "DEPOSITO" ? (
        <div className="space-y-4 no-print">
          <div className="card p-5">
            <div className="text-lg font-extrabold">Depósito</div>
            <div className="text-sm text-bay-text2 mt-1">
              Aquí aparecen las personas con colchoneta <b>ENTREGADA</b> pero <b>SIN</b> registro del descuento de nómina.
              Depósito fijo: <b>$300</b>.
            </div>
          </div>

          {depositoGroups.length === 0 ? (
            <div className="card p-6 text-sm text-bay-text2">No hay pendientes de depósito.</div>
          ) : (
            depositoGroups.map((g) => (
              <div key={`dep-${g.key}`} className="card p-5">
                <details>
                  <summary className="cursor-pointer select-none">
                    <div className="summary-row">
                      <span className="arrow">▶</span>
                      <div className="flex-1">
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <div className="font-extrabold">{g.title}</div>
                          <div className="flex items-center gap-2">
                            <span className="chip" style={{ fontWeight: 900 }}>
                              Pendientes: {g.rows.length}
                            </span>
                            <button
                              type="button"
                              className="btn btn-status h-[36px] px-4"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                buildPrintList(g);
                              }}
                            >
                              Imprimir
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </summary>

                  <div className="mt-4 flex items-center gap-2 flex-wrap">
                    <button type="button" className="btn-primary h-[44px] px-6" onClick={() => applyDepositoSelected(g)}>
                      Registrar depósito ($300) seleccionados
                    </button>
                  </div>

                  <div className="overflow-x-auto mt-4">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left">
                          <th className="py-2 pr-3">Marcar</th>
                          <th className="py-2 pr-3">Camión</th>
                          <th className="py-2 pr-3">Fecha</th>
                          <th className="py-2 pr-3">Código</th>
                          <th className="py-2 pr-3">Nombre</th>
                          <th className="py-2 pr-3">Apellidos</th>
                          <th className="py-2 pr-3">Origen</th>
                          <th className="py-2 pr-3">Contratista</th>
                          <th className="py-2 pr-3">Cuarto</th>
                        </tr>
                      </thead>
                      <tbody>
                        {g.rows.map((p, idx) => (
                          <PersonRowEntrega key={`dep-row-${g.key}-${p.personId}-${idx}`} p={p} section="DEPOSITO" />
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </div>
            ))
          )}
        </div>
      ) : null}

      {/* DEVOLUCIÓN */}
      {tab === "DEVOLUCION" ? (
        <div className="space-y-4 no-print">
          <div className="card p-5">
            <div className="text-lg font-extrabold">Devolución</div>
            <div className="text-sm text-bay-text2 mt-1">
              Busca por camión, código, nombre completo, contratista o <b>cuarto</b>. El botón <b>Estado</b> abre un cuadro para registrar
              BUENO/REGULAR/MALO + descuento adicional (si aplica) y motivo.
            </div>

            <div className="mt-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <div className="md:col-span-4">
                <div className="label">Buscar</div>
                <input
                  className="input"
                  value={returnSearch}
                  onChange={(e) => setReturnSearch(e.target.value)}
                  placeholder="Ej: 2026-1-11, 12345, JUAN PEREZ, CTR-05, A-01..."
                />
              </div>
            </div>
          </div>

          <div className="card p-5">
            <div className="text-sm text-bay-text2 mb-2">
              Resultados (máx 200): <b>{devolucionFiltered.length}</b>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th className="py-2 pr-3">Camión</th>
                    <th className="py-2 pr-3">Fecha</th>
                    <th className="py-2 pr-3">Código</th>
                    <th className="py-2 pr-3">Nombre</th>
                    <th className="py-2 pr-3">Apellidos</th>
                    <th className="py-2 pr-3">Origen</th>
                    <th className="py-2 pr-3">Cuarto</th>
                    <th className="py-2 pr-3">Estatus</th>
                    <th className="py-2 pr-3">Acciones</th>
                  </tr>
                </thead>

                <tbody>
                  {devolucionFiltered.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-4 text-bay-text2">
                        Sin resultados.
                      </td>
                    </tr>
                  ) : (
                    devolucionFiltered.map((p, idx) => {
                      const rec = getMattressRec(p);
                      const delivered = !!rec?.deliveredAt;
                      const deposit = !!rec?.depositMarkedAt;
                      const returned = !!rec?.returnedAt;
                      const recovered = !!rec?.recoveredWithoutReturn;
                      const lost = !!rec?.lostAt;

                      const statusText = returned
                        ? `DEVUELTA (${rec?.condition || "-"}) — Reembolso: $${rec?.refundAmount ?? 0}`
                        : recovered
                          ? "RECUPERADA (sin devolución) — Reembolso: $0"
                          : lost
                            ? "NO REGRESÓ (perdida) — Reembolso: $0"
                            : delivered
                              ? "ENTREGADA — Pendiente devolución"
                              : "SIN ENTREGA";

                      return (
                        <tr
                          key={`ret-${p.source}-${p.truckId || "NA"}-${p.personId}-${idx}`}
                          className="border-t"
                          style={{ borderColor: "var(--border)" }}
                        >
                          <td className="py-2 pr-3 align-middle">
                            {p.truckId ? <span className="chip">{p.truckId}</span> : <span className="text-bay-text2">-</span>}
                          </td>
                          <td className="py-2 pr-3 align-middle">{p.dateISO || "-"}</td>
                          <td className="py-2 pr-3 align-middle">{p.employeeCode || "-"}</td>
                          <td className="py-2 pr-3 align-middle font-semibold">{p.firstName || "-"}</td>
                          <td className="py-2 pr-3 align-middle">{p.lastName || "-"}</td>
                          <td className="py-2 pr-3 align-middle">{p.originText || "-"}</td>
                          <td className="py-2 pr-3 align-middle">
                            <span
                              className="chip"
                              style={{
                                fontWeight: 900,
                                borderColor: "rgba(37,99,235,.25)",
                                background: "rgba(37,99,235,.06)",
                              }}
                            >
                              {p.roomLabel || "-"}
                            </span>
                          </td>

                          <td className="py-2 pr-3 align-middle">
                            <div className="text-xs">
                              <div style={{ fontWeight: 800 }}>{statusText}</div>
                              <div className="text-bay-text2 mt-1">
                                Entrega: {delivered ? "SI" : "NO"} · Depósito: {deposit ? "SI" : "NO"}
                              </div>
                            </div>
                          </td>

                          <td className="py-2 pr-3 align-middle">
                            <div className="flex items-center gap-2 flex-wrap">
                              {/* ✅ NUEVO: Estado abre modal */}
                              <button
                                type="button"
                                className="btn-primary h-[38px] px-4"
                                onClick={() => openEstadoModal(p)}
                                disabled={!delivered || returned || recovered || lost}
                                title={!delivered ? "Primero debe estar ENTREGADA" : returned ? "Ya está devuelta" : ""}
                              >
                                Estado
                              </button>

                              <button
                                type="button"
                                className="btn btn-status h-[38px] px-4"
                                onClick={() => registerReturn(p, "RECOVERED")}
                                disabled={returned || recovered || lost}
                                title="Recuperada del dormitorio / sin devolución en oficina (no reembolso)"
                              >
                                Recuperada sin devolución
                              </button>

                              <button
                                type="button"
                                className="btn btn-status h-[38px] px-4"
                                onClick={() => registerReturn(p, "LOST")}
                                disabled={returned || recovered || lost}
                                style={{ borderColor: "rgba(220,38,38,.35)", color: "var(--danger)" }}
                                title="No regresó (se la llevó) — no reembolso"
                              >
                                No regresó
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-2 text-xs text-bay-text2">
              Nota: “Recuperada sin devolución” sirve para inventario y para que en reportes salga el saldo positivo (no se devuelve dinero).
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
