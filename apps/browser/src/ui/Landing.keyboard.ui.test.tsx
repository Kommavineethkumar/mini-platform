// Downloads land without a mouse: closing the strip, or taking a card out of it, never leaves the keyboard on the bare page.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { DEFAULT_SETTINGS } from "../core/types";

vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, viewInstance: () => "pane", viewId: () => "main", viewParams: () => ({}),
  mini: { app: { id: "dev.mini.browser" }, on: () => () => {}, cap: vi.fn(async () => ({})),
    kv: { get: async () => undefined, set: async () => {} },
    ui: { toast: vi.fn(), toastError: vi.fn() }, intents: { send: vi.fn(async () => ({ ok: true })) },
  },
}));
vi.mock("../tabActions", () => ({ copyText: vi.fn(async () => true) }));
const live = await import("../live");
const state = await import("../state");
const L = await import("../landing");
const { DownloadLanding } = await import("./Landing");

let root: HTMLElement;
const button = (name: string) => {
  const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.getAttribute("aria-label") === name || x.textContent?.trim() === name);
  if (!b) throw new Error(`no ${name}`);
  return b;
};
const finish = (name: string) => act(() => {
  live.noteDownload({ downloadId: name, state: "started", suggestedFilename: name }, { wvId: "w1" });
  live.noteDownload({ downloadId: name, state: "completed", path: `/fixture/${name}`, totalBytes: 1000 }, { wvId: "w1" });
});
const press = (b: HTMLElement) => act(async () => { b.click(); await new Promise((done) => setTimeout(done, 10)); });

beforeEach(async () => {
  live.downloads.value = []; L.resetLandingForTest();
  state.settings.value = { ...DEFAULT_SETTINGS, labsDownloads: true };
  document.body.innerHTML = '<div class="br-bar"><button aria-label="More">More</button><button aria-label="Star">Star</button></div>';
  root = document.body.appendChild(document.createElement("div"));
  await act(() => { render(h(DownloadLanding, {}), root); });
});
afterEach(() => { act(() => render(null, root)); document.body.innerHTML = ""; state.settings.value = { ...DEFAULT_SETTINGS }; });

it("gives the keyboard back to what it came from when the strip is closed", async () => {
  await finish("one.zip");
  button("Star").focus();
  const close = button("Close the downloads strip");
  close.focus();
  await press(close);
  expect(root.querySelector(".dl-land")).toBeNull();
  expect(document.activeElement).toBe(button("Star"));
});

it("goes to the bar when the last card is put on the shelf and nothing had the keyboard before", async () => {
  await finish("one.zip");
  button("Put one.zip on the shelf").focus();
  await press(button("Put one.zip on the shelf"));
  expect(root.querySelector(".dl-land")).toBeNull();
  expect(document.activeElement).toBe(button("More"));
});

it("goes on to the next card when one of several is put on the shelf", async () => {
  await finish("one.zip");
  await finish("two.zip");
  button("Put two.zip on the shelf").focus();
  await press(button("Put two.zip on the shelf"));
  await vi.waitFor(() => expect(document.activeElement?.closest("[data-download]")?.textContent).toContain("one.zip"));
});
