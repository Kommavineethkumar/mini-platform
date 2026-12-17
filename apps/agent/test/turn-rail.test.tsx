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

  it("keeps the hovered message as newer messages shift the window", async () => {
    await show(chat(TURN_RAIL_MAX));
    const pointed = el(dash(8).closest("li"));
    await act(() => { pointed.dispatchEvent(new Event("pointerenter")); });
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 9");
    await show(chat(TURN_RAIL_MAX + 1));
    expect(dash(7).closest("li")).toBe(pointed);
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 9");
    expect(width(7)).toBe("26px");
    expect(width(8)).toBe("20px");
  });

  it("retires hover when that message leaves and does not revive it on return", async () => {
    await show(chat(TURN_RAIL_MAX));
    await act(() => { el(dash(0).closest("li")).dispatchEvent(new Event("pointerenter")); });
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 1");
    await show(chat(TURN_RAIL_MAX + 1));
    expect(root.querySelector(".ag-turnrail-pop")).toBeNull();
    await show(chat(TURN_RAIL_MAX));
    expect(root.querySelector(".ag-turnrail-pop")).toBeNull();
    await act(() => { el(dash(0).closest("li")).dispatchEvent(new Event("pointerenter")); });
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 1");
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

  it.each(["click", "cancel"] as const)("shows keyboard preview after pointer %s on an already focused turn", async (outcome) => {
    await show(chat(4));
    const current = dash(3);
    await act(() => current.focus());
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 4");
    const reveal = vi.fn();
    document.addEventListener(REVEAL_ITEM, reveal);
    try {
      await act(() => {
        current.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }));
        if (outcome === "click") {
          current.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
          current.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
        } else current.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 1 }));
      });
      expect(document.activeElement).toBe(current);
      await act(() => { current.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })); });
      expect(document.activeElement).toBe(dash(2));
      expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 3");
      expect(reveal).toHaveBeenCalledTimes(outcome === "click" ? 1 : 0);
    } finally { document.removeEventListener(REVEAL_ITEM, reveal); }
  });

  it("shows the focused rail preview when keyboard focus arrives with the pointer on another message", async () => {
    await show(chat(6));
    await act(() => { el(dash(1).closest("li")).dispatchEvent(new Event("pointerenter")); });
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 2");

    await act(() => { dash(5).focus(); });
    expect(document.activeElement).toBe(dash(5));
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 6");
    expect(dashes().filter(b => b.tabIndex === 0)).toEqual([dash(5)]);
  });

  it("switches the rail preview with keyboard movement after hover without opening the wrong message", async () => {
    await show(chat(6));
    const preview = () => root.querySelector(".ag-turnrail-text")?.textContent;
    const enter = (i: number) => act(() => { el(dash(i).closest("li")).dispatchEvent(new Event("pointerenter")); });
    const key = async (k: string, extra: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...extra });
      await act(() => { document.activeElement?.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    const ids: string[] = [];
    const onReveal = (event: Event) => { ids.push((event as CustomEvent<string>).detail); };
    document.addEventListener(REVEAL_ITEM, onReveal);
    try {
      await act(() => { dash(5).focus(); });
      await enter(0);
      expect(preview()).toBe("Question 1");
      expect(await key("ArrowUp", { ctrlKey: true })).toBe(false);
      expect(preview()).toBe("Question 1");
      expect(await key("ArrowUp")).toBe(true);
      expect(document.activeElement).toBe(dash(4));
      expect(preview()).toBe("Question 5");
      expect(dashes().filter(b => b.tabIndex === 0)).toEqual([dash(4)]);
      await enter(3);
      expect(preview()).toBe("Question 4");
      await key("End");
      expect(preview()).toBe("Question 6");
      await enter(2);
      await key("End");
      expect(preview()).toBe("Question 6");
      expect(ids).toEqual([]);
      await act(() => { dash(5).dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); });
      expect(ids).toEqual(["u6"]);
    } finally { document.removeEventListener(REVEAL_ITEM, onReveal); }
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

  it.each([
    ["Ctrl+Alt+Up", "ArrowUp", { ctrlKey: true, altKey: true }],
    ["Command+Option+Down", "ArrowDown", { metaKey: true, altKey: true }],
    ["Alt+Up", "ArrowUp", { altKey: true }],
    ["Command+Down", "ArrowDown", { metaKey: true }],
    ["Ctrl+Home", "Home", { ctrlKey: true }],
    ["Shift+End", "End", { shiftKey: true }],
  ] as const)("leaves %s to the workspace or platform instead of moving rail focus", async (_name, key, modifiers) => {
    await show(chat(4));
    const focused = dash(1);
    await act(() => focused.focus());
    const caught = vi.fn(), reveal = vi.fn();
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
    document.addEventListener("keydown", caught);
    document.addEventListener(REVEAL_ITEM, reveal);
    try {
      await act(() => { focused.dispatchEvent(event); });
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Message 2: Question 2");
      expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 2");
      expect(dashes().filter(button => button.tabIndex === 0)).toEqual([focused]);
      expect(event.defaultPrevented).toBe(false);
      expect(caught).toHaveBeenCalledExactlyOnceWith(event);
      expect(reveal).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener("keydown", caught);
      document.removeEventListener(REVEAL_ITEM, reveal);
    }
  });

  it("still consumes each plain movement key and keeps one message rail tab stop", async () => {
    await show(chat(4));
    await act(() => dash(1).focus());
    for (const [key, next] of [["ArrowUp", 0], ["ArrowDown", 1], ["End", 3], ["Home", 0]] as const) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      await act(() => { document.activeElement?.dispatchEvent(event); });
      expect(document.activeElement).toBe(dash(next));
      expect(dashes().filter(button => button.tabIndex === 0)).toEqual([dash(next)]);
      expect(event.defaultPrevented).toBe(true);
    }
  });

  it("keeps the focused message as newer messages shift the window", async () => {
    await show(chat(TURN_RAIL_MAX));
    const focused = dash(8);
    await act(() => focused.focus());
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 9");

    await show(chat(TURN_RAIL_MAX + 1));
    expect(document.activeElement).toBe(focused);
    expect(dashes().filter(button => button.tabIndex === 0).map(button => button.getAttribute("aria-label")))
      .toEqual(["Message 9: Question 9"]);
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 9");

    await act(() => { focused.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Message 10: Question 10");
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 10");
  });

  it("adds a keyboard tab stop when an initially empty chat grows", async () => {
    await show([]);
    expect(dashes()).toEqual([]);
    await show(chat(2));
    expect(dashes().map(button => button.tabIndex)).toEqual([-1, 0]);
  });

  it("does not preview a different message when the focused one leaves the rail", async () => {
    await show(chat(TURN_RAIL_MAX));
    await act(() => dash(0).focus());
    expect(root.querySelector(".ag-turnrail-text")?.textContent).toBe("Question 1");
    await show(chat(TURN_RAIL_MAX + 1));
    expect(root.querySelector(".ag-turnrail-pop")).toBeNull();
    expect(dashes().filter(button => button.tabIndex === 0)).toHaveLength(1);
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
