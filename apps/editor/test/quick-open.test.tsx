// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { fuzzy } from "../src/fuzzy";
import { QuickOpen } from "../src/QuickOpen";

/** The element the test expects, or a clear failure. */
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected element is missing"); return x; };

it("selects the first result when indexing finishes after Arrow Down", () => {
  const root = document.createElement("div"); document.body.appendChild(root);
  const pick = vi.fn();
  const draw = (files: string[]) => render(<QuickOpen files={files} open={[]} loading={!files.length} truncated={false} onPick={pick} onClose={() => {}} />, root);
  act(() => draw([]));
  const input = must(root.querySelector("input"));
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  act(() => draw(["file.txt"]));
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(pick).toHaveBeenCalledWith("file.txt");
  act(() => render(null, root)); root.remove();
});

it("lets the input method handle its keys and opens a file only on fresh Enter", () => {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const pick = vi.fn(), close = vi.fn();
  act(() => render(<QuickOpen files={["first.txt", "second.txt"]} open={[]} loading={false} truncated={false} onPick={pick} onClose={close} />, root));
  try {
    const input = must(root.querySelector("input"));
    const key = (name: string, options: KeyboardEventInit = {}, keyCode?: number) => {
      const e = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options });
      if (keyCode !== undefined) Object.defineProperty(e, "keyCode", { value: keyCode });
      act(() => { input.dispatchEvent(e); });
      return e;
    };
    for (const name of ["Escape", "ArrowDown", "Enter"]) {
      expect(key(name, { isComposing: true }).defaultPrevented).toBe(false);
    }
    expect(key("Enter", {}, 229).defaultPrevented).toBe(false);
    key("Enter", { repeat: true });
    expect(close).not.toHaveBeenCalled();
    expect(pick).not.toHaveBeenCalled();
    key("Enter");
    expect(pick).toHaveBeenCalledExactlyOnceWith("first.txt");
    key("Escape");
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});

it("exposes the current keyboard result to assistive technology and removes stale references", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const pick = vi.fn();
  const draw = (files: string[]) => render(<QuickOpen files={files} open={[]} loading={false} truncated={false} onPick={pick} onClose={() => {}} />, root);
  try {
    act(() => draw(["first.txt", "second.txt"]));
    const input = must(root.querySelector("input"));
    const active = () => document.getElementById(input.getAttribute("aria-activedescendant") ?? "");
    const key = (name: string) => act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })); });
    expect(active()?.textContent).toContain("first.txt");
    expect(active()?.parentElement?.id).toBe(input.getAttribute("aria-controls"));
    key("ArrowDown");
    expect(active()?.textContent).toContain("second.txt");
    expect(active()?.getAttribute("aria-selected")).toBe("true");
    act(() => draw(["replacement.txt"]));
    expect(active()?.textContent).toContain("replacement.txt");
    key("Enter");
    expect(pick).toHaveBeenCalledExactlyOnceWith("replacement.txt");
    act(() => draw([]));
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});

it("never opens the old result when the query and the selection arrive before repaint", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const pick = vi.fn(), close = vi.fn();
  const draw = (key: string) => render(<QuickOpen key={key} files={["first.txt", "second.txt"]} open={[]} loading={false}
    truncated={false} onPick={pick} onClose={close} />, root);
  const enter = (input: HTMLInputElement) => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  try {
    act(() => draw("first"));
    const input = must(root.querySelector("input"));
    const old = must(root.querySelector<HTMLElement>('[role="option"]'));
    act(() => {
      input.value = "second";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      enter(input);
      old.click();
    });
    expect(pick).not.toHaveBeenCalled();
    const second = must(root.querySelector<HTMLElement>('[role="option"]'));
    expect(second.textContent).toContain("second.txt");
    act(() => { enter(input); second.click(); enter(input); });
    expect(pick).toHaveBeenCalledExactlyOnceWith("second.txt");
    act(() => draw("reopened"));
    act(() => { enter(must(root.querySelector("input"))); });
    expect(pick).toHaveBeenLastCalledWith("first.txt");
    expect(pick).toHaveBeenCalledTimes(2);
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});

it("will not open a Quick Open result while the input method owns the search", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const pick = vi.fn(), close = vi.fn();
  act(() => render(<QuickOpen files={["first.txt", "second.txt"]} open={[]} loading={false}
    truncated={false} onPick={pick} onClose={close} />, root));
  try {
    const input = root.querySelector("input") as HTMLInputElement;
    const key = (name: string) => input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    const option = () => root.querySelector('[role="option"]') as HTMLElement;
    act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      option().click();
      key("Enter");
      key("Escape");
    });
    expect(pick).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    act(() => {
      input.value = "second";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    act(() => { key("Enter"); option().click(); });
    expect(pick).toHaveBeenCalledExactlyOnceWith("second.txt");
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});

it("opens the row selected by rapid arrow keys before the chooser repaints", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const pick = vi.fn();
  try {
    act(() => render(<QuickOpen files={["first.txt", "second.txt", "third.txt"]} open={[]} loading={false}
      truncated={false} onPick={pick} onClose={() => {}} />, root));
    const box = must(root.querySelector("input"));
    const key = (name: string, repeat = false) => box.dispatchEvent(new KeyboardEvent("keydown",
      { key: name, bubbles: true, cancelable: true, repeat }));
    act(() => {
      key("ArrowDown");
      key("ArrowDown", true);
      key("ArrowDown", true);
      key("ArrowUp");
      key("Enter");
    });
    expect(pick).toHaveBeenCalledExactlyOnceWith("second.txt");
    const selected = document.getElementById(box.getAttribute("aria-activedescendant") ?? "");
    expect(selected?.textContent).toContain("second.txt");
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});

