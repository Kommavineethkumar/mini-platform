// @vitest-environment happy-dom
// Saved views of a made app's lists (core/app/views.ts): kept by `mini.views`, and what a person sees of them on the finder.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVERYDAY_SIGNATURES } from "../src/core/app/everyday";
import { blocksFor } from "../src/core/app/kit";
import { type AppView, type TeamViews, VIEW_LIMITS, type ViewField, viewKeeper, type Views } from "../src/core/app/views";

type Row = Record<string, unknown> & { id: string };
const TABLES = {
  clients: { one: "client", title: "name", fields: { name: "text!" } },
  Leads: { one: "lead", title: "company", fields: { company: "text!", stage: "choice: New | Talking | Won", value: "number", client: "link: clients" } },
};

/** What a workspace keeps, for people with a level each. */
function workspace() {
  const kept = new Map<string, { value: Record<string, unknown>; by: string; rev: number }>();
  const subs = new Set<() => void>();
  let rev = 0;
  const state = { up: true };
  const as = (me: string, level: "view" | "add" | "edit"): TeamViews => {
    const may = (id?: string) => level === "edit" || (level === "add" && (!id || !kept.has(id) || kept.get(id)?.by === me));
    const check = (id: string, from: number | undefined) => {
      if (!state.up) throw new Error("You are offline. Try again when you are connected.");
      if (!may(id)) throw new Error("You can use this view but not change it.");
      if (from !== undefined && from !== (kept.get(id)?.rev ?? 0)) throw new Error("Someone else changed this view first.");
    };
    return {
      list: async () => [...kept].map(([id, k]) => ({ id, value: k.value, by: k.by, mine: k.by === me, rev: k.rev })),
      save: async (id, value, from = 0) => { check(id, from); kept.set(id, { value: JSON.parse(JSON.stringify(value)), by: kept.get(id)?.by ?? me, rev: ++rev }); for (const f of [...subs]) f(); },
      remove: async (id, from) => { check(id, from); kept.delete(id); for (const f of [...subs]) f(); },
      may,
      onChange: (cb) => { subs.add(cb); return () => void subs.delete(cb); },
    };
  };
  return { as, kept, state };
}

