// @vitest-environment happy-dom
// What Stain kept, round one hundred and ninety-one: Undo for a row's Forget and for Forget all. Both forgets ask Mini's own
// record and the Agent with `undo: true`; a quiet Undo shows under the status line for 10 seconds (longer while it has the
// keyboard), and its press, with the lab on, puts back what went in Mini's own record and then the Agent's marks, once.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainKept } from "@mini/types";
import { api } from "../../api/client";
import { onStainForgot } from "../../state/stainKeptAsk";
import {
  KEPT_UNDO_MS, StainKeptSheet, keptBackAllSaid, keptBackSaid, keptGoneSaid, keptUndoIdOf, keptUndoLabOffSaid, keptUndoLabel,
} from "./StainKept";

const now = Date.now();
const entry = (over: Partial<StainKept>): StainKept => ({ id: "id", kind: "address", display: "tips@news.example", site: "news.example", seenAt: now - 60_000, overflowed: false, ...over });
const CARD = entry({ id: "a1", kind: "card", display: "••••", site: "cards.example" });
const AMOUNT = entry({ id: "b1", kind: "amount", display: "EUR 22.00", site: "harbour-ferries.example" });
const REFUNDS = entry({ id: "b2", kind: "address", display: "refunds@harbourferries-claims.example", site: "harbour-ferries.example" });
const ENTRIES: StainKept[] = [CARD, AMOUNT, REFUNDS];
const HOST_UNDO = "sto_0123456789abcdef0123456789abcdef";
const AGENT_UNDO = "stu_0123456789abcdef01234567";
const FORGET = "agent.stain.carried.forget.v1";
const RESTORE = "agent.stain.carried.restore.v1";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const said = () => document.querySelector("[data-stain-kept-said]")?.textContent;
const undoButton = () => document.querySelector<HTMLButtonElement>("button.stain-undo-kept");
const rowForget = (id: string) => [...document.querySelectorAll<HTMLButtonElement>("button.stain-forget")].find((b) => b.getAttribute("aria-label") === `Forget ${({ a1: "a card number from cards.example", b1: "EUR 22.00 from harbour-ferries.example", b2: "refunds@harbourferries-claims.example from harbour-ferries.example" } as Record<string, string>)[id]}`);
const forgets = () => [...document.querySelectorAll<HTMLButtonElement>("button.stain-forget")];
const button = (text: string, scope: ParentNode | null = document) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text);
const dialog = () => document.querySelector('[role="dialog"].mini-dialog');

/** A host and an Agent that keep everything for an Undo; `agent` answers each Agent call by its action. */
function mocks(opts: { restored?: number; agentRestore?: () => Promise<unknown> } = {}) {
  let entries = [...ENTRIES];
  const stainKept = vi.spyOn(api, "stainKept").mockImplementation(async () => ({ entries, more: 0 }));
  const forget = vi.spyOn(api, "forgetStainKept").mockImplementation(async (which) => {
    entries = which === "all" ? [] : entries.filter((e) => e.id !== which.id);
    return { forgotten: 1, undo: HOST_UNDO };
  });
  const restore = vi.spyOn(api, "restoreStainKept").mockImplementation(async () => {
    entries = [...ENTRIES];
    return { restored: opts.restored ?? 1 };
  });
  const invoke = vi.spyOn(api, "invoke").mockImplementation((async (req: { action: string }) => {
    if (req.action === FORGET) return { status: "ok", output: { forgot: 1, undo: AGENT_UNDO }, invocation: "i1" };
    if (req.action === RESTORE) return opts.agentRestore ? opts.agentRestore() : { status: "ok", output: { restored: 1 }, invocation: "i2" };
    return { status: "ok", output: {}, invocation: "i3" };
  }) as never);
  return { stainKept, forget, restore, invoke };
}
const open = async (labOn: () => Promise<boolean> = async () => true) => {
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn }), root));
  await flush();
};
const forgetAll = async () => {
  act(() => button("Forget all")?.click());
  await flush();
  act(() => button("Forget all", dialog())?.click());
  await flush();
};

