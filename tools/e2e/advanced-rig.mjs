// What the advanced-*.e2e.mjs checks share: an app from `mini app new --stack …`, built and packed with the real program, and opened in
// Mini's own window (docs/design/advanced-apps.md).
//
// No package is fetched: React is Preact's own stand-in for it and esbuild is this repository's, so the checks say nothing about npm.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { chromePath } from "../chrome-path.mjs";
import { startRealHost } from "./lib.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const at = process.argv.indexOf("--binary");
export const binary = resolve(at > 0 ? process.argv[at + 1] : process.env.MINI_E2E_BINARY ?? join(ROOT, "target/debug/mini"));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const must = (ok, why) => { if (!ok) throw new Error(typeof why === "string" ? why : JSON.stringify(why)); };
export async function until(what, fn, ms = 15_000) {
  for (const end = Date.now() + ms; ; await sleep(80)) {
    const got = await Promise.resolve().then(fn).catch(() => false);
    if (got) return got;
    if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`);
  }
}

/** A new project of `stack` in a folder of its own. `run` answers what a program printed, or throws with it. */
export function project(name, stack) {
  const parent = mkdtempSync(join(tmpdir(), "mini-advanced-")), dir = join(parent, name);
  const run = (cmd, args, cwd = dir) => {
    const r = spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: 60_000 });
    if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${(r.error?.message ?? r.stderr) || r.stdout}`.slice(0, 1500));
    return r.stdout;
  };
  run(binary, ["app", "new", name, "--stack", stack], parent);
  const from = createRequire(createRequire(join(ROOT, "ui/shell/package.json")).resolve("vite"));
  const compat = join(dirname(createRequire(join(ROOT, "ui/shell/package.json")).resolve("preact/package.json")), "compat");
  mkdirSync(join(dir, "node_modules"));
  for (const [as, real] of [["react", compat], ["react-dom", compat], ["esbuild", dirname(from.resolve("esbuild/package.json"))]]) symlinkSync(realpathSync(real), join(dir, "node_modules", as), "junction");
  const edit = (file, fn) => { const p = join(dir, file), was = readFileSync(p, "utf8"), now = fn(was); must(now !== was, `nothing changed in ${file}: the starter is not what this check expects`); writeFileSync(p, now); };
  return {
    dir, run, edit,
    /** Builds and packs it as `version`; answers the package. */
    pack: (version, dataVersion) => {
      const p = join(dir, "manifest.json"), m = JSON.parse(readFileSync(p, "utf8"));
      writeFileSync(p, JSON.stringify({ ...m, version, ...(dataVersion ? { dataVersion } : {}) }, null, 2));
      run(process.execPath, ["build.mjs"]);
      must(/is a valid app/.test(run(binary, ["app", "check", "dist"])), "mini app check says nothing");
      const out = join(parent, `${name}-${version}.minipkg`);
      run(binary, ["app", "pack", "dist", "--out", out]);
      return out;
    },
    gone: () => rmSync(parent, { recursive: true, force: true }),
  };
}

/** A Mini of its own with its window in Chrome. `name` is the app's button, `id` its id. */
export async function mini(id, name) {
  const host = await startRealHost(binary);
  const browser = await chromium.launch({ executablePath: chromePath(), args: ["--no-sandbox"] }).catch(async (e) => { await host.close(); throw e; });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(10_000);
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  const call = async (method, path, body) => {
    const r = await fetch(host.url + path, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  const app = () => page.frameLocator(`iframe[src*="/apps/${id}/"] >> visible=true`);
  return {
    host, page, call, app, problems,
    profile: () => host.workspace.replace(/workspace$/, "profile"),
    install: async (file) => {
      let r = await call("POST", "/api/v1/apps/install", { source: { kind: "file", path: file } });
      const review = r.body?.review;
      if (review) r = await call("POST", "/api/v1/apps/install/confirm", { reviewId: review.id, grants: review.capabilities.filter((c) => !c.autoGranted).map((c) => c.id) });
      must(r.status === 200, r.body);
      return review;
    },
    open: async () => {
      await page.goto(host.url);
      await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 30_000 });
      const pinned = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true });
      if (await pinned.count()) await pinned.first().click();
      else {
        await page.getByRole("button", { name: /All apps/ }).first().click();
        await page.getByRole("dialog").getByRole("button", { name, exact: true }).first().click();
      }
      await app().getByLabel("New item").waitFor();
    },
    add: async (what) => { await app().getByLabel("New item").fill(what); await app().getByRole("button", { name: "Add", exact: true }).click(); },
    /** Waits until the list shows exactly these, newest first. */
    shows: async (...names) => {
      let last;
      await until(names.join(", "), async () => { last = (await app().locator("li").allInnerTexts()).map((t) => t.trim().replace(/\s+/g, " ")); return JSON.stringify(last) === JSON.stringify(names); })
        .catch(async (e) => { throw new Error(`${e.message}; it shows ${JSON.stringify(last)} in: ${(await app().locator("body").innerText().catch(() => "no screen")).slice(0, 300)}`); });
    },
    action: async (action, input = {}) => (await call("POST", "/api/v1/actions/invoke", { action, input, waitMs: 20_000 })).body,
    back: async () => {
      const list = (await call("GET", "/api/v1/apps")).body, a = (list.apps ?? list).find((x) => x.id === id);
      const r = await call("POST", `/api/v1/apps/${id}/rollback`, { scope: a.scope, sha256: a.sha256, installedAt: a.installedAt });
      must(r.status === 200, r.body);
    },
    switchTo: async (workspace) => { const r = await call("PUT", "/api/v1/contexts/active", { workspace }); must(r.status < 300, r.body); },
    close: async () => { await browser.close().catch(() => undefined); await host.close(); },
  };
}
