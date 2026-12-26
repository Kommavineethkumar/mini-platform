// @vitest-environment happy-dom
// A dashboard for each part of the day (Labs, `labsDayparts`) on the real App and Store: off, choosing, what is drawn and read,
// the clock, tiles in use, storage, and living beside the other labs.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import manifest from "../manifest.json";
import { PARTS_KEY } from "../src/core/dayparts";
import { DOC_KEY } from "../src/core/doc";
import type { Instance, WidgetData } from "../src/core/types";
import type { Store } from "../src/store";
import { editing as editSignal, modal } from "../src/ui/ctx";
import { button, decl, key, labHost, mountLab, press, settle } from "./labKit";

vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { audience: {}, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { surface: "dashboard" }) } };
});

const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;
const at = (h: number, m = 0, day = 14) => new Date(2026, 0, day, h, m).getTime();
beforeAll(async () => { await Promise.all([import("../src/ui/DayPartsLine"), import("../src/ui/EditWidget"), import("../src/ui/CalmToggle"), import("../src/ui/Catalog")]); });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: at(9) }); });
afterEach(() => { render(null, root); store?.dispose(); store = undefined; modal.value = null; editSignal.value = null; vi.useRealTimers(); });

const app = (id: string, widget: string): Instance => ({ id, ref: { t: "app", app: "dev.mini.notes", widget }, size: "m" });
const DECLS = ["one", "two", "three"].map((w) => decl("dev.mini.notes", w));
const say = (title: string): WidgetData => ({ kind: "list", title, updatedAt: Date.now(), items: [{ title }] });
const NEEDS: Instance = { id: "n", ref: { t: "builtin", id: "needs-you" }, size: "m" };
const ITEMS: Instance[] = [app("a", "one"), app("b", "two"), app("c", "three"), NEEDS];
const ON = { labsDayparts: true };
const drawn = () => [...root.querySelectorAll<HTMLElement>("section.w")].map((e) => e.dataset.id);
const line = () => root.querySelector('[data-testid="dayparts"]')?.textContent ?? "";
const words = () => [...root.querySelectorAll(".dp-word")].map((e) => e.textContent);
const tick = async (t: number) => { vi.setSystemTime(t); await act(async () => { if (store) store.minute.value = Date.now(); }); await settle(); };
const edit = async (on: boolean) => { await act(async () => { if (store) store.editing.value = on; }); await settle(); };
const tab = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Show in"] button')].find((b) => b.textContent === name);

async function mount(o: { settings?: Record<string, unknown>; parts?: unknown; items?: Instance[]; workspace?: () => string } = {}) {
  const reads: string[] = [];
  const host = labHost(DECLS);
  for (const w of ["one", "two", "three"]) host.data[`dev.mini.notes/${w}`] = say(w);
  const own = host.widgetRead?.bind(host);
  host.widgetRead = async (a, w, ...rest) => { reads.push(w); if (!own) throw new Error("no read"); return own(a, w, ...rest); };
  const mem = new Map<string, unknown>(o.parts === undefined ? [] : [[PARTS_KEY, o.parts]]);
  const m = await mountLab(root, { host, items: o.items ?? ITEMS, settings: o.settings ?? ON, mem, workspace: o.workspace });
  store = m.store;
  await settle();
  return { ...m, host, reads };
}

it("is declared off; off every tile shows and nothing of it is read", async () => {
  expect(manifest.settings.find((s) => s.key === "labsDayparts")).toMatchObject({ type: "boolean", default: false });
  const m = await mount({ settings: {}, parts: { a: "evening" } });
  expect(drawn()).toEqual(["a", "b", "c", "n"]);
  await edit(true);
  expect([line(), words()]).toEqual(["", []]);
  await press("Edit widget one");
  expect(tab("Evening")).toBeUndefined();
  expect(m.touched).not.toContain(PARTS_KEY);
});

it("chosen while editing, with the hours in words; after Done the tile waits, keyboard included", async () => {
  const m = await mount();
  expect(line()).toBe("");
  await edit(true);
  expect(words()).toEqual(["Always", "Always", "Always", "Always"]);
  const a = root.querySelector('section.w[data-id="a"]');
  if (!a) throw new Error("no tile");
  await key(a, "Enter");
  expect(document.body.textContent).toContain("Morning is before 12, daytime is 12 to 5 PM, evening is after 5 PM");
  const always = tab("Always");
  if (!always) throw new Error("no choice");
  await key(always, "End");
  expect(tab("Evening")?.getAttribute("aria-selected")).toBe("true");
  expect(words()).toEqual(["Evening", "Always", "Always", "Always"]);
  expect(a.getAttribute("aria-label")).toContain("shows in the evening");
  expect(m.mem.get(PARTS_KEY)).toEqual({ a: "evening" });
  expect(JSON.stringify(m.mem.get(DOC_KEY))).not.toContain("evening");
  await act(async () => { editSignal.value = null; });
  await edit(false);
  expect(drawn()).toEqual(["b", "c", "n"]);
  expect(line()).toBe("1 more for the eveningShow all");
});

