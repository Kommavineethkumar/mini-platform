import { expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import * as clip from "../clipboard";
import { PeekCopy } from "./PeekCopy";

it("copies the link and briefly says Copied", async () => {
  const spy = vi.spyOn(clip, "copyText").mockResolvedValue(true);
  const root = document.createElement("div");
  document.body.appendChild(root);
  const props = { url: "https://fixture.example/a", tabId: "preview", isCurrent: () => true };
  await act(() => { render(h(PeekCopy, props), root); });
  const button = root.querySelector("button") as HTMLButtonElement;
  expect(button.getAttribute("aria-label")).toBe("Copy link");
  await act(async () => { button.click(); await Promise.resolve(); });
  expect(spy.mock.calls.map(([url]) => url)).toEqual(["https://fixture.example/a"]);
  expect(root.textContent).toContain("Copied");
  render(null, root); root.remove(); vi.restoreAllMocks();
});


it.each(["address", "tab", "round-trip", "close"] as const)("retires the copy receipt and pending fallback on a preview %s change", async how => {
  const root = document.body.appendChild(document.createElement("div"));
  let owns = () => true;
  let finish: (ok: boolean) => void = () => {};
  const spy = vi.spyOn(clip, "copyText").mockImplementation((_text, stillCurrent = () => true) => {
    owns = stillCurrent;
    return new Promise<boolean>(resolve => { finish = resolve; });
  });
  const draw = (tabId: string, url: string) => {
    const props = { tabId, url, isCurrent: () => true };
    return act(() => render(h(PeekCopy, props), root));
  };
  try {
    await draw("first", "https://fixture.example/a");
    await act(() => root.querySelector("button")?.click());
    expect(owns()).toBe(true);
    if (how === "close") await act(() => render(null, root));
    else if (how === "tab") await draw("second", "https://fixture.example/a");
    else {
      await draw("first", "https://fixture.example/b");
      if (how === "round-trip") await draw("first", "https://fixture.example/a");
    }
    expect(owns()).toBe(false);
    await act(async () => { finish(true); });
    expect(root.textContent).not.toContain("Copied");
    expect(spy).toHaveBeenCalledTimes(1);
  } finally { render(null, root); root.remove(); spy.mockRestore(); }
});
