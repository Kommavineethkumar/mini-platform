// @vitest-environment happy-dom
// Flow BRW-24: a link sent from another app (`open.url`). One app that can open it: it opens there at once. More than one: the chooser
// names them, and "Always use this" remembers the pick per kind of link (web, mail, file), not for every link.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";
import type { FrameCtx } from "./bridge";

const settings = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      coreSettings: vi.fn(async () => settings.value),
      saveCoreSettings: vi.fn(async (patch: Record<string, unknown>) => { settings.value = { ...settings.value, ...patch }; return {}; }),
    },
  };
});
const { IntentChooser, intentAsk, onIntentSend } = await import("./IntentChooser");

const reply = vi.fn();
const notes = { appId: "dev.mini.notes", itemId: "n1", win: { postMessage: reply } } as unknown as FrameCtx;
const browser: IntentHandler = { id: "dev.mini.browser/view:main", appId: "dev.mini.browser", appName: "Browser", title: "Open in Browser", intent: "open.url", kind: "view", icon: "/b.svg", schemes: ["http", "https"] };
const preview: IntentHandler = { id: "dev.mini.preview/view:main", appId: "dev.mini.preview", appName: "Chromium preview", title: "Open in Chromium preview", intent: "open.url", kind: "view", icon: "/p.svg", schemes: ["http", "https", "file"] };
const editor: IntentHandler = { id: "dev.mini.editor/view:main", appId: "dev.mini.editor", appName: "Editor", title: "Open in Editor", intent: "open.url", kind: "view", icon: "/e.svg", schemes: ["file"] };
let installed: IntentHandler[] = [];
const delivered: { handler: string; data: unknown }[] = [];
const root = document.createElement("div");

beforeEach(() => {
  settings.value = {};
  delivered.length = 0;
  reply.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "GET" && url.includes("/api/v1/intents?")) return { ok: true, json: async () => ({ handlers: installed }) };
    if (init.method === "POST" && url.endsWith("/api/v1/intents/deliver")) {
      const b = JSON.parse(String(init.body));
      delivered.push({ handler: b.handler, data: b.data });
      return { ok: true, json: async () => ({ ok: true, status: "opened" }) };
    }
    throw new Error(`Unexpected fixture request to ${url}`);
  }));
  document.body.append(root);
  act(() => render(h(IntentChooser, {}), root));
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  intentAsk.value = null;
  vi.unstubAllGlobals();
});

const open = (id: string, url: string) => onIntentSend(notes, { id, intent: "open.url", choose: false, data: { url } });

it("opens a web link in the only app that can, with no chooser (as before)", async () => {
  installed = [browser, editor]; // the Editor takes file links only
  await open("r1", "https://harbourline.example/tickets");
  expect(intentAsk.value).toBeNull();
  expect(delivered).toEqual([{ handler: browser.id, data: { url: "https://harbourline.example/tickets" } }]);
  expect(reply).toHaveBeenCalledWith(expect.objectContaining({ type: "intent.result", re: "r1", handler: browser.id, status: "opened" }), "*");
});

it("asks which app when two can open it, and Always use this is remembered for web links only", async () => {
  installed = [browser, preview, editor];
  const first = open("r1", "https://harbourline.example/tickets");
  await vi.waitFor(() => expect(root.textContent).toContain("Chromium preview"));
  expect(root.textContent).toContain("Browser");
  expect(root.textContent).toContain("Always use this for web links");
  expect(root.textContent).not.toContain("Editor");
  act(() => { root.querySelector<HTMLButtonElement>('[role="switch"]')?.click(); });
  const rows = [...root.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  act(() => { rows.find((r) => r.textContent?.includes("Chromium preview"))?.click(); });
  await first;
  expect(delivered.at(-1)).toEqual({ handler: preview.id, data: { url: "https://harbourline.example/tickets" } });
  expect(settings.value["intents.defaults"]).toEqual({ "open.url:web": preview.id });

  // The next web link goes there without asking.
  await open("r2", "https://harbourline.example/other");
  expect(intentAsk.value).toBeNull();
  expect(delivered.at(-1)?.handler).toBe(preview.id);

  // A file link is another kind: it still asks.
  const third = open("r3", "file:///tmp/plan.md");
  await vi.waitFor(() => expect(root.textContent).toContain("Always use this for file links"));
  expect(root.textContent).toContain("Editor");
  act(() => { root.querySelector<HTMLButtonElement>('[role="option"]')?.click(); });
  await third;
  expect(settings.value["intents.defaults"]).toEqual({ "open.url:web": preview.id });
});

it("with choose: true it asks even when one app can open it, shows the whole address, and Cancel opens nothing", async () => {
  installed = [browser];
  settings.value = { "intents.defaults": { "open.url:web": browser.id } };
  const url = "https://harbourline.example/tickets?note=dentist%20at%203";
  const asked = onIntentSend(notes, { id: "r1", intent: "open.url", choose: true, data: { url } });
  await vi.waitFor(() => expect(root.querySelector(".ic-url")?.textContent).toBe(url));
  expect(root.querySelector(".ic-what")?.textContent).toBe("harbourline.example");
  expect(delivered).toEqual([]);
  act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Cancel")?.click(); });
  await asked;
  expect(delivered).toEqual([]);
  expect(reply).toHaveBeenCalledWith(expect.objectContaining({ type: "intent.result", re: "r1", ok: false, status: "cancelled" }), "*");
});
