// @vitest-environment happy-dom
// Labs: Stain, Take back keeps the keyboard's place in the memory sheet's "Washes and vouches you pressed" list
// (ui/StainKeptList.tsx), as Forget does in the shell's What Stain kept. Taking a row back moves the focus to the next row's
// Take back, or the one before it after the last row, or the sheet's Close once nothing is left, never to <body>; a take-back
// that fails keeps the row and its button keeps the focus. The status line says what went and how many are left, and a card
// or routing number is named by its kind, never by its bullets or digits.
import { render } from "preact";
import { act } from "preact/test-utils";
import { Sheet } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Controller } from "../src/ui/controller";
import { StainKept, keptKind, keptSpoken } from "../src/ui/StainKeptList";
import type { StainKeptEntry } from "../src/ui/stainKept";

const DAY = 86_400_000;
const entry = (value: string, origin: string, at: number, o: Partial<StainKeptEntry> = {}): StainKeptEntry => ({
  key: value.toLowerCase(), value, origin, how: "wash", source: "typed", at: Date.now() - at, until: Date.now() - at + DAY,
  runId: "r1", conversationId: "conv_1", workspace: "ws", ...o,
});

/** A stand-in for the controller: only what the list reads and calls. `fail`: every take-back is refused. */
function fake(entries: StainKeptEntry[], o: { fail?: boolean } = {}) {
  let list = [...entries];
  const c = {
    mini: { settings: { labsStain: true }, context: { workspace: "ws" } },
    stainKeptList: () => list,
    takeBackStain: (runId: string, key: string, how: string) => {
      if (o.fail) return false;
      const before = list.length;
      list = list.filter((e) => !(e.runId === runId && e.key === key && e.how === how));
      return list.length < before;
    },
    takeBackAllStain: () => { list = []; },
  };
  return c as unknown as Controller;
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

const A = entry("refunds@ferries.example", "ferries.example", 1_000);
const B = entry("ops@ferries.example", "ferries.example", 2_000);
const C = entry("desk@ferries.example", "ferries.example", 3_000);

const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.stain-take-back")];
const takeBack = (i: number) => {
  const b = rows()[i];
  if (!b) throw new Error(`no row ${i}`);
  b.focus();
  return act(() => b.click());
};
const status = () => root.querySelector("[role='status']")?.textContent ?? "";
const focused = () => document.activeElement;

describe("Take back keeps your place (Labs: Stain)", () => {
  it("a middle row: the next row's Take back takes the focus, and the status line says what went and how many are left", async () => {
    await act(() => render(<StainKept c={fake([A, B, C])} />, root));
    expect(rows().map((b) => b.getAttribute("aria-label"))).toEqual([
      "Take back: mark refunds@ferries.example from ferries.example again",
      "Take back: mark ops@ferries.example from ferries.example again",
      "Take back: mark desk@ferries.example from ferries.example again",
    ]);
    await takeBack(1);
    expect(rows()).toHaveLength(2);
    expect(focused()).toBe(rows()[1]);
    expect(focused()?.getAttribute("aria-label")).toContain("desk@ferries.example");
    expect(status()).toBe("Took back your wash of ops@ferries.example from ferries.example. 2 still kept.");
  });

  it("the last row: the row before it takes the focus", async () => {
    await act(() => render(<StainKept c={fake([A, B, C])} />, root));
    await takeBack(2);
    expect(rows()).toHaveLength(2);
    expect(focused()).toBe(rows()[1]);
    expect(focused()?.getAttribute("aria-label")).toContain("ops@ferries.example");
  });

  it("the only row: the sheet's Close takes the focus, not <body>, and the status line says nothing is kept", async () => {
    await act(() => render(<Sheet title="Memory" onClose={() => undefined}><StainKept c={fake([A])} /></Sheet>, root));
    await takeBack(0);
    expect(rows()).toHaveLength(0);
    expect(focused()).not.toBe(document.body);
    expect(focused()?.getAttribute("aria-label")).toBe("Close");
    expect(status()).toBe("Took back your wash of refunds@ferries.example from ferries.example. Nothing is kept now.");
  });

  it("the only row outside a sheet: the list's heading takes the focus", async () => {
    await act(() => render(<StainKept c={fake([A])} />, root));
    await takeBack(0);
    expect(focused()).not.toBe(document.body);
    expect(focused()?.textContent).toBe("Washes and vouches you pressed");
  });

  it("a take-back that fails keeps the row, and its button keeps the focus", async () => {
    await act(() => render(<StainKept c={fake([A, B, C], { fail: true })} />, root));
    await takeBack(1);
    expect(rows()).toHaveLength(3);
    expect(focused()).toBe(rows()[1]);
    expect(status()).toBe("Did not take back ops@ferries.example from ferries.example. It is still kept.");
  });

  it("names a card or routing number by its kind, never by its bullets or digits", async () => {
    const card = entry("4242 4242 4242 4242", "cards.example", 1_000);
    const masked = entry("•••• 4242", "cards.example", 2_000);
    const routing = entry("021000021", "bank.example", 3_000);
    const sort = entry("••-34-56", "bank.example", 4_000);
    const mail = entry("refunds@ferries.example", "ferries.example", 5_000);
    await act(() => render(<StainKept c={fake([card, masked, routing, sort, mail])} />, root));
    const labels = rows().map((b) => b.getAttribute("aria-label") ?? "");
    expect(labels.slice(0, 4)).toEqual([
      "Take back: mark a card number from cards.example again",
      "Take back: mark a card number from cards.example again",
      "Take back: mark a routing number from bank.example again",
      "Take back: mark a routing number from bank.example again",
    ]);
    for (const l of labels.slice(0, 4)) expect(l).not.toMatch(/[•\d]/);
    await takeBack(0);
    expect(status()).toBe("Took back your wash of a card number from cards.example. 4 still kept.");
    await takeBack(1);
    expect(status()).toBe("Took back your wash of a routing number from bank.example. 3 still kept.");
    expect(status()).not.toMatch(/[•]|\d{3}/);
  });

  it("tells a card or routing number from other numbers", () => {
    expect(keptKind("4111-1111-1111-1111")).toBe("card");
    expect(keptKind("4111 1111 1111 1112")).toBeUndefined();
    expect(keptKind("•••••• 021")).toBe("routing");
    expect(keptKind("HF-2291-ZQ81-PLM")).toBeUndefined();
    expect(keptKind("€22")).toBeUndefined();
    expect(keptSpoken({ value: "€22", origin: "ferries.example" })).toBe("€22 from ferries.example");
  });
});
