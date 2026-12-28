// @vitest-environment happy-dom
// Sample records in the page Builder ships (core/app/sampleRecords.ts): filled from the Records window, marked, never among the
// person's own, and gone in one press. docs/design/builder-samples.md
import { describe, expect, it, vi } from "vitest";
import { withApp } from "../src/core/app/history";
import { type AppRecord, RECORD_LIMITS, recordTools, tablesOf } from "../src/core/app/records";
import { sampleMaker, SAMPLES_KEY, samplesAsked, type SampleState } from "../src/core/app/sampleRecords";
import { sampleAsk } from "../src/core/sampleAsk";
import { draftOf } from "../src/core/blueprints";
import { buildAppDoc } from "../src/core/preview";
import type { AppDraft, Draft } from "../src/core/types";
import { office } from "./office";

const TABLES = '<script type="application/json" data-mini-tables>{"firms":{"one":"firm","title":"name","fields":{"name":"text!"}},"deals":{"one":"deal","title":"name","fields":{"name":"text!","stage":"choice: New | Talking | Won","value":"number","due":"date","firm":"link: firms"}}}</script>';
const SCRIPT = `
const deals = mini.table("deals"), firms = mini.table("firms"), list = document.getElementById("list");
window.api = { deals, firms };
const draw = () => { list.innerHTML = deals.all().map((d) => '<li><strong data-id="' + d.id + '">' + d.name + '</strong> ' + d.stage + '</li>').join(""); };
firms.examples([{ id: "f1", name: "Harbor Foods" }]);
deals.examples([{ name: "New sign", stage: "Talking", value: 400, firm: "f1" }, { name: "Menu cards", value: 150, firm: "f1" }]);
deals.onChange(draw); firms.onChange(draw); draw();
document.body.setAttribute("data-started", "");
`;
const html = `<!doctype html><html><head><title>Deals</title></head><body><main class="page"><h1>Deals</h1><ul id="list"></ul></main>${TABLES}<script>${SCRIPT}</script></body></html>`;
const draft = (page = html): Draft => ({ ...withApp(draftOf("focus"), { html: page, header: { name: "Deals", description: "Deals.", icon: "list", permissions: [] }, turns: [], head: -1, snapshots: {} } as AppDraft), name: "Deals" });

type Person = ReturnType<ReturnType<typeof office>["person"]>;
interface Rec { id: string; name: string; stage: string; value: number | null; firm: string | null; demo?: true }
interface Table { all(): Rec[]; get(id: string): Rec | null; add(v: object): Rec; update(id: string, v: object): Rec; remove(id: string): Rec | null; restore(v: object): Rec }
const wait = (what: () => void) => vi.waitFor(what, { timeout: 4000, interval: 10 });
const press = async (root: () => ParentNode | null | undefined, label: string) => {
  const b = await vi.waitFor(() => { const found = [...(root()?.querySelectorAll("button") ?? [])].find((x) => x.textContent?.startsWith(label)); if (!found) throw new Error(`no "${label}" in "${root()?.textContent}"`); return found; }, { timeout: 4000 });
  b.click();
};
const at = (p: Person) => {
  const shadow = (s: string) => p.el(s)?.shadowRoot as unknown as ShadowRoot | undefined;
  const api = () => (p.win as unknown as { api: { deals: Table; firms: Table } }).api;
  return {
    api, line: () => shadow("[data-mini-samples]"),
    lineText: () => shadow("[data-mini-samples]")?.querySelector("p")?.textContent ?? "",
    clear: (label: string) => press(() => shadow("[data-mini-samples]"), label),
    fill: async () => {
      await wait(() => expect(shadow("[data-mini-records]")).toBeTruthy());
      shadow("[data-mini-records]")?.querySelector("button")?.click();
      await press(() => shadow("[data-mini-records-window]"), "Fill it with samples");
      await wait(() => expect(shadow("[data-mini-samples]")).toBeTruthy());
    },
    own: () => [...p.kv].filter(([k]) => k.startsWith("tb:")).map(([, v]) => v as Rec),
    kept: () => p.kv.get(SAMPLES_KEY) as SampleState | undefined,
    marked: () => [...p.win.document.querySelectorAll("[data-mini-made]")].map((e) => e.textContent),
  };
};
const start = async (kv?: [string, unknown][], o = office(draft()), role = "member", team = false) => {
  const p = o.person("Me", role, { team, ...(kv ? { kv } : {}) });
  await wait(() => expect(p.el("[data-started]")).toBeTruthy());
  return { p, h: at(p) };
};
const MINE = { id: "mine1", name: "My deal", stage: "Won", value: 9, due: null, firm: null, createdAt: 5, updatedAt: 5 };

