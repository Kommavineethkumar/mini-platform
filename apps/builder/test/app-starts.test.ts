// @vitest-environment happy-dom
// What a new record of a made app starts from (core/app/starts.ts): kept by `mini.starts`, and what a person sees of it in a form.
import { beforeEach, describe, expect, it } from "vitest";
import { blocksFor } from "../src/core/app/kit";
import { type TeamViews, VIEW_LIMITS, type ViewField, viewKeeper } from "../src/core/app/views";

const TABLES = {
  clients: { one: "client", title: "name", fields: { name: "text!" } },
  assets: {
    one: "asset", title: "name",
    fields: { name: "text!", tag: "text unique", kind: "choice: Laptop | Phone | Desk", client: "link: clients", cost: "number", due: "date", seen: "datetime", ready: "yesno", photo: "file", notes: "long" },
  },
  tags: { one: "tag", fields: { name: "text!", color: "text" } },
};
type Row = Record<string, unknown> & { id: string };
const rows: Record<string, Row[]> = { clients: [{ id: "c1", name: "Alder" }, { id: "c2", name: "Birch" }] };
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

/** What a workspace keeps. `may`: this person's level. */
function workspace() {
  const kept = new Map<string, { value: Record<string, unknown>; by: string; rev: number }>();
  const subs = new Set<() => void>();
  let rev = 0;
  const as = (me: string, level: "view" | "add" | "edit"): TeamViews => {
    const may = (id?: string) => level === "edit" || (level === "add" && (!id || !kept.has(id) || kept.get(id)?.by === me));
    const change = (id: string, run: () => void) => { if (!may(id)) throw new Error("You can use this template but not change it."); run(); for (const f of [...subs]) f(); };
    return {
      list: async () => [...kept].map(([id, k]) => ({ id, value: k.value, by: k.by, mine: k.by === me, rev: k.rev })),
      save: async (id, value) => change(id, () => void kept.set(id, { value: JSON.parse(JSON.stringify(value)), by: kept.get(id)?.by ?? me, rev: ++rev })),
      remove: async (id) => change(id, () => void kept.delete(id)),
      may,
      onChange: (cb) => { subs.add(cb); return () => void subs.delete(cb); },
    };
  };
  return { as, kept };
}

