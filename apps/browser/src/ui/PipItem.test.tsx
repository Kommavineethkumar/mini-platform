// @vitest-environment happy-dom
// "Picture in picture" in the page menu (Labs, `labsPlayer`): there only with the switch on, a video playing and a page that can.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const offer = vi.fn(), toggle = vi.fn();
vi.mock("../player", () => ({ pipOffer: (...a: unknown[]) => offer(...a), togglePip: (...a: unknown[]) => toggle(...a) }));
const { settings } = await import("../state");
const { PipItem } = await import("./PipItem");

const root = document.createElement("div");
document.body.appendChild(root);
const done = vi.fn();
const draw = async () => { await act(async () => { render(<PipItem tabId="t1" onDone={done} />, root); }); await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const row = () => root.querySelector<HTMLElement>('[role="menuitem"]');
beforeEach(() => { offer.mockReset().mockResolvedValue("can"); toggle.mockReset(); done.mockReset(); settings.value = { ...settings.value, labsPlayer: true }; });
afterEach(() => { act(() => render(null, root)); settings.value = { ...settings.value, labsPlayer: false }; });

it("off, no page is asked and no row shows", async () => {
  settings.value = { ...settings.value, labsPlayer: false };
  await draw();
  expect(row()).toBeNull();
  expect(offer).not.toHaveBeenCalled();
});
it("no row where the page can't", async () => {
  offer.mockResolvedValue(undefined);
  await draw();
  expect(row()).toBeNull();
});
it("opens it, and says Leave while it is open", async () => {
  await draw();
  expect(row()?.textContent).toBe("Picture in picture");
  await act(async () => { row()?.click(); await new Promise((r) => setTimeout(r, 10)); });
  expect([done.mock.calls.length, toggle.mock.calls[0]]).toEqual([1, ["t1", true]]);
  act(() => render(null, root));
  offer.mockResolvedValue("on");
  await draw();
  expect(row()?.textContent).toBe("Leave picture in picture");
});
