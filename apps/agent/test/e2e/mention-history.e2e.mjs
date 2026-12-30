#!/usr/bin/env node
// The "@" list's history rows against a real Mini host (on demand until it has passed; see tools/e2e/gate-list.txt).
//   MINI_HOST_BIN=/path/to/headless/mini CHROME=/path/to/chrome node apps/agent/test/e2e/mention-history.e2e.mjs
// The gate runs it as tools/e2e/mention-history.e2e.mjs and names the binary in MINI_E2E_BINARY.
//
// Packs and installs the Agent and the Browser, points the Agent at a scripted local model, then:
//   1. visits two pages in a normal Browser tab and one in a private tab (all on a local test server, whose hit counter is
//      the evidence that nothing is fetched later),
//   2. types "@" and a word: no request to search the history is raised and no visited page is offered; types "@history:" and
//      the word, approves the request: the two normal pages are listed, the private one is not, and a word nobody visited
//      lists nothing,
//   3. picks a page: a chip with its title appears and the test server saw no new request,
//   4. sends: the model's request holds the title and address under the "not opened or read" notice and not the page's body.
// KEEP=1 keeps the profile for inspection.
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { startMockModel } from "./mock-model.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const { chromium } = createRequire(`${root}/package.json`)("playwright-core");
const { chromePath } = await import(`${root}/tools/chrome-path.mjs`);
const bin = process.env.MINI_HOST_BIN || process.env.MINI_E2E_BINARY || resolve(root, "target/debug/mini");
const CHROME = process.env.CHROME || chromePath();
const WORD = "zebrafish";

const work = mkdtempSync(join(tmpdir(), "mini-mention-history-e2e-"));
const profile = join(work, "profile");
const log = (...a) => console.log("[mention-history]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => {
  if (!c) throw new Error(`assertion failed: ${m}`);
};
const until = async (what, fn, timeoutMs = 20_000) => {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
};
const freePort = () =>
  new Promise((r) => {
    const s = createNetServer();
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => r(p));
    });
  });

// The pages the person "visits". Each has a title with the shared word and a body with words that must never reach the model.
const BODY_SECRET = "PAGEBODY-must-not-be-read";
const PAGES = {
  "/zebrafish-river": { title: `${WORD} river guide` },
  "/zebrafish-lake": { title: `${WORD} lake notes` },
  "/zebrafish-hidden": { title: `${WORD} private diary` },
};
const hits = new Map();
const pageServer = createServer((req, res) => {
  const path = new URL(req.url ?? "/", "http://x").pathname;
  hits.set(path, (hits.get(path) ?? 0) + 1);
  const page = PAGES[path];
  res.writeHead(page ? 200 : 404, { "content-type": "text/html" });
  res.end(page ? `<!doctype html><title>${page.title}</title><p>${BODY_SECRET}</p>` : "<!doctype html><title>none</title>");
});
await new Promise((r) => pageServer.listen(0, "127.0.0.1", r));
const pageBase = `http://127.0.0.1:${pageServer.address().port}`;

const port = await freePort();
const host = `http://127.0.0.1:${port}`;
const model = await startMockModel(0);
let proc, browser, page, shellToken;

async function startHost() {
  proc = spawn(bin, ["serve", "--dev", "--profile", profile, "--port", String(port)], {
    env: { ...process.env, MINI_HOME: profile, MINI_KEYSTORE: "keyfile" },
    stdio: "ignore",
  });
  await until("host", async () => {
    try {
      return !!(await fetch(`${host}/api/v1/status`));
    } catch {
      return false;
    }
  });
  shellToken = (await (await fetch(`${host}/api/v1/dev/shell-token`)).json()).token;
}
async function api(path, method = "GET", body) {
  const r = await fetch(`${host}/api/v1${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${shellToken}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const v = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${JSON.stringify(v)}`);
  return v;
}
async function install(file) {
  let r = await api("/apps/install", "POST", { source: { kind: "file", path: file }, scope: { kind: "user" } });
  if (r?.status === "review") {
    const rv = r.review;
    const grants = (rv.capabilities ?? rv.grants ?? rv.manifest?.capabilities ?? []).map((c) => (typeof c === "string" ? c : (c.id ?? c.capability)));
    r = await api("/apps/install/confirm", "POST", { reviewId: rv.id ?? rv.reviewId, grants });
  }
  return r;
}
const appFrame = (id) => page.frames().filter((f) => f !== page.mainFrame() && !f.isDetached() && f.url().includes(`/apps/${id}/`)).at(-1);
async function openApp(id, name) {
  if (!appFrame(id)) {
    const fav = page.getByRole("toolbar", { name: "Favourites and apps" }).getByRole("button", { name, exact: true });
    if (await fav.count()) await fav.click();
    else {
      await page.getByRole("button", { name: /All apps/ }).first().click();
      await page.getByRole("dialog").getByRole("button", { name, exact: true }).first().click();
    }
  }
  return until(`${name} frame`, () => appFrame(id));
}

