// @vitest-environment node
// The forms of a made app (docs/design/builder-app-forms.md): what a field takes, said beside it while the form is filled in; what a new
// record starts with; and what was typed and not saved, there again after the window was closed. The page's own runtime and the
// blocks are run from the text they ship as, over one pretend Mini storage, so a second `open` is the app opened again.
import { Window } from "happy-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DRAFT_LIMITS, DRAFT_PREFIX } from "../src/core/app/drafts";
import { fittingRules } from "../src/core/app/fieldRules";
import { blocksFor } from "../src/core/app/kit";
import { readTables } from "../src/core/app/records";
import { appBootSource } from "../src/core/app/runtime";
import { SAMPLES_KEY, type SampleState } from "../src/core/app/sampleRecords";
import { surfacesOf } from "../src/core/app/surfaces";
import { draftOf } from "../src/core/blueprints";
import { applyFields, readFields, SHARED_WORDS } from "../src/core/fieldsEdit";
import { installPackage } from "../src/core/package";
import { WORK } from "../src/core/ready/work";
import { composeApp } from "../src/core/ready/compose";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

const TABLES = {
  clients: { one: "client", title: "name", fields: { name: "text!" } },
  visits: {
    one: "visit",
    title: "what",
    fields: { what: "text!", client: "link: clients", rating: "number", hours: "number", start: "date", end: "date", stage: "choice: Planned | Done", site: "url", owner: "text", paid: "yesno", notes: "long" },
    checks: { what: "3 to 20 characters", rating: "1 to 5", hours: "more than 0", end: "start or later" },
    defaults: { start: "today", end: "in 7 days", owner: "last", hours: 2, stage: "Done" },
  },
};
const page = (tables: unknown = TABLES) =>
  `<!doctype html><html><head><title>Visits</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script><script>${Object.keys(tables as object).map((t) => `mini.table("${t}");`).join("")}</script></body></html>`;
const day = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const rec = (id: string, fields: object) => ({ id, createdAt: 1, updatedAt: 1, ...fields });
const VISIT = rec("v1", { what: "Garden plan", rating: 9, start: "2026-01-10", end: "2026-01-12", stage: "Planned", owner: "Ana" });

afterEach(() => vi.unstubAllGlobals());

function store(seed: Record<string, unknown> = {}) {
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
  return { kv, cap, watch: (fn: any) => void watchers.push(fn), drafts: () => [...kv.keys()].filter((k) => k.startsWith(DRAFT_PREFIX)) };
}

/** The app opened: its page, with the blocks in reach of the test. */
async function open(s: ReturnType<typeof store>, html = page()) {
  const win = new Window() as any;
  Object.defineProperty(win, "parent", { value: { postMessage: () => undefined } });
  win.document.body.innerHTML = `<script type="application/json" data-mini-tables>${/data-mini-tables>([\s\S]*?)<\/script>/.exec(html)?.[1]}</script><form id="own"><div id="host"></div></form>`;
  new Function("window", "document", appBootSource(surfacesOf(html), html))(win, win.document);
  const mb = win.__mb;
  mb.kv({ watch: s.watch, cap: s.cap });
  let mini: any;
  const names = ["document", "window", "Event", "KeyboardEvent", "MouseEvent", "CSS"];
  await mb.start((_l: unknown, _s: unknown, m: unknown) => { mini = m; });
  const blocks = new Function("mini", "localStorage", ...names, `${blocksFor("editor(); fields();")}\nreturn { editor, fields };`)(mini, win.localStorage, ...names.map((n) => win[n] ?? {}));
  const $ = (css: string) => win.document.querySelector(css);
  const at = (name: string) => win.document.querySelector(`[name="${name}"]`);
  return {
    win, mini, $, at,
    editor: blocks.editor as (table: string, record?: unknown, options?: unknown) => any,
    fields: blocks.fields as (el: unknown, table: string, values?: unknown) => any,
    /** Types into a field and leaves it. */
    type: (name: string, value: string, leave = true) => {
      const el = at(name);
      el.value = value;
      el.dispatchEvent(new win.Event("input", { bubbles: true }));
      if (!leave) return;
      el.dispatchEvent(new win.Event("change", { bubbles: true }));
      el.dispatchEvent(new win.Event("focusout", { bubbles: true }));
    },
    said: (name: string) => { const e = win.document.getElementById(`${at(name).id}-e`); return e.hidden ? "" : e.textContent; },
    press: (text: string) => { const b = [...win.document.querySelectorAll("button")].find((x: any) => x.textContent === text); if (!b) throw new Error(`no button ${text}`); (b as any).click(); },
    save: () => $("dialog form").dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true })),
    escape: () => $("dialog").dispatchEvent(new win.Event("cancel", { cancelable: true })),
    close: async () => { win.dispatchEvent(new win.Event("pagehide")); await mb.flush(); await settle(); },
  };
}
const rows = (s: ReturnType<typeof store>, table = "visits") => [...s.kv].filter(([k]) => k.startsWith(`tb:${table}:`)).map(([, v]) => v as Record<string, unknown>);

