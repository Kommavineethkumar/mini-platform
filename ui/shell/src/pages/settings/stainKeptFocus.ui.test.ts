// @vitest-environment happy-dom
// What Stain kept, opened by a press on a mark in a Notes or Editor Preview (round eighty): the sheet is focused on that
// value's row (scrolled to, highlighted, the keyboard on the row and not its Forget), says so plainly when the value is not
// in the list, and a Forget that went through is heard by the relay. The press itself forgets nothing.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { StainKept } from "@mini/types";
import { api } from "../../api/client";
import { askStainKept, closeStainKept, onStainForgot, stainKeptAsk } from "../../state/stainKeptAsk";
import { MARK_UNDO_MS, StainKeptAskSheet, StainKeptSheet, keptRowFor, markBackSaid, markForgotSaid, markGoneSaid, markLabOffSaid, markUndoLabOffSaid, markValueOf, notKeptSaid } from "./StainKept";

const now = Date.now();
const entry = (over: Partial<StainKept>): StainKept => ({ id: "id", kind: "address", display: "tips@news.example", site: "news.example", seenAt: now - 60_000, overflowed: false, ...over });
const ENTRIES: StainKept[] = [
  entry({ id: "a1", kind: "card", display: "••••", site: "harbourferries.example" }),
  entry({ id: "b1", kind: "amount", display: "EUR 22.00", site: "harbourferries.example" }),
  entry({ id: "b2", kind: "address", display: "Pay@HarbourFerries.example", site: "harbourferries.example" }),
  entry({ id: "b3", kind: "address", display: null, site: "harbourferries.example", overflowed: true }),
  entry({ id: "c1", kind: "address", display: "pay@harbourferries.example", site: "elsewhere.example" }),
];

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { closeStainKept(); render(null, root); }); root.remove(); vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const said = () => document.querySelector("[data-stain-kept-said]")?.textContent;

it("finds a mark's row by its site and shown value, case-blind, never a masked card or an overflow", () => {
  expect(keptRowFor(ENTRIES, { value: "pay@harbourferries.example", origin: "harbourferries.example" })?.id).toBe("b2");
  expect(keptRowFor(ENTRIES, { value: "pay@harbourferries.example", origin: "elsewhere.example" })?.id).toBe("c1");
  expect(keptRowFor(ENTRIES, { value: "EUR 22.00", origin: "harbourferries.example" })?.id).toBe("b1");
  expect(keptRowFor(ENTRIES, { value: "••••", origin: "harbourferries.example" })).toBeUndefined();
  expect(keptRowFor(ENTRIES, { value: "other@harbourferries.example", origin: "harbourferries.example" })).toBeUndefined();
  expect(keptRowFor(ENTRIES, { value: "pay@harbourferries.example", origin: "third.example" })).toBeUndefined();
});

it("scrolls to the pressed value's row, highlights it and gives it the keyboard, not its Forget", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  const forget = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
  const scrolled = vi.fn();
  const proto = HTMLElement.prototype as { scrollIntoView?: unknown };
  const had = proto.scrollIntoView;
  proto.scrollIntoView = scrolled;
  try {
    act(() => render(h(StainKeptSheet, { onClose: () => {}, focus: { value: "pay@harbourferries.example", origin: "harbourferries.example" } }), root));
    await flush();
  } finally {
    proto.scrollIntoView = had;
  }
  const rows = [...document.querySelectorAll("[data-stain-row]")];
  expect(rows.map((r) => r.getAttribute("data-stain-row"))).toEqual(["b2"]);
  const row = rows[0] as HTMLElement;
  expect(row.getAttribute("aria-current")).toBe("true");
  expect(row.textContent).toContain("Pay@HarbourFerries.example");
  expect((row.querySelector(".pg-row") as HTMLElement).style.background).toBe("var(--sel)");
  expect(document.activeElement).toBe(row);
  expect(scrolled).toHaveBeenCalledTimes(1);
  // Opening and focusing forget nothing.
  expect(forget).not.toHaveBeenCalled();
  expect(said()).toBe("");
});

