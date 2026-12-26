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
  const button = (label: string) => must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label), label);
  it("names the site in plain words and opens it in a new tab", () => {
    const onOpen = vi.fn();
    act(() => render(h(FrameRefusedNote, { url: "https://bank.example/login", onOpen }), root));
    expect(root.textContent).toContain("This site can't be shown here");
    expect(root.textContent).toContain("bank.example does not let itself be shown inside another page. Open it in a new tab of this browser.");
    expect(root.querySelectorAll("button")).toHaveLength(1);
    act(() => button("Open in a new tab").click());
    expect(onOpen).toHaveBeenCalledWith("https://bank.example/login");
  });
  it("also offers the engine that shows it here, when there is one", () => {
    const run = vi.fn();
    act(() => render(h(FrameRefusedNote, { url: "https://bank.example/", onOpen: vi.fn(), engine: { label: "Switch to Chromium", name: "Chromium", run } }), root));
    expect(root.textContent).toContain("or use Chromium to see it here.");
    act(() => button("Switch to Chromium").click());
    expect(run).toHaveBeenCalledOnce();
  });
});
