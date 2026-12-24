// @vitest-environment happy-dom
// A saved reply that cannot be read says so where it would stand, instead of a placeholder that never ends.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { answered, button, chat, chatView, run, said } from "./chatView";

let root: HTMLElement;
let end: () => void = () => undefined;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); end(); });

it("says that the reply could not be read, and Retry brings it in without asking the agent again", async () => {
  const v = await chatView();
  end = () => v.c.dispose();
  await v.seed(chat([said("m1", "What is due?"), answered("i1", "r1"), said("m2", "And tomorrow?"), answered("i2", "r2")], { lastRunId: "r2" }), [run("r1"), run("r2")]);
  v.unreadable.add("run:r1");
  await v.open("conv_1");
  const send = vi.spyOn(v.c, "send");
  await act(() => render(<Chat c={v.c} />, root));
  await vi.waitFor(() => expect(root.textContent).toContain("This saved reply could not be read."));
  expect(root.textContent).toContain("Reply of r2.");
  expect(root.textContent).not.toContain("Reply of r1.");

  v.unreadable.clear();
  await act(async () => { button("Retry reading reply", root).click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Reply of r1."));
  expect(root.textContent).not.toContain("could not be read");
  expect(send).not.toHaveBeenCalled();
});

it("says it once for several unread replies, over nothing, and one Retry brings them all in", async () => {
  const v = await chatView();
  end = () => v.c.dispose();
  await v.seed(chat([said("m1", "What is due?"), answered("i1", "r1"), said("m2", "And tomorrow?"), answered("i2", "r2")], { lastRunId: "r2" }), [run("r1"), run("r2")]);
  v.unreadable.add("run:r1").add("run:r2");
  await v.open("conv_1");
  await act(() => render(<Chat c={v.c} />, root));
  const unread = () => [...root.querySelectorAll(".ag-unread p")];
  await vi.waitFor(() => expect(unread().map((p) => p.textContent)).toEqual(Array(2).fill("This saved reply could not be read.")));
  expect(unread().map((p) => p.getAttribute("role"))).toEqual(["status", null]);
  await v.open("conv_1");
  expect(v.toasts).toEqual([]);

  v.unreadable.clear();
  await act(async () => { button("Retry reading reply", root).click(); });
  await vi.waitFor(() => { for (const r of ["r1", "r2"]) expect(root.textContent).toContain(`Reply of ${r}.`); });
  expect(unread()).toEqual([]);
});
