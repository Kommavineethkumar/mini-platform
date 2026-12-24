// @vitest-environment happy-dom
// Where you left off in the code (Labs, `labsCodeLeftOff`) through the app, over a real git folder (gitHost.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { fileDraftKey } from "../src/hostDrafts";
import { lineHash, placesKey } from "../src/lastPlaces";
import { sessionKey } from "../src/session";
import { gitHost } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>, kv: new Map<string, unknown>(),
  toast: vi.fn(), toastError: vi.fn(), send: vi.fn(), settings: {} as Record<string, unknown>, params: undefined as unknown, heard: new Map<string, Set<(v: unknown) => void>>(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return mocks.host.fs; }, get git() { return mocks.host.git; }, get settings() { return mocks.settings; },
  kv: {
    get: async (k: string) => structuredClone(mocks.kv.get(k)), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { mocks.kv.delete(k); },
    list: async (head: string) => [...mocks.kv.keys()].filter((k) => k.startsWith(head)),
  },
  context: { workspace: "w" }, handle: () => () => {}, view: { get params() { return mocks.params; } }, intents: { send: mocks.send },
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));
// happy-dom reports a selection change in the middle of a CodeMirror update; browsers do it afterwards (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));
vi.setConfig({ testTimeout: 40_000 });
const soon = (fn: () => unknown) => vi.waitFor(fn, { timeout: 8_000 });

const TEXT = Array.from({ length: 30 }, (_, i) => `line ${i + 1} of it\n`).join(""), DAY = 24 * 3600_000;
let root: HTMLDivElement;
const mount = async (settings: Record<string, unknown> = { labsCodeLeftOff: true }) => { mocks.settings = settings; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const card = () => root.querySelector<HTMLElement>(".leftoff");
const press = async (name: string) => { const b = [...root.querySelectorAll<HTMLElement>(".leftoff button")].find((x) => x.textContent === name || x.getAttribute("aria-label") === name); if (!b) throw new Error(`no ${name}`); await act(async () => { b.click(); }); };
const settled = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); }); };
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const caretLine = () => { const s = editor().state; return s.doc.lineAt(s.selection.main.head).number; };
const used = (ago: number, line = 12) => mocks.kv.set(placesKey("w"), { files: [{ path: "a.txt", line, column: 1, at: Date.now() - ago }], edit: { path: "a.txt", line, column: 3, at: Date.now() - ago, hash: lineHash(`line ${line} of it`) } });
const kept = () => mocks.kv.get(placesKey("w")) as { told?: number };

beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.kv.clear(); mocks.params = undefined;
  for (const f of [mocks.toast, mocks.toastError, mocks.send]) f.mockReset();
  mocks.send.mockResolvedValue({ ok: true });
  const h = gitHost(); mocks.host = h;
  h.run("init", "-q", "-b", "main"); h.put("a.txt", TEXT); h.put("b.txt", TEXT); h.put("notes.md", "# Hi\n"); h.commit();
  h.put("b.txt", `${TEXT}more\n`);
});
afterEach(() => { act(() => render(null, root)); root.remove(); mocks.host.end(); });

it("with nothing open, the welcome screen says where you stopped, and Carry on goes to that line where it is now", async () => {
  used(DAY);
  mocks.host.put("a.txt", `new\nnew too\n${TEXT}`);
  mocks.kv.set(fileDraftKey("notes.md"), { text: "# Hi there\n", at: 1, mtime: 1 });
  await mount();
  await soon(() => expect(card()).not.toBeNull());
  expect(card()?.closest(".welcome")).not.toBeNull();
  expect(card()?.textContent).toMatch(/Where you left off.*a\.txt, line 14 yesterday.*Not committed2 files on main: a\.txt, b\.txt.*Not savednotes\.md/);
  expect(root.querySelectorAll(".welcome .k-primary, .welcome [data-kind=primary]").length).toBeLessThanOrEqual(1);
  await press("Carry on");
  await soon(() => expect(root.querySelector('.tab[data-on="true"]')?.getAttribute("title")).toBe("a.txt"));
  await soon(() => expect(caretLine()).toBe(14));
  expect(card()).toBeNull();
});

