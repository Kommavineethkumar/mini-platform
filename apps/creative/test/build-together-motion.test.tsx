// @vitest-environment happy-dom
// How Build an app together moves on the screen (togetherMotion.ts, together.css). Every moment is decided once, from what
// changed while the band was on screen, and marked on the element it moves (`data-tg-move`, or a class), so these tests read the
// marks. Nothing already there when the band opened moves, and with reduced motion, Mini's own or the system's, no mark is set.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BuildTogether } from "../src/BuildTogether";
import { boardOf, type Entry, type Item, type Person } from "../src/model";
import type { Room } from "../src/rooms";

const fx = vi.hoisted(() => ({ settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      get settings() { return fx.settings; },
      on: () => () => {},
      request: async () => [],
      ui: { openView: () => {} },
      link: {
        consume: () => ({
          get status() { return { link: "work.together.builder", state: "up" }; },
          on: () => () => {},
          call: async () => ({ ok: true }),
          close: () => {},
        }),
      },
    },
  };
});

const ana: Person = { id: "ana", name: "Ana Ruiz" };
const kenji: Person = { id: "kenji", name: "Kenji" };
const jun: Person = { id: "jun", name: "Jun" };
const T1 = "abcDEF23456789xy";
const T2 = "zyxWVU98765432ab";
const card = (id: string, text: string, lane: string, at: number): Entry<Item> => ({ id, value: { t: "card", text, lane, by: ana, at } });
const bench: Entry<Item> = { id: "tg:bench", value: { t: "tg:bench", by: ana, app: "Packing list", at: 1 } };
const wheel = (who: Person, by: Person = ana, turns = 0): Entry<Item> => ({ id: "tg:wheel", value: { t: "tg:wheel", who, by, at: 1, turns } });
const ask = (o: { turn?: string; state?: string; by?: Person; text?: string } = {}): Entry<Item> =>
  ({ id: "tg:ask", value: { t: "tg:ask", turn: o.turn ?? T1, text: o.text ?? "Add a search box", fresh: false, by: o.by ?? kenji, at: 5, state: o.state ?? "building" } as unknown as Item });
const live = (o: { phase?: string; turn?: string; step?: number; doing?: string; screen?: { k: string; t: string }[] } = {}): Entry<Item> => ({
  id: "tg:live",
  value: {
    t: "tg:live", phase: o.phase ?? "writing", turn: o.turn ?? T1, app: "Packing list", steps: ["Lay out", "Add search", "Check"], step: o.step ?? 0,
    ...(o.doing ? { doing: o.doing } : {}), screen: o.screen ?? [{ k: "heading", t: "Packing list" }], by: ana, at: 9,
  } as unknown as Item,
});

function fakeRoom(list: Entry<Item>[]) {
  return { readOnly: false, get: (id: string) => list.find((e) => e.id === id), update: vi.fn(async (_id: string, _v: unknown) => ({})), patch: vi.fn(async (_id: string, _f: unknown) => ({})), batch: vi.fn(async (_ops: unknown) => {}) };
}

let root: HTMLElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("main"));
  root.className = "creative-app";
  fx.settings = { labsTogether: true };
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  document.documentElement.removeAttribute("data-motion");
  document.documentElement.removeAttribute("data-motion-off");
  vi.unstubAllGlobals();
});

async function show(list: Entry<Item>[], me: Person, peers: Person[] = []) {
  const room = fakeRoom(list);
  await act(async () => {
    render(<BuildTogether room={room as unknown as Room<Item>} entries={list} board={boardOf(list, "build", me.id)} kind="build" me={me} peers={peers} session="s1" title="Spring launch" readOnly={false} />, root);
  });
  return room;
}
const q = (sel: string) => root.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)];
const marks = () => all("[data-tg-move], .tg-open, .ticked, .fresh, .gone, [class*='rung-']").length;

/** Every moment this file looks for, played on one band: what a person watching would see move. */
async function watchEverything(me: Person = jun) {
  await show([bench, wheel(kenji), ask(), live({ step: 0, doing: "Laying out the page", screen: [{ k: "heading", t: "Packing list" }] })], me, [ana, kenji, jun].filter((p) => p.id !== me.id));
  await show([bench, wheel(kenji), ask(), live({ step: 1, doing: "Adding the field “Search”", screen: [{ k: "heading", t: "Packing list" }, { k: "field", t: "Search" }, { k: "button", t: "Find" }] })], me, [ana, kenji, jun].filter((p) => p.id !== me.id));
  await show([bench, wheel(jun, ana, 1), live({ phase: "done", step: 3, screen: [{ k: "heading", t: "Packing list" }, { k: "field", t: "Search" }] })], me, [ana, kenji, jun].filter((p) => p.id !== me.id));
}

