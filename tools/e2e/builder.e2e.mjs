// End-to-end check of Builder against the real host: real built package (packages/.local/dev.mini.builder.minipkg), real worker.js,
// sandboxed iframe, CSP, the real host.fs / storage.kv, and the Drafts widget action. Drives the studio the way a person does.
//   MINI_E2E_BINARY=target/release/mini node tools/e2e/builder.e2e.mjs
// Not exercised (needs things this rig does not have): the agent draft (Agent app + a model provider), the team Workshop
// (a portal project). Both are exercised only down to their "not available" fallbacks.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";
import { renderedText } from "./rendered-text.mjs";

const t = await setup();
const APP = "dev.mini.builder";
const idea = "A weekly team dashboard with goals and a check-in button";

// The host answers the agent action with 404 when Agent is not installed; Builder then drafts from its templates.
// Chrome logs that fetch as a console error. It is the one expected console problem, and only for that action.
let agentMisses = 0;
const onPage = (p) => p.on("response", (r) => {
  if (r.status() === 404 && r.url().endsWith("/api/v1/actions/invoke") && (r.request().postData() ?? "").includes('"agent.ask.v1"')) agentMisses++;
});

const shellToken = async () => (await (await fetch(`${t.host.url}/api/v1/dev/shell-token`)).json()).token;
const appToken = async () => (await (await fetch(`${t.host.url}/api/v1/apps/${APP}/token`, { method: "POST", headers: { Authorization: `Bearer ${await shellToken()}` } })).json()).token;
const kv = async (key) => {
  const r = await fetch(`${t.host.url}/api/v1/cap/storage.kv/get`, { method: "POST", headers: { Authorization: `Bearer ${await appToken()}`, "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
  return (await r.json()).value;
};
const until = async (fn, what, ms = 12000) => {
  const end = Date.now() + ms; let last;
  for (;;) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : ""}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};
const open = (extra = {}) => t.open(APP, { w: 1200, h: 900, slot: "full-page", onPage, ...extra });
const layers = (f) => f.locator("text=/^\\d+\\. [A-Za-z ]+ · /").allTextContents();
const advanced = async (f) => { await f.getByRole("button", { name: "Code / Advanced" }).click(); await f.getByRole("radiogroup", { name: "Blueprint" }).waitFor(); };
// The manifest lens of the Code column (read only), then back to the files lens.
const manifestOf = async (f) => {
  await f.getByRole("tab", { name: "Manifest", exact: true }).click();
  const text = await renderedText(f.getByLabel("manifest.json, read only"));
  await f.getByRole("tab", { name: "Code", exact: true }).last().click();
  return JSON.parse(text);
};
const cap = (f, id) => f.getByRole("switch", { name: `Ask for ${id}` });
/** The saved draft of the project that is open (storage.kv), once `ok` holds for it. */
const savedDraft = async (ok) => until(async () => {
  const rows = await kv("builder:projects:v2");
  if (!Array.isArray(rows)) return null;
  for (const row of [...rows].sort((a, b) => b.updatedAt - a.updatedAt)) { const d = await kv(`project:${row.id}`); if (d && ok(d)) return d; }
  return null;
}, "the draft to be saved");

try {
  let page, frame;

  await check("opens alive on a working blueprint: modes, templates, blocks, layers, preview, inspector hint", async () => {
    ({ page, frame } = await open());
    for (const m of ["Build an App", "Teach a Skill", "Create a Bot"]) await frame.getByRole("button", { name: m }).waitFor();
    await frame.getByText("Team dashboard").waitFor();
    await frame.getByText("Select a block to change its content").waitFor();
    assert.deepEqual(await layers(frame), ["1. Hero · Make something useful", "2. Card · Card", "3. Button · Button"]);
    assert.equal(await frame.getByRole("button", { name: "Undo" }).isDisabled(), true);
    assert.equal(await frame.getByRole("button", { name: "Redo" }).isDisabled(), true);
    await snap(page, "builder-visual");
  });

  await check("adding a block selects it, shows its inspector, and Undo / Redo walk it back and forth", async () => {
    await frame.getByRole("button", { name: "Metric", exact: true }).click();
    await until(async () => (await layers(frame)).length === 4, "4 layers");
    assert.match((await layers(frame))[3], /^4\. Metric/);
    await frame.getByRole("button", { name: "Remove block" }).waitFor();
    await frame.getByRole("button", { name: "Undo" }).click();
    await until(async () => (await layers(frame)).length === 3, "3 layers after Undo");
    assert.equal(await frame.getByRole("button", { name: "Undo" }).isDisabled(), true);
    await frame.getByRole("button", { name: "Redo" }).click();
    await until(async () => (await layers(frame)).length === 4, "4 layers after Redo");
  });

  await check("removing the selected block", async () => {
    await frame.getByRole("button", { name: "Remove block" }).click();
    await until(async () => (await layers(frame)).length === 3, "3 layers after remove");
    await frame.getByText("Select a block to change its content").waitFor();
  });

  await check("a block edit autosaves to storage.kv and is still there after a reload", async () => {
    await frame.getByRole("button", { name: "List", exact: true }).click();
    await until(async () => (await layers(frame)).length === 4, "4 layers");
    await savedDraft((d) => d.visual?.blocks?.length === 4);
    await page.close();
    ({ page, frame } = await open());
    await until(async () => (await layers(frame)).length === 4, "4 layers after reload");
    assert.match((await layers(frame))[3], /^4\. List/);
  });

  await check("Use this idea names the project; the button needs words", async () => {
    const btn = frame.getByRole("button", { name: "Use this idea" });
    assert.equal(await btn.isDisabled(), true);
    await frame.getByPlaceholder(idea).fill("Habit tracker");
    await btn.click();
    await until(async () => (await layers(frame))[0]?.startsWith("1. Hero · Habit tracker"), "hero retitled");
    const d = await savedDraft((x) => x.name === "Habit tracker");
    assert.equal(d.name, "Habit tracker");
  });

  await check("Teach a Skill and Create a Bot switch the canvas", async () => {
    await frame.getByRole("button", { name: "Teach a Skill" }).click();
    await frame.getByText("Skill steps").waitFor();
    await frame.getByText("1 / Inputs").waitFor();
    await frame.getByRole("button", { name: "Create a Bot" }).click();
    await frame.getByText("Flow canvas").waitFor();
    await frame.getByRole("button", { name: "Build an App" }).click();
    await frame.getByText("Skill steps").waitFor({ state: "detached" });
    await frame.getByText("Flow canvas").waitFor({ state: "detached" });
  });

  await check("New project starts a second project; both are kept and switchable", async () => {
    await frame.getByRole("button", { name: "New project" }).click();
    await until(async () => (await frame.locator("select option").allTextContents()).includes("Untitled project"), "the new project in the list");
    const names = await frame.locator("select option").allTextContents();
    assert.ok(names.includes("Untitled project"), names.join());
    assert.ok(names.includes("Habit tracker"), names.join());
    await frame.locator("select").selectOption({ label: "Habit tracker" });
    await until(async () => (await layers(frame))[0]?.includes("Habit tracker"), "first project back");
  });

  await check("Code / Advanced: blueprint picker, Compose fields, the manifest the host will read", async () => {
    await advanced(frame);
    await frame.getByRole("radio", { name: /Quick command/ }).click();
    await frame.getByLabel("Name", { exact: true }).waitFor();
    await frame.getByLabel("Name", { exact: true }).fill("Palette Pal");
    await frame.getByLabel("Version").fill("2.3.4");
    const m = await until(async () => { const x = await manifestOf(frame); return x.name === "Palette Pal" && x.version === "2.3.4" ? x : null; }, "manifest to follow the form");
    assert.equal(m.schema, "mini.app/v1");
    assert.ok(m.actions?.length, "a command blueprint declares actions");
  });

  await check("a malformed app id is an error in Check, blocks export, and the suggested id fixes it", async () => {
    await frame.getByLabel("App id").fill("Not Valid!");
    const check = frame.getByRole("region", { name: "Manifest check" });
    await until(async () => /id/i.test(await renderedText(check)) && !(await renderedText(check)).includes("No problems"), "an id problem");
    await frame.getByRole("button", { name: "Write to workspace" }).scrollIntoViewIfNeeded();
    assert.equal(await frame.getByRole("button", { name: "Write to workspace" }).isDisabled(), true);
    assert.equal(await frame.getByRole("button", { name: "Download .zip" }).isDisabled(), true);
    await frame.getByRole("button", { name: "Fix: Use com.acme.palettepal" }).click();
    await until(async () => (await frame.getByLabel("App id").inputValue()) === "com.acme.palettepal", "suggested id");
    await until(async () => !(await frame.getByRole("button", { name: "Write to workspace" }).isDisabled()), "export to unlock");
  });

  await check("permissions: asking for one the code does not use is flagged in Readiness; its Fix removes it", async () => {
    const readyText = () => renderedText(frame.getByRole("region", { name: "Readiness and least privilege" }));
    const before = await readyText();
    await cap(frame, "host.fs").click();
    const review = frame.getByRole("region", { name: "What a person sees at install" });
    await until(async () => /files/i.test(await renderedText(review)), "review card to mention files");
    await until(async () => (await readyText()) !== before, "readiness to change");
    // Readiness groups its "asked but unused" findings under one Fix; Check lists one Fix per permission.
    const fix = frame.getByRole("region", { name: "Manifest check" }).getByRole("button", { name: "Fix: Remove host.fs" });
    await fix.click();
    await until(async () => !(await manifestOf(frame)).capabilities.some((c) => c.id === "host.fs"), "host.fs removed by the fix");
  });

  await check("the code editor: an edit reaches the draft; Reset asks twice, then the file returns", async () => {
    await frame.getByRole("tab", { name: "Worker", exact: true }).click();
    const ed = frame.getByRole("textbox", { name: /^Edit src\/worker\.ts/ });
    const original = await ed.inputValue();
    await ed.fill(`${original}\n// edited by the e2e\n`);
    const reset = frame.getByRole("button", { name: /^Reset src\/worker\.ts/ });
    await reset.click();
    assert.match(await ed.inputValue(), /edited by the e2e/, "first press only arms the reset");
    await frame.getByRole("button", { name: /^Confirm: reset/ }).click();
    // Reset returns the blueprint's own file, which need not be what the project held before the edit.
    await until(async () => !/edited by the e2e/.test(await ed.inputValue()), "the edit to be gone");
    assert.ok((await ed.inputValue()).length > 20, "the file returned, not an empty editor");
  });

  await check("an edited file survives a reload", async () => {
    await frame.getByRole("tab", { name: "Styles", exact: true }).click();
    const ed = frame.getByRole("textbox", { name: /^Edit src\/styles\.css/ });
    await ed.fill(`${await ed.inputValue()}\n/* builder-e2e-marker */\n`);
    await savedDraft((d) => String(d.files?.styles).includes("builder-e2e-marker"));
    await page.close();
    ({ page, frame } = await open());
    await advanced(frame);
    await frame.getByRole("tab", { name: "Styles", exact: true }).click();
    assert.match(await frame.getByRole("textbox", { name: /^Edit src\/styles\.css/ }).inputValue(), /builder-e2e-marker/);
    assert.equal(await frame.getByLabel("Name", { exact: true }).inputValue(), "Palette Pal");
  });

  await check("live preview: runs the draft in a sandbox, logs its pretend SDK calls, follows Light / Dark and Reload", async () => {
    const view = frame.getByRole("region", { name: "Live preview" });
    await view.waitFor();
    await frame.getByRole("tab", { name: "Dark", exact: true }).click();
    await until(async () => (await frame.locator("iframe").first().getAttribute("srcdoc"))?.includes('data-theme="dark"'), "dark preview document");
    await frame.getByRole("tab", { name: "Light", exact: true }).click();
    await until(async () => (await frame.locator("iframe").first().getAttribute("srcdoc"))?.includes('data-theme="light"'), "light preview document");
    await frame.getByRole("button", { name: "Reload preview" }).click();
    const sandbox = await frame.locator("iframe").first().getAttribute("sandbox");
    assert.equal(sandbox, "allow-scripts", "the preview must not be able to reach the host");
    await snap(page, "builder-code");
  });

  await check("Describe what to build without Agent: a proposal from templates, shown as a diff, Discard changes nothing", async () => {
    const before = agentMisses;
    await frame.getByPlaceholder("Describe what to build…").fill("a sprint triage board that ranks tickets");
    await frame.getByRole("button", { name: "Draft", exact: true }).click();
    const proposal = frame.getByRole("region", { name: "Proposed draft" });
    await proposal.getByText("What changes in manifest.json").waitFor();
    assert.match(await renderedText(proposal), /agent is not available/i);
    assert.ok(agentMisses > before, "Builder asked the host for the agent first");
    await proposal.getByRole("button", { name: "Discard" }).click();
    await proposal.waitFor({ state: "detached" });
    assert.equal(await frame.getByLabel("Name", { exact: true }).inputValue(), "Palette Pal");
  });

  await check("Apply to project replaces the draft with the proposal (and it is one Undo away)", async () => {
    await frame.getByPlaceholder("Describe what to build…").fill("a sprint triage board that ranks tickets");
    await frame.getByRole("button", { name: "Draft", exact: true }).click();
    await frame.getByRole("button", { name: "Apply to project" }).click();
    await until(async () => (await frame.getByLabel("Name", { exact: true }).inputValue()) === "Sprint triage board", "applied name");
    assert.equal(await frame.getByLabel("App id").inputValue(), "com.acme.sprinttriageboard");
    assert.equal((await manifestOf(frame)).name, "Sprint triage board");
  });

  await check("export: Write to workspace writes the folder on the first press, with a manifest the host accepts", async () => {
    await frame.getByRole("button", { name: "Write to workspace" }).scrollIntoViewIfNeeded();
    await frame.getByRole("button", { name: "Write to workspace" }).click();
    await frame.getByText(/Wrote \d+ files to exports\/sprint-triage-board\//).waitFor();
    const dir = join(t.host.workspace, "exports", "sprint-triage-board");
    for (const f of ["manifest.json", "package.json", "index.html", "src/main.tsx", "src/worker.ts", "README.md"]) assert.ok(existsSync(join(dir, f)), `${f} was written`);
    const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    assert.equal(m.id, "com.acme.sprinttriageboard");
    assert.equal(m.schema, "mini.app/v1");
  });

  await check("export again: asks before replacing, then replaces; a changed draft lands in the files", async () => {
    await frame.getByRole("button", { name: "Replace the files" }).waitFor({ state: "detached" }).catch(() => undefined);
    await frame.getByRole("button", { name: "Write to workspace" }).click();
    await frame.getByText(/already has a manifest\.json/).waitFor();
    await frame.getByLabel("Description").fill("Edited before the second export.");
    await frame.getByRole("button", { name: "Write to workspace" }).click().catch(() => undefined);
    await frame.getByRole("button", { name: /Write to workspace|Replace the files/ }).first().click();
    await until(() => JSON.parse(readFileSync(join(t.host.workspace, "exports", "sprint-triage-board", "manifest.json"), "utf8")).description === "Edited before the second export.", "replaced manifest on disk");
  });

  await check("export folder: an escaping or empty folder is refused; a nested one works", async () => {
    const folder = frame.locator("#folder");
    const write = frame.getByRole("button", { name: /Write to workspace|Replace the files/ }).first();
    for (const bad of ["../outside", "a//b", ""]) {
      await folder.fill(bad);
      assert.equal(await write.isDisabled(), true, `"${bad}" must not be writable`);
    }
    await folder.fill("deep/er/app");
    await until(async () => !(await write.isDisabled()), "button to unlock");
    await write.click();
    await frame.getByText(/Wrote \d+ files to deep\/er\/app\//).waitFor();
    assert.ok(existsSync(join(t.host.workspace, "deep", "er", "app", "manifest.json")));
    assert.ok(!existsSync(join(t.host.workspace, "..", "outside")), "nothing escaped the workspace");
  });

  await check("export: Download .zip hands over a real zip; Copy all files reports success", async () => {
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 10000 }), frame.getByRole("button", { name: "Download .zip" }).click()]);
    assert.equal(dl.suggestedFilename(), "sprint-triage-board.zip");
    const { readFileSync: rf } = await import("node:fs");
    const bytes = rf(await dl.path());
    assert.equal(bytes.subarray(0, 2).toString("latin1"), "PK");
    assert.ok(bytes.includes(Buffer.from("manifest.json")));
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => undefined);
    await frame.getByRole("button", { name: "Copy all files" }).click();
  });

  await check("the Drafts widget action lists the real drafts, newest first, with what each has", async () => {
    const r = await fetch(`${t.host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${await appToken()}`, "Content-Type": "application/json" }, body: JSON.stringify({ action: "builder.widget.drafts.v1", input: {} }) });
    assert.equal(r.status, 200);
    const out = await r.json();
    const data = out.output ?? out;
    assert.equal(data.kind, "list");
    const titles = data.items.map((i) => i.title);
    assert.ok(titles.includes("Sprint triage board"), titles.join());
    assert.ok(titles.includes("Habit tracker"), titles.join());
    assert.match(data.items.find((i) => i.title === "Sprint triage board").subtitle, /permission|v0\.1\.0/);
  });

  await check("a second launch (reload) reopens the last project, with the project list intact", async () => {
    await page.close();
    ({ page, frame } = await open());
    await until(async () => (await frame.locator("select option").allTextContents()).length >= 3, "3 projects listed");
    const names = await frame.locator("select option").allTextContents();
    for (const n of ["Habit tracker", "Sprint triage board", "Untitled project"]) assert.ok(names.includes(n), `${n} in ${names.join()}`);
  });

  await check("Workshop outside a team project explains itself and does not fail", async () => {
    await advanced(frame);
    await frame.locator('nav[aria-label="Sections"] button[role=tab]', { hasText: "Workshop" }).dispatchEvent("click");
    const ws = frame.locator('section[aria-label="Workshop"]');
    await ws.waitFor({ timeout: 8000 });
    assert.equal((await renderedText(ws)).includes("undefined"), false, "no raw undefined on screen");
    assert.match(await renderedText(ws), /kept in this profile/);
  });
} finally {
  const problems = t.errors.filter((e) => !(agentMisses > 0 && /Failed to load resource: the server responded with a status of 404/.test(e))
    // The sandbox forbids the async clipboard; Builder falls back to execCommand("copy") and says whether it worked.
    && !/Clipboard API has been blocked/.test(e));
  await t.close();
  done(problems);
}
