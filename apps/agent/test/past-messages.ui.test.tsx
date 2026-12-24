// @vitest-environment happy-dom
// Up in an empty message box brings back what was said earlier in the chat; typed words are never replaced.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { leavesText, pastMessages, recallStep } from "../src/ui/pastMessages";
import { answered, chat, chatView, must, press, run, said, type } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); });

const box = () => must(root.querySelector<HTMLTextAreaElement>("#ag-input"), "the message box");
const key = async (k: string) => { await press(box(), k); await act(async () => { await new Promise((r) => requestAnimationFrame(() => r(undefined))); }); };
const start = async (last = "Third") => {
  const v = await chatView();
  end = () => v.c.dispose();
  await v.seed(chat([said("m1", "First"), answered("r1", "run_1"), said("m2", "Second"), said("m3", "Second"), said("m4", last)]), [run("run_1")]);
  await act(() => render(<Chat c={v.c} />, root));
  await v.open("conv_1");
  await vi.waitFor(() => expect(box().readOnly).toBe(false));
  return v;
};

it("walks back with Up and forward with Down, as far as the empty box", async () => {
  const v = await start();
  await key("ArrowUp");
  expect(box().value).toBe("Third");
  await key("ArrowUp");
  expect(box().value).toBe("Second");
  await key("ArrowUp");
  expect(box().value).toBe("First");
  await key("ArrowUp");
  expect(box().value).toBe("First");
  await key("ArrowDown");
  await key("ArrowDown");
  expect(box().value).toBe("Third");
  expect(await v.c.draftOf("conv_1")).toBe("Third");
  await key("ArrowDown");
  expect(box().value).toBe("");
});

it("never replaces typed words, nor an earlier message once it was changed", async () => {
  await start();
  await type(box(), "My own words");
  await key("ArrowUp");
  expect(box().value).toBe("My own words");
  await type(box(), "");
  await key("ArrowUp");
  await type(box(), "Third, but shorter");
  await key("ArrowUp");
  await key("ArrowDown");
  expect(box().value).toBe("Third, but shorter");
});

it("goes on past an earlier message that opens the command list", async () => {
  await start("/re");
  await key("ArrowUp");
  expect(box().value).toBe("/re");
  await key("ArrowUp");
  expect(box().value).toBe("Second");
});

it("leaves the caret its keys inside a longer message", () => {
  expect(leavesText("one\ntwo", 5, 5, true)).toBe(false);
  expect(leavesText("one\ntwo", 2, 2, true)).toBe(true);
  expect(leavesText("a long line that wraps", 9, 9, true)).toBe(false);
  expect(leavesText("one", 0, 3, true)).toBe(false);
  expect(pastMessages([{ kind: "note", text: "x" }, { kind: "user", text: " a " }, { kind: "run" }, { kind: "user", text: "a" }, { kind: "user", text: "" }])).toEqual(["a"]);
  expect(recallStep([], { text: "", from: 0, to: 0 }, undefined, true)).toBeUndefined();
  expect(recallStep(["a"], { text: "", from: 0, to: 0 }, undefined, false)).toBeUndefined();
});
