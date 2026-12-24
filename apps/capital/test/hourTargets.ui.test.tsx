// @vitest-environment happy-dom
// Where you want your hours to go (Labs) over the real worker and a fake store: setting the hours, this week beside them, and what planning offers first.
import type { WorkerCtx } from "@mini/sdk/worker";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({ store: new Map<string, unknown>(), settings: {} as Record<string, unknown>, context: { workspace: "local:one" } as Record<string, unknown>, asked: [] as string[], full: false, on: {} as Record<string, ((arg?: unknown) => void)[]> }));
vi.mock("@mini/sdk", async (orig) => {
  const { default: worker } = await import("../src/worker");
  type Kv = { key: string; value: unknown; prefix: string };
  const at = (key: string) => `${String(host.context.workspace)}/${key}`;
  const cap = async (what: string, op: string, a: Kv) => {
    if (what === "actions.invoke") return { actions: [] };
    const plain = op.replace(/Guarded$/, "");
    if (plain === "get") { host.asked.push(a.key); return { value: structuredClone(host.store.get(at(a.key)) ?? null) }; }
    if (plain === "set") { if (host.full) throw new Error("This device is full."); host.store.set(at(a.key), structuredClone(a.value)); }
    else if (plain === "delete") host.store.delete(at(a.key));
    else if (plain === "list") return { keys: [...host.store.keys()].filter(k => k.startsWith(at(a.prefix))).map(k => k.slice(at("").length)) };
    else throw new Error("Unknown op");
    return {};
  };
  const ctx = { actor: { kind: "user" }, get context() { return host.context; }, settings: {}, log() {}, invoke: async () => { throw new Error("no"); }, cap } as unknown as WorkerCtx;
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: {
    get context() { return host.context; }, get settings() { return host.settings; }, cap,
    on: (name: string, fn: (arg?: unknown) => void) => { host.on[name] = [...(host.on[name] ?? []), fn]; return () => { host.on[name] = (host.on[name] ?? []).filter(f => f !== fn); }; },
    ui: { setTitle() {} }, intents: { send: async () => ({ ok: true }) }, activeInterval: () => () => {},
    call: async (name: string, input: Record<string, unknown> = {}) => (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<unknown>>)[name]?.(input, ctx),
  } };
});
import { App } from "../src/App";

const root = document.body.appendChild(document.createElement("div"));
const settle = () => new Promise(r => setTimeout(r, 60));
const plain = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const seed = (id: string, date: string, startTime: string, intention: string, category: string, extra: Record<string, unknown> = {}) =>
  host.store.set(`local:one/capital.hours.${id}`, { id, date, startTime, intention, category, workMode: "human", expectedOutput: "", status: "completed", createdAt: `${date}T00:00:00Z`, updatedAt: `${date}T00:00:00Z`, ...extra });
