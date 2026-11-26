// @vitest-environment happy-dom
// Escape closes a panel from the moment it is on screen: the key is bound in a layout effect, not one that runs a frame later.
import { expect, it, vi } from "vitest";
import { render } from "preact";
import { Panel } from "../src/ui/bits";

it("closes on an Escape pressed right after the panel renders", () => {
  const host = document.createElement("div"); document.body.append(host);
  const onClose = vi.fn();
  render(<Panel label="Choose an app" onClose={onClose}><button type="button">One</button></Panel>, host);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(onClose).toHaveBeenCalledTimes(1);
  render(null, host);
});
