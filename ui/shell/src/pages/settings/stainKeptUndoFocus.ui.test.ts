// @vitest-environment happy-dom
// What Stain kept, round two hundred: a forget that leaves no row (Forget all, or the last row's Forget) moves the keyboard to
// the Undo it offers, not to the sheet's Close, so one more Enter cannot close the sheet and lose the Undo. With no Undo
// offered it goes to Close, as before; with rows left it still goes to the next row's Forget, so a run of Forgets works.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainKept } from "@mini/types";
import { api } from "../../api/client";
import { KEPT_UNDO_MS, StainKeptSheet, keptBackSaid, keptUndoLabel } from "./StainKept";

const now = Date.now();
const entry = (over: Partial<StainKept>): StainKept => ({ id: "id", kind: "address", display: "tips@news.example", site: "news.example", seenAt: now - 60_000, overflowed: false, ...over });
const CARD = entry({ id: "a1", kind: "card", display: "••••", site: "cards.example" });
const REFUNDS = entry({ id: "b2", kind: "address", display: "refunds@harbourferries-claims.example", site: "harbour-ferries.example" });
const HOST_UNDO = "sto_0123456789abcdef0123456789abcdef";
const AGENT_UNDO = "stu_0123456789abcdef01234567";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });

const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const said = () => document.querySelector("[data-stain-kept-said]")?.textContent;
const undoButton = () => document.querySelector<HTMLButtonElement>("button.stain-undo-kept");
const closeButton = () => document.querySelector<HTMLButtonElement>("button.stain-kept-close");
const forgets = () => [...document.querySelectorAll<HTMLButtonElement>("button.stain-forget")];
const button = (text: string, scope: ParentNode | null = document) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text);
const dialog = () => document.querySelector('[role="dialog"].mini-dialog');

/** A host that keeps `start` and, unless `noUndo`, answers each forget with an Undo id; an Agent that keeps one too. */
function mocks(start: StainKept[], opts: { noUndo?: boolean } = {}) {
  let entries = [...start];
  vi.spyOn(api, "stainKept").mockImplementation(async () => ({ entries, more: 0 }));
  const forget = vi.spyOn(api, "forgetStainKept").mockImplementation(async (which) => {
    entries = which === "all" ? [] : entries.filter((e) => e.id !== which.id);
    return opts.noUndo ? { forgotten: 1 } : { forgotten: 1, undo: HOST_UNDO };
  });
  const restore = vi.spyOn(api, "restoreStainKept").mockImplementation(async () => {
    entries = [...start];
    return { restored: start.length };
  });
  vi.spyOn(api, "invoke").mockImplementation((async (req: { action: string }) =>
    req.action === "agent.stain.carried.forget.v1" ? { status: "ok", output: { forgot: 1, undo: AGENT_UNDO }, invocation: "i1" } : { status: "ok", output: { restored: 1 }, invocation: "i2" }) as never);
  return { forget, restore };
}
const open = async () => {
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true }), root));
  await flush();
};
const forgetAll = async () => {
  act(() => button("Forget all")?.click());
  await flush();
  act(() => button("Forget all", dialog())?.click());
  await flush();
};
const pressForget = async (b: HTMLButtonElement | undefined) => {
  act(() => { b?.focus(); b?.click(); });
  await flush();
};

it("the last row's Forget moves the keyboard to Undo, and Undo brings the row back with the keyboard on its Forget", async () => {
  const m = mocks([REFUNDS]);
  await open();
  await pressForget(forgets()[0]);
  expect(m.forget).toHaveBeenCalledWith({ id: "b2" });
  expect(forgets()).toHaveLength(0);
  // The status line is as before; the keyboard is on the Undo, which names what it brings back.
  expect(said()).toBe("Forgot refunds@harbourferries-claims.example from harbour-ferries.example. Mini keeps nothing from web pages now.");
  expect(document.activeElement).toBe(undoButton());
  expect(undoButton()?.getAttribute("aria-label")).toBe(keptUndoLabel(REFUNDS));
  act(() => undoButton()?.click());
  await flush();
  expect(m.restore).toHaveBeenCalledTimes(1);
  expect(forgets()).toHaveLength(1);
  expect(said()).toBe(keptBackSaid(REFUNDS, 1));
  expect(document.activeElement).toBe(forgets()[0]);
});

it("with rows left the keyboard still goes to the next row's Forget, then to Undo once the last row goes", async () => {
  mocks([CARD, REFUNDS]);
  await open();
  await pressForget(forgets()[0]);
  expect(forgets()).toHaveLength(1);
  expect(document.activeElement).toBe(forgets()[0]);
  expect(undoButton()).not.toBeNull();
  await pressForget(forgets()[0]);
  expect(forgets()).toHaveLength(0);
  expect(document.activeElement).toBe(undoButton());
  expect(undoButton()?.getAttribute("aria-label")).toBe(keptUndoLabel(REFUNDS));
});

it("a card number's Undo takes the keyboard named by its kind, never its digits", async () => {
  mocks([CARD]);
  await open();
  await pressForget(forgets()[0]);
  expect(document.activeElement).toBe(undoButton());
  expect(undoButton()?.getAttribute("aria-label")).toBe("Undo: keep a card number from cards.example again");
  expect(said()).toBe("Forgot a card number from cards.example. Mini keeps nothing from web pages now.");
  expect(document.body.textContent).not.toMatch(/\d{4}/);
});

it("Forget all moves the keyboard to its Undo, which stays past 10 seconds while it has the keyboard and goes once it leaves", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  mocks([CARD, REFUNDS]);
  await open();
  await forgetAll();
  expect(said()).toBe("Forgot everything kept from web pages.");
  expect(document.activeElement).toBe(undoButton());
  expect(undoButton()?.getAttribute("aria-label")).toBe("Undo: keep everything kept from web pages again");
  act(() => { vi.advanceTimersByTime(KEPT_UNDO_MS + 1); });
  expect(document.activeElement).toBe(undoButton());
  act(() => closeButton()?.focus());
  expect(undoButton()).toBeNull();
});

it("with no Undo offered, the last row's Forget and Forget all move the keyboard to Close, as before", async () => {
  mocks([REFUNDS], { noUndo: true });
  await open();
  await pressForget(forgets()[0]);
  expect(undoButton()).toBeNull();
  expect(document.activeElement).toBe(closeButton());
  act(() => render(null, root));
  mocks([CARD, REFUNDS], { noUndo: true });
  await open();
  await forgetAll();
  expect(undoButton()).toBeNull();
  expect(document.activeElement).toBe(closeButton());
});

it("a forget that fails keeps the row and the keyboard on its Forget, and offers no Undo", async () => {
  const m = mocks([REFUNDS]);
  m.forget.mockRejectedValueOnce(new Error("busy"));
  await open();
  await pressForget(forgets()[0]);
  expect(forgets()).toHaveLength(1);
  expect(undoButton()).toBeNull();
  expect(document.activeElement).toBe(forgets()[0]);
});
