// @vitest-environment happy-dom
// Comments to the Agent (Labs) in the real Canvas: with the switch off nothing of it shows and a click selects as always;
// with it on, a click on a shape opens the composer, Enter hands the comment to the Agent at once, ⌘Enter queues it (a
// numbered pin, the "N annotations" pill, kept in `mini.kv`), the tray sends the checked ones as one message, and
// ⇧⌘Enter adds it to the Agent's chat without a prompt. A personal canvas (its room in the collab host's own kv) is
// real; `mini.ui`, `mini.kv` and the settings event are faked.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  params: {} as Record<string, unknown>, collab: undefined as unknown, kv: undefined as unknown, settings: {} as Record<string, unknown>,
  settingsCbs: new Set<(s: unknown) => void>(), openView: vi.fn(), toast: vi.fn(),
  call: undefined as undefined | ((action: string, input: unknown) => Promise<unknown>),
  cap: undefined as CapCaller["cap"] | undefined,
}));
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<typeof import("@mini/sdk")>()),
  mini: {
    get collab() { return mocks.collab; }, get kv() { return mocks.kv; }, get messages() { return undefined; }, get context() { return { workspace: "ws_1" }; },
    get settings() { return mocks.settings; }, get call() { return mocks.call; }, get cap() { return mocks.cap; }, view: { get params() { return mocks.params; } },
    on: (event: string, cb: (s: unknown) => void) => {
      if (event !== "settings") return () => {};
      mocks.settingsCbs.add(cb);
      return () => { mocks.settingsCbs.delete(cb); };
    },
    ui: { setTitle: vi.fn(), toast: (...a: unknown[]) => mocks.toast(...a), openView: (...a: unknown[]) => mocks.openView(...a) },
    activeInterval: () => () => {},
  },
}));
import { createCollabRoom, MiniApiError, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { makeKv, type CapCaller } from "../../../sdk/js/src/caps";
import { App } from "../src/App";
import { enqueue, MAX_QUEUE, queueKey, readQueue, storedQueue, type AgentLaunch } from "../src/annotate";
import { sentKey, storedSent } from "../src/agentReplies";
import { CANVAS_ROOM, readRoom, type Coords } from "../src/collab";
import { makeCanvasDuplicate } from "../src/duplicate";
import { validShape, type BoxShape as Shape, type Shape as CanvasShape } from "../src/model";
import { moreOffers, moreRow } from "./fixtures/boardMenus";
import { fakeCollab as fakeTeam, relay, teamScope } from "./teamNet";

const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
// ---- the 2D context draws nothing; the stage has a size
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 7 }) : () => {}) })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}

/** A personal `mini.collab`: its rooms live in its own kv, on this device. */
function fakeCollab(scope: CollabScope) {
  const kv = fakeKv();
  const host: CollabHost = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => createCollabRoom(host, name, opts)) as MiniCollab["room"], setMode: vi.fn() };
  return collab;
}

const SCOPE = personalCollabScope("local:ws_1", { workspace: "My space" });
const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const HEADING = "abc:1", BOX = "abc:2";

const host = document.createElement("div");
document.body.append(host);
let collab: MiniCollab | undefined, kv: ReturnType<typeof fakeKv>;
afterEach(() => { render(null, host); mocks.params = {}; mocks.call = undefined; mocks.cap = undefined; mocks.collab = undefined; mocks.kv = undefined; mocks.settings = {}; mocks.settingsCbs.clear(); mocks.openView.mockReset(); mocks.toast.mockReset(); collab = undefined; });

const tick = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** A canvas with an "Event heading" text and a rectangle, the Labs switch as given. */
const mount = async (on: boolean, keep = false) => {
  if (!keep || !collab) {
    collab = fakeCollab(SCOPE);
    kv = fakeKv();
    const r = await collab.room<Shape, never>("canvas", { validate: validShape });
    await r.batch([
      { op: "set", id: HEADING, value: shape({ kind: "text", text: "Event heading", x: 100, y: 100, w: 200, h: 40, fill: "none", stroke: "none", parent: { id: "root", pos: "V" } }), ifSeq: 0 },
      { op: "set", id: BOX, value: shape({ x: 400, y: 100, parent: { id: "root", pos: "W" } }), ifSeq: 0 },
    ]);
    r.close();
  }
  mocks.collab = collab;
  mocks.kv = kv;
  mocks.settings = { labsAnnotate: on };
  await act(async () => { render(<App />, host); });
  await tick(40);
};

const canvas = () => must(host.querySelector("canvas"), "canvas");
/** The view starts at world (-40, -40), zoom 1, and the canvas sits at the page origin: client = world + 40. */
const pointer = async (type: string, wx: number, wy: number) => {
  await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: wx + 40, clientY: wy + 40, bubbles: true, button: 0, pointerId: 1 })); });
};
const clickAt = async (wx: number, wy: number) => { await pointer("pointerdown", wx, wy); await pointer("pointerup", wx, wy); await tick(); };
const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const click = async (b: Element | null) => { expect(b).toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); await tick(); };
const composer = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment for the Agent"]');
const type = async (text: string) => {
  const el = must(composer(), "composer");
  await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const press = async (o: KeyboardEventInit) => {
  await act(async () => { must(composer(), "composer").dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...o })); });
  await tick();
};
/** Comment on the shape at (wx, wy) with `text`, ending with the keys in `o`. */
const comment = async (wx: number, wy: number, text: string, o: KeyboardEventInit) => {
  await clickAt(wx, wy);
  expect(composer()).toBeTruthy();
  await type(text);
  await press({ key: "Enter", ...o });
};
const pill = () => host.querySelector(".annot-pill");
const launched = (i = 0) => mocks.openView.mock.calls[i]?.[0] as AgentLaunch;
/** Turns the mode on from the board's More menu; while it is on, its pressed button stays in the bar. */
const enterComments = async () => { await click(await moreRow("Comment for the Agent", host)); expect(button("Comment for the Agent")?.getAttribute("aria-pressed")).toBe("true"); };

it.each(["ordinary removal", "a Send click in the removal turn"] as const)("keeps an unsent annotation after %s", async scenario => {
  const net = relay();
  const a = fakeTeam(teamScope("member", { id: "usr_asha", name: "Asha" }), net);
  const peer = await a.collab.room<CanvasShape, Coords>(CANVAS_ROOM, { validate: validShape });
  try {
    await peer.batch([
      { op: "arr", key: "coords", value: { relativeAfter: 0 } },
      { op: "set", id: HEADING, value: shape({ kind: "text", text: "Remaining label", x: 100, y: 100, w: 200, h: 40, fill: "none", stroke: "none" }), ifSeq: 0 },
      { op: "set", id: BOX, value: shape({ x: 400, y: 100, parent: { id: "root", pos: "W" } }), ifSeq: 0 },
    ]);
    const own = fakeTeam(teamScope("member"), net);
    mocks.collab = own.collab;
    mocks.settings = { labsAnnotate: true };
    mocks.kv = fakeKv();
    const call = vi.fn(async () => ({}));
    mocks.call = call;
    await act(() => render(<App />, host));
    await vi.waitFor(() => expect(canvas().getAttribute("aria-label")).toContain("2 shapes"));
    await enterComments();
    await clickAt(440, 130);
    const text = "  Keep this private annotation\nwith its exact spaces.  ";
    await type(text);
    const before = net.log.length;
    const send = must(button("Send to the Agent now"));
    await act(async () => {
      await peer.remove(BOX);
      if (scenario !== "ordinary removal") {
        expect(send.isConnected).toBe(true);
        send.click();
      }
    });
    await vi.waitFor(() => expect(canvas().getAttribute("aria-label")).toContain("1 shape"));
    const draft = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Private annotation for a removed shape"]');
    expect(draft()?.value).toBe(text);
    expect(draft()?.readOnly).toBe(true);
    expect(composer()).toBeNull();
    expect(button("Queue for the Agent")).toBeNull();
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
    expect(net.log).toHaveLength(before + 1);
    await click(button("Close private annotation"));
    expect(draft()).toBeNull();
    await clickAt(145, 120);
    expect(composer()?.value).toBe("");
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
    expect(net.log).toHaveLength(before + 1);
  } finally { peer.close(); }
});