const checks = [];
const check = async (name, fn) => {
  try {
    await fn();
    checks.push([name, true]);
    log("PASS", name);
  } catch (e) {
    checks.push([name, false]);
    log("FAIL", name, "-", e.message);
    await page?.screenshot({ path: join(work, `fail-${checks.length}.png`) }).catch(() => undefined);
  }
};

try {
  await startHost();
  log("host up on", host);
  const pkgs = join(work, "pkgs");
  execFileSync("node", [join(root, "tools/pack-apps.mjs"), "--apps", "agent,browser", "--out", pkgs, "--quiet"], { stdio: "inherit" });
  await install(join(pkgs, "dev.mini.browser.minipkg"));
  await install(join(pkgs, "dev.mini.agent.minipkg"));
  await api("/models/providers", "POST", { id: "mock", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.port}/v1`, models: ["mock-agent-1"], default: true });

  browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  page.on("pageerror", (e) => log("PAGEERROR", String(e)));
  await page.goto(host);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 15_000 });

  // --- seed the Browser's history
  await openApp("dev.mini.browser", "Browser");
  const field = () => appFrame("dev.mini.browser").locator("input[aria-label='Search or enter address'], input[aria-label='Address and search']").first();
  await field().waitFor({ timeout: 15_000 });
  const act = async (action, input) => {
    const r = await fetch(`${host}/api/v1/actions/invoke`, { method: "POST", headers: { authorization: `Bearer ${shellToken}`, "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const history = async (q) => (await act("browser.history.search.v1", { q })).body?.output?.entries ?? [];
  const go = async (url) => {
    await act("browser.tab.new.v1", {});
    await page.waitForTimeout(800);
    await page.keyboard.type(url);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1500);
  };
  await go(`${pageBase}/zebrafish-river`);
  await go(`${pageBase}/zebrafish-lake`);
  await until("two visits in the Browser's history", async () => (await history(WORD)).length >= 2);

  // Close the visited tabs (the Agent leaves out pages that are open as tabs), then visit one more page in a private tab.
  const openUrls = async () => (await act("browser.tabs.list.v1", {})).body?.output?.tabs?.map((t) => t.url) ?? [];
  await until("the visited tabs closed", async () => {
    if (!(await openUrls()).some((u) => u.includes(WORD))) return true;
    await page.keyboard.press("Control+w");
    await sleep(500);
    return false;
  });
  const priv = await act("browser.navigate.v1", { url: `${pageBase}/zebrafish-hidden`, incognito: true, newTab: true });
  // Without the desktop app no page can be kept private, so Mini says so and never loads it. The tab with its address stays,
  // which is what must not reach the history or the Agent; a private page that did load needs the desktop app to check.
  assert(priv.status === 422 && priv.body?.error?.code === "unsupported_role", `a private page is not opened here, and Mini says why (${priv.status} ${JSON.stringify(priv.body)?.slice(0, 300)})`);
  await sleep(1500);
  assert(!hits.has("/zebrafish-hidden"), "the private page was never loaded where it could not be kept private");
  const hitsBefore = new Map(hits);

  // The Browser fills the first window, so the Agent gets a window of its own on the same host.
  page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  page.on("pageerror", (e) => log("PAGEERROR", String(e)));
  await page.goto(host);
  await page.getByRole("complementary", { name: "Sidebar" }).waitFor({ timeout: 15_000 });
  const af = await openApp("dev.mini.agent", "Agent");
  const input = af.locator("#ag-input");
  await input.waitFor({ timeout: 15_000 });
  // The host asks before the Agent may search the Browser's history: a request with "Allow once" and "Don't allow" (the "N requests need
  // you" pill opens the same list). The script answers only the request about the history, as a person would.
  const allowed = [];
  const asks = () => page.locator("*").filter({ hasText: /wants to search history/ }).filter({ has: page.getByRole("button", { name: "Allow once", exact: true }) });
  const approve = async () => {
    const ask = asks().last();
    if (await ask.count()) {
      await ask.getByRole("button", { name: "Allow once", exact: true }).first().click().catch(() => undefined);
      allowed.push(Date.now());
    }
  };
  const rows = () => af.getByRole("listbox", { name: "Mentions" }).getByRole("option");
  const texts = async () => (await rows().allInnerTexts()).join("\n");

  // Type "@history:word" (visited pages are searched only on that form) and answer the host's question: each search of the
  // history is allowed once, and the word is typed again after an answer so that the list is asked afresh. Returns what the list shows when it settles.
  const search = async (word) => {
    for (let round = 0; round < 6; round++) {
      const before = allowed.length;
      await input.fill("");
      await input.pressSequentially(`@history:${word}`);
      const end = Date.now() + 8000;
      while (Date.now() < end && allowed.length === before) {
        await approve();
        if ((await rows().count()) > 0) break;
        await sleep(200);
      }
      if (allowed.length === before) return texts();
      await sleep(300);
    }
    return texts();
  };

  await check("plain @ and a word does not ask for the history and lists no visited pages", async () => {
    await input.fill("");
    await input.pressSequentially(`@${WORD}`);
    await sleep(1500);
    assert((await asks().count()) === 0, "no request to search the history was raised");
    assert(!(await texts()).includes("Visited"), `no visited page offered: ${await texts()}`);
    assert(allowed.length === 0, "nothing was approved");
  });
  await check("@history: lists pages the person visited, by a word in the address", async () => {
    let t = await search(WORD);
    for (let i = 0; i < 20 && (await rows().count()) < 2; i++) { await sleep(250); t = await texts(); }
    assert((await rows().count()) === 2, `two rows: ${t}`);
    assert(t.includes("Visited"), `rows say Visited: ${t}`);
  });
  await check("a page from a private tab is not offered", async () => {
    assert(!(await texts()).includes("hidden"), "no row for the private page");
    assert(!(await history(WORD)).some((e) => e.url.includes("hidden")), "the Browser never kept the private visit");
  });
  await check("a word nobody visited lists no pages", async () => {
    await search("quokkaquokka");
    await sleep(800);
    assert((await rows().count()) === 0, `nothing offered: ${await texts()}`);
  });
  await check("picking a page adds a chip and does not open or read the page", async () => {
    await search(WORD);
    await until("rows", async () => (await rows().count()) >= 2);
    await rows().first().dispatchEvent("mousedown");
    await until("a chip for the page", async () => (await af.locator(".chips").textContent().catch(() => "")).includes("127.0.0.1"));
    await sleep(1000);
    assert(JSON.stringify([...hits]) === JSON.stringify([...hitsBefore]), `the page server saw no new visit: ${JSON.stringify([...hits])}`);
  });
  await check("the model gets only the title, the address and a notice that the page was not read", async () => {
    await input.fill("what is this page about?");
    await input.press("Enter");
    await until("a model request", async () => model.calls.length > 0);
    const sent = JSON.stringify(model.calls.at(-1));
    assert(sent.includes("zebrafish-"), "the address was sent");
    assert(/not opened or read/.test(sent), "the notice was sent");
    assert(!sent.includes("PAGEBODY-must-not-be-read"), "the page body was not sent");
    assert(!sent.includes("zebrafish-hidden"), "the private page was not sent");
  });
  const failed = checks.filter(([, ok]) => !ok);
  log(`${checks.length - failed.length} passed, ${failed.length} failed`);
  if (failed.length) process.exitCode = 1;
} catch (e) {
  log("ERROR", e.stack ?? e);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  proc?.kill("SIGKILL");
  model.server.close();
  pageServer.close();
  if (!process.env.KEEP) rmSync(work, { recursive: true, force: true });
  else log("kept", work);
}
