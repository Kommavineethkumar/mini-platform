// @vitest-environment happy-dom
// Sort together (Labs) on the board: another person's drag shows as their hand, a ghost of the card in their colour,
// the card's home outlined and the card they hover ringed. My own drag rides my presence. Off by default.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { stackId, stackNameId } from "../src/model";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, setLive: undefined as unknown }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; }, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(), setLive: (x: unknown) => (fx.setLive as (x: unknown) => void)(x),
    }),
  };
});

const by = { id: "me", name: "Rico" };
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, at: number, lane = "ideas"): Row => ({ id, value: { t: "card", text, lane, by, at } });
const entries = (): Row[] => [cardRow("c1", "Hack week", 10), cardRow("c2", "Hackathon in spring", 20), cardRow("c3", "Book club", 30)];
const more = (): Row[] => [cardRow("c4", "Book swap at lunch", 40), cardRow("c5", "Ship log", 50)];

function fakeRoom(list: Row[], peers: unknown[]) {
  const status: CollabStatus = "live";
  const watch = new Map<string, Set<() => void>>();
  let people = peers;
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => people, setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      const set = watch.get(event) ?? new Set();
      watch.set(event, set);
      set.add(cb);
      return () => { set.delete(cb); };
    },
    move(next: unknown[]) { people = next; for (const cb of watch.get("presence") ?? []) cb(); },
    /** Rows arrive from someone else. */
    add(rows: Row[]) { list.push(...rows); for (const cb of watch.get("change") ?? []) cb(); },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}),
    batch: vi.fn(async (ops: { op: string; id: string; value?: unknown }[]) => {
      for (const o of ops) {
        const i = list.findIndex(e => e.id === o.id);
        if (i >= 0) list.splice(i, 1);
        if (o.op === "set") list.push({ id: o.id, value: o.value });
      }
      for (const cb of watch.get("change") ?? []) cb();
    }),
    update: vi.fn(async () => {}),
  };
}

const DRAG_PROPS = ["ondragstart", "ondragend", "ondragenter", "ondragover", "ondragleave", "ondrop"];
const shimmed: string[] = [];
beforeAll(() => {
  for (const p of DRAG_PROPS) {
    if (p in HTMLElement.prototype) continue;
    Object.defineProperty(HTMLElement.prototype, p, { value: null, writable: true, configurable: true });
    shimmed.push(p);
  }
});
// happy-dom lays nothing out, so give every element a box: the hands are placed from the boxes of cards and lanes.
let boxes: { mockRestore: () => void } | undefined;
beforeAll(() => {
  boxes = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() =>
    ({ left: 10, top: 20, right: 210, bottom: 120, width: 200, height: 100, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect);
});
afterAll(() => { boxes?.mockRestore(); });
afterAll(() => { for (const p of shimmed) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[p]; });

const amy = (hold: unknown) => ({ id: "amy", name: "Amy", hue: 2, session: "a", at: 1, live: { hold } });
let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); fx.setLive = vi.fn(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
});

async function open(settings: Record<string, unknown>, peers: unknown[], list = entries()) {
  fx.settings = settings;
  const room = fakeRoom(list, peers);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card[data-card]")].find(c => c.querySelector(".card-text")?.textContent === text);

describe("sort together", () => {
  it("shows nothing of other people's drags while the switch is off", async () => {
    await open({}, [amy({ card: "c3", onto: "c1" })]);
    expect(root.querySelector(".hands-layer")).toBeNull();
    expect(root.querySelector("[data-lane]")).not.toBeNull();
  });

  it("shows another person's hand: their name on a ghost of the card, its home outlined, the target ringed", async () => {
    await open({ labsSortTogether: true }, [amy({ card: "c3", lane: "ideas", x: 0.5, y: 0.2, onto: "c1" })]);
    const hand = root.querySelector<HTMLElement>(".hands-layer .hand");
    expect(hand).not.toBeNull();
    expect(hand?.getAttribute("data-peer-hue")).toBe("2");
    expect(hand?.querySelector(".hand-name")?.textContent).toContain("Amy");
    expect(hand?.querySelector(".hand-words")?.textContent).toBe("Book club");
    expect(hand?.querySelector(".hand-ghost-card")?.classList.contains("over")).toBe(true);
    expect(hand?.querySelector(".hand-onto")).not.toBeNull();
    expect(root.querySelector(".hands-layer")?.getAttribute("aria-hidden")).toBe("true");
    expect(root.textContent).toContain("Amy is moving Book club");
  });

  it("ignores my own presence and a hold on a card that is not on the board", async () => {
    await open({ labsSortTogether: true }, [
      { id: "me", name: "Rico", hue: 1, session: "m", at: 1, live: { hold: { card: "c1" } } },
      amy({ card: "nope" }),
    ]);
    expect(root.querySelectorAll(".hands-layer .hand")).toHaveLength(0);
  });

  it("lets the hand go when they drop it", async () => {
    const room = await open({ labsSortTogether: true }, [amy({ card: "c3", onto: "c1" })]);
    expect(root.querySelectorAll(".hands-layer .hand")).toHaveLength(1);
    expect(root.querySelector(".hand-home .hand-name-home")?.textContent).toContain("Amy");
    await act(async () => { room.move([{ id: "amy", name: "Amy", hue: 2, session: "a", at: 2 }]); });
    expect(root.querySelectorAll(".hands-layer .hand")).toHaveLength(0);
  });

  it("publishes my drag on my presence and clears it when I let go", async () => {
    await open({ labsSortTogether: true }, []);
    const book = card("Book club");
    expect(book).toBeTruthy();
    await act(() => { book?.dispatchEvent(new Event("dragstart", { bubbles: true, cancelable: true })); });
    expect(fx.setLive).toHaveBeenCalledWith({ hold: { card: "c3" } });
    await act(() => { book?.dispatchEvent(new Event("dragend", { bubbles: true, cancelable: true })); });
    expect(fx.setLive).toHaveBeenLastCalledWith(null);
  });
});

const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].find(b => b.getAttribute("aria-label") === name);
const row = (text: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(i => i.textContent?.trim() === text);
const click = (el: Element | null | undefined) => act(async () => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });

