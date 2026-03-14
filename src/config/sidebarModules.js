// src/config/sidebarModules.js
export const SIDEBAR_MODULES = {
  inicio: {
    label: "INICIO",
    color: "var(--primary)",
    items: [
      { key: "indicadores", label: "Indicadores", tab: "indicadores" },
      { key: "reportes", label: "Reportes", tab: "reportes" },
    ],
  },
  planeacion: {
    label: "PLANEACIÓN",
    color: "var(--success)",
    items: [
      { key: "requisiciones", label: "Requisiciones", tab: "requisiciones" },
      { key: "reportes", label: "Reportes", tab: "reportes" },
    ],
  },
  contratistas: {
    label: "CONTRATISTAS",
    color: "var(--danger)",
    items: [
      { key: "catalogo", label: "Catálogo", tab: "catalogo" },
      { key: "costos", label: "Costos", tab: "costos" },
      { key: "comisiones", label: "Comisiones", tab: "comisiones" },
      { key: "reportes", label: "Reportes", tab: "reportes" },
    ],
  },
  arribo: {
    label: "ARRIBO",
    color: "#92400E",
    items: [
      { key: "camiones", label: "Camiones", tab: "camiones" },
      { key: "personas", label: "Personas", tab: "personas" },
      { key: "asignacion", label: "Asignación", tab: "asignacion" },
      { key: "reportes", label: "Reportes", tab: "reportes" },
    ],
  },
  colchonetas: {
    label: "COLCHONETAS",
    color: "var(--warn)",
    items: [
      { key: "entregas", label: "Entregas", tab: "entregas" },
      { key: "reportes", label: "Reportes", tab: "reportes" },
    ],
  },
  "dias-trabajados": {
    label: "DÍAS TRABAJADOS",
    color: "#7C3AED",
    items: [
      { key: "carga", label: "Carga semanal", tab: "carga" },
      { key: "alertas", label: "Alertas", tab: "alertas" },
      { key: "reportes", label: "Reportes", tab: "reportes" },
    ],
  },
  bajas: {
    label: "BAJAS",
    color: "#374151",
    items: [
      { key: "registro", label: "Registro", tab: "registro" },
      { key: "reportes", label: "Reportes", tab: "reportes" },
      { key: "buscador", label: "Buscador", tab: "buscador" },
    ],
  },
  expedientes: {
    label: "EXPEDIENTES",
    color: "#0EA5E9",
    items: [
      { key: "buscar", label: "Buscar", tab: "buscar" },
      { key: "reportes", label: "Reportes", tab: "reportes" },
      { key: "programas", label: "Programas", tab: "programas" },
    ],
  },
  campamento: {
    label: "CAMPAMENTO",
    color: "var(--primary)",
    items: [
      { key: "ocupacion", label: "Ocupación", tab: "ocupacion" },
      { key: "cuarterias", label: "Cuarterías", tab: "cuarterias" },
      { key: "dormitorios", label: "Dormitorios", tab: "dormitorios" },
      { key: "reportes", label: "Reportes", tab: "reportes" },
    ],
  },
};