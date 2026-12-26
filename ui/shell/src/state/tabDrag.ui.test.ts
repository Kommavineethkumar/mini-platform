// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const at = vi.hoisted(() => ({ system: "linux" }));
vi.mock("@mini/kit", async (load) => ({ ...(await load<typeof import("@mini/kit")>()), platformKind: () => at.system }));
import { setTabDrag, tabDrag } from "./tabDrag";

const tab = { appId: "dev.mini.browser", tabId: "t1", url: "", title: "New tab", sourceInstance: "" };
const ended = vi.fn();
const move = (buttons: number) => window.dispatchEvent(new PointerEvent("pointermove", { buttons }));

beforeEach(() => { ended.mockClear(); at.system = "linux"; });
afterEach(() => setTabDrag(null));

it("keeps holding a tab on Linux, where the window loses its focus as the drag begins", () => {
  setTabDrag(tab, ended);
  window.dispatchEvent(new Event("blur"));
  move(1);
  expect(tabDrag.value).toEqual(tab);
  expect(ended).not.toHaveBeenCalled();
});

it("knows on Linux that a drag it heard no end of is over, once the pointer moves with nothing held", () => {
  setTabDrag(tab, ended);
  move(0);
  expect(tabDrag.value).toBeNull();
  expect(ended).toHaveBeenCalledTimes(1);
});

it("lets go when the window loses its focus on a Mac and on Windows, and not for a move", () => {
  for (const system of ["mac", "windows"]) {
    at.system = system;
    setTabDrag(tab, ended);
    move(0);
    expect(tabDrag.value).toEqual(tab);
    window.dispatchEvent(new Event("blur"));
    expect(tabDrag.value).toBeNull();
  }
});
