export const ROLES = {
  ADMIN: "ADMIN",
  SUP: "SUP",
  CAPTURISTA: "CAPTURISTA",
};

export function canAccessReports(role) {
  return role === ROLES.ADMIN || role === ROLES.SUP || role === ROLES.CAPTURISTA;
}

export function canAccessCommissions(role) {
  // CAPTURISTA NO puede ver comisiones/costos/pagos
  return role === ROLES.ADMIN || role === ROLES.SUP;
}
