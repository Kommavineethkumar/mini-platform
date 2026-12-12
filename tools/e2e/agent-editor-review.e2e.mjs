// CUT-B AC-2. Run with the built shell and app packages from the repository root:
// MINI_KEYSTORE=keyfile MINI_HOME="$(mktemp -d)" MINI_DEV_UI=$PWD/ui/shell/dist CHROME=/usr/bin/google-chrome node tools/e2e/agent-editor-review.e2e.mjs --binary target/debug/mini
// Seed a waiting tool step so the real Agent request card can be exercised without a model.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { check, done, startRealHost, shots, snap } from "./lib.mjs";

const fixture = "cut-b-ac2-agent-editor-review";
const agent = "dev.mini.agent";
const editor = "dev.mini.editor";
const path = "notes.md";
const before = "Original note";
const after = "Reviewed note";
const diff = `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-${before}\n+${after}\n`;
const conversationId = fixture + "-chat";
const runId = fixture + "-run";
const id = fixture + "-step";
let binary;
let identified = false;
await check("identifies the host binary", () => {
  const i = process.argv.indexOf("--binary");
  assert.ok(i > 0 && process.argv[i + 1], "Pass --binary target/debug/mini");
  binary = realpathSync(process.argv[i + 1]);
  const version = execFileSync(binary, ["--version"], { encoding: "utf8" }).trim();
  assert.match(version, /^mini\s+\S+/);
  const sha256 = createHash("sha256").update(readFileSync(binary)).digest("hex");
  const record = JSON.stringify({ fixture, binary, version, sha256 }, null, 2);
  console.log(record);
  writeFileSync(join(shots, fixture + "-host.json"), record + "\n");
  identified = true;
});
if (!identified) done();

