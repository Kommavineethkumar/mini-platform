// @vitest-environment happy-dom
// Pins as places, giving a place back (design hub sidebar.html#gravity: Gravity's new steps "have Undo where it forgets or
// moves something"). Unpinning a place, from Places or the row's menu, and "Pin this page instead" used to forget the place
// and its spot for good. The Browser now keeps what it gave up a minute and answers `undo: "undoPlace"`
// (apps/browser/src/core/place.given.test.ts); the shell offers Undo, and only the person's press sends it back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { SbEntry } from "../../state/sidebarModel";
import { must } from "../../testSupport";

const state = vi.hoisted(() => ({
  entries: null as unknown as { value: SbEntry[] }, folded: null as unknown as { value: ReadonlySet<string> },
  toasts: [] as { text: string; o: { action?: string; onAction?: () => void; undo?: boolean; ttl?: number } }[],
  answer: { ok: true, undo: "undoPlace" } as unknown,
}));
vi.mock("../../state/sidebar", async () => {
  const { signal: sig } = await import("@preact/signals");
  state.entries = sig<SbEntry[]>([]);
  state.folded = sig<ReadonlySet<string>>(new Set(["open:places"]));
  return {
    sidebarLayoutEntries: state.entries, folded: state.folded, now: sig(1_000_000), appName: (a: string) => a,
    toggleFold: (k: string) => { const s = new Set(state.folded.value); if (s.has(k)) s.delete(k); else s.add(k); state.folded.value = s; },
  };
});
vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async (_e: unknown, _c: string, x?: { action?: string }) => (x?.action === "undoPlace" ? { ok: true } : state.answer)) }));
vi.mock("../../state/store", async (orig) => ({
  ...(await orig<typeof import("../../state/store")>()),
  toast: vi.fn((text: string, o = {}) => { state.toasts.push({ text, o }); return state.toasts.length; }),
}));

import { labGravity } from "../../state/labSignals";
import { clearLabUse, quietDays } from "../../state/labUse";
import { sidebarCommand } from "./commands";
import { PlacesSection } from "./Places";
import { offerPlaceUndo, placeUndoOf, runRowAction } from "./placeUndo";

const bulk = (extra: Partial<SbEntry> = {}): SbEntry => ({
  appId: "browser", id: "a", kind: "tab", title: "Bulk API", url: "https://docs.example/bulk", pinned: true,
  actions: [{ id: "place", label: "Back to where you were" }, { id: "spot", label: "Remember this spot" }, { id: "unpin", label: "Unpin tab" }],
  ...extra,
});
const away = (): SbEntry => bulk({
  title: "Bulk API errors", url: "https://docs.example/bulk/errors",
  actions: [{ id: "home", label: "Back to Bulk API" }, { id: "unpin", label: "Unpin tab" }, { id: "rehome", label: "Pin this page instead" }],
});
const flush = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
const actionsSent = () => vi.mocked(sidebarCommand).mock.calls.map((c) => (c[2] as { action?: string } | undefined)?.action);

beforeEach(() => {
  vi.mocked(sidebarCommand).mockClear(); labGravity.value = true; state.toasts.length = 0; clearLabUse();
  state.answer = { ok: true, undo: "undoPlace" };
});

describe("reading an app's answer", () => {
  it("takes only undoPlace, so an answer can't name another action for the Undo button", () => {
    expect(placeUndoOf({ ok: true, undo: "undoPlace" })).toBe("undoPlace");
    expect([{ ok: true }, { undo: "close" }, { undo: "unpin" }, null, "undoPlace", ["undoPlace"]].map(placeUndoOf)).toEqual([null, null, null, null, null, null]);
  });

  it("offers nothing with Gravity off, for another action, for a private row, or when the app kept nothing", () => {
    labGravity.value = false;
    expect(offerPlaceUndo(bulk(), "unpin", state.answer)).toBe(false);
    labGravity.value = true;
    expect(offerPlaceUndo(bulk(), "close", state.answer)).toBe(false);
    expect(offerPlaceUndo(bulk({ private: true }), "unpin", state.answer)).toBe(false);
    expect(offerPlaceUndo(bulk(), "unpin", { ok: true })).toBe(false);
    expect(state.toasts).toEqual([]);
  });
});

