// @vitest-environment happy-dom
// Select words in an answer, then Ctrl+Shift+A or "Quote in reply": they go to the message box as a quote, after what was typed. Nothing is sent.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { answered, chat, chatView, labelled, must, run, said, type } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { document.getSelection()?.removeAllRanges(); await act(() => render(null, root)); root.remove(); end(); });

const box = () => must(root.querySelector<HTMLTextAreaElement>("#ag-input"), "the message box");
const start = async () => {
  const v = await chatView();
  end = () => v.c.dispose();
  await v.seed(chat([said("m1", "How far is it?"), answered("r1", "run_1")]), [run("run_1", { segments: [{ type: "text", text: "It is 42 km by road." }] })]);
  await act(() => render(<Chat c={v.c} />, root));
  await v.open("conv_1");
  await vi.waitFor(() => expect(root.textContent).toContain("42 km"));
  return v;
};
const select = (el: Element) => act(async () => {
  const range = document.createRange();
  const words = must(el.firstChild, "its words");
  const from = Math.max(0, words.textContent?.indexOf("42") ?? 0);
  range.setStart(words, from);
  range.setEnd(words, from + 5);
  const sel = must(document.getSelection(), "a selection");
  sel.removeAllRanges();
  sel.addRange(range);
});
const answer = () => must([...root.querySelectorAll("[data-item='r1'] p")].find((p) => p.textContent?.includes("42 km")), "the answer");

const chord = () => new KeyboardEvent("keydown", { key: "A", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });

it("quotes the selected words with Ctrl+Shift+A, under what was typed, and sends nothing", async () => {
  const v = await start();
  const send = vi.spyOn(v.c, "send");
  await type(box(), "Two questions.");
  await select(answer());
  await act(() => { document.dispatchEvent(chord()); });
  await vi.waitFor(() => expect(box().value).toBe("Two questions.\n\n> 42 km\n\n"));
  expect(document.activeElement).toBe(box());
  expect(send).not.toHaveBeenCalled();
});

it("leaves the key alone with nothing selected, or words outside the conversation", async () => {
  await start();
  const idle = chord();
  await act(() => { document.dispatchEvent(idle); });
  expect(idle.defaultPrevented).toBe(false);
  await select(must(root.querySelector("h1"), "the heading"));
  const outside = chord();
  await act(() => { document.dispatchEvent(outside); });
  expect(outside.defaultPrevented).toBe(false);
  expect(box().value).toBe("");
});

it("quotes just the selected part from the answer's menu, and all of it with nothing selected", async () => {
  await start();
  const menu = async () => { await act(() => labelled("More actions for this answer", root).click()); };
  const quote = () => must([...document.querySelectorAll<HTMLElement>("[role='menuitem']")].find((b) => b.textContent?.includes("Quote in reply")), "Quote in reply");
  await menu();
  expect(quote().textContent).not.toContain("selected");
  await act(() => quote().click());
  await vi.waitFor(() => expect(box().value).toBe("> It is 42 km by road.\n\n"));
  await type(box(), "");
  await select(answer());
  await menu();
  expect(quote().textContent).toContain("Just the part you selected");
  await act(() => quote().click());
  await vi.waitFor(() => expect(box().value).toBe("> 42 km\n\n"));
});
