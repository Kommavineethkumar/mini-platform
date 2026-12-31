// @vitest-environment happy-dom
// Mini stops answering, and answers again: the regions that are always on the page say both, and a moment's break says neither.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { resetAnnouncements } from "../state/announce";
import { connection } from "../state/connection";
import { hostQuiet } from "../state/hostQuiet";
import { HOST_AWAY, HOST_BACK, HOST_LATE, HOST_SAID_MS } from "../state/hostSaid";
import { LiveRegions } from "./LiveRegions";

const root = document.createElement("div");
const heard = () => root.querySelector('[data-live="polite"]')?.textContent;
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); document.body.append(root); act(() => render(h(LiveRegions, {}), root)); });
afterEach(() => { act(() => render(null, root)); connection.value = "online"; hostQuiet.value = false; resetAnnouncements(); vi.useRealTimers(); });

it("says that Mini is not answering once it lasts, and that it is back", async () => {
  expect(heard()).toBe("");
  act(() => { connection.value = "reconnecting"; });
  await pass(HOST_SAID_MS - 1);
  expect(heard()).toBe("");
  await pass(1);
  expect(heard()).toBe(HOST_AWAY);
  act(() => { connection.value = "online"; });
  await pass(0);
  expect(heard()).toBe(HOST_BACK);
  act(() => { hostQuiet.value = true; });
  await pass(HOST_SAID_MS);
  expect(heard()).toBe(HOST_LATE);
});

it("says nothing of a break that is over within the moment", async () => {
  act(() => { connection.value = "reconnecting"; });
  await pass(HOST_SAID_MS / 2);
  act(() => { connection.value = "online"; });
  await pass(HOST_SAID_MS * 2);
  expect(heard()).toBe("");
});
