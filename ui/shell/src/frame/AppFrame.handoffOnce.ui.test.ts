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
const voice = { ...app, id: "dev.mini.voice", manifest: { ...app.manifest, name: "Voice" } } as InstalledApp;
const appsNow = (list: InstalledApp[]) => { apps.value = list as never; };
let root: HTMLElement, posted: { type?: string; view?: { params?: unknown } }[];
const inits = () => posted.filter((m) => m.type === "init").map((m) => m.view?.params);
const now = () => layout.value.items[0]!;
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

it("starts with the first of several things sent while it opened, then hands over the others one after another", async () => {
  const sent = (n: number) => ({ intent: "share.text", data: { text: `Text ${n}` }, from: "dev.mini.notes" });
  const answer = () => act(async () => { const m = posted.filter((x) => (x as { type?: string }).type === "command").at(-1) as { id?: string } | undefined; window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m?.id, output: { received: true } }, source: frameById(now().id)!.win as never, origin: "null" })); await Promise.resolve(); });
  const texts = () => posted.flatMap((m) => { const c = m as { type?: string; name?: string; args?: { params?: { data?: { text?: string } } } }; return c.type === "command" && c.name === "view.params" ? [c.args?.params?.data?.text] : []; });
  layout.value = { mode: 1, items: [] } as unknown as ShellLayout;
  appsNow([voice]);
  for (const n of [1, 2, 3]) openView({ appId: "dev.mini.voice", viewId: "main", params: sent(n) });
  expect(layout.value.items).toHaveLength(1);
  await act(async () => { render(h(AppFrame, { item: now(), app: voice as never }), root); });
  await act(async () => { frameById(now().id)!.handler({ type: "hello", doc: "d1" } as never); await new Promise((r) => setTimeout(r, 5)); });
  expect(inits()).toEqual([sent(1)]);
  expect(texts()).toEqual(["Text 2"]);
  await answer();
  expect(texts()).toEqual(["Text 2", "Text 3"]);
});
