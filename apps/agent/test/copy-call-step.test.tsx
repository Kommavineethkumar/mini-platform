// @vitest-environment happy-dom
// Copy as call, a run step's tool call (frontier.html#copy-as-call; LABS-BUILT.md "Copy as call"): with the shell's
// `labs.copycall` on, an opened tool step shows the `mini call` line of the action it called, placeholders only and never
// what the Agent sent, with Copy. Off, a loop tool, a local agent's report or an action gone from the catalog show nothing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionInfo } from "@mini/types";
import type { Step } from "../src/core/types";
import { COPYCALL_COMMAND, copyCallOn, placeholderFor, setCopyCall, stepCallLine, watchCopyCall } from "../src/ui/copyCall";
import { StepRow } from "../src/ui/parts";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const NOTE: ActionInfo = {
  id: "notes.create.v1", title: "Create note", sideEffect: "write", handler: "ui", appId: "dev.mini.notes", appName: "Notes",
  input: {
    type: "object", required: ["title"],
    properties: { title: { type: "string" }, body: { type: "string" }, pinned: { type: "boolean" }, color: { enum: ["red", "blue"] }, count: { type: "integer" }, tags: { type: "array", items: { type: "string" } } },
  },
} as unknown as ActionInfo;
const LIST: ActionInfo = { id: "notes.list.v1", title: "List notes", sideEffect: "none", handler: "ui", appId: "dev.mini.notes", appName: "Notes" } as unknown as ActionInfo;

const SECRET = "Quarterly numbers for Priya at /Users/vinny/private.txt";
const step = (over: Partial<Step> = {}): Step => ({
  id: "s1", kind: "tool", action: "notes.create.v1", title: "Create note", status: "ok", startedAt: 1,
  input: { title: SECRET, body: SECRET, color: "red", "priya@acme.test": SECRET }, output: { id: "n1" }, ...over,
});

describe("the line (pure)", () => {
  it("takes the keys the step sent that the schema declares, in schema order, every value a placeholder", () => {
    const line = must(stepCallLine(step(), [NOTE]), "call line");
    expect(line).toBe(`mini call notes.create.v1 '{"title":"<title>","body":"<body>","color":"<red|blue>"}'`);
    expect(line).not.toContain("Quarterly");
    expect(line).not.toContain("priya");
    expect(line).not.toContain("/Users");
  });

  it("adds a required key the step left out, and is bare when nothing is sent or declared", () => {
    expect(stepCallLine(step({ input: { pinned: true, count: 3, tags: ["a"] } }), [NOTE])).toBe(`mini call notes.create.v1 '{"title":"<title>","pinned":<pinned>,"count":<count>,"tags":<tags>}'`);
    expect(stepCallLine(step({ action: "notes.list.v1", input: { limit: 5 } }), [LIST])).toBe("mini call notes.list.v1");
  });

  it("quotes a placeholder by its type", () => {
    expect(placeholderFor("name", { type: ["string", "null"] })).toBe(`"<name>"`);
    expect(placeholderFor("n", { type: "number" })).toBe("<n>");
    expect(placeholderFor("o", { properties: {} })).toBe("<o>");
    expect(placeholderFor("x", undefined)).toBe(`"<x>"`);
  });

  it("makes no line for an action gone from the catalog, a loop tool, a fan-out, a model turn or a local agent's report", () => {
    expect(stepCallLine(step(), [])).toBeNull();
    expect(stepCallLine(step({ virtual: "ask" }), [NOTE])).toBeNull();
    expect(stepCallLine(step({ virtualKind: "fanout" }), [NOTE])).toBeNull();
    expect(stepCallLine(step({ kind: "model" }), [NOTE])).toBeNull();
    expect(stepCallLine(step({ kind: "agent", action: "local_agent.tool" }), [NOTE])).toBeNull();
    expect(stepCallLine(step({ action: "local_agent.tool" }), [{ ...NOTE, id: "local_agent.tool" }])).toBeNull();
  });
});

describe("the shell's word", () => {
  afterEach(() => setCopyCall(false));
  it("turns on and off only on the shell's labs.copycall command", () => {
    let fn: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const off = vi.fn();
    const stop = watchCopyCall({ on: (_ev, f) => { fn = f; return off; } });
    must(fn, "command listener")({ name: "palette.ask", args: { on: true } });
    expect(copyCallOn()).toBe(false);
    must(fn, "command listener")({ name: COPYCALL_COMMAND, args: { on: true } });
    expect(copyCallOn()).toBe(true);
    must(fn, "command listener")({ name: COPYCALL_COMMAND, args: { on: "yes" } });
    expect(copyCallOn()).toBe(false);
    stop();
    expect(off).toHaveBeenCalled();
  });
});

describe("in an opened step", () => {
  let root: HTMLElement;
  const writeText = vi.fn(async (_s: string) => {});
  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    writeText.mockClear();
  });
  afterEach(() => { render(null, root); root.remove(); setCopyCall(false); });

  const c = { state: { runs: {}, actions: [NOTE] } };
  const open = async () => {
    await act(() => render(<StepRow step={step()} c={c as never} />, root));
    await act(() => { must(root.querySelector<HTMLButtonElement>("button.step"), "step button").click(); });
  };
  const callBox = () => root.querySelector('[data-testid="step-call"]');

  it("shows nothing while the lab is off", async () => {
    await open();
    expect(root.querySelector(".step-detail")).not.toBeNull();
    expect(callBox()).toBeNull();
  });

  it("shows the line with Copy when the shell turns it on, copies it and runs nothing", async () => {
    await open();
    await act(() => setCopyCall(true));
    const box = must(callBox(), "call box");
    expect(box.textContent).toContain("Run it from a terminal");
    const code = must(box.querySelector("code"), "code");
    expect(code.textContent).toBe(`mini call notes.create.v1 '{"title":"<title>","body":"<body>","color":"<red|blue>"}'`);
    const copy = must(box.querySelector<HTMLButtonElement>("button"), "copy button");
    expect(copy.getAttribute("aria-label")).toBe("Copy the call line for Create note");
    expect(copy.getAttribute("aria-describedby")).toBe(code.id);
    await act(async () => { copy.click(); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledWith(code.textContent);
    expect(must(box.querySelector('[role="status"]'), "status").textContent).toBe("Copied the call line.");
    // The step's own values are still where they were (the Input view); the line holds none of them.
    expect(code.textContent).not.toContain("Quarterly");
    await act(() => setCopyCall(false));
    expect(callBox()).toBeNull();
  });

  it("says so when the clipboard refuses", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    setCopyCall(true);
    await open();
    await act(async () => { must(must(callBox(), "call box").querySelector<HTMLButtonElement>("button"), "copy button").click(); await Promise.resolve(); await Promise.resolve(); });
    expect(must(must(callBox(), "call box").querySelector('[role="status"]'), "status").textContent).toBe("Mini could not copy that. Select the line and copy it.");
  });
});
