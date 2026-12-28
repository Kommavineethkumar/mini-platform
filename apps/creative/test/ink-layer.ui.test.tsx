// @vitest-environment happy-dom
// Draw together (Labs, InkLayer.tsx, InkPad.tsx): a card shows its sketch and who drew it, a peer's stroke draws in live
// with their name at the pen, someone sketching a new card shows as a faint card in the lane, and sketching a card adds
// the card and its drawing in one write. With the lab off nothing is drawn.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveSession } from "@mini/sdk";
import { INK_KEY, inkId, newPadOn, type Ink } from "../src/ink";
import { CardInk, DrawMenuItem, InkGhosts, InkScope, SketchButton } from "../src/InkLayer";
import type { Item } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/kit", async (original) => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => "reduced" }));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<typeof import("@mini/sdk")>()), mini: { settings: {}, on: () => () => {} } }));

const me = { id: "me", name: "Me" };
const ann = { id: "ann", name: "Ann Lee" };
const stroke = (k: string) => ({ k, c: "blue" as const, w: 2 as const, p: [100, 100, 5, 300, 200, 6, 500, 150, 5] });

type Peer = { id: string; name: string; hue: number; session: string; live?: Record<string, unknown> };
function fakeRoom(entries: { id: string; value: Item }[], peers: Peer[] = []) {
  const subs = new Set<() => void>();
  let list = peers;
  const writes: unknown[] = [];
  const room = {
    get: (id: string) => entries.find((e) => e.id === id),
    update: vi.fn(async (id: string, value: Item) => { writes.push({ op: "set", id, value }); return { id, value, seq: 1 }; }),
    batch: vi.fn(async (ops: unknown[]) => { writes.push(...ops); }),
    presence: () => list,
    subscribe: (_t: string, cb: () => void) => { subs.add(cb); return () => { subs.delete(cb); }; },
  };
  const setPeers = (next: Peer[]) => { list = next; act(() => { for (const f of subs) f(); }); };
  return { room: room as unknown as Room<Item>, raw: room, writes, setPeers };
}

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); root.className = "creative-app"; document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

const lanes = [{ id: "ideas", title: "Ideas" }];
function show(on: boolean, room: Room<Item>, entries: { id: string; value: Item }[], live: LiveSession | null = null) {
  act(() => {
    render(
      <InkScope on={on} room={room} live={live} me={me} readonly={false} entries={entries} lanes={lanes}>
        <article data-card="c1"><CardInk card="c1" /><p>Card one</p></article>
        <DrawMenuItem card="c1" pick={(run) => run} />
        <InkGhosts lane="ideas" />
        <SketchButton lane="ideas" title="Ideas" />
      </InkScope>,
      root,
    );
  });
}