it("says plainly when the pressed value is not in the list, and highlights nothing", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  act(() => render(h(StainKeptSheet, { onClose: () => {}, focus: { value: "gone@harbourferries.example", origin: "harbourferries.example" } }), root));
  await flush();
  expect(document.querySelector("[data-stain-row]")).toBeNull();
  expect(said()).toBe(notKeptSaid("harbourferries.example"));
  expect(said()).toBe("This value from harbourferries.example is not in the list now. Mini keeps what the Agent read on web pages for a day.");
  // Round ninety-two: a value that is in the list also has the one quiet Forget this value, beside its row's Forget.
  act(() => render(null, root));
  act(() => render(h(StainKeptSheet, { onClose: () => {}, focus: { value: "EUR 22.00", origin: "harbourferries.example" } }), root));
  await flush();
  expect(document.querySelectorAll("button.stain-forget-mark")).toHaveLength(1);
  // Opened from Settings (no press), there is none.
  act(() => render(null, root));
  act(() => render(h(StainKeptSheet, { onClose: () => {} }), root));
  await flush();
  expect(document.querySelector("button.stain-forget-mark")).toBeNull();
});

it("a Forget that went through is heard (the relay asks again), a failed one is not", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { forgot: 1 }, invocation: "i1" });
  const forget = vi.spyOn(api, "forgetStainKept").mockRejectedValueOnce(new Error("down")).mockResolvedValue({ forgotten: 1 });
  const heard = vi.fn();
  const stop = onStainForgot(heard);
  act(() => render(h(StainKeptSheet, { onClose: () => {}, focus: { value: "pay@harbourferries.example", origin: "harbourferries.example" } }), root));
  await flush();
  const forgetRow = () => document.querySelector<HTMLButtonElement>('[data-stain-row="b2"] button.stain-forget');
  act(() => forgetRow()?.click());
  await flush();
  expect(heard).not.toHaveBeenCalled();
  act(() => forgetRow()?.click());
  await flush();
  expect(forget).toHaveBeenLastCalledWith({ id: "b2" });
  expect(heard).toHaveBeenCalledTimes(1);
  // The Agent was asked to forget the pressed mark's own value for its site (once, after the sheet's forget went through).
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith({ action: "agent.stain.carried.forget.v1", input: { value: "pay@harbourferries.example", origin: "harbourferries.example", undo: true } });
  stop();
});

it("a Forget whose Agent ask fails still stands, says nothing more, and is still heard", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  for (const fail of [() => Promise.reject(new Error("down")), () => Promise.resolve({ status: "denied" as const, error: { code: "forbidden", message: "no" }, invocation: "i1" })]) {
    const invoke = vi.spyOn(api, "invoke").mockImplementation(fail as never);
    const heard = vi.fn();
    const stop = onStainForgot(heard);
    act(() => render(h(StainKeptSheet, { onClose: () => {}, focus: { value: "EUR 22.00", origin: "harbourferries.example" } }), root));
    await flush();
    act(() => document.querySelector<HTMLButtonElement>('[data-stain-row="b1"] button.stain-forget')?.click());
    await flush();
    expect(invoke).toHaveBeenCalledWith({ action: "agent.stain.carried.forget.v1", input: { value: "EUR 22.00", origin: "harbourferries.example", undo: true } });
    expect(document.querySelector('[data-stain-row="b1"]')).toBeNull();
    expect(said()).toMatch(/^Forgot /);
    expect(document.querySelector(".mini-error, [role=alert]")).toBeNull();
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    act(() => render(null, root));
  }
});

// Round eighty-one: Forget all, once the sheet's own forget went through, asks the Agent to forget every value it kept for
// this workspace; its failure says nothing and undoes nothing, and the relay hears it either way. A failed Forget all asks
// nothing and is not heard.
it("Forget all asks the Agent for all after the sheet forgot, silent on failure, heard either way", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  const forgetKept = vi.spyOn(api, "forgetStainKept").mockRejectedValueOnce(new Error("down")).mockResolvedValue({ forgotten: 5 });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const confirmAll = async () => {
    act(() => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === "Forget all")?.click());
    await flush();
    const dialog = document.querySelector('[role="dialog"].mini-dialog');
    act(() => [...(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === "Forget all")?.click());
    await flush();
  };
  const ok = () => Promise.resolve({ status: "ok" as const, output: { forgot: 3 }, invocation: "i1" });
  const outcomes = [ok, () => Promise.reject(new Error("down")), () => Promise.resolve({ status: "denied" as const, error: { code: "forbidden", message: "no" }, invocation: "i1" })];
  let first = true;
  for (const answer of outcomes) {
    const invoke = vi.spyOn(api, "invoke").mockImplementation(answer as never);
    const heard = vi.fn();
    const stop = onStainForgot(heard);
    act(() => render(h(StainKeptSheet, { onClose: () => {} }), root));
    await flush();
    if (first) {
      // The sheet's own forget fails: the Agent is not asked, and nothing is heard.
      first = false;
      await confirmAll();
      expect(invoke).not.toHaveBeenCalled();
      expect(heard).not.toHaveBeenCalled();
      expect(document.body.textContent).toContain("Nothing was forgotten.");
      act(() => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"].mini-dialog button')].find((b) => b.textContent?.trim() === "Cancel")?.click());
      await flush();
    }
    await confirmAll();
    expect(forgetKept).toHaveBeenLastCalledWith("all");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith({ action: "agent.stain.carried.forget.v1", input: { all: true, undo: true } });
    expect(said()).toBe("Forgot everything kept from web pages.");
    expect(document.querySelector(".mini-error, [role=alert]")).toBeNull();
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    act(() => render(null, root));
  }
});

