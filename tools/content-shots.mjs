#!/usr/bin/env node
// Screenshots of the shell under awkward content and in its non-happy states (empty, loading, error), per theme pack,
// scheme and width, with one contact sheet per scene so a person can look at all ten themes at once.
//
//   node tools/content-shots.mjs --rt <profile>/runtime.json --out <dir> [--pack night,tint] [--scheme light,dark]
//        [--size 1440,700,390] [--scene '^palette'] [--home awkward|empty] [--engine webkit|chromium] [--list] [--sheets-only] [--embedded-kit] [--jobs 3]
//
// The host is one you started for this and filled with tools/seed-awkward-home.mjs, or a brand-new one left empty
// (then pass --home empty: the scenes that need seeded content are left out and the empty-home scenes are added). Loading and error states are made by delaying or failing the host's answers in the
// browser (Playwright routing); nothing destructive is sent. Besides the PNGs it writes findings.json: text cut without an
// ellipsis, sideways scrolling, truncated names with no tooltip, rows of unequal height (tools/ui-audit.mjs, plus the
// checks below).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser, newContext, readRuntime } from "./visual-gate/lib/launch.mjs";
import { audit } from "./ui-audit.mjs";
import { LONG_TOAST, NAMES, WORD80, packSynthetic } from "./seed-awkward-home.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const M = JSON.parse(fs.readFileSync(path.join(HERE, "visual-gate/manifest.json"), "utf8"));
const args = {};
for (let i = 2; i < process.argv.length; i++) { const a = process.argv[i]; if (a.startsWith("--")) { const k = a.slice(2); const nx = process.argv[i + 1]; if (!nx || nx.startsWith("--")) args[k] = true; else { args[k] = nx; i++; } } }
const list = (v, d) => (typeof v === "string" ? v.split(",") : d);
const PACKS = list(args.pack, M.packs), SCHEMES = list(args.scheme, ["light", "dark"]), WIDTHS = list(args.size, ["1440", "700", "390"]).map(Number);
const HEIGHT = { 1440: 900, 1000: 700, 700: 800, 390: 800 };
const OUT = path.resolve(args.out || "tmp/content-shots");
const sceneRe = args.scene ? new RegExp(args.scene) : null;
const engine = args.engine || "webkit";
const HOME = args.home === "empty" ? "empty" : "awkward";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- the kit stylesheet
// The host serves the kit's base CSS from its binary (crates/mini-host/src/assets.rs, `include_str!`), so an edit to
// ui/kit/src/*.css shows only after `cargo build`. Unless --embedded-kit is given, the pages get the files on disk
// instead, joined the way the host joins them, so a kit change can be looked at without rebuilding the host.
export function kitCssFromDisk() {
  return ["tokens", "tactile", "keyboard", "flow", "linux"].map((n) => fs.readFileSync(path.join(HERE, `../ui/kit/src/${n}.css`), "utf8")).join("\n").replaceAll('url("./fonts/', 'url("/shared/v1/fonts/');
}
export async function serveKitFromDisk(ctx) {
  const body = kitCssFromDisk();
  await ctx.route("**/shared/v1/kit.css", (r) => r.fulfill({ status: 200, contentType: "text/css; charset=utf-8", headers: { "access-control-allow-origin": "*" }, body }));
}

// ---------------------------------------------------------------- driving
const shellDo = (page, payload) => page.evaluate((p) => window.__MINI_SHELL__?.paletteDispatch?.(p) ?? false, payload);
const command = (page, name) => page.evaluate((n) => window.__MINI_SHELL__?.command?.(n) ?? false, name);
const route = async (page, r, wait = 1100) => { await shellDo(page, { kind: "route", route: r }); await page.waitForTimeout(wait); };
const view = async (page, appId, wait = 1500) => { await shellDo(page, { kind: "view", appId }); await page.waitForTimeout(wait); };
const pressEscape = async (page, n = 2) => { for (let i = 0; i < n; i++) { await page.keyboard.press("Escape").catch(() => {}); await page.waitForTimeout(80); } };
const park = (page) => page.mouse.move(-10, 450).catch(() => {});
const reload = async (page, wait = 1500) => { await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForFunction(() => !!window.__MINI_SHELL__?.paletteDispatch, null, { timeout: 20000 }).catch(() => {}); await page.waitForTimeout(wait); };