it("over an open file it sits in the corner, opens files, closes on Escape, and does not come back that day", async () => {
  used(5 * 3600_000 + DAY);
  mocks.kv.set(sessionKey("w"), { paths: ["a.txt"], active: "a.txt", line: 3 });
  await mount();
  await soon(() => expect(card()?.classList.contains("corner")).toBe(true));
  await press("b.txt");
  await soon(() => expect(root.querySelector('.tab[data-on="true"]')?.getAttribute("title")).toBe("b.txt"));
  await act(async () => { card()?.querySelector("button")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(card()).toBeNull();
  act(() => render(null, root)); root.remove();
  await soon(() => expect(kept().told).toBeGreaterThan(0));
  used(DAY); mocks.kv.set(placesKey("w"), { ...kept(), told: Date.now() });
  await mount(); await settled();
  expect(card()).toBeNull();
});

it("goes when the person types", async () => {
  used(DAY);
  mocks.kv.set(sessionKey("w"), { paths: ["a.txt"], active: "a.txt", line: 3 });
  await mount();
  await soon(() => expect(card()).not.toBeNull());
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "x" } }); });
  expect(card()).toBeNull();
});

it("puts the question and the changes in the Agent's box", async () => {
  used(DAY);
  await mount();
  await soon(() => expect(card()).not.toBeNull());
  await press("Ask the Agent to catch me up");
  await soon(() => expect(mocks.send).toHaveBeenCalledTimes(1));
  expect(mocks.send.mock.calls[0]?.[0]).toMatchObject({ intent: "ask.agent", data: { prompt: "Remind me what I was doing here and what is left.", attachments: [{ title: "Where I left off" }, { title: "Changes since the last commit" }] } });
  expect(JSON.stringify(mocks.send.mock.calls[0])).toContain("+more");
});

it("stays quiet after a short pause, for a file someone asked for, and while the switch is off", async () => {
  used(60_000); await mount(); await settled(); expect(card()).toBeNull();
  act(() => render(null, root)); root.remove();
  used(DAY); mocks.params = { path: "b.txt" }; await mount(); await settled(); expect(card()).toBeNull();
  act(() => render(null, root)); root.remove();
  mocks.params = undefined; mocks.host.asked.length = 0;
  used(DAY); await mount({}); await settled();
  expect(card()).toBeNull();
  expect(mocks.host.asked).toEqual([]);
});

it("without git it still says the last edit; with nothing to say it says nothing", async () => {
  mocks.host.refused.error = Object.assign(new Error("no"), { code: "capability_not_granted" });
  used(DAY); await mount();
  await soon(() => expect(card()?.textContent).toMatch(/a\.txt, line 12/));
  expect(card()?.textContent).not.toContain("Not committed");
  act(() => render(null, root)); root.remove();
  used(DAY); mocks.host.remove("a.txt");
  await mount(); await settled();
  expect(card()).toBeNull();
  expect(kept().told).toBeUndefined();
});

it("coming back to an Editor left open overnight counts too", async () => {
  await mount(); await settled();
  expect(card()).toBeNull();
  const real = Date.now();
  await act(async () => { root.querySelector<HTMLElement>('.trow[title="a.txt"]')?.click(); }); await settled();
  await act(async () => { editor().dispatch({ changes: { from: 0, insert: "x" } }); });
  const now = vi.spyOn(Date, "now").mockReturnValue(real + DAY);
  await act(async () => { for (const fn of [...(mocks.heard.get("visibility") ?? [])]) fn(false); });
  now.mockReturnValue(real + 2 * DAY);
  await act(async () => { for (const fn of [...(mocks.heard.get("visibility") ?? [])]) fn(true); });
  await soon(() => expect(card()?.textContent).toMatch(/a\.txt, line 1/));
  now.mockRestore();
});
