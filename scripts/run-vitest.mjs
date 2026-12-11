// Starts vitest with the drive letter in upper case (Windows), passing all arguments through.
// Why: started from "c:\..." (VS Code terminals use a lowercase drive letter), Node loads the vitest runner
// twice, once per spelling of the path, and every test file fails with
// "Cannot read properties of undefined (reading 'config')". Same exit code as vitest.
import { spawnSync } from "node:child_process";
import path from "node:path";

const upper = (p) => (/^[a-z]:/.test(p) ? p[0].toUpperCase() + p.slice(1) : p);
const cwd = upper(process.cwd());
const entry = path.join(cwd, "node_modules", "vitest", "vitest.mjs");
const result = spawnSync(process.execPath, [entry, ...process.argv.slice(2)], { cwd, stdio: "inherit" });
process.exit(result.status ?? 1);
