// @vitest-environment happy-dom
// Only what changed (Labs, `labsCalmboard`) on the real App and Store: looks, marks, what is never softened, and the off state.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import manifest from "../manifest.json";
import { CALM_KEY } from "../src/core/calm";
import { DOC_KEY } from "../src/core/doc";
import type { Instance, WidgetData } from "../src/core/types";
import type { Store } from "../src/store";
import { audience } from "../src/ui/Redacted";
import { calmMarks, modal } from "../src/ui/ctx";
import { button, decl, labHost, mountLab, press, settle } from "./labKit";

let aud: Record<string, unknown> = {};
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return aud; }, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...aud, surface: "dashboard" }) } };
});

const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;
const at = (h: number, m = 0, day = 14) => new Date(2026, 0, day, h, m).getTime();
beforeAll(async () => { await import("../src/ui/CalmToggle"); });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: at(10) }); });
afterEach(() => { render(null, root); store?.dispose(); store = undefined; aud = {}; audience.value = {}; modal.value = null; vi.useRealTimers(); });

const app = (id: string, widget: string): Instance => ({ id, ref: { t: "app", app: "dev.mini.notes", widget }, size: "m" });
const DECLS = [decl("dev.mini.notes", "one"), decl("dev.mini.notes", "two")];
const say = (title: string): WidgetData => ({ kind: "list", title: "Notes", updatedAt: Date.now(), items: [{ title }, { title: "Milk" }, { title: "Bread" }] });
const ITEMS: Instance[] = [app("a", "one"), app("b", "two"), { id: "c", ref: { t: "builtin", id: "clock" }, size: "s" }, { id: "n", ref: { t: "builtin", id: "needs-you" }, size: "m" }];
const calm = (id: string) => root.querySelector(`section.w[data-id="${id}"]`)?.getAttribute("data-calm") ?? null;
const line = () => root.querySelector(".calm-line")?.textContent ?? "";
const set = async (id: string, data: WidgetData | undefined, more: Record<string, unknown> = {}) => { await act(async () => { if (store) store.state(id).value = { status: "ok", data, at: Date.now(), ...more } as never; }); };
/** Off screen from `from`, back at `to`. The scheduler's own catch-up is not what this file is about. */
const away = async (from: number, to: number) => {
  const s = store; if (!s) return;
  vi.setSystemTime(from); await act(async () => { s.setHidden("test", true); });
  vi.setSystemTime(to); await act(async () => { s.setHidden("test", false); });
  await settle();
};
async function mount(settings: Record<string, unknown> = { labsCalmboard: true }, mem?: Map<string, unknown>) {
  const host = labHost(DECLS, { async requests() { return { ok: true, requests: [{ id: "q", kind: "action", summary: "Send it", risk: "low", createdAt: 1 }] }; } });
  host.data = { "dev.mini.notes/one": say("First"), "dev.mini.notes/two": say("Second") };
  const m = await mountLab(root, { host, items: ITEMS, settings, mem });
  store = m.store;
  await settle();
  return { ...m, host };
}

it("is declared off; off nothing shows, nothing is kept", async () => {
  expect(manifest.settings.find((s) => s.key === "labsCalmboard")).toMatchObject({ type: "boolean", default: false });
  const m = await mount({});
  await away(at(10, 5), at(11));
  expect(button("Only what changed")).toBeUndefined();
  expect(m.touched).not.toContain(CALM_KEY);
  expect(calm("a")).toBeNull();
});

it("softens what says the same as the last look, and says Changed on what does not", async () => {
  const m = await mount();
  await press("Only what changed");
  expect(button("Only what changed")?.getAttribute("aria-pressed")).toBe("true");
  expect(line()).toContain("First look today");
  expect(calm("a")).toBeNull();
  m.host.data["dev.mini.notes/two"] = say("Something new");
  await away(at(10, 5), at(11));
  await act(async () => { m.store.refreshAll(); });
  await settle();
  expect([calm("a"), calm("b"), calm("c")]).toEqual(["same", "changed", null]);
  expect(line()).toMatch(/^1 changed since you looked at 10:05/);
  const b = root.querySelector('section.w[data-id="b"]');
  expect(b?.querySelector(".calm-word")?.textContent).toBe("Changed");
  expect(b?.getAttribute("aria-label")).toContain(", changed,");
  expect(JSON.stringify(m.mem.get(CALM_KEY))).not.toContain("First");
  // The next look has seen it.
  await away(at(11, 5), at(12));
  expect([calm("a"), calm("b")]).toEqual(["same", "same"]);
  expect(line()).toMatch(/^No changes seen since you looked at 11:05/);
});

it("a change arriving during the look is marked; a short absence is the same look", async () => {
  await mount();
  await press("Only what changed");
  await away(at(10, 5), at(11));
  expect(calm("a")).toBe("same");
  await set("a", say("Fresh"));
  expect(calm("a")).toBe("changed");
  await away(at(11, 1), at(11, 1) + 20_000);
  await set("a", say("Fresh"));
  expect(calm("a")).toBe("changed");
});

