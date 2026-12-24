// @vitest-environment happy-dom
// Living seams, quote the selection: the Lasso card lists "Quote into Notes on the right" for a pane across a seam only
// with the lab on, and only its press sends the quote.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})) } };
});
vi.mock("../state/store", async (orig) => {
  const real = await orig<typeof import("../state/store")>();
  return { ...real, appById: signal(new Map([["dev.mini.notes", { manifest: { name: "Notes" } }], ["dev.mini.browser", { manifest: { name: "Browser" } }]])) };
});
const frames = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../state/seamQuote", async (orig) => {
  const real = await orig<typeof import("../state/seamQuote")>();
  return { ...real, runQuote: (t: Parameters<typeof real.runQuote>[0]) => real.runQuote(t, { call: frames.call, toast: () => {} }) };
});

import { intentAsk } from "./IntentChooser";
import { Lasso } from "./Lasso";
import { labSeams, resetLabsForTest } from "../state/labs";
import { closeLasso, lassoPrefs, lassoRun, lassoSelection, openLassoWith, setLassoSelection } from "../state/lasso";
import { DEFAULT_PREFS } from "../state/lassoActions";
import { publishSeamLayout } from "../state/seamQuote";
import { clearSeams, seamLog } from "../state/seamsSession";

const B = "dev.mini.browser", N = "dev.mini.notes";
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  resetLabsForTest();
  lassoPrefs.value = DEFAULT_PREFS;
  frames.call.mockReset();
});
afterEach(() => { act(() => render(null, root)); root.remove(); closeLasso(); clearSeams(); resetLabsForTest(); publishSeamLayout(null); });

const open = () => {
  publishSeamLayout({ slots: [{ id: "b", appId: B }, { id: "n", appId: N }], dock: null, above: [] });
  act(() => openLassoWith({ app: B, appName: "Browser", kind: "text", text: "roasted within 48 hours", rect: { x: 0, y: 0, w: 10, h: 10 }, title: "Tideline Coffee", item: "b" }));
  act(() => render(h(Lasso, {}), root));
};
const quoteRow = () => [...document.querySelectorAll<HTMLElement>("[data-quote]")];

it("keeps browser text selected without a panel until an explicit action on the same text", () => {
  vi.useFakeTimers();
  try {
    const selection = { app: B, appName: "Browser", kind: "text" as const, text: "selected words", rect: { x: 0, y: 0, w: 10, h: 10 } };
    act(() => setLassoSelection(selection));
    act(() => render(h(Lasso, {}), root));
    act(() => { vi.advanceTimersByTime(500); });
    expect(document.querySelector(".ls")).toBeNull();
    expect(lassoSelection.value).toEqual(selection);
    act(() => openLassoWith(selection));
    expect(document.querySelector(".ls")).not.toBeNull();
    act(() => setLassoSelection({ ...selection, text: "new selection" }));
    expect(document.querySelector(".ls")).toBeNull();
    act(() => setLassoSelection({ ...selection, app: N, appName: "Notes" }));
    act(() => { vi.advanceTimersByTime(500); });
    expect(document.querySelector(".ls")).not.toBeNull();
  } finally { vi.useRealTimers(); }
});

it("names the panel and its settings button in plain words, not the codename", () => {
  open();
  expect(document.querySelector('[role="dialog"][aria-label="Shortcuts for your selection"]')).not.toBeNull();
  expect(document.querySelector('.ls [aria-label="Selection shortcuts settings"]')).not.toBeNull();
  expect(document.querySelector('[aria-label*="Lasso"]')).toBeNull();
});

it("offers no quote with the lab off", () => {
  open();
  expect(document.querySelector(".ls")).not.toBeNull();
  expect(quoteRow()).toHaveLength(0);
});

it("offers the pane across the seam with the lab on, and quotes only on the press", async () => {
  labSeams.value = true;
  open();
  const rows = quoteRow();
  expect(rows).toHaveLength(1);
  expect(rows[0]?.textContent).toContain("Quote into Notes on the right");
  expect(frames.call).not.toHaveBeenCalled();
  frames.call.mockResolvedValue({ output: { ok: true, landing: "nq.1" } });
  await act(async () => { rows[0]?.click(); await Promise.resolve(); });
  expect(frames.call).toHaveBeenCalledTimes(1);
  expect(frames.call).toHaveBeenCalledWith("n", N, "seam.quote", { text: "roasted within 48 hours", title: "Tideline Coffee", from: "Browser" });
  expect(seamLog.value[0]).toMatchObject({ kind: "quote", content: "text", landing: "nq.1" });
});

it("goes when an app asks where to send the same words, and one that asked itself waits out of sight", () => {
  const card = () => document.querySelector(".ls");
  const ask = (on: boolean) => act(() => { intentAsk.value = on ? { intent: "share.text", data: {}, from: "Browser", handlers: [], noun: "text", done: () => {} } as never : null; });
  open();
  expect(card()).not.toBeNull();
  ask(true);
  expect(card()).toBeNull();
  ask(false);
  expect(card()).toBeNull();
  open();
  act(() => { lassoRun.value = { status: "running", label: "Save to Notes" }; });
  ask(true);
  expect(card()).toBeNull();
  ask(false);
  expect(card()).not.toBeNull();
});
