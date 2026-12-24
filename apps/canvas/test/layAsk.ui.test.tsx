// @vitest-environment happy-dom
// "Lay out on a board…" pressed in Notes or Tables (src/layAsk.ts, useLayOut.tsx): the whole Canvas over a faked host, opened with the press
// or already open. The preview of that note is up with the keyboard on its button, nothing is written before it is pressed, a press counts
// once, and an old one, a view-only board, a note that is gone and the switch being off are each met.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabScope } from "@mini/types";
import { layOutParams } from "@mini/sdk/onBoards";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, kv: undefined as unknown, settings: {} as Record<string, unknown>, params: {} as unknown, sidebar: undefined as unknown,
  listeners: new Map<string, Set<(data: unknown) => void>>(), call: vi.fn(),
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>(), handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get context() { return { workspace: "ws_1", account: "acc_1", org: "org_1" }; }, get settings() { return mocks.settings; },
      get view() { return { params: mocks.params, instance: "v_1" }; }, get sidebar() { return mocks.sidebar; }, handle, duplicate: real.makeDuplicate(handle), visible: true,
      on: (ev: string, cb: (d: unknown) => void) => { const s = mocks.listeners.get(ev) ?? new Set(); s.add(cb); mocks.listeners.set(ev, s); return () => s.delete(cb); },
      ui: { setTitle: () => {}, toast: () => {}, openView: () => {} }, activeInterval: () => () => {}, onActive: () => () => {},
      cap: async () => ({ actions: [] }), call: mocks.call, request: async () => [{ id: "dev.mini.notes" }, { id: "dev.mini.files" }],
    },
  };
});
import { App } from "../src/App";
import { boardsKey } from "../src/boards";
import { readCopies, COPIES_KEY } from "../src/copies";
import { fakeCollab, fakeKv, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
globalThis.ResizeObserver = class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

let net: ReturnType<typeof relay>, kv: ReturnType<typeof fakeKv>, el: HTMLElement, gone = false;
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const eventually = async (check: () => void) => { for (let i = 0; ; i++) { try { check(); return; } catch (e) { if (i > 60) throw e; } await tick(25); } };
async function open(scope: CollabScope = teamScope("member")) {
  mocks.collab = fakeCollab(scope, net).collab;
  el = document.createElement("div");
  document.body.append(el);
  await act(async () => { render(<App />, el); });
  await tick(80);
}
const close = async () => { await act(async () => { render(null, el); }); el.remove(); };
const sent = async (args: unknown) => { await act(async () => { for (const cb of [...(mocks.listeners.get("command") ?? [])]) cb({ name: "view.params", args }); }); await tick(60); };
const sheet = () => document.querySelector<HTMLElement>(".lay-out");
const bar = () => sheet()?.querySelector(".copy-bar")?.textContent ?? "";
const kept = async () => readCopies(await kv.get(COPIES_KEY));
const asked = () => mocks.call.mock.calls.filter(([a]) => a === "notes.get.v1").length;

beforeEach(async () => {
  net = relay();
  kv = fakeKv();
  gone = false;
  Object.assign(mocks, { kv, settings: { labsOutAndBack: true }, params: {}, sidebar: undefined });
  mocks.listeners.clear();
  mocks.call.mockReset().mockImplementation(async (action: string, input: { id?: string; path?: string }) => {
    if (action === "notes.get.v1") { if (gone) throw new Error(`No note with id ${input.id}`); return { note: { id: input.id, title: "Launch plan", text: "# Launch plan\n\n- Town hall\n- The old mill\n", updatedAt: 5 } }; }
    if (action === "files.read.v1") return { path: input.path, size: 1, preview: { kind: "csv", size: 1, rows: [], source: "Task,Status\nBook the venue,Open\nCall the caterer,Open\nPrint the badges,Done\n" }, revision: "0123456789abcdef" };
    return {};
  });
});
afterEach(async () => { await close(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

describe("Lay out on a board, pressed in another app", () => {
  it("opens on the preview of that note, writes nothing until it is pressed, and then the two are kept together with the board's name", async () => {
    mocks.params = layOutParams("note", "n_1", Date.now());
    await open();
    await eventually(() => expect(bar()).toContain("1 frame with 2 sticky notes"));
    expect(sheet()?.querySelector("input")).toBeNull();
    expect(document.activeElement?.textContent).toBe("Put on the board");
    // One board: there is nothing to tell apart.
    expect(bar()).not.toContain("On the board");
    expect([net.entries.size, (await kept()).length]).toEqual([0, 0]);
    await act(async () => { (document.activeElement as HTMLElement).click(); });
    await eventually(() => expect(sheet()).toBeNull());
    await tick();
    expect(await kept()).toEqual([expect.objectContaining({ kind: "note", ref: "n_1", boardTitle: expect.stringMatching(/\S/) })]);
  });

  it("counts once: not again when the view comes back with the same params, here or after a reload", async () => {
    const press = layOutParams("note", "n_1", Date.now());
    mocks.params = press;
    await open();
    await eventually(() => expect(bar()).toContain("sticky notes"));
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await eventually(() => expect(sheet()).toBeNull());
    await sent(press);
    expect(sheet()).toBeNull();
    await close();
    await open();
    await tick(100);
    expect([sheet(), asked()]).toEqual([null, 1]);
    // Another press is another one.
    await sent(layOutParams("note", "n_1", Date.now() + 1));
    await eventually(() => expect(bar()).toContain("sticky notes"));
  });

  it("while Canvas is open it takes a table from an app that sends the intent, and says which board when there are several", async () => {
    mocks.sidebar = { list: async () => [], upsert: async () => {}, remove: async () => {}, set: async () => {}, on: () => () => {} };
    await kv.set(boardsKey("ws_1"), { v: 1, boards: [{ id: "canvas.copy.b1", title: "Harbour plan", at: 1 }], gone: [] });
    await open();
    await sent({ intent: "canvas.open", from: "dev.mini.tables", data: layOutParams("table", "Plan.csv", Date.now()) });
    await eventually(() => expect(bar()).toContain("2 frames with 3 sticky notes"));
    expect(bar()).toMatch(/On the board “[^”]+”\./);
    expect(sheet()?.querySelector("strong")?.textContent).toBe("Plan");
  });

  it("someone who may only look is told why, and a note that is gone says so", async () => {
    mocks.params = layOutParams("note", "n_1", Date.now());
    await open(teamScope("viewer"));
    await eventually(() => expect(bar()).toContain("You can look at this board and not change it"));
    await close();
    gone = true;
    mocks.params = layOutParams("note", "n_1", Date.now() + 5);
    await open();
    await eventually(() => expect(bar()).toContain("This note was deleted. Choose another one."));
  });

  it("an old press, and any press with the switch off, shows nothing and asks nothing", async () => {
    mocks.params = layOutParams("note", "n_1", Date.now() - 11 * 60_000);
    await open();
    expect([sheet(), asked()]).toEqual([null, 0]);
    await close();
    mocks.settings = {};
    mocks.params = layOutParams("note", "n_1", Date.now());
    await open();
    await sent(layOutParams("note", "n_1", Date.now() + 1));
    expect([sheet(), asked()]).toEqual([null, 0]);
  });
});
