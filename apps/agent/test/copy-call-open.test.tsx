// @vitest-environment happy-dom
// Copy as call the other way round, from the Agent (frontier.html#copy-as-call, "paste a line into Mini"; LABS-BUILT.md "Copy as
// call"): with the shell's `labs.copycall` on and the view inside Mini's shell, a tool step's line and a message's code block that
// holds one `mini call` line get "Open in the bar", which only asks the shell to put the line in ⌘K's bar (`calls.open {line}`).
// Nothing here runs anything: the shell's palette and its confirm step do the rest (ui/shell/src/frame/callOpen.ts).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionInfo } from "@mini/types";
import type { Step } from "../src/core/types";
import { CALLS_OPEN, isCallLine, openInBar, setCopyCall } from "../src/ui/copyCall";
import { Markdown } from "../src/ui/markdown";
import { StepRow } from "../src/ui/parts";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const NOTE = {
  id: "notes.create.v1", title: "Create note", sideEffect: "write", handler: "ui", appId: "dev.mini.notes", appName: "Notes",
  input: { type: "object", required: ["title"], properties: { title: { type: "string" } } },
} as unknown as ActionInfo;
const step: Step = { id: "s1", kind: "tool", action: "notes.create.v1", title: "Create note", status: "ok", startedAt: 1, input: { title: "Secret plans" }, output: { id: "n1" } } as Step;

describe("which text is one line", () => {
  it("takes one mini call, with a copied prompt or joined lines", () => {
    expect(isCallLine("mini call notes.list.v1")).toBe(true);
    expect(isCallLine(`$ mini call notes.create.v1 '{"title":"<title>"}'`)).toBe(true);
    expect(isCallLine("mini call notes.create.v1 \\\n  '{\"title\":\"a\"}'")).toBe(true);
  });

  it("refuses anything else: other commands, two lines, a bare mini call, too long", () => {
    expect(isCallLine("npm install")).toBe(false);
    expect(isCallLine("mini serve")).toBe(false);
    expect(isCallLine("mini call")).toBe(false);
    expect(isCallLine("mini call notes.list.v1\nmini call notes.list.v1")).toBe(false);
    expect(isCallLine("mini call notes.list.v1\n{\"ok\":true}")).toBe(false);
    expect(isCallLine(`mini call x '${"a".repeat(20_000)}'`)).toBe(false);
  });

  it("asks the shell with the line alone, and not for anything else", () => {
    const postMessage = vi.fn();
    expect(openInBar("  mini call notes.list.v1  ", { postMessage })).toBe(true);
    expect(postMessage).toHaveBeenCalledWith({ mini: 1, type: CALLS_OPEN, line: "mini call notes.list.v1" }, "*");
    expect(openInBar("rm -rf ~", { postMessage })).toBe(false);
    expect(openInBar("mini call notes.list.v1", null)).toBe(false);
    expect(postMessage).toHaveBeenCalledTimes(1);
  });
});

describe("in the Agent, inside Mini's shell", () => {
  let root: HTMLElement;
  const parent = { postMessage: vi.fn() };
  const asked = () => parent.postMessage.mock.calls.map((c) => c[0]).filter((m) => m?.type === CALLS_OPEN);
  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    Object.defineProperty(window, "parent", { value: parent, configurable: true });
    parent.postMessage.mockClear();
  });
  afterEach(() => {
    render(null, root);
    root.remove();
    setCopyCall(false);
    Object.defineProperty(window, "parent", { value: window, configurable: true });
  });

  const openBtn = () => root.querySelector<HTMLButtonElement>("button.md-call-open");

  it("a code block with one line gets Open in the bar, only while the lab is on", async () => {
    const text = "Run this:\n\n```sh\n$ mini call notes.list.v1\n```\n";
    await act(() => render(<Markdown text={text} />, root));
    expect(openBtn()).toBeNull();
    await act(() => setCopyCall(true));
    const b = must(openBtn(), "open button");
    expect(b.getAttribute("aria-label")).toBe("Open this line in the bar. Nothing runs until you confirm there.");
    await act(() => { b.click(); });
    expect(asked()).toEqual([{ mini: 1, type: CALLS_OPEN, line: "$ mini call notes.list.v1" }]);
    await act(() => setCopyCall(false));
    expect(openBtn()).toBeNull();
  });

  it("a block that is not one mini call line gets none", async () => {
    setCopyCall(true);
    await act(() => render(<Markdown text={"```sh\nmini call a.b\nmini call c.d\n```\n\n```\nls -la\n```\n"} />, root));
    expect(openBtn()).toBeNull();
    expect(root.querySelectorAll("button.md-copy").length).toBe(2);
  });

  it("an opened tool step's line opens in the bar with its placeholders, never what the Agent sent", async () => {
    setCopyCall(true);
    await act(() => render(<StepRow step={step} c={{ state: { runs: {}, actions: [NOTE] } } as never} />, root));
    await act(() => { must(root.querySelector<HTMLButtonElement>("button.step"), "step").click(); });
    const box = must(root.querySelector('[data-testid="step-call"]'), "call box");
    const b = must([...box.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.includes("Open in the bar")), "open button");
    await act(() => { b.click(); });
    expect(asked()).toEqual([{ mini: 1, type: CALLS_OPEN, line: `mini call notes.create.v1 '{"title":"<title>"}'` }]);
    expect(JSON.stringify(asked())).not.toContain("Secret");
    expect(must(box.querySelector('[role="status"]'), "status").textContent).toBe("Asked Mini to open it in the bar. Fill in the values there; nothing runs until you confirm.");
  });

  it("outside the shell nothing offers to open the bar", async () => {
    Object.defineProperty(window, "parent", { value: window, configurable: true });
    setCopyCall(true);
    await act(() => render(<Markdown text={"```\nmini call notes.list.v1\n```"} />, root));
    expect(openBtn()).toBeNull();
  });
});
