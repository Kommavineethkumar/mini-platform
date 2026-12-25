// @vitest-environment happy-dom
// Widgets kept for the project the person is in, on the real App and Store: the shell's word, the menu, the toast, the line over
// them, Only these, editing, storage, and beside the parts of the day.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { parseProjectHere, setProjectHere } from "@mini/kit";
import { PARTS_KEY } from "../src/core/dayparts";
import { DOC_KEY } from "../src/core/doc";
import { PROJECT_TILES_KEY } from "../src/core/projectTiles";
import { START_KEY } from "../src/core/startWidgets";
import type { Instance, WidgetData } from "../src/core/types";
import { watchStart } from "../src/startPublisher";
import type { Store } from "../src/store";
import { editing as editSignal, modal } from "../src/ui/ctx";
import { audience } from "../src/ui/Redacted";
import { button, decl, key, labHost, mountLab, press, settle } from "./labKit";

const eyes = vi.hoisted(() => ({ now: {} as { presenting?: boolean } }));
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { audience: {}, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...eyes.now, surface: "dashboard" }) } };
});

const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;
beforeAll(async () => { await Promise.all([import("../src/ui/DayPartsLine"), import("../src/ui/EditWidget"), import("../src/ui/Catalog")]); });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 0, 14, 9).getTime() }); });
afterEach(() => { render(null, root); store?.dispose(); store = undefined; modal.value = null; editSignal.value = null; eyes.now = {}; audience.value = {}; setProjectHere(null); vi.useRealTimers(); });

const app = (id: string, widget: string): Instance => ({ id, ref: { t: "app", app: "dev.mini.notes", widget }, size: "m" });
const DECLS = ["one", "two", "three", "four"].map((w) => decl("dev.mini.notes", w));
const NEEDS: Instance = { id: "n", ref: { t: "builtin", id: "needs-you" }, size: "m" };
const ITEMS: Instance[] = [app("a", "one"), app("b", "two"), app("c", "three"), NEEDS];
const A = { key: "pj_a", name: "Spring launch" }, B = { key: "pj_b", name: "Press" };
const drawn = () => [...root.querySelectorAll<HTMLElement>("section.w")].map((e) => e.dataset.id);
const head = () => root.querySelector('[data-testid="project-tiles"]')?.textContent ?? "";
const marks = () => [...root.querySelectorAll(".dp-word")].map((e) => e.textContent);
const toast = () => root.querySelector(".toast-pos")?.textContent ?? "";
const edit = async (on: boolean) => { await act(async () => { if (store) store.editing.value = on; }); await settle(); };
/** What the shell says (ui/shell/src/frame/projectFrames.ts), `{}` for no project. */
const go = async (p: { key: string; name: string } | null) => { await act(async () => { setProjectHere(parseProjectHere(p ? { ...p, color: "#336699", ids: [] } : {})); }); await settle(); };

async function mount(o: { kept?: unknown; parts?: unknown; settings?: Record<string, unknown>; items?: Instance[] } = {}) {
  const host = labHost(DECLS);
  const reads: string[] = [];
  host.widgetRead = async (_a, w) => { reads.push(w); return { status: "ok", data: { kind: "list", title: w, items: [{ title: w }] } as WidgetData, updatedAt: Date.now() }; };
  const mem = new Map<string, unknown>();
  if (o.kept) mem.set(PROJECT_TILES_KEY, o.kept);
  if (o.parts) mem.set(PARTS_KEY, o.parts);
  const m = await mountLab(root, { host, items: o.items ?? ITEMS, settings: o.settings, mem });
  store = m.store;
  await settle();
  return { ...m, reads };
}