it("names the Undo for what it brings back, a card by its kind, and takes only the host's own ids", () => {
  expect(keptUndoLabel(REFUNDS)).toBe("Undo: keep refunds@harbourferries-claims.example from harbour-ferries.example again");
  expect(keptUndoLabel(CARD)).toBe("Undo: keep a card number from cards.example again");
  expect(keptUndoLabel(entry({ kind: "routing", display: "••••••", site: "bank.example" }))).toBe("Undo: keep a routing number from bank.example again");
  expect(keptUndoLabel("all")).toBe("Undo: keep everything kept from web pages again");
  expect(keptBackSaid(AMOUNT, 3)).toBe("Kept EUR 22.00 from harbour-ferries.example again. Mini keeps 3.");
  expect(keptBackAllSaid(3)).toBe("Kept everything again. Mini keeps 3.");
  expect(keptGoneSaid(AMOUNT)).toBe("It can no longer be undone. It stays forgotten.");
  expect(keptGoneSaid("all")).toBe("It can no longer be undone. Everything stays forgotten.");
  expect(keptUndoIdOf({ forgotten: 1, undo: HOST_UNDO })).toBe(HOST_UNDO);
  for (const bad of [undefined, null, { forgotten: 1 }, { undo: AGENT_UNDO }, { undo: "sto_xyz" }, { undo: 3 }, { undo: `${HOST_UNDO}0` }]) expect(keptUndoIdOf(bad)).toBeUndefined();
});

it("a row's Forget offers Undo, and Undo puts the row back in Mini's record and the Agent's marks, once", async () => {
  const m = mocks();
  const heard = vi.fn();
  const stop = onStainForgot(heard);
  await open();
  act(() => rowForget("b1")?.click());
  await flush();
  expect(m.forget).toHaveBeenCalledWith({ id: "b1" });
  expect(m.invoke).toHaveBeenCalledWith({ action: FORGET, input: { value: "EUR 22.00", origin: "harbour-ferries.example", undo: true } });
  // The keyboard still goes to the next row's Forget, as before; the Undo is beside the status line, named.
  expect(document.activeElement).toBe(rowForget("b2"));
  expect(undoButton()?.getAttribute("aria-label")).toBe("Undo: keep EUR 22.00 from harbour-ferries.example again");
  expect(undoButton()?.textContent?.trim()).toBe("Undo");
  heard.mockClear();
  act(() => undoButton()?.click());
  await flush();
  expect(m.restore).toHaveBeenCalledTimes(1);
  expect(m.restore).toHaveBeenCalledWith(HOST_UNDO);
  expect(m.invoke).toHaveBeenCalledWith({ action: RESTORE, input: { undo: AGENT_UNDO } });
  expect(heard).toHaveBeenCalledTimes(1);
  expect(forgets()).toHaveLength(3);
  expect(said()).toBe("Kept EUR 22.00 from harbour-ferries.example again. Mini keeps 3.");
  expect(document.activeElement).toBe(rowForget("b1"));
  expect(undoButton()).toBeNull();
  stop();
});

it("Forget all offers Undo with the keyboard on it (round two hundred), and Undo brings every row back with the keyboard on the first", async () => {
  const m = mocks({ restored: 3 });
  await open();
  await forgetAll();
  expect(m.forget).toHaveBeenCalledWith("all");
  expect(m.invoke).toHaveBeenCalledWith({ action: FORGET, input: { all: true, undo: true } });
  expect(forgets()).toHaveLength(0);
  expect(said()).toBe("Forgot everything kept from web pages.");
  expect(document.activeElement).toBe(undoButton());
  expect(undoButton()?.getAttribute("aria-label")).toBe("Undo: keep everything kept from web pages again");
  act(() => undoButton()?.click());
  await flush();
  expect(m.restore).toHaveBeenCalledWith(HOST_UNDO);
  expect(m.invoke).toHaveBeenCalledWith({ action: RESTORE, input: { undo: AGENT_UNDO } });
  expect(forgets()).toHaveLength(3);
  expect(said()).toBe(keptBackAllSaid(3));
  expect(document.activeElement).toBe(forgets()[0]);
  // The confirm no longer says it can't be undone.
  act(() => button("Forget all")?.click());
  await flush();
  expect(dialog()?.textContent).toContain("You can undo it right after.");
  expect(dialog()?.textContent).not.toContain("can't be undone");
});

it("too late: says so, asks the Agent nothing and tells no one", async () => {
  const m = mocks({ restored: 0 });
  const heard = vi.fn();
  await open();
  act(() => rowForget("b2")?.click());
  await flush();
  const stop = onStainForgot(heard);
  act(() => undoButton()?.click());
  await flush();
  expect(said()).toBe(keptGoneSaid(REFUNDS));
  expect(m.invoke).not.toHaveBeenCalledWith(expect.objectContaining({ action: RESTORE }));
  expect(heard).not.toHaveBeenCalled();
  expect(undoButton()).toBeNull();
  expect(document.activeElement).toBe(forgets()[0]);
  stop();
});

