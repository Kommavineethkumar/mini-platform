// @vitest-environment happy-dom
// Reading and answering in a chat: Find from anywhere, pictures that open, code that wraps, keys that reach the message box.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConvItem } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { LongText } from "../src/ui/LongText";
import { Markdown } from "../src/ui/markdown";
import { startsWriting } from "../src/ui/typeToBox";
import { answered, chat, chatView, labelled, must, press, run, said } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); end = () => undefined; vi.restoreAllMocks(); });

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const picture = (label: string) => ({ kind: "image", label, mediaType: "image/png", data: PIXEL });
const withPictures = (...labels: string[]): ConvItem => ({ ...said("m1", "Which is better?"), attachments: labels.map(picture) } as ConvItem);

const start = async (first: ConvItem = said("m1", "first")) => {
  const v = await chatView();
  end = () => v.c.dispose();
  await v.seed(chat([first, answered("i1", "r1")], { lastRunId: "r1" }), [run("r1")]);
  await v.open("conv_1");
  await act(() => render(<Chat c={v.c} />, root));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  return v;
};
const keyDown = async (target: EventTarget, init: KeyboardEventInit) => {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  await act(async () => { target.dispatchEvent(e); await new Promise((r) => setTimeout(r, 30)); });
  return e;
};
const messageBox = () => must(root.querySelector<HTMLTextAreaElement>("#ag-input"), "the message box");
const free = () => (document.activeElement as HTMLElement | null)?.blur();

describe("Find in this chat", () => {
  it("opens with Ctrl+F or Cmd+F, also from the message box, and takes the keyboard", async () => {
    await start();
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      act(() => messageBox().focus());
      expect((await keyDown(messageBox(), { key: "f", ...mod })).defaultPrevented).toBe(true);
      const field = labelled<HTMLInputElement>("Find in this chat", must(root.querySelector(".ag-find"), "the find bar"));
      expect(document.activeElement).toBe(field);
      await press(field, "Escape");
      expect(root.querySelector(".ag-find")).toBeNull();
      expect(document.activeElement).toBe(messageBox());
    }
  });

  it("leaves / to be typed in the message box, and other keys alone", async () => {
    await start();
    act(() => messageBox().focus());
    await keyDown(messageBox(), { key: "/" });
    await keyDown(messageBox(), { key: "f" });
    await keyDown(messageBox(), { key: "f", ctrlKey: true, shiftKey: true });
    expect(root.querySelector(".ag-find")).toBeNull();
    free();
    await keyDown(document.body, { key: "/" });
    expect(root.querySelector(".ag-find")).not.toBeNull();
  });
});