it("kept from its menu by keyboard: it comes first under the project's name, and is gone outside", async () => {
  const m = await mount();
  expect(head()).toBe("");
  await go(A);
  expect([drawn(), head()]).toEqual([["a", "b", "c", "n"], ""]); // nothing of its own: as always, no line
  await press("More for two");
  const at = () => document.activeElement as HTMLElement;
  for (let i = 0; i < 6 && at().textContent !== "Only in Spring launch"; i++) await key(at(), "ArrowDown");
  expect(at().getAttribute("role")).toBe("menuitem");
  await act(async () => { at().click(); }); // what Enter does on a focused button
  await settle();
  expect(m.mem.get(PROJECT_TILES_KEY)).toEqual({ b: A });
  expect(drawn()).toEqual(["b", "a", "c", "n"]);
  expect(head()).toBe("Spring launchOnly these");
  expect(root.querySelector(".pj-head h2")?.textContent).toBe("Spring launch");
  expect(m.store.announce.value).toBe("two widget shows only in Spring launch.");
  expect(root.querySelector(".grid")?.hasAttribute("data-band")).toBe(true);
  // The layout as saved is not touched, and says nothing of it.
  expect(m.store.doc.value?.items.map((i) => i.id)).toEqual(["a", "b", "c", "n"]);
  expect(JSON.stringify(m.mem.get(DOC_KEY))).not.toMatch(/pj_a|Spring/);
  await go(null);
  expect([drawn(), head(), toast()]).toEqual([["a", "c", "n"], "", ""]);
  expect(m.store.scheduler.has("b")).toBe(false);
  await go(B);
  expect([drawn(), head()]).toEqual([["a", "c", "n"], ""]);
});

it("the menu ticks it and has Show everywhere, and Undo takes a choice back", async () => {
  const m = await mount({ kept: { b: A } });
  await go(A);
  await press("More for two");
  expect(button("Only in Spring launch")?.getAttribute("aria-current")).toBe("true");
  await press("Show everywhere");
  expect([drawn(), head()]).toEqual([["a", "b", "c", "n"], ""]);
  expect(m.mem.get(PROJECT_TILES_KEY)).toEqual({});
  await press("Undo");
  expect(drawn()).toEqual(["b", "a", "c", "n"]);
});

it("Only these sets the rest aside, but not Needs you, keeps the keyboard, and is remembered for that project", async () => {
  const m = await mount({ kept: { a: B, b: A } });
  await go(A);
  await press("Only these");
  expect(drawn()).toEqual(["b", "n"]);
  expect(document.activeElement?.textContent).toBe("Show the rest");
  expect(m.store.announce.value).toBe("Only the widgets for Spring launch show.");
  expect(m.store.scheduler.has("c")).toBe(false);
  await go(B);
  expect([drawn(), head()]).toEqual([["a", "c", "n"], "PressOnly these"]);
  await act(async () => { await m.store.load(); });
  await go(A);
  expect(drawn()).toEqual(["b", "n"]);
  await press("Show the rest");
  expect(drawn()).toEqual(["b", "c", "n"]);
});

it("outside, editing shows every one with its project's name, and Show everywhere lets it go", async () => {
  const m = await mount({ kept: { b: A, c: { key: "pj_gone", name: "Old trip" } } });
  expect(drawn()).toEqual(["a", "n"]);
  expect(m.reads).not.toContain("two");
  await edit(true);
  expect(drawn()).toEqual(["a", "b", "c", "n"]);
  expect(marks()).toEqual(["Only in Spring launch", "Only in Old trip"]);
  const c = root.querySelector('section.w[data-id="c"]');
  if (!c) throw new Error("no tile");
  expect(c.getAttribute("aria-label")).toContain(", only in Old trip.");
  await key(c, "Enter");
  await press("Show everywhere");
  expect(marks()).toEqual(["Only in Spring launch"]);
  expect(m.mem.get(PROJECT_TILES_KEY)).toEqual({ b: A });
});

