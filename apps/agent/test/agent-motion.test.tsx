// @vitest-environment happy-dom
// What the Agent's motion is decided by: which message was just sent, which checklist items were just done, and a key
// that follows an attachment and not its place in the row.
import { render } from "preact";
import { act } from "preact/test-utils";
import { useRef } from "preact/hooks";
import { applyMotion, markActed } from "@mini/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TodoItem } from "../src/core/types";
import { TodoList } from "../src/ui/common";
import { JUST_SENT_MS, justSent, keyOf, newlyDone, useAnswerEnds, useArrive, useRoom, useSwapRoom, useWordsLand } from "../src/ui/motion";

const el = document.createElement("div");
afterEach(() => { render(null, el); });
const show = (items: Partial<TodoItem>[]) => act(() => { render(<TodoList items={items as TodoItem[]} />, el); });
const ticked = () => [...el.querySelectorAll("li[data-ticked] .t")].map((x) => x.textContent);

describe("a message that was just sent", () => {
  it("is one from this moment, not one read back with an older chat", () => {
    expect(justSent(10_000, 10_300)).toBe(true);
    expect(justSent(10_000, 10_000 + JUST_SENT_MS)).toBe(false);
    expect(justSent(10_000 + JUST_SENT_MS * 2, 10_000)).toBe(false);
  });
});

describe("an answer that ended", () => {
  const proto = HTMLElement.prototype as unknown as { animate?: unknown };
  const was = proto.animate;
  let faded: string[] = [];
  beforeEach(() => { document.body.append(el); faded = []; proto.animate = function (this: HTMLElement) { faded.push(this.className); return {}; }; });
  afterEach(() => { proto.animate = was; el.remove(); });
  function Under({ at }: { at?: number }) {
    const foot = useRef<HTMLDivElement>(null);
    useAnswerEnds(foot, at);
    return <><div class="msg-agent" /><div class="ag-sources" /><div class="run-result" /><div ref={foot} class="run-foot" /></>;
  }
  it("brings its buttons, what it made and its sources in where they stand, and never the words", () => {
    act(() => { render(<Under at={Date.now()} />, el); });
    expect(faded).toEqual(["run-foot", "run-result", "ag-sources"]);
  });
  it("with an older chat they are simply there", () => {
    act(() => { render(<Under at={Date.now() - 60_000} />, el); });
    act(() => { render(null, el); });
    act(() => { render(<Under />, el); });
    expect(faded).toEqual([]);
  });
});

describe("a checklist item that was just done", () => {
  it("is one seen before in another state", () => {
    const before = new Map([["a", "in_progress"], ["b", "done"]]);
    expect([...newlyDone(before, new Map([["a", "done"], ["b", "done"], ["c", "done"]]))]).toEqual(["a"]);
    expect(newlyDone(undefined, new Map([["a", "done"]])).size).toBe(0);
  });

  it("is marked in the list, stays marked while it is done, and is not marked again when the list is opened", () => {
    show([{ id: "a", text: "Look", status: "done" }, { id: "b", text: "Read", status: "in_progress" }]);
    expect(ticked()).toEqual([]);
    show([{ id: "a", text: "Look", status: "done" }, { id: "b", text: "Read", status: "done" }]);
    expect(ticked()).toEqual(["Read"]);
    show([{ id: "a", text: "Look", status: "done" }, { id: "b", text: "Read", status: "done" }]);
    expect(ticked()).toEqual(["Read"]);
    const head = el.querySelector<HTMLButtonElement>(".todo-head");
    act(() => head?.click());
    act(() => head?.click());
    expect(ticked()).toEqual([]);
  });
});

describe("the key of an attachment", () => {
  it("belongs to the attachment, so the one taken away is the one that leaves", () => {
    const a = { label: "a" }, b = { label: "b" };
    const [ka, kb] = [keyOf(a), keyOf(b)];
    expect(ka).not.toBe(kb);
    expect([b].map(keyOf)).toEqual([kb]);
  });
});