it.each(["Escape", "outside click"])("retires Quick Open selections after %s", (dismiss) => {
  const root = document.createElement("div");
  document.body.append(root);
  const pick = vi.fn(), close = vi.fn();
  const draw = (key: string) => render(<QuickOpen key={key} files={["first.txt"]} open={[]} loading={false}
    truncated={false} onPick={pick} onClose={close} />, root);
  const key = (input: HTMLInputElement, name: string) => input.dispatchEvent(new KeyboardEvent("keydown",
    { key: name, bubbles: true, cancelable: true }));
  try {
    act(() => draw("first"));
    const input = must(root.querySelector("input"));
    const row = must(root.querySelector<HTMLElement>('[role="option"]'));
    act(() => {
      if (dismiss === "Escape") key(input, "Escape");
      else must(root.querySelector<HTMLElement>(".qo-scrim")).click();
      key(input, "Enter");
      row.click();
    });
    expect(pick).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
    act(() => draw("fresh"));
    act(() => { key(must(root.querySelector("input")), "Enter"); });
    expect(pick).toHaveBeenCalledExactlyOnceWith("first.txt");
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});

it("does not discard a match by preferring a later word start that cannot finish the query", () => {
  const root = document.createElement("div");
  document.body.append(root);
  const pick = vi.fn();
  try {
    act(() => render(<QuickOpen files={["cab_archive.txt"]} open={[]} loading={false} truncated={false} onPick={pick} onClose={() => {}} />, root));
    const input = must(root.querySelector("input"));
    act(() => { input.value = "ab"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.querySelector('[role="option"]')?.textContent).toContain("cab_archive.txt");
    expect(fuzzy("ab", "cab_archive.txt")?.positions).toEqual([1, 2]);
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(pick).toHaveBeenCalledExactlyOnceWith("cab_archive.txt");
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});

it("uses the final composed file name even when input does not fire again", () => {
  const root = document.body.appendChild(document.createElement("div"));
  const pick = vi.fn();
  try {
    act(() => render(<QuickOpen files={["かな.txt", "仮名.txt"]} open={[]} loading={false} truncated={false}
      onPick={pick} onClose={() => {}} />, root));
    const input = must(root.querySelector("input"));
    const enter = () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "かな";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      input.value = "仮名";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      enter();
    });
    expect(pick).not.toHaveBeenCalled();
    expect(root.querySelector('[aria-selected="true"]')?.textContent).toContain("仮名.txt");
    act(() => { enter(); });
    expect(pick).toHaveBeenCalledExactlyOnceWith("仮名.txt");
  } finally {
    act(() => render(null, root));
    root.remove();
  }
});

it("keeps three hints in the footer and the editor keys in its tooltip", () => {
  const root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(<QuickOpen files={[]} open={[]} loading={false} truncated={false} onPick={() => {}} onClose={() => {}} />, root));
  const foot = must(root.querySelector(".qo-foot"));
  expect(foot.textContent).toContain("close");
  expect(foot.textContent).not.toContain("go to line");
  expect(foot.getAttribute("title")).toMatch(/go to line · .* find in this file$/);
  act(() => render(null, root)); root.remove();
});

describe("a pasted place", () => {
  const root = document.createElement("div");
  const pick = vi.fn();
  const files = ["src/a.ts", "src/b.ts", "notes.md"];
  const draw = async (current?: { path: string; name: string }) => {
    document.body.append(root); pick.mockClear();
    await act(() => { render(<QuickOpen files={files} open={[]} current={current} loading={false} truncated={false} onPick={pick} onClose={() => {}} />, root); });
  };
  const type = (text: string) => act(() => { const input = must(root.querySelector("input")); input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const enter = () => act(() => { must(root.querySelector("input")).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  const first = () => root.querySelector('[role="option"]')?.textContent ?? "";
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  it.each(["src/a.ts:12", "./src/a.ts#L12", "/home/me/work/src/a.ts:12", 'File "src/a.ts", line 12'])("opens the file at the line for %s", async (text) => {
    await draw(); await type(text);
    expect(first()).toContain("a.ts");
    expect(first()).toContain("Line 12");
    await enter();
    expect(pick).toHaveBeenCalledExactlyOnceWith("src/a.ts", { line: 12 });
  });

  it("hands on the column when there is one", async () => {
    await draw(); await type("src/b.ts(12,5)"); await enter();
    expect(pick).toHaveBeenCalledExactlyOnceWith("src/b.ts", { line: 12, column: 5 });
  });

  it("says no line for an ordinary name, and tells about the line form in the field", async () => {
    await draw(); await type("notes");
    expect(first()).not.toContain("Line");
    expect(must(root.querySelector("input")).placeholder).toContain("name:12");
  });

  it(":12 goes to the line in the open file, and says what is missing without one", async () => {
    await draw({ path: "src/b.ts", name: "b.ts" }); await type(":");
    expect(root.textContent).toContain("Type a line number after the colon.");
    await type(":12");
    expect(first()).toContain("b.ts"); expect(first()).toContain("Line 12");
    await enter();
    expect(pick).toHaveBeenCalledExactlyOnceWith("src/b.ts", { line: 12 });
    act(() => render(null, root));
    await draw(); await type(":12");
    expect(root.textContent).toContain("Open a file first");
  });
});