it("packs what is left without a gap, and counts only what is drawn", async () => {
  await mount({ parts: { a: "evening" } });
  const b = root.querySelector<HTMLElement>('section.w[data-id="b"]');
  expect(b?.style.transform).toBe("translate3d(0px, 0px, 0)");
  expect(b?.getAttribute("aria-label")).toContain("1 of 3");
});

it("a waiting tile is never read, not even at the start or on Refresh; Show all reads it", async () => {
  const m = await mount({ parts: { a: "evening" } });
  expect(m.reads).not.toContain("one");
  await press("Refresh all widgets");
  expect(m.reads).not.toContain("one");
  await press("Show all");
  expect(drawn()).toEqual(["a", "b", "c", "n"]);
  expect(m.reads).toContain("one");
  expect(line()).toContain("Showing every widget for now");
  expect(document.activeElement?.textContent).toBe("Show less");
  await press("Show less");
  expect(m.store.scheduler.has("a")).toBe(false);
  expect(drawn()).toEqual(["b", "c", "n"]);
});

it("follows the clock without a reload, and Show all ends with its part of the day", async () => {
  await mount({ parts: { a: "morning", b: "day", c: "evening" } });
  expect(drawn()).toEqual(["a", "n"]);
  expect(line()).toContain("1 more for the middle of the day and 1 for the evening");
  await press("Show all");
  await tick(at(12));
  expect(drawn()).toEqual(["b", "n"]);
  await tick(at(17));
  expect(drawn()).toEqual(["c", "n"]);
  await tick(at(0, 0, 15));
  expect(drawn()).toEqual(["a", "n"]);
});

it("waits while a tile is pointed at, focused in, open or being edited", async () => {
  await mount({ parts: { a: "morning", b: "day" } });
  const tile = () => root.querySelector('section.w[data-id="c"]');
  await act(async () => { tile()?.dispatchEvent(new Event("pointerover", { bubbles: true })); });
  await tick(at(12));
  expect(drawn()).toEqual(["a", "c", "n"]);
  await act(async () => { root.dispatchEvent(new Event("pointerover", { bubbles: true })); });
  await act(async () => { button("Refresh one")?.focus(); });
  await tick(at(12, 1));
  expect(drawn()).toEqual(["a", "c", "n"]);
  await act(async () => { button("Refresh one")?.blur(); modal.value = { t: "look", id: "a" }; });
  await tick(at(12, 2));
  await act(async () => { modal.value = null; });
  await settle();
  expect(drawn()).toEqual(["b", "c", "n"]);
  await edit(true);
  await tick(at(17));
  expect(drawn()).toEqual(["a", "b", "c", "n"]);
  await edit(false);
  expect(drawn()).toEqual(["c", "n"]);
});

it("back on screen in another part of the day, it reads that part's tiles and not the old ones", async () => {
  const m = await mount({ parts: { a: "morning", b: "evening" } });
  await act(async () => { m.store.setHidden("t", true); });
  m.reads.length = 0;
  vi.setSystemTime(at(18));
  await act(async () => { m.store.setHidden("t", false); });
  await settle();
  expect(drawn()).toEqual(["b", "c", "n"]);
  expect(m.reads).toContain("two");
  expect(m.reads).not.toContain("one");
});

it("an empty part of the day says so; Needs you shows whatever is stored", async () => {
  await mount({ items: [app("a", "one")], parts: { a: "evening" } });
  expect(drawn()).toEqual([]);
  expect(line()).toBe("Nothing is set for the morning. 1 more for the eveningShow all");
  await press("Show all");
  expect(drawn()).toEqual(["a"]);
  render(null, root); store?.dispose();
  await mount({ parts: { n: "evening" } });
  expect(drawn()).toContain("n");
  await edit(true);
  await press("Edit widget Needs you");
  expect(tab("Evening")).toBeUndefined();
  expect(document.body.textContent).toContain("never waits for a part of the day");
});

it("a removed tile is forgotten; put back in the same sitting it has its part again", async () => {
  const m = await mount({ parts: { a: "evening", gone: "day" } });
  expect(m.mem.get(PARTS_KEY)).toEqual({ a: "evening" });
  await act(async () => { m.store.remove("a"); });
  await settle();
  expect(m.mem.get(PARTS_KEY)).toEqual({});
  await act(async () => { m.store.restore(app("a", "one"), 0); });
  await settle();
  expect(m.mem.get(PARTS_KEY)).toEqual({ a: "evening" });
  expect(drawn()).toEqual(["b", "c", "n"]);
});

