// tools/app-map/firestore-usage-map.mjs
import fs from "fs";
import path from "path";

const SRC_DIR = path.join(process.cwd(), "src");
const exts = new Set([".js", ".jsx", ".ts", ".tsx"]);

function listDir(p) {
  try {
    return fs.readdirSync(p, { withFileTypes: true });
  } catch {
    return [];
  }
}

function walkFiles(dir, out = []) {
  for (const e of listDir(dir)) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      walkFiles(full, out);
    } else {
      const ext = path.extname(e.name);
      if (exts.has(ext)) out.push(full);
    }
  }
  return out;
}

function extractHits(text) {
  const patterns = [
    /collectionGroup\(\s*["'`](.+?)["'`]\s*\)/g,
    /collection\(\s*[^,]+,\s*["'`](.+?)["'`]\s*\)/g,
    /doc\(\s*[^,]+,\s*["'`](.+?)["'`]\s*(?:,\s*["'`](.+?)["'`]\s*)?/g,
    /where\(/g,
    /orderBy\(/g,
    /limit\(/g,
  ];

  const hits = [];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(text))) hits.push(m[0]);
  }
  return hits;
}

function main() {
  const files = walkFiles(SRC_DIR);
  const items = [];

  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    const hits = extractHits(text);
    if (hits.length) {
      items.push({
        file: path.relative(process.cwd(), f).replace(/\\/g, "/"),
        hits,
      });
    }
  }

  const result = {
    generatedAt: new Date().toISOString(),
    filesScanned: files.length,
    filesWithFirestoreUsage: items.length,
    items,
  };

  process.stdout.write(JSON.stringify(result, null, 2));
}

main();