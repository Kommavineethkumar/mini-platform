// @vitest-environment happy-dom
// Copy as call, a pasted line shown on a pinned tile (labs.copycall; design hub frontier.html#copy-as-call: "paste a line into Mini
// and it performs it with its Visible hands on the real controls"). The shell asks which pinned tile runs a pasted line's action
// (`calls.find`) and tells the Dashboard which mark to draw on it (`calls.mark`); the Dashboard says where a marked tile is, or
// that it went (`calls.tile`). Nothing here runs an action or presses the tile's button.
import { signal } from "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { matchTiles } from "../src/core/callLine";
import type { Doc, Instance } from "../src/core/types";
import type { Store } from "../src/store";
import { ActionTileView } from "../src/ui/ActionTile";
import { callOn, resetCopyCall } from "../src/ui/copyCall";
import { StoreCtx } from "../src/ui/ctx";
import { FIND_COMMAND, MARK_COMMAND, WATCH_MS, findTile, resetPastedTile, setRectOf, tileMarks, wirePastedTile, type Box } from "../src/ui/pastedTile";

const pin = (id: string, input: Record<string, unknown> | undefined, label = "Deploy staging", app = "dev.mini.deploy", action = "deploy.run.v1"): Instance =>
  ({ id, size: "s", ref: { t: "action", app, action, label, ...(input ? { input } : {}) } }) as Instance;

describe("matching tiles", () => {
  it("a tile that sends exactly the call comes first; other apps, other actions and the preview never count", () => {
    const items = [pin("t1", { env: "prod" }, "Deploy prod"), pin("t2", { env: "staging" }), pin("preview", { env: "staging" }), pin("t3", { env: "staging" }, "x", "dev.mini.other"), pin("t4", { env: "staging" }, "x", "dev.mini.deploy", "deploy.stop.v1")];
    expect(matchTiles(items, "dev.mini.deploy", "deploy.run.v1", { env: "staging" })).toEqual([
      { id: "t2", label: "Deploy staging", exact: true }, { id: "t1", label: "Deploy prod", exact: false },
    ]);
    // A tile that sends nothing is exact for a line with no input, keys in any order are the same input.
    expect(matchTiles([pin("t5", undefined, "Run")], "dev.mini.deploy", "deploy.run.v1", {})[0]?.exact).toBe(true);
    expect(matchTiles([pin("t6", { a: 1, b: 2 })], "dev.mini.deploy", "deploy.run.v1", { b: 2, a: 1 })[0]?.exact).toBe(true);
  });
});

// ---- the frame

let root: HTMLElement;
let items: Instance[];
let handlers: Map<string, (input: unknown, ctx?: { task?: string; actor?: { kind?: string } }) => unknown>;
let listener: ((cmd: { name: string; args?: unknown }) => void) | null;
let said: { tile: string; rect: Box | null }[];
let off: () => void;
let boxes: Map<string, DOMRect>;

function makeStore() {
  const doc = signal<Doc | null>({ items } as unknown as Doc);
  return { doc, editing: signal(false), hidden: false, custom: () => undefined, say: vi.fn(), ran: signal({}), decls: signal([]), pinnedDefs: signal({}), loadPinnedDefs: async () => {}, pressTile: vi.fn(async () => {}) };
}
let store: ReturnType<typeof makeStore>;

async function mount() {
  await act(() => render(
    <StoreCtx.Provider value={store as unknown as Store}>
      {items.map((i) => <section key={i.id} data-id={i.id}><ActionTileView inst={i} /></section>)}
    </StoreCtx.Provider>, root));
}
const btn = (id: string) => root.querySelector<HTMLElement>(`[data-call-tile="${id}"] > button`) as HTMLElement;
const tileEl = (id: string) => root.querySelector<HTMLElement>(`[data-call-tile="${id}"]`) as HTMLElement;
const find = (input: unknown, ctx?: { task?: string; actor?: { kind?: string } }) => handlers.get(FIND_COMMAND)?.(input, ctx);
const mark = (args: unknown) => act(() => { listener?.({ name: MARK_COMMAND, args }); });

beforeEach(async () => {
  items = [pin("t1", { env: "prod" }, "Deploy prod"), pin("t2", { env: "staging" })];
  store = makeStore();
  root = document.createElement("div"); document.body.appendChild(root);
  handlers = new Map(); listener = null; said = [];
  boxes = new Map([["t1", new DOMRect(10, 10, 100, 30)], ["t2", new DOMRect(10, 60, 120, 30)]]);
  setRectOf((el) => boxes.get((el.parentElement as HTMLElement).dataset.callTile ?? "") ?? new DOMRect(0, 0, 0, 0));
  callOn.value = true;
  off = wirePastedTile({
    handle: (name, fn) => { handlers.set(name, fn); return () => { handlers.delete(name); }; },
    on: (_ev, fn) => { listener = fn; return () => { listener = null; }; },
    send: (tile, rect) => { said.push({ tile, rect }); },
    store: store as unknown as Parameters<typeof wirePastedTile>[0]["store"],
  });
  await mount();
});
afterEach(() => {
  off();
  act(() => render(null, root)); root.remove();
  setRectOf(null); resetPastedTile(); resetCopyCall();
  vi.useRealTimers();
});

