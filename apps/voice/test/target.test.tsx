// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { TargetSelector } from "../src/ui/Main";

it("lets the user pin a bot or return to the default agent", async () => {
  const onTarget = vi.fn();
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<TargetSelector bots={[{ id: "scout", title: "Scout" }]} target="" onTarget={onTarget} />, root));
  const selector = root.querySelector<HTMLSelectElement>('select[aria-label="Voice target"]')!;
  expect(selector.value).toBe("");
  await act(() => { selector.value = "scout"; selector.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(onTarget).toHaveBeenCalledWith("scout");
  await act(() => render(<TargetSelector bots={[{ id: "scout", title: "Scout" }]} target="scout" onTarget={onTarget} />, root));
  await act(() => { selector.value = ""; selector.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(onTarget).toHaveBeenLastCalledWith("");
  await act(() => render(null, root)); root.remove();
});
