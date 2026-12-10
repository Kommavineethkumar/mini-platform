// Exercise the packaged, sandboxed pane against Browser's real import and Undo
// actions. Mini's outer shell, action review and storage are test doubles here.
// The release-host test in tools/e2e covers the package manager separately.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium } from "playwright-core";
import { chromePath } from "../../../tools/chrome-path.mjs";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const pane = new URL("../ui/", import.meta.url);
const origin = "http://127.0.0.1:7410";
const fixture = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
  <DL><p>
    <DT><H3>Work &amp; Notes</H3>
    <DL><p>
      <DT><A HREF="https://work.example/one">One</A>
      <DT><A HREF="https://work.example/two">Two</A>
      <DT><A HREF="https://work.example/two">Two again</A>
      <DT><A HREF="file:///unavailable">Not a web link</A>
    </DL><p>
    <DT><H3>Other</H3>
    <DL><p><DT><A HREF="https://other.example/">Skip me</A></DL><p>
  </DL><p>
  <DT><A HREF="https://unfiled.example/">Outside a folder</A>
</DL><p>`;

function memory() {
  const kv = new Map();
  return {
    async cap(name, op, args) {
      assert.equal(name, "storage.kv");
      const { key } = args;
      if (op === "get") return { value: structuredClone(kv.get(key)) };
      if (op === "set") { kv.set(key, structuredClone(args.value)); return {}; }
      assert.equal(op, "compareExchange");
      assert.deepEqual(kv.get(key), args.expected.present ? args.expected.value : undefined);
      kv.set(key, structuredClone(args.replacement.value));
      return { swapped: true };
    },
  };
}

test("Moving Day filters folders, previews, handles review and undoes only its own import", async t => {
  const vite = await createServer({
    root, configFile: false, server: { middlewareMode: true, watch: null, ws: false },
    resolve: { alias: { "@mini/types": `${root}sdk/types/index.ts` } },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => vite.close());
  const worker = (await vite.ssrLoadModule("/apps/browser/src/worker.ts")).default;
  const storage = memory();
  const bookmarks = async () => (await worker["browser.bookmarks.list.v1"]({}, storage)).bookmarks;
  const add = url => worker["browser.bookmark.add.v1"]({ url, title: "Mine" }, storage);
  await add("https://already.example/");
  const chrome = await chromium.launch({
    executablePath: chromePath(),
  });
  t.after(() => chrome.close());
  const page = await chrome.newPage({ viewport: { width: 370, height: 650 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  const calls = [];
  let review = "denied";
  let approvedInput;
  page.on("pageerror", e => errors.push(e.message));
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Mini-Instance",
    "Access-Control-Allow-Methods": "GET, POST",
  };
  await page.route("**/*", async route => {
    try {
      const req = route.request();
      const url = new URL(req.url());
      assert.equal(url.origin, origin);
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: `
        <script>
          addEventListener("message", ({source,data}) => {
            if (data.type === "hello") source.postMessage({
              mini: 1, type: "init", hostUrl: location.origin, token: "test-session",
              app: { id: "com.example.moving-day" }, view: { id: "main", instance: "view-1" },
              context: {workspace:"local:test"}, theme:"light"
            }, "*");
          });
        </script>
        <iframe sandbox="allow-scripts allow-forms" src="/ui/index.html" style="width:345px;height:630px;border:0"></iframe>` });
      if (url.pathname.startsWith("/ui/")) {
        const filename = url.pathname.slice(4);
        const contentType = { "index.html": "text/html", "style.css": "text/css", "main.js": "text/javascript" }[filename];
        assert.ok(contentType);
        return route.fulfill({ contentType, body: await readFile(new URL(filename, pane)), headers: {
          ...headers, "Content-Security-Policy": `sandbox allow-scripts allow-forms; default-src 'self'; connect-src ${origin}`,
        } });
      }
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      assert.equal(req.headers().authorization, "Bearer test-session");
      assert.equal(req.headers()["x-mini-instance"], "view-1");
      if (url.pathname === "/api/v1/requests/review/wait") {
        return route.fulfill({ headers, json: { status: review, detail: { context: { workspace: "local:test" } } } });
      }
      assert.equal(url.pathname, "/api/v1/actions/invoke");
      const body = req.postDataJSON();
      calls.push(body);
      assert.equal(body.context.workspace, "local:test");
      assert.match(body.action, /^browser\.bookmarks\.import(\.undo)?\.v1$/);
      if (body.input.dryRun === false) {
        if (!approvedInput) {
          if (review === "allowed") approvedInput = body;
          return route.fulfill({ status: 202, headers, json: { status: "pending", request: "review" } });
        }
        assert.deepEqual(body, approvedInput);
        approvedInput = null;
      }
      const output = await worker[body.action](body.input, storage);
      return route.fulfill({ headers, json: { status: "ok", output } });
    } catch (error) {
      errors.push(error.message);
      await route.abort();
    }
  });
  await page.goto(origin);
  const frame = page.frameLocator("iframe");
  const status = text => frame.locator("#status").filter({ hasText: text }).waitFor();
  const file = frame.locator("#file");
  const choose = data => file.setInputFiles({ name: "bookmarks.html", mimeType: "text/html", buffer: Buffer.from(data) });
  await status("Choose an export");
  await choose("<h1>Not a bookmark file</h1>");
  await status("No bookmark links");
  await choose(fixture);
  await status("Preview the selection");
  assert.equal(await frame.locator("#choices input:checked").count(), 3);
  await frame.locator("#preview").click();
  await status("4 new bookmarks");
  assert.equal((await bookmarks()).length, 1);
  await frame.getByLabel("Other").uncheck();
  assert.ok(await frame.locator("#import").isHidden(), "folder changes invalidate the previous preview");
  await frame.getByLabel("Unfiled bookmarks").uncheck();
  await frame.locator("#preview").click();
  await status("2 new bookmarks");
  assert.doesNotMatch(calls.at(-1).input.html, /other\.example|unfiled\.example/);
  assert.equal(calls.at(-1).input.dryRun, true);
  await frame.locator("#import").click();
  await status("did not approve");
  assert.equal((await bookmarks()).length, 1);
  review = "allowed";
  await frame.locator("#import").click();
  await status("Imported 2");
  assert.equal((await bookmarks()).filter(b => b.folder === "Work & Notes").length, 2);
  await add("https://after.example/");
  await frame.locator("#undo").click();
  await status("Removed 2");
  assert.deepEqual((await bookmarks()).map(b => b.url).sort(), ["https://after.example/", "https://already.example/"]);
  await frame.locator("#preview").click();
  await status("2 new bookmarks");
  await page.evaluate(() => frames[0].postMessage({ mini: 1, type: "context", context: { workspace: "local:new" } }, "*"));
  await status("Choose an export");
  assert.equal(await file.inputValue(), "");
  assert.ok(await frame.locator("#import").isHidden());
  assert.deepEqual(errors, []);
});