it("asks the Agent with a row's shown value, never a masked card's or an overflow's", () => {
  const [card, amount, addr, overflow] = ENTRIES;
  if (!card || !amount || !addr || !overflow) throw new Error("entries");
  expect(markValueOf(addr, { value: "pay@harbourferries.example", origin: "harbourferries.example" }, "b2")).toBe("pay@harbourferries.example");
  expect(markValueOf(addr, undefined, undefined)).toBe("Pay@HarbourFerries.example");
  expect(markValueOf(amount, { value: "pay@harbourferries.example", origin: "harbourferries.example" }, "b2")).toBe("EUR 22.00");
  expect(markValueOf(card, undefined, undefined)).toBeUndefined();
  expect(markValueOf(overflow, undefined, undefined)).toBeUndefined();
});

it("a marked value not in the list gets one Forget this value, which asks only the Agent and is heard", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  const forgetKept = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
  const invoke = vi.spyOn(api, "invoke").mockResolvedValueOnce({ status: "denied", error: { code: "internal", message: "Storage is busy." }, invocation: "i0" } as never).mockResolvedValue({ status: "ok", output: { forgot: 2 }, invocation: "i1" });
  const heard = vi.fn();
  const stop = onStainForgot(heard);
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: "gone@harbourferries.example", origin: "harbourferries.example" } }), root));
  await flush();
  const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button.stain-forget-mark")];
  expect(buttons().map((b) => [b.textContent, b.getAttribute("aria-label")])).toEqual([["Forget this value", "Forget this value from harbourferries.example in notes and files"]]);
  // A failure says so, and the button stays.
  act(() => buttons()[0]?.click());
  await flush();
  expect(document.body.textContent).toContain("It was not forgotten. Storage is busy.");
  expect(buttons()).toHaveLength(1);
  expect(heard).not.toHaveBeenCalled();
  act(() => buttons()[0]?.click());
  await flush();
  expect(invoke).toHaveBeenLastCalledWith({ action: "agent.stain.carried.forget.v1", input: { value: "gone@harbourferries.example", origin: "harbourferries.example", undo: true } });
  expect(forgetKept).not.toHaveBeenCalled();
  expect(buttons()).toEqual([]);
  expect(said()).toBe(markForgotSaid("harbourferries.example"));
  expect(said()).toBe("Forgot this value from harbourferries.example in notes and files.");
  expect(heard).toHaveBeenCalledTimes(1);
  expect(document.activeElement?.classList.contains("stain-kept-close")).toBe(true);
  stop();
});

