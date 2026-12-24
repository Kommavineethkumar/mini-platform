// @vitest-environment happy-dom
// The greeting's two quiet lines: the way back to what was worked on last, and what was written down today with where it went.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
let aud: Record<string, unknown> = {};
vi.mock("@mini/sdk", async () => ({
  mini: { context: { workspace: "w" }, get audience() { return aud; }, redactWidget: (d: unknown, p: string | undefined, s: "dashboard") => redactWidgetOutput(d, p, { ...aud, surface: s }), on: () => () => {}, ui: { setTitle: () => {} }, intents: { send: async () => ({ ok: true }) } },
}));
import { redactWidgetOutput } from "@mini/types";
import type { Instance, WidgetData } from "../src/core/types";
import { audience } from "../src/ui/Redacted";
import { button, decl, labHost, mountLab, press, settle } from "./labKit";

let root: HTMLElement;
beforeEach(() => { aud = {}; audience.value = {}; vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.innerHTML = ""; vi.unstubAllGlobals(); });

const GREET: Instance = { id: "g", ref: { t: "builtin", id: "greeting" }, size: "xl" };
const DECLS = [decl("dev.mini.notes", "recent", { appName: "Notes" })];
const recent = (): WidgetData => ({ kind: "list", items: [{ id: "n1", title: "Lisbon trip", time: Date.now() - 60_000, open: { app: "dev.mini.notes", view: "main", params: { noteId: "n1" } } }] });

it("goes back to the note that was edited last, says nothing while presenting, and can be turned off", async () => {
  const h = labHost(DECLS, { data: { "dev.mini.notes/recent": recent() } });
  const { store } = await mountLab(root, { host: h, items: [GREET] });
  expect(root.querySelector(".g-back")?.textContent).toMatch(/^Back to Lisbon trip/);
  await press(/^Back to Lisbon trip/);
  expect(h.opened).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } }]);
  await act(async () => { aud = { presenting: true }; audience.value = { presenting: true } as never; });
  expect(root.querySelector(".g-back")).toBeNull();
  await act(async () => { aud = {}; audience.value = {}; store.setSettings("g", { back: false }); });
  await settle();
  expect(root.querySelector(".g-back")).toBeNull();
  store.dispose();
});

it("keeps the other places behind a small menu", async () => {
  const board: WidgetData = { kind: "list", items: [{ id: "b", title: "Kitchen plan", time: Date.now() - 3_600_000, open: { app: "dev.mini.canvas", view: "main", params: { sheet: "b" } } }] };
  const h = labHost([...DECLS, decl("dev.mini.canvas", "boards", { appName: "Canvas" })], { data: { "dev.mini.notes/recent": recent(), "dev.mini.canvas/boards": board } });
  const { store } = await mountLab(root, { host: h, items: [GREET] });
  await press("Other places to go back to");
  expect([...document.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent)).toEqual([expect.stringContaining("Kitchen plan")]);
  await press(/^Kitchen plan/);
  expect(h.opened).toEqual([{ app: "dev.mini.canvas", view: "main", params: { sheet: "b" } }]);
  store.dispose();
});

it("lists what was written down today in place of the suggestions, opens it, and clears", async () => {
  const h = labHost(DECLS, { sendIntent: async () => ({ ok: true, status: "ok", handler: "dev.mini.notes/action:notes.create.v1", output: { id: "n7" } }) });
  const { store } = await mountLab(root, { host: h, items: [GREET] });
  expect(root.querySelector('[aria-label="Suggestions"]')).not.toBeNull();
  const box = root.querySelector<HTMLTextAreaElement>("textarea.cap-in");
  await act(async () => { if (box) { box.value = "Tram pass"; box.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press("Note");
  expect(root.querySelector('[aria-label="Suggestions"]')).toBeNull();
  await press("Open Tram pass, a note in Notes");
  expect(h.opened).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n7" } }]);
  await press(/^Clear this list/);
  expect(root.querySelector('[aria-label="Suggestions"]')).not.toBeNull();
  expect(button(/^Open Tram pass/)).toBeUndefined();
  store.dispose();
});
