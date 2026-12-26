#!/usr/bin/env node
// Mini's own window with a small team in it, on Linux: a local Portal, Asha's window, and two teammates on headless hosts who
// have notes open, comment, hand over and keep things on the team shelf. For looking at team features as a person sees them.
//
//   pnpm build && cargo build -p mini
//   xvfb-run -a -s "-screen 0 1440x900x24" node tools/team-window.mjs --shot /tmp/team.png     one picture, then it ends
//   DISPLAY=:0 node tools/team-window.mjs                                                       stays open until Ctrl+C
//
//   --apps dev.mini.notes,dev.mini.canvas   what each of them has installed (Notes when left out)
//   --as viewer                             what Asha may do in the team: org-admin, admin, viewer or guest (a member when left out)
//   --empty                                 the team, and nothing shared yet
//   --alone                                 nobody else has come yet, for a team's first hour; Asha runs the organisation unless --as says not
//   --shot FILE                             a picture of the display once the window is up (ImageMagick's `import`)
//
// MINI_DEV_UI=ui/shell/dist shows a rebuilt shell without another cargo build. Profiles and the Portal are new on each run and
// removed at the end; nothing secret is printed.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** Bundles one of tools/e2e's TypeScript files and loads it. It lands two folders deep, so its idea of the repository holds. */
export async function loadTs(file) {
  const req = createRequire(join(ROOT, "ui/shell/package.json"));
  const esbuild = createRequire(req.resolve("vite/package.json"))("esbuild");
  const outfile = join(ROOT, "target/team-window", file.replace(/^.*\//, "").replace(/\.ts$/, ".mjs"));
  mkdirSync(dirname(outfile), { recursive: true });
  await esbuild.build({ entryPoints: [resolve(ROOT, file)], outfile, bundle: true, platform: "node", format: "esm", logLevel: "warning", absWorkingDir: join(ROOT, "ui/shell"), jsx: "automatic", jsxImportSource: "preact" });
  return import(pathToFileURL(outfile).href);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values: o } = parseArgs({ options: { apps: { type: "string" }, empty: { type: "boolean" }, alone: { type: "boolean" }, as: { type: "string" }, shot: { type: "string" } } });
  if (o.as && !["org-admin", "admin", "viewer", "guest"].includes(o.as)) { console.error("--as takes org-admin, admin, viewer or guest."); process.exit(2); }
  if (!process.env.DISPLAY) { console.error("There is no display. Run it under xvfb-run, as the top of this file shows."); process.exit(2); }
  process.env.MINI_E2E_BINARY ??= join(ROOT, "target/debug/mini");
  const { firstWindow, teamWindow } = await loadTs("tools/e2e/team-window.ts");
  const how = { ...(o.apps ? { apps: o.apps.split(",") } : {}), ...(o.as ? { as: o.as } : {}) };
  const w = o.alone ? await firstWindow(how) : await teamWindow({ ...how, empty: o.empty });
  const stop = async (code) => { await w.end(); process.exit(code); };
  process.on("SIGINT", () => void stop(0));
  process.on("SIGTERM", () => void stop(0));
  if (o.shot) {
    // Blank until the window has painted; then a moment for what comes in after it.
    const file = resolve(o.shot), wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const colours = () => { execFileSync("import", ["-window", "root", file]); return Number(execFileSync("identify", ["-format", "%k", file], { encoding: "utf8" })); };
    const until = Date.now() + 60_000;
    while (colours() < 200 && Date.now() < until) await wait(1000);
    await wait(3000);
    if (colours() < 200) { console.error("The window never painted."); await stop(1); }
    console.log(`Saved ${o.shot}`);
    await stop(0);
  }
  console.log(`Asha's window is up, ${o.alone ? "and nobody else has come yet" : "with Ben and Priya in the team"}. Press Ctrl+C to end.`);
}