describe("typing with the keyboard on nothing", () => {
  it("goes to the message box, and so does a paste", async () => {
    await start();
    for (const init of [{ key: "h" }, { key: "?" }, { key: "v", ctrlKey: true }, { key: "v", metaKey: true }]) {
      free();
      expect(document.activeElement).not.toBe(messageBox());
      expect((await keyDown(document.body, init)).defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(messageBox());
    }
  });

  it("stays away from a button that has the keyboard, and from what is open over the chat", async () => {
    await start();
    const button = must(root.querySelector<HTMLButtonElement>("button[aria-label='More']"), "More");
    act(() => button.focus());
    await keyDown(button, { key: "h" });
    expect(document.activeElement).toBe(button);
    free();
    const over = document.createElement("div");
    over.setAttribute("aria-modal", "true");
    document.body.append(over);
    await keyDown(document.body, { key: "h" });
    expect(document.activeElement).not.toBe(messageBox());
    over.remove();
  });

  it("is only for keys that write", () => {
    const key = (key: string, o: Partial<KeyboardEvent> = {}) => startsWriting({ key, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, defaultPrevented: false, ...o });
    expect(["a", "Z", "7", "é", "த", "?"].map((k) => key(k))).toEqual([true, true, true, true, true, true]);
    expect(["/", " ", "Enter", "ArrowDown", "Home", "Escape", "F5", "Dead"].map((k) => key(k))).toEqual(Array(8).fill(false));
    expect([key("c", { ctrlKey: true }), key("a", { metaKey: true }), key("a", { altKey: true }), key("a", { isComposing: true })]).toEqual([false, false, false, false]);
  });
});

describe("the pictures of a message", () => {
  const dialog = () => document.querySelector<HTMLElement>(".ag-large-picture");
  it("open large, go to the next with the buttons and the arrow keys, and close", async () => {
    await start(withPictures("Before.png", "After.png"));
    await act(async () => { labelled("Show Before.png large", root).click(); await new Promise((r) => setTimeout(r, 20)); });
    const box = must(dialog(), "the large picture");
    expect(box.textContent).toContain("1 of 2");
    expect(box.querySelector("img")?.alt).toBe("Before.png");
    await act(() => labelled("Next picture", box).click());
    expect(box.querySelector("img")?.alt).toBe("After.png");
    expect(box.querySelector("[role=status]")?.textContent).toBe("After.png, 2 of 2");
    expect(labelled<HTMLButtonElement>("Next picture", box).disabled).toBe(true);
    await press(must(box.querySelector(".ag-picture-stage"), "the picture"), "ArrowLeft");
    expect(box.querySelector("img")?.alt).toBe("Before.png");
    await act(() => labelled("Close", box).click());
    expect(dialog()).toBeNull();
  });

  it("one alone has no buttons to go to others", async () => {
    await start(withPictures("Alone.png"));
    await act(async () => { labelled("Show Alone.png large", root).click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(must(dialog(), "the large picture").querySelector("[aria-label='Next picture']")).toBeNull();
  });

  it("can be looked at before they are sent", async () => {
    const v = await start();
    await act(async () => { v.c.set({ attachments: [{ ...picture("Draft.png"), kind: "image", text: "" }] }); });
    await act(async () => { labelled("Show Draft.png large", root).click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(must(dialog(), "the large picture").querySelector("img")?.alt).toBe("Draft.png");
    expect(root.querySelector("[aria-label='Remove Draft.png']")).not.toBeNull();
  });
});

describe("code with long lines", () => {
  const wide = (is: boolean) => {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(is ? 900 : 300);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
  };
  const code = "```sh\necho one very long line\n```";
  it("can be wrapped, and put back", async () => {
    wide(true);
    await act(() => render(<Markdown text={code} />, root));
    const wrap = labelled<HTMLButtonElement>("Wrap long lines", root), pre = must(root.querySelector("pre"), "the code");
    expect(wrap.getAttribute("aria-pressed")).toBe("false");
    await act(() => wrap.click());
    expect(wrap.getAttribute("aria-pressed")).toBe("true");
    expect(pre.classList.contains("wrapped")).toBe(true);
    await act(() => wrap.click());
    expect(pre.classList.contains("wrapped")).toBe(false);
  });

  it("has no such button when its lines fit", async () => {
    wide(false);
    await act(() => render(<Markdown text={code} />, root));
    expect(root.querySelector("[aria-label='Wrap long lines']")).toBeNull();
    expect(root.querySelector("[aria-label='Copy sh code']")).not.toBeNull();
  });
});

it("Show less leaves its button where it was pressed", async () => {
  const long = Array.from({ length: 60 }, (_, i) => `Line ${i}`).join("\n");
  await act(() => render(<div class="ag-scroll"><LongText text={long} /></div>, root));
  const thread = must(root.querySelector<HTMLElement>(".ag-scroll"), "the thread"), button = must(root.querySelector("button"), "the button");
  await act(() => button.click());
  expect(button.textContent).toBe("Show less");
  thread.scrollTop = 1000;
  // The button stands 400 px down the window; folded, all that was above it is 700 px shorter.
  let top = 400;
  vi.spyOn(button, "getBoundingClientRect").mockImplementation(() => { const at = top; top = -300; return { top: at } as DOMRect; });
  await act(() => button.click());
  expect(button.textContent).toContain("Show more");
  expect(thread.scrollTop).toBe(300);
});
