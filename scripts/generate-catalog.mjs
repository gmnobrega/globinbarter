import { readFileSync } from "node:fs";
import { basename } from "node:path";

const csvPath = process.argv[2];

if (!csvPath) {
  console.error("Usage: node scripts/generate-catalog.mjs <csv-path>");
  process.exit(1);
}

const source = readFileSync(csvPath, "utf8").replace(/^\uFEFF/, "");

function parseCsvLine(line) {
  const cells = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const next = line[index + 1];

    if (char === '"' && quoted && next === '"') {
      cell += '"';
      index += 1;
      continue;
    }

    if (char === '"') {
      quoted = !quoted;
      continue;
    }

    if (char === "," && !quoted) {
      cells.push(cell.trim());
      cell = "";
      continue;
    }

    cell += char;
  }

  cells.push(cell.trim());
  return cells;
}

function slugifyItemName(name) {
  return name
    .replace(/^\[Nível \d+\]\s*/u, "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const lines = source.split(/\r?\n/u).filter(Boolean);
const [headerLine, ...dataLines] = lines;
const headers = parseCsvLine(headerLine);
const tierIndex = headers.indexOf("TIER");
const nameIndex = headers.indexOf("ITEM NAME");

if (tierIndex === -1 || nameIndex === -1) {
  throw new Error("CSV must include TIER and ITEM NAME columns.");
}

const items = dataLines
  .map(parseCsvLine)
  .filter((cells) => cells[tierIndex] && cells[nameIndex])
  .map((cells, index) => {
    const tier = Number(cells[tierIndex]);
    const name = cells[nameIndex];

    if (!Number.isInteger(tier) || tier < 1 || tier > 7) {
      throw new Error(`Invalid tier for row ${index + 2}: ${cells[tierIndex]}`);
    }

    return {
      id: `t${tier}-${slugifyItemName(name)}`,
      tier,
      name,
      displayOrder: index + 1
    };
  });

const ids = new Set();
for (const item of items) {
  if (ids.has(item.id)) {
    throw new Error(`Duplicate generated item id: ${item.id}`);
  }
  ids.add(item.id);
}

console.log(`// Generated from ${basename(csvPath)}.`);
console.log('import type { CatalogItem } from "./types.js";');
console.log("");
console.log("export const CATALOG_VERSION = \"ptbr-red-t1-t4-mvp\";");
console.log("");
console.log("export const CATALOG_ITEMS = [");
for (const item of items) {
  console.log(
    `  ${JSON.stringify(item).replace(/"([a-zA-Z]+)":/g, "$1:")},`
  );
}
console.log("] as const satisfies readonly CatalogItem[];");
