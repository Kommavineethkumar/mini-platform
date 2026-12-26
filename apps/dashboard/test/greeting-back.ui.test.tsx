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
import { VISIT_KEY, askWhatChanged, visited } from "../src/core/sinceWords";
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

it("somebody who was away asks what changed since then, all that day, and it says yesterday the next", async () => {
  const day = 86_400_000, noon = new Date(2026, 11, 25, 12).getTime();
  expect(visited(null, noon)).toEqual({ v: 1, on: noon });
  const back = visited({ v: 1, on: noon - 15 * day }, noon), later = visited(back, noon + 3 * 3_600_000);
  expect([back.past, later.past]).toEqual([noon - 15 * day, noon - 15 * day]);
  expect(askWhatChanged(later.past, later.on)).toMatch(/^Summarise what changed since .*10/);
  expect(askWhatChanged(visited(later, noon + day).past, noon + day)).toBe("Summarise what changed since yesterday");
  // A clock that was wrong, and a first time ever.
  expect(visited({ v: 1, on: noon + 9 * day }, noon).past).toBeUndefined();
  expect(askWhatChanged(undefined, noon)).toBe("Summarise what changed since yesterday");

  const mem = new Map<string, unknown>([[VISIT_KEY, { v: 1, on: Date.now() - 15 * day }]]);
  const { store } = await mountLab(root, { host: labHost(DECLS, { activity: async () => [] }), items: [GREET], mem });
  const words = askWhatChanged(Date.now() - 15 * day, Date.now());
  expect(words).not.toContain("yesterday");
  expect([...root.querySelectorAll('[aria-label="Suggestions"] button')].map((b) => b.textContent)).toContain(words);
  expect((mem.get(VISIT_KEY) as { on: number }).on).toBeGreaterThan(Date.now() - day);
  store.dispose();
});
