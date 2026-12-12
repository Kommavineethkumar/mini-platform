// Discovery only: boots a throwaway host with every app installed and writes what it offers (actions with their
// input schemas, the workspaces) to a JSON file. Invokes nothing.
//   node apps/agent/test/e2e/host-tools-list.mjs <out.json>
import { readdirSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootHost, root } from "./host-tools-lib.mjs";

const log = (...a) => console.log("[host-tools-list]", ...a);
const outFile = process.argv[2];
if (!outFile) throw new Error("usage: host-tools-list.mjs <out.json>");
const apps = readdirSync(join(root, "apps")).filter((a) => existsSync(join(root, "apps", a, "dist/manifest.json")));
const h = await bootHost({ name: "host-tools-list", apps, log });
try {
  log("installed", h.installed.length, "of", apps.length, "apps");
  const actions = await h.api("GET", "/actions");
  const workspaces = await h.call("GET", "/local/workspaces");
  const status = await h.call("GET", "/status");
  const providers = await h.call("GET", "/models/providers");
  writeFileSync(outFile, JSON.stringify({ installed: h.installed, notBuilt: readdirSync(join(root, "apps")).filter((a) => !apps.includes(a)), actions, workspaces, status, providers }, null, 1));
  log("actions", Array.isArray(actions) ? actions.length : JSON.stringify(actions).slice(0, 200));
} finally {
  await h.stop();
  rmSync(h.profile, { recursive: true, force: true });
}