it("with the lab off asks nothing and says so", async () => {
  const m = mocks();
  let on = true;
  await open(async () => on);
  act(() => rowForget("b2")?.click());
  await flush();
  on = false;
  act(() => undoButton()?.click());
  await flush();
  expect(m.restore).not.toHaveBeenCalled();
  expect(m.invoke).not.toHaveBeenCalledWith(expect.objectContaining({ action: RESTORE }));
  expect(said()).toBe(keptUndoLabOffSaid);
  expect(undoButton()).toBeNull();
});

it("a failure in Mini's record keeps Undo with the keyboard on it; an Agent that fails still lets the row come back", async () => {
  const m = mocks({ agentRestore: async () => { throw new Error("down"); } });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  m.restore.mockRejectedValueOnce(new Error("Storage is busy."));
  const heard = vi.fn();
  const stop = onStainForgot(heard);
  await open();
  act(() => rowForget("b2")?.click());
  await flush();
  heard.mockClear();
  act(() => undoButton()?.click());
  await flush();
  expect(document.querySelector(".mini-error, [role=alert]")?.textContent).toContain("It was not kept again.");
  expect(document.activeElement).toBe(undoButton());
  expect(heard).not.toHaveBeenCalled();
  act(() => undoButton()?.click());
  await flush();
  expect(m.invoke).toHaveBeenCalledWith({ action: RESTORE, input: { undo: AGENT_UNDO } });
  expect(said()).toBe(keptBackSaid(REFUNDS, 3));
  expect(heard).toHaveBeenCalledTimes(1);
  stop();
});

it("stays 10 seconds, longer while it has the keyboard, and never from under it", async () => {
  mocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    await open();
    act(() => rowForget("b2")?.click());
    await flush();
    act(() => undoButton()?.focus());
    act(() => { vi.advanceTimersByTime(KEPT_UNDO_MS + 1); });
    expect(document.activeElement).toBe(undoButton());
    act(() => document.querySelector<HTMLButtonElement>("button.stain-kept-close")?.focus());
    expect(undoButton()).toBeNull();
    act(() => rowForget("b1")?.click());
    await flush();
    expect(undoButton()).not.toBeNull();
    act(() => { vi.advanceTimersByTime(KEPT_UNDO_MS + 1); });
    expect(undoButton()).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it("offers no Undo when Mini's record kept nothing for one, and one Undo at a time with Forget this value", async () => {
  const m = mocks();
  m.forget.mockResolvedValueOnce({ forgotten: 1 });
  await open();
  act(() => rowForget("b2")?.click());
  await flush();
  expect(undoButton()).toBeNull();
  act(() => render(null, root));
  // From a press on a mark: Forget this value's Undo is replaced by a row's Undo, and the other way round.
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: "gone@harbour-ferries.example", origin: "harbour-ferries.example" } }), root));
  await flush();
  act(() => document.querySelector<HTMLButtonElement>("button.stain-forget-mark")?.click());
  await flush();
  expect(document.querySelector("button.stain-undo-mark")).not.toBeNull();
  act(() => rowForget("b1")?.click());
  await flush();
  expect(document.querySelector("button.stain-undo-mark")).toBeNull();
  expect(document.querySelectorAll("button.stain-undo-kept")).toHaveLength(1);
  act(() => render(null, root));
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: "gone@harbour-ferries.example", origin: "harbour-ferries.example" } }), root));
  await flush();
  act(() => rowForget("b2")?.click());
  await flush();
  expect(undoButton()).not.toBeNull();
  act(() => document.querySelector<HTMLButtonElement>("button.stain-forget-mark")?.click());
  await flush();
  expect(undoButton()).toBeNull();
  expect(document.querySelectorAll("button.stain-undo-mark")).toHaveLength(1);
});

// Round one hundred and ninety-seven: in the sheet a press on a mark opened, the Undo of the forget that took Forget this value
// away offers it again, in the same spot and with the same name, once the pressed value is back.
const markButton = () => document.querySelector<HTMLButtonElement>("button.stain-forget-mark");
const openPressed = async (value: string, labOn: () => Promise<boolean> = async () => true) => {
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn, focus: { value, origin: "harbour-ferries.example" } }), root));
  await flush();
};