/** Fail or delay the host's answers for paths matching `re` until the returned function is called. */
async function hostFault(page, re, { status = 500, delay = 0, offline = false } = {}) {
  const handler = async (r) => {
    const u = new URL(r.request().url());
    if (!re.test(u.pathname + u.search)) return r.fallback();
    if (delay) await sleep(delay);
    // A request the page gave up on while it was being delayed has no route left to answer.
    if (offline) return r.abort("internetdisconnected").catch(() => {});
    if (status) return r.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: { code: "internal", message: "The host could not answer (a fault injected by tools/content-shots.mjs)." } }) }).catch(() => {});
    return r.fallback();
  };
  await page.route("**/api/v1/**", handler);
  return () => page.unroute("**/api/v1/**", handler);
}

// ---------------------------------------------------------------- extra checks (in page)
/** Names cut with an ellipsis that carry no tooltip of their own or on an ancestor control, and scroll boxes whose last row is cut. */
function contentChecks() {
  const out = [];
  // biome-ignore lint/performance/useDomNodeTextContent: the signature quotes the rendered text a reader sees, which innerText gives and textContent does not
  const sig = (el) => `${el.tagName.toLowerCase()}${typeof el.className === "string" && el.className ? `.${el.className.trim().split(/\s+/).slice(0, 2).join(".")}` : ""} "${(el.innerText || "").trim().slice(0, 40)}"`;
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return null; const s = getComputedStyle(el); return s.visibility === "hidden" || s.display === "none" ? null : r; };
  for (const el of document.querySelectorAll("body *")) {
    if (!el.firstChild || el.children.length > 2) continue;
    const s = getComputedStyle(el);
    const clamps = s.textOverflow === "ellipsis" || (s.webkitLineClamp && s.webkitLineClamp !== "none");
    if (!clamps || !vis(el)) continue;
    const cut = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2;
    if (!cut) continue;
    let tip = false;
    for (let p = el; p && p !== document.body; p = p.parentElement) if (p.getAttribute("title") || p.getAttribute("data-tip") || p.hasAttribute("data-cut-tip") || p.getAttribute("aria-describedby")) { tip = true; break; }
    if (!tip) out.push({ kind: "truncated-no-tooltip", el: sig(el) });
  }
  for (const el of document.querySelectorAll("body *")) {
    const s = getComputedStyle(el);
    if (!/(auto|scroll)/.test(s.overflowY) || el.scrollHeight <= el.clientHeight + 2 || !vis(el)) continue;
    if (el.scrollWidth > el.clientWidth + 2 && /(auto|scroll)/.test(s.overflowX)) out.push({ kind: "double-scroll", el: sig(el), detail: `${el.scrollWidth} > ${el.clientWidth}` });
  }
  const dw = document.documentElement.scrollWidth - innerWidth;
  if (dw > 1) out.push({ kind: "page-h-overflow", el: "html", detail: `${dw}px` });
  return out;
}

// ---------------------------------------------------------------- a made-up team for the inbox
const FAKE = { account: "acct_fake", org: "org_fake", ws: "acct_fake/ws_fake" };
async function fakeTeam(page) {
  const h = async (r) => {
    if (r.request().method() !== "GET") return r.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    const res = await r.fetch(); const body = await res.json();
    // The first paint reads the tree from the bootstrap bundle; later reads ask for it alone.
    const isBootstrap = new URL(r.request().url()).pathname.endsWith("/bootstrap");
    if (isBootstrap) body.contexts ??= {};
    const tree = isBootstrap ? body.contexts : body;
    tree.accounts = [{ id: FAKE.account, portalUrl: "https://portal.example", status: "connected", user: { id: "u1", email: "someone.with.a.very.long.address@a-long-company-name.example", name: NAMES.long.slice(0, 60) },
      orgs: [{ id: FAKE.org, name: NAMES.long.slice(0, 80), role: "admin", workspaces: [{ id: FAKE.ws, name: NAMES.cjk, role: "admin", projects: [{ id: "p1", name: NAMES.rtl, role: "admin" }] }] }] }];
    tree.active = { account: FAKE.account, org: FAKE.org, workspace: FAKE.ws };
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  };
  await page.route("**/api/v1/contexts*", h); await page.route("**/api/v1/bootstrap*", h);
  return async () => { await page.unroute("**/api/v1/contexts*", h); await page.unroute("**/api/v1/bootstrap*", h); };
}
function inboxNotes(n) {
  const names = Object.values(NAMES); const now = Date.now();
  return Array.from({ length: n }, (_, i) => ({
    id: `n${i}`, body: i % 3 === 0 ? `${NAMES.long} ${WORD80}` : names[i % names.length], title: names[(i + 2) % names.length], sender: i % 4 === 0 ? NAMES.long.slice(0, 70) : names[(i + 5) % names.length].slice(0, 40),
    workspaceId: FAKE.ws, projectId: i % 2 ? "p1" : null, createdAt: now - i * 47 * 60_000, readAt: i % 3 === 2 ? now - i * 40 * 60_000 : null,
    ...(i % 3 === 0 ? { kind: "task", taskId: `t${i}`, commentId: `c${i}` } : i % 3 === 1 ? { kind: "message", conversationId: `cv${i}`, messageId: `m${i}` } : { kind: "review_requested", taskId: `t${i}` }),
  }));
}

