// @vitest-environment happy-dom
// A page of Builder whose code did not come (Mini was restarting, the connection was gone) is asked for again until it is there.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AGAIN_MS, useLazy } from "../src/ui/useLazy";

let root: HTMLElement;
beforeEach(() => { vi.useFakeTimers(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it("asks again until the page is there, once at a time for everything that waits for it", async () => {
  let up = false;
  const load = vi.fn(async () => { if (!up) throw new TypeError("Failed to fetch dynamically imported module"); return { title: "Export" }; });
  const Page = () => h("p", null, useLazy(load, true)?.title ?? "Loading");
  await act(async () => { render(h("div", null, h(Page, null), h(Page, null)), root); });
  await wait(0);
  expect(root.textContent).toBe("LoadingLoading");
  expect(load).toHaveBeenCalledTimes(1);
  up = true;
  await wait(AGAIN_MS);
  await wait(0);
  expect(root.textContent).toBe("ExportExport");
  expect(load).toHaveBeenCalledTimes(2);
});

it("stops asking once nobody looks at it", async () => {
  const load = vi.fn(async () => { throw new TypeError("no"); });
  const Page = ({ on }: { on: boolean }) => h("p", null, useLazy(load, on) ? "there" : "Loading");
  await act(async () => { render(h(Page, { on: true }), root); });
  await wait(0);
  await act(async () => { render(h(Page, { on: false }), root); });
  await wait(AGAIN_MS * 3);
  expect(load).toHaveBeenCalledTimes(1);
});
