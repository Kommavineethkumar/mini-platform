// @vitest-environment node
// Labels on the records of a made app (core/app/labels.ts): what a record keeps, the colour a word has everywhere in Mini, and the
// blocks a person labels with. The page's own runtime and the blocks are run from the text they ship as.
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { labelKind } from "../../teamboard/src/core";
import { HOME_TONES, toneOf } from "../../../ui/kit/src/parts/homeApp";
import { blocksFor } from "../src/core/app/kit";
import { fitLabels, HUE_LOOKS, HUES, LABEL_LIMITS, labelKeeper } from "../src/core/app/labels";
import { appBootSource } from "../src/core/app/runtime";
import { surfacesOf } from "../src/core/app/surfaces";

const TABLES = {
  leads: { one: "lead", title: "company", fields: { company: "text!", stage: "choice: New | Won", repeats: "text" } },
  jobs: { one: "job", title: "what", fields: { what: "text!" } },
};
const page = `<!doctype html><html><head><title>Leads</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><script>mini.table("leads");mini.table("jobs");</script></body></html>`;
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const rec = (id: string, fields: object) => ({ id, createdAt: 1, updatedAt: 1, ...fields });

/** The app opened over what the computer keeps, with its blocks in reach. */
async function open(seed: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>(Object.entries(seed));
  const watchers: Array<(keys: string[] | null) => void> = [];
  const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const tell = (keys: string[]) => { for (const w of watchers) w(keys); };
  const cap = async (_c: string, op: string, args: any = {}) => {
    const starts = [...kv.keys()].filter((k) => k.startsWith(String(args.prefix ?? ""))).sort();
    if (op === "getPrefix") return { entries: starts.slice(0, Number(args.limit)).map((key) => ({ key, value: copy(kv.get(key)) })) };
    if (op === "list") return { keys: starts };
    if (op === "get") return { value: copy(kv.get(args.key)) };
    if (op === "getMany") return { values: Object.fromEntries(args.keys.filter((k: string) => kv.has(k)).map((k: string) => [k, copy(kv.get(k))])) };
    if (op === "set") { kv.set(args.key, copy(args.value)); tell([args.key]); }
    if (op === "setMany") for (const [k, v] of Object.entries(args.entries)) { kv.set(k, copy(v)); tell([k]); }
    if (op === "delete") { kv.delete(args.key); tell([args.key]); }
    if (op === "deleteMany") for (const k of args.keys) { kv.delete(k); tell([k]); }
    return { ok: true };
  };
  const win = new Window() as any;
  Object.defineProperty(win, "parent", { value: { postMessage: () => undefined } });
  win.document.body.innerHTML = `<script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><div id="host"></div><div id="find"></div><div id="list"></div>`;
  new Function("window", "document", appBootSource(surfacesOf(page), page))(win, win.document);
  const mb = win.__mb;
  mb.kv({ watch: (fn: any) => void watchers.push(fn), cap });
  let mini: any;
  await mb.start((_l: unknown, _s: unknown, m: unknown) => { mini = m; });
  await settle();
  const names = ["document", "window", "Event", "KeyboardEvent", "MouseEvent", "CSS"];
  const blocks = new Function("mini", ...names, `${blocksFor("fields( finder( longList( board( labelTags( tableFields( savedViews(")}\nreturn { fields, finder, longList, board, labelTags, tableFields, savedViews };`)(mini, ...names.map((n) => (n === "window" ? win : win[n]))) as any;
  const $ = (id: string) => win.document.getElementById(id);
  return { flush: () => mb.flush(), kv, mini, win, $, blocks, leads: mini.table("leads"), stored: (id: string) => kv.get([...kv.keys()].find((k) => k === `tb:leads:${id}`) ?? "") as Record<string, unknown> };
}
const words = (el: any) => [...(el?.querySelectorAll(".mk-tag") ?? [])].map((t: any) => t.firstChild.textContent);
const LEADS = Object.fromEntries([rec("a", { company: "Acme", stage: "New", "~:labels": ["Rush", "Big"] }), rec("b", { company: "Birch", stage: "Won", "~:labels": ["rush"] }), rec("c", { company: "Cedar", stage: "New" })].map((r) => [`tb:leads:${r.id}`, r]));