// Round ninety-two: a pressed value the list has gets the same quiet Forget this value. It asks only the Agent (never Mini's
// own record), keeps the row, and is heard only once the Agent forgot it; a failure says one plain line and keeps the marks.
it("Forget this value for a listed value asks only the Agent, keeps the row, and is heard only after it went through", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  const forgetKept = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
  const invoke = vi.spyOn(api, "invoke")
    .mockResolvedValueOnce({ status: "denied", error: { code: "internal", message: "Storage is busy." }, invocation: "i0" } as never)
    .mockRejectedValueOnce(new Error("The Agent is not running."))
    .mockResolvedValue({ status: "ok", output: { forgot: 1 }, invocation: "i1" });
  const heard = vi.fn();
  const stop = onStainForgot(heard);
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: "pay@harbourferries.example", origin: "harbourferries.example" } }), root));
  await flush();
  const button = () => document.querySelector<HTMLButtonElement>("button.stain-forget-mark");
  expect(button()?.textContent).toBe("Forget this value");
  expect(button()?.getAttribute("aria-label")).toBe("Forget this value from harbourferries.example in notes and files");
  // A quiet link-style button, not a second Forget beside the row's.
  expect(button()?.classList.contains("mini-linkbtn")).toBe(true);
  for (const why of ["Storage is busy.", "The Agent is not running."]) {
    act(() => button()?.click());
    await flush();
    expect(document.body.textContent).toContain(`It was not forgotten. ${why}`);
    expect(heard).not.toHaveBeenCalled();
    expect(button()).not.toBeNull();
    expect(document.activeElement).toBe(button());
  }
  act(() => button()?.click());
  await flush();
  expect(invoke).toHaveBeenLastCalledWith({ action: "agent.stain.carried.forget.v1", input: { value: "pay@harbourferries.example", origin: "harbourferries.example", undo: true } });
  expect(invoke).toHaveBeenCalledTimes(3);
  expect(forgetKept).not.toHaveBeenCalled();
  expect(heard).toHaveBeenCalledTimes(1);
  expect(button()).toBeNull();
  expect(said()).toBe(markForgotSaid("harbourferries.example", true));
  expect(said()).toBe("Forgot this value from harbourferries.example in notes and files. The list still keeps what the Agent read.");
  expect(document.querySelector(".mini-error, [role=alert]")).toBeNull();
  // The row stays, with the keyboard on it.
  const row = document.querySelector<HTMLElement>('[data-stain-row="b2"]');
  expect(row).not.toBeNull();
  expect(document.activeElement).toBe(row);
  stop();
});

it("Forget this value does nothing with the lab off: the Agent is not asked and nothing is heard", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  const forgetKept = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
  const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { forgot: 1 }, invocation: "i1" });
  const heard = vi.fn();
  const stop = onStainForgot(heard);
  for (const focus of [{ value: "pay@harbourferries.example", origin: "harbourferries.example" }, { value: "gone@harbourferries.example", origin: "harbourferries.example" }]) {
    act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => false, focus }), root));
    await flush();
    act(() => document.querySelector<HTMLButtonElement>("button.stain-forget-mark")?.click());
    await flush();
    expect(said()).toBe(markLabOffSaid);
    expect(document.querySelector("button.stain-forget-mark")).toBeNull();
    expect(document.activeElement?.classList.contains("stain-kept-close")).toBe(true);
    act(() => render(null, root));
  }
  expect(invoke).not.toHaveBeenCalled();
  expect(forgetKept).not.toHaveBeenCalled();
  expect(heard).not.toHaveBeenCalled();
  stop();
});

it("the row's own Forget for the pressed value takes Forget this value away, and so does Forget all", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
  vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { forgot: 1 }, invocation: "i1" });
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: "pay@harbourferries.example", origin: "harbourferries.example" } }), root));
  await flush();
  // Another row's Forget leaves it.
  act(() => document.querySelector<HTMLButtonElement>('button.stain-forget[aria-label^="Forget EUR 22.00"]')?.click());
  await flush();
  expect(document.querySelector("button.stain-forget-mark")).not.toBeNull();
  act(() => document.querySelector<HTMLButtonElement>('[data-stain-row="b2"] button.stain-forget')?.click());
  await flush();
  expect(document.querySelector("button.stain-forget-mark")).toBeNull();
  // Forget all, once confirmed and done, takes it away too.
  act(() => render(null, root));
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: "gone@harbourferries.example", origin: "harbourferries.example" } }), root));
  await flush();
  expect(document.querySelector("button.stain-forget-mark")).not.toBeNull();
  const all = (scope: ParentNode | null) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === "Forget all");
  act(() => all(document)?.click());
  await flush();
  act(() => all(document.querySelector('[role="dialog"].mini-dialog'))?.click());
  await flush();
  expect(said()).toBe("Forgot everything kept from web pages.");
  expect(document.querySelector("button.stain-forget-mark")).toBeNull();
});

// Round ninety-five: once Forget this value went through, a quiet Undo takes its place with the keyboard on it. It asks only
// the Agent (the restore action, with the id the forget answered), is heard only once the value is back, and goes after its
// 10 seconds, but never from under the keyboard.
const UNDO_ID = "stu_0123456789abcdef01234567";
const forgotWithUndo = { status: "ok", output: { forgot: 1, undo: UNDO_ID }, invocation: "i1" } as never;
const undoButton = () => document.querySelector<HTMLButtonElement>("button.stain-undo-mark");
const forgetValueButton = () => document.querySelector<HTMLButtonElement>("button.stain-forget-mark");

