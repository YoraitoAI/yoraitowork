import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const destination = join(appRoot, "dist-finance-mcp", "pdfium.wasm");
const source = createRequire(import.meta.url).resolve("@hyzyla/pdfium/pdfium.wasm");
mkdirSync(dirname(destination), { recursive: true });
copyFileSync(source, destination);
console.log(`copied ${source} -> ${destination}`);
