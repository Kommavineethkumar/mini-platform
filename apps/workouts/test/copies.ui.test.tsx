// @vitest-environment happy-dom
// The kept copies as a person meets them: nothing without one, then a message, a row in the menu, and bringing back, saving, deleting.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";

const shell = vi.hoisted(() => ({ call: (_action: string, _input: unknown): Promise<unknown> => Promise.reject(new Error("No host")), cap: (..._a: unknown[]): Promise<unknown> => Promise.reject(new Error("No host")) }));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call(action, input);
  return { ...await orig<typeof import("@mini/sdk")>(), mini: { call, cap: (...a: unknown[]) => shell.cap(...a), typed: () => ({ call }), ui: { setTitle: () => {} }, on: () => () => {}, onViewParams: (f: (p: object) => void) => { f({}); return () => {}; } } };
});
import { App } from "../src/App";

const at = new Date(2026, 11, 20, 9).getTime();
const workout = (id: string, day: string) => ({ id, date: day, at: 1, items: [{ ex: "squat", s: [{ r: 5 }] }] });
const COPY = { [`aside:month:2026-12:${at}`]: { v: 1, items: [workout("a", "2026-12-01"), { id: "b" }] } };
let host: TestHost, restore: () => void, root: HTMLElement;
const settle = async (): Promise<void> => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function open(kv: Record<string, unknown>): Promise<void> {
  host = createTestHost({ manifest, now: new Date(2026, 11, 23, 10), kv: { setup: { v: 1, weight: "kg", distance: "km", rest: 0 }, "month:2026-12": { v: 1, items: [workout("n", "2026-12-22")] }, ...structuredClone(kv) } });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action as keyof typeof worker, JSON.parse(JSON.stringify(input)) as never) as Promise<unknown>;
  shell.cap = (c, op, args) => host.ctx.cap(c as string, op as string, args);
  await act(async () => { render(<App />, root); });
  await settle();
}
const named = (e: HTMLElement): string => (e.getAttribute("aria-label") ?? (e.querySelector(".t") ?? e).textContent ?? "").trim();
const buttons = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("button")];
async function press(name: string): Promise<void> { const b = buttons().find((x) => named(x) === name); if (!b) throw new Error(`No “${name}” in ${buttons().map(named).join(" | ")}`); b.focus(); await act(async () => { b.click(); }); await settle(); }
const page = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");

beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.restoreAllMocks(); });

it("shows nothing of it while there is no copy", async () => {
  await open({});
  expect(document.querySelector(".mini-toast")).toBeNull();
  await press("More");
  expect(page()).not.toContain("Kept copies");
});

it("says it once with a way there, and brings back what can be read", async () => {
  await open(COPY);
  expect(document.querySelector(".mini-toast")?.textContent).toContain("could not be read");
  await press("See copies");
  const dialog = (): string => document.querySelector("[role=dialog]")?.textContent ?? "";
  expect(dialog()).toContain("Workouts in December 2026Kept on 20 December. 1 workout can come back. 1 more cannot be read.");
  await press("Bring back: Workouts in December 2026");
  expect(dialog()).toContain("Brought back 1 workout. 1 more cannot be read.");
  expect(dialog()).toContain("What can be read in it is here already.");
  expect(document.querySelectorAll(".rows li")).toHaveLength(2);
  expect(buttons().map(named)).toContain("Save as a file: Workouts in December 2026");
  await press("Done");
  await press("More");
  expect(page()).toContain("Kept copies");
});

it("saves a copy it cannot read as a file, and asks before it deletes one", async () => {
  await open({ "aside-told": at, [`aside:month:2026-12:${at}`]: { v: 2, days: {} } });
  expect(document.querySelector(".mini-toast")).toBeNull();
  await press("More");
  await press("Kept copies");
  expect(page()).toContain("This version of Mini cannot read it. A later one may.");
  let file: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { file = b as Blob; return "blob:x"; });
  await press("Save as a file: Workouts in December 2026");
  expect(page()).toContain("Saved workouts-copy-2026-12.json.");
  expect(JSON.parse(await (file as Blob).text())).toEqual({ v: 2, days: {} });
  await press("Delete: Workouts in December 2026");
  expect(page()).toContain("Delete this copy?");
  await press("Keep copy");
  expect([...host.kv.keys()].some((k) => k.startsWith("aside:"))).toBe(true);
  await press("Delete: Workouts in December 2026");
  await press("Delete copy");
  expect([...host.kv.keys()].some((k) => k.startsWith("aside:"))).toBe(false);
  expect(document.querySelector("[role=dialog]")).toBeNull();
  expect(document.querySelector(".mini-toast")?.textContent).toContain("Deleted the copy: Workouts in December 2026.");
  await press("More");
  expect(page()).not.toContain("Kept copies");
});

it("says so when it could not be saved, and keeps the copy", async () => {
  await open(COPY);
  await press("See copies");
  const works = shell.call;
  shell.call = (action, input) => (action === "workouts.copy.restore.v1" ? Promise.reject(new Error("Mini could not save it, so nothing was brought back. The copy is still here.")) : works(action, input));
  await press("Bring back: Workouts in December 2026");
  expect(document.querySelector("[role=dialog] [role=alert]")?.textContent).toContain("nothing was brought back");
  shell.call = works;
  await press("Bring back: Workouts in December 2026");
  expect(page()).toContain("Brought back 1 workout.");
});
