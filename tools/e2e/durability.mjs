// Candidate checks have a separate entry point until the real-binary run has passed.
// Exit 1 for a failed assertion or process. Exit 2 for missing prerequisites or an inconclusive scenario.
import { spawnSync } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const binary = process.env.MINI_E2E_BINARY || process.argv[2];
if (!binary) {
  console.error("Use pnpm test:durability /path/to/mini or set MINI_E2E_BINARY.");
  process.exit(2);
}
try { accessSync(binary, constants.X_OK); } catch {
  console.error("Build Mini first. The specified binary is unavailable.");
  process.exit(2);
}
const cases = [
  ["editor-recovery.e2e.mjs"],
  ["collab.e2e.mjs", "--app", "dev.mini.canvas", "--only",
    "delete-vs-late-write,sdk-live-peer-write,canvas-big-move,portal-restart,offline-reconnect,rollout-rehearsal,messages-offline-once",
    "--measure-recovery"],
];
let status = 0;
for (const [file, ...args] of cases) {
  const r = spawnSync(process.execPath, [resolve(here, file), "--binary", resolve(binary), ...args], { stdio: "inherit" });
  const outcome = r.status === 0 ? "pass" : r.status === 2 ? "inconclusive" : "fail";
  console.log(file, outcome);
  if (outcome === "fail") status = 1;
  if (outcome === "inconclusive" && status === 0) status = 2;
}
process.exitCode = status;
