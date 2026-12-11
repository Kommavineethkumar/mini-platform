// Run from the app directory with pnpm test:browser (set CHROME_PATH if needed).
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { capRoute, fakeFsWatch, fakeKv, fulfillJson } from "./fake-host.mjs";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
  if (!process.env.TEST_BASE_URL) throw new Error('Run via pnpm test:browser');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === process.env.TEST_BASE_URL && route.request().method() === 'GET') return route.continue();
    return route.abort();
  });
  await page.routeWebSocket('**/*', ws => ws.close());
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const files = { "a.txt": "hello", "b.txt": "world" };
  let failWrite = true, failList = true, oldHost = false;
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
    if (capability !== "host.fs" || !["list", "stat", "read", "create", "write"].includes(op)) throw new Error(`fake host: no route for ${capability}/${op}`);
    const { path: raw, content } = route.request().postDataJSON();
    const path = raw.replace("${workspace}", "").replace(/^\//, "");
    let status = 200, body = {};
    if (op === "list") {
      if (failList) { status = 500; body = { error: { code: "internal", message: "list failed" } }; }
      else body = { entries: Object.keys(files).map((name) => ({ name, kind: "file", size: files[name].length, mtime: 1 })) };
    }
    if (op === "stat") body = path in files ? { exists: true, kind: "file", size: files[path].length, mtime: 1 } : { exists: false };
    if (op === "read") body = { content: files[path] };
    if (op === "create") {
      if (oldHost) { status = 400; body = { error: { code: "invalid_input", message: "unknown operation" } }; }
      else if (path in files) { status = 409; body = { error: { code: "conflict", message: "already exists" } }; }
      else files[path] = content;
    }
    if (op === "write") {
      if (failWrite) { status = 500; body = { error: { code: "internal", message: "write failed" } }; }
      else files[path] = content;
    }
    await route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
  await page.route(`${process.env.TEST_BASE_URL}/mock-shell`, (route) => route.fulfill({ contentType: "text/html", body: `<script>addEventListener('message',e=>{if(e.data.type==='hello')e.source.postMessage({mini:1,type:'init',hostUrl:'http://127.0.0.1:9999',token:'123456789',app:{id:'dev.mini.editor',version:'1'},view:{id:'main',instance:'1',slot:'pane'},context:{workspace:'test'},theme:'light',settings:{}},'*')})</script><iframe style="width:100%;height:100vh;border:0" src="/"></iframe>` }));
  await page.goto(`${process.env.TEST_BASE_URL}/mock-shell`);
  const frame = page.frameLocator("iframe");
  await frame.getByText("Editor can't open your files").waitFor();
  failList = false;
  await frame.getByRole("button", { name: "Try again" }).click();
  await frame.getByRole("treeitem", { name: "a.txt" }).click();
  await frame.locator(".cm-content").click();
  await frame.locator(".cm-content").press("End");
  await frame.locator(".cm-content").press("!");
  await frame.getByRole("button", { name: "Close a.txt" }).click();
  await frame.getByRole("button", { name: "Save", exact: true }).last().click();
  await frame.getByText("Could not save a.txt: write failed").waitFor();
  assert.equal(await frame.getByRole("tab", { name: "a.txt" }).count(), 1, "failed save must not close dirty tab");
  assert.equal(files["a.txt"], "hello");
  failWrite = false;
  await frame.getByRole("button", { name: "Close a.txt" }).click();
  await frame.getByRole("button", { name: "Save", exact: true }).last().click();
  await frame.getByRole("tab", { name: "a.txt" }).waitFor({ state: "detached" });
  assert.equal(files["a.txt"], "hello!");
  await frame.getByRole("complementary", { name: "File explorer" }).getByRole("button", { name: "New file", exact: true }).click();
  await frame.getByLabel("File name").fill("a.txt");
  await frame.getByRole("button", { name: "Create", exact: true }).click();
  await frame.getByText(/already exists/).waitFor();
  assert.equal(files["a.txt"], "hello!", "create must not overwrite an existing file");
  await frame.getByRole("button", { name: "Cancel", exact: true }).click();
  await frame.getByRole("complementary", { name: "File explorer" }).getByRole("button", { name: "New file", exact: true }).click();
  await frame.getByLabel("File name").fill("new.txt");
  await frame.getByRole("button", { name: "Create", exact: true }).click();
  await frame.getByRole("tab", { name: "new.txt" }).waitFor();
  assert.equal(files["new.txt"], "");
  oldHost = true;
  await frame.getByRole("complementary", { name: "File explorer" }).getByRole("button", { name: "New file", exact: true }).click();
  await frame.getByLabel("File name").fill("old-host.txt");
  await frame.getByRole("button", { name: "Create", exact: true }).click();
  await frame.getByText(/unknown operation/).waitFor();
  assert.equal(files["old-host.txt"], undefined, "older hosts must fail closed");
  await frame.getByRole("button", { name: "Cancel", exact: true }).click();
  await frame.getByRole("button", { name: /Quick open/ }).first().click();
  await frame.getByRole("combobox", { name: "Go to file" }).fill("b.txt");
  await frame.getByRole("option", { name: "b.txt" }).waitFor();
  await frame.getByRole("combobox", { name: "Go to file" }).press("Enter");
  await frame.getByRole("tab", { name: "b.txt" }).waitFor();
  await page.evaluate(() => document.querySelector("iframe").contentWindow.postMessage({ mini: 1, type: "theme", theme: "dark" }, "*"));
  await frame.locator("html.dark").waitFor();
  assert.equal(await frame.locator(".cm-content").innerText(), "world");
  await page.setViewportSize({ width: 450, height: 700 });
  await frame.getByRole("button", { name: "Show files" }).click();
  await frame.getByRole("treeitem", { name: "a.txt" }).click();
  await frame.getByRole("tab", { name: "a.txt" }).waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(unexpectedStorageOps, [], "unexpected storage operation");
  console.log("Editor mock-host UI smoke: passed (load recovery, save failure/success, create collision, quick open, dark, compact)");
} finally {
  await browser.close();
}
