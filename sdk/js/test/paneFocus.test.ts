// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { installPaneFocus } from "../src/paneFocus";

it("says so for each press the person makes, also where the app stops the event, and never for a script's", () => {
  const post = vi.fn(), b = document.body.appendChild(document.createElement("button"));
  b.addEventListener("pointerdown", (e) => e.stopPropagation());
  const stop = installPaneFocus(post, document);
  const press = (own: boolean) => { const e = new Event("pointerdown", { bubbles: true }); Object.defineProperty(e, "isTrusted", { value: own }); b.dispatchEvent(e); };
  press(false);
  expect(post).not.toHaveBeenCalled();
  press(true); press(true);
  expect(post).toHaveBeenCalledTimes(2);
  stop(); press(true);
  expect(post).toHaveBeenCalledTimes(2);
});
