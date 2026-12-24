// What a person sees when an app made in Builder cannot save, for real (docs/design/builder-saves.md): Asha's own Mini, an app with
// a list and a note, and then no connection, a Mini that stops answering, a note larger than Mini takes, a view closed with
// something unsaved in it, a window closed right after the last key, and an app that was made before 1.8.0.
//   CHROME=/path/to/chromium node tools/e2e/builder-saves.e2e.mjs [--binary target/debug/mini] [--out DIR] [--old FILE.minipkg]
// Not exercised: a model writing the app (a stand-in on this computer answers with a fixed page). `--old`: a package that an earlier
// Builder really made; without it, the same app sends what such a page sends.
import { check, must, plan, run, sleep, team, until, written } from "./builder-rig.mjs";

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Site visits</title></head><body><main class="page"><h1>Site visits</h1>
<form id="add" class="toolbar"><input id="who" class="field grow" aria-label="Customer" placeholder="Customer"><button class="button primary">Add visit</button></form><ul id="list" class="list"></ul>
<section class="panel"><label class="label">Notes for the team <textarea id="notes" class="field" rows="5"></textarea></label></section></main>
<script type="application/json" data-mini-tables>{"visits":{"one":"visit","title":"who","fields":{"who":"text!"}}}</script>
<script>
const visits = mini.table("visits"), list = document.getElementById("list"), notes = document.getElementById("notes");
function draw() { list.replaceChildren(...visits.all().map((o) => { const li = document.createElement("li"); li.className = "item"; li.textContent = o.who; return li; })); }
visits.onChange(draw); draw();
notes.value = localStorage.getItem("app:notes") || "";
notes.addEventListener("input", () => localStorage.setItem("app:notes", notes.value));
document.getElementById("add").addEventListener("submit", (e) => { e.preventDefault(); const who = document.getElementById("who"); try { visits.add({ who: who.value.trim() }); who.value = ""; } catch (err) { list.title = err.message; } });
</script></body></html>`;
const old = process.argv.includes("--old") ? process.argv[process.argv.indexOf("--old") + 1] : null;

await run(async () => {
  const { all: [asha] } = await team(["Asha"]);
  asha.view.on("dialog", (d) => { asha.asked = d.type(); void d.accept(); });
  let id;
  const app = () => asha.frame(id);
  const line = () => app().locator("[data-mini-saves] section");
  const said = async () => ((await line().count()) ? (await line().innerText()).replace(/\s+/g, " ") : "");
  const add = async (who) => { await app().getByLabel("Customer").fill(who); await app().getByRole("button", { name: "Add visit" }).click(); };
  const note = (text) => app().getByLabel("Notes for the team").fill(text);
  const open = async () => { await asha.view.getByRole("button", { name: "Site visits", exact: true }).first().click(); await until("the app", async () => (await app().locator("#list").count()) === 1); await sleep(300); };
  const reload = async () => { await asha.view.reload(); await asha.view.getByRole("button", { name: "Site visits", exact: true }).first().waitFor(); await open(); };
  /** What a new page of the app shows: what Mini really has. */
  const has = async (visits, notes) => { await until(`${visits} | ${notes}`, async () => { asha.last = `${(await app().locator("#list li").allInnerTexts()).join(", ")} | ${await app().getByLabel("Notes for the team").inputValue()}`; return asha.last === `${visits} | ${notes}`; }, 5000).catch((e) => { throw new Error(`${e.message}; it has "${asha.last.slice(0, 200)}"`); }); };
  const offline = (off) => asha.view.context().setOffline(off);

  await check("Asha makes an app with a list and a note, and nothing is said while saving works", async () => {
    await asha.build("Plan site visits", [plan("Site visits"), written("Site visits", page)], 1);
    const b = asha.frame("dev.mini.builder");
    await b.getByRole("button", { name: "Publish", exact: true }).click();
    await b.getByRole("button", { name: "Add to my Mini", exact: true }).click();
    await asha.says("Site visits is ready");
    id = (await asha.apps()).find((a) => a.manifest.name === "Site visits").id;
    await asha.press("Open Site visits");
    await until("the app", async () => (await app().locator("h1").innerText()) === "Site visits");
    await add("Harbor Dental");
    await note("Meet at the side door.");
    await sleep(600);
    must((await said()) === "", "something is said while it works");
  });

  await check("a window closed right after the last key keeps what was typed", async () => {
    await note("Meet at the side door. Ring twice.");
    await reload();
    await has("Harbor Dental", "Meet at the side door. Ring twice.");
  });

  await check("without a connection she is told, keeps what she typed, and it is saved by itself when the connection is back", async () => {
    await offline(true);
    await add("Birch Street School");
    await note("Bring the spare projector. Ask Meena for the gate code.");
    await until("Mini's line", async () => /Your latest changes aren't saved Mini isn't answering\. Keep this open/.test(await said()), 8000);
    must((await app().locator("#list").innerText()).includes("Birch Street School"), "the visit is gone from the list");
    await asha.picture("1-no-connection");
    await asha.view.emulateMedia({ colorScheme: "dark" });
    await asha.picture("2-no-connection-dark");
    await asha.view.emulateMedia({ colorScheme: "light" });
    await line().getByRole("button", { name: "Try again" }).click();
    await until("the press to be taken", async () => (await said()).includes("Trying"));
    await until("the answer", async () => (await said()).includes("Try again"));
    await offline(false);
    await until("the line to go", async () => (await said()) === "", 35000);
    await reload();
    await has("Harbor Dental, Birch Street School", "Bring the spare projector. Ask Meena for the gate code.");
  });

  await check("a Mini that stops answering is said too, and nothing is lost", async () => {
    asha.freeze();
    try {
      await add("Lakeview Library");
      await until("Mini's line", async () => (await said()).includes("Your latest change isn't saved"), 9000);
    } finally { asha.thaw(); }
    await until("the line to go", async () => (await said()) === "", 20000);
    await reload();
    await has("Harbor Dental, Birch Street School, Lakeview Library", "Bring the spare projector. Ask Meena for the gate code.");
  });

  await check("a note that is too large is said, holds nothing else up, and is saved once it is shorter", async () => {
    await note("x".repeat(1_100_000));
    await until("Mini's line", async () => (await said()).includes("It is more than Mini can keep in one place."));
    await add("Hill Farm");
    await sleep(600);
    const kept = Object.values((await asha.call("POST", "/actions/invoke", { action: `${id}.visits.list.v1`, input: {} })).output.items).map((v) => v.who);
    must(kept.includes("Hill Farm"), `the visit was not saved: ${kept}`);
    await asha.picture("3-too-large");
    // The app's code does not catch that its storage is full: that one error is the app's own, and the only one.
    must(asha.errors.length > 0 && asha.errors.every((e) => /larger than the 1 MB Mini keeps under one key/.test(e)), asha.errors.join(" / "));
    asha.errors.length = 0;
  });

  await check("closing the app with that note in it keeps it, and says why; it is still there when she opens it again", async () => {
    await asha.view.getByRole("button", { name: "Site visits, in front", exact: true }).first().hover();
    await asha.view.getByRole("button", { name: "Close Site visits", exact: true }).first().click();
    await until("the notice", async () => (await asha.view.getByText("Site visits is still open, because your latest changes in it aren't saved.").count()) > 0);
    await asha.picture("4-closed-with-unsaved");
    await asha.view.getByRole("button", { name: "Open", exact: true }).last().click();
    await until("the note", async () => (await app().getByLabel("Notes for the team").inputValue()).length === 1_100_000);
    asha.asked = "";
    await note("Short again.");
    await until("the line to go", async () => (await said()) === "");
    await reload();
    must(asha.asked === "", "the window asked before closing though all was saved");
    await has("Harbor Dental, Birch Street School, Lakeview Library, Hill Farm", "Short again.");
  });

  await check("an app made before this: Mini itself says that a change may be lost", async () => {
    if (old) {
      const r = await asha.call("POST", "/apps/install", { source: { kind: "file", path: old }, scope: { kind: "user" } });
      if (r.status === "review") await asha.call("POST", "/apps/install/confirm", { reviewId: r.review.id, grants: r.review.capabilities.map((c) => c.id) });
      id = (await asha.apps()).find((a) => a.manifest.name === "Old visits").id;
      await asha.view.reload();
      // A window that has just opened may not hear the first call, so it is asked again.
      await until("the old app", async () => { if (!app()) await asha.call("POST", "/views/open", { appId: id }); await sleep(500); return (await app()?.locator("#list").count()) === 1; });
      await sleep(800);
      await offline(true);
      await note("Typed in an old app");
    } else await app().evaluate(() => parent.postMessage({ type: "app-storage-error", message: "Could not save: Failed to fetch" }, "*"));
    await until("Mini's notice", async () => (await asha.view.getByText(/Your latest change in .* may not be saved/).count()) > 0);
    await asha.picture("5-older-app");
    await offline(false);
  });
});
