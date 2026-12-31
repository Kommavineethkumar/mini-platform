// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const save = vi.hoisted(() => ({ csv: [] as string[] }));
vi.mock("@mini/bring/save", async (original) => ({ ...(await original<object>()), saveCsv: (_name: string, text: string) => { save.csv.push(text); return true; } }));
const { App } = await import("../src/App");

const LIST = "focus.digest.list.v1";
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const press = async (text: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim().startsWith(text)); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.click(); }); await flush(); };
const rows = () => [...root.querySelectorAll(".spent li")].map((l) => [l.querySelector(".spent-t")?.textContent, l.querySelector(".spent-m")?.textContent]);
const done = (title: string, focusedMin: number, d: number, linkedTaskId?: string) => { const at = new Date(2026, 5, d, 9).toISOString(); return { id: `${title}${d}`, title, startedAt: at, completedAt: at, plannedMin: focusedMin, focusedMin, summary: "", ...(linkedTaskId ? { linkedTaskId } : {}) }; };

beforeEach(() => { host.reset(); vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 5, 11, 12) }); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("is not there without a finished block, and reads nothing until it is opened", async () => {
  await mount();
  expect(root.textContent).not.toContain("Where your time went");
  host.store().set("focus.digests", [done("Spec", 25, 10)]);
  await act(async () => host.emit("visibility", true)); await flush();
  expect(root.textContent).toContain("Where your time went");
  expect(host.callsTo(LIST)).toEqual([]);
  await press("Where your time went");
  expect(host.callsTo(LIST).map((c) => c.input)).toEqual([{ sinceDays: 15, limit: 200, expectedWorkspace: "local:one" }]);
  expect(rows()).toEqual([["Spec", "25 min · 1 block"]]);
  expect(root.querySelector(".spent-say")?.textContent).toBe("25 min in 1 block so far this week, and none last week.");
});

it("exports every block Focus has, also one from last year", async () => {
  const old = new Date(2025, 11, 31, 9).toISOString();
  host.store().set("focus.digests", [{ ...done("Report", 50, 1), id: old, startedAt: old, completedAt: old }, done("Spec", 25, 10)]);
  await mount(); await press("Where your time went"); await press("Export all blocks as CSV");
  expect(save.csv.at(-1)?.trim().split(/\r?\n/).slice(1)).toEqual([expect.stringContaining("2026-06-10,09:00,Spec"), expect.stringContaining("2025-12-31,09:00,Report")]);
  expect(root.querySelector(".spent-body [role=status]")?.textContent).toBe("Saved 2 blocks.");
});

it("shows this week and last week, and copies either as text", async () => {
  host.store().set("focus.digests", [done("Email", 50, 2), done("Spec", 25, 9, "tsk_1"), done("email", 45, 9), done("Spec again", 50, 10, "tsk_1")]);
  let copied = "";
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async (t: string) => { copied = t; } } });
  await mount(); await press("Where your time went");
  expect(rows()).toEqual([["Spec again", "1 h 15 min · 2 blocks"], ["email", "45 min · 1 block"]]);
  await press("Copy as text");
  expect(copied).toContain("- Spec again: 1 h 15 min · 2 blocks\n- email: 45 min · 1 block");
  expect(root.querySelector(".spent-body [role=status]")?.textContent).toBe("Copied.");
  await press("Last week");
  expect(rows()).toEqual([["Email", "50 min · 1 block"]]);
  expect(root.querySelector(".spent-say")?.textContent).toBe("50 min in 1 block last week.");
  expect(root.querySelector(".spent-body [role=status]")?.textContent).toBe("");
  vi.unstubAllGlobals();
});

it("says so when the list is full and starts inside the week", async () => {
  host.store().set("focus.digests", Array.from({ length: 200 }, (_, i) => ({ ...done("Spec", 1, 9), id: `${i}`, completedAt: new Date(2026, 5, 9, 9, 0, i).toISOString() })));
  await mount(); await press("Where your time went");
  expect(root.querySelector(".spent-body")?.textContent).toContain("Focus keeps your latest 200 blocks, so this starts on Tue, Jun 9 and may leave some out.");
});

it("a failed read says so, and can be tried again", async () => {
  host.store().set("focus.digests", [done("Spec", 25, 10)]);
  await mount();
  host.state.failKeys = /^focus\.digests$/;
  await press("Where your time went");
  expect(root.querySelector(".spent-body")?.textContent).toContain("could not be read");
  host.state.failKeys = undefined;
  await press("Try again");
  expect(rows()).toHaveLength(1);
});