it("Undo of the pressed value's row offers Forget this value again, and it still forgets only that value's marks", async () => {
  const m = mocks();
  await openPressed(REFUNDS.display ?? "");
  expect(markButton()).not.toBeNull();
  act(() => rowForget("b2")?.click());
  await flush();
  expect(markButton()).toBeNull();
  act(() => undoButton()?.click());
  await flush();
  expect(said()).toBe(keptBackSaid(REFUNDS, 3));
  expect(document.querySelectorAll("button.stain-forget-mark")).toHaveLength(1);
  expect(markButton()?.getAttribute("aria-label")).toBe("Forget this value from harbour-ferries.example in notes and files");
  expect(markButton()?.textContent?.trim()).toBe("Forget this value");
  // The keyboard goes to the row's Forget, as before; the row is the pressed one again.
  expect(document.activeElement).toBe(rowForget("b2"));
  expect(document.querySelector('[data-stain-row="b2"]')).not.toBeNull();
  m.invoke.mockClear();
  m.forget.mockClear();
  act(() => markButton()?.click());
  await flush();
  expect(m.invoke).toHaveBeenCalledWith({ action: FORGET, input: { value: REFUNDS.display, origin: "harbour-ferries.example", undo: true } });
  expect(m.forget).not.toHaveBeenCalled();
  expect(said()).toBe("Forgot this value from harbour-ferries.example in notes and files. The list still keeps what the Agent read.");
});

it("Undo of Forget all offers Forget this value again for a listed and for an unlisted pressed value", async () => {
  mocks({ restored: 3 });
  await openPressed(REFUNDS.display ?? "");
  await forgetAll();
  expect(markButton()).toBeNull();
  act(() => undoButton()?.click());
  await flush();
  expect(said()).toBe(keptBackAllSaid(3));
  expect(markButton()).not.toBeNull();
  expect(document.activeElement).toBe(forgets()[0]);
  act(() => render(null, root));
  const m = mocks({ restored: 3 });
  await openPressed("gone@harbour-ferries.example");
  await forgetAll();
  expect(markButton()).toBeNull();
  act(() => undoButton()?.click());
  await flush();
  expect(markButton()).not.toBeNull();
  m.invoke.mockClear();
  act(() => markButton()?.click());
  await flush();
  expect(m.invoke).toHaveBeenCalledWith({ action: FORGET, input: { value: "gone@harbour-ferries.example", origin: "harbour-ferries.example", undo: true } });
  expect(said()).toBe("Forgot this value from harbour-ferries.example in notes and files.");
});

it("offers Forget this value again only when that forget took it away and Undo brought the value back", async () => {
  // Another row's Forget leaves it as it was: one, before and after Undo.
  let m = mocks();
  await openPressed(REFUNDS.display ?? "");
  act(() => rowForget("b1")?.click());
  await flush();
  expect(markButton()).not.toBeNull();
  act(() => undoButton()?.click());
  await flush();
  expect(document.querySelectorAll("button.stain-forget-mark")).toHaveLength(1);
  act(() => render(null, root));
  // Too late.
  m = mocks({ restored: 0 });
  await openPressed(REFUNDS.display ?? "");
  act(() => rowForget("b2")?.click());
  await flush();
  act(() => undoButton()?.click());
  await flush();
  expect(said()).toBe(keptGoneSaid(REFUNDS));
  expect(markButton()).toBeNull();
  act(() => render(null, root));
  // The lab off.
  m = mocks();
  let on = true;
  await openPressed(REFUNDS.display ?? "", async () => on);
  act(() => rowForget("b2")?.click());
  await flush();
  on = false;
  act(() => undoButton()?.click());
  await flush();
  expect(said()).toBe(keptUndoLabOffSaid);
  expect(markButton()).toBeNull();
  act(() => render(null, root));
  // A failure keeps Undo and offers nothing yet.
  m = mocks();
  m.restore.mockRejectedValueOnce(new Error("Storage is busy."));
  await openPressed(REFUNDS.display ?? "");
  act(() => rowForget("b2")?.click());
  await flush();
  act(() => undoButton()?.click());
  await flush();
  expect(undoButton()).not.toBeNull();
  expect(markButton()).toBeNull();
  act(() => render(null, root));
  // The list could not be read again, so the row is not shown back: nothing offered for a listed value.
  m = mocks();
  await openPressed(REFUNDS.display ?? "");
  act(() => rowForget("b2")?.click());
  await flush();
  m.stainKept.mockRejectedValueOnce(new Error("down"));
  act(() => undoButton()?.click());
  await flush();
  expect(said()).toBe(keptBackSaid(REFUNDS, 2));
  expect(markButton()).toBeNull();
  act(() => render(null, root));
  // Forget this value had already gone (its own Undo showing) before the row's Forget: Undo offers nothing new.
  m = mocks();
  await openPressed(REFUNDS.display ?? "");
  act(() => markButton()?.click());
  await flush();
  expect(document.querySelector("button.stain-undo-mark")).not.toBeNull();
  act(() => rowForget("b2")?.click());
  await flush();
  act(() => undoButton()?.click());
  await flush();
  expect(said()).toBe(keptBackSaid(REFUNDS, 3));
  expect(markButton()).toBeNull();
  expect(document.querySelector("button.stain-undo-mark")).toBeNull();
});