const host = await startRealHost(binary);
let browser;
const disk = join(host.workspace, path);
async function post(endpoint, body, token = host.shellToken) {
  const res = await fetch(host.url + endpoint, {
    method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  assert.ok(res.ok, `${endpoint} ${res.status}: ${JSON.stringify(data)}`);
  return data;
}

try {
  await check("installs Agent and Editor and restores a pending write into the Agent thread", async () => {
    await host.install(agent);
    await host.install(editor);
    assert.equal(existsSync(join(host.workspace, ".git")), false);
    writeFileSync(disk, before + "\n");
    const { token } = await post(`/api/v1/apps/${agent}/token`, {});
    const action = "editor.write.v1";
    const input = { path, content: after + "\n" };
    await post("/api/v1/rules", { actorKind: "any", actionPattern: action, decision: "ask" });
    const pending = await post("/api/v1/cap/actions.invoke/invoke", { action, input, task: runId, mode: "ask" }, token);
    assert.equal(pending.status, "pending");
    assert.ok(pending.request);
    const at = Date.now();
    const title = "Update notes.md";
    const step = { id, kind: "tool", title, action, input, startedAt: at, status: "waiting",
      request: pending.request, requestExpiresAt: pending.expiresAt, risk: "write_local",
      diff: { path, unified: diff, additions: 1, deletions: 1 } };
    const run = { id: runId, conversationId, title, prompt: title, status: "waiting", startedAt: at,
      mode: "ask", origin: "ui", research: false, maxSteps: 4, steps: [step], segments: [{ type: "step", stepId: id }],
      grantsUsed: [], sources: [], tokens: { inputTokens: 0, outputTokens: 0 } };
    const conv = { id: conversationId, title, createdAt: at, updatedAt: at, history: [],
      items: [{ kind: "user", id: "prompt", at, text: title }, { kind: "run", id: "turn", at, runId }] };
    for (const [key, value] of [[`run:${runId}`, run], [`conv:${conversationId}`, conv]]) {
      await post("/api/v1/cap/storage.kv/set", { key, value }, token);
    }
  });

  browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-proxy-server"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(10000);
  const appFrame = (app) => `iframe[data-item][src*="/apps/${app}/"]`;
  const frame = (app) => page.frameLocator(`.fl-host:not([data-hidden]) ${appFrame(app)}[src*="?view=main&"]:visible`);
  const card = frame(agent).locator('.req-card:has(.req[role="group"])');
  const panel = frame(editor).locator('section.review[aria-label="Proposed change to notes.md"]');

  await check("shows the pending question and its proposed diff in Agent", async () => {
    await page.goto(host.url);
    await page.locator("aside.sidebar").waitFor();
    await post("/api/v1/views/open", { appId: agent, viewId: "main", slot: "full-page", params: { conversationId } });
    // biome-ignore lint/performance/useDomNodeTextContent: Playwright Locator.innerText, the rendered text the reviewer sees
    assert.equal(await card.locator(".diff-path").innerText(), path);
    // biome-ignore lint/performance/useDomNodeTextContent: Playwright Locator.innerText, the rendered text the reviewer sees
    assert.ok((await card.locator(".diff-row.del").innerText()).endsWith(before));
    // biome-ignore lint/performance/useDomNodeTextContent: Playwright Locator.innerText, the rendered text the reviewer sees
    assert.ok((await card.locator(".diff-row.add").innerText()).endsWith(after));
    assert.equal(await page.locator(appFrame(editor)).count(), 0, "Editor must start unmounted");
    await snap(page, fixture + "-card");
  });

  await check("acts on the card and sends the corresponding run, step and diff", async () => {
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url() === host.url + "/api/v1/actions/invoke" &&
        r.request().method() === "POST" && r.request().postDataJSON()?.action === "editor.open.v1"),
      card.getByRole("button", { name: "Show the proposed change to notes.md in the Editor (read-only)", exact: true }).click(),
    ]);
    assert.deepEqual(response.request().postDataJSON().input, { path, review: { id, stepId: id, runId, path, diff, workspace: host.workspaceId } });
    const result = await response.json();
    assert.equal(result.status, "ok", JSON.stringify(result));
    assert.deepEqual(result.output, { opened: true, path, review: "shown" });
  });

  await check("shell opens the corresponding visible Editor review", async () => {
    try {
      await panel.waitFor();
      // A trial click checks visibility, stability and hit testing through the iframe without activating it.
      const file = panel.getByRole("status").getByText(path, { exact: true });
      await file.click({ trial: true });
      // biome-ignore lint/performance/useDomNodeTextContent: Playwright Locator.innerText, the rendered text the reviewer sees
      assert.equal(await panel.locator(".dr.del .tx").innerText(), before);
      // biome-ignore lint/performance/useDomNodeTextContent: Playwright Locator.innerText, the rendered text the reviewer sees
      assert.equal(await panel.locator(".dr.add .tx").innerText(), after);
      await panel.getByText(runId, { exact: true }).waitFor();
      // The panel does not render the step id yet (backlog). The request above verifies it.
      const target = frame(editor).owner();
      assert.ok(await target.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return !el.closest("[data-hidden]") && r.width > 0 && r.height > 0 &&
          r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
      }), "the Editor frame hosting the review must be on screen");
      await card.getByText("Shown in the Editor", { exact: false }).click({ trial: true });
      await snap(page, fixture + "-visible");
    } finally {
      await snap(page, fixture + "-after-click");
    }
  });

  await check("opening the review leaves notes.md unchanged", () => {
    assert.deepEqual(readFileSync(disk), Buffer.from(before + "\n"));
  });

  await check("Editor refuses a review for another workspace", async () => {
    const workspace = "local:other-ac2";
    const review = { id: id + "-other", runId: runId + "-other", path, diff, workspace };
    const response = await fetch(host.url + "/api/v1/actions/invoke", {
      method: "POST", headers: { Authorization: "Bearer " + host.shellToken, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "editor.open.v1", input: { path, review } }),
    });
    const result = await response.json();
    assert.equal(result.error?.message, `This change was proposed for workspace "${workspace}", but the Editor is showing "${host.workspaceId}".`);
    for (const mounted of page.frames().filter((f) => f.url().startsWith(host.url + "/apps/" + editor + "/"))) {
      assert.equal(await mounted.getByText(review.runId, { exact: true }).count(), 0);
    }
    assert.deepEqual(readFileSync(disk), Buffer.from(before + "\n"));
  });
} finally {
  try { await browser?.close(); } finally { await host.close(); }
}
done();
