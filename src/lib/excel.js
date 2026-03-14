import * as XLSX from "xlsx";

export function downloadExcel({ filename, sheets }) {
  // sheets: [{ name: "Hoja1", rows: [{...}, {...}] }]
  const wb = XLSX.utils.book_new();

  for (const s of sheets) {
    const ws = XLSX.utils.json_to_sheet(s.rows || []);
    XLSX.utils.book_append_sheet(wb, ws, s.name || "Hoja");
  }

  XLSX.writeFile(wb, filename || "reporte.xlsx");
}