describe("find groups", () => {
  it("is not offered while Sort together is off", async () => {
    await open({ labsStacks: true }, [], [...entries(), ...more()]);
    await click(named("More"));
    expect(row("Find groups")).toBeUndefined();
  });

  it("offers the groups the board sees, with names, and makes one in a single write", async () => {
    const room = await open({ labsSortTogether: true }, [], [...entries(), ...more()]);
    await click(named("More"));
    await click(row("Find groups"));
    const tray = root.querySelector<HTMLElement>(".find-groups");
    expect(tray?.textContent).toContain("2 groups found");
    expect(document.activeElement).toBe(tray);
    const names = [...root.querySelectorAll<HTMLInputElement>("input.find-group-name")].map(i => i.value);
    expect(names).toEqual(["Hack", "Book"]);

    // Rename the first, then group it.
    const field = root.querySelector<HTMLInputElement>("input.find-group-name");
    await act(() => { if (field) { field.value = "Hack days"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
    await click(named("Group 2 cards as Hack days"));
    expect(room.batch).toHaveBeenCalledWith([
      { op: "set", id: stackId("c2"), value: expect.objectContaining({ t: "stack", card: "c2", onto: "c1" }) },
      { op: "set", id: stackNameId("c1"), value: expect.objectContaining({ t: "stackname", card: "c1", name: "Hack days" }) },
    ]);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(root.textContent).toContain("Grouped 2 cards as Hack days");
    // One Undo takes the whole step back: the stack link goes, and the name with it.
    room.batch.mockClear();
    await click([...root.querySelectorAll<HTMLElement>("button")].find(b => b.textContent === "Undo"));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(room.batch).toHaveBeenCalledWith([{ op: "del", id: stackId("c2") }, { op: "del", id: stackNameId("c1") }]);
  });

  it("Undo leaves a stack that someone else changed since, and says so", async () => {
    const list = [...entries(), ...more()];
    const room = await open({ labsSortTogether: true }, [], list);
    await click(named("More"));
    await click(row("Find groups"));
    await click([...root.querySelectorAll<HTMLElement>(".find-groups button")].find(b => b.textContent === "Group all"));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    // Amy puts one of the cards on another stack and gives the first one a name of her own.
    const amys = [{ id: stackId("c2"), value: { t: "stack", card: "c2", onto: "c5", by: { id: "amy", name: "Amy" }, at: 60 } }, { id: stackNameId("c1"), value: { t: "stackname", card: "c1", name: "Hack days", by: { id: "amy", name: "Amy" }, at: 61 } }];
    await act(async () => { for (const r of amys) list.splice(list.findIndex(e => e.id === r.id), 1); room.add(amys); });
    await click([...root.querySelectorAll<HTMLElement>("button")].find(b => b.textContent === "Undo"));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(room.get(stackId("c2"))).toEqual(amys[0]);
    expect(room.get(stackNameId("c1"))).toEqual(amys[1]);
    expect([room.get(stackId("c4")), room.get(stackNameId("c3"))]).toEqual([undefined, undefined]);
    expect(root.textContent).toContain("Someone changed part of these stacks after you grouped them, so that part stays as it is.");
  });

  it("groups everything at once with Group all, and closes with Escape", async () => {
    const room = await open({ labsSortTogether: true }, [], [...entries(), ...more()]);
    await click(named("More"));
    await click(row("Find groups"));
    await click([...root.querySelectorAll<HTMLElement>(".find-groups button")].find(b => b.textContent === "Group all"));
    const ops = ((room.batch.mock.calls as unknown[][])[0]?.[0] ?? []) as { id: string }[];
    expect(ops.map(o => o.id)).toEqual([stackId("c2"), stackNameId("c1"), stackId("c4"), stackNameId("c3")]);
    const tray = root.querySelector<HTMLElement>(".find-groups");
    await act(() => { tray?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(root.querySelector(".find-groups")).toBeNull();
  });

  it("ties a group's cards together on the board while it is in view", async () => {
    await open({ labsSortTogether: true }, [], [...entries(), ...more()]);
    await click(named("More"));
    await click(row("Find groups"));
    const first = root.querySelector<HTMLElement>(".find-group");
    await act(() => { first?.dispatchEvent(new Event("focusin", { bubbles: true })); });
    expect(root.querySelectorAll(".gather-layer .gather-ring")).toHaveLength(2);
    expect(root.querySelectorAll(".gather-layer .gather-thread")).toHaveLength(1);
    expect(root.querySelector(".gather-ring.top")).not.toBeNull();
  });
});

const amyLooks = (gather: unknown) => ({ id: "amy", name: "Amy", hue: 2, session: "a", at: 1, live: { gather } });

describe("gathering together", () => {
  it("shows the room the group in view in my tray, as I name it, and takes it down when the tray closes", async () => {
    await open({ labsSortTogether: true }, [], [...entries(), ...more()]);
    await click(named("More"));
    await click(row("Find groups"));
    const first = root.querySelector<HTMLElement>(".find-group");
    await act(() => { first?.dispatchEvent(new Event("focusin", { bubbles: true })); });
    expect(fx.setLive).toHaveBeenLastCalledWith({ gather: { top: "c1", cards: ["c2"], name: "Hack" } });
    const field = root.querySelector<HTMLInputElement>("input.find-group-name");
    await act(() => { if (field) { field.value = "Hack days"; field.dispatchEvent(new Event("input", { bubbles: true })); } });
    expect(fx.setLive).toHaveBeenLastCalledWith({ gather: { top: "c1", cards: ["c2"], name: "Hack days" } });
    const tray = root.querySelector<HTMLElement>(".find-groups");
    await act(() => { tray?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(fx.setLive).toHaveBeenLastCalledWith(null);
  });

  it("rings another person's group in their colour with who and the name, and says when it lands", async () => {
    const room = await open({ labsSortTogether: true }, [amyLooks({ top: "c1", cards: ["c2"], name: "Hack" })], [...entries(), ...more()]);
    const peer = root.querySelector<HTMLElement>(".gather-peers .gather-peer");
    expect(peer?.getAttribute("data-peer-hue")).toBe("2");
    expect(peer?.querySelectorAll(".gather-ring")).toHaveLength(2);
    expect(peer?.querySelector(".gather-peer-tag")?.textContent).toContain("Amy");
    expect(peer?.querySelector(".gather-peer-tag")?.textContent).toContain("Hack");
    expect(root.textContent).toContain("Amy is about to group 2 cards as Hack");
    // Amy presses Group: her tray lets go, and the stack arrives.
    await act(async () => { room.move([{ id: "amy", name: "Amy", hue: 2, session: "a", at: 2 }]); });
    await act(async () => { room.add([{ id: stackId("c2"), value: { t: "stack", card: "c2", onto: "c1", by: { id: "amy", name: "Amy" }, at: 60 } }]); });
    expect(root.querySelector(".gather-peers .gather-peer:not(.gather-flight)")).toBeNull();
    expect(root.textContent).toContain("Amy grouped 2 cards as Hack");
  });

  it("ignores my own group and a group with no card on the board", async () => {
    await open({ labsSortTogether: true }, [
      { id: "me", name: "Rico", hue: 1, session: "m", at: 1, live: { gather: { top: "c1", cards: ["c2"] } } },
      amyLooks({ top: "c3", cards: ["nope"] }),
    ], [...entries(), ...more()]);
    expect(root.querySelector(".gather-peers")).toBeNull();
  });

  it("opens and closes every stack from the menu", async () => {
    const list = [...entries(), ...more(),
      { id: stackId("c2"), value: { t: "stack", card: "c2", onto: "c1", by, at: 60 } },
      { id: stackId("c4"), value: { t: "stack", card: "c4", onto: "c3", by, at: 61 } }];
    await open({ labsSortTogether: true }, [], list);
    expect(card("Hackathon in spring")).toBeUndefined();
    const step = async (name: string) => { await click(named("More")); if (!row(name)) await click(row("More for this session")); await click(row(name)); };
    await step("Open all stacks");
    expect(card("Hackathon in spring")).toBeTruthy();
    expect(card("Book swap at lunch")).toBeTruthy();
    expect(root.textContent).toContain("Opened 2 stacks");
    await step("Close all stacks");
    expect(card("Hackathon in spring")).toBeUndefined();
  });
});
