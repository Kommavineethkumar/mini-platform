// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { FrameRefusedNote } from "./FrameRefusedNote";
/** The value, or a failed test naming what was missing. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

// SET-39: the note in place of a refused frame names the site and offers Open in a new tab.
describe("FrameRefusedNote", () => {
  const root = document.createElement("div");
  document.body.appendChild(root);
  afterEach(() => act(() => render(null, root)));
  it("says the site does not allow embedding and opens it in a new tab", () => {
    const onOpen = vi.fn();
    act(() => render(h(FrameRefusedNote, { url: "https://bank.example/login", onOpen }), root));
    expect(root.textContent).toContain("This site does not allow embedding");
    expect(root.textContent).toContain("bank.example asks browsers not to show it inside another page");
    const btn = must([...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Open in a new tab")), "Open in a new tab");
    act(() => btn.click());
    expect(onOpen).toHaveBeenCalledWith("https://bank.example/login");
  });
});
