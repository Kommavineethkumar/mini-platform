// Labs round twenty-nine (PR #166) live checks, against the real host: one entry that runs each part in turn and fails if any does.
//   shell    tools/e2e/labs-pr166/shell.mjs       Kin's "N tabs from the … thread" line, Half-remembered's Open here
//   browser  tools/e2e/labs-pr166/browser.mjs     Look again (seen row by row), Ask from where it asked (the hold)
//   customs  tools/e2e/labs-core-1-customs.e2e.mjs Customs, including the run page's "It carries" panel
//   stain    tools/e2e/labs-app-agent.e2e.mjs      Stain, and Stain wash by drop (--only stain,stain-drop)
// Not in gate-list.txt. Build the host, the shell and the packed apps first, then:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile CHROME=/path/to/chrome-headless-shell [MINI_SHOTS=dir] \
//   node tools/e2e/labs-pr166.e2e.mjs --binary $HOME/.cache/mini-labs-verify-bin-pr166/mini --packages-dir packages/.local
// PARTS=shell,browser runs only those parts.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const PARTS = [
  { name: "shell", script: "labs-pr166/shell.mjs" },
  { name: "browser", script: "labs-pr166/browser.mjs" },
  { name: "customs", script: "labs-core-1-customs.e2e.mjs" },
  { name: "stain", script: "labs-app-agent.e2e.mjs", args: ["--only", "stain,stain-drop"] },
];
const only = (process.env.PARTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const failed = [];
for (const part of PARTS) {
  if (only.length && !only.includes(part.name)) continue;
  console.log(`\n== ${part.name} (${part.script})`);
  const r = spawnSync(process.execPath, [join(here, part.script), ...process.argv.slice(2), ...(part.args ?? [])], { stdio: "inherit" });
  if (r.status !== 0) failed.push(part.name);
}
if (failed.length) {
  console.error(`\nfailed: ${failed.join(", ")}`);
  process.exit(1);
}
console.log("\nall parts passed");
