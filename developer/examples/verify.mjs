#!/usr/bin/env node
// Builds and runs every example in this folder against the real `mini` binary, so the docs never show code that does not work.
//
//   node developer/examples/verify.mjs [path/to/mini]        (default target/debug/mini)
//   env: DOCS_CHECK=/tmp/docs-check   scratch workspace (default)
//        KEEP=1                       leave the scratch workspace and the host running state on disk
//
// What it does, per example: scaffold with tools/create-app.mjs (the Quickstart path), overlay the example's files,
// run its tests and typecheck, build, pack with tools/pack-apps.mjs, `mini app install --yes`, then call its actions with
// `mini call` and check the answers. It needs the repo's node_modules (run `pnpm install` once) and a built `mini`.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const MINI = resolve(process.argv[2] ?? join(root, "target/debug/mini"));
const scratchRaw = resolve(process.env.DOCS_CHECK ?? "/tmp/docs-check");
// The tools run themselves only when started by their real path, and /tmp is a link on macOS, so resolve it first.
mkdirSync(scratchRaw, { recursive: true });
const scratch = realpathSync(scratchRaw);
const profile = join(scratch, "verify-profile");
const wsFolder = join(scratch, "verify-ws");

let failures = 0;
const check = (cond, what, detail) => { console.log(`${cond ? "ok  " : "FAIL"}  ${what}`); if (!cond) { failures++; if (detail !== undefined) console.log("      " + String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 700)); } };
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: "utf8", ...opts });
const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!existsSync(MINI)) { console.error(`No mini binary at ${MINI}. Build it first (scripts/build.sh --debug) or pass a path.`); process.exit(2); }
if (!existsSync(join(root, "node_modules"))) { console.error("Run `pnpm install` in the repo first."); process.exit(2); }

// ---------------------------------------------------------------- a scratch workspace shaped like the repo
mkdirSync(join(scratch, "apps"), { recursive: true });
for (const link of ["sdk", "ui", "node_modules"]) { const p = join(scratch, link); if (!existsSync(p)) symlinkSync(join(root, link), p); }
for (const f of ["tsconfig.base.json", "package.json", "pnpm-workspace.yaml"]) cpSync(join(root, f), join(scratch, f));
mkdirSync(join(scratch, "tools"), { recursive: true });
for (const f of ["create-app.mjs", "pack-apps.mjs", "listing.mjs"]) cpSync(join(root, "tools", f), join(scratch, "tools", f));
cpSync(join(root, "tools/templates"), join(scratch, "tools/templates"), { recursive: true });
rmSync(join(scratch, "packages"), { recursive: true, force: true });

const donor = ["notes", "terminal", "editor"].map((n) => join(root, "apps", n, "node_modules")).find(existsSync);
if (!donor) { console.error("No app with node_modules found to copy links from; run `pnpm install`."); process.exit(2); }

function scaffold(name, id, title, overlay, ...flags) {
  rmSync(join(scratch, "apps", name), { recursive: true, force: true });
  const r = sh("node", [join(scratch, "tools/create-app.mjs"), name, "--id", id, "--title", title, "--publisher", "acme:Acme", "--dir", join(scratch, "apps"), ...flags]);
  check(r.status === 0, `scaffold ${name} with create-app`, r.stderr);
  const dir = join(scratch, "apps", name);
  if (overlay) { rmSync(join(dir, "src"), { recursive: true, force: true }); rmSync(join(dir, "test"), { recursive: true, force: true }); cpSync(overlay, dir, { recursive: true }); }
  // This workspace links the repo's sdk and kit from outside its own folder, which the Vite dev server refuses to read
  // for DOM tests unless told otherwise. Only the scratch copy gets this config; the example itself is unchanged.
  if (existsSync(join(dir, "vite.config.ts"))) {
    writeFileSync(join(dir, "vitest.config.ts"), `import { defineConfig, mergeConfig } from "vite";
import base from "./vite.config";

export default defineConfig(async (env) => mergeConfig(typeof base === "function" ? await (base as any)(env) : (base as any), { server: { fs: { strict: false } } }));
`);
  }
  cpSync(donor, join(dir, "node_modules"), { recursive: true, verbatimSymlinks: true });
  rmSync(join(dir, "node_modules/.vite"), { recursive: true, force: true });
  rmSync(join(dir, "node_modules/.vite-temp"), { recursive: true, force: true });
  return dir;
}
function buildApp(name, dir) {
  const bin = (b) => join(dir, "node_modules/.bin", b);
  let r = sh(bin("vitest"), ["run"], { cwd: dir });
  check(r.status === 0, `${name}: vitest`, r.stdout.slice(-600) + r.stderr.slice(-300));
  r = sh(bin("tsc"), ["-p", "tsconfig.json", "--noEmit"], { cwd: dir });
  check(r.status === 0, `${name}: typecheck`, r.stdout.slice(-900));
  r = sh(bin("vite"), ["build"], { cwd: dir });
  check(r.status === 0 && existsSync(join(dir, "dist/manifest.json")), `${name}: vite build`, r.stderr.slice(-600) + r.stdout.slice(-300));
  r = sh("node", [join(scratch, "tools/pack-apps.mjs"), "--apps", name, "--quiet"], { cwd: scratch });
  check(r.status === 0, `${name}: pack`, r.stderr);
}

