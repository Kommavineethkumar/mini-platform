import { expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import * as clip from "../clipboard";
import { PeekCopy } from "./PeekCopy";

it("copies the link and briefly says Copied", async () => {
  const spy = vi.spyOn(clip, "copyText").mockResolvedValue(true);
  const root = document.createElement("div");
  document.body.appendChild(root);
  await act(() => { render(h(PeekCopy, { url: "https://fixture.example/a" }), root); });
  const button = root.querySelector("button") as HTMLButtonElement;
  expect(button.getAttribute("aria-label")).toBe("Copy link");
  await act(async () => { button.click(); await Promise.resolve(); });
  expect(spy).toHaveBeenCalledWith("https://fixture.example/a");
  expect(root.textContent).toContain("Copied");
  render(null, root); root.remove(); vi.restoreAllMocks();
});