describe("build together: how it moves", () => {
  it("moves nothing that was already there when the band opened", async () => {
    await show([bench, wheel(kenji), ask(), live({ step: 1, doing: "Adding the field “Search”", screen: [{ k: "heading", t: "Packing list" }, { k: "field", t: "Search" }] })], jun, [ana, kenji]);
    expect(marks()).toBe(0);
    // The part Builder is changing keeps its breathing ring: that is a state, not a moment.
    expect(all(".tg-part").map((p) => p.className)).toEqual(["tg-part heading same", "tg-part field same now"]);
  });

  it("turns the wheel: the ring stays one, the new steerer's face lifts, and their line arrives saying it is their turn", async () => {
    await show([bench, wheel(kenji), card("c1", "A packing list", "todo", 1)], jun, [ana, kenji]);
    expect(all(".tg-ring")).toHaveLength(1);
    expect(q(".tg-steer-line")).toBeNull();
    await show([bench, wheel(jun, ana, 1), card("c1", "A packing list", "todo", 1)], jun, [ana, kenji]);
    expect(all(".tg-ring")).toHaveLength(1);
    expect(q('.tg-face[data-tg-move="lift"]')?.title).toBe("Jun");
    expect(all('[data-tg-move="lift"]')).toHaveLength(1);
    expect(q(".tg-steer-line")?.textContent).toContain("Your turn to steer, Jun. Up next: A packing list");
    expect(q(".tg-steer-line")?.parentElement?.classList.contains("tg-open")).toBe(true);
  });

  it("settles the bench in when someone takes it while you watch", async () => {
    await show([], jun, [ana]);
    expect(q(".tg-who")).toBeNull();
    await show([bench, wheel(ana, ana)], jun, [ana]);
    expect(q(".tg-who")?.dataset.tgMove).toBe("settle");
    await show([], jun, [ana]);
    expect(q(".tg-row > p.tg-words")?.dataset.tgMove).toBe("settle");
  });

  it("sends the steerer's words travelling to the stage, while others see the ask arrive", async () => {
    // Give the words a place on screen, so the flight has two ends to join.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 20, top: 40, right: 220, bottom: 60, width: 200, height: 20, x: 20, y: 40, toJSON: () => ({}) } as DOMRect);
    const list = [bench, wheel(kenji), live({ phase: "done", turn: T2 }), card("c1", "A packing list", "todo", 1)];
    const room = await show(list, kenji, [ana]);
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Send to build")?.click(); });
    const sent = room.update.mock.calls.find(([id]) => id === "tg:ask")?.[1] as { turn: string } | undefined;
    expect(sent?.turn).toBeTruthy();
    await show([...list, ask({ turn: sent?.turn, state: "sent", text: "A packing list" })], kenji, [ana]);
    expect(q(".tg-ask")?.dataset.tgMove).toBe("fly");
    expect(q(".tg-stage")?.classList.contains("flying")).toBe(true);
    vi.restoreAllMocks();

    // Someone else's screen: the ask arrives softly.
    await act(() => render(null, root));
    await show(list, jun, [ana, kenji]);
    await show([...list, ask({ turn: T1, state: "sent", text: "A packing list" })], jun, [ana, kenji]);
    expect(q(".tg-ask")?.dataset.tgMove).toBe("arrive");
  });

  it("raises the bench sheet when an ask comes in while you watch, and not when it was already there", async () => {
    await show([bench, wheel(kenji)], ana, [kenji]);
    await show([bench, wheel(kenji), ask({ state: "sent" })], ana, [kenji]);
    expect(q(".tg-sheet")?.dataset.tgMove).toBe("rise");
    expect(q(".tg-sheet")?.parentElement?.classList.contains("tg-open")).toBe(true);
    await act(() => render(null, root));
    await show([bench, wheel(kenji), ask({ state: "sent" })], ana, [kenji]);
    expect(q(".tg-sheet")?.dataset.tgMove).toBeUndefined();
  });

  it("moves one light along the tickets and ticks the step just done; the doing line moves only when its words change", async () => {
    await show([bench, wheel(kenji), ask(), live({ step: 0, doing: "Laying out the page" })], jun, [ana, kenji]);
    expect(all(".tg-light")).toHaveLength(1);
    expect(all(".tg-ticket.now")).toHaveLength(1);
    // The same words published again: nothing moves.
    await show([bench, wheel(kenji), ask(), live({ step: 0, doing: "Laying out  the page " })], jun, [ana, kenji]);
    expect(all(".tg-doing-words")).toHaveLength(1);
    expect(q(".tg-doing-words")?.dataset.tgMove).toBeUndefined();
    await show([bench, wheel(kenji), ask(), live({ step: 1, doing: "Adding the field “Search”" })], jun, [ana, kenji]);
    expect(all(".tg-ticket").map((t) => t.classList.contains("ticked"))).toEqual([true, false, false]);
    expect(all(".tg-ticket").map((t) => t.classList.contains("now"))).toEqual([false, true, false]);
    expect(q(".tg-doing-words.was")?.textContent).toBe("Laying out the page");
    expect(q('.tg-doing-words[data-tg-move="in"]')?.textContent).toBe("Adding the field “Search”");
  });

  it("brings new parts of the sketch in one beat apart, capped, and folds gone ones away", async () => {
    await show([bench, wheel(kenji), ask(), live({ screen: [{ k: "heading", t: "Packing list" }, { k: "field", t: "Old" }] })], jun, [ana, kenji]);
    const many = Array.from({ length: 30 }, (_, i) => ({ k: "button", t: `B${i}` }));
    await show([bench, wheel(kenji), ask(), live({ screen: [{ k: "heading", t: "Packing list" }, ...many] })], jun, [ana, kenji]);
    const fresh = all(".tg-slot.fresh");
    expect(fresh).toHaveLength(30);
    const delays = fresh.map((s) => Number.parseInt(s.style.getPropertyValue("--d") || "0", 10));
    expect(delays[0]).toBe(0);
    expect(delays[1]).toBeGreaterThan(0);
    expect(Math.max(...delays)).toBeLessThanOrEqual(320);
    expect(all(".tg-slot.gone .tg-part").map((s) => s.textContent)).toEqual(["Field: Old"]);
  });

  it("rings once for a turn built, stopped or failed while watched, each its own way", async () => {
    const base = [bench, wheel(kenji), ask()];
    for (const [phase, mark] of [["done", "rung-built"], ["stopped", "rung-stopped"], ["failed", "rung-failed"]] as const) {
      await act(() => render(null, root));
      await show([...base, live({ phase: "writing" })], jun, [ana, kenji]);
      expect(all("[class*='rung-']")).toHaveLength(0);
      await show([...base, live({ phase })], jun, [ana, kenji]);
      expect(q(".tg-phase")?.classList.contains(mark)).toBe(true);
    }
    // Already built when the band opened: no ring.
    await act(() => render(null, root));
    await show([...base, live({ phase: "done" })], jun, [ana, kenji]);
    expect(all("[class*='rung-']")).toHaveLength(0);
  });

  it("plays the whole set when motion is full (the baseline for the reduced tests below)", async () => {
    await watchEverything();
    expect(marks()).toBeGreaterThan(0);
  });

  for (const [name, reduce] of [
    ["Mini's own Reduced", () => document.documentElement.setAttribute("data-motion", "reduced")],
    ["Mini's Off", () => { document.documentElement.setAttribute("data-motion", "reduced"); document.documentElement.setAttribute("data-motion-off", ""); }],
    ["the system's reduce setting", () => vi.stubGlobal("matchMedia", (m: string) => ({ matches: m.includes("reduce"), media: m, addEventListener() {}, removeEventListener() {} }))],
  ] as const) {
    it(`sets no moment mark at all under ${name}: the ring is at its face, parts simply appear, gone ones are not drawn`, async () => {
      reduce();
      await watchEverything();
      expect(marks()).toBe(0);
      expect(all(".tg-ring")).toHaveLength(1);
      expect(q(".tg-steer-line")?.textContent).toContain("Your turn to steer, Jun");
      expect(all(".tg-part").map((p) => p.className)).toEqual(["tg-part heading same", "tg-part field same"]);
    });
  }
});
