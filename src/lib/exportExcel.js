"use client";

// src/lib/exportExcel.js
import * as XLSX from "xlsx";

/**
 * Descarga un archivo Excel (.xlsx) desde el navegador.
 * @param {Object} params
 * @param {string} params.filename - Nombre del archivo (con o sin .xlsx)
 * @param {Array<{name: string, rows: Array<Object>}>} params.sheets - Hojas y filas
 */
export function downloadExcel({ filename = "reporte.xlsx", sheets = [] } = {}) {
  // Protección: esto debe correr en el browser
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("downloadExcel() solo puede ejecutarse en el navegador (client).");
  }

  if (!Array.isArray(sheets) || sheets.length === 0) {
    throw new Error("downloadExcel(): 'sheets' debe ser un arreglo con al menos 1 hoja.");
  }

  // Limpia nombre y asegura extensión
  const cleanName = String(filename || "reporte.xlsx")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-"); // evita caracteres inválidos en Windows

  const finalName = cleanName.toLowerCase().endsWith(".xlsx") ? cleanName : `${cleanName}.xlsx`;

  const wb = XLSX.utils.book_new();

  sheets.forEach((s, idx) => {
    const sheetName = String(s?.name || `Hoja${idx + 1}`).slice(0, 31); // Excel límite 31 chars
    const rows = Array.isArray(s?.rows) ? s.rows : [];

    // Nota: json_to_sheet maneja arreglos vacíos sin fallar
    const ws = XLSX.utils.json_to_sheet(rows);

    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  });

  // Genera como ArrayBuffer (type: "array") para Blob
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });

  const blob = new Blob([out], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

  const url = URL.createObjectURL(blob);

  // Descarga
  const a = document.createElement("a");
  a.href = url;
  a.download = finalName;
  document.body.appendChild(a);
  a.click();
  a.remove();

  // Limpieza
  // (pequeño delay por compatibilidad en algunos navegadores)
  setTimeout(() => URL.revokeObjectURL(url), 500);
}