// ---------------------------------------------------------------- scenes
// Each scene gets (page, s) where s.shot(name) saves a screenshot and runs the checks. `home` says which seed it is for.
const LONGQ = "a";
export const SCENES = [
  { id: "home", home: "awkward", run: async (_page, s) => { await s.shot(); } },
  { id: "sidebar-scrolled", home: "awkward", run: async (page, s) => {
    await page.evaluate(() => { for (const el of document.querySelectorAll("aside.sidebar *, [class*=sidebar] *")) { if (el.scrollHeight > el.clientHeight + 20 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight; } });
    await page.waitForTimeout(300); await s.shot();
  } },
  { id: "workspace-menu", home: "awkward", run: async (page, s) => {
    const btn = page.locator('button.ctx-btn:visible, [aria-label^="Switch workspace"]:visible, [aria-label^="Workspace"]:visible').first();
    if (!(await btn.count())) { if (!(await command(page, "switchWorkspace"))) return s.skip("no workspace switcher here"); } else await btn.click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(700); await s.shot(); await pressEscape(page);
  } },
  { id: "all-apps", home: "awkward", run: async (page, s) => {
    await command(page, "openApps");
    await page.waitForTimeout(900); await s.shot(); await pressEscape(page);
  } },
  { id: "palette-results", home: "awkward", run: async (page, s) => {
    await command(page, "openPalette"); await page.waitForTimeout(700); await page.keyboard.type(LONGQ, { delay: 10 }); await page.waitForTimeout(900); await s.shot();
    for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowDown"); await page.waitForTimeout(300); await s.shot("down40");
    await page.evaluate(() => { const l = document.getElementById("pal-list"); if (l) l.scrollTop = l.scrollHeight; }); await page.waitForTimeout(300); await s.shot("end");
    await pressEscape(page);
  } },
  { id: "palette-none", home: "any", run: async (page, s) => { await command(page, "openPalette"); await page.waitForTimeout(700); await page.keyboard.type("zzqqxv no such thing whatsoever", { delay: 5 }); await page.waitForTimeout(900); await s.shot(); await pressEscape(page); } },
  { id: "palette-empty", home: "any", run: async (page, s) => { await command(page, "openPalette"); await page.waitForTimeout(900); await s.shot(); await pressEscape(page); } },
  { id: "library", home: "any", run: async (page, s) => {
    await route(page, "library", 1500); await s.shot();
    for (const tab of ["Installed", "Updates"]) { const t = page.getByRole("tab", { name: new RegExp(`^${tab}`) }).first(); if (await t.count()) { await t.click().catch(() => {}); await page.waitForTimeout(700); await s.shot(tab.toLowerCase()); } }
  } },
  { id: "library-search-none", home: "any", run: async (page, s) => { await route(page, "library", 1300); const i = page.locator("input[placeholder*='Search']:visible").first(); if (!(await i.count())) return s.skip("no search"); await i.fill("zzqqxv nothing"); await page.waitForTimeout(700); await s.shot(); } },
  { id: "requests", home: "any", run: async (page, s) => { await route(page, "requests", 1300); await s.shot(); } },
  { id: "activity", home: "any", run: async (page, s) => { await route(page, "activity", 1300); await s.shot(); } },
  { id: "settings-workspaces", home: "any", run: async (page, s) => { await route(page, "settings/workspaces", 1200); await s.shot(); } },
  { id: "settings-running", home: "any", run: async (page, s) => { await route(page, "settings/running", 1200); await s.shot(); } },
  { id: "settings-notifications", home: "any", run: async (page, s) => { await route(page, "settings/notifications", 1200); await s.shot(); } },
  { id: "app-long-name", home: "awkward", run: async (page, s) => { await view(page, "dev.awkward.tabs", 1800); await s.shot(); } },
  { id: "app-slow", home: "awkward", run: async (page, s) => { await view(page, "dev.awkward.slow", 600); await s.shot("0s"); await page.waitForTimeout(3000); await s.shot("3s"); } },
  { id: "app-crash", home: "awkward", run: async (page, s) => { await view(page, "dev.awkward.crash", 2500); await s.shot("2s"); await page.waitForTimeout(14000); await s.shot("16s"); } },
  // An app that threw after it loaded: a quiet Reload notice over the page that still works, the error state over one that went blank.
  { id: "app-throws", home: "awkward", run: async (page, s) => { await view(page, "dev.awkward.throws", 800); await s.shot("0s"); await page.waitForTimeout(2600); await s.shot("after"); } },
  { id: "app-blank", home: "awkward", run: async (page, s) => { await view(page, "dev.awkward.blank", 800); await s.shot("0s"); await page.waitForTimeout(2600); await s.shot("after"); } },
  { id: "toasts", home: "awkward", run: async (page, s) => {
    await s.fireToasts(); await page.waitForTimeout(900); await s.shot();
    const t = page.locator(".mini-toast").first(); if (await t.count()) { await t.hover({ force: true }).catch(() => {}); await page.waitForTimeout(600); await s.shot("open"); }
    await park(page);
  } },
  // ---- loading and errors: the host's answers are delayed or failed in the browser
  { id: "load-library", home: "any", run: async (page, s) => { const off = await hostFault(page, /\/(catalog|apps|updates)\b/, { status: 0, delay: 6000 }); await route(page, "library", 900); await s.shot(); await off(); } },
  { id: "err-library", home: "any", run: async (page, s) => { const off = await hostFault(page, /\/(catalog|updates)\b/); await route(page, "library", 1500); await s.shot(); await off(); } },
  { id: "load-requests", home: "any", run: async (page, s) => { const off = await hostFault(page, /\/requests\b/, { status: 0, delay: 6000 }); await route(page, "requests", 900); await s.shot(); await off(); } },
  { id: "err-requests", home: "any", run: async (page, s) => { const off = await hostFault(page, /\/requests\b/); await route(page, "requests", 1500); await s.shot(); await off(); } },
  { id: "err-activity", home: "any", run: async (page, s) => { const off = await hostFault(page, /\/activity\b/); await route(page, "activity", 1500); await s.shot(); await off(); } },
  { id: "err-settings-save", home: "any", run: async (page, s) => {
    await route(page, "settings/general", 1200);
    const off = await hostFault(page, /\/settings\b/);
    const sw = page.locator('[role=switch]:visible').first(); if (!(await sw.count())) { await off(); return s.skip("no switch on the page"); }
    await sw.click().catch(() => {}); await page.waitForTimeout(1200); await s.shot(); await off();
  } },
  { id: "err-app-token", home: "awkward", run: async (page, s) => { const off = await hostFault(page, /\/apps\/dev\.awkward\.n-emoji\/token/); await view(page, "dev.awkward.n-emoji", 2200); await s.shot(); await off(); } },
  { id: "offline", home: "any", run: async (page, s) => { const off = await hostFault(page, /./, { offline: true }); await page.evaluate(() => window.dispatchEvent(new Event("offline"))); await route(page, "library", 2500); await s.shot(); await off(); await page.evaluate(() => window.dispatchEvent(new Event("online"))); await reload(page); } },
  // A brand-new home: what it opens on, then each Library tab with nothing in it.
  { id: "empty-home", home: "empty", run: async (page, s) => {
    await reload(page, 1500); await s.shot();
    await route(page, "library", 1500);
    for (const name of ["Installed", "Updates"]) { const tab = page.getByRole("tab", { name: new RegExp(name) }).first(); if (await tab.count()) { await tab.click().catch(() => {}); await page.waitForTimeout(800); await s.shot(name.toLowerCase()); } }
  } },
  { id: "inbox-no-team", home: "any", run: async (page, s) => { await command(page, "openInbox"); await page.waitForTimeout(800); await s.shot(); await pressEscape(page); } },
  // The inbox reads a team's notifications through the host's portal proxy. No portal runs here, so the contexts tree
  // gains one made-up team and the proxy's answers are written in the browser: many rows, none, slow, and failing.
  { id: "inbox", home: "any", reload: true, run: async (page, s) => {
    const offTeam = await fakeTeam(page);
    const notes = inboxNotes(40);
    let mode = "rows";
    const h = async (r) => { if (mode === "slow") await sleep(5000); if (mode === "fail") return r.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: { code: "portal_unreachable", message: "The portal did not answer. Check your connection, then try again." } }) }).catch(() => {}); return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ notifications: mode === "none" ? [] : notes }) }).catch(() => {}); };
    await page.route("**/api/v1/portal/acct_fake/**/notifications*", h);
    await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForFunction(() => !!window.__MINI_SHELL__?.paletteDispatch, null, { timeout: 20000 }); await page.waitForTimeout(1800);
    for (const m of ["rows", "none", "fail", "slow"]) {
      mode = m; await page.evaluate(() => window.__MINI_SHELL__.command("openInbox")); await page.waitForTimeout(m === "slow" ? 700 : 1200); await s.shot(m);
      if (m === "rows") { await page.evaluate(() => { const el = document.querySelector(".inbox")?.closest(".mini-menu") ?? document.querySelector(".inbox"); for (let p = document.querySelector(".inbox-row"); p; p = p.parentElement) if (p.scrollHeight > p.clientHeight + 20) { p.scrollTop = p.scrollHeight; break; } void el; }); await page.waitForTimeout(300); await s.shot("rows-end"); }
      await pressEscape(page); await page.waitForTimeout(250);
      if (m === "rows") await page.evaluate(() => { try { window.__MINI_SHELL__.resetInbox?.(); } catch {} });
    }
    await page.unroute("**/api/v1/portal/acct_fake/**/notifications*", h); await offTeam();
  } },
  { id: "install-review", home: "awkward", run: async (page, s) => {
    const r = await s.api("POST", "/api/v1/apps/install", { source: { kind: "bytes", base64: Buffer.from(packSynthetic({ id: `dev.awkward.rev${Date.now().toString(36)}`, name: NAMES.long, mode: "ok", n: 3, review: true })).toString("base64") }, scope: { kind: "user" } });
    if (r?.status !== "review") return s.skip(`install answered ${JSON.stringify(r).slice(0, 80)}`);
    await page.waitForTimeout(1500); await s.shot("toast");
    // The install started outside this window, so the shell offers it as a toast with a Review button.
    const t = page.locator(".mini-toast").first(); await t.hover({ force: true }).catch(() => {}); await page.waitForTimeout(400);
    const b = page.locator(".mini-toast button", { hasText: /^Review$/ }).first(); if (!(await b.count())) return s.skip("no Review toast");
    await b.click({ force: true }).catch(() => {}); await page.waitForTimeout(1200); await s.shot(); await pressEscape(page);
  } },
  { id: "request-detail", home: "awkward", run: async (page, s) => { await route(page, "requests", 1300); const row = page.locator('[class*=req] [role=option]:visible, [class*=req] li button:visible, .req-row:visible').first(); if (await row.count()) await row.click().catch(() => {}); await page.waitForTimeout(600); await s.shot(); } },
  // ---- more failures: the palette's sources, everything after the first paint, and the first paint itself
  { id: "err-palette", home: "any", run: async (page, s) => {
    const off = await hostFault(page, /^\/api\/v1\/(?!bootstrap|events)/);
    await command(page, "openPalette"); await page.waitForTimeout(500); await page.keyboard.type("a", { delay: 40 }); await page.waitForTimeout(1500); await s.shot();
    await pressEscape(page); await off();
  } },
  { id: "err-after-boot", home: "any", run: async (page, s) => {
    const off = await hostFault(page, /^\/api\/v1\/(?!bootstrap|events)/);
    await reload(page, 2500); await s.shot(); await route(page, "settings/general", 1500); await s.shot("settings");
    await off(); await reload(page);
  } },
  { id: "err-boot", home: "any", run: async (page, s) => {
    const off = await hostFault(page, /^\/api\/v1\/bootstrap/);
    await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForTimeout(3500); await s.shot();
    await off(); await reload(page);
  } },
  { id: "load-boot", home: "any", run: async (page, s) => {
    const off = await hostFault(page, /^\/api\/v1\/bootstrap/, { status: 0, delay: 5000 });
    await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForTimeout(1800); await s.shot();
    await off(); await reload(page);
  } },
  { id: "app-broken", home: "awkward", run: async (page, s) => { await view(page, "dev.awkward.broken", 3000); await s.shot(); } },
  // ---- updates: the host's list of offers is written in the browser (plain, with new permissions, failed), then one is installed slowly
  { id: "updates", home: "awkward", run: async (page, s) => {
    const policy = { value: "click", source: "person", locked: false };
    const offers = [
      { appId: "dev.awkward.tabs", name: NAMES.long, installedVersion: "1.0.0", version: "1.1.0", permissionsAdded: [], whatsNew: `Fixes a crash when a workspace name is longer than the window. ${LONG_TOAST}`, policy },
      { appId: "dev.awkward.feed", name: NAMES.word, installedVersion: "1.0.0", version: "2.0.0-beta.12+build.20261209", permissionsAdded: [{ id: "net.fetch", label: "Reach the internet", reason: NAMES.long, change: "new" }, { id: "host.fs", label: "Read and change files", reason: NAMES.path, change: "wider" }], whatsNew: null, policy },
      { appId: "dev.awkward.n-emoji", name: NAMES.emoji, installedVersion: "1.0.0", version: "1.0.1", permissionsAdded: [], whatsNew: NAMES.rtl, policy, error: { message: `The download stopped half-way: ${NAMES.path}`, at: Date.now() - 60000, version: "1.0.1" } },
      { appId: "dev.awkward.n-cjk", name: NAMES.cjk, installedVersion: "1.0.0", version: "1.0.1", permissionsAdded: [], whatsNew: NAMES.han, policy: { value: "auto-safe", source: "org", locked: true } },
    ];
    const h = (r) => new URL(r.request().url()).pathname === "/api/v1/updates" && r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ updates: offers, probation: [], checkedAt: Date.now() }) }) : r.fallback();
    await page.route("**/api/v1/updates*", h);
    await reload(page); await s.shot("home");
    await route(page, "library", 1300);
    const tab = page.getByRole("tab", { name: /Updates/ }).first(); if (await tab.count()) { await tab.click().catch(() => {}); await page.waitForTimeout(900); }
    await s.shot();
    const slow = await hostFault(page, /\/apps\/[^/]+\/update\b/, { status: 500, delay: 4000 });
    const b = page.getByRole("button", { name: /^Update\b/ }).first();
    if (await b.count()) { await b.click().catch(() => {}); await page.waitForTimeout(1200); await s.shot("installing"); await page.waitForTimeout(4200); await s.shot("failed"); }
    await slow(); await page.unroute("**/api/v1/updates*", h); await reload(page);
  } },
  // ---- the lock screen: the host's data-protection answer is rewritten to "locked"
  { id: "lock", home: "any", run: async (page, s) => {
    const h = async (r) => { const res = await r.fetch().catch(() => null); const j = res ? await res.json().catch(() => ({})) : {}; return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ keystore: { backend: "keyfile", level: "Standard", available: true }, recoveryPending: false, migration: { needed: false, unsealed: 0, running: false }, ...j, state: "locked", reason: "user_locked", hasPassphrase: true, canUsePassphrase: true, canUseRecovery: true }) }); };
    await page.route("**/api/v1/data-protection/status*", h);
    await reload(page, 2000); await s.shot();
    const f = page.locator('[data-testid=lock-screen] input:visible').first();
    if (await f.count()) { const off = await hostFault(page, /\/data-protection\/unlock/, { status: 403 }); await f.fill(`not the passphrase ${NAMES.word}`).catch(() => {}); await page.keyboard.press("Enter"); await page.waitForTimeout(1200); await s.shot("wrong"); await off(); }
    await page.unroute("**/api/v1/data-protection/status*", h); await reload(page);
  } },
  // ---- first run, from a profile and a browser that have never seen Mini: every step up to (not including) the one that installs
  { id: "onboarding", home: "empty", fresh: true, run: async (page, s) => {
    await page.waitForTimeout(800); await s.shot("1-welcome");
    const press = async (re) => { const b = page.getByRole("button", { name: re }).first(); if (!(await b.count()) || !(await b.isEnabled().catch(() => false))) return false; await b.click().catch(() => {}); await page.waitForTimeout(1100); return true; };
    if (!(await press(/^Choose each step/))) return;
    await s.shot("2-who");
    for (let i = 3; i <= 6; i++) {
      if (await page.getByText(/apps? will be installed|Installing|What do you want to do first|of \d+ apps/i).count()) break;
      if (!(await press(/^Continue/))) break;
      await s.shot(`${i}-step`);
    }
  } },
  { id: "sidebar-row-menu", home: "awkward", run: async (page, s) => { const row = page.locator(".sb-item .sb-r:visible").first(); if (!(await row.count())) return s.skip("no sidebar rows on screen"); await row.click({ button: "right" }).catch(() => {}); await page.waitForTimeout(600); await s.shot(); await pressEscape(page); } },
];

