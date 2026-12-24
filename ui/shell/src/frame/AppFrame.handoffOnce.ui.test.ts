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
import { personSaid } from "../state/agentHandoff";
import { apps, deliverParams, handleEvent, layout, winW } from "../state/store";

const appId = "dev.mini.agent";
const asked = personSaid({ prompt: "Tidy my notes", send: true, source: "palette", conversationId: "c1" });
const app = { id: appId, version: "1.0.0", enabled: true, manifest: { name: "Agent", entry: { ui: "ui/index.html" }, views: [{ id: "main", slots: ["pane"] }], capabilities: [], actions: [] } } as unknown as InstalledApp;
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

it("does not let another app say that the person asked: in a new pane, in an open one, or through the host", async () => {
  const claim = (prompt: string) => ({ prompt, source: "palette", send: true });
  layout.value = { ...layout.value, items: [{ ...now(), params: claim("One") }] };
  await draw();
  await hello("d1");
  expect(inits()).toEqual([{ prompt: "One", send: true }]);
  deliverParams("a1", claim("Two"));
  apps.value = [app];
  await act(async () => { handleEvent({ type: "view.open", appId, viewId: "main", instance: "a1", params: claim("Three") } as never); });
  const sent = posted.slice(1).filter((m) => (m as { name?: string }).name === "view.params").map((m) => (m as unknown as { args: { params: unknown } }).args.params);
  expect(sent).toEqual([{ prompt: "Two", send: true }, { prompt: "Three", send: true }]);
  expect(JSON.stringify(posted)).not.toContain("palette");
});