describe("calls.find", () => {
  const ask = { app: "dev.mini.deploy", action: "deploy.run.v1", input: { env: "staging" } };

  it("names the tile on screen that sends exactly this call, with where its button is", () => {
    expect(find(ask)).toEqual({ found: true, tile: "t2", title: "Deploy staging", exact: true, rect: { x: 10, y: 60, w: 120, h: 30 } });
    expect(find({ ...ask, input: { env: "qa" } })).toEqual({ found: true, tile: "t1", title: "Deploy prod", exact: false, rect: { x: 10, y: 10, w: 100, h: 30 } });
    expect(find({ ...ask, action: "deploy.stop.v1" })).toEqual({ found: false });
  });

  it("skips a tile scrolled out of view, and says nothing matched when none is on screen", () => {
    boxes.set("t2", new DOMRect(10, 5000, 120, 30));
    expect(find(ask)).toMatchObject({ found: true, tile: "t1", exact: false });
    boxes.set("t1", new DOMRect(-500, 10, 100, 30));
    expect(find(ask)).toEqual({ found: false });
  });

  it("answers nothing with the lab off, in edit mode, while hidden, to an agent's run, or to a bad question", () => {
    callOn.value = false;
    expect(find(ask)).toEqual({ found: false });
    callOn.value = true;
    store.editing.value = true;
    expect(find(ask)).toEqual({ found: false });
    store.editing.value = false;
    (store as { hidden: boolean }).hidden = true;
    expect(find(ask)).toEqual({ found: false });
    (store as { hidden: boolean }).hidden = false;
    expect(find(ask, { task: "run_1" })).toEqual({ found: false });
    expect(find(ask, { actor: { kind: "agent" } })).toEqual({ found: false });
    expect(find(ask, { actor: { kind: "user" } })).toMatchObject({ found: true });
    for (const bad of [null, "x", { app: 1, action: "deploy.run.v1" }, { app: "dev.mini.deploy" }]) expect(findTile(store as never, bad)).toEqual({ found: false });
  });
});

describe("calls.mark", () => {
  it("draws the shell's marks on the tile and says where it is; never presses it", async () => {
    mark({ tile: "t2", name: "perform", value: "" });
    expect(tileEl("t2").hasAttribute("data-pasted-perform")).toBe(true);
    expect(said).toEqual([{ tile: "t2", rect: { x: 10, y: 60, w: 120, h: 30 } }]);
    mark({ tile: "t2", name: "press", value: "" });
    expect(tileEl("t2").hasAttribute("data-pasted-press")).toBe(true);
    mark({ tile: "t2", name: "perform", value: null });
    mark({ tile: "t2", name: "press", value: null });
    mark({ tile: "t2", name: "hand", value: "same" });
    expect(tileEl("t2").getAttribute("data-pasted-hand")).toBe("same");
    expect(tileEl("t2").hasAttribute("data-pasted-perform")).toBe(false);
    mark({ tile: "t2", name: "hand", value: null });
    expect(tileMarks.value).toEqual({});
    expect(store.pressTile).not.toHaveBeenCalled();
    expect(btn("t2").hasAttribute("data-pasted-hand")).toBe(false); // the mark is on the tile, the button is untouched
  });

  it("follows a marked tile while it moves, and says when it went", async () => {
    vi.useFakeTimers();
    mark({ tile: "t2", name: "hand", value: "same" });
    boxes.set("t2", new DOMRect(10, 160, 120, 30));
    await act(async () => { await vi.advanceTimersByTimeAsync(WATCH_MS); });
    expect(said.at(-1)).toEqual({ tile: "t2", rect: { x: 10, y: 160, w: 120, h: 30 } });
    const before = said.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(WATCH_MS * 3); });
    expect(said).toHaveLength(before); // said once per change
    store.editing.value = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(WATCH_MS); });
    expect(said.at(-1)).toEqual({ tile: "t2", rect: null });
    expect(tileMarks.value).toEqual({});
    expect(tileEl("t2").hasAttribute("data-pasted-hand")).toBe(false);
  });

  it("ignores marks for a tile that is not pinned here, unknown marks, and any mark with the lab off; the lab going off takes them all", () => {
    mark({ tile: "nope", name: "hand", value: "same" });
    mark({ tile: "t2", name: "click", value: "" });
    mark({ tile: "t2", name: "hand", value: { x: 1 } });
    expect(tileMarks.value).toEqual({});
    mark({ tile: "t2", name: "hand", value: "same" });
    expect(tileMarks.value).toEqual({ t2: { hand: "same" } });
    callOn.value = false;
    act(() => { listener?.({ name: "labs.copycall", args: { on: false } }); });
    expect(tileMarks.value).toEqual({});
    mark({ tile: "t2", name: "hand", value: "same" });
    expect(tileMarks.value).toEqual({});
  });
});