describe("Comments to the Agent, switched off", () => {
  it("shows nothing new, and a click on a shape selects it as always", async () => {
    await mount(false);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes");
    expect(button("Comment for the Agent")).toBeNull();
    expect(await moreOffers("Comment for the Agent", host)).toBe(false);
    expect(host.querySelector(".annot-pins, .annot-dock, .annot-composer")).toBeNull();
    expect(host.querySelector(".canvas-app")?.hasAttribute("data-annotating")).toBe(false);
    await clickAt(150, 120);
    expect(composer()).toBeNull();
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
    // C is not a shortcut either
    await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true })); });
    await tick();
    expect(composer()).toBeNull();
    expect(mocks.openView).not.toHaveBeenCalled();
  });

  it("turning it on in Settings shows it at once, and off hides it again", async () => {
    await mount(false);
    await act(async () => { for (const cb of mocks.settingsCbs) cb({ labsAnnotate: true }); });
    await tick();
    expect(await moreOffers("Comment for the Agent", host)).toBe(true);
    await act(async () => { for (const cb of mocks.settingsCbs) cb({ labsAnnotate: false }); });
    await tick();
    expect(await moreOffers("Comment for the Agent", host)).toBe(false);
  });
});

describe("Comments to the Agent, switched on", () => {
  it("a click on a shape opens the composer; Enter sends that one comment to the Agent now", async () => {
    await mount(true);
    await enterComments();
    await comment(150, 120, "Make this heading easier to scan.", {});
    expect(mocks.openView).toHaveBeenCalledTimes(1);
    const l = launched();
    expect(l).toMatchObject({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel" });
    expect(l.params).toMatchObject({ send: true, source: "canvas", prompt: 'On my canvas, about the "Event heading" text: Make this heading easier to scan.' });
    expect(l.params.attachments[0]).toMatchObject({ kind: "text", title: "Canvas · Event heading" });
    expect(mocks.toast).toHaveBeenCalledWith("Sent to the Agent");
    expect(composer()).toBeNull();
    // the click opened the composer instead of selecting
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes");
  });

  it("Shift+Enter is a new line, empty text sends nothing, and a click on empty canvas or Escape closes the composer", async () => {
    await mount(true);
    await enterComments();
    await clickAt(150, 120);
    await press({ key: "Enter" });
    expect(mocks.openView).not.toHaveBeenCalled();
    await type("line one");
    await press({ key: "Enter", shiftKey: true });
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(composer()).toBeTruthy();
    await clickAt(700, 500);
    expect(composer()).toBeNull();
    await clickAt(450, 150);
    expect(host.querySelector(".annot-composer")?.getAttribute("aria-label")).toBe("Comment for the Agent on Rectangle");
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    await tick();
    expect(composer()).toBeNull();
  });

  it("⌘Enter queues: a numbered pin and the pill; the tray sends the checked ones as one message and clears them", async () => {
    await mount(true);
    await enterComments();
    await comment(150, 120, "Bigger", { metaKey: true });
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(composer()).toBeNull();
    expect(pill()?.textContent).toBe("1 annotation");
    expect([...host.querySelectorAll(".annot-pin")].map((p) => p.textContent)).toEqual(["1"]);
    await comment(450, 150, "Round the corners", { ctrlKey: true });
    await comment(450, 150, "Darker fill", { metaKey: true });
    expect(pill()?.textContent).toBe("3 annotations");
    expect([...host.querySelectorAll(".annot-pin")].map((p) => p.textContent)).toEqual(["1", "2", "3"]);
    // kept on this device, for this board and person
    const stored = kv.store.get(queueKey(SCOPE.key, SCOPE.self?.id ?? "me")) as { v: number; items: { text: string }[] };
    expect(stored.items.map((a) => a.text)).toEqual(["Bigger", "Round the corners", "Darker fill"]);

    await click(pill());
    const tray = must(host.querySelector(".annot-tray"), "tray");
    expect(tray.querySelector(".annot-head")?.textContent).toBe("3 annotations");
    expect([...tray.querySelectorAll(".annot-row")].map((r) => r.querySelector(".muted")?.textContent)).toEqual(["#1 · Event heading", "#2 · Rectangle", "#3 · Rectangle"]);
    // uncheck #2, then send
    await act(async () => { must(tray.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1], "#2's box").click(); });
    await tick();
    await click(button("Send 2 checked to the Agent"));
    expect(mocks.openView).toHaveBeenCalledTimes(1);
    expect(launched().params).toMatchObject({ send: true, source: "canvas", prompt: 'Comments on my canvas:\n1. About the "Event heading" text: Bigger\n2. About a rectangle: Darker fill' });
    expect(launched().params.attachments).toHaveLength(1);
    expect(launched().params.attachments[0]?.title).toBe("Canvas · 2 shapes");
    expect(mocks.toast).toHaveBeenCalledWith("Sent 2 comments to the Agent");
    // the sent ones leave; the one left is #1 now
    expect(pill()?.textContent).toBe("1 annotation");
    expect([...host.querySelectorAll(".annot-row")].map((r) => r.querySelector(".muted")?.textContent)).toEqual(["#1 · Rectangle"]);
    await tick();
    expect((kv.store.get(queueKey(SCOPE.key, SCOPE.self?.id ?? "me")) as { items: { text: string }[] }).items.map((a) => a.text)).toEqual(["Round the corners"]);

    // and the queue is still there after the canvas opens again
    render(null, host);
    await mount(true, true);
    expect(pill()?.textContent).toBe("1 annotation");
    // removing the last one takes the pill away
    await click(pill());
    await click(button("Remove #1"));
    expect(pill()).toBeNull();
  });

  it("sending the queue leaves what another pane queued since this one read it", async () => {
    await mount(true);
    await enterComments();
    const key = queueKey(SCOPE.key, SCOPE.self?.id ?? "me"), saved = () => readQueue(kv.store.get(key)).map((a) => a.text);
    await comment(150, 120, "Bigger", { metaKey: true });
    const theirs = enqueue(readQueue(kv.store.get(key)), { shape: HEADING, kind: "text", label: "Event heading", rect: { x: 100, y: 100, w: 200, h: 40 } }, "From the other pane", "peer", 2);
    await kv.set(key, storedQueue(must(theirs)));
    await click(pill());
    await click(button("Send 1 checked to the Agent"));
    expect(launched().params.prompt).toContain("Bigger");
    await tick();
    expect(saved()).toEqual(["From the other pane"]);
    expect(pill()?.textContent).toBe("1 annotation");
  });

  it.each(["competing pane", "uncertain receipt", "full queue"] as const)("keeps private Canvas annotations during a %s", async race => {
    await mount(true);
    await enterComments();
    const key = queueKey(SCOPE.key, SCOPE.self?.id ?? "me");
    let peer = must(enqueue([], { shape: HEADING, kind: "text", label: "Event heading", rect: { x: 100, y: 100, w: 200, h: 40 } },
      "Private wording from the other pane", "peer-first", 1));
    if (race === "full queue") {
      peer = Array.from({ length: MAX_QUEUE }, (_, i) => ({ ...must(peer[0]), id: `peer-${i}`, n: i + 1 }));
    }
    const ours = "  Private wording from this pane.  ";
    const saved = () => readQueue(kv.store.get(key));
    let attempt = 0;
    const swap = vi.fn(async (where: string, expected: unknown, next: unknown, _work?: string): Promise<boolean | undefined> => {
      expect(where).toBe(key);
      if (++attempt === 1) {
        if (race === "competing pane") { await kv.set(key, storedQueue(peer)); return false; }
        if (race === "uncertain receipt") { await kv.set(key, next); return undefined; }
      }
      if (JSON.stringify(kv.store.get(where)) !== JSON.stringify(expected)) return false;
      await kv.set(where, next);
      return true;
    });
    Object.assign(kv, { compareExchange: swap });
    if (race === "full queue") await kv.set(key, storedQueue(peer));
    await clickAt(450, 150);
    await type(ours);
    await press({ key: "Enter", metaKey: true });

    if (race === "full queue") {
      expect(saved()).toEqual(peer);
      expect(composer()?.value).toBe(ours);
      expect(swap).not.toHaveBeenCalled();
      expect(mocks.openView).not.toHaveBeenCalled();
      return;
    }
    if (race === "uncertain receipt") {
      expect(composer()?.value).toBe(ours);
      expect(saved().map(entry => entry.text)).toEqual([ours.trim()]);
      expect(swap).toHaveBeenCalledTimes(1);
      await press({ key: "Enter", metaKey: true }); // Explicitly check the same append ID.
      expect(swap).toHaveBeenCalledTimes(1);
    } else {
      expect(saved().map(entry => entry.text)).toEqual([peer[0]?.text, ours.trim()]);
      expect(swap).toHaveBeenCalledTimes(2);
    }
    expect(composer()).toBeNull();
    expect(mocks.openView).not.toHaveBeenCalled();
    await act(() => render(null, host));
    await mount(true, true);
    await click(pill());
    const queuedTexts = [...host.querySelectorAll(".annot-row")].map(row => row.textContent);
    expect(queuedTexts).toHaveLength(race === "competing pane" ? 2 : 1);
    expect(queuedTexts.at(-1)).toContain(ours.trim());
    expect(mocks.openView).not.toHaveBeenCalled();
  });

  it.each(["missing operation", "malformed committed", "malformed uncommitted", "non-boolean acknowledgment", "permission refusal", "transport failure"] as const)(
    "distinguishes an SDK-shaped annotation queue host with %s", async scenario => {
      await mount(true);
      await enterComments();
      const key = queueKey(SCOPE.key, SCOPE.self?.id ?? "me");
      const prior = must(enqueue([], { shape: HEADING, kind: "text", label: "Event heading", rect: { x: 100, y: 100, w: 200, h: 40 } },
        "Prior draft from another pane", "peer-cas", 1));
      const exactDraft = "  New private annotation  ";
      let compares = 0;
      const cap = vi.fn(async (name: string, op: string, args: {
        key: string; expectedWorkspace?: string; value?: unknown;
        expected?: { present: boolean; value?: unknown }; replacement?: { present: boolean; value?: unknown };
      }) => {
        expect(name).toBe("storage.kv");
        expect(args.expectedWorkspace).toBe("ws_1");
        if (op === "getGuarded") return { value: kv.store.get(args.key) };
        if (op === "setGuarded") { kv.store.set(args.key, args.value); return {}; }
        if (op !== "compareExchange") throw new Error(`unexpected operation ${op}`);
        expect(args.key).toBe(key);
        if (++compares === 1) {
          if (scenario === "missing operation") {
            // An old Host returns this before applying anything. A different pane wrote meanwhile.
            kv.store.set(key, storedQueue(prior));
            throw new MiniApiError("not_found", "storage.kv has no operation compareExchange.", 404);
          }
          if (scenario === "permission refusal") throw new MiniApiError("forbidden", "This workspace could not be written.", 403);
          if (scenario === "transport failure") throw new MiniApiError("network_error", "The response was lost.");
          if (scenario === "malformed committed") kv.store.set(key, args.replacement?.value);
          return scenario === "non-boolean acknowledgment" ? { swapped: "unsupported" } : {};
          // A success envelope without a usable acknowledgment is not an unknown-op signal.
        }
        const previous = args.expected?.present ? args.expected.value : undefined;
        if (JSON.stringify(kv.store.get(key)) !== JSON.stringify(previous)) return { swapped: false };
        kv.store.set(key, args.replacement?.value);
        return { swapped: true };
      });
      mocks.cap = cap as CapCaller["cap"];
      const typedKv = makeKv({ cap: mocks.cap, capStream: async function* () {}, request: async () => { throw new Error("unexpected request"); },
        fetch: async () => { throw new Error("unexpected fetch"); } });
      expect(typeof typedKv.compareExchange).toBe("function");
      Object.assign(kv, typedKv);
      const saved = () => readQueue(kv.store.get(key));
      const plain = () => cap.mock.calls.filter(([, op]) => op === "setGuarded");
      const ids = () => cap.mock.calls.filter(([, op]) => op === "compareExchange").map(([, , args]) => readQueue(args.replacement?.value).at(-1)?.id);
      await clickAt(450, 150);
      await type(exactDraft);
      await press({ key: "Enter", metaKey: true });
      if (scenario === "missing operation") {
        expect(saved().map(row => row.text)).toEqual([prior[0]?.text, exactDraft.trim()]);
        expect(plain()).toHaveLength(1);
        expect(compares).toBe(1);
      } else {
        expect(composer()?.value).toBe(exactDraft);
        expect(plain()).toHaveLength(0);
        expect(saved()).toHaveLength(scenario === "malformed committed" ? 1 : 0);
        const id = ids()[0];
        expect(id).toBeTruthy();
        await press({ key: "Enter", metaKey: true });
        expect(saved().map(row => [row.id, row.text])).toEqual([[id, exactDraft.trim()]]);
        expect(ids()).toEqual(scenario === "malformed committed" ? [id] : [id, id]);
        expect(plain()).toHaveLength(0);
      }
      expect(composer()).toBeNull();
      expect(mocks.openView).not.toHaveBeenCalled();
    },
  );

  it.each(["compare loss", "removed", "missing operation", "malformed committed", "malformed uncommitted", "transport"] as const)(
    "changes only the reviewed Canvas annotation checkbox with %s", async scenario => {
      await mount(true);
      await enterComments();
      await comment(450, 150, "Existing private annotation A", { metaKey: true });
      await click(pill());
      const key = queueKey(SCOPE.key, SCOPE.self?.id ?? "me");
      const a = must(readQueue(kv.store.get(key))[0]);
      const target: Parameters<typeof enqueue>[1] = { shape: HEADING, kind: "text", label: "Heading", rect: { x: 100, y: 100, w: 200, h: 40 } };
      const peer = must(enqueue(scenario === "removed" ? [] : [a], target, "New wording from another pane", "peer-new", 1));
      kv.store.set(key, storedQueue(peer));
      const cap = vi.fn(async (name: string, op: string, args: {
        key: string; expectedWorkspace?: string; value?: unknown;
        expected?: { present: boolean; value?: unknown }; replacement?: { present: boolean; value?: unknown };
      }) => {
        expect(name).toBe("storage.kv");
        expect(args.key).toBe(key);
        expect(args.expectedWorkspace).toBe("ws_1");
        if (op === "getGuarded") return { value: kv.store.get(key) };
        if (op === "setGuarded") { kv.store.set(key, args.value); return {}; }
        if (op !== "compareExchange") throw new Error(`unexpected operation ${op}`);
        if (cap.mock.calls.filter(([, method]) => method === "compareExchange").length === 1) {
          if (scenario === "compare loss") {
            kv.store.set(key, storedQueue(must(enqueue(peer, target, "Another simultaneous annotation", "peer-racing", 2))));
            return { swapped: false };
          }
          if (scenario === "missing operation") throw new MiniApiError("not_found", "storage.kv has no operation compareExchange.", 404);
          if (scenario === "transport") throw new MiniApiError("network_error", "The response was lost.");
          if (scenario === "malformed committed") kv.store.set(key, args.replacement?.value);
          if (scenario.startsWith("malformed")) return {};
        }
        if (JSON.stringify(kv.store.get(key)) !== JSON.stringify(args.expected?.value)) return { swapped: false };
        kv.store.set(key, args.replacement?.value);
        return { swapped: true };
      });
      mocks.cap = cap as CapCaller["cap"];
      Object.assign(kv, makeKv({ cap: mocks.cap, capStream: async function* () {}, request: async () => { throw new Error("unexpected request"); },
        fetch: async () => { throw new Error("unexpected fetch"); } }));

      const input = () => host.querySelector<HTMLInputElement>('.annot-row input[type="checkbox"]');
      expect(must(input()).checked).toBe(true);
      await click(input());
      const saved = () => readQueue(kv.store.get(key));
      const writes = (method: string) => cap.mock.calls.filter(([, op]) => op === method);
      expect(saved().some(row => row.id === "peer-new"), "changing one checkbox must never drop another pane's saved annotation").toBe(true);
      if (scenario === "removed") {
        expect(saved().map(row => row.id)).toEqual(["peer-new"]);
        expect(writes("compareExchange")).toHaveLength(0);
        expect(host.textContent).not.toContain(a.text);
      } else {
        expect(saved().find(row => row.id === a.id)?.checked).toBe(scenario === "malformed uncommitted" || scenario === "transport");
        expect(writes("compareExchange")).toHaveLength(scenario === "compare loss" ? 2 : 1);
      }
      expect(writes("setGuarded")).toHaveLength(scenario === "missing operation" ? 1 : 0);
      if (scenario === "compare loss") expect(saved().map(row => row.id)).toEqual([a.id, "peer-new", "peer-racing"]);
      if (scenario.startsWith("malformed") || scenario === "transport") {
        expect(host.textContent).toContain("Could not confirm this queue was saved");
        expect(input()?.checked).toBe(true); // Do not paint an unconfirmed write as success.
      }
      if (scenario === "malformed committed") {
        await click(must(input())); // A fresh person-initiated check observes the already saved value.
        expect(input()?.checked).toBe(false);
        expect(writes("compareExchange")).toHaveLength(1);
        expect(writes("setGuarded")).toHaveLength(0);
      }
      expect(mocks.openView).not.toHaveBeenCalled();
    },
  );

  it.each(["compare loss", "changed", "missing operation", "malformed committed", "malformed uncommitted"] as const)(
    "removes only the exact local Canvas annotation with %s", async scenario => {
      await mount(true);
      await enterComments();
      await comment(450, 150, "Reviewed private annotation A", { metaKey: true });
      await click(pill());
      const key = queueKey(SCOPE.key, SCOPE.self?.id ?? "me");
      const a = must(readQueue(kv.store.get(key))[0]);
      const target: Parameters<typeof enqueue>[1] = { shape: HEADING, kind: "text", label: "Heading", rect: { x: 100, y: 100, w: 200, h: 40 } };
      const latest = scenario === "changed" ? { ...a, checked: !a.checked } : a;
      const peer = must(enqueue([latest], target, "An independent review in another pane", "peer-new", 1));
      kv.store.set(key, storedQueue(peer));
      const cap = vi.fn(async (name: string, op: string, args: {
        key: string; expectedWorkspace?: string; value?: unknown;
        expected?: { present: boolean; value?: unknown }; replacement?: { present: boolean; value?: unknown };
      }) => {
        expect(name).toBe("storage.kv");
        expect(args.key).toBe(key);
        expect(args.expectedWorkspace).toBe("ws_1");
        if (op === "getGuarded") return { value: kv.store.get(key) };
        if (op === "setGuarded") { kv.store.set(key, args.value); return {}; }
        if (op !== "compareExchange") throw new Error("unexpected operation: " + op);
        if (cap.mock.calls.filter(([, method]) => method === "compareExchange").length === 1) {
          if (scenario === "compare loss") {
            kv.store.set(key, storedQueue(must(enqueue(peer, target, "A racing review", "peer-racing", 2))));
            return { swapped: false };
          }
          if (scenario === "missing operation") throw new MiniApiError("not_found", "storage.kv has no operation compareExchange.", 404);
          if (scenario === "malformed committed") kv.store.set(key, args.replacement?.value);
          if (scenario.startsWith("malformed")) return {};
        }
        if (JSON.stringify(kv.store.get(key)) !== JSON.stringify(args.expected?.value)) return { swapped: false };
        kv.store.set(key, args.replacement?.value);
        return { swapped: true };
      });
      mocks.cap = cap as CapCaller["cap"];
      Object.assign(kv, makeKv({ cap: mocks.cap, capStream: async function* () {}, request: async () => { throw new Error("unexpected request"); },
        fetch: async () => { throw new Error("unexpected fetch"); } }));
      await click(button("Remove #1"));
      const saved = () => readQueue(kv.store.get(key));
      const writes = (method: string) => cap.mock.calls.filter(([, op]) => op === method);
      expect(saved().some(row => row.id === "peer-new"), "removing one annotation must never drop another pane's saved note").toBe(true);
      expect(saved().map(row => row.id)).toEqual(scenario === "compare loss" ? ["peer-new", "peer-racing"]
        : scenario === "changed" || scenario === "malformed uncommitted" ? [a.id, "peer-new"] : ["peer-new"]);
      expect(saved().map(row => row.n)).toEqual(saved().map((_, i) => i + 1));
      expect(writes("compareExchange")).toHaveLength(scenario === "compare loss" ? 2 : scenario === "changed" ? 0 : 1);
      expect(writes("setGuarded")).toHaveLength(scenario === "missing operation" ? 1 : 0);

      if (scenario === "changed") {
        expect(host.textContent).toContain(a.text);
        expect(host.textContent).toContain("That annotation changed in another pane");
      }
      if (scenario.startsWith("malformed")) {
        expect(host.textContent).toContain("Could not confirm this queue was saved");
        expect(host.textContent).toContain(a.text); // No false removal on an unknown receipt.
      }
      if (scenario === "malformed committed") {
        await click(button("Remove #1")); // Fresh read finds exact reviewed ID gone; never write again.
        expect(host.textContent).not.toContain(a.text);
        expect(writes("compareExchange")).toHaveLength(1);
        expect(writes("setGuarded")).toHaveLength(0);
      }
      expect(mocks.openView).not.toHaveBeenCalled();
    },
  );

  it("keeps both exact private drafts when typing continues during an uncertain queue append", async () => {
    await mount(true);
    await enterComments();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const swap = vi.fn(async () => { await held; return undefined; });
    Object.assign(kv, { compareExchange: swap });
    const previous = "  Earlier annotation  ", newer = "  New wording in the editor  ";
    try {
      await clickAt(450, 150);
      await type(previous);
      await press({ key: "Enter", metaKey: true });
      await vi.waitFor(() => expect(swap).toHaveBeenCalledTimes(1));
      await type(newer);
      await act(async () => { release(); await held; });
      const copies = () => host.querySelector<HTMLTextAreaElement>('[aria-label="Previous annotation draft"]');
      expect(composer()?.value).toBe(newer);
      await vi.waitFor(() => expect(copies()?.value).toBe(previous));
      const disclosure = must(copies()?.closest("details"));
      await click(must(disclosure.querySelector("summary")));
      expect(copies()?.value).toBe(previous);
      expect(copies()?.readOnly).toBe(true);
      await press({ key: "Enter", metaKey: true });
      expect(swap).toHaveBeenCalledTimes(1);
      expect(composer()?.value).toBe(newer);
      expect(copies()?.value).toBe(previous);
      await click([...disclosure.querySelectorAll("button")].find(button => button.textContent?.trim() === "Dismiss draft copy") ?? null);
      expect(copies()).toBeNull();
      expect(composer()?.value).toBe(newer);
      expect(mocks.openView).not.toHaveBeenCalled();
    } finally { release(); }
  });

  it("reports only the latest annotation queue write and preserves text if it fails", async () => {
    await mount(true);
    await enterComments();
    const key = queueKey(SCOPE.key, SCOPE.self?.id ?? "me");
    const set = kv.set.bind(kv);
    let finishOld!: () => void, failNew!: () => void;
    const oldest = new Promise<void>(resolve => { finishOld = resolve; });
    const newest = new Promise<void>(resolve => { failNew = resolve; });
    let calls = 0;
    vi.spyOn(kv, "set").mockImplementation(async (name, value) => {
      if (name === key) {
        const call = ++calls;
        if (call === 1) await oldest;
        if (call === 2) { await newest; throw new Error("Fixture device write refused"); }
      }
      return set(name, value);
    });
    const tray = () => host.querySelector('[aria-label="Annotations for the Agent"]');
    const note = () => tray()?.querySelector('[role="status"]')?.textContent;
    try {
      await comment(150, 120, "Earlier local annotation", { metaKey: true });
      await comment(450, 150, "Newer local annotation", { metaKey: true });
      await click(pill());
      expect(note() ?? "").toContain("Saving this queue on this device");
      expect(calls).toBe(1);
      await act(async () => { finishOld(); await oldest; });
      await vi.waitFor(() => expect(calls).toBe(2));
      expect(note() ?? "").toContain("Saving this queue on this device");
      await act(async () => { failNew(); await newest; });
      await vi.waitFor(() => expect(note()).toContain("Could not confirm this queue was saved"));
      expect(tray()?.textContent).toContain("Newer local annotation");
      expect((kv.store.get(key) as { items: { text: string }[] }).items.map(item => item.text)).toEqual(["Earlier local annotation"]);
      const checkbox = tray()?.querySelector('input[type="checkbox"], button[role="checkbox"]');
      await click(checkbox ?? null);
      await vi.waitFor(() => expect(note()).toBeUndefined());
      expect((kv.store.get(key) as { items: { text: string }[] }).items.map(item => item.text)).toEqual(["Earlier local annotation", "Newer local annotation"]);
      expect(calls).toBe(3);
      expect(mocks.openView).not.toHaveBeenCalled();
    } finally { finishOld(); failNew(); }
  });

  it("recovers the saved annotations without overwriting them after the queue read fails", async () => {
    await mount(true);
    await enterComments();
    await comment(150, 120, "Previously queued", { metaKey: true });
    const key = queueKey(SCOPE.key, SCOPE.self?.id ?? "me");
    const saved = () => (kv.store.get(key) as { items: { text: string }[] }).items.map(item => item.text);
    expect(saved()).toEqual(["Previously queued"]);
    const get = kv.get.bind(kv);
    let fail = true;
    vi.spyOn(kv, "get").mockImplementation(async (name) => {
      if (fail && name === key) throw new Error("Temporary storage read error");
      return get(name);
    });
    const set = vi.spyOn(kv, "set");
    await act(() => { render(null, host); });
    await mount(true, true);
    await enterComments();
    await clickAt(450, 150);
    await type("New unsent annotation");
    await press({ key: "Enter", metaKey: true });
    expect(saved()).toEqual(["Previously queued"]);
    expect(composer()?.value).toBe("New unsent annotation");
    expect(set.mock.calls.filter(([name]) => name === key)).toHaveLength(0);
    expect(mocks.openView).not.toHaveBeenCalled();

    fail = false;
    await click(button("Retry loading annotations"));
    expect(pill()?.textContent).toBe("1 annotation");
    expect(composer()?.value).toBe("New unsent annotation");
    expect(set.mock.calls.filter(([name]) => name === key)).toHaveLength(0);
    await press({ key: "Enter", metaKey: true });
    expect(saved()).toEqual(["Previously queued", "New unsent annotation"]);
    expect(mocks.openView).not.toHaveBeenCalled();
  });


  it("a retry pressed from the keyboard hands it to the queue that came back, or keeps it when the read fails again", async () => {
    await mount(true);
    await enterComments();
    await comment(150, 120, "Previously queued", { metaKey: true });
    const key = queueKey(SCOPE.key, SCOPE.self?.id ?? "me");
    const get = kv.get.bind(kv);
    let fail = true;
    vi.spyOn(kv, "get").mockImplementation(async (name) => {
      if (fail && name === key) throw new Error("Temporary storage read error");
      return get(name);
    });
    await act(() => { render(null, host); });
    await mount(true, true);
    const retry = () => button("Retry loading annotations");
    retry()?.focus();
    await click(retry());
    expect(retry()).toBeTruthy();
    expect(document.activeElement).toBe(retry());
    fail = false;
    await click(retry());
    expect(retry()).toBeNull();
    expect(pill()?.textContent).toBe("1 annotation");
    expect(document.activeElement).toBe(pill());
  });

  it("keeps annotations and Agent replies on their exact Canvas room when copied shapes share IDs", async () => {
    await mount(true);
    await enterComments();
    await comment(150, 120, "Original-only draft", { metaKey: true });

    const author = SCOPE.self?.id ?? "me";
    const originalQueue = queueKey(SCOPE.key, author);
    const originalSent = sentKey(SCOPE.key, author);
    const savedQueue = copy(kv.store.get(originalQueue));
    const savedReply = storedSent([{
      id: "original-sent", items: [{ shape: HEADING, label: "Event heading", text: "Original-only question" }],
      prompt: "Original-only question", sentAt: Date.now(), state: "answered", runId: "original-run", answer: "Original-only answer",
    }]);
    await kv.set(originalSent, savedReply);

    const roomHost = must(collab);
    const original = await roomHost.room<CanvasShape, Coords>(CANVAS_ROOM, { validate: validShape });
    const board = "canvas.copy.annotate-fixture";
    const makeDuplicate = makeCanvasDuplicate(() => ({
      refusal: () => null, source: () => ({ doc: readRoom(original).doc }),
      open: name => roomHost.room<CanvasShape, Coords>(name, { validate: validShape, scope: "personal" }),
    }), () => board);
    try {
      expect(await makeDuplicate.duplicate({ params: {} })).toMatchObject({ params: { board } });
    } finally { original.close(); }

    await act(() => { render(null, host); });
    mocks.params = { board };
    await mount(true, true);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes");
    expect.soft(pill()?.textContent).toBeUndefined();
    expect.soft(host.querySelector(".annot-sent")?.getAttribute("data-shape")).toBeUndefined();
    await enterComments();
    await comment(150, 120, "Copy-only draft", { metaKey: true });
    await comment(450, 150, "Copy-only question", {});
    expect.soft(pill()?.textContent).toBe("1 annotation");
    expect.soft([...host.querySelectorAll(".annot-sent")].map(pin => pin.getAttribute("data-shape"))).toEqual([BOX]);
    expect.soft(kv.store.get(originalQueue)).toEqual(savedQueue);
    expect.soft(kv.store.get(originalSent)).toEqual(savedReply);

    await act(() => { render(null, host); });
    await mount(true, true);
    await click(pill());
    expect(host.querySelector(".annot-row")?.textContent).toContain("Copy-only draft");
    await click(host.querySelector(`.annot-sent[data-shape="${BOX}"]`));
    expect(host.querySelector(".annot-said")?.textContent).toContain("Copy-only question");

    await act(() => { render(null, host); });
    mocks.params = {};
    await mount(true, true);
    await click(pill());
    expect(host.querySelector(".annot-row")?.textContent).toContain("Original-only draft");
    await click(host.querySelector(`.annot-sent[data-shape="${HEADING}"]`));
    expect(host.querySelector(".annot-reply")?.textContent).toBe("Original-only answer");
  });

  it("a queued comment's pin follows its shape; once the shape is deleted the pin hides and the tray says so", async () => {
    await mount(true);
    await enterComments();
    await comment(450, 150, "Round the corners", { metaKey: true });
    const pin = must(host.querySelector<HTMLElement>(".annot-pin"), "pin");
    await tick(40);
    // the rectangle's top-left (400, 100) on screen, at zoom 1 from (-40, -40)
    expect(must(pin.parentElement).style.transform).toBe("translate(440px, 140px) translate(-50%, -50%)");
    expect(must(pin.parentElement).style.visibility).toBe("");
    // leave comment mode, select the rectangle and delete it
    await click(button("Comment for the Agent"));
    await clickAt(450, 150);
    await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })); });
    await tick(40);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 1 shape");
    expect(must(must(host.querySelector<HTMLElement>(".annot-pin"), "pin").parentElement).style.visibility).toBe("hidden");
    await click(pill());
    expect(host.querySelector(".annot-row .muted")?.textContent).toBe("#1 · Rectangle · shape removed");
    // it can still be sent, as it was when queued
    await click(button("Send 1 checked to the Agent"));
    expect(launched().params.prompt).toBe("Comments on my canvas:\n1. About a rectangle: Round the corners");
    expect(pill()).toBeNull();
  });

  it("⇧⌘Enter adds the comment to the Agent's chat: no prompt, no send", async () => {
    await mount(true);
    await enterComments();
    await comment(450, 150, "Too much padding", { metaKey: true, shiftKey: true });
    expect(mocks.openView).toHaveBeenCalledTimes(1);
    const l = launched();
    expect(l.slot).toBe("sidebar-panel");
    expect(l.params).not.toHaveProperty("prompt");
    expect(l.params).not.toHaveProperty("send");
    expect(l.params.attachments[0]?.text).toContain("Too much padding");
    expect(mocks.toast).toHaveBeenCalledWith("Added to the Agent chat");
    expect(pill()).toBeNull();
  });

  it("hands one Canvas annotation to the Agent when Enter and Send arrive before the composer closes", async () => {
    await mount(true);
    await enterComments();
    await clickAt(150, 120);
    await type("Keep this heading");
    const input = must(composer(), "composer");
    const send = must(button("Send to the Agent now"), "send");
    await act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      send.click();
    });
    expect(mocks.openView).toHaveBeenCalledTimes(1);
    expect(launched().params.prompt).toContain("Keep this heading");
    expect(composer()).toBeNull();

    await clickAt(450, 150);
    await type("Move the card");
    await click(button("Send to the Agent now"));
    expect(mocks.openView).toHaveBeenCalledTimes(2);
    expect(launched(1).params.prompt).toContain("Move the card");
  });

  it.each([
    { action: "Enter", button: null },
    { action: "Escape", button: null },
    { action: "Send", button: "Send to the Agent now" },
    { action: "Queue", button: "Queue for the Agent" },
    { action: "Add to chat", button: "Add to the Agent chat" },
  ])("keeps the Canvas annotation private while composing: $action", async ({ action, button: label }) => {
    await mount(true);
    await enterComments();
    await clickAt(150, 120);
    const input = must(composer(), "composer");
    const queue = queueKey(SCOPE.key, SCOPE.self?.id ?? "me");
    await act(() => { input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    await type("途中");
    if (label) await click(button(label));
    else await press({ key: action, ...(action === "Escape" ? { isComposing: true } : {}) });

    expect(mocks.openView).not.toHaveBeenCalled();
    expect(kv.store.has(queue)).toBe(false);
    expect(composer()).toBe(input);
    expect(input.value).toBe("途中");
    expect(document.activeElement).toBe(input);

    const final = "完成したコメント";
    await act(() => {
      input.value = final;
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    if (label) await click(button(label));
    else {
      await act(() => {
        const candidateKey = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
        Object.defineProperty(candidateKey, "keyCode", { value: 229 });
        input.dispatchEvent(candidateKey);
      });
      await press({ key: "Enter", repeat: true });
      expect(mocks.openView).not.toHaveBeenCalled();
      if (action === "Escape") {
        await press({ key: "Escape" });
        expect(composer()).toBeNull();
        expect(mocks.openView).not.toHaveBeenCalled();
        return;
      }
      await press({ key: "Enter" });
    }
    expect(composer()).toBeNull();
    if (action === "Queue") {
      expect(kv.store.get(queue)).toMatchObject({ items: [{ text: final }] });
      expect(mocks.openView).not.toHaveBeenCalled();
    } else {
      expect(mocks.openView).toHaveBeenCalledTimes(1);
      if (action === "Add to chat") {
        expect(launched().params).not.toHaveProperty("prompt");
        expect(launched().params.attachments[0]?.text).toContain(final);
      } else expect(launched().params.prompt).toContain(final);
    }
  });

  it("the buttons do the same without the keyboard, and a refused hand-off keeps the comment", async () => {
    await mount(true);
    await enterComments();
    await clickAt(150, 120);
    await type("Bigger");
    mocks.openView.mockImplementationOnce(() => { throw new Error("Not allowed to open other apps."); });
    await click(button("Send to the Agent now"));
    expect(composer()?.value).toBe("Bigger");
    expect(host.querySelector(".toast-wrap")?.textContent).toContain("Not allowed to open other apps.");
    expect(mocks.toast).not.toHaveBeenCalled();
    await click(button("Queue for the Agent"));
    expect(pill()?.textContent).toBe("1 annotation");
    await clickAt(150, 120);
    await type("Also this");
    await click(button("Add to the Agent chat"));
    expect(launched(1).params).not.toHaveProperty("prompt");
  });

  it("sends a picture of the board around the shape, numbered as the message when several go together", async () => {
    const shot = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,iVBORw0KGgo=");
    try {
      await mount(true);
      await enterComments();
      await comment(150, 120, "Bigger", {});
      expect(launched().params.attachments).toHaveLength(2);
      expect(launched().params.attachments[1]).toEqual({ kind: "image", title: "Canvas picture · Event heading", mediaType: "image/png", data: "iVBORw0KGgo=" });
      await comment(150, 120, "Bolder", { metaKey: true });
      await comment(450, 150, "Rounder", { metaKey: true });
      await click(pill());
      await click(button("Send 2 checked to the Agent"));
      expect(launched(1).params.attachments.map((x) => x.kind)).toEqual(["text", "image"]);
      expect(launched(1).params.attachments[0].text).toContain("marked with its number");
    } finally { shot.mockRestore(); }
  });

  it("a comment sent now keeps a pin that brings the Agent's answer back beside the shape, kept on this device", async () => {
    let sentAt = 0;
    mocks.call = vi.fn(async (action: string) => {
      if (action === "agent.runs.list.v1") {
        return { runs: [
          { id: "run_bot", title: "Daily digest", startedAt: sentAt + 100, triggerSource: "trg_1", status: "running" },
          { id: "run_1", title: 'On my canvas, about the "Event heading" text: Make this…', startedAt: sentAt + 300, status: "running" },
        ] };
      }
      if (action === "agent.run.get.v1") return { runId: "run_1", status: "done", text: "Try a 32px heading and a shorter line." };
      throw new Error(`unexpected ${action}`);
    });
    await mount(true);
    await enterComments();
    sentAt = Date.now();
    await comment(150, 120, "Make this heading easier to scan.", {});
    const pin = () => host.querySelector<HTMLButtonElement>(".annot-sent");
    expect(pin()?.getAttribute("data-state")).toBe("finding");
    expect(pin()?.getAttribute("aria-label")).toBe("The Agent on Event heading: Sent. Waiting for the Agent to start.");
    await tick(1700);
    expect(pin()?.getAttribute("data-state")).toBe("answered");
    expect(mocks.call).toHaveBeenCalledWith("agent.run.get.v1", { task: "run_1" });
    // it sits on the heading's top-left corner, like a queued pin
    expect(must(must(pin()).parentElement).style.transform).toBe("translate(140px, 140px) translate(-50%, -50%)");

    await click(pin());
    const card = must(host.querySelector('[role="dialog"][aria-label="The Agent on Event heading"]'), "answer card");
    expect(card.querySelector(".annot-said")?.textContent).toBe("You Make this heading easier to scan.");
    expect(card.querySelector(".annot-state")?.textContent).toBe("The Agent answered.");
    expect(card.querySelector(".annot-reply")?.textContent).toBe("Try a 32px heading and a shorter line.");
    // A long answer scrolls in its list, so the list takes the keyboard.
    expect(card.querySelector<HTMLElement>('[aria-label="Comments you sent about this shape"]')?.tabIndex).toBe(0);
    await click([...card.querySelectorAll("button")].find((b) => b.textContent === "Open the Agent") ?? null);
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel" });
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    await tick();
    expect(host.querySelector(".annot-answer")).toBeNull();

    // the canvas opens again: the answer is still there, read from this device, and Clear takes it away
    render(null, host);
    mocks.call = vi.fn(async () => ({ runs: [] }));
    await mount(true, true);
    expect(pin()?.getAttribute("data-state")).toBe("answered");
    await click(pin());
    await click(button("Clear the Agent's answers on Event heading"));
    expect(pin()).toBeNull();
    await tick();
    expect(kv.store.get(sentKey(SCOPE.key, SCOPE.self?.id ?? "me"))).toEqual({ v: 1, items: [] });
  });

  it.each(["typed", "first composition"] as const)("keeps an exact unsent annotation when opening a saved Canvas answer (%s)", async mode => {
    await mount(true);
    const key = sentKey(SCOPE.key, SCOPE.self?.id ?? "me");
    const saved = storedSent([{
      id: "old-answer", items: [{ shape: HEADING, label: "Event heading", text: "Earlier annotation" }],
      prompt: "Earlier annotation", sentAt: Date.now(), state: "answered", runId: "old-run", answer: "Earlier confirmed answer",
    }]);
    await kv.set(key, saved);
    await act(() => { render(null, host); });
    const call = vi.fn(async () => ({}));
    mocks.call = call;
    await mount(true, true);
    const reads = vi.spyOn(kv, "get"), writes = vi.spyOn(kv, "set");
    const pin = () => host.querySelector('.annot-sent[data-shape="' + HEADING + '"]');
    await vi.waitFor(() => expect(pin()).toBeTruthy());
    await enterComments();
    await clickAt(450, 150);
    const input = must(composer());
    const text = "  Keep my private wording\n完成した文字  ";
    if (mode === "typed") await type(text);
    else await act(() => { input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    await click(pin());
    expect(composer(), "reading an old answer must not close the exact active private draft").toBe(input);
    expect(host.querySelector(".annot-answer")).toBeNull();
    if (mode === "first composition") {
      await act(() => {
        input.value = text;
        input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "完成した文字" }));
      });
      await click(pin()); // The now-finished text, without a trailing Input, also remains private.
    }
    expect(composer()?.value).toBe(text);
    expect(host.querySelector(".annot-answer")).toBeNull();
    expect(host.textContent).toContain("Finish or close your current annotation before opening an answer.");

    await type("");
    await click(pin());
    expect(composer()).toBeNull();
    expect(host.querySelector(".annot-reply")?.textContent).toBe("Earlier confirmed answer");
    expect(call).not.toHaveBeenCalled();
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(reads).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(kv.store.get(key)).toEqual(saved);
  });

  it.each(["pending", "failed"] as const)("keeps saved Agent answer receipts during a %s local read", async (state) => {
    await mount(true);
    const key = sentKey(SCOPE.key, SCOPE.self?.id ?? "me");
    const saved = storedSent([{
      id: "old-receipt", items: [{ shape: HEADING, label: "Event heading", text: "Earlier annotation" }],
      prompt: "Earlier annotation", sentAt: Date.now(), state: "answered", runId: "old-run", answer: "Earlier confirmed answer",
    }]);
    await kv.set(key, saved);
    const get = kv.get.bind(kv);
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    const reads = vi.spyOn(kv, "get");
    let first = true;
    reads.mockImplementation(async (name) => {
      if (name === key && first) {
        first = false;
        if (state === "failed") throw new Error("Temporary answer receipt read failure");
        await held;
        return saved;
      }
      return get(name);
    });
    const writes = vi.spyOn(kv, "set");
    await act(() => { render(null, host); });
    await mount(true, true);
    await enterComments();
    await comment(450, 150, "New annotation", {});
    const pin = (shape: string) => host.querySelector(`.annot-sent[data-shape="${shape}"]`);
    const savedWrites = () => writes.mock.calls.filter(([name]) => name === key);
    expect(mocks.openView).toHaveBeenCalledTimes(1);
    expect(pin(BOX)).toBeTruthy();
    expect.soft(savedWrites()).toHaveLength(0);
    expect.soft(kv.store.get(key)).toEqual(saved);
    expect(pin(HEADING)).toBeNull();
    if (state === "failed") {
      const retry = button("Retry loading saved Agent answers");
      expect(retry).toBeTruthy();
      await click(retry);
      expect(reads.mock.calls.filter(([name]) => name === key)).toHaveLength(2);
    } else {
      expect(button("Retry loading saved Agent answers")).toBeNull();
      await act(() => { release(); });
    }

    await vi.waitFor(() => expect(pin(HEADING)).toBeTruthy());
    expect(pin(BOX)).toBeTruthy();
    expect(savedWrites()).toHaveLength(1);
    expect(kv.store.get(key)).toMatchObject({ items: [
      { id: "old-receipt", answer: "Earlier confirmed answer" },
      { items: [{ text: "New annotation" }] },
    ] });
    expect(mocks.openView).toHaveBeenCalledTimes(1);
    await act(() => { render(null, host); });
    await mount(true, true);
    await vi.waitFor(() => expect(pin(HEADING)).toBeTruthy());
    await click(pin(HEADING));
    expect(host.querySelector(".annot-reply")?.textContent).toBe("Earlier confirmed answer");
    expect(pin(BOX)).toBeTruthy();
    expect(savedWrites()).toHaveLength(1);
    expect(mocks.openView).toHaveBeenCalledTimes(1);
  });

  it("adding a comment to the Agent's chat sends nothing, so it leaves no pin", async () => {
    mocks.call = vi.fn(async () => ({ runs: [] }));
    await mount(true);
    await enterComments();
    await comment(450, 150, "Too much padding", { metaKey: true, shiftKey: true });
    expect(host.querySelector(".annot-sent")).toBeNull();
  });

  it("returns the keyboard to Canvas when Escape closes an empty annotation", async () => {
    await mount(true);
    const c = must(collab, "the personal fixture room");
    const board = await c.room<Shape, never>("canvas", { validate: validShape });
    const savedShapes = copy(board.entries());
    const savedQueue = copy([...kv.store]);
    const set = vi.spyOn(kv, "set");
    const del = vi.spyOn(kv, "delete");
    const rejectHostAccess = vi.fn(() => { throw new Error("Host access was not expected during a local focus test"); });
    mocks.call = rejectHostAccess;
    mocks.cap = rejectHostAccess;
    const stage = canvas();
    const openWithC = async () => {
      expect(stage.getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
      stage.focus();
      await act(async () => { stage.dispatchEvent(new KeyboardEvent("keydown", { key: "c", code: "KeyC", bubbles: true, cancelable: true })); });
      await tick();
      const edit = must(composer(), "empty annotation composer");
      expect(edit.value).toBe("");
      expect(document.activeElement).toBe(edit);
      return edit;
    };

    try {
      // In comment-picking mode, an empty-space pointer press still retires the composer.
      await enterComments();
      await clickAt(450, 150);
      const pointed = must(composer(), "pointer-opened empty annotation");
      expect(pointed.value).toBe("");
      expect(document.activeElement).toBe(pointed);
      await clickAt(700, 500);
      expect(pointed.isConnected).toBe(false);
      expect(document.activeElement).toBe(stage);
      await click(button("Comment for the Agent"));

      await clickAt(450, 150); // Select the existing rectangle without editing it.
      const first = await openWithC();
      const more = must(button("More"), "the toolbar's More control");
      more.focus();
      expect(document.activeElement).toBe(more);
      await act(async () => { more.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      await tick();
      expect(first.isConnected).toBe(false);
      expect(document.activeElement).toBe(more);

      const owned = await openWithC();
      await press({ key: "Escape", isComposing: true });
      expect(composer()).toBe(owned);
      expect(document.activeElement).toBe(owned);
      await press({ key: "Escape" });
      expect(composer()).toBeNull();
      expect(owned.isConnected).toBe(false);
      expect(stage.isConnected).toBe(true);
      expect(stage.getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
      expect(mocks.openView).not.toHaveBeenCalled();
      expect(rejectHostAccess).not.toHaveBeenCalled();
      expect(set).not.toHaveBeenCalled();
      expect(del).not.toHaveBeenCalled();
      expect([...kv.store]).toEqual(savedQueue);
      expect(board.entries()).toEqual(savedShapes);
      expect(document.activeElement).toBe(stage);
    } finally {
      board.close();
      set.mockRestore();
      del.mockRestore();
    }
  });

  it("C opens the composer for the one selected shape", async () => {
    await mount(true);
    await clickAt(450, 150);
    expect(canvas().getAttribute("aria-label")).toBe("Canvas with 2 shapes, 1 selected");
    await act(async () => { canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true })); });
    await tick();
    expect(host.querySelector(".annot-composer")?.getAttribute("aria-label")).toBe("Comment for the Agent on Rectangle");
  });

  it("closing the composer, the queue or an answer keeps the keyboard on the board", async () => {
    const pressEscape = async () => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await tick(); };
    await mount(true);
    await clickAt(450, 150);
    await act(async () => { canvas().focus(); canvas().dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true })); });
    await tick();
    expect(document.activeElement).toBe(composer());
    await pressEscape();
    expect(composer()).toBeNull();
    expect(document.activeElement).toBe(canvas());

    await enterComments();
    await comment(450, 150, "Darker fill", { metaKey: true });
    await click(pill());
    await act(() => { must(host.querySelector<HTMLInputElement>(".annot-tray input"), "the comment's box").focus(); });
    await pressEscape();
    expect(host.querySelector(".annot-tray")).toBeNull();
    expect(document.activeElement).toBe(pill());

    await comment(150, 120, "Shorter", {});
    const mark = must(host.querySelector<HTMLButtonElement>(".annot-sent"), "the sent mark");
    await click(mark);
    const x = must(button("Close the Agent's answers"), "close");
    await act(() => { x.focus(); });
    await click(x);
    expect(host.querySelector(".annot-answer")).toBeNull();
    expect(document.activeElement).toBe(mark);
  });
});
