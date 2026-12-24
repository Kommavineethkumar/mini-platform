// @vitest-environment happy-dom
// "Send to…" beside words selected in an app: the app's own words for them (`selection.words`), and the card giving way to the app's menus.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bridge } from "../src/bridge";
import { installSelection, parseSelectionWords, SELECTION_WORDS } from "../src/selection";
import { answerSelection, selectedMarkdown } from "../src/sendTo";

describe("the answer to selection.words", () => {
  it("is a plain copy of the text, a one-line title and a way back that is one", () => {
    expect(parseSelectionWords({ text: "- [ ] Book", title: " Trip\n plan ", back: { view: "main", params: { id: "n1" }, app: "dev.other" }, html: "<b>" }))
      .toEqual({ text: "- [ ] Book", title: "Trip plan", back: { view: "main", params: { id: "n1" } } });
    expect(parseSelectionWords({ text: "x", title: 4, back: { view: "", params: {} } })).toEqual({ text: "x" });
    expect(parseSelectionWords({ text: "x".repeat(300_000) })?.text).toHaveLength(200_000);
  });
  it("keeps the words alone and where they are, read as any source is", () => {
    const source = { kind: "document", path: "papers/a.pdf", page: 3, title: "Vents" };
    expect(parseSelectionWords({ text: "> a", plain: "a", source: { ...source, secret: 1 } })).toEqual({ text: "> a", plain: "a", source });
    expect(parseSelectionWords({ text: "> a", plain: " ", source: { kind: "folder", path: "x" } })).toEqual({ text: "> a" });
  });
  it("is nothing without words", () => {
    for (const bad of [null, undefined, "text", [], {}, { text: " \n" }, { text: 3 }]) expect(parseSelectionWords(bad)).toBeNull();
  });
  it("is what the app's own row would send, asked for only by the command", async () => {
    const handlers = new Map<string, () => unknown>(), stop = vi.fn();
    const words = vi.fn(() => ({ data: { text: "a", title: "T" } }));
    expect(answerSelection({ handle: (name, fn) => { handlers.set(name, fn); return stop; } }, words)).toBe(stop);
    expect(words).not.toHaveBeenCalled();
    expect(await handlers.get(SELECTION_WORDS)?.()).toEqual({ text: "a", title: "T" });
    words.mockReturnValue(null as never);
    expect(await handlers.get(SELECTION_WORDS)?.()).toBeNull();
  });
  it("finds a line with a link in it by the words on screen", () => {
    expect(selectedMarkdown("- [ ] Send the [agenda](https://a.example)\n- [x] Book `R2`", "Send the agenda\nBook R2")).toBe("- [ ] Send the [agenda](https://a.example)\n- [x] Book `R2`");
  });
});

describe("the app's own menu over the selection", () => {
  let posts: unknown[], stop: () => void;
  beforeEach(() => {
    posts = [];
    document.getSelection()?.removeAllRanges();
    document.body.innerHTML = '<p id="p">Hello brave world</p><button id="b">Bold</button><button id="m" aria-haspopup="menu"><i id="i"></i></button>';
    stop = installSelection({ post: (_t: string, p: { text: string }) => posts.push(p.text) } as unknown as Bridge, document);
    const range = document.createRange(); range.selectNodeContents(document.getElementById("p") as Node);
    document.getSelection()?.removeAllRanges(); document.getSelection()?.addRange(range);
    document.dispatchEvent(new Event("mouseup"));
    expect(posts).toEqual(["Hello brave world"]);
  });
  afterEach(() => stop());

  it("clears the report, and the same words are not offered again", () => {
    document.getElementById("i")?.dispatchEvent(new Event("click", { bubbles: true }));
    document.dispatchEvent(new Event("mouseup"));
    expect(posts).toEqual(["Hello brave world", ""]);
  });
  it("does on a right-click too, and not on a button that opens nothing", () => {
    document.getElementById("b")?.dispatchEvent(new Event("click", { bubbles: true }));
    expect(posts).toHaveLength(1);
    document.getElementById("p")?.dispatchEvent(new Event("contextmenu", { bubbles: true }));
    expect(posts).toEqual(["Hello brave world", ""]);
  });
});
