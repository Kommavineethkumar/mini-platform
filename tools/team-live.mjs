#!/usr/bin/env node
// A team that stays up while you try things: a local Portal, a Mini for each person, and Mini's real shell in Chromium for each of
// them, with Mini's own apps and apps made in Builder installed. Start it once, then send it as many short scripts as you like;
// the people, their windows and what they made stay between them.
//
//   pnpm build && cargo build -p mini --no-default-features
//   CHROME=/path/to/chromium node tools/team-live.mjs up                         about 10 seconds; it runs on after this returns
//   node tools/team-live.mjs run /tmp/try.mjs                                    runs the script's default export, prints what it says
//   node tools/team-live.mjs shot Ben /tmp/ben.png                               what Ben's window shows now
//   node tools/team-live.mjs down
//
//   --people Asha:org-admin,Ben,Priya,Vic:viewer,Gil:guest    who is in it (these when left out); the first one is the admin
//   --people Asha:org-admin@Asia/Kolkata,Tom@Europe/London    where their computers are: each sees the times of that zone
//   --apps notes,schedule,teamboard                           Mini's own apps for everyone (a usual set when left out)
//   --made desk,equipment                                     ready-made apps of Builder for everyone, as `local.live<id>` (none when left out)
//   --made-html board.html,parts.html                         apps from pages you wrote, as `local.live<file name>`: the page's title is their name
//   --made-files a.minipkg,b.minipkg                          packages made elsewhere, for everyone
//   --shelf tools/fixtures/thirty-made-apps.json              made apps their makers share with the workspace, that nobody has added yet:
//                                                             [{ "id", "ready": a ready-made app, "name", "about", "by": one of the people, "people": only for these }]
//   --project Launch                                          work in a project of that name instead of the whole workspace
//   --size 1280x820                                           the windows
//   --stay                                                    do not return: the team ends with this command
//   --at FILE                                                 where the running team is written down, for more than one at a time
//
// A script: export default async ({ who, until, must, check, print, t }) => { … }
//   const ben = who("Ben");  await ben.open("dev.mini.teamboard");  await ben.app("dev.mini.teamboard").getByText("Order paper").click();
//   await ben.offline();     … their Mini loses the Portal, and `await ben.online()` brings it back
//   `ben.page` is Playwright's; `ben.call(method, path, body)` is their Mini's own API, as the shell calls it
//   await check("both see it", async () => { … });   counts, and keeps a picture of every window when it fails
//   Errors of the pages since the last script are printed after it.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const USUAL = ["notes", "teamboard", "schedule", "canvas", "tables", "checkin", "files", "builder"];
const ROLES = ["org-admin", "admin", "member", "viewer", "guest"];
/** The words a person sees there: what is hidden is left out. With what Mini's own notes in a made app say: they stand in a shadow root, which `innerText` leaves out. */
const words = async (place, options = { timeout: 8000 }) => `${await place.locator("body").innerText(options)}${await place.locator("[data-mini-saves] section").allInnerTexts().then((all) => all.map((x) => `\n${x}`).join(""))}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Packages of Builder's ready-made apps, and of pages in files, made by Builder's own code, one file for each. */
export async function madePackages(ids, dir, pages = [], shelf = []) {
  const vite = await import(createRequire(join(ROOT, "apps/builder/package.json")).resolve("vite").replace(/index\.cjs$/, "dist/node/index.js"));
  const server = await vite.createServer({ configFile: false, root: join(ROOT, "apps/builder"), logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
  try {
    const [{ installPackage }, { withApp }, { draftOf }, { makeReady, READY }] = await Promise.all(["package", "app/history", "blueprints", "ready/index"].map((m) => server.ssrLoadModule(`/src/core/${m}.ts`)));
    const made = [], not = [...ids, ...shelf.map((x) => x.ready)].filter((id) => !READY.some((r) => r.id === id));
    if (not.length) throw new Error(`No ready-made app is called ${not.join(" or ")}. There are: ${READY.map((r) => r.id).join(", ")}.`);
    const page = (path) => { const html = readFileSync(resolve(path), "utf8"), name = /<title>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() || basename(path, ".html"); return { html, header: { name, description: `${name}.`, icon: "grid", permissions: [] } }; };
    const named = async (x) => { const r = await makeReady(x.ready); return { ...r, header: { ...r.header, name: x.name, description: x.about ?? r.header.description } }; };
    const all = [...ids.map((id) => ({ id, read: () => makeReady(id) })), ...shelf.map((x) => ({ id: x.id, app: `local.${x.id}-${createHash("sha256").update(x.id).digest("hex").slice(0, 6)}`, read: () => named(x) })), ...pages.map((path) => ({ id: basename(path, ".html").toLowerCase().replace(/[^a-z0-9]/g, ""), read: () => page(path) }))];
    for (const { id, app = `local.live${id}`, read } of all) {
      const { html, header } = await read();
      const file = join(dir, `${app}.minipkg`);
      // The key stays the same, so that what the team shared is still there in the app that is made and installed again.
      writeFileSync(file, installPackage({ ...withApp({ ...draftOf("focus"), id: app, name: header.name }, { html, header, turns: [], head: -1, snapshots: {} }), teamKey: `live${id}`.slice(0, 16) }));
      made.push({ id: app, name: header.name, file });
    }
    return made;
  } finally { await server.close(); }
}

async function up(o) {
  const people = o.people.split(",").map((p) => { const [who, zone] = p.split("@"), [name, role = "member"] = who.split(":"); if (!ROLES.includes(role)) throw new Error(`${name}: a role is one of ${ROLES.join(", ")}.`); return { name, ...(role === "member" ? {} : { role }), ...(zone ? { zone } : {}) }; });
  process.env.MINI_E2E_BINARY ??= join(ROOT, "target/debug/mini");
  if (!existsSync(process.env.MINI_E2E_BINARY)) throw new Error("There is no mini here yet: pnpm build && cargo build -p mini --no-default-features");
  const tmp = mkdtempSync(join(tmpdir(), "mini-team-live-")), { loadTs } = await import("./team-window.mjs"), { chromePath } = await import("./chrome-path.mjs"), { chromium } = await import("playwright-core");
  const { team, until } = await loadTs("tools/e2e/two-people.ts");
  const apps = o.apps.split(",").filter(Boolean).map((a) => (a.includes(".") ? a : `dev.mini.${a}`));
  // First what can be refused for a wrong word, so that nothing is left running behind it.
  const list = (x) => (x ?? "").split(",").filter(Boolean), made = o.made || o["made-html"] ? await madePackages(list(o.made), tmp, list(o["made-html"])) : [];
  const shelf = o.shelf ? JSON.parse(readFileSync(resolve(o.shelf), "utf8")) : [], strangers = shelf.flatMap((x) => [x.by, ...(x.people ?? [])]).filter((n) => !people.some((p) => p.name === n));
  if (strangers.length) throw new Error(`Nobody here is called ${strangers.join(" or ")}.`);
  const shared = shelf.length ? (await madePackages([], tmp, [], shelf)).map((m, i) => ({ ...m, ...shelf[i], id: m.id })) : [];
  const browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox", "--no-proxy-server"] });
  const t = await team({ people, apps, ...(o.project ? { project: o.project } : {}) }).catch(async (e) => { await browser.close(); throw e; });
  for (const file of (o["made-files"] ?? "").split(",").filter(Boolean)) made.push({ file: resolve(file) });
  // As Builder's "Share" does it: each by its maker, for the workspace or for chosen people.
  for (const m of shared) {
    const by = t.of(m.by), who = m.people?.map((n) => t.of(n).id);
    await by.call("POST", "/packages/publish", { path: m.file, account: by.account, scope: { kind: "workspace", id: by.context.workspace }, ...(who ? { people: who } : {}) });
  }
  const [width, height] = o.size.split("x").map(Number);
  const says = [];

  /** Adds a package from a file for one person, the way the shell's own install window does. */
  const install = async (p, file) => {
    const r = await p.call("POST", "/apps/install", { source: { kind: "file", path: resolve(file) } });
    if (r.status === "review") await p.call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
    return r.review?.appId ?? r.app?.id;
  };
  const live = async (p) => {
    await p.call("PUT", "/settings", { onboarding: { done: true } });
    for (const m of made) await install(p, m.file);
    const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true, ...(people.find((x) => x.name === p.name)?.zone ? { timezoneId: people.find((x) => x.name === p.name).zone } : {}) });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => says.push(`${p.name}: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error") says.push(`${p.name} (console): ${m.text().slice(0, 300)}`); });
    await page.goto(`${p.url}/`);
    const frame = (id) => page.frames().filter((f) => f !== page.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${id}/`)).at(-1);
    return {
      ...p, page, install: (file) => install(p, file),
      /** The app's page, once it is open. */
      app: (id) => { const f = frame(id); if (!f) throw new Error(`${p.name} does not have ${id} open.`); return f; },
      /** Opens an app's view as another app would, and answers its page. */
      open: async (id, params, viewId = "main") => {
        const ask = () => p.call("POST", "/views/open", { appId: id, viewId, ...(params ? { params } : {}) });
        await ask();
        // A window that has only just come up is not listening yet: asked once more.
        await until("", () => frame(id), 4000).catch(ask);
        return until(`${p.name}'s ${id}`, async () => { const f = frame(id); return f && (await words(f)).trim() ? f : undefined; }, 20000);
      },
      /** What the window, or an app's page, says now. */
      words: async (id) => (await words(id ? frame(id) : page)).replace(/\n{2,}/g, "\n"),
      shot: async (file) => { await sleep(300); await page.screenshot({ path: resolve(file) }); },
    };
  };
  const all = await Promise.all(t.people.map(live)).catch(async (e) => { await browser.close(); await t.end(); throw e; });
  const who = (name) => { const p = all.find((x) => x.name === name); if (!p) throw new Error(`Nobody here is called ${name}.`); return p; };

  const run = async (file, print) => {
    let failed = 0;
    says.length = 0;
    const shots = join(tmpdir(), "mini-team-live"), must = (ok, message) => { if (!ok) throw new Error(message); };
    mkdirSync(shots, { recursive: true });
    const check = async (name, fn) => {
      const at = Date.now();
      try { await fn(); print(`ok   ${name} (${Date.now() - at} ms)`); } catch (e) {
        failed++;
        print(`FAIL ${name}: ${e.message.split("\n").slice(0, 6).join("\n     ")}`);
        for (const p of all) await p.shot(join(shots, `failed-${failed}-${p.name}.png`)).catch(() => {});
      }
    };
    try {
      const script = await import(`${pathToFileURL(resolve(file)).href}?at=${Date.now()}`);
      await script.default({ t, people: all, who, until, must, check, sleep, made, shared, print, join: async (person) => { const p = await live(await t.join(person)); all.push(p); return p; } });
    } catch (e) { failed++; print(`FAIL ${e.stack}`); }
    for (const line of new Set(says)) print(`page error: ${line}`);
    print(failed ? `${failed} failed · pictures in ${shots}` : "done");
  };
  const end = async () => { rmSync(o.at, { force: true }); server.close(); server.closeAllConnections(); await browser.close(); await t.end(); rmSync(tmp, { recursive: true, force: true }); process.exit(0); };
  const server = createServer((q, s) => {
    let body = "";
    q.on("data", (d) => { body += d; });
    q.on("end", async () => {
      const print = (...words) => s.write(`${words.map((w) => (typeof w === "string" ? w : JSON.stringify(w, null, 1))).join(" ")}\n`);
      try {
        const { run: file, shot, to, down } = JSON.parse(body);
        if (down) { s.end("The team is gone.\n"); return void end(); }
        if (shot) { await who(shot).shot(to); print(`Saved ${to}`); } else await run(file, print);
      } catch (e) { print(`FAIL ${e.message}`); }
      s.end();
    });
  });
  server.listen(join(tmp, "live.sock"), () => {
    mkdirSync(dirname(o.at), { recursive: true });
    writeFileSync(o.at, JSON.stringify({ socket: join(tmp, "live.sock"), pid: process.pid }));
    console.log(`The team is up: ${all.map((p) => `${p.name} ${p.url}`).join(", ")}.${made.length ? ` Made apps: ${made.map((m) => `${m.name ?? ""} (${m.id ?? m.file})`).join(", ")}.` : ""}`);
  });
  process.on("SIGINT", () => void end());
  process.on("SIGTERM", () => void end());
}

