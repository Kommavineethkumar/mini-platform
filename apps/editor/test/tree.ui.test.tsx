// @vitest-environment happy-dom
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Tree, type DirState } from "../src/Tree";

it("expands and traverses folders with Left and Right without opening a file", () => {
  const root = document.body.appendChild(document.createElement("div"));
  const onOpen = vi.fn();
  const onToggle = vi.fn();
  const dirs: Record<string, DirState> = {
    "": { entries: [{ name: "docs", kind: "dir", size: 0, mtime: 1 }, { name: "other.md", kind: "file", size: 0, mtime: 1 }] },
    docs: { entries: [{ name: "nested", kind: "dir", size: 0, mtime: 1 }] },
    "docs/nested": { entries: [{ name: "review.md", kind: "file", size: 0, mtime: 1 }] },
  };
  const row = (path: string) => root.querySelector<HTMLButtonElement>(`[title="${path}"]`);
  const key = (value: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown",
    { key: value, bubbles: true, cancelable: true })); });

  function Fixture() {
    const [expanded, setExpanded] = useState(new Set<string>());
    return <Tree dirs={dirs} expanded={expanded} active={null} dirty={new Set()} selectedDir=""
      onOpen={onOpen} onSelectDir={() => {}}
      onToggle={path => {
        onToggle(path);
        setExpanded(previous => {
          const next = new Set(previous);
          if (!next.delete(path)) next.add(path);
          return next;
        });
      }} />;
  }

  try {
    act(() => render(<Fixture />, root));
    row("docs")?.focus();
    key("ArrowRight");
    expect(onToggle).toHaveBeenLastCalledWith("docs");
    expect(row("docs")?.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(row("docs"));
    key("ArrowRight");
    expect(document.activeElement).toBe(row("docs/nested"));
    key("ArrowRight");
    key("ArrowRight");
    expect(document.activeElement).toBe(row("docs/nested/review.md"));
    key("ArrowLeft");
    expect(document.activeElement).toBe(row("docs/nested"));
    key("ArrowLeft");
    expect(row("docs/nested")?.getAttribute("aria-expanded")).toBe("false");
    key("ArrowLeft");
    expect(document.activeElement).toBe(row("docs"));
    expect(onOpen).not.toHaveBeenCalled();
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});