describe("samples in an app", () => {
  it("fill it beside the person's own, are marked, and all go in one press; Undo brings them back", async () => {
    const { p, h } = await start([["tb:deals:mine1", MINE]]);
    await h.fill();
    const all = h.api().deals.all();
    expect(all.length).toBeGreaterThanOrEqual(3);
    expect(all.filter((r) => !r.demo)).toMatchObject([{ id: "mine1", name: "My deal" }]);
    // Under one key of their own: nothing that reads the records meets them.
    await wait(() => expect(h.kept()?.rows.deals?.length).toBe(all.length - 1));
    expect(h.own()).toEqual([MINE]);
    await wait(() => expect(h.marked()).toEqual(all.filter((r) => r.demo).map((r) => r.name)));
    expect(h.lineText()).toMatch(/^\d+ sample records, made up and only for you to see\.$/);
    await h.clear("Clear samples");
    expect(h.api().deals.all()).toMatchObject([{ id: "mine1" }]);
    await wait(() => expect(p.kv.has(SAMPLES_KEY)).toBe(false));
    expect(h.marked()).toEqual([]);
    expect(h.lineText()).toBe("The samples are cleared.");
    await h.clear("Undo");
    expect(h.api().deals.all()).toHaveLength(all.length);
    await wait(() => expect(h.kept()).toBeTruthy());
    expect(h.own()).toEqual([MINE]);
  });

  it("are there again when the app is opened later, and the examples do not come back once they are cleared", async () => {
    const first = await start();
    expect(first.h.api().deals.all().map((r) => r.name)).toEqual(["New sign", "Menu cards"]);
    await first.h.fill();
    const n = first.h.api().deals.all().length;
    await wait(() => expect(first.h.kept()).toBeTruthy());
    const second = await start([...first.p.kv]);
    expect(second.h.api().deals.all()).toHaveLength(n);
    expect(second.h.api().deals.all().every((r) => r.demo)).toBe(true);
    await second.h.clear("Clear samples");
    await wait(() => expect(second.p.kv.has(SAMPLES_KEY)).toBe(false));
    const third = await start([...second.p.kv]);
    expect(third.h.api().deals.all()).toEqual([]);
    expect(third.h.line()).toBeUndefined();
  });

  it("stay samples when they are changed or removed, and clearing asks about the ones the person changed", async () => {
    const { p, h } = await start([["tb:deals:mine1", MINE]]);
    await h.fill();
    const { deals, firms } = h.api();
    const [a, b] = deals.all().filter((r) => r.demo && r.firm) as [Rec, Rec];
    expect(deals.update(a.id, { name: "A real one" }).demo).toBe(true);
    const gone = deals.remove(b.id) as Rec;
    expect(deals.get(b.id)).toBeNull();
    deals.restore(gone);
    expect(deals.get(b.id)?.demo).toBe(true);
    await wait(() => expect(h.kept()?.changed).toEqual([a.id]));
    expect(h.own()).toEqual([MINE]);
    await h.clear("Clear samples");
    expect(h.lineText()).toBe("You changed 1 of the samples. Keep it as your own?");
    await h.clear("Keep 1");
    // With what it links to, or the link would lead nowhere.
    expect(deals.all().map((r) => [r.name, r.demo])).toEqual([["A real one", undefined], ["My deal", undefined]].sort((x, y) => (x[0] === "My deal" ? -1 : y[0] === "My deal" ? 1 : 0)));
    expect(firms.all().map((r) => r.id)).toEqual([a.firm]);
    await wait(() => expect(h.own().map((r) => r.name).sort()).toEqual(["A real one", firms.all()[0]?.name, "My deal"].sort()));
    expect(h.own().every((r) => !("demo" in r))).toBe(true);
    await h.clear("Undo");
    await wait(() => expect(h.own()).toEqual([MINE]));
    expect(deals.get(a.id)).toMatchObject({ name: "A real one", demo: true });
  });

  it("one that a record of the person's own points at becomes theirs", async () => {
    const { h } = await start();
    await h.fill();
    const { deals, firms } = h.api();
    const firm = firms.all()[0] as Rec;
    const mine = deals.add({ name: "Mine", firm: firm.id });
    expect(mine.demo).toBeUndefined();
    expect(firms.get(firm.id)?.demo).toBeUndefined();
    await h.clear("Clear samples");
    expect(deals.all().map((r) => r.name)).toEqual(["Mine"]);
    expect(firms.all().map((r) => r.id)).toEqual([firm.id]);
  });

  it("are nobody else's to see when the records are shared", async () => {
    const o = office(draft());
    const a = await start([["tb:deals:mine1", MINE]], o, "admin", true);
    expect(a.p.toShell).toBeTruthy();
    await a.h.fill();
    await wait(() => expect(a.h.kept()).toBeTruthy());
    expect(o.portal.filter((x) => / POST /.test(x))).toEqual([]);
  });
});