it("never softens what failed, is out of date, is hidden, or waits for the person", async () => {
  await mount();
  await press("Only what changed");
  await away(at(10, 5), at(11));
  expect(calm("n")).toBeNull();
  await set("a", say("First"), { status: "error", error: "It failed." });
  await set("b", say("Second"), { host: { status: "stale" } });
  expect([calm("a"), calm("b")]).toEqual([null, null]);
  await set("a", say("First")); await set("b", say("Second"));
  expect([calm("a"), calm("b")]).toEqual(["same", "same"]);
  await act(async () => { aud = { presenting: true }; audience.value = { presenting: true }; });
  expect([calm("a"), calm("b")]).toEqual([null, null]);
});

it("starts again the next day", async () => {
  const m = await mount();
  await press("Only what changed");
  await away(at(10, 5), at(23, 58));
  expect(calm("a")).toBe("same");
  vi.setSystemTime(at(0, 1, 15));
  await act(async () => { m.store.minute.value = Date.now(); });
  expect(calm("a")).toBeNull();
  expect(line()).toContain("First look today");
});

it("is remembered: opened again later today it compares with when it was left", async () => {
  const m = await mount();
  await press("Only what changed");
  vi.setSystemTime(at(10, 30));
  render(null, root); m.store.dispose();
  await settle();
  vi.setSystemTime(at(14));
  await mount({ labsCalmboard: true }, m.mem);
  expect(button("Only what changed")?.getAttribute("aria-pressed")).toBe("true");
  expect(calm("a")).toBe("same");
  expect(line()).toMatch(/10:30/);
});

it("goes while editing and keeps the look; switched off mid-use it leaves nothing behind", async () => {
  const m = await mount();
  await press("Only what changed");
  await away(at(10, 5), at(11));
  await act(async () => { m.store.editing.value = true; });
  expect([button("Only what changed"), calm("a")]).toEqual([undefined, null]);
  await act(async () => { m.store.editing.value = false; });
  expect(calm("a")).toBe("same");
  await act(async () => { m.store.setMine({}); });
  expect([button("Only what changed"), calm("a"), calmMarks.value.size, line()]).toEqual([undefined, null, 0, ""]);
});

it("sits beside the other two labs: one card above, four controls in the bar, one large view", async () => {
  vi.setSystemTime(at(17));
  await mount({ labsCalmboard: true, labsWrapup: true, labsLookcloser: true });
  await vi.waitFor(() => expect(root.querySelector('[data-testid="wrapup"]')).not.toBeNull());
  expect([...root.querySelectorAll(".bar button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Only what changed", "Refresh all widgets", "Edit", "More"]);
  await press("Look closer at Notes");
  await vi.waitFor(() => expect(document.querySelector('[data-testid="lookcloser"]')).not.toBeNull());
  // Its words can be longer than the dialog: they take the keyboard, so the arrow keys scroll them.
  const words = document.querySelector<HTMLElement>('[data-testid="lookcloser"]');
  expect([words?.tabIndex, words?.getAttribute("aria-label")]).toEqual([0, "Notes"]);
});

it("another workspace has its own record: its tiles are compared, and the toggle still answers", async () => {
  let ws = "local:one";
  const host = labHost(DECLS);
  host.data = { "dev.mini.notes/one": say("First"), "dev.mini.notes/two": say("Second") };
  const layout = { v: 1, items: ITEMS, customs: {}, edited: true, seeded: [] };
  const other = new Map<string, unknown>([[DOC_KEY, layout], [CALM_KEY, { on: false, base: null, seen: null }]]);
  const m = await mountLab(root, { host, items: ITEMS, settings: { labsCalmboard: true }, workspace: () => ws });
  const s = m.store;
  store = s;
  const own = { get: s.kv.get.bind(s.kv), set: s.kv.set.bind(s.kv) };
  s.kv.get = async (k, w) => (w === "local:two" ? structuredClone(other.get(k) ?? null) : own.get(k, w));
  s.kv.set = async (k, v, w) => { if (w === "local:two") other.set(k, structuredClone(v)); else await own.set(k, v, w); };
  await press("Only what changed");
  await away(at(10, 5), at(11));
  expect(calm("a")).toBe("same");
  ws = "local:two";
  await act(async () => { await s.load(); });
  await settle();
  expect(calm("a")).toBeNull();
  expect(button("Only what changed")?.getAttribute("aria-pressed")).toBe("false");
  await press("Only what changed");
  expect(button("Only what changed")?.getAttribute("aria-pressed")).toBe("true");
  expect(line()).toContain("First look today");
  expect(other.get(CALM_KEY)).toMatchObject({ on: true });
  expect(m.mem.get(CALM_KEY)).toMatchObject({ on: true });
});