describe("Draw together", () => {
  it("draws nothing when the lab is off", () => {
    const entries = [{ id: inkId("c1", "ann"), value: { t: "ink", card: "c1", by: ann, at: 1, strokes: [stroke("aaaaa1")] } as Item }];
    const { room } = fakeRoom(entries);
    show(false, room, entries);
    expect(root.querySelector(".card-ink")).toBeNull();
    expect(root.querySelector(".ink-sketch-btn")).toBeNull();
    expect(root.textContent).not.toMatch(/Draw on this card/);
  });

  it("shows a card's sketch with who drew it, and opens the pad on it", () => {
    const entries = [{ id: inkId("c1", "ann"), value: { t: "ink", card: "c1", by: ann, at: 1, strokes: [stroke("aaaaa1")] } as Item }];
    const { room } = fakeRoom(entries);
    show(true, room, entries);
    const sketch = root.querySelector<HTMLButtonElement>("button.card-ink");
    expect(sketch?.getAttribute("aria-label")).toBe("Sketch by Ann Lee. Draw on it");
    expect(root.querySelectorAll(".card-ink path.ink-pen")).toHaveLength(1);
    expect(root.textContent).toMatch(/Add to the drawing/);
    act(() => sketch?.click());
    expect(document.querySelector(".ink-dialog")?.textContent).toMatch(/Draw on this card/);
    expect(document.querySelectorAll(".ink-surface path.ink-pen")).toHaveLength(1);
  });

  it("draws a peer's stroke in live, with their name at the pen", () => {
    const { room, setPeers } = fakeRoom([], []);
    show(true, room, []);
    expect(root.querySelector(".card-ink")).toBeNull();
    setPeers([{ id: "ann", name: "Ann Lee", hue: 2, session: "s1", live: { [INK_KEY]: { on: "c1", s: 0, from: 0, c: "coral", w: 2, pts: [100, 100, 5, 200, 150, 5], done: 0 } } }]);
    expect(root.querySelector(".card-ink path.ink-live")).not.toBeNull();
    expect(root.querySelector(".ink-nib")?.textContent).toBe("Ann");
    expect(root.querySelector(".card-ink")?.getAttribute("aria-label")).toMatch(/Ann Lee is drawing on a card/);
  });

  it("closes with Escape, and asks first when a sketch would be lost", () => {
    const { room } = fakeRoom([]);
    show(true, room, []);
    const pad = () => document.querySelector(".ink-dialog:not([inert])");
    const pressEscape = () => act(() => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    act(() => root.querySelector<HTMLButtonElement>(".ink-sketch-btn")?.click());
    expect(pad()).not.toBeNull();
    pressEscape();
    expect(pad()).toBeNull();
    act(() => root.querySelector<HTMLButtonElement>(".ink-sketch-btn")?.click());
    const caption = pad()?.querySelector<HTMLInputElement>(".ink-caption");
    if (!caption) throw new Error("no caption");
    act(() => { caption.value = "A rocket"; caption.dispatchEvent(new Event("input", { bubbles: true })); });
    pressEscape();
    expect(pad()).not.toBeNull();
    expect(document.body.textContent).toContain("Leave without saving?");
  });

  it("shows a faint card in the lane while someone sketches a new one", () => {
    const { room, setPeers } = fakeRoom([], []);
    show(true, room, []);
    setPeers([{ id: "ann", name: "Ann Lee", hue: 2, session: "s1", live: { [INK_KEY]: { on: newPadOn("ideas", "abc123"), s: 0, from: 0, c: "blue", w: 2, pts: [10, 10, 5, 50, 50, 5], done: 0 } } }]);
    const ghost = root.querySelector(".ink-ghost");
    expect(ghost?.textContent).toMatch(/Ann is sketching a card/);
    expect(ghost?.getAttribute("data-peer-hue")).toBe("2");
    setPeers([]);
    expect(root.querySelector(".ink-ghost")?.hasAttribute("data-gone")).toBe(true);
  });

  it("sketches a card: the card and its drawing land in one write, and the room sees it being sketched", async () => {
    const { room, raw } = fakeRoom([]);
    const shared: unknown[] = [];
    const live = { setLive: (x: unknown) => shared.push(x) } as unknown as LiveSession;
    show(true, room, [], live);
    act(() => root.querySelector<HTMLButtonElement>(".ink-sketch-btn")?.click());
    const dialog = document.querySelector(".ink-dialog");
    expect(dialog?.textContent).toMatch(/Sketch a card for Ideas/);
    expect(JSON.stringify(shared.at(-1))).toMatch(/"on":"new:ideas:/);
    const add = [...document.querySelectorAll<HTMLButtonElement>(".ink-dialog button")].find((b) => b.textContent === "Add to Ideas");
    expect(add?.disabled).toBe(true);
    const surface = document.querySelector<SVGSVGElement>(".ink-surface");
    if (!surface) throw new Error("no pad");
    surface.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 300, right: 500, bottom: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const fire = (type: string, x: number, y: number) => {
      const e = new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerType: "mouse", button: 0, pointerId: 1 });
      act(() => { surface.dispatchEvent(e); });
    };
    fire("pointerdown", 50, 50);
    for (let i = 1; i <= 10; i++) fire("pointermove", 50 + i * 20, 50 + i * 8);
    fire("pointerup", 250, 130);
    expect(add?.disabled).toBe(false);
    const caption = document.querySelector<HTMLInputElement>(".ink-caption");
    if (!caption) throw new Error("no caption");
    act(() => { caption.value = "A rocket"; caption.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { add?.click(); for (let i = 0; i < 5; i++) await Promise.resolve(); });
    expect(raw.batch).toHaveBeenCalledTimes(1);
    const ops = raw.batch.mock.calls[0]?.[0] as { op: string; id: string; value: { t: string; text?: string; card?: string; strokes?: unknown[] } }[];
    expect(ops[0]?.value).toMatchObject({ t: "card", text: "A rocket", lane: "ideas", by: me });
    expect(ops[1]?.id).toBe(inkId(ops[0]?.id ?? "", "me"));
    expect((ops[1]?.value as Ink | undefined)?.strokes).toHaveLength(1);
    // The pad has closed (a fading copy may stay a moment, inert).
    expect(document.querySelector(".ink-dialog:not([inert])")).toBeNull();
    // Closing the pad takes the live sketch down.
    expect(shared.at(-1)).toBeNull();
  });
});
