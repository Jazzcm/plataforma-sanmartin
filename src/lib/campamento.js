// src/lib/campamento.js

function S(v) {
  return String(v ?? "").trim();
}

function N(v) {
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

function normalizeQuarter(room) {
  return (
    S(room.quarter).toUpperCase() ||
    S(room.module).toUpperCase() ||
    S(room.label || room.roomId || room.id).charAt(0).toUpperCase() ||
    "-"
  );
}

function normalizeRoomLabel(room) {
  return S(room.label || room.roomId || room.id).toUpperCase();
}

function normalizeCapacity(room) {
  const v1 = N(room.capacityPersons);
  if (v1 !== null) return v1;

  const v2 = N(room.capacity);
  if (v2 !== null) return v2;

  const v3 = N(room.capacityTotal);
  if (v3 !== null) return v3;

  return 0;
}

function normalizeGender(value) {
  const g = S(value).toUpperCase();

  if (["M", "H", "HOMBRE", "MASCULINO", "MEN"].includes(g)) return "M";
  if (["F", "MUJER", "FEMENINO", "WOMEN"].includes(g)) return "F";

  return "";
}

export function computeCampStats(rooms = [], occupancy = []) {
  const occByRoom = new Map();

  // =========================
  // Agrupar ocupación por cuarto
  // =========================
  for (const o of occupancy) {
    const roomId = S(o.roomId).toUpperCase();
    if (!roomId) continue;

    const gender = normalizeGender(o.gender);
    const prev = occByRoom.get(roomId) || {
      occupiedMen: 0,
      occupiedWomen: 0,
      occupiedTotal: 0,
      rows: [],
    };

    if (gender === "M") prev.occupiedMen += 1;
    else if (gender === "F") prev.occupiedWomen += 1;

    prev.occupiedTotal += 1;
    prev.rows.push(o);

    occByRoom.set(roomId, prev);
  }

  // =========================
  // Normalizar dormitorios
  // =========================
  const normalizedRooms = rooms.map((room) => {
    const label = normalizeRoomLabel(room);
    const quarter = normalizeQuarter(room);
    const capacityPersons = normalizeCapacity(room);

    const occ = occByRoom.get(label) || {
      occupiedMen: 0,
      occupiedWomen: 0,
      occupiedTotal: 0,
      rows: [],
    };

    const occupiedTotal = occ.occupiedTotal || 0;
    const occupiedMen = occ.occupiedMen || 0;
    const occupiedWomen = occ.occupiedWomen || 0;

    const availableTotal = Math.max(capacityPersons - occupiedTotal, 0);
    const occupancyPct = capacityPersons > 0 ? Math.round((occupiedTotal / capacityPersons) * 100) : 0;

    const isFull = capacityPersons > 0 && occupiedTotal >= capacityPersons;
    const isEmpty = occupiedTotal === 0;
    const isOverCapacity = occupiedTotal > capacityPersons;
    const missingBeds = Math.max(occupiedTotal - capacityPersons, 0);

    return {
      ...room,
      id: room.id || label,
      label,
      roomId: label,
      quarter,
      capacityPersons,
      occupiedMen,
      occupiedWomen,
      occupiedTotal,
      availableTotal,
      occupancyPct,
      isFull,
      isEmpty,
      isOverCapacity,
      missingBeds,
      occupancyRows: occ.rows,
    };
  });

  // =========================
  // Agrupar por cuartería
  // =========================
  const quarterMap = new Map();

  for (const room of normalizedRooms) {
    const q = room.quarter || "-";

    const prev = quarterMap.get(q) || {
      quarter: q,
      roomsCount: 0,
      capacity: 0,
      occupiedMen: 0,
      occupiedWomen: 0,
      occupiedTotal: 0,
      available: 0,
      occupancyPct: 0,
      fullRooms: 0,
      emptyRooms: 0,
      overCapacityRooms: 0,
    };

    prev.roomsCount += 1;
    prev.capacity += room.capacityPersons || 0;
    prev.occupiedMen += room.occupiedMen || 0;
    prev.occupiedWomen += room.occupiedWomen || 0;
    prev.occupiedTotal += room.occupiedTotal || 0;
    prev.available += room.availableTotal || 0;

    if (room.isFull) prev.fullRooms += 1;
    if (room.isEmpty) prev.emptyRooms += 1;
    if (room.isOverCapacity) prev.overCapacityRooms += 1;

    quarterMap.set(q, prev);
  }

  const quarters = Array.from(quarterMap.values())
    .map((q) => ({
      ...q,
      occupancyPct: q.capacity > 0 ? Math.round((q.occupiedTotal / q.capacity) * 100) : 0,
    }))
    .sort((a, b) => a.quarter.localeCompare(b.quarter));

  // =========================
  // Resumen general
  // =========================
  const summary = {
    roomsTotal: normalizedRooms.length,
    capacityTotal: normalizedRooms.reduce((acc, r) => acc + (r.capacityPersons || 0), 0),
    occupiedMen: normalizedRooms.reduce((acc, r) => acc + (r.occupiedMen || 0), 0),
    occupiedWomen: normalizedRooms.reduce((acc, r) => acc + (r.occupiedWomen || 0), 0),
    occupiedTotal: normalizedRooms.reduce((acc, r) => acc + (r.occupiedTotal || 0), 0),
    availableTotal: normalizedRooms.reduce((acc, r) => acc + (r.availableTotal || 0), 0),
    fullRooms: normalizedRooms.filter((r) => r.isFull).length,
    emptyRooms: normalizedRooms.filter((r) => r.isEmpty).length,
    overCapacityRooms: normalizedRooms.filter((r) => r.isOverCapacity).length,
    occupancyPct: 0,
  };

  summary.occupancyPct =
    summary.capacityTotal > 0
      ? Math.round((summary.occupiedTotal / summary.capacityTotal) * 100)
      : 0;

  return {
    summary,
    quarters,
    rooms: normalizedRooms.sort((a, b) => a.label.localeCompare(b.label)),
    occupancyRows: occupancy,
  };
}