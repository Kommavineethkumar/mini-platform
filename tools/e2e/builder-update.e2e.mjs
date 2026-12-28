// Going on with an app made in Builder after it is published, for real (docs/design/builder-updates.md): Asha adds an app to her Mini,
// puts records in it and shares it with Ravi; then changes it. Who has which version, what is said before records would go out of
// sight, new access asked again, an earlier version put back, the way from the app back to Builder also from another workspace,
// a change left by an agent, and the app as a file for Lee, who has no account.
//   CHROME=/path/to/chromium node tools/e2e/builder-update.e2e.mjs [--binary target/debug/mini] [--out DIR]
// Not exercised: a model writing the app (a stand-in on this computer answers with fixed pages), and an agent deciding to ask for a
// change (its action is called as the Agent would call it).
import { join } from "node:path";
import { BUILDER, check, must, plan, replies, run, sleep, team, tmp, until, words, written } from "./builder-rig.mjs";

/** The app: leads with `fields`, a form for them, and a list. `ask`: a button that asks the person's model, which needs a yes. */
const page = (fields, { heading = "Sales leads", ask = false } = {}) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sales leads</title></head><body><main class="page"><h1>${heading}</h1>
<form id="add" class="toolbar">${Object.keys(fields).map((f) => `<input id="f-${f}" class="field grow" aria-label="${f}" placeholder="${f}">`).join("")}<button class="button primary">Add</button></form><ul id="list" class="list"></ul>${ask ? '<button id="ask" class="button">Which is biggest?</button>' : ""}</main>
<script type="application/json" data-mini-tables>${JSON.stringify({ leads: { one: "lead", title: "company", fields } })}</script>
<script type="text/mini-job" id="morning" data-title="Count the leads" data-daily="08:30">mini.table("leads").all();</script>
<script>
const leads = mini.table("leads"), list = document.getElementById("list"), names = ${JSON.stringify(Object.keys(fields))}, box = (n) => document.getElementById("f-" + n);
function draw() { list.replaceChildren(...leads.all().map((o) => { const li = document.createElement("li"); li.className = "item"; li.textContent = names.map((n) => o[n]).filter(Boolean).join(" · "); return li; })); }
leads.onChange(draw); draw();
document.getElementById("add").addEventListener("submit", (e) => {
  e.preventDefault();
  try { leads.add(Object.fromEntries(names.map((n) => [n, box(n).value.trim()]).filter(([, v]) => v))); for (const n of names) box(n).value = ""; } catch (err) { list.title = err.message; }
});
${ask ? 'document.getElementById("ask").addEventListener("click", () => { mini.ask("Which lead is biggest?").then((t) => { list.title = t; }, () => {}); });' : ""}
</script></body></html>`;
const V1 = { company: "text!", phone: "text" };

await run(async () => {
  const { all: [asha, ravi, lee] } = await team(["Asha", "Ravi", "Lee"]);
  let id;
  const made = async () => (await asha.apps()).find((a) => a.manifest.name === "Sales leads")?.id;
  const builder = () => asha.frame(BUILDER);
  const toBuilder = async () => { await asha.view.getByRole("button", { name: "Builder", exact: true }).first().click(); await sleep(200); };
  const panel = () => builder().getByRole("dialog", { name: "Publish" });
  const publish = async () => { await toBuilder(); await builder().getByRole("button", { name: "Publish", exact: true }).click(); await panel().waitFor(); await sleep(400); return (await words(panel())).replace(/\s+/g, " "); };
  const header = async () => (await words(builder().locator("header").first())).replace(/\s+/g, " ");
  /** The person's own copy lists exactly these. */
  const keeps = async (p, expected) => {
    await p.view.getByRole("button", { name: "Sales leads", exact: true }).first().click();
    let seen = "";
    await until(`"${expected}"`, async () => { seen = (await p.frame(id).locator("#list li").allInnerTexts()).join(" / "); return seen === expected; }).catch((e) => { throw new Error(`${e.message}; ${p.name}'s app lists "${seen}"`); });
  };
  const addLead = async (p, values) => { const f = await until("the form", async () => { const now = p.frame(id); for (const n of Object.keys(values)) if (!(await now.getByLabel(n, { exact: true }).count())) return null; return now; }); for (const [n, v] of Object.entries(values)) await f.getByLabel(n, { exact: true }).fill(v); await f.getByRole("button", { name: "Add", exact: true }).click(); await until("the lead", async () => (await f.locator("#list li").allInnerTexts()).some((t) => t.includes(values.company))); await sleep(200); };
  /** Presses through Mini's own review or its "is ready" note, whichever came. */
  const accept = async (p) => {
    const before = await p.has(id);
    await until("Mini's window", async () => /is ready|Update Sales|Add Sales|needs more/.test(await words(p.box())));
    if (!/is ready/.test(await words(p.box()))) await p.box().getByRole("button", { name: /^(Update|Accept and update|Install|Install for just me)$/ }).last().click();
    if (before) await until("the new version", async () => (await p.has(id)) !== before || /is ready/.test(await words(p.box()).catch(() => "")));
    await p.press("Done").catch(() => {});
    await until("the window to close", async () => (await p.view.getByRole("dialog").count()) === 0);
  };

  await check("Asha publishes an app, puts records in it, and shares it with Ravi, who has records of his own", async () => {
    await asha.build("Track sales leads", [plan("Sales leads"), written("Sales leads", page(V1))], 1);
    must(!(await header()).includes("published"), "it says it is published before it is");
    must((await publish()).includes("Not in your Mini yet"), "the panel does not say it is new");
    await panel().getByRole("button", { name: "Add to my Mini" }).click();
    await until("the app", async () => { id = await made(); return id || (await words(asha.box())).includes("Install"); });
    if (!id) { await asha.press("Install"); await until("the app", async () => { id = await made(); return id; }); }
    await asha.press("Open Sales leads");
    await until("the app to open", async () => (await words(asha.frame(id).locator("h1"))) === "Sales leads");
    await addLead(asha, { company: "Acme", phone: "111" });
    await addLead(asha, { company: "Birch", phone: "222" });
    await toBuilder(); await asha.share(); await asha.press("Share"); await asha.says("Shared with everyone"); await asha.press("Done");
    await until("Ravi's inbox", async () => (await ravi.unread()) === 1);
    await (await ravi.openInbox()).getByRole("button", { name: /See the app/ }).click();
    await until("Ravi's copy", async () => {
      const go = ravi.box().getByRole("button", { name: /^(Add|Install|Install for just me)$/ });
      if (await go.count()) await go.last().click({ timeout: 1000 });
      return (await words(ravi.box())).includes("Sales leads is ready");
    }); await ravi.press("Open Sales leads");
    await until("the app to open", async () => (await words(ravi.frame(id).locator("h1"))) === "Sales leads");
    await addLead(ravi, { company: "Cedar", phone: "333" });
  });

  await check("the menu of the app itself leads back to where it is made", async () => {
    await asha.view.getByRole("button", { name: "Sales leads", exact: true }).first().click({ button: "right" });
    await asha.view.getByRole("menuitem", { name: "Change in Builder" }).waitFor();
    await asha.picture("1-app-menu");
    await asha.view.getByRole("menuitem", { name: "Change in Builder" }).click();
    await until("Builder on the app", async () => builder() && (await header()).includes("Sales leads"));
    must(asha.view.frames().filter((f) => f.url().includes(`/apps/${BUILDER}/`)).length === 1, "it opened a second Builder beside the first");
  });

  await check("a new version is made while everyone goes on using the old one, and Builder says which one that is", async () => {
    await asha.build("Add a value to each lead, and a button that asks which is biggest", [written("Sales leads", page({ ...V1, value: "number" }, { ask: true }), ["storage.kv", "model"])], 2);
    must((await header()).includes("version 1 is published"), `the header says: ${await header()}`);
    must((await asha.has(id)) === (await ravi.has(id)), "someone has another version already");
    await keeps(asha, "Acme · 111 / Birch · 222");
    const said = await publish();
    must(said.includes("Version 1 is in your Mini") && said.includes("New since then: Add a value to each lead"), said);
    must(!said.includes("stop seeing"), "it warns about a change that keeps everything");
    await asha.picture("2-publish-what-is-new");
  });

  await check("published, the app keeps its id, its records and the time its person gave its daily work, and new access is asked for again", async () => {
    const work = async () => { const w = (await asha.call("GET", "/running")).items.find((x) => x.appId === id); return { on: w?.enabled, times: JSON.stringify(w?.triggers), trigger: w?.triggers?.[0]?.id }; };
    const first = await work();
    must(first.times?.includes("08:30"), `its daily work is not there: ${JSON.stringify(first)}`);
    await asha.call("POST", `/running/${id}/time`, { trigger: first.trigger, at: "07:15" });
    await asha.call("POST", `/running/${id}/disable`, {});
    const set = await work();
    must(set.on === false && set.times.includes("07:15"), JSON.stringify(set));
    await panel().getByRole("button", { name: "Update in my Mini" }).click();
    await asha.says("Update Sales leads?"); await asha.says("Added access is marked");
    await accept(asha);
    await keeps(asha, "Acme · 111 / Birch · 222");
    must(JSON.stringify(await work()) === JSON.stringify(set), `its daily work changed: ${JSON.stringify(await work())}`);
    await addLead(asha, { company: "Dune", phone: "444", value: "9000" });
  });

  await check("Ravi is offered the update, sees what more it asks for, and keeps his records", async () => {
    await toBuilder(); await builder().getByRole("button", { name: "Share", exact: true }).click(); await builder().getByRole("dialog", { name: "Share this version?" }).getByRole("button", { name: "Share", exact: true }).click(); await asha.says("They have an earlier version."); await asha.press("Send this version"); await asha.says("New version sent"); await asha.press("Done");
    await ravi.view.getByRole("button", { name: /Needs review.*Sales leads|Sales leads.*more access/i }).first().click({ timeout: 20000 });
    await ravi.says("needs more");
    await ravi.picture("3-other-person-update");
    await accept(ravi);
    await keeps(ravi, "Cedar · 333");
  });

  await check("a version that would put records out of sight is explained first, and can be put right by asking", async () => {
    await toBuilder();
    await asha.build("Call the phone mobile", [written("Sales leads", page({ company: "text!", mobile: "text", value: "number" }, { ask: true }), ["storage.kv", "model"])], 3);
    const said = await publish();
    must(said.includes("People would stop seeing some of what they put in") && said.includes("The phone of each lead"), said);
    await asha.picture("4-publish-warns");
    await asha.view.keyboard.press("Escape");
    await builder().getByRole("button", { name: "Share", exact: true }).click();
    const box = builder().getByRole("dialog", { name: "Share this version?" });
    must((await words(box)).includes("The phone of each lead"), "Share does not warn");
    await asha.picture("5-share-warns");
    await box.getByRole("button", { name: "Ask Builder to keep it" }).click();
    await until("the ask in the box", async () => (await builder().locator("textarea").first().inputValue()).includes('Keep the field "phone" of "leads"'));
    must((await asha.has(id)) === (await ravi.has(id)), "it went out all the same");
    replies(["CHANGE: keep the phone, beside the mobile.\n", written("Sales leads", page({ ...V1, mobile: "text", value: "number" }, { ask: true }), ["storage.kv", "model"])]);
    await builder().locator("textarea").first().press("Enter");
    await until("version 4", async () => (await header()).includes("Version 4"), 30000);
    must(!(await publish()).includes("stop seeing"), "it still warns");
    await asha.view.keyboard.press("Escape");
  });

  await check("published all the same, nothing is deleted, and an earlier version is put back also after the chat went another way", async () => {
    await toBuilder();
    await asha.build("Drop both numbers", [written("Sales leads", page({ company: "text!", value: "number" }))], 5);
    await publish();
    await panel().getByRole("button", { name: "Update anyway" }).click();
    await accept(asha);
    await keeps(asha, "Acme / Birch / Dune · 9000");
    // Undone and written over: the chat no longer has the version people use.
    await toBuilder();
    await builder().getByRole("button", { name: "Undo", exact: true }).click();
    await asha.build("Make the heading Leads", [written("Sales leads", page(V1, { heading: "Leads" }))], 5);
    must(/the version of .* is published/.test(await header()), `the header says: ${await header()}`);
    await publish();
    await panel().getByRole("button", { name: "Earlier versions" }).click();
    await until("the list", async () => (await panel().getByRole("button", { name: /^Put back/ }).count()) === 3);
    await asha.picture("6-earlier-versions");
    await panel().getByRole("button", { name: "Put back version 2" }).click();
    await until("version 6", async () => (await header()).includes("Version 6"));
    await asha.picture("7-put-back");
    await panel().getByRole("button", { name: /^Update/ }).click();
    await accept(asha);
    await keeps(asha, "Acme · 111 / Birch · 222 / Dune · 444 · 9000");
    await asha.picture("8-records-after-going-back");
  });

  await check("a change an agent was asked for waits in the box of the app it is for", async () => {
    await asha.view.getByRole("button", { name: "Sales leads", exact: true }).first().click();
    // Builder hears within seconds that Mini has the version.
    let app;
    await until("Builder to know what is published", async () => { const r = await asha.call("POST", "/actions/invoke", { action: "builder.apps.list.v1", input: { find: "sales" } }); app = (r.output ?? r.result).apps[0]; return app.published && !app.unpublishedChanges && app.version === 6; }).catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(app)}`); });
    const left = await asha.call("POST", "/actions/invoke", { action: "builder.app.change.v1", input: { app: "Sales leads", change: "Add the city of each lead" } });
    must((left.output ?? left.result).next.includes("Nothing has changed yet"), JSON.stringify(left));
    await toBuilder();
    await until("the words in the box", async () => (await builder().locator("textarea").first().inputValue()) === "Add the city of each lead");
    await asha.picture("9-agent-change");
    must((await header()).includes("Version 6"), "it was changed without the person");
    await builder().locator("textarea").first().fill("");
  });

  await check("Lee gets the app as a file, and a later file is an update that keeps his records", async () => {
    const save = async () => {
      await toBuilder(); await asha.share(); await asha.press("Send as a file");
      const [download] = await Promise.all([asha.view.waitForEvent("download"), asha.press("Save the file")]);
      const file = join(tmp, `${Date.now()}-${download.suggestedFilename()}`); await download.saveAs(file); await asha.press("Done"); return file;
    };
    const add = async (file) => {
      await lee.library(); await lee.view.getByRole("button", { name: "More Library actions" }).click(); await lee.view.getByRole("menuitem", { name: /Install from file/ }).click();
      await lee.view.locator('input[type="file"]').setInputFiles(file);
      await lee.says("Ready to install"); await lee.press("Continue");
      await until("the review or the app", async () => /Install anyway|is ready|Update/.test(await words(lee.box())));
      await lee.picture(`10-file-${(await lee.has(id)) ? "update" : "first"}`);
      const go = lee.box().getByRole("button", { name: /^(Install anyway|Update|Update and allow)$/ });
      if (await go.count()) await go.last().click();
      await lee.says("Sales leads is ready");
    };
    await lee.view.getByRole("button", { name: "Skip for now" }).click();
    await add(await save());
    await lee.press("Open Sales leads").catch(async () => { await lee.press("Done"); });
    await until("the app", async () => lee.frame(id) || (await lee.view.getByRole("button", { name: "Sales leads", exact: true }).first().click(), false));
    await addLead(lee, { company: "Elm", phone: "555" });
    const had = await lee.has(id);
    await asha.build("Add the city of each lead", [written("Sales leads", page({ ...V1, value: "number", city: "text" }, { ask: true }), ["storage.kv", "model"])], 7);
    await add(await save());
    await lee.press("Done").catch(() => {});
    must((await lee.has(id)) !== had, "Lee still has the old version");
    await keeps(lee, "Elm · 555");
  });

  await check("from another workspace, the app leads back to the one it is made in", async () => {
    const home = (await asha.call("GET", "/contexts")).active;
    await asha.view.getByRole("button", { name: /Sales/ }).first().click();
    await asha.picture("11-workspaces");
    await asha.view.getByRole("menuitem", { name: /Personal/ }).or(asha.view.getByRole("menuitemradio", { name: /Personal/ })).first().click();
    await until("the other workspace", async () => (await asha.call("GET", "/contexts")).active.workspace !== home.workspace);
    await sleep(800);
    await asha.view.getByRole("button", { name: "Sales leads", exact: true }).first().click({ button: "right" });
    await asha.view.getByRole("menuitem", { name: "Change in Builder" }).click();
    await until("the first workspace", async () => (await asha.call("GET", "/contexts")).active.workspace === home.workspace);
    // The other workspace has a Builder of its own, out of sight: this looks at the one on screen.
    const shown = async () => { for (const f of asha.view.frames()) if (f.url().includes(`/apps/${BUILDER}/`) && await (await f.frameElement()).isVisible()) return words(f.locator("header").first(), { timeout: 500 }); return ""; };
    await until("Builder on the app, on its last version", async () => /Sales leads\s+Version 7/.test(await shown()));
  });
});
