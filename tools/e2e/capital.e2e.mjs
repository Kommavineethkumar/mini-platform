import assert from "node:assert/strict";
import { check, done, setup } from "./lib.mjs";

const t = await setup();
try {
  const {page, frame} = await t.open("dev.mini.capital", {w:320});
  await check("plans and closes an hour", async () => {
    await frame.locator("#intention").fill("Write a plan");
    await frame.getByRole("button", {name:"Plan hour"}).click();
    await frame.getByText("Write a plan", {exact:false}).waitFor();
    await frame.getByRole("button", {name:"Close out"}).click();
    await frame.getByLabel("Actual activity").fill("Wrote a plan");
    await frame.getByRole("button", {name:"Save close-out"}).click();
    await frame.getByText("completed", {exact:false}).first().waitFor();
  });
  await check("renders weekly patterns", async () => {
    await frame.getByRole("button", {name:"7-Day Patterns"}).click();
    await frame.getByText("1 closed hours", {exact:false}).waitFor();
  });
  await check("filters backlog", async () => {
    await frame.getByRole("button", {name:"Backlog", exact:true}).click();
    await frame.getByLabel("Title", {exact:true}).fill("Small task");
    await frame.getByLabel("Minutes").fill("15");
    await frame.getByRole("button", {name:"Add opportunity"}).click();
    await frame.getByText("Small task", {exact:true}).waitFor();
    await frame.getByLabel("Duration filter").selectOption("15");
    assert.equal(await frame.getByText("Small task", {exact:true}).count(), 1);
    await frame.getByLabel("Energy filter").selectOption("Low");
    assert.equal(await frame.getByText("Small task", {exact:true}).count(), 0);
  });
  await check("imports and exports v1 backup", async () => {
    await frame.getByRole("button", {name:"History & Backup"}).click();
    await frame.getByLabel("Import backup").setInputFiles({name:"backup.json", mimeType:"application/json", buffer:Buffer.from(JSON.stringify({version:1, exportedAt:new Date().toISOString(), hours:[{id:"imported", date:"2026-01-01", intention:"Imported hour"}], backlog:[], tasks:[]}))});
    await frame.getByText("Imported hour", {exact:false}).waitFor();
    const downloadPromise = page.waitForEvent("download");
    await frame.getByRole("button", {name:"Export JSON"}).click();
    const download = await downloadPromise;
    const data = JSON.parse(await (await import("node:fs/promises")).readFile(await download.path(), "utf8"));
    assert.equal(data.version, 1);
    assert.ok(Number.isFinite(Date.parse(data.exportedAt)));
    assert.ok(data.hours.some(h => h.id === "imported"));
  });
} finally { await t.close(); }
done(t.errors);