describe("a label", () => {
  it("is a word of at most 24 characters, once, and eight to a record", () => {
    const fit = (w: unknown) => fitLabels(w, LABEL_LIMITS.most, LABEL_LIMITS.long);
    expect(fit(["  Big \n deal ", "big DEAL", "a,b", "", 7, null])).toEqual(["Big deal", "a b"]);
    expect(fit(["x".repeat(40)])[0]).toHaveLength(24);
    expect(fit(Array.from({ length: 12 }, (_, i) => `l${i}`))).toHaveLength(8);
    expect(fit("Rush")).toEqual([]);
  });

  it("has the colour the same word has on Mini's Board", () => {
    expect([...HUES]).toEqual([...HOME_TONES]);
    const { hue } = labelKeeper(fitLabels, LABEL_LIMITS, HUES, { lists: () => [], one: () => null });
    for (const word of ["Rush", "rush ", "Müller", "急ぎ", "Q3 2026", "👍 ok"]) expect(hue(word), word).toBe(toneOf(word));
    const kinds = { danger: "red", warn: "amber", ok: "green", agent: "violet" } as Record<string, string>;
    for (const word of ["Bug", "high risk", "blocked", "Urgent", "waiting", "needs approval", "verified", "Done", "shipped", "agent"]) expect(hue(word), word).toBe(kinds[labelKind(word)]);
  });

  it("can be read on its colour, by day and by night", () => {
    const light = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((n, c, i) => n + c * (([0.2126, 0.7152, 0.0722] as const)[i] ?? 0), 0);
    for (const [name, { ink, fill }] of Object.entries(HUE_LOOKS)) for (const i of [0, 1] as const) {
      const [a, b] = [light(ink[i]), light(fill[i])].sort((x, y) => y - x) as [number, number];
      expect((a + 0.05) / (b + 0.05), `${name} ${i ? "night" : "day"}`).toBeGreaterThan(4.5);
    }
  });
});

describe("a record's labels", () => {
  it("are kept beside its fields, through every other change, and the app is not handed them", async () => {
    const { leads, mini, stored, flush } = await open(LEADS);
    expect(mini.labels.of("a")).toEqual(["Rush", "Big"]);
    expect(Object.keys(leads.get("a")).filter((k) => k.startsWith("~"))).toEqual([]);
    await leads.update("a", { stage: "Won" });
    await flush();
    expect(stored("a")).toMatchObject({ stage: "Won", "~:labels": ["Rush", "Big"] });
    const gone = leads.get("a");
    await leads.remove("a");
    expect(mini.labels.of("a")).toEqual([]);
    await leads.restore(gone);
    expect(mini.labels.of("a")).toEqual(["Rush", "Big"]);
    expect(mini.labels.used()).toEqual(["Rush", "Big"]);
  });

  it("take what each person put on and took off, whatever else was put on meanwhile", async () => {
    const { leads, mini } = await open(LEADS);
    await leads.update("a", { "~:labels": { add: ["Paid"], off: [] } });
    await leads.update("a", { "~:labels": { add: ["new one", "RUSH"], off: ["big"] } });
    expect(mini.labels.of("a")).toEqual(["Rush", "Paid", "new one"]);
    const made = await leads.add({ company: "Dune", "~:labels": { add: ["Rush"] } });
    expect(mini.labels.of(made.id)).toEqual(["Rush"]);
    await leads.update("a", { "~:labels": { off: ["Rush", "Paid", "new one"] } });
    expect(mini.labels.of("a")).toEqual([]);
  });

  it("that make no sense are no labels", async () => {
    const { mini } = await open({ "tb:leads:a": rec("a", { company: "Acme", "~:labels": "Rush" }), "tb:leads:b": rec("b", { company: "B", "~:labels": [1, { x: 1 }, " ok "] }) });
    expect([mini.labels.of("a"), mini.labels.of("b"), mini.labels.of("nobody"), mini.labels.of(undefined)]).toEqual([[], ["ok"], [], []]);
  });
});