it("Undo takes the place of Forget this value, puts the value back with the Agent and is heard once it is back", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  const forgetKept = vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
  const invoke = vi.spyOn(api, "invoke")
    .mockResolvedValueOnce(forgotWithUndo)
    .mockResolvedValueOnce({ status: "denied", error: { code: "internal", message: "Storage is busy." }, invocation: "i2" } as never)
    .mockResolvedValueOnce({ status: "ok", output: { restored: 1 }, invocation: "i3" } as never);
  const heard = vi.fn();
  const stop = onStainForgot(heard);
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: "pay@harbourferries.example", origin: "harbourferries.example" } }), root));
  await flush();
  act(() => forgetValueButton()?.click());
  await flush();
  expect(heard).toHaveBeenCalledTimes(1);
  expect(said()).toBe("Forgot this value from harbourferries.example in notes and files. The list still keeps what the Agent read.");
  // One quiet Undo in its place, named, with the keyboard on it; Forget this value is gone.
  expect(forgetValueButton()).toBeNull();
  expect(undoButton()?.textContent).toBe("Undo");
  expect(undoButton()?.getAttribute("aria-label")).toBe("Undo: mark this value from harbourferries.example again in notes and files");
  expect(undoButton()?.classList.contains("mini-linkbtn")).toBe(true);
  expect(document.activeElement).toBe(undoButton());
  // A failure: one plain line, not heard, Undo stays with the keyboard on it.
  act(() => undoButton()?.click());
  await flush();
  expect(document.body.textContent).toContain("It was not marked again. Storage is busy.");
  expect(heard).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(undoButton());
  act(() => undoButton()?.click());
  await flush();
  expect(invoke.mock.calls.map(([r]) => r)).toEqual([
    { action: "agent.stain.carried.forget.v1", input: { value: "pay@harbourferries.example", origin: "harbourferries.example", undo: true } },
    { action: "agent.stain.carried.restore.v1", input: { undo: UNDO_ID } },
    { action: "agent.stain.carried.restore.v1", input: { undo: UNDO_ID } },
  ]);
  expect(forgetKept).not.toHaveBeenCalled();
  expect(heard).toHaveBeenCalledTimes(2);
  expect(said()).toBe(markBackSaid("harbourferries.example"));
  expect(said()).toBe("Marked this value from harbourferries.example again in notes and files.");
  expect(document.querySelector(".mini-error, [role=alert]")).toBeNull();
  // Forget this value is offered again, with the keyboard on it.
  expect(undoButton()).toBeNull();
  expect(document.activeElement).toBe(forgetValueButton());
  stop();
});

it("Undo that came too late or with the lab off says so, is not heard, and the keyboard goes to the row or Close", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  const heard = vi.fn();
  const stop = onStainForgot(heard);
  // Too late: the Agent had nothing to put back. A listed value's row takes the keyboard.
  let invoke = vi.spyOn(api, "invoke").mockResolvedValueOnce(forgotWithUndo).mockResolvedValueOnce({ status: "ok", output: { restored: 0 }, invocation: "i2" } as never);
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: "pay@harbourferries.example", origin: "harbourferries.example" } }), root));
  await flush();
  act(() => forgetValueButton()?.click());
  await flush();
  act(() => undoButton()?.click());
  await flush();
  expect(said()).toBe(markGoneSaid);
  expect(said()).toBe("It can no longer be undone. The value stays forgotten.");
  expect(undoButton()).toBeNull();
  expect(forgetValueButton()).toBeNull();
  expect(document.activeElement).toBe(document.querySelector('[data-stain-row="b2"]'));
  expect(heard).toHaveBeenCalledTimes(1);
  act(() => render(null, root));
  invoke.mockRestore();
  // The lab switched off after the forget: nothing is asked, nothing heard, the keyboard goes to Close.
  invoke = vi.spyOn(api, "invoke").mockResolvedValueOnce(forgotWithUndo);
  let on = true;
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => on, focus: { value: "gone@harbourferries.example", origin: "harbourferries.example" } }), root));
  await flush();
  act(() => forgetValueButton()?.click());
  await flush();
  on = false;
  act(() => undoButton()?.click());
  await flush();
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(said()).toBe(markUndoLabOffSaid);
  expect(said()).toBe("“Warn before web text is sent” is off, so nothing was marked again.");
  expect(undoButton()).toBeNull();
  expect(document.activeElement?.classList.contains("stain-kept-close")).toBe(true);
  expect(heard).toHaveBeenCalledTimes(2);
  stop();
});

