// @vitest-environment happy-dom
// The Editor with every one of its Labs on, and with none: "Find any action" lists all there is, and the menus stay short.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { MENU_ROWS } from "@mini/kit/src/actions/model";
import { morePages, moreRow } from "@mini/kit/src/testing/more";
import { settings } from "../manifest.json";
import { App } from "../src/App";
import { gitHost } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>, settings: {} as Record<string, unknown>, kept: new Map<string, unknown>(),
  openView: vi.fn(), updateSettings: vi.fn(async () => {}), heard: new Map<string, Set<(v: unknown) => void>>(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return { ...mocks.host.fs, watch: async () => () => {} }; }, get git() { return mocks.host.git; }, get settings() { return mocks.settings; },
  kv: { get: async (k: string) => mocks.kept.get(k), set: async (k: string, v: unknown) => { mocks.kept.set(k, v); }, delete: async (k: string) => { mocks.kept.delete(k); } },
  context: { workspace: "ws-all" }, handle: () => () => {}, view: {}, intents: { send: async () => ({ ok: true }) }, sidebar: { set: async () => 0, on: () => () => {} }, updateSettings: mocks.updateSettings,
  ui: { setTitle: () => {}, toast: () => {}, toastError: () => {}, openView: mocks.openView },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));
// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

vi.setConfig({ testTimeout: 40_000 });
const soon = (fn: () => unknown) => vi.waitFor(fn, { timeout: 10_000 });
const ALL = Object.fromEntries(settings.filter((s) => s.key.startsWith("labs")).map((s) => [s.key, true]));
let root: HTMLDivElement;
const pause = (ms: number) => act(async () => { await new Promise((r) => { setTimeout(r, ms); }); });
const mount = async (on: Record<string, unknown>) => { mocks.settings = on; root = document.createElement("div"); document.body.append(root); await act(async () => { render(<App />, root); }); };
const open = async (name: string) => {
  await soon(() => expect(root.querySelector(`.trow[title="${name}"]`)).not.toBeNull());
  await act(async () => { root.querySelector<HTMLElement>(`.trow[title="${name}"]`)?.click(); });
  await soon(() => expect(root.querySelector('.tabs .tab[data-on="true"]')?.getAttribute("title")).toBe(name));
  await soon(() => expect(root.querySelector(".cm-editor")).not.toBeNull());
};
const key = async (init: KeyboardEventInit, on: EventTarget = window) => { const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }); await act(async () => { on.dispatchEvent(e); }); await pause(30); return e; };
const list = () => root.querySelector<HTMLElement>('.act[role="dialog"]');
const names = () => [...(list()?.querySelectorAll(".act-name") ?? [])].map((e) => e.textContent ?? "");
const type = async (q: string) => { const i = list()?.querySelector("input"); if (!i) throw new Error("the list is not open"); await act(async () => { i.value = q; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const more = async () => { await act(async () => { root.querySelector<HTMLElement>('.phead [aria-label="More"]')?.click(); }); };

beforeEach(() => {
  localStorage.clear(); mocks.kept.clear(); mocks.heard.clear(); mocks.openView.mockClear(); mocks.updateSettings.mockClear();
  const h = gitHost(); mocks.host = h;
  h.run("init", "-q", "-b", "main"); h.put("a.md", "# One\n\ntwo\n"); h.put("data.json", '{"b":1}\n'); h.commit(); h.put("a.md", "# One\n\nthree\n");
});
afterEach(() => { act(() => render(null, root)); root.remove(); mocks.host.end(); });

it("with every lab on, More has ten rows at most, and so has every group in it", async () => {
  await mount(ALL); await open("a.md");
  await soon(async () => { await more(); const has = !!document.querySelector('[data-group="changes"]'); if (!has) await more(); expect(has).toBe(true); });
  for (const [page, rows] of Object.entries(morePages())) expect(rows.length, page || "the first page").toBeLessThanOrEqual(MENU_ROWS);
});

it("Find any action: opens on either key, does what is picked, and has nothing of a lab that is off but the offer to try it", async () => {
  await mount({}); await open("data.json");
  expect((await key({ key: "F1" })).defaultPrevented).toBe(true);
  await soon(() => expect(names()).toContain("Find in files"));
  for (const n of ["Review and commit", "Run…", "Find a name", "Go to a part"]) expect(names()).not.toContain(n);
  await type("commit"); expect(names()).toContain("Try in Labs: Review and commit…");
  await type("word wrap"); expect(names()[0]).toBe("Wrap long lines");
  await key({ key: "Enter" }, list()?.querySelector("input") as HTMLInputElement);
  expect(list()).toBeNull(); expect(mocks.updateSettings).toHaveBeenCalledWith({ wrapLines: true });
  await key({ key: "P", ctrlKey: true, shiftKey: true });
  await soon(() => expect(names()[0]).toBe("Wrap long lines")); // used once: now first
  await type("conflict of nothing"); expect(names()).toEqual([]);
  await key({ key: "Escape" }, list()?.querySelector("input") as HTMLInputElement); expect(list()).toBeNull();
});

it("opens Settings at the switch of a lab that is picked", async () => {
  await mount({}); await key({ key: "F1" }); await soon(() => expect(names().length).toBeGreaterThan(0));
  await type("tables grid"); await key({ key: "Enter" }, list()?.querySelector("input") as HTMLInputElement);
  expect(mocks.openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "labs", row: "lab-dev.mini.editor/labsGrid" } });
});

it("everything with a key is in Keyboard shortcuts, and nothing twice", async () => {
  await mount(ALL); await open("a.md"); await more();
  await act(async () => { moreRow("Keyboard shortcuts")?.click(); });
  await soon(() => expect(document.querySelectorAll(".act-shortcuts dt").length).toBeGreaterThan(20));
  const does = [...document.querySelectorAll(".act-shortcuts dt")].map((d) => d.textContent);
  expect(new Set(does).size).toBe(does.length);
  for (const n of ["Find any action", "Save", "Review and commit", "Move the line up or down", "Go to where this name is defined"]) expect(does).toContain(n);
});