const apps = [
  ["hello", "dev.acme.hello", "Hello", null],
  ["water", "dev.acme.water", "Water", join(here, "water")],
  ["cap-tour", "dev.acme.cap-tour", "Capability Tour", join(here, "cap-tour")],
  ["books", "dev.acme.books", "Books", null, "--start", "list"], // the template as it is written, with no edits
  ["hello-panel", "dev.acme.hello-panel", "Hello Panel", join(here, "hello-panel")],
];
for (const [name, id, title, overlay, ...flags] of apps) buildApp(name, scaffold(name, id, title, overlay, ...flags));

// ---------------------------------------------------------------- a real host
rmSync(profile, { recursive: true, force: true });
rmSync(wsFolder, { recursive: true, force: true });
mkdirSync(wsFolder, { recursive: true });
const port = await freePort();
const host = spawn(MINI, ["serve", "--port", String(port), "--profile", profile, "--dev"], { env: { ...process.env, RUST_LOG: "warn" }, stdio: ["ignore", "pipe", "pipe"] });
let hostLog = "";
host.stdout.on("data", (d) => (hostLog += d)); host.stderr.on("data", (d) => (hostLog += d));
for (let i = 0; i < 60 && !existsSync(join(profile, "runtime.json")); i++) await sleep(100);
await sleep(300);
check(existsSync(join(profile, "runtime.json")), "mini serve started and wrote runtime.json", hostLog);
const rt = JSON.parse(readFileSync(join(profile, "runtime.json"), "utf8"));
const base = `http://127.0.0.1:${rt.port}`;
const api = async (method, path, body, token = rt.shellToken) => {
  const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, json, text };
};
const mini = (...args) => sh(MINI, [...args, "--profile", profile]);
const call = (action, input) => { const r = mini("call", action, JSON.stringify(input ?? {})); let out = null; try { out = JSON.parse(r.stdout); } catch { /* plain text */ } return { ok: r.status === 0, out, text: (r.stdout + r.stderr).trim() }; };

