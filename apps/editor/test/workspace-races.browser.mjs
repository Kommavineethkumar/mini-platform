import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true });
try {
  const page = await browser.newPage();
  const base = process.env.TEST_BASE_URL;
  await page.route("**/*", (route) => new URL(route.request().url()).origin === base && route.request().method() === "GET" ? route.continue() : route.abort());
  await page.routeWebSocket("**/*", (ws) => ws.close());
  const files = { a: "workspace A", b: "workspace B" };
  let workspace = "a", blockRead = true, blockWrite = false;
  let releaseRead, readStarted, releaseWrite, writeStarted;
  const readGate = new Promise((resolve) => { releaseRead = resolve; });
  const readPending = new Promise((resolve) => { readStarted = resolve; });
  const writeGate = new Promise((resolve) => { releaseWrite = resolve; });
  const writePending = new Promise((resolve) => { writeStarted = resolve; });
  const writes = [];
  await page.route("http://127.0.0.1:9999/**", async (route) => {
    const op = route.request().url().split("/").pop();
    const requestWorkspace = workspace;
    const { content } = route.request().postDataJSON();
    let body = {};
    if (op === "list") body = { entries: [{ name: "same.txt", kind: "file", size: files[requestWorkspace].length, mtime: 1 }] };
    if (op === "stat") body = { exists: true, kind: "file", size: files[requestWorkspace].length, mtime: 1 };
    if (op === "read") {
      const content = files[requestWorkspace];
      if (blockRead) { blockRead = false; readStarted(); await readGate; }
      body = { content };
    }
    if (op === "write") {
      writes.push([requestWorkspace, content]);
      if (blockWrite) { blockWrite = false; writeStarted(); await writeGate; }
      files[requestWorkspace] = content;
    }
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
  await page.route(`${base}/mock-shell`, (route) => route.fulfill({ contentType: "text/html", body: `<script>addEventListener('message',e=>{if(e.data.type==='hello')e.source.postMessage({mini:1,type:'init',hostUrl:'http://127.0.0.1:9999',token:'123456789',app:{id:'dev.mini.editor',version:'1'},view:{id:'main',instance:'1',slot:'pane'},context:{workspace:'a'},theme:'light',settings:{}},'*')})</script><iframe style="width:100%;height:100vh;border:0" src="/"></iframe>` }));
  await page.goto(`${base}/mock-shell`);
  const frame = page.frameLocator("iframe");
  const switchWorkspace = async (ws) => {
    workspace = ws;
    const listed = page.waitForResponse((response) => response.url() === "http://127.0.0.1:9999/api/v1/cap/host.fs/list");
    await page.evaluate((ws) => document.querySelector("iframe").contentWindow.postMessage({ mini: 1, type: "context", context: { workspace: ws } }, "*"), ws);
    await listed;
    await frame.getByRole("treeitem", { name: "same.txt" }).waitFor();
  };
  await frame.getByRole("treeitem", { name: "same.txt" }).click();
  await readPending;
  await switchWorkspace("b");
  releaseRead();
  await page.waitForTimeout(100);
  assert.equal(await frame.getByRole("button", { name: "same.txt", exact: true }).count(), 0, "late read must not open a tab in the new workspace");
  await frame.getByRole("treeitem", { name: "same.txt" }).click();
  await frame.locator(".cm-content").getByText("workspace B").waitFor();
  await frame.locator(".cm-content").click();
  await frame.locator(".cm-content").press("End");
  await frame.locator(".cm-content").press("!");
  blockWrite = true;
  await frame.locator(".cm-content").press("ControlOrMeta+s");
  await writePending;
  await frame.locator(".cm-content").press("2");
  await frame.locator(".cm-content").press("ControlOrMeta+s");
  await switchWorkspace("a");
  releaseWrite();
  await page.waitForTimeout(200);
  assert.deepEqual(writes, [["b", "workspace B!"]], "queued save must not write after a workspace switch");
  assert.equal(files.a, "workspace A");
  console.log("Workspace read and queued save races: passed");
} finally {
  await browser.close();
}
