#!/usr/bin/env node
// Real host + linked Agent/Recipes + scripted local model; uses an isolated profile.
// MINI_HOST_BIN=/path/to/headless/mini CHROME=/path/to/chrome node apps/agent/test/e2e/bot.e2e.mjs
// The gate runs it as tools/e2e/bot.e2e.mjs and names the binary in MINI_E2E_BINARY. It needs the built Agent,
// Recipes and Notes (`pnpm build`).
// The profile is printed and deliberately retained for inspection/owner-directed cleanup.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createNetServer } from "node:net";
import { createRequire } from "node:module";
import { startMockModel } from "./mock-model.mjs";
import { waitForNoClaim } from "./claim-wait.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const agentVersion = JSON.parse(readFileSync(resolve(root, "apps/agent/dist/manifest.json"), "utf8")).version;
const { chromium } = createRequire(root + "/package.json")("playwright-core");
const base = process.env.TMPDIR || resolve(homedir(), ".hermes/cache/scratch");
const profile = mkdtempSync(base + "/bot-host-");
const bin = process.env.MINI_HOST_BIN || process.env.MINI_E2E_BINARY || resolve(root, "target/debug/mini");
const port = await new Promise((r) => {
  const s = createNetServer();
  s.listen(0, "127.0.0.1", () => {
    const p = s.address().port;
    s.close(() => r(p));
  });
});
const host = `http://127.0.0.1:${port}`;
const model = await startMockModel(0);
let proc, browser, server;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const start = async () => {
  proc = spawn(
    bin,
    ["serve", "--dev", "--profile", profile, "--port", String(port)],
    {
      env: { ...process.env, MINI_HOME: profile, MINI_KEYSTORE: "keyfile" },
      stdio: "ignore",
    },
  );
  for (let i = 0; i < 100; i++) {
    try {
      if (await fetch(host + "/api/v1/status")) return;
    } catch {}
    await sleep(100);
  }
  throw Error("host failed");
};
const stop = async () => {
  if (proc) {
    proc.kill("SIGTERM");
    await new Promise((r) => proc.once("exit", r));
    proc = null;
  }
};
try {
  await start();
  let token = (await (await fetch(host + "/api/v1/dev/shell-token")).json())
    .token;
  const api = async (method, path, body, t = token) => {
    const r = await fetch(host + "/api/v1" + path, {
      method,
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + t,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const v = await r.json();
    if (!r.ok) throw Error(path + " " + r.status + " " + JSON.stringify(v));
    return v;
  };
  for (const app of ["agent", "recipes", "notes"])
    await api("POST", "/dev/link", { path: root + "/apps/" + app + "/dist" });
  await api("POST", "/models/providers", {
    id: "mock",
    kind: "openai_compatible",
    baseUrl: `http://127.0.0.1:${model.port}/v1`,
    models: ["mock-agent-1"],
    default: true,
  });
  const ctx = await api("GET", "/contexts");
  console.log("workspace", ctx.active.workspace);
  const workspace = ctx.active.workspace;
  let appToken = (
    await api("POST", "/apps/dev.mini.agent/token", { instance: "test" })
  ).token;
  server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(
      `<!doctype html><iframe id="f" style="width:1200px;height:850px" sandbox="allow-scripts allow-forms allow-modals" src="${host}/apps/dev.mini.agent/${agentVersion}/ui/index.html?view=main&instance=test"></iframe><script>addEventListener('message',e=>{let m=e.data;if(m?.mini===1&&m.type==='hello')e.source.postMessage({mini:1,type:'init',re:m.id,hostUrl:${JSON.stringify(host)},token:${JSON.stringify(appToken)},app:{id:'dev.mini.agent',version:${JSON.stringify(agentVersion)}},view:{id:'main',instance:'test',slot:'pane'},context:{workspace:${JSON.stringify(workspace)}},theme:'light',settings:{}},'*')})</script>`,
    );
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  // The host serves an app's files only to a page of its own origin, so the harness page is answered from the
  // host's own address (the browser fetches it from the local server) rather than shown from the server's port.
  const openHarness = async (pg) => {
    await pg.route(host + "/__harness", async (route) => {
      const body = await (await fetch("http://127.0.0.1:" + server.address().port)).text();
      await route.fulfill({ status: 200, contentType: "text/html", body });
    });
    await pg.goto(host + "/__harness");
  };
  browser = await chromium.launch({
    executablePath:
      process.env.CHROME ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
    viewport: { width: 1300, height: 900 },
  });
  page.on("pageerror", (e) => console.log("PAGEERROR", String(e)));
  await openHarness(page);
  const f = page.frameLocator("#f");
  await f.locator("#ag-input").waitFor({ timeout: 15000 });
  await sleep(1000);
  // Hosted in a shell frame the chat list starts closed: open it to reach the bots.
  await f.getByRole("button", { name: "Show chats" }).click();
  await f.getByRole("button", { name: "More ways to start" }).click();
  await f.getByRole("menuitem", { name: "New bot" }).click();
  console.log("after click", await f.locator("body").innerText());
  // The create flow is four steps (Start, Identity, Behaviour, First words):
  // the name is asked for on Identity, the role and instructions on Behaviour,
  // and the bot can be created from any step after the first.
  const next = f.getByRole("button", { name: "Next", exact: true });
  await next.click();
  await f.getByLabel("Bot name").fill("Scout");
  await next.click();
  await f.getByLabel("Role", { exact: true }).fill("Field researcher");
  await f
    .getByLabel("Instructions", { exact: true })
    .fill("Always respond concisely");
  await f.getByRole("button", { name: "Create bot" }).click();
  await sleep(1000);
  console.log("UI body", await f.locator("body").innerText());
  await f
    .getByText("Scout", { exact: true })
    .first()
    .waitFor({ timeout: 5000 });
  console.log("UI created bot");
  const kv = async (key) =>
    api("POST", "/cap/storage.kv/get", { key }, appToken);
  const idx = (await kv("conversations")).value;
  const id = idx.find((x) => x.title === "Scout").id;
  console.log("bot id", id);
  await f.locator("#ag-input").fill("Hello");
  await f.locator("#ag-input").press("Enter");
  let uiOwner;
  for (let i = 0; i < 100; i++) {
    const lock = (await kv("conv-lock:" + id)).value;
    if (lock?.id?.startsWith("run_") && model.calls.some(c => JSON.stringify(c.messages).includes("Hello"))) { uiOwner = lock; break; }
    await sleep(20);
  }
  if (!uiOwner) throw Error("UI run claim and model call not observed");
  console.log("UI run owner", JSON.stringify(uiOwner));
  const conflict = await fetch(host + "/api/v1/actions/invoke", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + token,
    },
    body: JSON.stringify({
      action: "agent.ask.v1",
      input: {
        prompt: "overlap",
        conversationId: id,
        mustExist: true,
        mode: "read",
      },
      waitMs: 30000,
    }),
  });
  const conflictBody = await conflict.json();
  if (conflict.ok || conflictBody.error?.code !== "conflict")
    throw Error("overlap was not refused: " + JSON.stringify(conflictBody));
  console.log("concurrent UI/worker overlap refused");
  await f
    .getByText(/Hello! I'm Mini's agent/)
    .first()
    .waitFor({ timeout: 30000 });
  console.log("UI chat completed");
  if (
    !model.calls.some(
      (c) =>
        JSON.stringify(c.messages).includes("Field researcher") &&
        JSON.stringify(c.messages).includes("Always respond concisely"),
    )
  )
    throw Error("role absent UI request");
  await waitForNoClaim(async () => (await kv("conv-lock:" + id)).value, sleep);
  const uiRun = (await kv("run:" + uiOwner.id)).value;
  let outbox;
  for (let i = 0; i < 100; i++) {
    outbox = (await kv("send-outbox:" + id)).value;
    if (Array.isArray(outbox) && outbox.length === 0) break;
    await sleep(100);
  }
  if (uiRun?.status !== "done" || !Array.isArray(outbox) || outbox.length) throw Error("UI run did not finish and acknowledge its journal");
  // Prove a real host-held metadata claim is not mistaken for a release.
  await waitForNoClaim(async () => (await kv("conv-lock:" + id)).value, sleep);
  const probe = { id: "e2e-metadata-probe", at: Date.now() };
  const exchange = (expected, replacement) => api("POST", "/cap/storage.kv/compareExchange", {
    key: "conv-lock:" + id, expected, replacement, expectedWorkspace: workspace,
  }, appToken);
  const absent = { present: false }, held = { present: true, value: probe };
  // The page's own bookkeeping after a reply can take the claim for a moment between the wait
  // above and this exchange, so the probe waits its turn; it must still win within the bound.
  let acquired = false;
  for (let attempt = 0; attempt < 30 && !acquired; attempt++) {
    acquired = (await exchange(absent, held)).swapped;
    if (!acquired) await waitForNoClaim(async () => (await kv(`conv-lock:${id}`)).value, sleep);
  }
  if (!acquired) throw Error("metadata probe could not acquire claim");
  try {
    let rejected = false;
    try { await waitForNoClaim(async () => (await kv("conv-lock:" + id)).value, sleep, 2); }
    catch (e) { if (!String(e).includes("claim remained")) throw e; rejected = true; }
    if (!rejected) throw Error("held real-host metadata claim incorrectly passed");
    console.log("negative proof: real held metadata claim rejected");
  } finally {
    if (!(await exchange(held, absent)).swapped) throw Error("metadata probe ownership changed");
  }
  const result = await api("POST", "/actions/invoke", {
    action: "agent.ask.v1",
    input: {
      prompt: "Scheduled hello",
      conversationId: id,
      mustExist: true,
      mode: "read",
    },
    waitMs: 30000,
  });
  if (result.status !== "ok" || result.output.status !== "done")
    throw Error("worker " + JSON.stringify(result));
  console.log("worker done", result.output.status);
  if (
    !model.calls.some(
      (c) =>
        JSON.stringify(c.messages).includes("Scheduled hello") &&
        JSON.stringify(c.messages).includes("Field researcher"),
    )
  )
    throw Error("role absent worker");
  await waitForNoClaim(async () => (await kv("conv-lock:" + id)).value, sleep);
  // Reopen the worker-updated conversation and wait for the UI's mark-seen edit.
  await f.locator(".row button").filter({ hasText: "Scout" }).click();
  let seen;
  for (let i = 0; i < 100; i++) {
    seen = (await kv("conv:" + id)).value;
    if (seen?.doneAt && seen.seenAt >= seen.doneAt) break;
    await sleep(100);
  }
  if (!seen?.doneAt || !(seen.seenAt >= seen.doneAt)) throw Error("worker update not marked seen");
  await waitForNoClaim(async () => (await kv("conv-lock:" + id)).value, sleep);
  await f.locator("#ag-input").fill("Make a note: integration proof");
  await f.locator("#ag-input").press("Enter");
  let request;
  for (let i = 0; i < 200 && !request; i++) {
    const pending = await api("GET", "/requests?status=pending");
    request = (
      Array.isArray(pending) ? pending : (pending.requests ?? [])
    ).find((x) => x.action === "notes.create.v1");
    if (!request) await sleep(100);
  }
  if (!request) { console.log("approval diagnostic UI", await f.locator("body").innerText()); console.log("approval diagnostic calls", model.calls.length); throw Error("expected note approval request"); }
  await api("POST", `/requests/${request.id}/decide`, {
    decision: "allow_task",
  });
  await f
    .getByText(/Saved it as a new note/)
    .first()
    .waitFor({ timeout: 30000 });
  await waitForNoClaim(async () => (await kv("conv-lock:" + id)).value, sleep);
  const notes = await api("POST", "/actions/invoke", {
    action: "notes.list.v1",
    input: {},
    waitMs: 30000,
  });
  const count = (notes.output?.notes ?? []).filter((n) =>
    n.text?.includes("integration proof"),
  ).length;
  if (count !== 1) {
    console.log("notes diagnostic", JSON.stringify(notes.output));
    throw Error("expected exactly one approved note, found " + count);
  }
  console.log("approved bot action executed once");
  const created = await api("POST", "/actions/invoke", {
    action: "recipes.routine.create.v1",
    input: {
      conversationId: id,
      prompt: "Responsibility check",
      every: 60,
      mode: "read",
      notify: "none",
    },
    waitMs: 30000,
  });
  if (created.status !== "ok")
    throw Error("routine create " + JSON.stringify(created));
  const rid = created.output.routine.id;
  // Fired once, straight after the last reply: the page's bookkeeping then briefly holds the bot's claim as a metadata edit,
  // and the Agent's turn waits that out (waitForMetadataClaim) rather than the routine being recorded as skipped.
  const fired = await api("POST", "/actions/invoke", {
    action: "recipes.routine.run.v1",
    input: { id: rid, wait: true },
    waitMs: 60000,
  });
  console.log("routine result", JSON.stringify(fired));
  if (fired.status !== "ok" || fired.output.record?.status !== "ok")
    throw Error("routine did not succeed");
  if (
    !model.calls.some(
      (c) =>
        JSON.stringify(c.messages).includes("Responsibility check") &&
        JSON.stringify(c.messages).includes("Field researcher"),
    )
  )
    throw Error("routine role missing");
  console.log("real scheduler run-now completed read-only");
  await waitForNoClaim(async () => (await kv("conv-lock:" + id)).value, sleep);
  const saved = (await kv("conv:" + id)).value;
  if (saved.botRole !== "Field researcher" || !saved.history.length)
    throw Error("missing persistent conversation");
  console.log("persisted role/history and released lock");
  await browser.close();
  browser = null;
  await stop();
  await start();
  token = (await (await fetch(host + "/api/v1/dev/shell-token")).json()).token;
  const app2 = (
    await api("POST", "/apps/dev.mini.agent/token", { instance: "after" })
  ).token;
  const restored = await api(
    "POST",
    "/cap/storage.kv/get",
    { key: "conv:" + id },
    app2,
  );
  if (
    restored.value.botRole !== "Field researcher" ||
    !restored.value.history.length
  )
    throw Error("restart lost data");
  console.log("host restart preserved role and history");
  appToken = app2;
  browser = await chromium.launch({
    executablePath:
      process.env.CHROME ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    args: ["--no-sandbox"],
  });
  const p2 = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  await openHarness(p2);
  const f2 = p2.frameLocator("#f");
  await f2.getByRole("button", { name: "Show chats" }).click({ timeout: 15000 });
  await f2
    .getByText("Scout", { exact: true })
    .first()
    .click({ timeout: 15000 });
  // A hand-off is for the chat that is open: wait until the reopened chat has settled before handing one in.
  await f2.locator("#ag-input").waitFor({ timeout: 15000 });
  await f2.getByText("Responsibility check", { exact: true }).first().waitFor({ timeout: 15000 });
  await sleep(1000);
  await p2.evaluate(() => document.querySelector("#f").contentWindow.postMessage({ mini: 1, type: "command", name: "view.params", args: { params: { attachments: [{ kind: "terminal", label: "Crash attachment", text: "private crash context" }] } } }, "*"));
  await f2.getByText("Crash attachment", { exact: true }).first().waitFor();
  await f2.locator("#ag-input").fill("Crash during model call");
  await f2.locator("#ag-input").press("Enter");
  let beforeCrash;
  for (let i = 0; i < 100; i++) {
    const value = (
      await api("POST", "/cap/storage.kv/get", { key: "conv-lock:" + id }, app2)
    ).value;
    if (
      value?.id?.startsWith("run_") &&
      model.calls.some((c) =>
        JSON.stringify(c.messages).includes("Crash during model call"),
      )
    ) {
      beforeCrash = value;
      break;
    }
    await sleep(20);
  }
  if (!beforeCrash) throw Error("crash did not reach the claimed model call");
  const beforeKillOutbox = (await kv("send-outbox:" + id)).value;
  if (!beforeKillOutbox?.some((q) => q.text === "Crash during model call" && q.attachments?.some((a) => a.text === "private crash context"))) throw Error("outbox missing before crash");
  const callsBeforeRestart = model.calls.length;
  proc.kill("SIGKILL");
  await new Promise((r) => proc.once("exit", r));
  proc = null;
  await browser.close();
  browser = null;
  await start();
  token = (await (await fetch(host + "/api/v1/dev/shell-token")).json()).token;
  appToken = (
    await api("POST", "/apps/dev.mini.agent/token", { instance: "recovery" })
  ).token;
  const afterCrash = (
    await api(
      "POST",
      "/cap/storage.kv/get",
      { key: "conv-lock:" + id },
      appToken,
    )
  ).value;
  if (JSON.stringify(beforeCrash) !== JSON.stringify(afterCrash))
    throw Error("crash lost claim");
  const afterKillOutbox = (await kv("send-outbox:" + id)).value;
  if (!afterKillOutbox?.some((q) => q.text === "Crash during model call" && q.attachments?.some((a) => a.text === "private crash context"))) throw Error("crash lost outbox");
  browser = await chromium.launch({
    executablePath:
      process.env.CHROME ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    args: ["--no-sandbox"],
  });
  const p3 = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  p3.on("response", async (r) => {
    if (r.status() >= 400)
      console.log(
        "recovery HTTP",
        r.status(),
        r.url(),
        (await r.text().catch(() => "")).slice(0, 200),
      );
  });
  p3.on("pageerror", (e) => console.log("recovery pageerror", String(e)));
  p3.on("requestfailed", (r) =>
    console.log("recovery requestfailed", r.url(), r.failure()?.errorText),
  );
  p3.on("console", (m) => {
    if (m.type() === "error") console.log("recovery console", m.text());
  });
  await openHarness(p3);
  const f3 = p3.frameLocator("#f");
  try {
    await f3.getByRole("button", { name: "Show chats" }).click({ timeout: 15000 });
    await f3
      .getByText("Scout", { exact: true })
      .first()
      .click({ timeout: 15000 });
  } catch (e) {
    console.log(
      "recovery UI",
      await f3
        .locator("body")
        .innerText()
        .catch(() => "unavailable"),
    );
    console.log(
      "recovery index",
      JSON.stringify((await kv("conversations")).value),
    );
    throw e;
  }
  // The run had started when the host was killed, so the message may have reached the bot: Mini keeps it, does not
  // send it again, and only gives it back once the hold is released and the person says it was not sent.
  await f3.getByText(/A message to .* may already have been sent/).waitFor();
  const restore = f3.getByRole("button", { name: "Not sent: restore to composer" });
  if (!(await restore.isDisabled())) throw Error("restore offered while the bot is still held");
  if (model.calls.length !== callsBeforeRestart) throw Error("recovery replayed message");
  await f3.getByText(/is still marked as busy/).waitFor();
  await f3.getByRole("checkbox", { name: /I know what held .* has stopped/ }).check();
  await f3.getByRole("button", { name: "Release hold" }).click();
  await f3.getByText(/Hold released\./).waitFor();
  if (
    (
      await api(
        "POST",
        "/cap/storage.kv/get",
        { key: "conv-lock:" + id },
        appToken,
      )
    ).value !== null
  )
    throw Error("recovery did not clear");
  console.log(
    "SIGKILL retained claim; explicit recovery UI cleared observed claim",
  );
  await f3.getByRole("checkbox", { name: /I checked: it was not sent/ }).check();
  await restore.click();
  for (let i = 0; i < 100 && await f3.locator("#ag-input").inputValue() !== "Crash during model call"; i++) await sleep(50);
  if (await f3.locator("#ag-input").inputValue() !== "Crash during model call") throw Error("recovery did not restore composer");
  await f3.getByText("Crash attachment", { exact: true }).first().waitFor();
  if (model.calls.length !== callsBeforeRestart) throw Error("recovery replayed message");
  console.log("kept message restored to the composer with its attachment, not sent again");
  console.log("PASS");
} finally {
  if (browser) await browser.close();
  if (server) server.close();
  model.server.close();
  await stop();
  console.log("profile", profile);
}
