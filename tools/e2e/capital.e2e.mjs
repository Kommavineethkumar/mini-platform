import assert from "node:assert/strict";
import { check, done, setup } from "./lib.mjs";

const t = await setup();
try {
  // Mid-morning, whatever the clock says: late in the evening the form offers tomorrow, which is not on today's timeline.
  const morning = new Date(); morning.setHours(10, 13, 0, 0);
  const {page, frame} = await t.open("dev.mini.capital", {w:320, onPage: p => { void p.clock.setFixedTime(morning); }});
  await check("plans and closes an hour", async () => {
    await frame.locator("#intention").fill("Write a plan");
    await frame.getByRole("button", {name:"Plan hour"}).click();
    // The timeline's row; the intention is also offered again as a chip above the form.
    await frame.locator("article", {hasText:"Write a plan"}).waitFor();
    await frame.getByRole("button", {name:"Close out Write a plan"}).click();
    await frame.getByLabel("Actual activity").fill("Wrote a plan");
    await frame.getByRole("button", {name:"Save close-out"}).click();
    await frame.getByText("completed", {exact:false}).first().waitFor();
  });
  await check("renders weekly patterns", async () => {
    await frame.getByRole("button", {name:"7-day patterns"}).click();
    // 324c9f61 turned the "1 closed hours · ..." sentence into a KPI list: <dt>Closed hours</dt><dd>1</dd>. Waits for exactly 1.
    const closedHours = frame.locator("dl[aria-label='This week'] .kpi").filter({has: frame.locator("dt", {hasText: /^Closed hours$/})});
    await closedHours.locator("dd", {hasText: /^1$/}).waitFor();
  });
  await check("filters backlog", async () => {
    await frame.getByRole("button", {name:"Backlog", exact:true}).click();
    await frame.getByLabel("Title", {exact:true}).fill("Small task");
    await frame.getByLabel("Minutes").fill("15");
    await frame.getByRole("button", {name:"Add opportunity"}).click();
    await frame.getByText("Small task", {exact:true}).waitFor();
    await frame.getByLabel("Duration filter").selectOption("15");
    assert.equal(await frame.getByText("Small task", {exact:true}).count(), 1);
    // Energy is a row of chips, and only the ones with something in them show.
    assert.deepEqual(await frame.getByRole("group", {name:"Energy filter"}).getByRole("button").allTextContents(), ["Medium1"]);
    await frame.getByRole("searchbox", {name:"Search backlog"}).fill("nothing like it");
    await frame.getByText("Small task", {exact:true}).waitFor({state:"detached"});
  });
  await check("imports and exports v1 backup", async () => {
    await frame.getByRole("button", {name:"History & backup"}).click();
    await frame.locator("input[type=file]").setInputFiles({name:"backup.json", mimeType:"application/json", buffer:Buffer.from(JSON.stringify({version:1, exportedAt:new Date().toISOString(), hours:[{id:"imported", date:"2026-01-01", intention:"Imported hour"}], backlog:[], tasks:[]}))});
    await frame.getByText("Imported hour", {exact:false}).waitFor();
    const downloadPromise = page.waitForEvent("download");
    await frame.getByRole("button", {name:"Export JSON"}).click();
    const download = await downloadPromise;
    const data = JSON.parse(await (await import("node:fs/promises")).readFile(await download.path(), "utf8"));
    assert.equal(data.version, 1);
    assert.ok(Number.isFinite(Date.parse(data.exportedAt)));
    assert.ok(data.hours.some(h => h.id === "imported"));
  });
  await check("selects the handed-off hour on initial and repeated opens", async () => {
    const target = await t.open("dev.mini.capital", {w:320, params:{closeHourId:"imported"}});
    await target.frame.getByLabel("Actual activity").waitFor();
    await target.frame.getByRole("button",{name:"Backlog",exact:true}).click();
    await target.page.evaluate(()=>window.__shell.send({type:"command",name:"view.params",args:{closeHourId:"imported",params:{closeHourId:"imported"}}}));
    await target.frame.getByLabel("Actual activity").waitFor();
    await target.frame.getByLabel("Actual activity").fill("Closed from Focus");
    await target.frame.getByRole("button",{name:"Save close-out"}).click();
    await target.frame.getByLabel("Actual activity").waitFor({state:"hidden"});
    const downloadPromise=target.page.waitForEvent("download");
    await target.frame.getByRole("button",{name:"History & backup"}).click();
    await target.frame.getByRole("button",{name:"Export JSON"}).click();
    const download=await downloadPromise;
    const data=JSON.parse(await (await import("node:fs/promises")).readFile(await download.path(),"utf8"));
    assert.ok(data.hours.some(h=>h.id === "imported" && h.actualActivity === "Closed from Focus"));
    await target.page.close();
  });
} finally { await t.close(); }
done(t.errors);