describe("what a press opens, replaces or puts in the message box", () => {
  const proto = HTMLElement.prototype as unknown as { animate?: unknown };
  let moved: string[] = [];
  /** A key in a text field: whatever changes next was not pressed for. */
  const typed = () => {
    const box = document.createElement("input");
    document.body.append(box);
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
    box.remove();
  };
  beforeEach(() => {
    moved = [];
    proto.animate = function (this: HTMLElement, frames: Keyframe[]) { moved.push(`${this.id}:${frames[0]?.opacity ?? "slides"}`); return { cancel() {}, finish() {}, addEventListener() {}, removeEventListener() {} }; };
    // Layout stand-in: a line of 20 px each, and the box to edit in is three.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      let y = 0;
      for (const x of document.querySelectorAll<HTMLElement>("[data-line]")) { if (x === this) break; y += 20 * Number(x.dataset.line); }
      const height = 20 * Number(this.dataset.line ?? 1);
      return { left: 0, top: y, right: 100, bottom: y + height, width: 100, height, x: 0, y, toJSON: () => ({}) } as DOMRect;
    });
    document.body.append(el);
    applyMotion("full");
    typed();
  });
  afterEach(() => { render(null, el); el.remove(); delete proto.animate; vi.restoreAllMocks(); });

  function Message({ editing }: { editing: boolean }) {
    const said = useRef<HTMLDivElement>(null), form = useRef<HTMLFormElement>(null);
    useSwapRoom(() => form.current ?? said.current, editing ? "edit" : "said");
    return editing ? <form ref={form} id="form" data-line="3" /> : <div ref={said} id="said" data-line="1" />;
  }
  const thread = (editing: boolean) => act(() => { render(<div><div><Message editing={editing} /></div><p id="answer" data-line="1">Answer</p></div>, el); });

  it("slides the answer under a message that becomes a box to edit, and back", () => {
    thread(false);
    markActed();
    thread(true);
    expect(moved).toEqual(["answer:slides", "form:0"]);
    moved = [];
    markActed();
    thread(false);
    expect(moved).toEqual(["answer:slides", "said:0"]);
  });

  it("leaves everything where it is when a run that started closed the box", () => {
    markActed();
    thread(true);
    typed();
    moved = [];
    thread(false);
    expect(moved).toEqual([]);
  });

  function Panel() {
    const ref = useRef<HTMLDivElement>(null);
    useArrive(ref);
    return <div ref={ref} id="panel" data-line="1" />;
  }
  it("settles a panel that a press brought up, and not one that was there from the start", () => {
    act(() => { render(<Panel />, el); });
    expect(moved).toEqual([]);
    act(() => { render(null, el); });
    markActed();
    act(() => { render(<Panel />, el); });
    expect(moved).toEqual(["panel:0"]);
  });

  function Box({ words, beside }: { words: number; beside: boolean }) {
    const ref = useRef<HTMLDivElement>(null);
    useWordsLand(ref, words, beside);
    return <div ref={ref} id="box" data-line="1" />;
  }
  it("shows where a quote went, and only dims a box that held words already", () => {
    act(() => { render(<Box words={0} beside={false} />, el); });
    markActed();
    act(() => { render(<Box words={1} beside={false} />, el); });
    act(() => { render(<Box words={2} beside={true} />, el); });
    expect(moved).toEqual(["box:0", "box:0.4"]);
    typed();
    act(() => { render(<Box words={3} beside={false} />, el); });
    expect(moved).toHaveLength(2);
  });

  function Answers({ rows }: { rows: string[] }) {
    const room = useRoom(rows.length ? "answers" : "");
    return <div><div ref={room} class="ag-room">{rows.length > 0 && <section id="answers" data-line="2" />}</div><p id="chat" data-line="1">The chat</p></div>;
  }
  it("brings answers in over the chat, and closes up when the last one goes, but only for a press", () => {
    const show = (rows: string[]) => act(() => { render(<Answers rows={rows} />, el); });
    show([]);
    show(["a"]);
    expect(moved).toEqual([]);
    markActed();
    show([]);
    expect(moved).toEqual(["chat:slides"]);
    show(["b"]);
    expect(moved).toEqual(["chat:slides", "chat:slides", "answers:0"]);
  });

  it("settles the checklist over the message box when its heading is pressed, and not when it folds because its run ended", () => {
    const list = (folded: boolean) => act(() => { render(<div><TodoList folded={folded} items={[{ id: "a", text: "Look", status: "done" }] as TodoItem[]} /><p id="box" data-line="1" /></div>, el); });
    list(false);
    markActed();
    list(true);
    expect(moved).toEqual([]);
    act(() => { el.querySelector<HTMLButtonElement>(".todo-head")?.click(); });
    expect(moved).toEqual([":0.4"]);
  });
});