describe("what a field takes", () => {
  it("is declared beside the fields, in a few plain forms", () => {
    const { tables, problems } = readTables(page());
    expect(problems).toEqual([]);
    const f = (n: string) => tables.find((t) => t.name === "visits")?.fields.find((x) => x.name === n);
    expect(f("rating")?.rules).toEqual({ said: "1 to 5", all: [{ op: ">=", to: { number: 1 } }, { op: "<=", to: { number: 5 } }] });
    expect(f("end")?.rules?.all).toEqual([{ op: ">=", to: { field: "start" } }]);
    expect(f("hours")?.start).toBe(2);
  });

  it("what cannot be meant is said to the model, by name, and leaves the rest as it is", () => {
    const wrong = { ...TABLES, visits: { ...TABLES.visits, checks: { rating: "nice", end: "after rating", hours: "5 to 1", ghost: "1 to 5", paid: "1 to 5", what: "3 to 20 characters" }, defaults: { stage: "Lost", start: "soon", hours: "two" } } };
    const { tables, problems } = readTables(page(wrong));
    expect(problems).toHaveLength(8);
    expect(problems.join("\n")).toContain('"checks" of the table "visits" names "ghost", which is not one of its fields.');
    expect(problems.join("\n")).toContain('"stage" is a choice: write one of its words (Planned, Done) or "last"');
    expect(tables.find((t) => t.name === "visits")?.fields.find((x) => x.name === "what")?.rules?.said).toBe("3 to 20 characters");
  });

  it("is said beside the field as it is left, goes as soon as it is right, and nothing is said of a field nobody touched", async () => {
    const p = await open(store());
    p.editor("visits");
    p.type("rating", "7", false);
    expect(p.said("rating")).toBe("");
    p.type("rating", "7");
    expect(p.said("rating")).toBe("The rating must be from 1 to 5.");
    expect(p.at("rating").getAttribute("aria-invalid")).toBe("true");
    expect(p.at("rating").getAttribute("aria-describedby")).toBe(`${p.at("rating").id}-e`);
    expect([p.at("rating").min, p.at("rating").max]).toEqual(["1", "5"]);
    // The name is missing too, and is not scolded for before it was reached.
    expect(p.said("what")).toBe("");
    p.type("rating", "4", false);
    expect(p.said("rating")).toBe("");
    p.type("end", day(-1));
    expect(p.said("end")).toBe("The end cannot be before the start.");
    // It is right again once the other field moves.
    p.type("start", day(-2));
    expect(p.said("end")).toBe("");
    p.type("what", "ab");
    expect(p.said("what")).toContain("3");
  });

  it("Save marks every field that is wrong, goes to the first and keeps what was typed", async () => {
    const s = store(), p = await open(s);
    p.editor("visits");
    p.type("hours", "0", false);
    p.type("rating", "6", false);
    p.save();
    expect([p.said("what"), p.said("rating"), p.said("hours")]).toEqual(["Give the what of the visit.", "The rating must be from 1 to 5.", "The hours must be more than 0."]);
    expect(p.win.document.activeElement).toBe(p.at("what"));
    expect(p.$(".form-error[role=alert]").textContent).toBe("Look at the 3 fields marked above.");
    p.type("what", "Garden");
    p.type("rating", "5");
    p.type("hours", "1");
    p.save();
    await p.close();
    expect(rows(s)).toMatchObject([{ what: "Garden", rating: 5, hours: 1 }]);
  });

  it("an address is taken without https://, and an old value that no longer fits holds up no other change", async () => {
    const s = store({ "tb:visits:v1": VISIT }), p = await open(s);
    p.editor("visits", { id: "v1" });
    p.type("site", "example.com/plan");
    expect(p.at("site").value).toBe("https://example.com/plan");
    p.save();
    await p.close();
    // Its rating of 9 is from before the check was there.
    expect(rows(s)).toMatchObject([{ site: "https://example.com/plan", rating: 9 }]);
  });

  it("holds for the page's own calls and for the Agent's, with the same words", async () => {
    const s = store({ "tb:visits:v1": VISIT }), p = await open(s);
    const visits = p.mini.table("visits");
    expect(() => visits.add({ what: "Garden", rating: 7 })).toThrow("The rating must be from 1 to 5.");
    expect(() => visits.update("v1", { end: "2026-01-01" })).toThrow("The end cannot be before the start.");
    const draft = { ...draftOf("live"), id: "com.acme.visits", name: "Visits", app: { html: page(), header: { name: "Visits", description: "Visits", icon: "users", permissions: [] }, turns: [], head: 0 } } as unknown as Draft;
    const text = unzipStored(installPackage(draft))["worker.js"] ?? "";
    const actions = new Function(`return ${text.replace(/^\/\/.*\nexport default /, "").replace(/;\s*$/, "")}`)() as Record<string, (i: unknown, c: unknown) => Promise<any>>;
    const run = (name: string, input: unknown) => (actions[`com.acme.visits.${name}.v1`] as (i: unknown, c: unknown) => Promise<any>)(input, { cap: s.cap });
    await expect(run("visits.add", { what: "Garden", rating: 7 })).rejects.toThrow("The rating must be from 1 to 5.");
    await expect(run("visits.update", { id: "v1", hours: 0 })).rejects.toThrow("The hours must be more than 0.");
    // It starts as one from the form does. "last" is for a person who sees it before saving.
    expect((await run("visits.add", { what: "Garden" })).item).toMatchObject({ start: day(0), end: day(7), hours: 2, stage: "Done", owner: "" });
  });
});

