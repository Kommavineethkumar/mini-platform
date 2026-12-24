// @vitest-environment happy-dom
// What the Agent's motion is decided by: which message was just sent, which checklist items were just done, and a key
// that follows an attachment and not its place in the row.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import type { TodoItem } from "../src/core/types";
import { TodoList } from "../src/ui/common";
import { JUST_SENT_MS, justSent, keyOf, newlyDone } from "../src/ui/motion";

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
