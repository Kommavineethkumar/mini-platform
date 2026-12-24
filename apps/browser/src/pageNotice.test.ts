// A message about the page in front goes on Mini's own toast: what the Browser draws in the page area lies under a native page.
import { beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ toast: vi.fn(), listen: undefined as ((cmd: { name: string; args?: unknown }) => void) | undefined }));
vi.mock("./mini", () => ({ mini: { ui: { toast: h.toast }, on: (_name: string, fn: typeof h.listen) => { h.listen = fn; return () => {}; } } }));
const { sayOverPage } = await import("./pageNotice");
beforeEach(() => { h.toast.mockReset(); });

it("says it on Mini's own toast", () => {
  sayOverPage("These words are not on the page now.");
  expect(h.toast.mock.calls).toEqual([["These words are not on the page now."]]);
});

it("runs its button's step once, and not after a newer message", () => {
  const run = vi.fn(), press = () => h.listen?.({ name: "toast.action", args: { action: "Add a takeaway…" } });
  sayOverPage("Marked as read.", { label: "Add a takeaway…", run });
  expect(h.toast).toHaveBeenLastCalledWith("Marked as read.", "Add a takeaway…");
  press(); press();
  expect(run).toHaveBeenCalledTimes(1);
  sayOverPage("Marked as read.", { label: "Add a takeaway…", run });
  sayOverPage("These words are not on the page now.");
  press();
  expect(run).toHaveBeenCalledTimes(1);
});
