// @vitest-environment happy-dom
// The turn rail: one dash per message you sent, a magnified neighbourhood and a preview on hover or focus, a jump on click.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConvItem } from "../src/core/types";
import { REVEAL_ITEM } from "../src/ui/scrollItem";
import { TURN_RAIL_MAX, TurnRail, dashWidth, railTurns } from "../src/ui/TurnRail";

const user = (i: number, text = `Question ${i}`): ConvItem => ({ kind: "user", id: `u${i}`, text, at: i });
const chat = (n: number): ConvItem[] => Array.from({ length: n }, (_, i) => user(i + 1));

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const show = (items: ConvItem[]) => act(() => render(<TurnRail items={items} />, root));
const dashes = () => [...root.querySelectorAll<HTMLButtonElement>(".ag-turnrail button")];
const dash = (i: number) => dashes()[i] as HTMLButtonElement;
const el = <T extends Element>(e: T | null) => e as T;
const width = (i: number) => (dash(i).querySelector(".ag-turnrail-dash") as HTMLElement).style.width;

describe("railTurns", () => {
  it("counts only your messages, numbered from the start, and keeps the latest ones", () => {
    const items: ConvItem[] = [{ kind: "note", id: "n", text: "x", at: 0 }, ...chat(TURN_RAIL_MAX + 5)];
    const { turns, total } = railTurns(items);
    expect(total).toBe(TURN_RAIL_MAX + 5);
    expect(turns).toHaveLength(TURN_RAIL_MAX);
    expect(turns[0]?.n).toBe(6);
    expect(turns.at(-1)?.id).toBe(`u${TURN_RAIL_MAX + 5}`);
  });
  it("swells the pointed dash most and settles to the smallest", () => {
    expect([0, 1, 2, 3, 9].map(dashWidth)).toEqual([26, 20, 15, 11, 11]);
  });
});

describe("TurnRail", () => {
  it("draws nothing for a chat with a single message", async () => {
    await show(chat(1));
    expect(root.querySelector(".ag-turnrail")).toBeNull();
  });

  it("draws one named dash per message", async () => {
    await show(chat(3));
    expect(root.querySelector("nav")?.getAttribute("aria-label")).toBe("Your 3 messages in this chat");
    expect(dashes().map((b) => b.getAttribute("aria-label"))).toEqual(["Message 1: Question 1", "Message 2: Question 2", "Message 3: Question 3"]);
  });

  it("magnifies the neighbours and previews the turn on hover, and lets go on leave", async () => {
    await show(chat(6));
    expect(width(0)).toBe("11px");
    await act(() => { el(dash(2).closest("li")).dispatchEvent(new Event("pointerenter")); });
    expect([0, 1, 2, 3, 4, 5].map(width)).toEqual(["15px", "20px", "26px", "20px", "15px", "11px"]);
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 3");
    expect(root.querySelector(".ag-turnrail-n")?.textContent).toBe("Message 3 of 6");
    await act(() => { el(root.querySelector("ul")).dispatchEvent(new Event("pointerleave")); });
    expect(root.querySelector(".ag-turnrail-pop")).toBeNull();
    expect(width(2)).toBe("11px");
  });

  it("does not keep the preview open after a mouse click once the pointer leaves", async () => {
    await show(chat(6));
    const li = el(dash(2).closest("li"));
    await act(() => { li.dispatchEvent(new Event("pointerenter")); });
    await act(() => { dash(2).dispatchEvent(new Event("pointerdown", { bubbles: true })); dash(2).focus(); });
    await act(() => { dash(2).dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
    await act(() => { el(root.querySelector("ul")).dispatchEvent(new Event("pointerleave")); });
    expect(root.querySelector(".ag-turnrail-pop")).toBeNull();
    expect(width(2)).toBe("11px");
  });

  it("is one tab stop, moved with the arrow keys, and shows the preview on focus", async () => {
    await show(chat(4));
    expect(dashes().map((b) => b.tabIndex)).toEqual([-1, -1, -1, 0]);
    await act(() => { dash(3).focus(); });
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 4");
    await act(() => { dash(3).dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })); });
    expect(document.activeElement).toBe(dash(2));
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 3");
    await act(() => { dash(2).dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
    expect(document.activeElement).toBe(dash(0));
    await act(() => { dash(0).blur(); });
    expect(root.querySelector(".ag-turnrail-pop")).toBeNull();
  });

  it("asks the thread to mount a turn it has windowed out, and scrolls to one it holds", async () => {
    await show(chat(3));
    const asked: string[] = [];
    const on = (e: Event) => { asked.push((e as CustomEvent<string>).detail); };
    document.addEventListener(REVEAL_ITEM, on);
    await act(() => { dash(0).click(); });
    document.removeEventListener(REVEAL_ITEM, on);
    expect(asked).toEqual(["u1"]);

    const row = document.createElement("div");
    row.dataset.item = "u2";
    row.append(document.createElement("p"));
    document.body.append(row);
    Element.prototype.scrollIntoView = vi.fn();
    await act(() => { dash(1).click(); });
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    row.remove();
  });
});
