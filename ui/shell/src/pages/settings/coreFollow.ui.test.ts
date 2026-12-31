// @vitest-environment happy-dom
// A row of Settings that shows a value the host keeps follows a change made somewhere else: the results of a search, the command bar,
// another window or the agent. It showed the old value until the page was opened again.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { eventTaps } from "../../state/store";
import { useCoreSettings } from "./core";

let root: HTMLElement;
beforeEach(() => { vi.useFakeTimers(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });
const say = (type: string) => { for (const tap of [...eventTaps]) tap({ type } as never); };

it("reads the settings again when the host says they changed, once for a run of changes", async () => {
  let start = "restore";
  const read = vi.spyOn(api, "coreSettings").mockImplementation(async () => ({ "general.startPage": start }));
  const Row = () => h("p", null, useCoreSettings().get("general.startPage", ""));
  act(() => render(h(Row, null), root));
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(root.textContent).toBe("restore");
  start = "home";
  await act(async () => { say("settings.changed"); say("settings.changed"); say("apps.changed"); await vi.advanceTimersByTimeAsync(100); });
  expect(root.textContent).toBe("home");
  expect(read).toHaveBeenCalledTimes(2);
  const taps = eventTaps.size;
  act(() => render(null, root));
  expect(eventTaps.size).toBe(taps - 1);
});
