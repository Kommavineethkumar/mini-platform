// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { OfferLine } from "./offerLine";

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(() => render(null, root)); });

it("says its words, does the one thing, and is put away by “Not now” or Escape with the keyboard's place kept", async () => {
  const act1 = vi.fn(), no = vi.fn();
  await act(() => render(<><OfferLine onAct={act1} onNotNow={no} returnFocus={() => document.getElementById("next")}>Do this every week?</OfferLine><button type="button" id="next">Next</button></>, root));
  const [set, x] = [...root.querySelectorAll<HTMLButtonElement>(".mini-offer button")];
  expect(root.querySelector(".mini-offer")?.textContent).toContain("Do this every week?");
  expect(set?.textContent).toBe("Set it up…");
  expect(set?.classList.contains("primary")).toBe(false);
  expect(x?.getAttribute("aria-label")).toBe("Not now");
  await act(() => set?.click());
  expect(act1).toHaveBeenCalledTimes(1);
  expect(no).not.toHaveBeenCalled();
  x?.focus();
  await act(() => x?.click());
  expect(no).toHaveBeenCalledTimes(1);
  expect(document.activeElement?.id).toBe("next");
  set?.focus();
  await act(() => { set?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(no).toHaveBeenCalledTimes(2);
});
it("can say what its x means, and carry one more quiet button after the first", async () => {
  await act(() => render(<OfferLine onAct={() => {}} onNotNow={() => {}} notNow="Not for this page" more={<button type="button">Stop offering</button>}>Watch this page?</OfferLine>, root));
  expect([...root.querySelectorAll(".mini-offer button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Set it up…", "Stop offering", "Not for this page"]);
});
