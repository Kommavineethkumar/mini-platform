// A message while a web page is in front goes on Mini's own toast: what the Browser draws in the page area lies under a native page.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn(), listen: undefined as ((cmd: { name: string; args?: unknown }) => void) | undefined }));
vi.mock("./mini", () => ({ mini: { ui: { toast: h.toast, toastError: h.toastError }, on: (_name: string, fn: typeof h.listen) => { h.listen = fn; return () => {}; } } }));
const { sayOverPage, saysNotDone, setPageInFront } = await import("./pageNotice");
const { quietToast, toasts } = await import("./live");
const label = (n = 0) => h.toast.mock.calls.at(-1 - n)?.[1] as string;
const press = (action: string) => h.listen?.({ name: "toast.action", args: { action } });
let off = () => {};
beforeEach(() => { h.toast.mockReset(); h.toastError.mockReset(); toasts.value = []; });
afterEach(() => off());

it("says it on Mini's own toast, with the failure mark when something was not done", () => {
  sayOverPage("Marked as read.");
  sayOverPage("Browser couldn’t read this selection. Try again, or select the text again.");
  expect(h.toast.mock.calls).toEqual([["Marked as read."]]);
  expect(h.toastError.mock.calls).toEqual([["Browser couldn’t read this selection. Try again, or select the text again."]]);
});

it("knows a refusal from a result by its words", () => {
  for (const t of ["Couldn’t start that download again.", "Mini can't reach this video now.", "Browser could not copy to the clipboard.", "Wait for this page to finish loading, then try again.", "Select some text on the page first."]) expect(saysNotDone(t), t).toBe(true);
  for (const t of ["Saved.", "Pinned", "Card added. Rest the pointer on a tab of a.example to see it.", "news.example won’t show in Recent", "Notes were added."]) expect(saysNotDone(t), t).toBe(false);
});

it("runs the step of the toast that was pressed, once, also when two buttons say the same", () => {
  const first = vi.fn(), second = vi.fn();
  sayOverPage("Stopped watching “A”.", { label: "Undo", run: first });
  sayOverPage("Note deleted", { label: "Undo", run: second });
  sayOverPage("Saved.");
  const [a, b] = [h.toast.mock.calls[0]![1], h.toast.mock.calls[1]![1]] as string[];
  expect([a, b].map((l) => l!.replace(/\u2060/g, ""))).toEqual(["Undo", "Undo"]);
  expect(a).not.toBe(b);
  press("Undo"); // another part's own Undo
  expect(first).not.toHaveBeenCalled();
  press(a!); press(a!);
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).not.toHaveBeenCalled();
  press(b!);
  expect(second).toHaveBeenCalledTimes(1);
});

it("a quiet toast goes over the page while one is in front, and stays in the Browser otherwise", () => {
  let front = true;
  off = setPageInFront(() => front);
  const undo = vi.fn();
  quietToast("Note deleted", { label: "Undo", run: undo });
  expect(toasts.value).toEqual([]);
  press(label());
  expect(undo).toHaveBeenCalledTimes(1);
  front = false;
  quietToast("Saved.");
  expect(toasts.value.map((t) => t.text)).toEqual(["Saved."]);
  expect(h.toast).toHaveBeenCalledTimes(1);
});
