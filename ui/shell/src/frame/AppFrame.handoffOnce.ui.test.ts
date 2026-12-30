// @vitest-environment happy-dom
// A question handed to the Agent reaches its frame once: a pane that starts again (reload, restart, app update) does not
// ask it again (state/agentHandoff.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { AppFrame } from "./AppFrame";
import { frameById } from "./bridge";
import { api } from "../api/client";
import * as client from "../api/client";
import type { ShellLayout } from "../state/layout";
import { apps, deliverParams, layout, openView, winW } from "../state/store";

const appId = "dev.mini.agent";
const asked = { prompt: "Tidy my notes", send: true, source: "palette", conversationId: "c1" };
const app = { id: appId, version: "1.0.0", enabled: true, manifest: { name: "Agent", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as unknown as InstalledApp;
let root: HTMLElement, posted: { type?: string; view?: { params?: unknown } }[];
const inits = () => posted.filter((m) => m.type === "init").map((m) => m.view?.params);
const now = () => layout.value.items[0];
const draw = () => act(async () => { render(h(AppFrame, { item: now(), app: app as never }), root); });
const hello = (doc: string) => act(async () => { frameById("a1")!.handler({ type: "hello", doc } as never); await new Promise((r) => setTimeout(r, 5)); });

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root); posted = [];
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue({ postMessage: (m: never) => { posted.push(m); } } as unknown as Window);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(client, "hostUrl").mockReturnValue("http://localhost");
  vi.spyOn(api, "appToken").mockResolvedValue({ token: "token_0123456789" } as never);
  vi.spyOn(api, "settings").mockResolvedValue({});
  vi.spyOn(api, "started").mockResolvedValue({} as never);
  layout.value = { mode: 1, items: [{ id: "a1", appId, viewId: "main", slot: "pane", params: asked }] } as ShellLayout; winW.value = 1600;
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("gives the question to the first document only, and the same one to a repeat from it", async () => {
  await draw();
  await hello("d1");
  expect(inits()).toEqual([asked]);
  expect(now().params).toEqual({ conversationId: "c1" });
  await draw();
  await hello("d1");
  expect(inits()).toEqual([asked, asked]);
  await hello("d2");
  expect(inits()[2]).toEqual({ conversationId: "c1" });
});

it("takes a question handed to an open pane off it as well", async () => {
  await draw();
  await hello("d1");
  const next = { prompt: "And the week?", send: true };
  layout.value = { ...layout.value, items: [{ ...now(), params: next }] };
  await draw();
  deliverParams("a1", next);
  expect(JSON.stringify(posted.at(-1))).toContain("And the week?");
  expect(now().params).toBeUndefined();
});

it("gives an app that is still starting everything handed to it, in the order it was sent", async () => {
  // Three links pressed in Notes while the Browser starts: the sender was told each had opened.
  const link = (url: string) => ({ intent: "open.url", data: { url }, from: "dev.mini.notes" });
  const browser = { ...app, id: "dev.mini.browser" } as unknown as InstalledApp, was = apps.value;
  apps.value = [browser] as never;
  layout.value = { mode: 1, items: [] } as ShellLayout;
  const id = openView({ appId: browser.id, viewId: "main", params: link("https://one.example/") });
  const drawIt = () => act(async () => { render(h(AppFrame, { item: now(), app: browser as never }), root); });
  await drawIt();
  for (const url of ["https://two.example/", "https://three.example/"]) expect(openView({ appId: browser.id, viewId: "main", params: link(url) })).toBe(id);
  await drawIt();
  await act(async () => { frameById(id as string)?.handler({ type: "hello", doc: "d1" } as never); await new Promise((r) => setTimeout(r, 5)); });
  const urls = posted.flatMap((m) => /https:\/\/(\w+)\.example/.exec(JSON.stringify(m))?.[1] ?? []);
  expect(urls).toEqual(["one", "two", "three"]);
  expect(now().params).toBeUndefined();
  apps.value = was;
});

it("gives a starting app only where to be last when nothing was handed to it", async () => {
  const browser = { ...app, id: "dev.mini.browser" } as unknown as InstalledApp, was = apps.value;
  apps.value = [browser] as never;
  layout.value = { mode: 1, items: [] } as ShellLayout;
  const id = openView({ appId: browser.id, viewId: "main", params: { tabId: "t1" } }) as string;
  openView({ appId: browser.id, viewId: "main", params: { tabId: "t2" } });
  await act(async () => { render(h(AppFrame, { item: now(), app: browser as never }), root); });
  await act(async () => { frameById(id)?.handler({ type: "hello", doc: "d1" } as never); await new Promise((r) => setTimeout(r, 5)); });
  expect(inits()).toEqual([{ tabId: "t2" }]);
  expect(JSON.stringify(posted)).not.toContain("t1");
  apps.value = was;
});

it("tells a later document that the page it was opened with was opened before, and a new link that it is new", async () => {
  const browser = { ...app, id: "dev.mini.browser" } as unknown as InstalledApp, was = apps.value;
  apps.value = [browser] as never;
  layout.value = { mode: 1, items: [] } as ShellLayout;
  const id = openView({ appId: browser.id, viewId: "main", params: { url: "https://one.example/" } }) as string;
  await act(async () => { render(h(AppFrame, { item: now(), app: browser as never }), root); });
  const said = (doc: string) => act(async () => { frameById(id)?.handler({ type: "hello", doc } as never); await new Promise((r) => setTimeout(r, 5)); });
  const views = () => posted.filter((m) => m.type === "init").map((m) => (m.view as { resume?: boolean }).resume === true);
  await said("d1"); await said("d1"); await said("d2");
  expect(views()).toEqual([false, false, true]);
  layout.value = { ...layout.value, items: [{ ...now(), params: { url: "https://two.example/" } }] };
  await act(async () => { render(h(AppFrame, { item: now(), app: browser as never }), root); });
  await said("d3");
  expect(views()[3]).toBe(false);
  apps.value = was;
});
