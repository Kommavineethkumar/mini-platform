// @vitest-environment happy-dom
// An app that repeats the same `setTitle` (terminals and progress-style apps send it often) does not replace the shared `titles`
// map: every tab, the dock and the remote sync read the whole map, so each write re-rendered them all.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { effect } from "@preact/signals";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { AppFrame } from "./AppFrame";
import { frameById } from "./bridge";
import { api } from "../api/client";
import * as client from "../api/client";
import { layout, titles, toasts, winW } from "../state/store";

const appId = "dev.mini.term";
const item = { id: "t1", appId, viewId: "main", slot: "pane" as const };
const app = { id: appId, version: "1.0.0", enabled: true, manifest: { name: "Term", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as unknown as InstalledApp;
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  layout.value = { mode: 1, items: [item] }; winW.value = 1600;
  titles.value = {};
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); titles.value = {}; vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("writes titles only when the title or subtitle changes", async () => {
  await act(async () => { render(h(AppFrame, { item, app }), root); });
  const frame = frameById(item.id);
  expect(frame).toBeDefined();
  if (!frame) return;
  let writes = -1;
  const stop = effect(() => { void titles.value; writes++; });
  for (let i = 0; i < 10; i++) frame.handler({ type: "setTitle", title: "~/src", subtitle: "zsh" });
  expect(writes).toBe(1);
  expect(titles.value[item.id]).toEqual({ title: "~/src", subtitle: "zsh" });
  frame.handler({ type: "setTitle", title: "~/src", subtitle: "vim" });
  frame.handler({ type: "setTitle", title: "~/src" });
  frame.handler({ type: "setTitle", title: "~/src" });
  stop();
  expect(writes).toBe(3);
  expect(titles.value[item.id]).toEqual({ title: "~/src", subtitle: undefined });
});

it("a notice about words that could not be sent copies them, all of them", async () => {
  await act(async () => { render(h(AppFrame, { item, app }), root); });
  const writeText = vi.fn(async (_text: string) => {}), words = `First\n${"word ".repeat(300)}`;
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  toasts.value = [];
  frameById(item.id)?.handler({ type: "toast", text: "2 changes you made offline could not be saved.", tone: "error", copy: words });
  const said = toasts.value[0];
  expect(said).toMatchObject({ action: "Copy the words", from: "Term", private: true });
  said?.onAction?.();
  await vi.waitFor(() => expect(toasts.value.at(-1)?.text).toBe("Copied."));
  expect(writeText).toHaveBeenCalledWith(words);
  toasts.value = [];
});