describe("what a new record starts with", () => {
  it("is in the form, gives way to what the app gives, and is what the app's own add takes too", async () => {
    const s = store({ "tb:visits:v1": VISIT }), p = await open(s);
    p.editor("visits", { hours: 5 });
    expect(["start", "end", "hours", "stage", "owner"].map((n) => p.at(n).value)).toEqual([day(0), day(7), "5", "Done", "Ana"]);
    expect(p.mini.table("visits").add({ what: "Garden", stage: "Planned" })).toMatchObject({ start: day(0), hours: 2, stage: "Planned", owner: "" });
  });

  it("is not put into a record that is there and has none", async () => {
    const p = await open(store({ "tb:visits:v1": rec("v1", { what: "Garden plan" }) }));
    p.editor("visits", { id: "v1" });
    expect([p.at("start").value, p.at("hours").value]).toEqual(["", ""]);
  });
});

describe("a record from before a rule", () => {
  // The app asks for a phone now, keeps the weight as a number, has fewer stages, and wants a day to come and a proper address.
  const NOW = {
    visits: {
      one: "visit", title: "what",
      fields: { what: "text!", phone: "text!", mail: "email", weight: "number", stage: "choice: Planned | Done", rating: "number", start: "date", code: "text unique", notes: "long" },
      checks: { rating: "1 to 5", start: "today or later", notes: "at most 10 characters" },
    },
  };
  const OLD = rec("v1", { what: "Garden plan", mail: "asha at home", weight: "12 kg", stage: "Lost", rating: 9, start: "2026-01-10", code: "A1", notes: "Bring the long ladder." });
  const html = page(NOW);
  const shown = (p: Awaited<ReturnType<typeof open>>, name: string) => { const e = p.win.document.getElementById(`${p.at(name).id}-o`); return !e || e.hidden ? "" : e.textContent; };
  const TOP = "Some of this does not fit what is asked for now. It can stay as it is.";

  it("says beside each field what to put there, as no fault, and saves another change without losing anything", async () => {
    const s = store({ "tb:visits:v1": OLD, "tb:visits:v2": rec("v2", { ...OLD, id: "v2", what: "Shed" }) }), p = await open(s, html);
    p.editor("visits", p.mini.table("visits").get("v1"));
    expect(Object.fromEntries(Object.keys(NOW.visits.fields).map((n) => [n, shown(p, n)]))).toEqual({
      what: "", start: "",
      phone: "Give the phone of the visit.",
      mail: "The mail must be an email address, like name@example.com.",
      weight: "The weight must be a number. It was “12 kg” before.",
      stage: '"Lost" is not a stage. Use Planned or Done.',
      rating: "The rating must be from 1 to 5.",
      code: 'There is already a visit with the code "A1": Shed.',
      notes: "The notes takes at most 10 characters. This has 22.",
    });
    expect(p.$("[data-mini-fields] .sub").textContent).toBe(TOP);
    expect(p.at("phone").getAttribute("aria-invalid")).toBeNull();
    expect(p.at("phone").getAttribute("aria-describedby")).toBe(`${p.at("phone").id}-e ${p.at("phone").id}-o`);
    // Typed over, the note goes; put back as it was, it is there again and nothing is wrong.
    p.type("rating", "7");
    expect([shown(p, "rating"), p.said("rating")]).toEqual(["", "The rating must be from 1 to 5."]);
    p.type("rating", "9");
    expect([shown(p, "rating"), p.said("rating")]).toEqual(["The rating must be from 1 to 5.", ""]);
    p.type("phone", "5550100");
    p.type("phone", "");
    expect([shown(p, "phone"), p.said("phone")]).toEqual(["Give the phone of the visit.", ""]);
    p.type("what", "Garden and shed");
    p.save();
    await p.close();
    const [r] = rows(s);
    expect(r).toMatchObject({ mail: "asha at home", stage: "Lost", rating: 9, start: "2026-01-10", code: "A1", notes: "Bring the long ladder.", what: "Garden and shed", "~weight": "12 kg" });
    expect(p.mini.table("visits").older("v1").weight).toEqual({ message: "The weight must be a number.", was: "12 kg" });
  });

  it("is taken whole from an app's own form, and an Undo puts back what it had", async () => {
    const s = store({ "tb:visits:v1": OLD }), p = await open(s, html), visits = p.mini.table("visits");
    expect(visits.update("v1", { ...visits.get("v1"), what: "Shed" })).toMatchObject({ what: "Shed", mail: "asha at home" });
    const was = visits.get("v1");
    const saved = visits.update("v1", { phone: "5550100", weight: 12, mail: "asha@example.com", rating: 4, stage: "Done", code: "B2" });
    expect(visits.older("v1")).toEqual({ notes: { message: "The notes takes at most 10 characters. This has 22.", was: "" } });
    visits.update("v1", { what: "Shed roof" });
    expect(visits.restore(was, saved)).toMatchObject({ what: "Shed roof", phone: "", weight: null, mail: "asha at home", rating: 9, stage: "Lost", code: "A1" });
    expect(visits.older("v1").phone).toEqual({ message: "Give the phone of the visit.", was: "" });
    // Anything new is held to the rules as before.
    for (const [patch, why] of [[{ mail: "ben at home" }, "email address"], [{ rating: 8 }, "from 1 to 5"], [{ stage: "Gone" }, "is not a stage"], [{ what: "" }, "Give the what"]] as const) expect(() => visits.update("v1", patch)).toThrow(why);
    expect(visits.older("nobody")).toEqual({});
  });

  it("an Undo of what filled a field that had words in it brings the words back too", async () => {
    const s = store({ "tb:visits:v1": OLD }), p = await open(s, html), visits = p.mini.table("visits"), was = visits.get("v1");
    visits.restore(was, visits.update("v1", { weight: 12 }));
    expect(visits.older("v1").weight.was).toBe("12 kg");
    await p.close();
    expect(rows(s)).toMatchObject([{ "~weight": "12 kg" }]);
  });

  it("one that fits says nothing, and neither does a new one", async () => {
    const p = await open(store({ "tb:visits:v1": rec("v1", { what: "Garden plan", phone: "5550100", stage: "Done" }) }), html);
    p.editor("visits", { id: "v1" });
    expect(p.$("[id$='-o']")).toBeNull();
    expect(p.$("[data-mini-fields]").textContent).not.toContain(TOP);
    expect(p.mini.table("visits").older("v1")).toEqual({});
    p.escape();
    p.editor("visits");
    expect(p.$("[id$='-o']")).toBeNull();
  });
});

