// @vitest-environment happy-dom
// Typing in a large draft: what one keystroke costs, and that the cheaper path still shows the right preview, problems, save and undo.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { hardcodedColors } from "../src/core/css";
import { setFile } from "../src/core/edit";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";

describe("hardcodedColors on a long stylesheet", () => {
  it("numbers every line, across comments and multi-line rules", () => {
    // Five lines a block: the colour inside the comment does not count; the two real ones are on lines 3 and 4 of it.
    const block = "/* a\n   comment #fff */\n.a{color:#fff;\n  background:rgb(1,2,3) url(x)}\n.c{margin:0}\n";
    const found = hardcodedColors(block.repeat(40));
    expect(found).toEqual(Array.from({ length: 40 }, (_, k) => [
      { line: 5 * k + 3, value: "#fff", property: "color" },
      { line: 5 * k + 4, value: "rgb(1,2,3)", property: "background" },
    ]).flat());
  });
  it("numbers a colour after many on one long line", () => {
    expect(hardcodedColors(`${".a{color:#fff}".repeat(50)}\n.b{color:#000}`).map((c) => c.line)).toEqual([...Array(50).fill(1), 2]);
  });
  it("does not rescan the sheet for each colour", () => {
    const css = ".x{color:#fff;background:rgb(1,2,3)}\n".repeat(2000);
    const split = vi.spyOn(String.prototype, "split");
    try { expect(hardcodedColors(css)).toHaveLength(4000); expect(split.mock.calls.length).toBeLessThan(10); } finally { split.mockRestore(); }
  });
});

let root: HTMLElement | undefined;
afterEach(() => { if (root) { render(null, root); root.remove(); root = undefined; } vi.restoreAllMocks(); });

const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const type = (el: HTMLTextAreaElement, text: string) => act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
const click = (label: string) => act(async () => { (Array.from(need(root, "root").querySelectorAll("button")).find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label) as HTMLElement).click(); });

async function open(draft = draftOf("focus"), store = new Store(null)) {
  root = document.createElement("div");
  document.body.append(root);
  const host: Host = { store, fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {} };
  await act(async () => { render(h(App, { initial: draft, host }), need(root, "root")); });
  await click("Code");
  await vi.waitFor(() => {
    expect(need(root, "root").querySelector("textarea.code")).toBeTruthy();
    expect(need(root, "root").querySelector("iframe")).toBeTruthy();
  });
  return { editor: root.querySelector("textarea.code") as HTMLTextAreaElement, frame: need(root.querySelector("iframe"), "root.querySelector('iframe')") };
}

describe("a keystroke in a large draft", () => {
  it("does not serialise the sources for the preview", async () => {
    let d = draftOf("focus");
    d = setFile(d, "view", d.files.view + 'mini.call("focus.start.v1", {});\n'.repeat(3000));
    d = setFile(d, "worker", d.files.worker + "// pad\n".repeat(8000));
    const sources = Object.values(d.files).reduce((n, f) => n + f.length, 0);
    const { editor } = await open(d);
    const stringify = vi.spyOn(JSON, "stringify");
    await type(editor, `${editor.value}a`);
    const chars = stringify.mock.results.reduce((n, r) => n + (typeof r.value === "string" ? r.value.length : 0), 0);
    expect(sources).toBeGreaterThan(150_000);
    expect(chars).toBeLessThan(sources / 10);
  });
});

describe("typing, with the preview, the problems, the save and undo", () => {
  it("shows the text and the problems at once, the preview and the save after a pause, and undo puts it back", async () => {
    const set = vi.fn(async (_key: string, _value: unknown) => {});
    const store = new Store({ get: async () => undefined, set });
    const start = draftOf("focus");
    const { editor, frame } = await open(start, store);
    const first = need(frame.getAttribute("srcdoc"), "frame.getAttribute('srcdoc')");

    await type(editor, `${editor.value}\n// one`);
    await type(editor, `${editor.value}\n// two`);
    await type(editor, `${editor.value}\n// three`);
    expect(editor.value.endsWith("// three")).toBe(true);
    expect(frame.getAttribute("srcdoc")).toBe(first); // the pause has not passed: nothing rebuilt yet
    expect(set).not.toHaveBeenCalled();

    await wait(450);
    const typed = need(frame.getAttribute("srcdoc"), "frame.getAttribute('srcdoc')");
    expect(typed).toContain("// three");
    expect(typed).not.toBe(first);
    const saved = set.mock.calls.find(([key]) => String(key).startsWith("project:"));
    expect(JSON.stringify(saved?.[1])).toContain("// three");

    await click("Undo");
    expect(editor.value.endsWith("// three")).toBe(false);
    await wait(320);
    expect(frame.getAttribute("srcdoc")).not.toContain("// three");
  });

  it("updates the colour problem and the readiness check as the stylesheet is typed", async () => {
    const { editor } = await open();
    await click("Styles");
    const css = need(root, "root").querySelector("textarea.code") as HTMLTextAreaElement;
    expect(editor).toBe(css);
    expect(need(root, "root").querySelector(".ed-issues")).toBeNull();
    await type(css, `.x {\n  color: #ff0000;\n}\n${css.value}`);
    expect(need(root, "root").querySelector(".ed-issues")?.textContent).toContain("src/styles.css line 2 writes the colour #ff0000");
    await click("Check before sharing");
    expect(need(root, "root").textContent).toContain("Line 2: color uses #ff0000");
  });
});

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
