// An app is also run with records as people have them (core/app/smoke.ts `ownRecords`): its examples have every field filled in, and
// what was saved before a change has nothing in a field that came with it.
import { describe, expect, it } from "vitest";
import { tablesOf } from "../src/core/app/records";
import { runSmoke } from "../src/core/app/smoke";
import { armEarlier } from "../src/core/app/tries";
import { fixingWords } from "../src/core/app/problemWords";
import { ownKv } from "../src/core/testData";
import { runApp } from "./smokeRun";

const app = (fields: string, line: string) => `<!doctype html><html><head></head><body><h1>Leads</h1><ul id="l"></ul>
<script type="application/json" data-mini-tables>{"leads":{"one":"lead","title":"company","fields":{"company":"text!",${fields}}}}</script>
<script>const leads = mini.table("leads");
leads.examples([{ company: "Acme", due: "2026-12-01", stage: "Won" }]);
function draw() { document.getElementById("l").replaceChildren(...leads.all().map((r) => { const li = document.createElement("li"); li.textContent = ${line}; return li; })); }
leads.onChange(draw); draw();</script></body></html>`;
const smoke = async (html: string) => (await runSmoke((seed, _s, mode) => runApp(html, seed, undefined, mode as never), { signal: new AbortController().signal, everyday: true, clear: html })).problems.filter((p) => p.code === "everyday.own");

describe("an app with records of the person's own in it", () => {
  it("has three to a table, the last with only what must be given", () => {
    const kv = ownKv(tablesOf(app('"due":"date","stage":"choice: New | Won"', "r.company"))) ?? {};
    const rows = Object.entries(kv).filter(([k]) => k.startsWith("tb:leads:")).map(([, v]) => JSON.parse(v));
    expect(rows).toHaveLength(3);
    expect(rows[0].due).toMatch(/^\d{4}-/);
    expect(rows[2].company).toBeTruthy();
    expect(rows[2].due).toBeNull();
    expect(ownKv([])).toBeNull();
  });

  it("hears of an error over a date that was left empty, which the examples do not have", async () => {
    const [p, ...more] = await smoke(app('"due":"date"', 'r.company + ", " + r.due.split("-")[1]'));
    expect(more).toEqual([]);
    expect(p).toMatchObject({ severity: "warn" });
    expect(p?.message).toContain("one of them with only the fields that must be given");
    expect(p?.message).toContain("split");
    expect(fixingWords(p as never)).toContain("left empty");
    expect(await smoke(app('"due":"date"', 'r.company + ", " + (r.due || "no date")'))).toEqual([]);
  });

  it("hears of words like null that a person would read", async () => {
    const [p] = await smoke(app('"goal":"number"', 'r.company + ", goal " + r.goal + " a week"'));
    expect(p?.message).toMatch(/The page shows "[^"]+, goal null a week"/);
    expect(await smoke(app('"goal":"number"', 'r.company + (r.goal === null ? "" : ", goal " + r.goal)'))).toEqual([]);
  });

  it("hears of an error over a field that came with the change, though each new record must have it", async () => {
    const now = app('"due":"date!"', 'r.company + ", " + r.due.split("-")[1]'), was = app('"note":"text"', "r.company");
    expect(await smoke(now)).toEqual([]);
    const disarm = armEarlier(now, tablesOf(was));
    const [p] = await smoke(now);
    disarm();
    expect(p?.message).toContain("saved before this change, so with nothing in leads.due");
    expect(await smoke(now)).toEqual([]);
  });
});