describe("a draft", () => {
  it("is there again after the app was closed, says so, and goes once it is saved", async () => {
    const s = store();
    let p = await open(s);
    p.editor("visits");
    p.type("what", "Garden", false);
    p.at("paid").checked = true;
    p.at("paid").dispatchEvent(new p.win.Event("change", { bubbles: true }));
    await p.close();
    expect(s.drafts()).toHaveLength(1);
    expect(rows(s)).toEqual([]);
    p = await open(s);
    p.editor("visits");
    expect([p.at("what").value, p.at("paid").checked]).toEqual(["Garden", true]);
    expect(p.$(".mk-draft").textContent).toMatch(/^Your draft from .+ is back\. Only you see it\.Start over$/);
    p.save();
    await p.close();
    expect(rows(s)).toMatchObject([{ what: "Garden", paid: true }]);
    expect(s.drafts()).toEqual([]);
  });

  it("stays through Escape, and goes with Cancel, whose Undo brings it back", async () => {
    const s = store(), p = await open(s);
    p.editor("visits");
    p.type("what", "Garden", false);
    p.escape();
    expect(p.$("dialog[open]")).toBeNull();
    p.editor("visits");
    expect(p.at("what").value).toBe("Garden");
    p.press("Cancel");
    await settle();
    expect(s.drafts()).toEqual([]);
    p.press("Undo");
    expect(p.at("what").value).toBe("Garden");
    await vi.waitFor(() => expect(s.drafts()).toHaveLength(1));
  });

  it("Start over empties the form, and can be taken back", async () => {
    const s = store(), p = await open(s);
    p.editor("visits");
    p.type("what", "Garden", false);
    p.escape();
    p.editor("visits");
    p.press("Start over");
    expect(p.at("what").value).toBe("");
    await settle();
    expect(s.drafts()).toEqual([]);
    p.press("Undo");
    expect(p.at("what").value).toBe("Garden");
  });

  it("is one for each record, and one for each thing a new record is started from", async () => {
    const s = store({ "tb:visits:v1": VISIT, "tb:clients:c1": rec("c1", { name: "Alder" }), "tb:clients:c2": rec("c2", { name: "Birch" }) }), p = await open(s);
    p.editor("visits", { id: "v1" });
    p.type("notes", "Bring the plan", false);
    p.escape();
    p.editor("visits", { client: "c1" });
    expect(p.at("notes").value).toBe("");
    p.type("what", "For Alder", false);
    p.escape();
    p.editor("visits", { client: "c2" });
    expect(p.at("what").value).toBe("");
    p.escape();
    p.editor("visits", { client: "c1" });
    expect(p.at("what").value).toBe("For Alder");
    p.escape();
    p.editor("visits", { id: "v1" });
    expect(p.at("notes").value).toBe("Bring the plan");
  });

  it("says what somebody else wrote there meanwhile, and leaves the rest of the record to them", async () => {
    const s = store({ "tb:visits:v1": VISIT });
    let p = await open(s);
    p.editor("visits", { id: "v1" });
    p.type("what", "Garden and shed", false);
    await p.close();
    s.kv.set("tb:visits:v1", { ...VISIT, what: "Garden plan B", owner: "Bo", updatedAt: 5 });
    p = await open(s);
    p.editor("visits", { id: "v1" });
    expect([p.at("what").value, p.at("owner").value]).toEqual(["Garden and shed", "Bo"]);
    expect(p.at("what").closest(".label").textContent).toContain('Changed meanwhile to "Garden plan B". Saving puts yours back.');
    p.save();
    await p.close();
    expect(rows(s)).toMatchObject([{ what: "Garden and shed", owner: "Bo" }]);
  });

  it("holds several files of one field, and keeps what somebody else added there meanwhile", async () => {
    const tables = { visits: { ...TABLES.visits, fields: { ...TABLES.visits.fields, client: "text", photos: "files" } } };
    const file = (id: string) => ({ id: `abcdefgh${id}`, name: `${id}.png`, type: "image/png", size: 3 });
    const s = store({ "tb:visits:v1": { ...VISIT, photos: [file("a"), file("b")] } });
    let p = await open(s, page(tables));
    const shown = () => [...p.$("[data-mini-fields] .mk-lot").querySelectorAll('[aria-label^="Remove the file"]')].map((x: any) => x.getAttribute("aria-label").slice(16));
    const away = (name: string) => p.$(`[aria-label="Remove the file ${name}"]`).click();
    p.editor("visits", { id: "v1" });
    expect(shown()).toEqual(["a.png", "b.png"]);
    away("a.png");
    await p.close();
    expect(s.drafts()).toEqual([`${DRAFT_PREFIX}visits:v1`]);
    s.kv.set("tb:visits:v1", { ...VISIT, photos: [file("a"), file("b"), file("c")], updatedAt: 5 });
    p = await open(s, page(tables));
    p.editor("visits", { id: "v1" });
    expect(shown()).toEqual(["b.png", "c.png"]);
    expect(p.$("dialog").textContent).toContain("is back. Only you see it.");
    expect(p.$("dialog").textContent).not.toContain("Changed meanwhile");
    p.press("Start over");
    expect(shown()).toEqual(["a.png", "b.png", "c.png"]);
    p.press("Undo");
    expect(shown()).toEqual(["b.png", "c.png"]);
    p.save();
    await p.close();
    expect(rows(s)).toMatchObject([{ photos: [{ name: "b.png" }, { name: "c.png" }] }]);
    expect(s.drafts()).toEqual([]);
  });

  it("goes with its record, with age and with number, and nothing typed leaves none", async () => {
    const old = { at: Date.now() - (DRAFT_LIMITS.days + 1) * 864e5, v: { what: "x" }, w: {} };
    const s = store({ "tb:visits:v1": VISIT, "df:visits:v1": old, "df:visits:gone": { ...old, at: Date.now() }, "df:visits:+": "broken", "df:visits:+a": { ...old, at: Date.now() } });
    const p = await open(s);
    await settle();
    expect(s.drafts()).toEqual(["df:visits:+a"]);
    p.editor("visits", { id: "v1" });
    p.type("notes", "x", false);
    p.type("notes", "", false);
    p.escape();
    await settle();
    expect(s.drafts()).toEqual(["df:visits:+a"]);
    p.editor("visits", { id: "v1" });
    p.type("notes", "x", false);
    await vi.waitFor(() => expect(s.drafts()).toContain("df:visits:v1"));
    p.mini.table("visits").remove("v1");
    await vi.waitFor(() => expect(s.drafts()).toEqual(["df:visits:+a"]));
  });

  it("is no record: no list, no action and nothing that is watched has it", async () => {
    const s = store(), p = await open(s), seen: unknown[] = [];
    p.mini.table("visits").onChange((all: unknown) => seen.push(all));
    p.editor("visits");
    p.type("what", "Secret garden", false);
    await settle(120);
    expect(s.drafts()).toHaveLength(1);
    expect(p.mini.table("visits").all()).toEqual([]);
    expect(JSON.stringify(seen)).not.toContain("Secret");
  });

  it("a form of the app's own has one too, ended by the save that follows its read()", async () => {
    const s = store();
    let p = await open(s);
    p.fields(p.$("#host"), "visits");
    p.type("what", "Garden", false);
    await p.close();
    p = await open(s);
    const form = p.fields(p.$("#host"), "visits");
    expect(p.at("what").value).toBe("Garden");
    p.mini.table("visits").add(form.read());
    await settle();
    expect(s.drafts()).toEqual([]);
  });
});

