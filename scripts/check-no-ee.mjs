import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const failures = [];
if (existsSync(join(root, "ee"))) failures.push("ee/ exists in the fork");

const codeImport = /(?:from\s*["'][^"']*(?:\/|^)ee\/|require\(\s*["'][^"']*(?:\/|^)ee\/|import\(\s*["'][^"']*(?:\/|^)ee\/|from\s*["']@openwork-ee\/|require\(\s*["']@openwork-ee\/)/;
const scan = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".git", "dist", "dist-electron", ".turbo"].includes(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { scan(path); continue; }
    if (!/\.(?:[cm]?[jt]sx?|mjs|cjs|json)$/.test(entry.name)) continue;
    const text = readFileSync(path, "utf8");
    if (codeImport.test(text)) failures.push(`${path.slice(root.length + 1)} imports ee/`);
    if (entry.name === "package.json" && /"@openwork-ee\//.test(text)) failures.push(`${path.slice(root.length + 1)} depends on @openwork-ee`);
  }
};
for (const dir of ["apps", "packages", "scripts"]) {
  if (existsSync(join(root, dir))) scan(join(root, dir));
}
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("no ee/ tree, imports, or package dependencies");
