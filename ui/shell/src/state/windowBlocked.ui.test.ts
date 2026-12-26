// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { popOut, toasts } from "./store";

afterEach(() => { vi.restoreAllMocks(); toasts.value = []; });

it("a window the browser blocked can be opened from the note about it", () => {
  const open = vi.spyOn(window, "open").mockReturnValueOnce(null).mockReturnValue({ closed: false } as Window);
  popOut({ appId: "dev.mini.remote", viewId: "main" }, { keep: true });
  const note = toasts.value.at(-1);
  expect(note).toMatchObject({ text: "Your browser blocked the new window.", action: "Open it" });
  note?.onAction?.();
  expect(open).toHaveBeenCalledTimes(2);
  expect(String(open.mock.calls[1]?.[0])).toContain("pop=dev.mini.remote");
  expect(toasts.value).toHaveLength(1);
});