describe("a sample record", () => {
  it("is checked like any other when it is changed, stays a sample, and has no draft", async () => {
    const s = store({ [SAMPLES_KEY]: { v: 1, rows: { visits: [rec("s1", { what: "Sample visit", rating: 3 })] }, changed: [] } }), p = await open(s);
    p.editor("visits", p.mini.table("visits").get("s1"));
    p.type("rating", "8");
    expect(p.said("rating")).toBe("The rating must be from 1 to 5.");
    expect(p.said("what")).toBe("");
    p.type("rating", "2");
    await p.mini.table("visits");
    expect(s.drafts()).toEqual([]);
    p.save();
    await p.close();
    expect(rows(s)).toEqual([]);
    expect(s.drafts()).toEqual([]);
    expect((s.kv.get(SAMPLES_KEY) as SampleState).rows.visits).toMatchObject([{ id: "s1", what: "Sample visit", rating: 2 }]);
  });
});

describe("fields changed by hand", () => {
  it("keep the checks and defaults that still fit", () => {
    const fields = readTables(page()).tables.find((t) => t.name === "visits")?.fields ?? [];
    expect(fittingRules(TABLES.visits, fields)).toEqual({ checks: TABLES.visits.checks, defaults: TABLES.visits.defaults });
    expect(fittingRules(TABLES.visits, fields.filter((f) => f.name !== "start"))).toEqual({ checks: { what: "3 to 20 characters", rating: "1 to 5", hours: "more than 0" }, defaults: { end: "in 7 days", owner: "last", hours: 2, stage: "Done" } });
    expect(fittingRules({}, fields)).toEqual({});
  });

  it("a word that was typed over is what a new one starts with, and a field that changed its kind loses what it cannot have", () => {
    const html = composeApp(WORK[0] as (typeof WORK)[number]).html;
    const t = readTables(html).tables.find((x) => x.fields.some((f) => f.type === "choice" && (f.options?.length ?? 0) > 1 && f.options?.every((o) => !SHARED_WORDS.has(o))));
    const f = t?.fields.find((x) => x.type === "choice" && x.options?.every((o) => !SHARED_WORDS.has(o)));
    const [, second] = f?.options ?? [];
    if (!t || !f || !second) throw new Error("no choice to rename");
    const ruled = html.replace(/(<script\b[^>]*data-mini-tables[^>]*>)([\s\S]*?)(<\/script>)/, (_m, a: string, b: string, c: string) => { const d = JSON.parse(b); d[t.name].defaults = { [f.name]: second }; d[t.name].checks = { [t.title]: "2 characters or more" }; return a + JSON.stringify(d) + c; });
    const before = readFields(ruled);
    if (!before) throw new Error("no fields");
    const got = applyFields(ruled, before.tables.map((x) => (x.name !== t.name ? x : { ...x, rows: x.rows.map((r) => (r.id === f.name ? { ...r, options: r.options?.map((o) => (o.word === second ? { ...o, word: "Quite another" } : o)) } : r)) })));
    if ("problem" in got) throw new Error(got.problem);
    const after = readTables(got.html);
    expect(after.problems).toEqual([]);
    const now = after.tables.find((x) => x.name === t.name);
    expect(now?.fields.find((x) => x.name === f.name)?.start).toBe("Quite another");
    expect(now?.fields.find((x) => x.name === t.title)?.rules?.said).toBe("2 characters or more");
  });
});