/** Starts this command again, on its own, and returns once the team is up or it has ended. */
async function upBehind(at) {
  const log = join(dirname(at), "team-live.log");
  mkdirSync(dirname(at), { recursive: true });
  const to = openSync(log, "w"), p = spawn(process.execPath, [...process.argv.slice(1), "--stay"], { detached: true, stdio: ["ignore", to, to] }), said = () => readFileSync(log, "utf8").trim();
  while (p.exitCode === null && !said().includes("The team is up:")) await sleep(200);
  console[p.exitCode === null ? "log" : "error"](said());
  process.exit(p.exitCode ?? 0);
}

/** Sends one thing to the running team and prints its answer as it comes. */
function send(at, what) {
  let socketPath;
  try { ({ socket: socketPath } = JSON.parse(readFileSync(at, "utf8"))); } catch { console.error("No team is up. Start one with: node tools/team-live.mjs up"); process.exit(2); }
  let said = "";
  const q = request({ socketPath, method: "POST", path: "/" }, (r) => { r.setEncoding("utf8"); r.on("data", (d) => { said += d; process.stdout.write(d); }); r.on("end", () => process.exit(/^(FAIL|\d+ failed)/m.test(said) ? 1 : 0)); });
  q.on("error", (e) => { console.error(`The team does not answer: ${e.message}`); process.exit(2); });
  q.end(JSON.stringify(what));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals: [what, ...rest] } = parseArgs({ allowPositionals: true, options: {
    people: { type: "string", default: "Asha:org-admin,Ben,Priya,Vic:viewer,Gil:guest" }, apps: { type: "string", default: USUAL.join(",") }, made: { type: "string" }, "made-html": { type: "string" }, "made-files": { type: "string" }, shelf: { type: "string" },
    stay: { type: "boolean" }, project: { type: "string" }, size: { type: "string", default: "1280x820" }, at: { type: "string", default: join(ROOT, "target/team-live.json") },
  } });
  if (what === "up" && !values.stay) await upBehind(values.at);
  else if (what === "up") await up(values).catch((e) => { console.error(e.message); process.exit(1); });
  else if (what === "run" && rest[0]) send(values.at, { run: resolve(rest[0]) });
  else if (what === "shot" && rest[1]) send(values.at, { shot: rest[0], to: resolve(rest[1]) });
  else if (what === "down") send(values.at, { down: true });
  else { console.error("node tools/team-live.mjs up | run FILE | shot PERSON FILE | down   (the top of the file says more)"); process.exit(2); }
}