const find = (name: string) => [...root.querySelectorAll<HTMLElement>("button")].find(b => plain(b.getAttribute("aria-label") ?? b.textContent).startsWith(name));
const press = async (name: string) => { const b = find(name); if (!b) throw new Error(`Missing ${name}`); await act(async () => { b.focus(); b.click(); }); await settle(); };
const box = (label: string) => { const l = [...root.querySelectorAll<HTMLLabelElement>(".ht-form label")].find(x => plain(x.textContent) === label); const f = l && document.getElementById(l.htmlFor); if (!f) throw new Error(`Missing ${label}`); return f as HTMLInputElement; };
const type = (el: HTMLInputElement, value: string) => act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const save = async () => { await act(async () => { root.querySelector(".ht-form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
const rows = () => [...root.querySelectorAll(".ht-list > li")].map(r => plain([...r.querySelectorAll(".ht-name, .ht-nums, .ht-diff")].map(x => x.textContent).join(" | ")));
const kept = () => host.store.get("local:one/capital.targets");
const open = async (settings: Record<string, unknown> = { labsHourTargets: true }) => { host.settings = settings; await act(async () => render(<App />, root)); await settle(); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 23, 10, 13)); // Wednesday
  vi.spyOn(navigator, "language", "get").mockReturnValue("de-DE");
  seed("a", "2026-12-15", "09:00", "French", "Learning"); seed("b", "2026-12-16", "09:00", "French", "Learning"); seed("c", "2026-12-16", "10:00", "Slides", "Artifact Creation");
  seed("d", "2026-12-21", "09:00", "French", "Learning"); seed("e", "2026-12-22", "09:00", "Garden", "Old category");
});
afterEach(() => { act(() => render(null, root)); vi.useRealTimers(); vi.restoreAllMocks(); host.store.clear(); host.asked = []; host.full = false; host.context = { workspace: "local:one" }; });

it("shows and reads nothing while its switch is off, and follows the switch", async () => {
  await open({});
  await press("7-day patterns");
  expect(root.querySelector(".hour-targets")).toBeNull();
  expect(host.asked).not.toContain("capital.targets");
  await act(async () => { for (const f of host.on.settings ?? []) f({ labsHourTargets: true }); });
  await settle();
  expect(root.querySelector(".hour-targets")?.textContent).toContain("Say roughly how many hours a week");
});

it("starts from the usual week, saves what is set, and one Undo takes it back", async () => {
  await open();
  expect(root.querySelector(".intent-chip")?.textContent).toBe("French");
  await press("7-day patterns"); await press("Set your hours");
  expect(document.activeElement).toBe(box("Learning"));
  expect([box("Learning").value, box("Artifact Creation").value, box("Reflection & Optimization").value]).toEqual(["2", "1", "0"]);
  expect(root.querySelectorAll("button.primary")).toHaveLength(1);
  await type(box("Learning"), "4"); await type(box("Artifact Creation"), "3");
  expect(root.querySelector(".ht-total")?.textContent).toBe("7 hours a week in all");
  await save();
  expect(kept()).toEqual({ targets: { Learning: 4, "Artifact Creation": 3 } });
  expect(rows()).toEqual(["Learning | 1 of 4 hours | 3 more by Friday get there.", "Artifact Creation | 0 of 3 hours | 3 more by Friday get there."]);
  expect(plain(root.querySelector(".hour-targets")?.textContent)).toContain("1 of 7 hours.");
  expect(plain(root.querySelector(".hour-targets .pt-rest")?.textContent)).toBe("Also this week: Something else 1.");
  expect(document.activeElement?.textContent).toBe("Change");
  await press("Undo");
  expect(kept()).toEqual({ targets: {} });
  expect(find("Set your hours")).toBeDefined();
});

it("offers what gets there first when planning an hour, and moves on once it is planned", async () => {
  host.store.set("local:one/capital.targets", { targets: { "Artifact Creation": 2, Learning: 2 } });
  await open();
  const chips = () => [...root.querySelectorAll(".intent-chip")].map(c => plain(c.textContent));
  expect(chips()).toEqual(["Slides · Artifact Creation, 0 of 2 hours this week", "French", "Garden"]);
  await press("Slides");
  expect((document.getElementById("intention") as HTMLInputElement).value).toBe("Slides");
  expect(find("Slides")?.getAttribute("aria-pressed")).toBe("true");
  await act(async () => { document.getElementById("intention")?.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
  expect([...host.store.values()].find(h => (h as Record<string, unknown>).status === "planned")).toMatchObject({ intention: "Slides", category: "Artifact Creation" });
  expect(chips()[0]).toBe("French · Learning, 1 of 2 hours this week");
});

it("gives a category without any words yet a name to type over", async () => {
  host.store.set("local:one/capital.targets", { targets: { "Reflection & Optimization": 1 } });
  await open();
  await press("An hour for Reflection & Optimization");
  await settle();
  const field = document.getElementById("intention") as HTMLInputElement;
  expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(["An hour for Reflection & Optimization", 0, 37]);
});

it("puts it first in Plan the day, once", async () => {
  host.store.set("local:one/capital.targets", { targets: { Learning: 3 } });
  host.store.set("local:one/capital.backlog.x", { id: "x", title: "Read the contract", category: "Learning", energy: "Low", minutes: 45, status: "open", createdAt: "2026-12-20" });
  await open({ labsHourTargets: true, labsPlanDayHours: true });
  await press("Plan the day");
  const [first, ...others] = [...root.querySelectorAll(".pd-source")].map(s => plain(s.textContent));
  expect(first).toBe("Toward the hours you wantRead the contractLearning, 1 of 3 hours this week");
  expect(others.some(o => o.includes("Read the contract"))).toBe(false);
});

it("says so when it could not be kept, and keeps each workspace's own", async () => {
  await open();
  await press("7-day patterns"); await press("Set your hours");
  host.full = true;
  await save();
  expect(plain(root.querySelector(".ht-saved")?.textContent)).toBe("That could not be kept on this device. It lasts until Capital closes.");
  expect(rows()).toHaveLength(2);
  host.full = false; host.context = { workspace: "team-2" };
  await act(async () => { for (const f of host.on.context ?? []) f(); });
  await settle();
  expect(rows()).toHaveLength(0);
  expect(find("Set your hours")).toBeDefined();
});
