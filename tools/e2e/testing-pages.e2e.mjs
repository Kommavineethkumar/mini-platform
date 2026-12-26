// Tests (dev.mini.testing) with page checks from the Browser, in Mini's own shell on the real host with the Chromium engine: an id
// from an API answer is typed on a page, what the page showed goes into the next request, and one sentence covers all of it. Not
// in gate-list.txt: it needs what labs-pagecheck.e2e.mjs needs:
//   MINI_DEV_UI=$PWD/ui/shell/dist MINI_KEYSTORE=keyfile MINI_ENGINE_NO_SANDBOX=1 CHROME=/path/to/chrome [MINI_SHOTS=dir] \
//   node tools/e2e/testing-pages.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromePath } from "../chrome-path.mjs";
import { check, done, setup, snap } from "./lib.mjs";

process.env.MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM ??= chromePath();
const BROWSER = "dev.mini.browser", CHROMIUM = "dev.mini.engine.chromium", APP = "dev.mini.testing";
const seen = [], site = { broken: false };
const html = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>body{font:16px/1.5 system-ui;max-width:420px;margin:48px auto;color:#1d2433}input,button{font:inherit;padding:9px 12px;border-radius:8px;border:1px solid #c9cfdb}</style></head><body><h1>${title}</h1>${body}</body></html>`;
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x"), json = (s, v) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(v)); }, page = (b) => { res.writeHead(200, { "content-type": "text/html" }); res.end(b); };
  seen.push(`${req.method} ${req.url}`);
  if (url.pathname === "/api/orders") return json(201, { id: "T-1041" });
  if (url.pathname.startsWith("/api/receipts/")) return url.pathname.endsWith("/R-77") ? json(200, { order: "T-1041", total: 12 }) : json(404, { error: "No such receipt" });
  if (url.pathname === "/find") return page(html("Find an order", `<form action="/order"><label for="order">Order</label> <input id="order" name="id"> <button id="go">${site.broken ? "Search" : "Look up"}</button></form>`.replace('id="go"', site.broken ? 'id="other"' : 'id="go"')));
  if (url.pathname === "/order") return page(html(`Order ${url.searchParams.get("id") ?? ""}`, `<p>Receipt <b id="receipt">${url.searchParams.get("id") === "T-1041" ? "R-77" : "none"}</b></p>`));
  res.statusCode = 404; res.end("no");
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://localhost:${server.address().port}`, host = new URL(base).host;

// The engine is the Chrome in CHROME under a pack dated today, as in labs-pagecheck.e2e.mjs, where this is explained.
const { unzipSync, zipSync, strFromU8, strToU8 } = createRequire(new URL("../../sdk/js/package.json", import.meta.url))("fflate");
const from = resolve("packages/.local"), packageDir = mkdtempSync(join(tmpdir(), "mini-testpages-"));
process.once("exit", () => rmSync(packageDir, { recursive: true, force: true }));
for (const a of [BROWSER, APP]) copyFileSync(join(from, `${a}.minipkg`), join(packageDir, `${a}.minipkg`));
const pack = unzipSync(readFileSync(join(from, `${CHROMIUM}.minipkg`))), packManifest = JSON.parse(strFromU8(pack["manifest.json"]));
packManifest.engine.minUpstream = new Date().toISOString().slice(0, 10);
pack["manifest.json"] = strToU8(JSON.stringify(packManifest));
writeFileSync(join(packageDir, `${CHROMIUM}.minipkg`), zipSync(pack));

const t = await setup({ packageDir });
const call = async (method, path, body, token = t.host.shellToken) => {
  const r = await fetch(t.host.url + path, { method, headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const x = await r.text();
  try { return JSON.parse(x); } catch { return x; }
};
const part = (role, name, id, tag) => ({ role, name, tag, locators: [{ by: "id", value: id, of: 1, n: 0 }] });

try {
  for (const a of [BROWSER, CHROMIUM]) await t.host.install(a);
  const engine = await call("PUT", "/api/v1/settings", { "browser.engine": CHROMIUM });
  assert.equal(engine.error, undefined, JSON.stringify(engine).slice(0, 300));
  // A recorded check, as the Browser keeps one (recording itself is labs-pagecheck.e2e.mjs).
  const { token } = await call("POST", `/api/v1/apps/${BROWSER}/token`, {});
  const saved = await call("POST", "/api/v1/cap/storage.kv/set", { key: "browser.pageChecks.item.find", value: {
    v: 1, id: "find", name: "Find the receipt", at: Date.now(), blanks: [{ name: "order", default: "T-1" }],
    steps: [{ id: "s1", do: "open", url: `${base}/find` }, { id: "s2", do: "type", target: part("textbox", "Order", "order", "input"), value: "{{order}}" }, { id: "s3", do: "click", target: part("button", "Look up", "go", "button"), moves: true }, { id: "s4", do: "keep", target: part("", "Receipt", "receipt", "b"), name: "receipt" }],
  } }, token);
  assert.equal(saved.error, undefined, JSON.stringify(saved));

  const { page, frame } = await t.open(APP, { shell: "Tests", w: 1360, h: 820 });
  await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 1500 }).catch(() => {});
  const button = (name, exact = true) => frame.getByRole("button", { name, exact }), address = () => frame.getByLabel("Address, or a curl command");
  const labs = async (on) => { await call("PUT", `/api/v1/apps/${BROWSER}/settings`, { labsPageChecks: on }); await page.waitForTimeout(800); };
  const tests = () => page.getByRole("button", { name: /^Tests/ }).first().click();
  const reopen = async () => { await frame.evaluate(() => location.reload()).catch(() => {}); };

  await check("with the Browser's switch off, Add is only a new request", async () => {
    await address().fill(`${base}/api/orders`); await button("Send").click();
    await frame.locator(".ts-status", { hasText: "201" }).waitFor();
    await frame.getByLabel("Request name").fill("Create order");
    const row = frame.getByRole("treeitem", { name: /^id: / });
    await row.hover(); await row.getByRole("button", { name: "Check or keep" }).click();
    await frame.getByRole("menuitem", { name: "Keep this value…" }).click();
    await frame.getByRole("dialog").getByLabel("Name").fill("order"); await button("Keep value").click();
    assert.equal(await button("Add").count(), 1, "the one of the checks"); // The list's own is called New request.
    await button("New request").waitFor();
  });

  await check("with it on, a page check is added like a request, and says what it would type", async () => {
    await labs(true);
    await frame.waitForTimeout(600);
    await reopen(); await page.waitForTimeout(2500);
    const f = page.frames().find((x) => x.url().includes(`/apps/${APP}/`));
    await f.getByRole("button", { name: /Create order/ }).first().click();
    await f.locator(".ts-side").getByRole("button", { name: "Add", exact: true }).click();
    await snap(page, "pages-add");
    await f.getByRole("menuitem", { name: "Page check from Browser…" }).click();
    await snap(page, "pages-pick");
    await f.getByRole("button", { name: /^Find the receipt/ }).click();
    await f.getByText(`4 steps on ${host}`).first().waitFor();
    await f.getByText("Types what was recorded: T-1").waitFor();
    await snap(page, "pages-new");
  });
  const f = page.frames().find((x) => x.url().includes(`/apps/${APP}/`));
  const b = (name, exact = true) => f.getByRole("button", { name, exact });

  await check("run all: the id from the API is typed on the page, and what the page kept goes into the next request", async () => {
    await f.locator(".ts-side").getByRole("button", { name: "Add", exact: true }).click();
    await f.getByRole("menuitem", { name: "New request" }).click();
    await f.getByLabel("Address, or a curl command").fill(`${base}/api/receipts/{{receipt}}`);
    await f.getByLabel("Request name").fill("Read the receipt"); await f.getByLabel("Request name").press("Enter");
    seen.length = 0;
    await b("Run all in My requests").click();
    await f.getByText(/^1 of 3 done/).waitFor(); await snap(page, "pages-running");
    await f.getByRole("heading", { name: /All 3 passed\.|of 3 passed\./ }).waitFor({ timeout: 45000 });
    await snap(page, "pages-run-passed");
    await f.getByRole("heading", { name: "All 3 passed." }).waitFor({ timeout: 1000 });
    assert.ok(seen.includes("GET /order?id=T-1041"), seen.join("\n"));
    assert.ok(seen.includes("GET /api/receipts/R-77"));
    await f.getByRole("list", { name: "What was run" }).getByRole("button", { name: /^Find the receipt/ }).click();
    await f.getByText("Kept for the next requests").waitFor();
    await snap(page, "pages-passed");
  });

  await check("a page that changed: the step that failed, and Show in Browser", async () => {
    site.broken = true;
    await b("Run").click();
    await f.getByRole("region", { name: "Result" }).getByText("Failed at step 3", { exact: true }).waitFor({ timeout: 45000 });
    await snap(page, "pages-failed");
    await b("Run all in My requests").click();
    await f.getByRole("heading", { name: "1 of 3 passed." }).waitFor({ timeout: 45000 });
    await snap(page, "pages-run-failed");
    await f.getByRole("list", { name: "What was run" }).getByRole("button", { name: /^Find the receipt/ }).click();
    await b("Show in Browser").click();
    await page.waitForTimeout(2500); await snap(page, "pages-in-browser");
    await tests(); await page.waitForTimeout(800);
  });
  site.broken = false;

  await check("switched off in the Browser: not run, said on the row and in the sentence, and the rest goes on", async () => {
    await labs(false);
    await b("Run all in My requests").click();
    await f.getByText(/Find the receipt was not run: page checks are switched off in the Browser\./).first().waitFor({ timeout: 20000 });
    await snap(page, "pages-run-off");
    await f.getByRole("list", { name: "What was run" }).getByRole("button", { name: /^Find the receipt: Not run/ }).click();
    await b("Open Labs").waitFor();
    await snap(page, "pages-off");
  });

  await check("from the command bar: one obvious command, and the worker runs both kinds", async () => {
    await labs(true);
    const out = await call("POST", "/api/v1/actions/invoke", { action: "testing.run.v1", input: { collection: "My requests" }, context: { workspace: t.host.workspaceId } });
    assert.equal(out.output?.message, "My requests: All 3 passed.", JSON.stringify(out).slice(0, 400));
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Search, open or ask/ }).first().click();
    await page.waitForTimeout(400);
    await page.getByRole("combobox", { name: "Search, open or ask" }).fill("run test"); await page.waitForTimeout(900);
    await snap(page, "pages-launcher");
    // Mini's own schedule starts this one, and the worker refuses everybody else: it is no command, also by its whole name.
    await page.getByRole("combobox", { name: "Search, open or ask" }).fill("Run a collection by itself"); await page.waitForTimeout(900);
    const rows = await page.getByRole("option").allInnerTexts();
    assert.ok(rows.length > 0, "the command bar shows nothing"); assert.deepEqual(rows.filter((r) => /by itself\s*(\n|$)/.test(r) && /Tests/.test(r)), []);
    await snap(page, "pages-launcher-alone");
  });
} catch (e) { console.log(`  FAIL ${e.stack}`); process.exitCode = 1; } finally {
  const mine = t.errors.filter((e) => !/Failed to load resource|Permissions policy|preload|invalid source/.test(e));
  await t.close();
  server.close();
  done(mine);
}
