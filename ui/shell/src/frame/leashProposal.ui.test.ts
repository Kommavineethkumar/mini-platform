// @vitest-environment happy-dom
// The earned leash proposal card (TRUST-SPEC.md 6.12, step 9c's card): the approval card's four cells, two buttons and never
// an Always, the accept button held by the click-through guard, beads with the level in words.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { leashProposal, type LeashHistoryEntry } from "../state/leash";
import { CLICK_GUARD_MS } from "../state/trustModel";
import { LeashProposalCard } from "./LeashProposal";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 4, 12);
const history: LeashHistoryEntry[] = Array.from({ length: 9 }, (_, i) => ({ at: NOW - (9 - i) * DAY, event: "used" }));
const proposal = leashProposal(
  { kind: "edit", risk: "low", source: "you", status: "active", level: 2, who: "the agent", whereLabel: "~/Projects/mini-docs", endsAt: NOW + 20 * DAY },
  history, undefined, NOW, { formatDay: (ms) => new Date(ms).toISOString().slice(0, 10) },
)!;

let root: HTMLElement;
let accept: ReturnType<typeof vi.fn>;
let notNow: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  accept = vi.fn(); notNow = vi.fn();
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => { render(h(LeashProposalCard, { proposal, onAccept: accept, onNotNow: notNow }), root); });
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.useRealTimers(); });

const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const byText = (t: string) => buttons().find((b) => b.textContent?.trim() === t)!;

describe("the leash proposal card", () => {
  it("is a labelled group with the title, the because sentence and the four cells in order", () => {
    const card = root.querySelector<HTMLElement>(".approval-card.leash-proposal")!;
    expect(card.getAttribute("role")).toBe("group");
    expect(document.getElementById(card.getAttribute("aria-labelledby")!)?.textContent).toBe("Let the agent edit files in ~/Projects/mini-docs without asking");
    expect(document.getElementById(card.getAttribute("aria-describedby")!)?.textContent).toContain("Because the last 9 runs went clean");
    expect([...card.querySelectorAll("dl dt")].map((d) => d.textContent)).toEqual(["What", "Where", "Cost", "Undo"]);
    expect(card.querySelector("dl")?.textContent).toContain("Widen to runs without asking");
    expect(card.querySelector("dl")?.textContent).toContain("Nothing");
  });

  it("offers Not now and Widen for 30 days, and never an Always", () => {
    expect(buttons().map((b) => b.textContent?.trim())).toEqual(["Not now", "Widen for 30 days"]);
    expect(root.textContent).not.toMatch(/Always/);
  });

  it("holds the accept button for the click-through guard; Not now works at once", () => {
    byText("Widen for 30 days").click();
    expect(accept).not.toHaveBeenCalled();
    byText("Not now").click();
    expect(notNow).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(CLICK_GUARD_MS); });
    byText("Widen for 30 days").click();
    expect(accept).toHaveBeenCalledTimes(1);
  });

  it("says each leash level in words, not only in beads", () => {
    const beads = [...root.querySelectorAll('.lp-beads[role="img"]')].map((b) => b.getAttribute("aria-label"));
    expect(beads).toEqual(["How much the Agent may do: Asks once per task", "How much the Agent may do: Runs without asking"]);
  });

  it("waits on both buttons while busy", () => {
    act(() => { render(h(LeashProposalCard, { proposal, onAccept: accept, onNotNow: notNow, busy: true }), root); });
    act(() => { vi.advanceTimersByTime(CLICK_GUARD_MS); });
    expect(buttons().every((b) => b.disabled)).toBe(true);
  });
});