const local = (m = new Map<string, string>()) => ({ m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
let store = local();
let known: ViewField[] = [];
/** Clients that were joined into another (records.ts `nowId`). */
let goneInto: Record<string, string> = {};
const keeper = (team: () => TeamViews | null = () => null) => viewKeeper({ addEventListener: () => {} }, store, VIEW_LIMITS, team, () => (team() ? "Office" : null), () => known, "template", (_t, f, id) => (f === "client" ? (goneInto[id] ?? id) : id));

// ---- the form ------------------------------------------------------------------------------------------

const $ = <E extends HTMLElement = HTMLElement>(css: string) => document.querySelector(css) as E;
const at = (name: string) => $<HTMLInputElement>(`#form [name="${name}"]`);
const button = (name: string) => [...document.querySelectorAll("button")].find((n) => n.textContent === name && !n.closest("[hidden]") && !n.hidden) as HTMLButtonElement | undefined;
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no button ${name}`); b.click(); await settle(); };
const type = (name: string, value: string) => { at(name).value = value; at(name).dispatchEvent(new Event("input", { bubbles: true })); };
const from = () => $<HTMLSelectElement>("#form .mk-from select");
const choices = () => (from().closest(".mk-start") as HTMLElement).hidden ? [] : [...from().querySelectorAll("optgroup,option")].map((o) => o.getAttribute("label") ?? o.textContent);
const start = (name: string) => { from().value = [...from().options].find((o) => o.textContent === name)?.value ?? "?"; from().dispatchEvent(new Event("change", { bubbles: true })); };
const dialog = () => $<HTMLDialogElement>("dialog.mk-view");
const ticks = () => [...dialog().querySelectorAll(".mk-check")].map((l) => `${l.querySelector("input")?.checked ? "+" : "-"}${l.firstElementChild?.nextElementSibling?.firstChild?.textContent}: ${l.querySelector(".sub")?.textContent}`);
const tick = (label: string) => { const l = [...dialog().querySelectorAll(".mk-check")].find((x) => x.textContent?.startsWith(label)); (l?.querySelector("input") as HTMLInputElement).click(); };
const submit = async (name?: string) => {
  if (name !== undefined) dialog().querySelector<HTMLInputElement>("input.field")!.value = name;
  dialog().querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await settle();
};
let form: { read(): Record<string, unknown>; dirty(): boolean };
interface Opened { team?: TeamViews | null; table?: string; values?: Record<string, unknown>; begin?: Record<string, unknown>; can?: boolean; fixed?: Record<string, unknown> }
let api: ReturnType<ReturnType<typeof keeper>>;
/** The form is opened: a page of its own each time, over what was kept. */
async function open({ team = null, table = "assets", values = {}, begin = {}, can = true, fixed }: Opened = {}) {
  document.head.innerHTML = "";
  document.body.innerHTML = `<script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><form id="form"></form>`;
  const starts = keeper(() => team);
  const mini = {
    table: (n: string) => ({ all: () => rows[n] ?? [], get: () => null, start: (g: object) => ({ ...begin, ...g }) }),
    starts: (n: string) => (api = starts(n)), can: () => can, keepFile: async () => null,
  };
  const { fields } = new Function("mini", "localStorage", `${blocksFor("fields();")}\nreturn { fields };`)(mini, store) as { fields(...a: unknown[]): typeof form };
  form = fields($("#form"), table, values, undefined, fixed);
  await settle();
}

beforeEach(() => { store = local(); known = []; });

describe("what a new record starts from", () => {
  it("is nothing to see until there is a template, and is not offered where it would not help", async () => {
    await open();
    expect([choices(), Boolean(button("Save as template"))]).toEqual([[], true]);
    await open({ table: "tags" });
    expect(button("Save as template")).toBeUndefined();
    await open({ can: false });
    expect(button("Save as template")).toBeUndefined();
  });

  it("is kept with the values picked for it, days counted from today, and fills the next form", async () => {
    await open();
    type("name", "Staff laptop");
    type("tag", "LT-17");
    type("kind", "Phone");
    type("client", "c2");
    type("cost", "900");
    type("due", day(14));
    type("seen", `${day(1)}T10:30`);
    at("ready").checked = true;
    type("notes", "Check the charger");
    await press("Save as template");
    // The tag is one of a kind and never goes in.
    expect(ticks()).toEqual(["+Name: Staff laptop", "+Kind: Phone", "+Client: Birch", "+Cost: 900", "+Due: in 14 days", "+Seen: tomorrow, 10:30", "+Ready: Yes", "+Notes: Check the charger"]);
    tick("Notes");
    await submit("New starter");
    expect(dialog()).toBeNull();
    expect(JSON.parse(store.m.get("app:starts:assets") ?? "[]")).toMatchObject([{ name: "New starter", state: { set: { name: "Staff laptop", kind: "Phone", client: "c2", cost: "900", due: { in: 14 }, seen: { in: 1, at: "10:30" }, ready: true } } }]);

    await open();
    expect(choices()).toEqual(["Blank", "Yours", "New starter"]);
    expect(form.dirty()).toBe(false);
    start("New starter");
    expect(form.read()).toMatchObject({ name: "Staff laptop", tag: null, kind: "Phone", client: "c2", cost: 900, due: day(14), seen: `${day(1)}T10:30`, ready: true, notes: null });
    expect($("#form .mk-start [role=status]").textContent).toBe("Fills in: Name, Kind, Client, Cost, Due, Seen, Ready");
    start("Blank");
    expect(form.dirty()).toBe(false);
  });

  it("names the client that stayed where the one it was kept with was joined into another, and that one again when it comes back", async () => {
    await open();
    await api.save({ name: "Laptop", state: { set: { kind: "Laptop", client: "c1" } } });
    const all = rows.clients;
    rows.clients = [{ id: "c2", name: "Birch" }];
    goneInto = { c1: "c2" };
    try {
      await open();
      start("Laptop");
      expect(form.read()).toMatchObject({ kind: "Laptop", client: "c2" });
    } finally { rows.clients = all as Row[]; goneInto = {}; }
    await open();
    start("Laptop");
    expect(form.read()).toMatchObject({ kind: "Laptop", client: "c1" });
  });

  it("leaves what was typed and what the app gave, and the next one takes back only what the last one filled in", async () => {
    await open();
    await api.save({ name: "Laptop", state: { set: { name: "Laptop", kind: "Laptop", client: "c1", cost: "900" } } });
    await api.save({ name: "Desk", state: { set: { name: "Desk", kind: "Desk", notes: "Two people carry it" } } });
    await open({ values: { client: "c2" } });
    type("cost", "50");
    start("Laptop");
    expect(form.read()).toMatchObject({ name: "Laptop", client: "c2", cost: 50 });
    type("name", "Old laptop");
    start("Desk");
    expect(form.read()).toMatchObject({ name: "Old laptop", kind: "Desk", client: "c2", cost: 50, notes: "Two people carry it" });
    start("Laptop");
    expect(form.read()).toMatchObject({ name: "Old laptop", kind: "Laptop", notes: null });
    // What a ready-made app sets by itself is no wish of anybody's: only what was asked for stands.
    await open({ values: { cost: 10, client: "c2" }, fixed: { client: "c2" } });
    start("Laptop");
    expect(form.read()).toMatchObject({ client: "c2", cost: 900 });
  });

  it("goes over what is gone, and reads a field and a choice that are called something else today", async () => {
    await open();
    await api.save({ name: "Old", state: { set: { client: "c9", kind: "Notebook", price: "70", nothing: "x" } } });
    known = [{ name: "kind", was: { Notebook: "Phone" } }, { name: "cost", moved: [{ name: "price" }] }];
    await open();
    start("Old");
    expect(form.read()).toMatchObject({ client: null, kind: "Phone", cost: 70 });
    await press("Edit template");
    await submit();
    // A teammate with the version before finds the field under its first name; what this form cannot show stays in.
    expect(api.list()[0]?.state.set).toEqual({ client: "c9", kind: "Phone", price: "70", nothing: "x" });
  });

  it("made in a version of the app where a field was of another kind fills in what this one can take, and says so of nothing else", async () => {
    await open();
    // A link to a customer in another app, a day, a number and yes or no there; a line of text, a number, a day and a number here.
    await api.save({ name: "Newer", state: { set: { name: { ref: "local.crm/customer/7", name: "Acme" }, notes: { in: 3 }, cost: "about 9", due: "Friday", ready: "Yes", kind: "Desk" } } });
    await open();
    start("Newer");
    expect(form.read()).toMatchObject({ name: "Acme", notes: null, cost: null, due: null, ready: false, kind: "Desk" });
    expect($("#form .mk-start [role=status]").textContent).toBe("Fills in: Name, Kind");
    // Changed here, it keeps what only the other version can show.
    await press("Edit template");
    await submit("Newer still");
    expect(api.list()[0]?.state.set).toEqual({ name: { ref: "local.crm/customer/7", name: "Acme" }, notes: { in: 3 }, cost: "about 9", due: "Friday", ready: "Yes", kind: "Desk" });
  });

  it("is made from a record that is there: not its name, nor what each one starts with, and days from when it was made", async () => {
    const made = Date.now() - 5 * 864e5;
    const values = { id: "a1", createdAt: made, name: "Ann's phone", tag: "PH-2", kind: "Phone", cost: 300, due: day(2), seen: null, notes: "Ask Ann" };
    await open({ values, begin: { notes: "Ask Ann" } });
    expect($("#form .mk-start").hidden).toBe(true);
    await press("Save as template");
    expect(ticks()).toEqual(["-Name: Ann's phone", "+Kind: Phone", "+Cost: 300", "+Due: in 7 days", "-Notes: Ask Ann"]);
    await submit("Phone");
    expect($("#form .mk-keep [role=status]").textContent).toBe("Saved. A new one can start from it.");
    expect(form.dirty()).toBe(false);
    await open();
    start("Phone");
    expect(form.read()).toMatchObject({ name: null, kind: "Phone", cost: 300, due: day(7), notes: null });
  });

  it("leaves out a choice that is what a new one has anyway", async () => {
    await open({ values: { id: "a1", createdAt: day(0), name: "Desk 4", kind: "Laptop", notes: "By the window" } });
    await press("Save as template");
    expect(ticks()).toEqual(["-Name: Desk 4", "-Kind: Laptop", "+Notes: By the window"]);
  });

  it("says what is missing, and removes with a way back", async () => {
    await open();
    await press("Save as template");
    // A choice always holds something; the rest is empty.
    expect(ticks()).toEqual(["-Kind: Laptop"]);
    await submit("Empty");
    expect(dialog().querySelector("[role=alert]")?.textContent).toBe("Tick at least one field.");
    tick("Kind");
    await submit("Laptop");
    expect(from().selectedOptions[0]?.textContent).toBe("Laptop");
    await press("Edit template");
    await press("Remove");
    expect(choices()).toEqual([]);
    await new Promise((r) => setTimeout(r, 40));
    await press("Undo");
    expect(choices()).toEqual(["Blank", "Yours", "Laptop"]);
  });
});

describe("the team's", () => {
  it("is everybody's who adds records, and only who may changes it", async () => {
    const w = workspace();
    await open({ team: w.as("ana", "edit") });
    type("cost", "900");
    await press("Save as template");
    expect(dialog().textContent).toContain("Nobody else sees this template.");
    [...dialog().querySelectorAll("button")].find((b) => b.textContent === "Everyone in Office")?.click();
    expect(dialog().textContent).toContain("Everyone who can add records here can start from it.");
    await submit("Laptop");
    expect([...w.kept.values()].map((k) => k.value)).toEqual([{ name: "Laptop", table: "assets", state: { set: { cost: "900" } } }]);
    expect(store.m.size).toBe(0);

    await open({ team: w.as("ben", "add") });
    expect(choices()).toEqual(["Blank", "The team's", "Laptop"]);
    start("Laptop");
    expect([form.read().cost, button("Edit template")]).toEqual([900, undefined]);
    // A teammate changes it while the form is open: it is there for the next pick, and what is in the form stays.
    const id = [...w.kept.keys()][0] as string;
    await w.as("ana", "edit").save(id, { name: "Good laptop", table: "assets", state: { set: { cost: "1400" } } });
    await settle();
    expect([choices().at(-1), form.read().cost]).toEqual(["Good laptop", 900]);
  });

  it("keeps out what a newer Mini or a stranger's hand wrote", async () => {
    const w = workspace(), t = w.as("ana", "edit");
    await t.save("a", { name: "Odd", table: "assets", state: { set: { cost: 7, kind: ["x"], notes: "Fine", due: { in: "soon" }, client: null } } });
    await t.save("b", { name: "", table: "assets", state: {} });
    await t.save("c", { name: "Elsewhere", table: "clients", state: { set: { name: "x" } } });
    await open({ team: t });
    expect(api.list().map((v) => [v.name, v.state])).toEqual([["Odd", { set: { notes: "Fine" } }]]);
    await expect(api.save({ name: "odd", state: { set: {} }, team: true })).rejects.toThrow('There is a template called "odd" already.');
    await expect(api.save({ name: " ", state: { set: {} } })).rejects.toThrow("Give the template a name.");
  });
});