it("after adding a widget in a project the toast offers to show it only there; outside it does not", async () => {
  const m = await mount();
  await go(A);
  await act(async () => { m.store.place({ app: "dev.mini.notes", widget: "four", size: "m" }); });
  await settle();
  const id = m.store.doc.value?.items.find((i) => i.ref.t === "app" && i.ref.widget === "four")?.id ?? "";
  expect(button("Undo")).toBeDefined();
  await press("Only show it in Spring launch");
  expect(m.mem.get(PROJECT_TILES_KEY)).toEqual({ [id]: A });
  expect(drawn()[0]).toBe(id);
  expect(button("Only show it in Spring launch")).toBeUndefined();
  await go(null);
  await act(async () => { m.store.add({ ref: { t: "builtin", id: "clock" }, size: "s" }); m.store.did("Clock added to your dashboard."); });
  expect(toast()).toContain("Clock added");
  expect(button(/^Only show it/)).toBeUndefined();
});

it("presenting: gone at once with its name, while editing too, and what is moved then keeps the hidden one's place", async () => {
  const m = await mount({ kept: { b: A } });
  await go(A);
  await edit(true);
  expect(marks()).toEqual(["Only in Spring launch"]);
  await act(async () => { eyes.now = { presenting: true }; audience.value = eyes.now; });
  await settle();
  expect(drawn()).toEqual(["a", "c", "n"]);
  expect(root.textContent).not.toContain("Spring launch");
  await act(async () => { m.store.reorder(["c", "a", "n"]); });
  expect(m.store.doc.value?.items.map((i) => i.id)).toEqual(["c", "b", "a", "n"]);
});

it("beside the parts of the day a widget shows when both hold, and the line counts only what could show here", async () => {
  await mount({ kept: { a: A, b: A }, parts: { a: "evening", c: "evening" }, settings: { labsDayparts: true } });
  const line = () => root.querySelector('[data-testid="dayparts"]')?.textContent ?? "";
  expect([drawn(), line()]).toEqual([["n"], "1 more for the eveningShow all"]);
  await go(A);
  expect([drawn(), line()]).toEqual([["b", "n"], "2 more for the eveningShow all"]);
  await edit(true);
  expect(marks()).toEqual(["Evening, only in Spring launch", "Only in Spring launch", "Evening", "Always"]);
});

it("the project's new name is kept, and a layout with nothing for here says so", async () => {
  const m = await mount({ items: [app("a", "one")], kept: { a: A } });
  expect(root.querySelector(".pj-none")?.textContent).toBe("No widgets to show here now. Press Edit to see them all.");
  await go({ ...A, name: "Summer launch" });
  expect(head()).toBe("Summer launch"); // nothing else to set aside, so no button
  expect(m.mem.get(PROJECT_TILES_KEY)).toEqual({ a: { ...A, name: "Summer launch" } });
});

it("the note other apps and the Agent can read never has what is kept for a project, not in it either", async () => {
  const m = await mount({ kept: { b: A } });
  await go(A);
  const stop = watchStart(m.store, m.store.kv, { workspace: () => m.store.docWorkspace, delayMs: 0 });
  await settle();
  stop();
  const note = JSON.stringify(m.mem.get(START_KEY));
  expect(note).toContain('"id":"a"');
  expect(note).not.toMatch(/"id":"b"|Spring|pj_a/);
});

it("a menu or Edit widget open on a widget of the project closes with it, and stays closed", async () => {
  await mount({ kept: { b: A } });
  await go(A);
  for (const open of ["Edit widget…", null]) {
    await press("More for two");
    if (open) await press(open);
    expect(document.querySelector(".mini-menu")).not.toBeNull();
    await go(null);
    expect([document.querySelector(".mini-menu"), editSignal.value]).toEqual([null, null]);
    await go(A);
    expect(document.querySelector(".mini-menu")).toBeNull();
  }
});

it("a dashboard the organisation fixed shows everything and offers nothing", async () => {
  const m = await mount({ kept: { b: A } });
  await go(A);
  await act(async () => { m.store.fixed.value = true; });
  await settle();
  expect([drawn(), head()]).toEqual([["a", "b", "c", "n"], ""]);
  expect(m.store.projectTiles.offered.value).toBeNull();
});