it("switched off mid-use everything is back and the choice is kept for next time", async () => {
  const m = await mount({ parts: { a: "evening" } });
  await act(async () => { m.store.setMine({}); });
  await settle();
  expect([drawn(), line()]).toEqual([["a", "b", "c", "n"], ""]);
  expect(m.store.scheduler.has("a")).toBe(true);
  expect(m.mem.get(PARTS_KEY)).toEqual({ a: "evening" });
  await act(async () => { m.store.setMine(ON); });
  await settle();
  expect(drawn()).toEqual(["b", "c", "n"]);
});

it("not on a dashboard the organisation fixed, and its layout forgets nothing", async () => {
  const m = await mount({ parts: { a: "evening" } });
  await act(async () => { m.store.fixed.value = true; });
  await settle();
  expect([drawn(), line()]).toEqual([["a", "b", "c", "n"], ""]);
  await act(async () => { m.store.sync(); });
  expect(m.mem.get(PARTS_KEY)).toEqual({ a: "evening" });
});

it("storage that fails: everything shows, and one choice never wipes the others", async () => {
  const m = await mount();
  const kv = m.store.kv, get = kv.get.bind(kv), set = kv.set.bind(kv);
  m.mem.set(PARTS_KEY, { b: "evening" });
  kv.get = async (k, w) => { if (k === PARTS_KEY) throw new Error("no"); return get(k, w); };
  await act(async () => { await m.store.load(); });
  await settle();
  expect(drawn()).toEqual(["a", "b", "c", "n"]);
  await act(async () => { await m.store.dayParts.pick("a", "evening"); });
  expect(m.mem.get(PARTS_KEY)).toEqual({ b: "evening" });
  expect(m.store.toastText.value).toContain("Couldn't save that");
  kv.get = get;
  await act(async () => { await m.store.dayParts.pick("a", "day"); });
  await settle();
  expect(m.mem.get(PARTS_KEY)).toEqual({ a: "day", b: "evening" });
  kv.set = async (k, v, w) => { if (k === PARTS_KEY) throw new Error("full"); return set(k, v, w); };
  await act(async () => { await m.store.dayParts.pick("c", "day"); });
  await settle();
  expect(m.store.toastText.value).toContain("Couldn't save that");
});

it("each workspace has its own", async () => {
  let ws = "local:one";
  const m = await mount({ parts: { a: "evening" }, workspace: () => ws });
  const kv = m.store.kv, get = kv.get.bind(kv), set = kv.set.bind(kv);
  const other = new Map<string, unknown>([[DOC_KEY, { v: 1, items: ITEMS, customs: {}, edited: true, seeded: [] }]]);
  kv.get = async (k, w) => (w === "local:two" ? structuredClone(other.get(k) ?? null) : get(k, w));
  kv.set = async (k, v, w) => { if (w === "local:two") other.set(k, structuredClone(v)); else await set(k, v, w); };
  ws = "local:two";
  await act(async () => { await m.store.load(); });
  await settle();
  expect(drawn()).toEqual(["a", "b", "c", "n"]);
  await act(async () => { await m.store.dayParts.pick("b", "evening"); });
  await settle();
  expect(other.get(PARTS_KEY)).toEqual({ b: "evening" });
  expect(m.mem.get(PARTS_KEY)).toEqual({ a: "evening" });
});

it("beside Only what changed, Wrap up and Look closer: a waiting tile is not compared, and one card, one line, three controls", async () => {
  vi.setSystemTime(at(16, 30));
  const m = await mount({ settings: { ...ON, labsCalmboard: true, labsWrapup: true, labsLookcloser: true }, parts: { a: "evening", b: "day" } });
  await vi.waitFor(() => expect(root.querySelector('[data-testid="wrapup"]')).not.toBeNull());
  await press("Only what changed");
  expect([...root.querySelectorAll(".bar button")]).toHaveLength(3);
  expect(line()).toContain("1 more for the evening");
  const away = async (from: number, to: number) => { vi.setSystemTime(from); await act(async () => { m.store.setHidden("t", true); }); vi.setSystemTime(to); await act(async () => { m.store.setHidden("t", false); }); await settle(); };
  await away(at(16, 40), at(17, 5));
  const calm = (id: string) => root.querySelector(`section.w[data-id="${id}"]`)?.getAttribute("data-calm") ?? null;
  expect(drawn()).toEqual(["a", "c", "n"]);
  expect([calm("a"), calm("c")]).toEqual([null, "same"]);
  expect(root.querySelector(".calm-line")?.textContent).toMatch(/^No changes seen/);
});

it("Edit widget takes the keyboard when it opens: a panel of choices, not a menu without rows", async () => {
  await mount({ settings: {} });
  await edit(true);
  await press("Edit widget one");
  const panel = document.querySelector('[data-testid="edit-widget"]')?.closest<HTMLElement>(".mini-menu");
  expect(panel?.getAttribute("role")).toBe("dialog");
  await settle();
  expect(panel?.contains(document.activeElement)).toBe(true);
});