describe("the form", () => {
  it("puts labels on and takes them off with the keyboard, and gives only what changed", async () => {
    const { $, blocks, leads, mini, win } = await open(LEADS);
    const form = blocks.fields($("host"), "leads", leads.get("a")), row = $("host").querySelector(".mk-labelled");
    expect([row.getAttribute("role"), row.getAttribute("aria-label"), words(row)]).toEqual(["group", "Labels", ["Rush", "Big"]]);
    expect(Object.keys(form.read())).not.toContain("~:labels");
    expect(form.dirty()).toBe(false);
    const add = [...row.querySelectorAll("button")].find((b: any) => b.textContent === "Add a label") as any, input = row.querySelector("input");
    expect(input.hidden).toBe(true);
    add.click();
    expect([input.hidden, add.hidden, win.document.activeElement === input]).toEqual([false, true, true]);
    const type = (text: string, key?: string) => { input.value = text; input.dispatchEvent(new win.Event("input", { bubbles: true })); if (key) { const e = new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }); input.dispatchEvent(e); return e.defaultPrevented; } return false; };
    expect(type("Paid", "Enter")).toBe(true);
    expect(words(row).slice(0, 3)).toEqual(["Rush", "Big", "Paid"]);
    expect(row.querySelector("[role=status]").textContent).toBe("Paid added");
    // Enter with nothing typed is the form's own.
    expect(type("", "Enter")).toBe(false);
    row.querySelector('[aria-label="Take off label Rush"]').click();
    expect(win.document.activeElement).toBe(input);
    // A comma ends one too, and typing goes on.
    type("Soon,");
    expect(win.document.activeElement).toBe(input);
    row.querySelector('[aria-label="Take off label Soon"]').click();
    // What was typed and not finished counts.
    type("Later");
    expect(form.read()["~:labels"]).toEqual({ add: ["Paid", "Later"], off: ["Rush"] });
    expect(form.dirty()).toBe(true);
    await leads.update("a", form.read(), leads.get("a"));
    expect(mini.labels.of("a")).toEqual(["Big", "Paid", "Later"]);
  });

  it("offers the labels in use, and says when there is no room", async () => {
    const { $, blocks, leads, win } = await open(LEADS);
    blocks.fields($("host"), "leads", leads.get("c"));
    const row = $("host").querySelector(".mk-labelled"), input = row.querySelector("input"), offers = () => [...row.querySelectorAll(".mk-offer button")].map((b: any) => b.textContent);
    expect(offers()).toEqual([]);
    row.querySelector(".button").click();
    expect(offers().map((w) => w.toLowerCase())).toEqual(["rush", "big"]);
    row.querySelector(".mk-offer button").click();
    expect(offers()).toEqual(["Big"]);
    for (let i = 0; i < 8; i++) { input.value = `l${i},`; input.dispatchEvent(new win.Event("input", { bubbles: true })); }
    expect(words(row).slice(0, 8)).toHaveLength(8);
    expect(row.querySelector(".form-error").textContent).toContain("Take one off");
  });

  it("keeps its other fields when called again in place, and works without a record", async () => {
    const { $, blocks, leads, mini } = await open(LEADS);
    const form = blocks.fields($("host"), "leads", { stage: "New" });
    $("host").querySelector("input").value = "Elm";
    $("host").querySelector(".mk-labelled .button").click();
    const input = $("host").querySelector(".mk-word");
    input.value = "Rush";
    const made = await leads.add(form.read());
    expect(mini.labels.of(made.id)).toEqual(["Rush"]);
  });
});

describe("the lists", () => {
  it("show the words under a row and on a card, once", async () => {
    const { $, blocks, leads, win } = await open(LEADS);
    const row = (x: any) => { const li = win.document.createElement("li"); li.className = "item"; li.innerHTML = '<span class="grow"></span>'; li.firstChild.textContent = x.company; return li; };
    blocks.longList($("list"), leads.all(), row);
    expect([...$("list").querySelectorAll(".grow")].map((g: any) => words(g))).toEqual(expect.arrayContaining([["Rush", "Big"], ["rush"], []]));
    expect($("list").querySelectorAll(".mk-labels")).toHaveLength(2);
    expect($("list").querySelector(".mk-tag").getAttribute("data-hue")).toBe(toneOf("Rush"));
    blocks.board($("list"), { columns: ["New", "Won"], records: leads.all(), by: "stage", title: (r: any) => r.company });
    expect([...$("list").querySelectorAll(".mk-labels")].map(words)).toEqual([["Rush", "Big"], ["rush"]]);
    expect(blocks.labelTags("c")).toBe(null);
  });

  it("filter by a label and find its word", async () => {
    const { $, blocks, leads, win } = await open(LEADS);
    const found = blocks.finder($("find"), "leads", { by: ["stage"], onChange: () => {} }), names = () => found.apply(leads.all()).map((x: any) => x.company).sort();
    expect(names()).toEqual(["Acme", "Birch", "Cedar"]);
    const select = [...$("find").querySelectorAll("select")].find((s: any) => s.getAttribute("aria-label") === "Labels") as any;
    expect([...select.options].map((o: any) => o.textContent)).toEqual(["Labels: all", "Rush", "Big"]);
    select.value = "Rush";
    select.dispatchEvent(new win.Event("change", { bubbles: true }));
    expect(names()).toEqual(["Acme", "Birch"]);
    select.value = "";
    select.dispatchEvent(new win.Event("change", { bubbles: true }));
    const search = $("find").querySelector("input");
    search.value = "big";
    search.dispatchEvent(new win.Event("input", { bubbles: true }));
    await settle(250);
    expect(names()).toEqual(["Acme"]);
  });

  it("have no filter for labels while there are none", async () => {
    const { $, blocks, leads } = await open({ "tb:leads:c": rec("c", { company: "Cedar", stage: "New" }) });
    blocks.finder($("find"), "leads", { by: ["stage"], onChange: () => {} }).apply(leads.all());
    expect(([...$("find").querySelectorAll("select")].find((s: any) => s.getAttribute("aria-label") === "Labels") as any).hidden).toBe(true);
  });
});
