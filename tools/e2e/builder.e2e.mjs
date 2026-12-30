// Builder on the real host, in Mini's own window, the way a person goes through it (about a minute): the real built package, worker,
// frame rules, files and storage. First an app from a template, on the pages around it: its blocks, details, permissions, code, preview
// and export. Then an app from a sentence: a part changed by hand, its history, the pages for developers, and Start's list of apps.
//   MINI_E2E_BINARY=target/debug/mini node tools/e2e/builder.e2e.mjs
// What other checks cover is left to them: saving (builder-saves), the records of an app (builder-saved-data), publishing and sharing
// (builder-update, builder-share), drawings and themes (builder-drawing).
// Not exercised: a model writing the app (a stand-in on this computer answers with a fixed page), and a project's reviews with a team.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";
import { renderedText } from "./rendered-text.mjs";

const PLAN = `APP: Orders - a list the team keeps together.
FOR: A small team.
DATA: a table of orders: who, paid.
VIEWS: One view: the list.
SCREEN: The list, and a field to add to it.
FEATURES:
- Add puts it in the list.
MINI: Permissions: "storage.kv".
DONE WHEN: Adding a name shows it in the list.`;
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Orders</title></head><body><main class="page"><h1>Orders</h1>
<form id="add" class="toolbar"><input id="who" class="field grow" aria-label="Name" placeholder="Name"><button class="button primary">Add</button></form><ul id="list" class="list"></ul></main>
<script type="application/json" data-mini-tables>{"orders":{"one":"order","title":"who","fields":{"who":"text!","paid":"yesno"}}}</script>
<script>
const orders = mini.table("orders"), list = document.getElementById("list");
function draw() { list.replaceChildren(...orders.all().map((o) => { const li = document.createElement("li"); li.className = "item"; li.textContent = o.who; return li; })); }
orders.onChange(draw); draw();
document.getElementById("add").addEventListener("submit", (e) => { e.preventDefault(); const who = document.getElementById("who"); if (who.value.trim()) orders.add({ who: who.value.trim() }); who.value = ""; });
</script></body></html>`;
const BUILD = `@@SAY Orders is ready.\n@@APP\n${JSON.stringify({ name: "Orders", description: "Orders for the team.", icon: "list", permissions: ["storage.kv"] })}\n@@END\n${PAGE}\n`;

const model = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => { body += d; });
  req.on("end", () => {
    const { messages = [], stream } = JSON.parse(body || "{}"), first = JSON.stringify(messages[0]?.content ?? "");
    const text = /product planner/.test(first) ? PLAN : /You draw |careful reviewer/.test(first) ? "@@OK" : BUILD;
    const choice = (more) => JSON.stringify({ choices: [{ index: 0, ...more }] });
    res.setHeader("content-type", stream ? "text/event-stream" : "application/json");
    res.end(stream ? `data: ${choice({ delta: { content: text } })}\n\ndata: ${choice({ delta: {}, finish_reason: "stop" })}\n\ndata: [DONE]\n\n` : choice({ message: { role: "assistant", content: text }, finish_reason: "stop" }));
  });
});
await new Promise((ok) => model.listen(0, "127.0.0.1", ok));

const t = await setup();
const APP = "dev.mini.builder";
// The host answers the agent action with 404 when Agent is not installed; Builder then drafts from its templates. The same for what
// its "What are you making?" sheet asks of Canvas. Chrome logs each as a console error: expected for these two only.
let expectedMisses = 0;
const onPage = (p) => p.on("response", (r) => {
  if (r.status() === 404 && r.url().endsWith("/api/v1/actions/invoke") && /"(agent\.ask|canvas\.kit\.list)\.v1"/.test(r.request().postData() ?? "")) expectedMisses++;
});
const api = async (method, path, body) => {
  const r = await fetch(`${t.host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${t.host.shellToken}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => null);
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${JSON.stringify(json)}`);
  return json;
};
const until = async (fn, what, ms = 12000) => {
  const end = Date.now() + ms; let last;
  for (;;) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : ""}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};

let page, frame;
const button = (name, at = frame) => at.getByRole("button", { name, exact: typeof name === "string" });
/** Builder in a window of its own, as after Mini was closed: on Start, or on the page it was left on. */
const open = async () => { if (page) { await page.waitForTimeout(900); await page.close(); } ({ page, frame } = await t.open(APP, { w: 1300, h: 800, shell: "Builder", onPage })); };
/** A page of the studio, from the list at its side. A page with something to fix says how much after its name. */
const go = (name) => frame.getByRole("navigation", { name: "Builder tools" }).getByRole("button", { name: new RegExp(`^${name}(,|$)`) }).click();
/** An app on Start: its card, or "Continue" for the one from a template that was open last. */
const card = (name) => frame.getByRole("button", { name: new RegExp(`^(Continue ${name}$|${name} (New|Last open|Edited|In your Mini))`) });
const openFromStart = async (name) => { await card(name).click(); await frame.getByRole("navigation", { name: "Builder tools" }).or(button("Publish")).first().waitFor(); };
const layers = async () => (await frame.getByRole("complementary", { name: "Layers and blocks" }).getByRole("listitem").allInnerTexts()).map((s) => s.trim());
const canvas = () => frame.getByRole("region", { name: "Visual studio" });
const manifest = async () => {
  await go("Code");
  await frame.getByRole("tab", { name: "Manifest", exact: true }).click();
  const text = await renderedText(frame.getByLabel("manifest.json, read only"));
  await frame.getByRole("tab", { name: "Code", exact: true }).first().click();
  return JSON.parse(text);
};
const problems = () => frame.getByRole("region", { name: "Problems" });
const exporting = () => frame.getByRole("region", { name: "Export" });
/** Start from a template: what it is, its name and the template. */
const fromTemplate = async (name, template) => {
  await button("Start from a template").click();
  const sheet = frame.getByRole("dialog");
  await sheet.getByRole("button", { name: /^App / }).click();
  await sheet.getByRole("textbox", { name: "Name" }).fill(name);
  if (template) await sheet.getByRole("combobox", { name: "Template" }).selectOption({ label: template });
  await button("Create", sheet).click();
  await sheet.waitFor({ state: "detached" });
};

try {
  await api("POST", "/models/providers", { id: "stand", kind: "openai_compatible", baseUrl: `http://127.0.0.1:${model.address().port}/v1`, models: ["m1"], default: true });

  await check("Start asks what to make, and an app from a template opens on its details beside a preview that runs", async () => {
    await open();
    await frame.getByRole("heading", { name: "What do you want to make?" }).waitFor();
    assert.equal(await button("Make it").isDisabled(), true);
    await fromTemplate("Habit tracker");
    assert.equal(await frame.getByLabel("Name", { exact: true }).inputValue(), "Habit tracker");
    await frame.frameLocator("iframe").first().getByRole("button", { name: "Save note" }).waitFor();
    await snap(page, "builder-set-up");
  });

  await check("Edit the page: a block is added, chosen and taken out, and Undo and Redo walk it back and forth", async () => {
    await go("Edit the page");
    await until(async () => (await layers()).length === 3, "the blocks it starts with");
    await button("Metric", canvas()).click();
    await until(async () => /^4\. Metric/.test((await layers())[3] ?? ""), "the fourth layer");
    await button("Remove block").waitFor();
    await button("Undo").click();
    await until(async () => (await layers()).length === 3, "Undo");
    await button("Redo").click();
    await until(async () => (await layers()).length === 4, "Redo");
    await canvas().getByRole("button", { name: /^4\. Metric/ }).click();
    await button("Remove block").click();
    await until(async () => (await layers()).length === 3, "the block to go");
    await frame.getByText("Select a block to change its content").waitFor();
    await snap(page, "builder-visual");
  });

  await check("words for the page make it, and it can be a skill or a bot in place of an app", async () => {
    assert.equal(await button("Use this idea").isDisabled(), true);
    await frame.getByLabel("Describe it in your own words").fill("Water intake");
    await button("Use this idea").click();
    await until(async () => (await layers())[0]?.startsWith("1. Hero · Water intake"), "the first block to say it");
    await button(/^Teach a skill/).click();
    await frame.getByText("Skill steps").waitFor();
    await button(/^Create a bot/).click();
    await frame.getByText("Flow canvas").waitFor();
    await button(/^Build an app/).click();
    await frame.getByText("Flow canvas").waitFor({ state: "detached" });
    await button("List", canvas()).click();
    await until(async () => (await layers()).length === 4, "4 layers");
  });

  await check("it is there again after Mini was closed, in Start's list, and so is a second one", async () => {
    await open();
    await openFromStart("Water intake");
    await go("Edit the page");
    await until(async () => /^4\. List/.test((await layers())[3] ?? ""), "the block that was added");
    await open();
    await fromTemplate("Palette Pal", "Saved snippets");
    await go("Edit the page");
    const project = frame.getByRole("combobox", { name: "Project" });
    await until(async () => { const all = await project.locator("option").allTextContents(); return all.includes("Water intake") && all.includes("Palette Pal"); }, "both in the list of projects");
  });

  await check("the manifest follows the details, and a wrong id is said, holds back the export and is put right with one press", async () => {
    await go("Set up your app");
    await frame.getByText("Technical details").first().click();
    await frame.getByLabel("Version", { exact: true }).fill("2.3.4");
    const m = await until(async () => { const x = await manifest(); return x.version === "2.3.4" && x; }, "the manifest to follow");
    assert.equal(m.name, "Palette Pal");
    assert.equal(m.schema, "mini.app/v1");
    assert.ok(m.actions?.length, "this template declares actions");
    await go("Set up your app");
    await frame.getByText("Technical details").first().click();
    await frame.getByLabel("App id").fill("Not Valid!");
    await go("Export a copy");
    await exporting().getByText("Fix the problems under What it can access").waitFor();
    for (const name of ["Write to workspace", "Download .zip"]) assert.equal(await button(name, exporting()).isDisabled(), true, name);
    await go("What it can access");
    await button("Fix: Use com.acme.palettepal", problems()).click();
    await until(async () => !(await renderedText(problems())).includes("The id must be"), "the problem to go");
    assert.equal((await manifest()).id, "com.acme.palettepal");
  });

  await check("a permission the code does not use is said in the check and in the problems, and its fix takes it out", async () => {
    await go("Set up your app");
    await frame.getByRole("switch", { name: "Ask for Files (read)" }).click();
    await frame.getByLabel("Folder").first().waitFor();
    await go("Check before sharing");
    await frame.getByText("Files (read) is asked for, but the code never uses it.").first().waitFor();
    await go("What it can access");
    await frame.getByRole("region", { name: "What a person sees at install" }).getByText("Files", { exact: true }).first().waitFor();
    await button("Fix: Remove Files (read)", problems()).click();
    await until(async () => !(await renderedText(problems())).includes("Files (read)"), "the tip to go");
    assert.ok(!(await manifest()).capabilities.some((c) => c.id === "host.fs"));
  });

  await check("the code can be edited and put back, which asks twice; an edit is there after Mini was closed", async () => {
    await frame.getByRole("tab", { name: "Worker", exact: true }).click();
    const worker = frame.getByRole("textbox", { name: /^Edit src\/worker\.ts/ });
    await worker.fill(`${await worker.inputValue()}\n// edited by the e2e\n`);
    await button(/^Reset src\/worker\.ts/).click();
    assert.match(await worker.inputValue(), /edited by the e2e/, "the first press only asks");
    await button(/^Confirm: reset/).click();
    await until(async () => !/edited by the e2e/.test(await worker.inputValue()), "the edit to be gone");
    assert.ok((await worker.inputValue()).length > 20, "the file came back, not an empty editor");
    await frame.getByRole("tab", { name: "Styles", exact: true }).click();
    const styles = () => frame.getByRole("textbox", { name: /^Edit src\/styles\.css/ });
    await styles().fill(`${await styles().inputValue()}\n/* builder-e2e-marker */\n`);
    await open();
    await openFromStart("Palette Pal");
    await go("Code");
    await frame.getByRole("tab", { name: "Styles", exact: true }).click();
    assert.match(await styles().inputValue(), /builder-e2e-marker/);
  });

  await check("the preview runs shut off from Mini, says what it would have asked, and follows Light, Dark and Reload", async () => {
    const view = frame.getByRole("region", { name: "Live preview" }), inside = view.locator("iframe").first();
    assert.equal(await inside.getAttribute("sandbox"), "allow-scripts", "the preview must not be able to reach the host");
    for (const look of ["Dark", "Light"]) {
      await view.getByRole("radio", { name: look, exact: true }).click();
      await view.frameLocator("iframe").first().locator(`html[data-theme="${look.toLowerCase()}"]`).waitFor();
    }
    await button("Reload preview", view).click();
    await view.getByText("Pretend calls to Mini").waitFor();
    await snap(page, "builder-code");
  });

  await check("described without the Agent, a change is drafted from the templates and shown first: Discard changes nothing, Accept opens it as an app of its own", async () => {
    await go("Set up your app");
    const words = frame.getByLabel("Describe what to build"), proposal = frame.getByRole("region", { name: "Proposed draft" }), name = frame.getByLabel("Name", { exact: true });
    const draft = async () => { await words.fill("a sprint triage board that ranks tickets"); await button("Draft").click(); await proposal.getByRole("table", { name: "What changes" }).waitFor(); };
    await draft();
    assert.match(await renderedText(proposal), /agent is not available/i);
    await button("Discard", proposal).click();
    await proposal.waitFor({ state: "detached" });
    assert.equal(await name.inputValue(), "Palette Pal");
    await draft();
    await button("Accept", proposal).click();
    await until(async () => (await name.inputValue()) === "Sprint triage board", "the new name");
    assert.equal((await manifest()).id, "com.acme.sprinttriageboard");
  });

  await check("exported: the folder is written, asked about before it is replaced, never outside the workspace, and the .zip is one", async () => {
    await go("Export a copy");
    const ws = t.host.workspace, on = (dir) => JSON.parse(readFileSync(join(ws, dir, "manifest.json"), "utf8"));
    await button("Write to workspace").click();
    await frame.getByText(/Wrote \d+ files to exports\/sprint-triage-board\//).waitFor();
    for (const f of ["manifest.json", "package.json", "index.html", "src/main.tsx", "src/worker.ts", "README.md"]) assert.ok(existsSync(join(ws, "exports/sprint-triage-board", f)), `${f} was written`);
    assert.equal(on("exports/sprint-triage-board").schema, "mini.app/v1");
    await go("Set up your app");
    await frame.getByLabel("Description").fill("Edited before the second export.");
    await go("Export a copy");
    await button("Write to workspace").click();
    await frame.getByText(/already has a manifest\.json/).waitFor();
    assert.notEqual(on("exports/sprint-triage-board").description, "Edited before the second export.", "it was replaced before the second press");
    await button("Replace the files").click();
    await until(() => on("exports/sprint-triage-board").description === "Edited before the second export.", "the new files");
    const folder = frame.getByLabel("Folder in your workspace"), write = button(/^(Write to workspace|Replace the files)$/);
    for (const bad of ["../outside", "a//b", ""]) { await folder.fill(bad); assert.equal(await write.isDisabled(), true, `"${bad}" must not be writable`); }
    await folder.fill("deep/er/app");
    await write.click();
    await frame.getByText(/Wrote \d+ files to deep\/er\/app\//).waitFor();
    assert.ok(existsSync(join(ws, "deep/er/app/manifest.json")) && !existsSync(join(ws, "..", "outside")), "nothing left the workspace");
    const [zip] = await Promise.all([page.waitForEvent("download"), button("Download .zip").click()]);
    assert.equal(zip.suggestedFilename(), "sprint-triage-board.zip");
    const bytes = readFileSync(await zip.path());
    assert.ok(bytes.subarray(0, 2).toString("latin1") === "PK" && bytes.includes(Buffer.from("manifest.json")));
  });

  await check("a sentence becomes an app, and a part of it is changed by hand: a version of its own, with Undo and Redo", async () => {
    await open();
    await frame.getByLabel("Describe your app").fill("A list of orders");
    await button("Make it").click();
    const allow = button("Allow"), first = button("Version 1");
    await allow.or(first).first().waitFor({ timeout: 60000 });
    if (await allow.isVisible()) await allow.click();
    await first.waitFor({ timeout: 60000 });
    const app = frame.frameLocator('iframe[title="Your app"]');
    await app.getByLabel("Name").fill("Asha"); await button("Add", app).click();
    await app.getByText("Asha").waitFor();
    await frame.getByRole("tab", { name: "Edit", exact: true }).click();
    await app.getByRole("heading", { name: "Orders" }).click();
    await frame.getByLabel("What it says").fill("Orders this week");
    await button("Done").click();
    await button("Version 2").waitFor();
    await app.getByRole("heading", { name: "Orders this week" }).waitFor();
    await button("Undo").click();
    await app.getByRole("heading", { name: "Orders", exact: true }).waitFor();
    await button("Redo").click();
    await app.getByRole("heading", { name: "Orders this week" }).waitFor();
    await snap(page, "builder-changed-by-hand");
  });

  await check("History lists both versions and what the last one changed", async () => {
    await button("Version 2").click();
    const history = frame.getByRole("dialog", { name: "History" });
    await until(async () => (await history.getByRole("option").count()) === 2, "both versions");
    await history.getByText('Added the heading "Orders this week"').waitFor();
    await page.keyboard.press("Escape");
    await history.waitFor({ state: "detached" });
  });

  await check("the pages for developers are about this app: its own code, words and check, and it is saved as one file", async () => {
    const more = async (row) => { await button("More").click(); await frame.getByRole("menuitem", { name: row }).click(); };
    await more("Code");
    const code = await renderedText(frame.getByLabel("index.html, read only"));
    assert.ok(code.includes("Orders this week") && code.includes("data-mini-tables"), code.slice(0, 200));
    assert.equal(await frame.getByRole("navigation", { name: "Builder tools" }).getByRole("button", { name: "Edit the page" }).count(), 0, "it offers the page of blocks, which this app has none of");
    await go("Set up your app");
    assert.equal(await frame.getByLabel("Description").inputValue(), "Orders for the team.");
    await go("Check before sharing");
    await frame.getByText("100 of 100").waitFor();
    await go("What it can access");
    await problems().getByText("Nothing to fix").waitFor();
    await go("Export the project");
    const [file] = await Promise.all([page.waitForEvent("download"), button("Download app").click()]);
    assert.equal(file.suggestedFilename(), "orders.minipkg");
    await button("Back to chat").click();
    await button("Publish").waitFor();
  });

  await check("in Start's list an app is copied and deleted, and Undo brings it back with its versions", async () => {
    await button("Apps").click();
    const row = async (name, what) => { await button(`More for ${name}`).click(); await frame.getByRole("menuitem", { name: what }).click(); };
    await row("Orders", "Duplicate");
    await card("Orders copy").waitFor();
    await row("Orders copy", "Delete…");
    await button("Delete app").click();
    await card("Orders copy").waitFor({ state: "detached" });
    await frame.getByRole("region", { name: "Deleted app" }).getByRole("button", { name: "Undo" }).click();
    await openFromStart("Orders copy");
    await button("Version 2").waitFor();
    await button("Apps").click();
    await card("Orders").waitFor();
  });

  await check("the Drafts widget lists what is in Start, and what is next for each", async () => {
    const said = await until(async () => { const r = await api("POST", "/actions/invoke", { action: "builder.widget.drafts.v1", input: {} }); return r.output?.items?.length >= 5 && r.output; }, "the widget");
    assert.equal(said.kind, "list");
    const next = Object.fromEntries(said.items.map((i) => [i.title, i.subtitle]));
    assert.deepEqual(next, { Orders: "Built. Add it to Mini", "Orders copy": "Built. Add it to Mini", "Water intake": "Look it over, then add it", "Sprint triage board": "Look it over, then add it", "Palette Pal": "Look it over, then add it" });
  });

  await check("reviews with nobody to review say where they are kept", async () => {
    await openFromStart("Sprint triage board");
    await go("Project reviews");
    const reviews = frame.getByRole("region", { name: "Workshop" });
    await reviews.getByText("kept in this profile").waitFor();
    assert.equal((await renderedText(reviews)).includes("undefined"), false, "no raw undefined on screen");
  });
} finally {
  await t.close();
  model.close();
}
// Chrome's notes on the shell page's own stylesheet preload, and on focus in a frame of another origin, say nothing about Builder.
done(t.errors.filter((e) => !/preload|Blocked autofocusing|focus-without-user-activation/.test(e) && !(expectedMisses > 0 && /status of 404/.test(e))));