const local = (m = new Map<string, string>()) => ({ m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
/** What is known of the fields' earlier names (records.ts). */
let keptOf: ViewField[] = [];
/** Clients that were joined into another (records.ts `nowId`). */
let goneInto: Record<string, string> = {};
const quiet = { addEventListener: () => {} };
const keeper = (o: { store?: ReturnType<typeof local>; team?: () => TeamViews | null } = {}) => viewKeeper(quiet, o.store ?? local(), VIEW_LIMITS, o.team ?? (() => null), () => (o.team?.() ? "Sales" : null), () => keptOf, "view", (_t, f, id) => (f === "client" ? (goneInto[id] ?? id) : id));
const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const names = (v: Views) => v.list().map((x) => `${x.team ? "team" : "own"}:${x.name}`);

describe("mini.views", () => {
  it("keeps a person's own by table, and reads back only what makes sense", async () => {
    const store = local(), leads = keeper({ store })("Leads");
    const id = await leads.save({ name: "  Hot   leads ", state: { by: { stage: "New", client: "" }, sort: "-value" } });
    expect(leads.list()).toEqual([{ id, name: "Hot leads", state: { by: { stage: "New" }, sort: "-value" }, team: false, may: true }]);
    expect(keeper({ store })("clients").list()).toEqual([]);
    await expect(leads.save({ name: "hot LEADS", state: {} })).rejects.toThrow("already");
    await expect(leads.save({ name: " ", state: {} })).rejects.toThrow("name");
    await expect(leads.save({ name: "Big", state: { q: "x".repeat(5000) } })).rejects.toThrow("too much");
    await leads.save({ id, name: "Warm", state: { q: "cake" } });
    expect(names(leads)).toEqual(["own:Warm"]);
    await leads.remove(id);
    expect(leads.list()).toEqual([]);
    for (const bad of ["{", "7", '[null,{"id":"a"},{"id":1,"name":"x"},{"id":"b","name":"Fine","state":{"by":[1],"q":4}}]']) {
      store.setItem("app:views:Leads", bad);
      expect(leads.list().map((v) => [v.name, v.state])).toEqual(bad.startsWith("[") ? [["Fine", {}]] : []);
    }
  });

  it("the team's are everybody's, and each person changes what their level allows", async () => {
    const w = workspace(), people = (["edit", "add", "view"] as const).map((level) => { const t = w.as(level, level); return keeper({ team: () => t })("Leads"); });
    const [ana, ben, vic] = people as [Views, Views, Views];
    expect([ana.ready(), ana.team(), ben.team(), vic.team()]).toEqual([false, "Sales", "Sales", null]);
    const seen = vi.fn();
    vic.onChange(seen);
    vic.list();
    await settle();
    const id = await ana.save({ name: "This week", state: { by: { stage: "New" } }, team: true });
    await settle();
    expect(seen).toHaveBeenCalled();
    ben.list();
    await settle();
    expect(people.map(names)).toEqual([["team:This week"], ["team:This week"], ["team:This week"]]);
    expect(people.map((p) => p.list()[0]?.may)).toEqual([true, false, false]);
    expect(vic.list()[0]).toMatchObject({ by: "edit" });
    await expect(ben.remove(id)).rejects.toThrow("not change it");
    await expect(vic.save({ name: "Mine", state: {}, team: true })).rejects.toThrow("not change it");
    // Their own views are still theirs to make.
    await vic.save({ name: "Mine", state: {} });
    expect(names(vic)).toEqual(["own:Mine", "team:This week"]);
    expect(names(ana)).toEqual(["team:This week"]);
  });

  it("moves between the person and the team, and stays where it was when that fails", async () => {
    const w = workspace(), t = w.as("ana", "edit"), v = keeper({ team: () => t })("Leads");
    const id = await v.save({ name: "Hot", state: { q: "a" } });
    v.list();
    await settle();
    w.state.up = false;
    await expect(v.save({ id, name: "Hot", state: { q: "a" }, team: true })).rejects.toThrow("offline");
    expect(names(v)).toEqual(["own:Hot"]);
    w.state.up = true;
    expect(await v.save({ id, name: "Hot", state: { q: "a" }, team: true })).toBe(id);
    expect(names(v)).toEqual(["team:Hot"]);
    w.state.up = false;
    await settle();
    await expect(v.save({ id, name: "Hot", state: { q: "a" } })).rejects.toThrow("offline");
    expect(names(v)).toEqual(["team:Hot"]);
    w.state.up = true;
    await v.save({ id, name: "Hot", state: { q: "a" } });
    expect([names(v), w.kept.size]).toEqual([["own:Hot"], 0]);
  });

  it("goes back to the person's own alone when the records are not shared any more", async () => {
    const w = workspace(), t = w.as("ana", "edit");
    let on: TeamViews | null = t;
    const v = keeper({ team: () => on })("Leads");
    await v.save({ name: "Theirs", state: {}, team: true });
    await v.save({ name: "Mine", state: {} });
    expect(names(v)).toEqual(["own:Mine", "team:Theirs"]);
    on = null;
    expect([names(v), v.ready(), v.team()]).toEqual([["own:Mine"], true, null]);
    await expect(v.save({ name: "Later", state: {}, team: true })).rejects.toThrow("not shared");
  });
});

// ---- on the finder -----------------------------------------------------------------------------------

const rows: Record<string, Row[]> = { clients: [{ id: "c1", name: "Alder" }, { id: "c2", name: "Birch" }], Leads: [] };
const $ = <E extends HTMLElement = HTMLElement>(css: string) => document.querySelector(css) as E;
const button = (name: string) => [...document.querySelectorAll("button")].find((n) => n.textContent === name && !n.closest("[hidden]")) as HTMLButtonElement | undefined;
const set = (el: HTMLInputElement | HTMLSelectElement, value: string, event = "input") => { el.value = value; el.dispatchEvent(new Event(event, { bubbles: true })); };
const select = (label: string) => $<HTMLSelectElement>(`#find select[aria-label="${label}"]`);
const dialog = () => $<HTMLDialogElement>("dialog.mk-view");
const submit = async () => { dialog().querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await settle(); };
const views = () => [...select("View").options].map((o) => o.textContent);

let store: ReturnType<typeof local>;
let shown: string[] = [];
let mine = { who: "" };
/** The page is opened: the finder is made anew over what was kept. */
function open(team: TeamViews | null = null, options: Record<string, unknown> = {}) {
  document.body.innerHTML = `<script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><div id="find"></div>`;
  const mini = { table: (n: string) => { const all = rows[Object.keys(rows).find((k) => k.toLowerCase() === n.toLowerCase()) ?? n] ?? []; return { all: () => all.map((r) => ({ ...r })), get: (id: string) => all.find((r) => r.id === goneInto[id] || r.id === id) ?? null }; }, views: keeper({ store, team: () => team }) };
  const { finder } = new Function("mini", "localStorage", `${blocksFor("finder();")}\nreturn { finder };`)(mini, store) as { finder(el: Element, table: string, o: object): { apply(all: Row[]): Row[] } };
  const draw = () => { shown = found.apply((rows.Leads ?? []).filter((r) => !mine.who || r.owner === mine.who)).map((r) => String(r.company)); };
  const found = finder($("#find"), "leads", { by: ["stage", "client"], onChange: draw, ...options });
  draw();
  return draw;
}

describe("saved views on the finder", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    document.head.innerHTML = "";
    store = local();
    mine = { who: "" };
    keptOf = [];
    goneInto = {};
    rows.clients = [{ id: "c1", name: "Alder" }, { id: "c2", name: "Birch" }];
    rows.Leads = [
      { id: "l1", company: "Atlas", stage: "New", value: 90, client: "c1", owner: "Ana", createdAt: 1 },
      { id: "l2", company: "Birch", stage: "Won", value: 1200, client: "c2", owner: "Ben", createdAt: 2 },
      { id: "l3", company: "Comet", stage: "New", value: 300, client: "c2", owner: "Ben", createdAt: 3 },
    ];
  });
  afterEach(() => void vi.useRealTimers());

  it("shows nothing until something is searched, picked or sorted", () => {
    open();
    expect([select("View").hidden, $(".mk-found").hidden, button("Save view")]).toEqual([true, true, undefined]);
    set(select("Sort"), "-value", "change");
    expect(button("Save view")).toBeDefined();
    // The order is remembered as before: opened again there is nothing new to keep.
    open();
    expect([select("Sort").value, button("Save view")]).toEqual(["-value", undefined]);
  });

  it("keeps filters and order under a name, opens as it was left, and Everything takes it off", async () => {
    open();
    set(select("Stage"), "New", "change");
    set(select("Sort"), "company", "change");
    set($<HTMLInputElement>("#find input"), "birch");
    button("Save view")?.click();
    expect(dialog().querySelector("input")?.value).toBe("New, birch");
    expect(dialog().textContent).toContain('Stage: New · "birch" · Company, A to Z');
    // The records are this person's alone: there is nobody to share with.
    expect(dialog().querySelector("[role=radiogroup]")).toBeNull();
    set(dialog().querySelector("input") as HTMLInputElement, "Birch news");
    await submit();
    expect(dialog()).toBeNull();
    expect(views()).toEqual(["Everything", "View: Birch news"]);
    expect(shown).toEqual(["Comet"]);
    expect([button("Edit view") !== undefined, button("Save view")]).toEqual([true, undefined]);

    open();
    expect([select("View").selectedOptions[0]?.textContent, select("Stage").value, select("Sort").value, $<HTMLInputElement>("#find input").value, shown]).toEqual(["View: Birch news", "New", "company", "birch", ["Comet"]]);
    set(select("View"), "", "change");
    expect([views(), select("Stage").value, shown]).toEqual([["Views", "Birch news"], "", ["Atlas", "Birch", "Comet"]]);
    open();
    expect(shown).toHaveLength(3);
  });

  it("offers to save a change to the view, or a new one beside it", async () => {
    open();
    set(select("Stage"), "New", "change");
    button("Save view")?.click();
    await submit();
    set(select("Client"), "c2", "change");
    expect(shown).toEqual(["Comet"]);
    expect(button("Edit view")).toBeUndefined();
    button("Save changes")?.click();
    await settle();
    expect(button("Save changes")).toBeUndefined();
    open();
    expect(shown).toEqual(["Comet"]);
    set(select("Client"), "", "change");
    button("Save as new view")?.click();
    set(dialog().querySelector("input") as HTMLInputElement, "new");
    await submit();
    // The name is taken, whatever its capitals.
    expect(dialog().querySelector("[role=alert]")?.textContent).toContain("already");
    set(dialog().querySelector("input") as HTMLInputElement, "All new");
    await submit();
    expect(views()).toEqual(["Everything", "New", "View: All new"]);
    expect(shown).toEqual(["Comet", "Atlas"]);
  });

  it("removes a view with Undo", async () => {
    open();
    set(select("Stage"), "Won", "change");
    button("Save view")?.click();
    await submit();
    button("Edit view")?.click();
    button("Remove")?.click();
    await settle();
    expect([select("View").hidden, shown.length, $(".mk-found").hidden]).toEqual([true, 3, true]);
    await vi.advanceTimersByTimeAsync(30);
    button("Undo")?.click();
    await settle();
    expect([select("View").selectedOptions[0]?.textContent, shown]).toEqual(["View: Won", ["Birch"]]);
  });

  it("a team's view follows the teammate who changes it, but not over what the person is doing", async () => {
    const w = workspace(), other = keeper({ team: () => theirs })("Leads"), theirs = w.as("Ana", "edit");
    const id = await other.save({ name: "Working on", state: { by: { stage: "New" }, sort: "" }, team: true });
    const change = async (state: AppView["state"]) => { await other.save({ id, name: "Working on", state, team: true }); await settle(); };
    open(w.as("Vic", "view"));
    await settle();
    expect([...select("View").querySelectorAll("optgroup")].map((g) => g.label)).toEqual(["The team's"]);
    set(select("View"), id, "change");
    expect([shown, button("Edit view")]).toEqual([["Comet", "Atlas"], undefined]);
    await change({ by: { stage: "Won" }, sort: "" });
    expect(shown).toEqual(["Birch"]);
    // Changed here: theirs waits, and this person can keep it only for themselves.
    set(select("Client"), "c1", "change");
    await change({ by: { stage: "New" }, sort: "" });
    expect([shown, button("Save for everyone"), button("Save as new view") !== undefined]).toEqual([[], undefined, true]);
    await other.remove(id);
    await settle();
    expect([select("View").hidden, select("Client").value, shown]).toEqual([true, "c1", []]);
  });

  it("nobody writes over a teammate's change to a team's view that they have not seen", async () => {
    const w = workspace(), other = keeper({ team: () => theirs })("Leads"), theirs = w.as("Ana", "edit");
    const id = await other.save({ name: "Working on", state: { by: { stage: "New" }, sort: "" }, team: true });
    const change = async (stage: string) => { await other.save({ id, name: "Working on", state: { by: { stage }, sort: "" }, team: true }); await settle(); };
    const kept = () => w.kept.get(id)?.value;
    open(w.as("Ben", "edit"));
    await settle();
    set(select("View"), id, "change");
    set(select("Client"), "c1", "change");
    expect(button("Save for everyone")).toBeDefined();
    await change("Won");
    // What Ben picked stays on screen, and Ana's comes first before it can be changed for everyone.
    expect([select("Client").value, button("Save for everyone"), button("Save as new view") !== undefined]).toEqual(["c1", undefined, true]);
    button("Show the new version")?.click();
    expect([shown, select("Client").value, button("Show the new version"), button("Edit view") !== undefined]).toEqual([["Birch"], "", undefined, true]);
    set(select("Client"), "c2", "change");
    button("Save for everyone")?.click();
    await settle();
    expect([kept()?.state, button("Edit view") !== undefined]).toEqual([{ by: { stage: "Won", client: "c2" }, sort: "" }, true]);
    // The same while its window is open: a new name does not take Ana's filter back.
    button("Edit view")?.click();
    await change("New");
    set(dialog().querySelector("input") as HTMLInputElement, "Ours");
    await submit();
    expect([dialog().querySelector("[role=alert]")?.textContent, kept()]).toEqual(["Someone else changed this view first.", { name: "Working on", table: "Leads", state: { by: { stage: "New" }, sort: "" } }]);
  });

  it("shares one with everyone, and says what that means", async () => {
    const w = workspace();
    open(w.as("Ana", "edit"));
    await settle();
    set(select("Stage"), "New", "change");
    button("Save view")?.click();
    expect(dialog().textContent).toContain("Nobody else sees this view.");
    button("Everyone in Sales")?.click();
    expect(dialog().textContent).toContain("Everyone who can see these records can use this view.");
    await submit();
    expect([...w.kept.values()].map((k) => k.value)).toEqual([{ name: "New", table: "Leads", state: { by: { stage: "New" }, sort: "" } }]);
    expect(store.m.get("app:views:Leads")).toBeUndefined();
    set(select("Client"), "c1", "change");
    w.state.up = false;
    button("Save for everyone")?.click();
    await settle();
    await vi.advanceTimersByTimeAsync(30);
    expect($("[data-mini-toast]").textContent).toContain("You are offline");
    expect(button("Save for everyone")).toBeDefined();
  });

  it("keeps a filter of the app's own, and one whose value is gone finds nothing rather than everything", async () => {
    const also = { get: () => mine.who, set: (x: unknown) => { mine.who = String(x ?? ""); } };
    const draw = open(null, { also });
    mine.who = "Ben";
    draw();
    set(select("Client"), "c2", "change");
    expect(shown).toEqual(["Comet", "Birch"]);
    button("Save view")?.click();
    await submit();
    mine.who = "";
    open(null, { also });
    await vi.advanceTimersByTimeAsync(1);
    expect([mine.who, shown]).toEqual(["Ben", ["Comet", "Birch"]]);
    rows.clients = [{ id: "c1", name: "Alder" }];
    for (const r of rows.Leads ?? []) if (r.client === "c2") r.client = null;
    mine.who = "";
    open(null, { also });
    await vi.advanceTimersByTimeAsync(1);
    expect([select("Client").selectedOptions[0]?.textContent, shown, button("Save changes")]).toEqual(["Client: not here any more", [], undefined]);
    button("Show all")?.click();
    expect([mine.who, shown.length, select("View").value]).toEqual(["", 3, ""]);
  });

  it("a view of one client goes along when that client is joined into another, open or not, and says nothing changed", async () => {
    const draw = open();
    set(select("Client"), "c1", "change");
    button("Save view")?.click();
    await submit();
    expect(shown).toEqual(["Atlas"]);
    // Alder is joined into Birch while the view is on screen.
    rows.clients = [{ id: "c2", name: "Birch" }];
    for (const r of rows.Leads ?? []) if (r.client === "c1") r.client = "c2";
    goneInto = { c1: "c2" };
    draw(); await vi.advanceTimersByTimeAsync(1); draw();
    const now = () => [select("Client").selectedOptions[0]?.textContent, shown, button("Save changes"), button("Edit view") !== undefined];
    expect(now()).toEqual(["Birch", ["Comet", "Birch", "Atlas"], undefined, true]);
    open(); await vi.advanceTimersByTimeAsync(1);
    expect(now()).toEqual(["Birch", ["Comet", "Birch", "Atlas"], undefined, true]);
    // Taken back: what is kept was never written over.
    rows.clients = [{ id: "c1", name: "Alder" }, { id: "c2", name: "Birch" }];
    for (const r of rows.Leads ?? []) if (r.id === "l1") r.client = "c1";
    goneInto = {};
    open();
    expect(now()).toEqual(["Alder", ["Atlas"], undefined, true]);
  });

  it("a view goes on working in the versions of the app before and after a field got another name", async () => {
    const w = workspace();
    const at = (name: string, fields: ViewField[] = []) => { keptOf = fields; return open(w.as("Ana", "edit"), { by: [name, "client"] }); };
    const table = TABLES.Leads as { fields: Record<string, string> }, before = table.fields;
    const pick = (label: string) => { set(select("View"), [...select("View").options].find((o) => o.textContent?.includes(label))?.value ?? "", "change"); };
    at("stage");
    await settle();
    set(select("Stage"), "New", "change");
    set(select("Sort"), "-value", "change");
    button("Save view")?.click();
    set(dialog().querySelector("input") as HTMLInputElement, "Fresh");
    button("Everyone in Sales")?.click();
    await submit();
    try {
      // The app's next version calls the field Step, its value Fresh, and what a lead is worth Worth.
      table.fields = { company: "text!", step: "choice: Fresh | Talking | Won", worth: "number", client: "link: clients" };
      rows.Leads = (rows.Leads ?? []).map(({ stage, value, ...r }) => ({ ...r, step: stage === "New" ? "Fresh" : stage, worth: value }) as Row);
      const next: ViewField[] = [{ name: "company" }, { name: "step", moved: [{ name: "stage" }], was: { New: "Fresh" } }, { name: "worth", moved: [{ name: "value" }] }, { name: "client" }];
      store = local();
      at("step", next);
      await settle();
      pick("Fresh");
      expect([shown, select("Step").value, select("Sort").value, button("Edit view") !== undefined]).toEqual([["Comet", "Atlas"], "Fresh", "-worth", true]);
      set(select("Step"), "Won", "change");
      button("Save for everyone")?.click();
      await settle();
      expect([shown, button("Save for everyone")]).toEqual([["Birch"], undefined]);
      // Kept under the first name, which every version of the app reads.
      expect([...w.kept.values()].map((k) => k.value.state)).toEqual([{ by: { stage: "Won" }, sort: "-value" }]);
    } finally {
      table.fields = before;
    }
  });

  it("a view that goes by a filter this list does not have is named, and cannot be picked", async () => {
    const w = workspace(), other = keeper({ team: () => theirs })("Leads"), theirs = w.as("Ana", "edit");
    const id = await other.save({ name: "North", state: { by: { stage: "New", region: "North" } }, team: true });
    store.setItem("app:view:Leads", JSON.stringify(id));
    open(w.as("Ben", "edit"));
    await settle();
    expect([[...select("View").options].map((o) => [o.textContent, o.disabled]), shown.length]).toEqual([[["Views", false], ["North (not for this list)", true]], 3]);
    set(select("View"), id, "change");
    expect([shown.length, button("Save changes"), button("Edit view")]).toEqual([3, undefined, undefined]);
  });

  it("the model knows how a filter of the app's own is kept", () => {
    expect(EVERYDAY_SIGNATURES.join("\n")).toContain("also: {");
  });
});
