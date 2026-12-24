// @vitest-environment happy-dom
// An app's own page in the Library says how many labs the app has and opens its group in Settings › Labs; an app with none says nothing.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { CANVAS_APP, LABS, TERMINAL_APP, resetLabsForTest } from "../../state/labs";
import { labCountFor } from "../settings/labsGroups";
import { AppSettings } from "./AppSettings";

let root: HTMLElement;
const openLabs = vi.fn();
beforeEach(() => {
  resetLabsForTest();
  openLabs.mockClear();
  root = document.createElement("div");
  document.body.append(root);
  vi.stubGlobal("fetch", async (input: string) => {
    const id = /^\/api\/v1\/apps\/([^/]+)$/.exec(new URL(input, "http://127.0.0.1").pathname)?.[1];
    return id ? Response.json({
      id, version: "1.0.0", enabled: true, required: false, source: "local", sha256: "fixture", installedAt: 1, scope: { kind: "user" }, grants: [], settings: {},
      manifest: { schema: "mini.app/v1", id, name: "The app", version: "1.0.0", publisher: { id: "dev.mini", name: "Mini" }, entry: {}, actions: [], views: [], capabilities: [] },
    }) : new Response("", { status: 404 });
  });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.unstubAllGlobals(); });

const open = async (appId: string) => {
  await act(async () => { render(h(AppSettings, { appId, tree: undefined, onBack() {}, openApp() {}, toast() {}, onGone() {}, openLabs }), root); });
  await vi.waitFor(() => expect(root.querySelector("h1")?.textContent).toBe("The app"));
  return root.querySelector<HTMLElement>('[data-app-section="labs"]');
};

it("says how many labs the app has, and opens them", async () => {
  const card = await open(CANVAS_APP);
  expect(labCountFor(CANVAS_APP)).toBe(LABS.filter((l) => l.switch.kind === "app" && l.switch.app === CANVAS_APP).length);
  expect(card?.textContent).toContain(`${labCountFor(CANVAS_APP)} experiments in Labs`);
  act(() => { card?.querySelector("button")?.click(); });
  expect(openLabs).toHaveBeenCalledExactlyOnceWith(CANVAS_APP);
  expect(await open(TERMINAL_APP)).not.toBeNull();
});

it("says nothing for an app with no labs", async () => {
  expect(await open("dev.example.other")).toBeNull();
});
