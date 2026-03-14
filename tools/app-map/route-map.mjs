// tools/app-map/route-map.mjs
import fs from "fs";
import path from "path";

const APP_DIR = path.join(process.cwd(), "src", "app", "(app)");

const ROUTE_FILES = ["page.jsx", "page.tsx", "layout.jsx", "layout.tsx", "loading.jsx", "loading.tsx", "error.jsx", "error.tsx", "not-found.jsx", "not-found.tsx"];

function exists(p) {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

function isDynamicSegment(seg) {
  return seg.startsWith("[") && seg.endsWith("]");
}

function isGroupSegment(seg) {
  return seg.startsWith("(") && seg.endsWith(")");
}

function listDir(p) {
  try {
    return fs.readdirSync(p, { withFileTypes: true });
  } catch {
    return [];
  }
}

function toRoutePath(relParts) {
  // Ignora grupos (app router groups)
  const parts = relParts.filter((s) => !isGroupSegment(s));
  const route = "/" + parts.join("/");
  return route === "/" ? "/inicio" : route; // tu app usa /inicio como “home”
}

function walk(dir, relParts = [], out = []) {
  const entries = listDir(dir);

  // Detecta si este folder es una “ruta” (tiene page/layout/etc.)
  const found = {};
  for (const f of ROUTE_FILES) {
    const full = path.join(dir, f);
    if (exists(full)) found[f] = path.relative(process.cwd(), full).replace(/\\/g, "/");
  }

  if (Object.keys(found).length > 0) {
    const routePath = toRoutePath(relParts);
    out.push({
      route: routePath,
      segments: relParts,
      dynamic: relParts.some(isDynamicSegment),
      files: found,
    });
  }

  // Sigue caminando
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const name = e.name;
    // Ignora carpetas especiales si quieres (opcional)
    if (name.startsWith(".")) continue;

    walk(path.join(dir, name), [...relParts, name], out);
  }

  return out;
}

function main() {
  if (!exists(APP_DIR)) {
    console.error("No existe:", APP_DIR);
    process.exit(1);
  }

  const routes = walk(APP_DIR);
  routes.sort((a, b) => a.route.localeCompare(b.route));

  const result = {
    generatedAt: new Date().toISOString(),
    appDir: path.relative(process.cwd(), APP_DIR).replace(/\\/g, "/"),
    totalRoutes: routes.length,
    routes,
  };

  process.stdout.write(JSON.stringify(result, null, 2));
}

main();