describe("unpinning from the row's menu", () => {
  it("says the place ended, and Undo sends undoPlace only on the press", async () => {
    await runRowAction(bulk(), "unpin");
    expect(actionsSent()).toEqual(["unpin"]);
    const t = must(state.toasts[0]);
    expect(t.text).toBe("“Bulk API” is no longer a place. The tab stays open.");
    expect(t.o.action).toBe("Undo");
    expect(t.o.undo).toBe(true);
    t.o.onAction?.();
    await flush();
    expect(actionsSent()).toEqual(["unpin", "undoPlace"]);
  });

  it("Undo sends nothing once Gravity was switched off after the toast came up", async () => {
    await runRowAction(bulk(), "unpin");
    labGravity.value = false;
    must(state.toasts[0]).o.onAction?.();
    await flush();
    expect(actionsSent()).toEqual(["unpin"]);
  });

  it("names the place it swapped away from for Pin this page instead", async () => {
    await runRowAction(away(), "rehome");
    expect(must(state.toasts[0]).text).toBe("This page is the place now, not “Bulk API”.");
  });

  it("an older app that answers no undo gets no toast, and other menu actions none either", async () => {
    state.answer = { ok: true };
    await runRowAction(bulk(), "unpin");
    state.answer = { ok: true, undo: "undoPlace" };
    await runRowAction(bulk(), "spot");
    expect(state.toasts).toEqual([]);
  });
});

describe("removing a place in the Places section", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); state.entries.value = [bulk()]; });
  afterEach(() => { render(null, root); root.remove(); });

  it("unpins it with Undo that pins it again with its place", async () => {
    act(() => { render(h(PlacesSection, {}), root); });
    const x = must(root.querySelector<HTMLButtonElement>('[aria-label="Remove Bulk API from places"]'));
    await act(async () => { x.click(); await flush(); });
    expect(actionsSent()).toEqual(["unpin"]);
    const t = must(state.toasts[0]);
    expect(t.text).toBe("“Bulk API” is no longer a place. The tab stays open.");
    t.o.onAction?.();
    await flush();
    expect(actionsSent()).toEqual(["unpin", "undoPlace"]);
  });

  it("a pinned note whose app answers no undo is removed as before, with no toast", async () => {
    state.answer = { ok: true };
    state.entries.value = [{ appId: "notes", id: "n1", kind: "item", title: "Queue notes", actions: [{ id: "place", label: "Back to where you were" }, { id: "unpin", label: "Unpin" }] }];
    act(() => { render(h(PlacesSection, {}), root); });
    const x = must(root.querySelector<HTMLButtonElement>('[aria-label="Remove Queue notes from places"]'));
    await act(async () => { x.click(); await flush(); });
    expect(actionsSent()).toEqual(["unpin"]);
    expect(state.toasts).toEqual([]);
  });
});

describe("use of Gravity (labUse)", () => {
  // A mark exists only if recordLabUse ran: with one, 60 days on the day counts quiet; without, quietDays is null.
  const used = () => quietDays("gravity", true, Date.now() + 60 * 86_400_000) === 60;
  it("a place action that the app answered counts as use", async () => {
    await runRowAction(bulk(), "unpin");
    expect(used()).toBe(true);
    clearLabUse();
    await runRowAction(away(), "rehome");
    expect(used()).toBe(true);
  });
  it("an unrelated row action (close, rename, move) does not count", async () => {
    for (const a of ["close", "rename", "move"]) await runRowAction(bulk(), a);
    expect(used()).toBe(false);
  });
  it("unpin on a pinned tab that keeps no place (the Browser's plain row menu) does not count", async () => {
    const plain = bulk({ actions: [{ id: "unpin", label: "Unpin tab" }] });
    await runRowAction(plain, "unpin");
    expect(used()).toBe(false);
  });
});
