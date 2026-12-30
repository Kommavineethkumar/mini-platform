// Capital's main path against the built package: plan and close an hour, the week's figures, the backlog and its filters, a backup
// in and out, and an hour handed over by Focus. Run: node tools/e2e/capital.e2e.mjs [--binary target/release/mini]
import assert from "node:assert/strict";
import { check, done, setup } from "./lib.mjs";

const t = await setup();
try {
  if (t.host.install) await t.host.install("dev.mini.focus"); // keeps the time of an hour that is worked on
  // Mid-morning, whatever the clock says: late in the evening the form offers tomorrow, which is not on today's timeline.
  const morning = new Date(); morning.setHours(10, 13, 0, 0);
  const {page, frame} = await t.open("dev.mini.capital", {w:320, onPage: p => { void p.clock.setFixedTime(morning); }});
  await check("plans and closes an hour", async () => {
    await frame.locator("#intention").fill("Write a plan");
    await frame.getByRole("button", {name:"Plan hour"}).click();
    // The timeline's row; the intention is also offered again as a chip above the form.
    await frame.locator("article", {hasText:"Write a plan"}).waitFor();
    await frame.getByRole("button", {name:"Close out Write a plan"}).click();
    await frame.getByLabel("What happened").fill("Wrote a plan");
    await frame.getByRole("button", {name:"Save close-out"}).click();
    await frame.locator("article", {hasText:"Write a plan"}).getByText(/^Closed · /).waitFor();
  });
  await check("the close-out's two marks and the page of an hour fit a narrow pane", async () => {
    await frame.getByRole("button", {name:"Change Write a plan"}).click();
    const marks = await frame.locator(".close-form").evaluate(form => [...form.querySelectorAll("[role=radiogroup]")].map(e => { const {left, right, top, bottom} = e.getBoundingClientRect(); return {left, right, top, bottom, edge: form.getBoundingClientRect().right}; }));
    assert.equal(marks.length, 2);
    assert.ok(marks[0].bottom <= marks[1].top || marks[0].right <= marks[1].left, `Value lies over Focus: ${JSON.stringify(marks)}`);
    for (const m of marks) assert.ok(m.right <= m.edge + 1, `a mark leaves the form: ${JSON.stringify(m)}`);
    await frame.getByRole("button", {name:"Cancel", exact:true}).click();
    await frame.locator("#intention").fill("Sort the photos");
    await frame.getByRole("button", {name:"Start now"}).click();
    await frame.getByRole("button", {name:"Back to Today"}).waitFor();
    assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "the page of an hour scrolls sideways");
    await frame.getByRole("button", {name:"Back to Today"}).click();
  });
  await check("renders weekly patterns", async () => {
    await frame.getByRole("button", {name:"7-day patterns"}).click();
    // 324c9f61 turned the "1 closed hours · ..." sentence into a KPI list: <dt>Closed hours</dt><dd>1</dd>. Waits for exactly 1.
    const closedHours = frame.locator("dl[aria-label='This week'] .kpi").filter({has: frame.locator("dt", {hasText: /^Closed hours$/})});
    await closedHours.locator("dd", {hasText: /^1$/}).waitFor();
  });
  await check("filters backlog", async () => {
    await frame.getByRole("button", {name:"Backlog", exact:true}).click();
    // The filters come with the second item, and Energy with the second kind of it.
    for (const [title, minutes, energy] of [["Small task", "15", "Medium"], ["Quick call", "10", "Low"], ["Long task", "90", "High"]]) {
      await frame.getByLabel("Title", {exact:true}).fill(title);
      await frame.getByLabel("Minutes", {exact:true}).fill(minutes);
      if (!await frame.getByRole("combobox", {name:"Energy", exact:true}).isVisible()) await frame.getByText("More options", {exact:true}).click();
      await frame.getByRole("combobox", {name:"Energy", exact:true}).selectOption(energy);
      await frame.getByRole("button", {name:"Add to backlog"}).click();
      await frame.getByText(title, {exact:true}).waitFor();
    }
    await frame.getByRole("combobox", {name:"Length", exact:true}).selectOption("15");
    await frame.getByText("Long task", {exact:true}).waitFor({state:"detached"});
    assert.equal(await frame.getByText("Small task", {exact:true}).count(), 1);
    // Energy is a row of chips, and only the ones with something in them show.
    const energy = frame.getByRole("group", {name:"Energy filter"}).getByRole("button");
    assert.deepEqual(await energy.allTextContents(), ["Low1", "Medium1"]);
    await energy.filter({hasText:"Medium"}).click();
    await frame.getByText("Quick call", {exact:true}).waitFor({state:"detached"});
    assert.equal(await frame.getByText("Small task", {exact:true}).count(), 1);
    await frame.getByRole("searchbox", {name:"Search backlog"}).fill("nothing like it");
    await frame.getByText("Small task", {exact:true}).waitFor({state:"detached"});
  });
  await check("imports and exports v1 backup", async () => {
    await frame.getByRole("button", {name:"History & backup"}).click();
    await frame.getByRole("button", {name:"Import backup"}).click();
    await frame.getByRole("dialog", {name:"Import a backup"}).locator("input[type=file]").setInputFiles({name:"backup.json", mimeType:"application/json", buffer:Buffer.from(JSON.stringify({version:1, exportedAt:new Date().toISOString(), hours:[{id:"imported", date:"2026-01-01", intention:"Imported hour"}], backlog:[], tasks:[]}))});
    // What it would add is shown first, and is there only after the press.
    await frame.getByRole("dialog").getByRole("listitem").filter({hasText:"Imported hour"}).waitFor();
    await frame.getByRole("button", {name:"Add 1 record"}).click();
    await frame.getByRole("dialog").waitFor({state:"detached"});
    await frame.getByRole("region", {name:/Jan 1\b/}).getByText("Imported hour", {exact:false}).waitFor();
    const downloadPromise = page.waitForEvent("download");
    await frame.getByRole("button", {name:"Save a backup"}).click();
    const download = await downloadPromise;
    const data = JSON.parse(await (await import("node:fs/promises")).readFile(await download.path(), "utf8"));
    assert.equal(data.version, 1);
    assert.ok(Number.isFinite(Date.parse(data.exportedAt)));
    assert.ok(data.hours.some(h => h.id === "imported"));
  });
  await check("selects the handed-off hour on initial and repeated opens", async () => {
    const target = await t.open("dev.mini.capital", {w:320, params:{closeHourId:"imported"}});
    await target.frame.getByLabel("What happened").waitFor();
    await target.frame.getByRole("button",{name:"Backlog",exact:true}).click();
    await target.page.evaluate(()=>window.__shell.send({type:"command",name:"view.params",args:{closeHourId:"imported",params:{closeHourId:"imported"}}}));
    await target.frame.getByLabel("What happened").waitFor();
    await target.frame.getByLabel("What happened").fill("Closed from Focus");
    await target.frame.getByRole("button",{name:"Save close-out"}).click();
    await target.frame.getByLabel("What happened").waitFor({state:"hidden"});
    const downloadPromise=target.page.waitForEvent("download");
    await target.frame.getByRole("button",{name:"History & backup"}).click();
    await target.frame.getByRole("button",{name:"Save a backup"}).click();
    const download=await downloadPromise;
    const data=JSON.parse(await (await import("node:fs/promises")).readFile(await download.path(),"utf8"));
    assert.ok(data.hours.some(h=>h.id === "imported" && h.actualActivity === "Closed from Focus"));
    await target.page.close();
  });
} finally { await t.close(); }
// The dev host has no `actions.invoke`, so asking it which apps are there is a 404. On the real host every problem counts.
// The handed-off hour's form takes the keyboard as its page opens; here nobody has pressed anything in that page yet, and Chrome may say so.
done(t.errors.filter((e) => !/focus-without-user-activation/.test(e) && (t.host.install || !/status of 404/.test(e))));