describe("making them up", () => {
  const tools = recordTools(RECORD_LIMITS);
  const make = (tables: ReturnType<typeof tablesOf>, starts: Record<string, unknown[]> = {}, own: Record<string, AppRecord[]> = {}) => sampleMaker(tools)([...tables], (t) => starts[t] ?? [], (t) => own[t] ?? []);
  const declared = (t: object) => tablesOf(`<!doctype html><html><body><script type="application/json" data-mini-tables>${JSON.stringify(t)}</script></body></html>`);

  it("numbers it makes up fit what the app says fits", () => {
    const t = { people: { one: "person", title: "name", fields: { name: "text!", level: "number", seats: "number", left: "number" }, checks: { level: "1 to 4", seats: "more than 20", left: "at most 3" } } };
    const people = make(declared(t)).people ?? [];
    expect(people.length).toBeGreaterThan(8);
    const of = (n: string) => people.map((r) => r[n] as number);
    expect([...new Set(of("level"))].sort()).toEqual([1, 2, 3, 4]);
    expect(Math.min(...of("seats"))).toBeGreaterThan(20);
    expect(Math.max(...of("left"))).toBeLessThanOrEqual(3);
  });

  it("keeps to what the app is about: names are made up for people and companies, not for plants", () => {
    const plants = declared({ plants: { one: "plant", title: "name", fields: { name: "text!", room: "text", every: "number" } }, people: { one: "person", many: "people", title: "name", fields: { name: "text!", email: "email" } } });
    const out = make(plants, { plants: [{ name: "Fern", room: "Hall", every: 3 }, { name: "Aloe", room: "Kitchen", every: 14 }] });
    expect(out.plants?.map((r) => r.name)).toEqual(["Fern", "Aloe"]);
    expect(out.people?.length).toBe(14);
    expect(out.people?.[0]).toMatchObject({ name: "Maya Fischer", email: "maya.fischer@example.com", demo: true });
    expect(make(plants).plants?.map((r) => r.name)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `Sample plant ${n}`));
  });

  it("grows a list whose names repeat, keeps numbers in their range, and fills every column of a choice", () => {
    const runs = declared({ runs: { one: "run", title: "kind", fields: { kind: "text!", km: "number", day: "date", feel: "choice: Good | Fine | Hard" } } });
    const out = make(runs, { runs: [{ kind: "Easy", km: 5, day: "2026-12-01" }, { kind: "Long", km: 18.5 }, { kind: "Easy", km: 6 }] }).runs ?? [];
    expect(out).toHaveLength(14);
    expect(out.every((r) => Number(r.km) >= 5 && Number(r.km) <= 18.5)).toBe(true);
    expect(new Set(out.map((r) => r.feel)).size).toBe(3);
    // Runs that were stay in the past.
    expect(out.every((r) => !r.day || Date.parse(String(r.day)) <= Date.now())).toBe(true);
  });

  it("never takes a name or a unique value the person already has, and links lead to samples", () => {
    const own = { items: [{ id: "x", name: "Fern", code: "A1", createdAt: 1, updatedAt: 1 } as AppRecord] };
    const t = declared({ boxes: { one: "box", many: "boxes", title: "name", fields: { name: "text!" } }, items: { one: "item", title: "name", fields: { name: "text!", code: "text! unique", box: "link!: boxes" } } });
    const out = make(t, { boxes: [{ id: "b", name: "Blue box" }], items: [{ name: "Fern", code: "B1", box: "b" }, { name: "Moss", code: "A1", box: "b" }, { name: "Ivy", code: "C1", box: "b" }] }, own);
    expect(out.items?.map((r) => r.name)).toEqual(["Ivy"]);
    expect(out.items?.[0]?.box).toBe(out.boxes?.[0]?.id);
    expect(out.boxes?.[0]?.id).not.toBe("b");
  });
});