// ---------------------------------------------------------------- run
const cellName = (c) => `${c.pack}-${c.scheme}-${c.w}`;
async function runCell(browser, rt, c, scenes, findings) {
  const ls = { ...M.baseLs, "mini.themePack": JSON.stringify(c.pack), "mini.theme": c.scheme };
  const ctx = await newContext(browser, rt, { w: c.w, h: HEIGHT[c.w] ?? 800, scheme: c.scheme, ls });
  if (!args["embedded-kit"]) await serveKitFromDisk(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
  try {
    await page.goto(`${rt.base}/`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.__MINI_SHELL__?.paletteDispatch, null, { timeout: 20000 });
    await page.waitForTimeout(1500);
    // Agent-connect requests expire after ten minutes: file them again for this cell (the seed tops up to twelve).
    if (HOME === "awkward") { const { execFileSync } = await import("node:child_process"); try { execFileSync(process.execPath, [path.join(HERE, "seed-awkward-home.mjs"), "--rt", args.rt, "--only", "requests"], { stdio: "ignore" }); } catch {} await page.waitForTimeout(600); }
    for (const sc of scenes) {
      const dir = path.join(OUT, sc.id); fs.mkdirSync(dir, { recursive: true });
      let n = 0;
      // A `fresh` scene gets a browser that has never opened Mini (no "onboarded" flag), in the same theme.
      let pg = page, own = null;
      if (sc.fresh) {
        own = await newContext(browser, rt, { w: c.w, h: HEIGHT[c.w] ?? 800, scheme: c.scheme, ls: { "mini.themePack": JSON.stringify(c.pack), "mini.theme": c.scheme } });
        if (!args["embedded-kit"]) await serveKitFromDisk(own);
        pg = await own.newPage();
        await pg.goto(`${rt.base}/`, { waitUntil: "domcontentloaded" }); await pg.waitForTimeout(2500);
      }
      const s = {
        skip: (why) => { findings.push({ scene: sc.id, cell: cellName(c), kind: "skipped", detail: why }); },
        api: async (method, p, body) => { const r = await fetch(rt.base + p, { method, headers: { "content-type": "application/json", authorization: `Bearer ${rt.shellToken}` }, body: body ? JSON.stringify(body) : undefined }); return r.json().catch(() => null); },
        fireToasts: async () => { const { execFileSync } = await import("node:child_process"); execFileSync(process.execPath, [path.join(HERE, "seed-awkward-home.mjs"), "--rt", args.rt, "--toasts"], { stdio: "ignore" }); },
        shot: async (sub) => {
          const file = path.join(dir, `${cellName(c)}${sub ? `.${sub}` : ""}.png`);
          await pg.waitForTimeout(150);
          await pg.screenshot({ path: file });
          n++;
          const f1 = await audit(pg).catch(() => []);
          const f2 = await pg.evaluate(contentChecks).catch(() => []);
          for (const f of [...f1, ...f2]) if (["text-clipped", "h-overflow", "truncated-no-tooltip", "double-scroll", "page-h-overflow", "row-height"].includes(f.kind)) findings.push({ scene: sc.id, sub: sub || "", cell: cellName(c), ...f });
          // The audit moves the keyboard focus; left inside a toast it would keep the stack fanned out in every later shot.
          await pg.evaluate(() => { const a = document.activeElement; if (a instanceof HTMLElement && a.closest(".mini-toasts")) a.blur(); }).catch(() => {});
        },
      };
      try { await sc.run(pg, s); } catch (e) { findings.push({ scene: sc.id, cell: cellName(c), kind: "scene-error", detail: String(e.message).split("\n")[0].slice(0, 200) }); }
      if (own) await own.close(); else { await pressEscape(page); await park(page); }
      void n;
    }
  } finally {
    for (const e of errors) findings.push({ scene: "*", cell: cellName(c), kind: "pageerror", detail: e });
    await ctx.close();
  }
}

/** One PNG per scene and width: packs across, light above dark. */
async function sheets(browser) {
  const ctx = await browser.newContext({ viewport: { width: 2400, height: 1200 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const dir = path.join(OUT, "sheets"); fs.mkdirSync(dir, { recursive: true });
  for (const scene of fs.readdirSync(OUT).filter((d) => d !== "sheets" && fs.statSync(path.join(OUT, d)).isDirectory())) {
    const files = fs.readdirSync(path.join(OUT, scene)).filter((f) => f.endsWith(".png"));
    const subs = [...new Set(files.map((f) => f.split(".").slice(1, -1).join(".")))];
    for (const w of WIDTHS) for (const sub of subs) {
      const cells = [];
      for (const scheme of ["light", "dark"]) for (const pack of M.packs) { const f = `${pack}-${scheme}-${w}${sub ? `.${sub}` : ""}.png`; if (files.includes(f)) cells.push({ f, label: `${pack} ${scheme}` }); }
      if (!cells.length) continue;
      const cols = Math.min(5, cells.length), tw = w >= 1000 ? 470 : w >= 700 ? 380 : 230;
      const html = `<body style="margin:0;background:#888;font:11px system-ui"><div style="display:grid;grid-template-columns:repeat(${cols},${tw}px);gap:6px;padding:6px">${cells.map((c) => `<figure style="margin:0"><img src="data:image/png;base64,${fs.readFileSync(path.join(OUT, scene, c.f)).toString("base64")}" style="width:${tw}px;display:block"><figcaption style="background:#222;color:#fff;padding:1px 4px">${scene}${sub ? ` · ${sub}` : ""} · ${c.label} · ${w}</figcaption></figure>`).join("")}</div></body>`;
      await page.setContent(html, { waitUntil: "load" });
      await page.locator("body > div").screenshot({ path: path.join(dir, `${scene}${sub ? `.${sub}` : ""}-${w}.png`) });
    }
  }
  await ctx.close();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (args.list) { for (const s of SCENES) console.log(`${s.id}\t${s.home}`); process.exit(0); }
  if (!args.rt && !args["sheets-only"]) { console.error("Usage: node tools/content-shots.mjs --rt <profile>/runtime.json --out <dir> [--pack …] [--scheme …] [--size …] [--scene re]"); process.exit(2); }
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await launchBrowser(engine);
  if (!args["sheets-only"]) {
    const rt = readRuntime(args.rt);
    const scenes = SCENES.filter((s) => (s.home === "any" || s.home === HOME) && (!sceneRe || sceneRe.test(s.id)));
    const findings = [];
    const cells = []; for (const pack of PACKS) for (const scheme of SCHEMES) for (const w of WIDTHS) cells.push({ pack, scheme, w });
    const par = Number(args.jobs || 3);
    let next = 0;
    await Promise.all(Array.from({ length: par }, async () => { while (next < cells.length) { const c = cells[next++]; const t0 = Date.now(); await runCell(browser, rt, c, scenes, findings).catch((e) => findings.push({ scene: "*", cell: cellName(c), kind: "cell-error", detail: String(e.message).slice(0, 200) })); console.log(`${cellName(c)} ${((Date.now() - t0) / 1000).toFixed(0)}s`); } }));
    const fpath = path.join(OUT, `findings${args.scene ? `-${args.scene.replace(/\W+/g, "_")}` : ""}.json`);
    fs.writeFileSync(fpath, JSON.stringify(findings, null, 1));
    const by = {}; for (const f of findings) { const k = `${f.kind} | ${f.scene} | ${f.el ?? f.detail ?? ""}`; by[k] ??= new Set(); by[k].add(f.cell); }
    for (const [k, v] of Object.entries(by).sort((a, b) => b[1].size - a[1].size).slice(0, 80)) console.log(`${String(v.size).padStart(3)}  ${k.slice(0, 200)}`);
  }
  await sheets(browser);
  await browser.close();
}
