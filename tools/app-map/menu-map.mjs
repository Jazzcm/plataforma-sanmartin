// tools/app-map/menu-map.mjs
import { SIDEBAR_MODULES } from "../../src/config/sidebarModules.js";

const result = {
  generatedAt: new Date().toISOString(),
  modules: SIDEBAR_MODULES,
};

process.stdout.write(JSON.stringify(result, null, 2));