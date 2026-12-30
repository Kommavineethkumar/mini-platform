// Several dashboards: the list of them, the store that goes between them, and the actions that name one.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { createTestHost } from "@mini/sdk/testing";
import { checkLauncherScreen, launcherActionAllowed, launcherProblem } from "@mini/types/launcher";
import { describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import type { HostApi } from "../src/client";
import { DOC_KEY, exportDoc, parseImport } from "../src/core/doc";
import { INBOX_PREFIX } from "../src/core/inbox";
import { FRONT_KEY, MAIN, MAX_PAGES, PAGES_KEY, type Page, cleanName, freeName, movedTo, pageDigit, pageKey, pageNamed, pagesFile, readPages, splitTabs } from "../src/core/pages";
import { STARTERS, leftOut, startersFor } from "../src/core/starters";
import type { Doc, Instance, WidgetDecl } from "../src/core/types";
import { change } from "../src/pagesState";
import { type Kv, Store } from "../src/store";
import { widgetsForAgent } from "../src/widgetsForAgent";
import worker from "../src/worker";

const page = (id: string, name = id, over: Partial<Page> = {}): Page => ({ id, name, icon: "grid", tone: "blue", ...over });
const tile = (id: string, widget = id): Instance => ({ id, ref: { t: "app", app: "a", widget }, size: "m" });
const doc = (...items: Instance[]) => ({ v: 1, items, customs: {}, edited: true, seeded: [] });
const decl = (id: string, over: Partial<WidgetDecl> = {}): WidgetDecl => ({ appId: "a", appName: "A", id, title: id.toUpperCase(), action: `a.${id}`, sizes: ["s", "m", "l"], defaultSize: "m", refreshSec: 60, ...over });

/** Storage as the host has it, with its compare and swap. `on`: hears each key that was written, as the other windows do. */
function storage(initial: Record<string, unknown> = {}): Kv & { data: Map<string, unknown>; on: (key: string) => void } {
  const data = new Map<string, unknown>(Object.entries(structuredClone(initial)));
  const kv = {
    data, on: (_key: string) => { /* nobody else is there */ },
    async get(k: string) { return structuredClone(data.get(k)); },
    async set(k: string, v: unknown) { data.set(k, structuredClone(v)); kv.on(k); },
    async delete(k: string) { data.delete(k); kv.on(k); },
    async list(p = "") { return [...data.keys()].filter((k) => k.startsWith(p)).sort(); },
    async compareExchange(k: string, was: unknown, next: unknown) { if (JSON.stringify(data.get(k)) !== JSON.stringify(was)) return false; data.set(k, structuredClone(next)); kv.on(k); return true; },
  };
  return kv;
}
function host(calls: string[] = [], over: Partial<HostApi> = {}): HostApi {
  return {
    async widgets() { return { decls: ["one", "two", "three", "home"].map((w) => decl(w)), source: "widgets" }; }, async actions() { return []; },
    async invokeRead(a) { calls.push(a); return { kind: "metric", value: 1 }; }, async invokePerson() { return {}; }, async activity() { return []; },
    async requests() { return { ok: true, requests: [] }; }, async summary() { return { count: 0, apps: [], sessions: null, source: "actions" }; },
    appIconUrl: () => "", openView: vi.fn(), async askAgent() { return "intent"; }, toast: vi.fn(), ...over,
  };
}
const TWO = { [DOC_KEY]: doc(tile("t1", "one"), tile("t2", "two")), [PAGES_KEY]: { v: 1, pages: [page(MAIN, "Overview"), page("home", "Home")] }, [pageKey("home")]: doc(tile("h1", "home")) };
const open = async (kv: Kv, h = host()) => { const s = new Store({ host: h, kv, saveDelayMs: 0 }); await s.load(); return s; };
const settle = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
const ids = (kv: { data: Map<string, unknown> }, key: string) => (kv.data.get(key) as { items: { id: string }[] } | undefined)?.items.map((i) => i.id);

describe("the list of dashboards", () => {
  it("cuts a long name before an emoji and never through it, or Mini refuses to store the list", () => {
    const long = `${"a".repeat(39)}🎉🎉`;
    for (const name of [cleanName(long), freeName(long, [{ name: "a".repeat(39) }]), freeName(`${"b".repeat(35)}🎉`, [{ name: `${"b".repeat(35)}🎉` }]), readPages({ v: 1, pages: [{ id: "x", name: long }] }).pages[1].name]) expect(name).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });
  it("is the one there always was until a second is made, and is left alone when a newer Mini wrote it", () => {
    expect(readPages(undefined)).toMatchObject({ ok: true, pages: [{ id: MAIN }] });
    for (const raw of [{ v: 2, boards: [] }, "cut", { v: 1 }]) expect(readPages(raw)).toMatchObject({ ok: false, pages: [{ id: MAIN }] });
  });
  it("always has the first one, and keeps what it does not know for the next write", () => {
    const raw = { v: 1, later: { a: 1 }, pages: [{ ...page("home", "Home"), pinned: true }, { id: "x y", name: "Odd" }, 7, { id: "sky", name: "Sky", icon: "telescope", tone: "gold" }] };
    const read = readPages(raw);
    expect(read.pages.map((p) => [p.id, p.icon, p.tone])).toEqual([[MAIN, "grid", "orange"], ["home", "grid", "blue"], ["sky", "telescope", "orange"]]);
    expect(pagesFile(read, read.pages)).toMatchObject({ later: { a: 1 }, pages: [{ id: MAIN }, { id: "home", pinned: true }, { id: "sky", icon: "telescope" }, { id: "x y", name: "Odd" }, 7] });
  });
  it("finds one by its name however it is written, gives a free name, and moves one", () => {
    const all = [page(MAIN, "Overview"), page("home", "Home and money"), page("s", "Study")];
    expect([pageNamed(all, " home  AND money ")?.id, pageNamed(all, "s")?.id, pageNamed(all, "Work")]).toEqual(["home", "s", undefined]);
    expect([freeName("Study", all), freeName(" ", all)]).toEqual(["Study 2", "New dashboard"]);
    expect(movedTo(all, "s", 0).map((p) => p.id)).toEqual(["s", MAIN, "home"]);
  });
  it("shows at most five tabs, fewer where there is less room, and always the one in front", () => {
    const all = Array.from({ length: 7 }, (_, i) => page(`p${i}`, `Page ${i}`));
    const names = (r: { row: Page[]; more: Page[] }) => [r.row.map((p) => p.id).join(" "), r.more.length];
    expect(names(splitTabs(all, "p0", 2000))).toEqual(["p0 p1 p2 p3 p4", 2]);
    expect(names(splitTabs(all, "p6", 2000))).toEqual(["p0 p1 p2 p3 p6", 2]);
    expect(names(splitTabs(all, "p6", 200))).toEqual(["p0 p6", 5]);
    expect(names(splitTabs(all, "p3", 10))).toEqual(["p3", 6]);
  });
  it("takes a bare digit outside a field, and nothing else", () => {
    const key = (key: string, over = {}) => pageDigit({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, defaultPrevented: false, target: null, ...over });
    expect([key("2"), key("0"), key("2", { metaKey: true }), key("2", { target: { closest: () => ({}) } })]).toEqual([2, null, null, null]);
  });
});

describe("starters", () => {
  const all = STARTERS.flatMap((s) => s.wants.flatMap((w) => ("app" in w ? [decl(w.widget, { appId: w.app, appName: w.name })] : [])));
  it("hold widgets that their apps have, at a size they come in", () => {
    type App = { id: string; name: string; widgets?: { id: string; sizes: string[]; placements?: string[] }[] };
    const at = resolve(process.cwd(), ".."), apps = readdirSync(at).map((d) => resolve(at, d, "manifest.json")).filter((f) => existsSync(f)).map((f): App => JSON.parse(readFileSync(f, "utf8")));
    const by = new Map(apps.map((m) => [m.id, m]));
    for (const s of STARTERS) for (const w of s.wants) if ("app" in w) {
      const has = by.get(w.app)?.widgets?.find((x) => x.id === w.widget);
      expect(has?.sizes, `${s.id}: ${w.app} ${w.widget}`).toContain(w.size);
      expect(has?.placements, `${s.id}: ${w.widget}`).toContain("dashboard");
      expect(w.name, `${s.id}: ${w.app}`).toBe(by.get(w.app)?.name.replace("Platform tools", "Reminders"));
    }
  });
  it("say what is left out, are not offered with nothing left, and the team's only where there is one", () => {
    const some = all.filter((w) => !["dev.mini.habits", "dev.mini.workouts"].includes(w.appId));
    const health = startersFor(some, false).find((r) => r.starter.id === "health");
    expect(leftOut(health?.missing ?? [])).toBe("Without Habits and Workouts, which are not installed.");
    expect(health?.doc.items.some((i) => i.ref.t === "app" && i.ref.app === "dev.mini.habits")).toBe(false);
    expect([startersFor([], true).length, startersFor(all, false).some((r) => r.starter.id === "team"), startersFor(all, true).some((r) => r.starter.id === "team")]).toEqual([0, false, true]);
  });
});

describe("going between dashboards", () => {
  it("one dashboard stays as it was: the same key, no list, nothing to choose", async () => {
    const kv = storage({ [DOC_KEY]: doc(tile("t1", "one")) }), s = await open(kv);
    expect([s.pages.several.value, s.pages.first.value, s.doc.value?.items.length]).toEqual([false, true, 1]);
    s.remove("t1"); await s.flush();
    expect([kv.data.has(PAGES_KEY), ids(kv, DOC_KEY)]).toEqual([false, []]);
    s.dispose();
  });
  it("a new one stands beside the first, which an older Mini goes on reading; the last one open opens again", async () => {
    const kv = storage({ [DOC_KEY]: doc(tile("t1", "one")) }), s = await open(kv), before = structuredClone(kv.data.get(DOC_KEY));
    const id = await s.pages.add({ name: "Study", icon: "book" }, doc(tile("s1", "two")) as never);
    expect([s.page.value, s.doc.value?.items.map((i) => i.id), s.pages.list.value.map((p) => p.name)]).toEqual([id, ["s1"], ["Overview", "Study"]]);
    s.rename("s1", "Mine"); await s.flush();
    expect(kv.data.get(DOC_KEY)).toEqual(before);
    expect((kv.data.get(pageKey(id ?? "")) as { items: Instance[] }).items[0].title).toBe("Mine");
    s.dispose();
    const again = await open(kv);
    expect([again.page.value, again.doc.value?.items[0].title]).toEqual([id, "Mine"]);
    again.dispose();
  });
  it("only the one in sight is refreshed, and coming back soon shows what was there without reading it again", async () => {
    const calls: string[] = [], s = await open(storage(TWO), host(calls));
    await settle();
    expect(calls.sort()).toEqual(["a.one", "a.two"]);
    calls.length = 0;
    await s.pages.go("home"); await settle();
    expect([calls, s.scheduler.has("t1"), s.scheduler.has("h1")]).toEqual([["a.home"], false, true]);
    calls.length = 0;
    await s.pages.go(MAIN); await settle();
    expect([calls, s.state("t1").value.status, s.scheduler.has("t1")]).toEqual([[], "ok", true]);
    s.dispose();
  });
  it("a change made just before going is saved where it was made, and Undo waits there", async () => {
    const kv = storage(TWO), s = new Store({ host: host(), kv, saveDelayMs: 60_000 });
    await s.load();
    s.remove("t1");
    await s.pages.go("home");
    expect([ids(kv, DOC_KEY), ids(kv, pageKey("home")), s.canUndo.value]).toEqual([["t2"], ["h1"], false]);
    await s.pages.go(MAIN);
    expect(s.undo()).toBe(true);
    expect(s.doc.value?.items.map((i) => i.id)).toEqual(["t1", "t2"]);
    s.dispose();
  });
  it("going and coming back at once ends where the person said last", async () => {
    const kv = storage(TWO), s = await open(kv);
    const away = s.pages.go("home"), back = s.pages.go(MAIN);
    expect(await Promise.all([away, back])).toEqual([false, true]);
    expect([s.page.value, s.pages.front.value, kv.data.has(FRONT_KEY)]).toEqual([MAIN, MAIN, false]);
    await Promise.all([s.pages.go("home"), s.pages.go("home")]);
    expect([s.page.value, s.pages.front.value, kv.data.get(FRONT_KEY)]).toEqual(["home", "home", { id: "home" }]);
    s.dispose();
  });
  it("one that cannot be read is not written over", async () => {
    const newer = { v: 2, boards: [] }, kv = storage({ ...TWO, [pageKey("home")]: newer }), s = await open(kv);
    await s.pages.go("home"); s.add({ ref: { t: "builtin", id: "clock" }, size: "s" }); await s.flush(); await s.pages.go(MAIN);
    expect(kv.data.get(pageKey("home"))).toEqual(newer);
    expect(await s.send("t1", "home")).toBe(false);
    expect([kv.data.get(pageKey("home")), s.doc.value?.items.length]).toEqual([newer, 2]);
    s.dispose();
  });
  it("a list from a newer Mini shows the first one, and a new one is refused with nothing written", async () => {
    const list = { v: 9, sets: [] }, kv = storage({ [DOC_KEY]: doc(tile("t1", "one")), [PAGES_KEY]: list }), s = await open(kv);
    expect(await s.pages.add({ name: "X", icon: "grid" }, doc() as never)).toBeNull();
    expect([kv.data.get(PAGES_KEY), [...kv.data.keys()].filter((k) => k.startsWith("dashboard.page.")), s.toastText.value]).toEqual([list, [], expect.stringContaining("could not be read")]);
    s.dispose();
  });
  it("where the organisation sets the dashboard there is one, whatever the person made before", async () => {
    const org = async () => ({ values: { layoutMode: "fixed", layout: { items: [{ widget: "builtin:clock" }] } } });
    const kv = storage({ ...TWO, [FRONT_KEY]: { id: "home" } }), s = await open(kv, host([], { orgConfig: org as never }));
    expect([s.fixed.value, s.page.value, s.pages.several.value, s.doc.value?.items.length]).toEqual([true, MAIN, false, 1]);
    expect(await s.pages.go("home")).toBe(false);
    expect(ids(kv, pageKey("home"))).toEqual(["h1"]);
    s.dispose();
  });
  it("what is kept about a tile of another dashboard is not forgotten here", async () => {
    const kept = { t1: { key: "p1", name: "Launch" }, h1: { key: "p1", name: "Launch" } }, kv = storage({ ...TWO, "projecttiles.v1": kept }), s = await open(kv);
    s.remove("t1"); await s.flush(); await settle();
    expect(Object.keys(kv.data.get("projecttiles.v1") as object)).toContain("h1");
    s.dispose();
  });
});

describe("changing the dashboards", () => {
  it("a name, a look and an order are kept, and can be taken back", async () => {
    const kv = storage(TWO), s = await open(kv), stored = () => (kv.data.get(PAGES_KEY) as { pages: Page[] }).pages.map((p) => `${p.name} ${p.tone}`);
    await s.pages.look("home", { name: " Our  home ", tone: "pink" });
    expect(stored()).toEqual(["Overview blue", "Our home pink"]);
    s.toastUndo.value?.(); await settle();
    expect(stored()).toEqual(["Overview blue", "Home blue"]);
    await s.pages.reorder("home", 0);
    expect(stored()).toEqual(["Home blue", "Overview blue"]);
    expect(s.pages.first.value).toBe(false);
    s.toastUndo.value?.(); await settle();
    expect(stored()).toEqual(["Overview blue", "Home blue"]);
    s.dispose();
  });
  it("deletes one, goes to the one before it, and Undo has all of it back", async () => {
    const kv = storage(TWO), s = await open(kv);
    await s.pages.go("home"); s.rename("h1", "Bills");
    expect(await s.pages.remove("home")).toBe(true); await settle();
    expect([s.page.value, s.pages.several.value, kv.data.has(pageKey("home"))]).toEqual([MAIN, false, false]);
    s.toastUndo.value?.(); await settle(30);
    expect([s.page.value, s.doc.value?.items[0].title, s.pages.list.value.map((p) => p.id)]).toEqual(["home", "Bills", [MAIN, "home"]]);
    expect(await s.pages.remove("nowhere")).toBe(false);
    s.dispose();
  });
  it("when the first one goes, the next takes its place where an older Mini looks, and Undo puts both back", async () => {
    const kv = storage(TWO), s = await open(kv);
    await s.pages.remove(MAIN); await settle();
    expect([ids(kv, DOC_KEY), kv.data.has(pageKey("home")), s.page.value, s.pages.current.name, s.doc.value?.items.map((i) => i.id)]).toEqual([["h1"], false, MAIN, "Home", ["h1"]]);
    // What still names it by its old id finds it.
    expect(s.pages.place("home")).toBe(MAIN);
    // The only one left stays.
    expect([await s.pages.remove(MAIN), s.pages.list.value.length]).toEqual([false, 1]);
    s.dispose();
    const kv2 = storage(TWO), t = await open(kv2);
    await t.pages.remove(MAIN); await settle();
    t.rename("h1", "Changed since"); t.toastUndo.value?.(); await settle(30);
    expect([ids(kv2, DOC_KEY), ids(kv2, pageKey("home")), t.page.value]).toEqual([["t1", "t2"], ["h1"], MAIN]);
    expect((kv2.data.get(pageKey("home")) as { items: Instance[] }).items[0].title).toBe("Changed since");
    t.dispose();
  });
  it("holds at most a dozen", async () => {
    const pages = Array.from({ length: MAX_PAGES }, (_, i) => page(i ? `p${i}` : MAIN, `Page ${i}`)), kv = storage({ ...TWO, [PAGES_KEY]: { v: 1, pages } }), s = await open(kv);
    expect(await s.pages.add({ name: "One more", icon: "grid" }, doc() as never)).toBeNull();
    expect([s.toastText.value, [...kv.data.keys()].filter((k) => k.startsWith("dashboard.page.v1.d_"))]).toEqual([expect.stringContaining("Delete one first"), []]);
    s.dispose();
  });
  it("two windows that add at once both keep theirs, and each hears of the other's", async () => {
    const kv = storage(TWO), a = await open(kv), b = await open(kv);
    kv.on = (key) => { if (key === PAGES_KEY) { void a.pages.heard(); void b.pages.heard(); } };
    await Promise.all([a.pages.add({ name: "From A", icon: "grid" }, doc() as never), b.pages.add({ name: "From B", icon: "grid" }, doc() as never)]); await settle();
    for (const s of [a, b]) expect(s.pages.list.value.map((p) => p.name).sort()).toEqual(["From A", "From B", "Home", "Overview"]);
    // The one that was deleted in the other window is left, and not written again.
    await a.pages.go("home"); await b.pages.remove("home"); await settle();
    expect([a.page.value, kv.data.has(pageKey("home"))]).toEqual([MAIN, false]);
    a.dispose(); b.dispose();
  });
  it("a write takes what somebody else wrote in between", async () => {
    const kv = storage({ k: 1 }); let first = true;
    await change(kv, "k", "", (raw) => { if (first) { first = false; kv.data.set("k", 5); } return (raw as number) + 1; });
    expect(kv.data.get("k")).toBe(6);
  });
});

describe("a widget goes to another dashboard", () => {
  it("moves with what it is, and one Undo brings it back from there", async () => {
    const kv = storage(TWO), s = await open(kv);
    expect(await s.send("t1", "home")).toBe(true); await s.flush();
    expect([ids(kv, DOC_KEY), ids(kv, pageKey("home")), s.toastText.value]).toEqual([["t2"], ["h1", "t1"], "ONE is on Home now."]);
    s.undo(); await s.flush(); await settle();
    expect([ids(kv, DOC_KEY), ids(kv, pageKey("home"))]).toEqual([["t1", "t2"], ["h1"]]);
    s.redo(); await s.flush(); await settle();
    expect([ids(kv, DOC_KEY), ids(kv, pageKey("home"))]).toEqual([["t2"], ["h1", "t1"]]);
    s.dispose();
  });
  it("that came from a file of that dashboard is a widget of its own: moved there and taken back, the one it was made from stays", async () => {
    const kv = storage(TWO), s = await open(kv);
    const file = parseImport(exportDoc(s.doc.value as Doc));
    if (!file.ok) throw new Error(file.error);
    await s.pages.go("home"); s.replaceDoc(file.doc); await s.flush();
    const mine = s.doc.value?.items[0]?.id ?? "";
    expect(ids(kv, pageKey("home"))).toHaveLength(2);
    expect(await s.send(mine, MAIN)).toBe(true); await settle();
    expect(ids(kv, DOC_KEY)).toHaveLength(3);
    s.undo(); await settle();
    expect(ids(kv, DOC_KEY)).toEqual(["t1", "t2"]);
    expect(s.doc.value?.items.map((i) => i.id)).toContain(mine);
    s.dispose();
  });
  it("is not lost when another window, on that dashboard, was just about to save a change of its own", async () => {
    const kv = storage(TWO), a = await open(kv), b = await open(kv);
    await b.pages.go("home");
    kv.on = (key) => { if (key === pageKey("home")) { void a.pages.heardPage("home"); void b.adopt(); } };
    b.rename("h1", "Mine");
    await a.send("t1", "home"); await b.flush(); await settle(30);
    expect([ids(kv, pageKey("home")), b.doc.value?.items.map((i) => i.id), b.doc.value?.items[0].title]).toEqual([["h1", "t1"], ["h1", "t1"], "Mine"]);
    a.dispose(); b.dispose();
  });
  it("a stack that is dropped on a tab goes whole and stays one; from the menu only the one widget goes", async () => {
    const kv = storage({ ...TWO, [DOC_KEY]: doc({ ...tile("t1", "one"), stack: "st_a" }, { ...tile("t2", "two"), stack: "st_a", stackPin: true }, tile("t3", "three")) }), s = await open(kv);
    const there = () => (kv.data.get(pageKey("home")) as { items: Instance[] }).items.map((i) => [i.id, !!i.stack, !!i.stackPin]);
    await s.send("t1", "home", false, true); await s.flush();
    expect([ids(kv, DOC_KEY), there(), s.toastText.value]).toEqual([["t3"], [["h1", false, false], ["t1", true, false], ["t2", true, true]], "2 widgets are on Home now."]);
    s.undo(); await s.flush(); await settle();
    expect([s.doc.value?.items.map((i) => i.stack), there()]).toEqual([["st_a", "st_a", undefined], [["h1", false, false]]]);
    await s.send("t1", "home"); await s.flush();
    expect([s.doc.value?.items.map((i) => [i.id, i.stack]), there()]).toEqual([[["t2", undefined], ["t3", undefined]], [["h1", false, false], ["t1", false, false]]]);
    s.dispose();
  });
  it("a copy leaves the first where it is and is its own; a full dashboard takes none", async () => {
    const kv = storage(TWO), s = await open(kv);
    await s.send("t1", "home", true);
    const there = ids(kv, pageKey("home")) ?? [];
    expect([ids(kv, DOC_KEY), there.length, there.includes("t1")]).toEqual([["t1", "t2"], 2, false]);
    s.toastUndo.value?.(); await settle();
    expect(ids(kv, pageKey("home"))).toEqual(["h1"]);
    kv.data.set(pageKey("home"), doc(...Array.from({ length: 60 }, (_, i) => tile(`f${i}`))));
    expect(await s.send("t1", "home")).toBe(false);
    expect([s.doc.value?.items.length, s.toastText.value]).toEqual([2, expect.stringContaining("no room on Home")]);
    s.dispose();
  });
});

describe("the actions", () => {
  const run = (kv: Record<string, unknown>) => createTestHost({ manifest, kv: structuredClone(kv), actor: { kind: "user" } });
  it("name the dashboard in front and all the others, and read the one that was asked for", async () => {
    const h = run({ ...TWO, [FRONT_KEY]: { id: "home" } });
    expect(await h.run(worker, "dashboard.widgets.list.v1", {})).toMatchObject({ dashboard: { name: "Home" }, dashboards: [{ name: "Overview" }, { name: "Home" }], widgets: [{ id: "h1" }] });
    expect(await h.run(worker, "dashboard.widgets.list.v1", { dashboard: "overview" })).toMatchObject({ dashboard: { id: MAIN }, widgets: [{ id: "t1" }, { id: "t2" }] });
    await expect(h.run(worker, "dashboard.widgets.list.v1", { dashboard: "Garden" })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("“Overview” and “Home”") });
    expect(await run({ [DOC_KEY]: doc(tile("t1")) }).run(worker, "dashboard.widgets.list.v1", {})).not.toHaveProperty("dashboards");
  });
  it("add, change, take off and put back on a dashboard that is not on screen", async () => {
    const kv = storage(TWO), s = await open(kv), there = () => (kv.data.get(pageKey("home")) as { items: Instance[] }).items.map((i) => `${i.ref.t === "app" ? i.ref.widget : ""} ${i.size}`);
    // As it is with the Dashboard open: the worker leaves a request, and the view does it.
    const ask = async (action: string, input: unknown) => {
      const h = run(Object.fromEntries(kv.data)), out = await h.run(worker, action as never, input as never) as unknown as { id: string; undo: { action: string; input: unknown } };
      for (const [k, v] of h.kv) kv.data.set(k, v);
      await s.pullInbox(); await settle();
      expect([...kv.data.keys()].filter((k) => k.startsWith(INBOX_PREFIX))).toEqual([]);
      return out;
    };
    const added = await ask("dashboard.tile.add.v1", { kind: "widget", app: "a", widget: "three", dashboard: "home" });
    expect([there(), s.toastText.value]).toEqual([["home m", "three m"], "Added “THREE” to Home"]);
    await ask("dashboard.tile.update.v1", { id: added.id, size: "l", position: "first" });
    expect(there()).toEqual(["three l", "home m"]);
    const off = await ask("dashboard.tile.remove.v1", { ids: [added.id] });
    expect(there()).toEqual(["home m"]);
    await ask(off.undo.action, off.undo.input);
    expect(there()).toEqual(["three l", "home m"]);
    // The view's own Undo of the last one, unless something came after it.
    s.toastUndo.value?.(); await settle();
    expect(there()).toEqual(["home m"]);
    expect([ids(kv, DOC_KEY), s.doc.value?.items.length]).toEqual([["t1", "t2"], 2]);
    s.dispose();
  });
  it("find a widget on whichever dashboard it stands, and say where the way back goes", async () => {
    const h = run(TWO), kept = () => [...h.kv].flatMap(([k, v]) => (k.startsWith(INBOX_PREFIX) ? [v as Record<string, unknown>] : []));
    const off = await h.run(worker, "dashboard.tile.remove.v1", { ids: ["h1", "t2"] });
    expect(off).toMatchObject({ queued: true, undo: { action: "dashboard.tile.restore.v1", title: "Put 2 widgets back on the Dashboard" } });
    expect(kept().map((e) => [e.page, e.untile])).toEqual(expect.arrayContaining([[MAIN, ["t2"]], ["home", ["h1"]]]));
    await expect(h.run(worker, "dashboard.tile.remove.v1", { ids: ["gone"] })).rejects.toMatchObject({ code: "invalid_input" });
    await h.run(worker, "dashboard.tile.update.v1", { id: "h1", size: "l" });
    expect(kept().find((e) => e.move)).toMatchObject({ page: "home", move: { id: "h1", size: "l" } });
  });
  it("the catalogue says what is on the named one", async () => {
    const kv = storage(TWO), o = { host: host(), kv, store: { doc: { peek: () => null }, docWorkspace: "" } as never, context: () => ({ workspace: "w" }) as never };
    const on = async (input: unknown) => (await widgetsForAgent(input, o)).widgets.filter((w) => w.onDashboard.length).map((w) => w.widget);
    expect([await on({}), await on({ dashboard: "Home" })]).toEqual([["one", "two"], ["home"]]);
  });
  it("each dashboard has a row in the command bar that opens it, and New dashboard is a command", async () => {
    const out = await run(TWO).run(worker, "dashboard.launcher.links.v1", {}) as unknown as { items: { title: string; actions: { do: string; params: unknown }[] }[] };
    expect([launcherProblem(manifest), checkLauncherScreen(out)]).toEqual([null, null]);
    expect(out.items.map((i) => [i.title, i.actions[0].params])).toEqual([["Overview", { dashboard: MAIN }], ["Home", { dashboard: "home" }]]);
    for (const i of out.items) expect(launcherActionAllowed(manifest, i.actions[0] as never)).toBe(true);
  });
});