describe("work that comes back", () => {
  it("gives a finished sample its next one as a sample too, and takes both when they are cleared", async () => {
    const visits = html.replace('"due":"date","firm"', '"due":"date","again":"repeat: due","firm"').replace("New | Talking | Won", "New | Talking | Done").replace("value: 400,", 'value: 400, due: "2026-01-05", again: "Every week",');
    const { p, h } = await start([["tb:deals:mine1", { ...MINE, stage: "Done" }]], office(draft(visits)));
    await h.fill();
    const { deals } = h.api();
    const n = deals.all().length;
    const one = deals.all().find((r) => r.demo && r.name === "New sign") as Rec;
    expect(deals.update(one.id, { stage: "Done" }).demo).toBe(true);
    expect(deals.all()).toHaveLength(n + 1);
    expect(deals.all().filter((r) => !r.demo).map((r) => r.id)).toEqual(["mine1"]);
    await wait(() => expect(h.kept()?.rows.deals).toHaveLength(n));
    expect(h.own()).toHaveLength(1);
    // Opened again, it goes back: the next one goes, as nobody touched it.
    deals.update(one.id, { stage: "New" });
    expect(deals.all()).toHaveLength(n);
    expect(p.kv.get("tb:deals:mine1")).toMatchObject({ name: "My deal" });
  });
});

describe("the preview", () => {
  it("fills itself only when it is asked to", () => {
    expect(buildAppDoc(html, { theme: "light" } as never)).not.toContain("samples.asked()");
    expect(buildAppDoc(html, { theme: "light", kv: samplesAsked() } as never)).toContain("samples.asked()");
  });
});

describe("asking for them in the chat", () => {
  it("knows the ask when it says nothing else", () => {
    for (const ask of ["Fill it with sample data", "fill my app with some example records please", "Add sample data", "Can you add some test data?", "show it with sample data", "Put in a few made-up records", "Load dummy data into the app."]) expect([ask, sampleAsk(ask)]).toEqual([ask, "fill"]);
    for (const ask of ["Clear the sample data", "remove all the samples", "Delete the test records", "take out the example data from my app"]) expect([ask, sampleAsk(ask)]).toEqual([ask, "clear"]);
    for (const ask of ["Add sample data for a bakery", "Remove the sample data button", "Fill the form with sample data and send it", "Add a list of samples I sent", "Delete old records", "Show test results", "Add a test"]) expect([ask, sampleAsk(ask)]).toEqual([ask, null]);
  });
});