it("Undo goes after its 10 seconds, but waits while it has the keyboard; no Undo when the Agent kept nothing to undo", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  vi.spyOn(api, "invoke").mockResolvedValue(forgotWithUndo);
  // Timers that still run on their own (so the flushes work), and can be moved on by hand past Undo's 10 seconds.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: "gone@harbourferries.example", origin: "harbourferries.example" } }), root));
    await flush();
    act(() => forgetValueButton()?.click());
    await flush();
    expect(document.activeElement).toBe(undoButton());
    // Held: the time is up, but it stays while it has the keyboard.
    act(() => { vi.advanceTimersByTime(MARK_UNDO_MS + 1); });
    expect(undoButton()).not.toBeNull();
    expect(document.activeElement).toBe(undoButton());
    // The keyboard leaves it: it goes.
    act(() => document.querySelector<HTMLButtonElement>("button.stain-kept-close")?.focus());
    expect(undoButton()).toBeNull();
    act(() => render(null, root));
    // Not held: it goes after its 10 seconds.
    act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: "gone@harbourferries.example", origin: "harbourferries.example" } }), root));
    await flush();
    act(() => forgetValueButton()?.click());
    await flush();
    act(() => document.querySelector<HTMLButtonElement>("button.stain-kept-close")?.focus());
    expect(undoButton()).not.toBeNull();
    act(() => { vi.advanceTimersByTime(MARK_UNDO_MS + 1); });
    expect(undoButton()).toBeNull();
  } finally {
    vi.useRealTimers();
  }
  act(() => render(null, root));
  // The Agent answered no id (it kept nothing of that value): no Undo, the keyboard goes to Close as before.
  vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { forgot: 0 }, invocation: "i1" } as never);
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: "gone@harbourferries.example", origin: "harbourferries.example" } }), root));
  await flush();
  act(() => forgetValueButton()?.click());
  await flush();
  expect(undoButton()).toBeNull();
  expect(document.activeElement?.classList.contains("stain-kept-close")).toBe(true);
});

it("the row's Forget for the pressed value and Forget all take Undo away", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  vi.spyOn(api, "forgetStainKept").mockResolvedValue({ forgotten: 1 });
  vi.spyOn(api, "invoke").mockResolvedValue(forgotWithUndo);
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: "pay@harbourferries.example", origin: "harbourferries.example" } }), root));
  await flush();
  act(() => forgetValueButton()?.click());
  await flush();
  // Another row's Forget leaves it.
  act(() => document.querySelector<HTMLButtonElement>('button.stain-forget[aria-label^="Forget EUR 22.00"]')?.click());
  await flush();
  expect(undoButton()).not.toBeNull();
  act(() => document.querySelector<HTMLButtonElement>('[data-stain-row="b2"] button.stain-forget')?.click());
  await flush();
  expect(undoButton()).toBeNull();
  act(() => render(null, root));
  act(() => render(h(StainKeptSheet, { onClose: () => {}, labOn: async () => true, focus: { value: "gone@harbourferries.example", origin: "harbourferries.example" } }), root));
  await flush();
  act(() => forgetValueButton()?.click());
  await flush();
  expect(undoButton()).not.toBeNull();
  const all = (scope: ParentNode | null) => [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === "Forget all");
  act(() => all(document)?.click());
  await flush();
  act(() => all(document.querySelector('[role="dialog"].mini-dialog'))?.click());
  await flush();
  expect(said()).toBe("Forgot everything kept from web pages.");
  expect(undoButton()).toBeNull();
});

it("the window shows the sheet for an ask, focused on its value, and Close ends the ask", async () => {
  vi.spyOn(api, "stainKept").mockResolvedValue({ entries: ENTRIES, more: 0 });
  act(() => render(h(StainKeptAskSheet, {}), root));
  expect(document.querySelector("[data-stain-kept]")).toBeNull();
  act(() => askStainKept("EUR 22.00", "harbourferries.example"));
  act(() => render(h(StainKeptAskSheet, {}), root));
  await flush();
  expect(document.querySelector("[data-stain-row]")?.getAttribute("data-stain-row")).toBe("b1");
  const close = document.querySelector<HTMLButtonElement>("button.stain-kept-close");
  act(() => close?.click());
  expect(stainKeptAsk.value).toBeNull();
});
