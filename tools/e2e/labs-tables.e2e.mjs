// Sort and add up a table (Labs, Files' labsTables) against the real host: sorting, filtering, the foot, a long file, copying,
// and the plain table while the switch is off. The files are never written.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, done, setup, snap } from "./lib.mjs";

const t = await setup();
const APP = "dev.mini.files", ON = { labsTables: true };
const put = (p, body) => writeFileSync(join(t.host.workspace, p), body);

const WHO = ["Amara", "Jonas", "Priya", "Mateo", "Lin"], WHAT = ["Poster printing", "Room hire", "Train tickets", "Translation", "Lunch for the workshop", "Microphone", "Website photos", "Sign for the door"];
const BUDGET = `Date,What,Who,Cost,Hours,Paid\n${Array.from({ length: 42 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 0, 5 + i * 3)).toISOString().slice(0, 10);
  return `${d},${WHAT[i % WHAT.length]}${i % 11 === 4 ? ", with a note that is long enough to need a second line here" : ""},${WHO[(i * 3) % WHO.length]},"$${(((i * 7919) % 90000) / 100 + 12).toLocaleString("en-US", { minimumFractionDigits: 2 })}",${i % 9 === 5 ? "" : ((i * 13) % 17) / 2 + 0.5},${i % 3 ? "yes" : "no"}`.replace(/^([^,]*),([^"]*, with[^,]*),/, '$1,"$2",');
}).join("\n")}\n`;
const LONG = `Visit,Page,Seconds,Country\n${Array.from({ length: 60_000 }, (_, i) => `${i + 1},/page-${(i * 31) % 97},${(i * 37) % 600},${["Kenya", "Peru", "Norway", "India"][i % 4]}`).join("\n")}\n`;
put("Workshop budget.csv", BUDGET);
put("Visits in spring.csv", LONG);
put("Team.tsv", "Name\tRole\tStarted\nAmara\tDesign\t03/02/2024\nJonas\tWriting\t25/11/2023\nPriya\tResearch\t14/06/2025\n");

const view = async (settings, name, opts = {}) => {
  const v = await t.open(APP, { w: 1100, h: 700, settings, ...opts });
  await v.frame.locator(".file-row", { hasText: name }).click();
  return v;
};
const col = (frame, n) => frame.locator(`.tv-rows tr > td:nth-child(${n})`).allInnerTexts();

await check("off: the plain table, with nothing to press", async () => {
  const { page, frame } = await view({}, "Workshop budget.csv");
  await frame.locator(".csv-wrap table").waitFor();
  assert.equal(await frame.locator(".tv, .csv-wrap button, tfoot").count(), 0);
  await page.close();
});

await check("a heading sorts up, down and back by keyboard; the filter and the foot agree; the file is not touched", async () => {
  const { page, frame } = await view(ON, "Workshop budget.csv");
  await frame.getByText("42 rows", { exact: true }).waitFor();
  await snap(page, "table-light-wide");
  const cost = frame.getByRole("columnheader", { name: "Cost" });
  await cost.getByRole("button").focus();
  await page.keyboard.press("Enter"); await page.keyboard.press("Enter");
  assert.equal(await cost.getAttribute("aria-sort"), "descending");
  const values = (await col(frame, 4)).map((s) => Number(s.replace(/[$,]/g, "")));
  assert.deepEqual(values, [...values].sort((a, b) => b - a));
  assert.equal(await frame.evaluate(() => document.activeElement?.textContent), "Cost", "the heading keeps the keyboard");
  await frame.getByLabel("Filter the rows of Workshop budget.csv").fill("amara yes");
  await frame.waitForFunction(() => /of 42 rows/.test(document.querySelector(".tv-count")?.textContent ?? ""));
  const kept = (await col(frame, 4)).map((s) => Number(s.replace(/[$,]/g, "")));
  const total = await frame.locator("tfoot td").nth(3).locator("dd").first().textContent();
  assert.equal(Math.round(Number(total.replace(/[$,]/g, "")) * 100), Math.round(kept.reduce((a, b) => a + b, 0) * 100));
  await snap(page, "table-sorted-filtered");
  await frame.getByRole("button", { name: "Copy as table" }).click();
  await page.getByText(/Copied 6 rows\./).first().waitFor();
  assert.equal(readFileSync(join(t.host.workspace, "Workshop budget.csv"), "utf8"), BUDGET);
  await page.close();
});

await check("a long file: 60,000 rows are read to 50,000, said plainly, and scrolled to the end", async () => {
  const { page, frame } = await view(ON, "Visits in spring.csv");
  await frame.getByText("50,000 rows", { exact: true }).waitFor({ timeout: 20000 });
  await frame.getByText("This file is long, so Files read its first 50,000 rows.").waitFor();
  assert.ok(await frame.locator(".tv-rows tr").count() < 80);
  await snap(page, "table-long");
  await frame.locator(".tv-box").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await frame.getByRole("cell", { name: "50000", exact: true }).waitFor();
  await snap(page, "table-long-end");
  const at = Date.now();
  await frame.getByRole("columnheader", { name: "Page" }).getByRole("button").click();
  await frame.waitForFunction(() => document.querySelector(".tv-rows td:nth-child(2)")?.textContent === "/page-0");
  assert.ok(Date.now() - at < 4000, `sorted in ${Date.now() - at} ms`);
  await page.close();
});

await check("dark, narrow and TSV", async () => {
  let v = await view(ON, "Workshop budget.csv", { theme: "dark" });
  await v.frame.getByText("42 rows", { exact: true }).waitFor();
  await v.frame.getByRole("columnheader", { name: "What" }).getByRole("button").click();
  await snap(v.page, "table-dark-wide");
  await v.page.close();
  v = await view(ON, "Workshop budget.csv", { w: 420 });
  await v.frame.getByText("42 rows", { exact: true }).waitFor();
  await snap(v.page, "table-light-narrow");
  await v.page.close();
  v = await view(ON, "Team.tsv");
  await v.frame.getByRole("columnheader", { name: "Started" }).getByRole("button").click();
  assert.deepEqual(await col(v.frame, 1), ["Jonas", "Amara", "Priya"]);
  await snap(v.page, "table-small");
  await v.page.close();
});

await t.close();
done(t.errors);