try {
  const ws = await api("POST", "/api/v1/local/workspaces", { name: "Docs", folder: wsFolder });
  await api("PUT", "/api/v1/contexts/active", { workspace: ws.json.id });

  for (const [name, id] of apps) {
    const r = mini("app", "install", join(scratch, "packages", ".local", `${id}.minipkg`), "--yes");
    check(r.status === 0 && /Installed/.test(r.stdout), `${name}: mini app install`, r.stdout + r.stderr);
  }

  // ---- the app `--start list` writes
  const added = call("books.add.v1", { title: "The Dispossessed", note: "Ursula K. Le Guin" });
  check(added.ok && added.out.item.title === "The Dispossessed", "books.add.v1 adds", added.text);
  check(call("books.list.v1", { query: "le guin" }).out?.items?.length === 1, "books.list.v1 finds by the note");
  check(call("books.widget.v1").out?.value === 1 && call("books.find.v1").out?.items?.[0]?.title === "The Dispossessed", "books: the widget and the launcher screen show it");
  const taken = call("books.remove.v1", { id: added.out?.item?.id });
  check(taken.ok && call("books.list.v1").out?.total === 0, "books.remove.v1 deletes", taken.text);
  check(call("books.restore.v1", { item: taken.out?.item }).ok && call("books.list.v1").out?.total === 1, "books.restore.v1 puts it back");
  check(/Give the item a title/.test(call("books.add.v1", { title: " " }).text), "books: a missing title is said in words");

  // ---- Quickstart app
  let r = call("hello.greet.v1", { name: "Ada" });
  check(r.ok && r.out.message === "Hello, Ada!" && r.out.count === 1, "hello.greet.v1 greets and counts", r.text);
  r = call("hello.greet.v1", { name: "Bob" });
  check(r.ok && r.out.count === 2, "hello.greet.v1 counts across calls (storage.kv persists)", r.text);
  r = call("hello.greet.v1", { name: "" });
  check(!r.ok && /required/.test(r.text), "hello.greet.v1 rejects an empty name with a plain message", r.text);

  // ---- Water: actions and widget data
  r = call("water.log.v1", { ml: 250 });
  check(r.ok && r.out.todayMl === 250 && r.out.goalMl === 2000, "water.log.v1 logs 250 ml", r.text);
  r = call("water.log.v1", { ml: 500 });
  check(r.ok && r.out.todayMl === 750, "water.log.v1 adds up", r.text);
  r = call("water.log.v1", { ml: 0 });
  check(!r.ok, "water.log.v1 refuses 0 ml", r.text);
  r = call("water.widget.today.v1", {});
  check(r.ok && r.out.kind === "metric" && r.out.value === 750 && r.out.unit === "ml" && /to go/.test(r.out.caption), "water.widget.today.v1 returns a metric", r.text);
  r = call("water.widget.week.v1", { days: 5 });
  check(r.ok && r.out.kind === "chart" && r.out.series[0].points.length === 5 && r.out.series[0].points[4][1] === 750, "water.widget.week.v1 returns a 5-bar chart", r.text);
  // ---- Settings: validated by the host, read by workers as ctx.settings
  let st = await api("PUT", "/api/v1/apps/dev.acme.water/settings", { goalMl: 3000 });
  check(st.status === 200, "settings: PUT a valid value", st.text);
  r = call("water.today.v1", {});
  check(r.ok && r.out.goalMl === 3000, "settings: the worker reads the new goal as ctx.settings", r.text);
  st = await api("PUT", "/api/v1/apps/dev.acme.water/settings", { goalMl: "lots" });
  check(st.status >= 400 && /invalid_input/.test(st.text), "settings: a value of the wrong type is refused", st.text);
  st = await api("PUT", "/api/v1/apps/dev.acme.water/settings", { nope: 1 });
  check(st.status >= 400 && /invalid_input/.test(st.text), "settings: an undeclared key is refused", st.text);
  console.log("info  settings errors: " + st.text.replace(/\s+/g, " ").slice(0, 160));
  await api("PUT", "/api/v1/apps/dev.acme.water/settings", { goalMl: 2000 });
  const installed = await api("GET", "/api/v1/apps");
  const water = installed.json.find((a) => a.id === "dev.acme.water");
  console.log(`info  host keeps manifest.widgets: ${Array.isArray(water?.manifest?.widgets) ? "yes" : "no (the typed Manifest drops it; docs/CHANGE_REQUESTS.md DOC1)"}`);
  const widgets = await api("GET", "/api/v1/widgets?context=current");
  console.log(`info  GET /api/v1/widgets -> ${widgets.status}${widgets.status === 200 ? " (" + (widgets.json?.widgets?.length ?? widgets.json?.length ?? "?") + " widgets)" : " (not in this build yet)"}`);

  // ---- Capability tour
  r = call("captour.kv.v1"); check(r.ok && r.out.count === 1, "storage.kv: captour.kv.v1", r.text);
  r = call("captour.fs.v1", { text: "hello" }); check(r.ok && r.out.content === "hello" && r.out.entries.includes("captour.txt") && readFileSync(join(wsFolder, "captour.txt"), "utf8") === "hello", "host.fs: wrote and read captour.txt in the workspace folder", r.text);
  r = call("captour.process.v1", { word: "hi" }); check(r.ok && r.out.stdout === "hi" && r.out.code === 0, "host.process: echo", r.text);
  r = call("captour.fetch.v1", { url: `${base}/apps/dev.acme.cap-tour/0.1.0/manifest.json` }); check(r.ok && r.out.status === 200, "net.fetch: GET on an allowed host", r.text);
  r = call("captour.fetch.v1", { url: "https://example.com/" }); check(!r.ok && /not one of the hosts|forbidden/i.test(r.text), "net.fetch: a host outside the manifest is refused", r.text);
  r = call("captour.model.v1", { question: "hi" }); check(!r.ok && /Settings/.test(r.text) && /not_found/.test(r.text), "model: with no provider the error says where to set one up", r.text);
  r = call("captour.notify.v1", { text: "hi" }); check(r.ok && r.out.shown === true, "notify: toast and badge", r.text);
  r = call("captour.sidebar.v1", { title: "Tour" }); check(r.ok && r.out.ids[0] === "tour-1", "shell.sidebar: set then list", r.text);
  r = call("captour.invoke.v1"); check(r.ok && r.out.count === 2, "actions.invoke: ctx.invoke runs another action and returns its output", r.text);
  r = call("captour.title.v1", { title: "x" }); check(!r.ok && /timeout/.test(r.text) && /Is its view open/.test(r.text), "handler ui: with no shell window at all the call times out after 30 s and asks if the view is open", r.text);
  // schedule is for the app itself: the view calls it with the app token (this is the request mini.cap sends)
  // ---- Status item (notify/status)
  {
    const tk = (await api("POST", "/api/v1/apps/dev.acme.cap-tour/token", {})).json.token;
    let ss = await api("POST", "/api/v1/cap/notify/status", { icon: "download", text: "2", tooltip: "2 downloads running", progress: 0.4, menu: [{ id: "cancel", label: "Cancel all" }] }, tk);
    check(ss.status === 200, "notify/status: set a status item", ss.text);
    ss = await api("POST", "/api/v1/cap/notify/status", { clear: true }, tk);
    check(ss.status === 200, "notify/status: clear it", ss.text);
  }
  // ---- Intents (receiving) and the widget list
  let it = await api("GET", "/api/v1/intents?intent=create.note&context=current");
  const handler = it.json?.handlers?.find((h) => h.appId === "dev.acme.cap-tour" || String(h.id).startsWith("dev.acme.cap-tour/"));
  check(it.status === 200 && !!handler, "intents: the handler is listed for create.note", it.text.slice(0, 300));
  if (handler) {
    it = await api("POST", "/api/v1/intents/deliver", { from: "dev.acme.water", intent: "create.note", data: { text: "Remember the milk", title: "Shopping" }, handler: handler.id });
    check(it.status === 200 && it.json?.ok === true && it.json?.output?.saved === true && it.json?.output?.length === 17, "intents: delivery runs the action with the data as its input", it.text.slice(0, 300));
    it = await api("POST", "/api/v1/intents/deliver", { from: "dev.acme.water", intent: "create.note", data: {}, handler: handler.id });
    check(it.status >= 400 && /needs text/.test(it.text), "intents: data that does not fit the standard shape is refused", it.text.slice(0, 300));
  }
  const wl = await api("GET", "/api/v1/widgets?context=current");
  check(wl.status === 200 && JSON.stringify(wl.json).includes("water.widget.today.v1"), "widgets: the host lists the app's widgets", wl.text.slice(0, 300));
  const tok = (await api("POST", "/api/v1/apps/dev.acme.cap-tour/token", {})).json.token;
  let s = await api("POST", "/api/v1/cap/schedule/set", { id: "tour", action: "captour.kv.v1", every: "15m", label: "Count every 15 minutes" }, tok);
  check(s.status === 200 && s.json.schedule.describe === "Every 15 minutes", "schedule: set with the app token", s.text);
  s = await api("POST", "/api/v1/cap/schedule/remove", { id: "tour" }, tok);
  check(s.json?.removed === true, "schedule: remove", s.text);
  s = await api("POST", "/api/v1/cap/schedule/set", { id: "x", action: "captour.kv.v1", every: "15m" });
  check(s.status === 403, "schedule: the person's own token is refused (only the app itself may schedule)", s.text);
  // an undeclared capability
  s = await api("POST", "/api/v1/cap/vault/list", {}, tok);
  check(s.status === 403 && s.json?.error?.code === "capability_not_declared", "an undeclared capability is capability_not_declared", s.text);

  // ---- Hello Panel: the host runs the helper with the arguments the pane uses, and the authenticated proxy reaches it
  const script = /HELPER_SCRIPT = `([\s\S]*?)`\.trim\(\)/.exec(readFileSync(join(here, "hello-panel/src/helperScript.ts"), "utf8"))?.[1]?.trim();
  check(Boolean(script), "hello-panel: the helper script can be read from the example");
  const panelTok = (await api("POST", "/api/v1/apps/dev.acme.hello-panel/token", {})).json?.token;
  let svc = await api("POST", "/api/v1/cap/host.service/start", { id: "hello", command: "node", args: ["-e", script, `\${port}`], readyTimeoutMs: 10000 }, panelTok);
  const proxy = svc.json?.service?.proxy;
  check(svc.status === 200 && typeof svc.json?.service?.port === "number" && proxy === "/api/v1/service/dev.acme.hello-panel/hello", "hello-panel: host.service start takes -e args, fills the port placeholder and returns the proxy path", svc.text);
  if (proxy) {
    const asked = await api("GET", proxy, undefined, panelTok);
    check(asked.status === 200 && asked.json?.greeting === "Hello from a helper program", "hello-panel: the proxy returns the helper's JSON", asked.text);
    const other = await api("GET", proxy, undefined, tok);
    check(other.status >= 400, "hello-panel: another app's token is refused by the proxy", other.text.slice(0, 300));
    svc = await api("POST", "/api/v1/cap/host.service/stop", { id: "hello" }, panelTok);
    check(svc.status === 200 && svc.json?.stopped === true, "hello-panel: host.service stop", svc.text);
  }
} finally {
  host.kill("SIGTERM");
  await sleep(300);
  if (!process.env.KEEP) { rmSync(profile, { recursive: true, force: true }); rmSync(wsFolder, { recursive: true, force: true }); }
}
console.log(failures ? `\n${failures} failed` : "\nall examples verified");
process.exit(failures ? 1 : 0);
