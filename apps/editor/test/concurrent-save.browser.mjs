// Run from the app directory with pnpm test:browser (set CHROME_PATH if needed).
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { capRoute, fakeFsWatch, fakeKv, fulfillJson } from "./fake-host.mjs";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
try {
  const page = await browser.newPage();
  if (!process.env.TEST_BASE_URL) throw new Error('Run via pnpm test:browser');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === process.env.TEST_BASE_URL && route.request().method() === 'GET') return route.continue();
    return route.abort();
  });
  await page.routeWebSocket('**/*', ws => ws.close());
  const files = { "a.txt": "a", "b.txt": "b" };
  let releaseA;
  let aStarted;
  const started = new Promise((resolve) => { aStarted = resolve; });
  let blocked = new Promise((resolve) => { releaseA = resolve; });
  let failA = false;
  const writes = [];
  const kv = fakeKv("test");
  const unexpectedStorageOps = [];
  await page.route("http://127.0.0.1:9999/**", async (route) => {
    const { capability, op } = capRoute(route.request().url());
    if (capability === "storage.kv") {
      // the editor keeps its session through the guarded ops only; any other storage.kv op is a regression
      if (!["getGuarded", "setGuarded", "deleteGuarded"].includes(op)) { unexpectedStorageOps.push(op); return fulfillJson(route, { status: 400, body: { error: { code: "invalid_input", message: `unexpected storage op ${op}` } } }); }
      return fulfillJson(route, kv.call(op, route.request().postDataJSON()));
    }
    if (capability === "host.fs" && fakeFsWatch(op)) return fulfillJson(route, fakeFsWatch(op));
    if (capability !== "host.fs" || !["list", "stat", "read", "write"].includes(op)) throw new Error(`fake host: no route for ${capability}/${op}`);
    const { path: raw, content } = route.request().postDataJSON();
    const path = raw.replace("${workspace}", "").replace(/^\//, "");
    let body = {};
    if (op === "list") body = { entries: Object.keys(files).map((name) => ({ name, kind: "file", size: files[name].length, mtime: 1 })) };
    if (op === "stat") body = { exists: true, kind: "file", size: files[path]?.length ?? 0, mtime: 1 };
    if (op === "read") body = { content: files[path] };
    if (op === "write") {
      writes.push([path, content]);
      if (path === "a.txt") {
        aStarted(); await blocked;
        if (failA) { failA = false; await route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ error: { code: "internal", message: "write failed" } }) }); return; }
      }
      files[path] = content;
    }
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
  await page.route(`${process.env.TEST_BASE_URL}/mock-shell`, (route) => route.fulfill({ contentType: "text/html", body: `<script>addEventListener('message',e=>{if(e.data.type==='hello')e.source.postMessage({mini:1,type:'init',hostUrl:'http://127.0.0.1:9999',token:'123456789',app:{id:'dev.mini.editor',version:'1'},view:{id:'main',instance:'1',slot:'pane'},context:{workspace:'test'},theme:'light',settings:{}},'*')})</script><iframe style="width:100%;height:100vh;border:0" src="/"></iframe>` }));
  await page.goto(`${process.env.TEST_BASE_URL}/mock-shell`);
  const frame = page.frameLocator("iframe");
  await frame.getByRole("treeitem", { name: "a.txt" }).click();
  await frame.locator(".cm-content").click();
  await frame.locator(".cm-content").press("End");
  await frame.locator(".cm-content").press("!");
  await frame.locator(".cm-content").press("ControlOrMeta+s");
  await started;
  await frame.getByRole("treeitem", { name: "b.txt" }).click();
  await frame.locator(".cm-content").click();
  await frame.locator(".cm-content").press("End");
  await frame.locator(".cm-content").press("!");
  await frame.locator(".cm-content").press("ControlOrMeta+s");
  await page.waitForTimeout(200);
  releaseA();
  await frame.getByText("Saved", { exact: true }).waitFor({ timeout: 3000 });
  assert.equal(files["b.txt"], "b!", "saving b while a is pending must write b");
  await frame.getByRole("button", { name: "a.txt", exact: true }).click();
  await frame.getByText("Saved", { exact: true }).waitFor();
  assert.equal(files["a.txt"], "a!");
  let nextStarted;
  const startedAgain = new Promise((resolve) => { nextStarted = resolve; });
  aStarted = nextStarted;
  blocked = new Promise((resolve) => { releaseA = resolve; });
  failA = true;
  await frame.locator(".cm-content").press("End");
  await frame.locator(".cm-content").press("1");
  await frame.locator(".cm-content").press("ControlOrMeta+s");
  await startedAgain;
  await frame.locator(".cm-content").press("2");
  await frame.locator(".cm-content").press("ControlOrMeta+s");
  await page.waitForTimeout(100);
  assert.deepEqual(writes.filter(([path]) => path === "a.txt").map(([, content]) => content), ["a!", "a!1"]);
  releaseA();
  await frame.getByText("Could not save a.txt: write failed").waitFor();
  await frame.getByText("Saved", { exact: true }).waitFor();
  assert.equal(files["a.txt"], "a!12", "queued newer snapshot must save even after a failure");
  assert.deepEqual(writes.filter(([path]) => path === "a.txt").map(([, content]) => content), ["a!", "a!1", "a!12"]);
  assert.deepEqual(unexpectedStorageOps, [], "unexpected storage operation");
  console.log("Concurrent saves across files and ordered retry after failure: passed");
} finally {
  await browser.close();
}
