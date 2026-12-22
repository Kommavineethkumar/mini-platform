// @vitest-environment happy-dom
// Card reactions (Labs): quick reactions on a card, apart from the votes. Off by default, and with the switch off the
// cards are exactly as before.
import type { CollabEntry, CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reactId, RULES_ID } from "../src/model";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown> }));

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
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
    }),
  };
});

const by = { id: "me", name: "Rico" };
const asha = { id: "asha", name: "Asha" };
const ben = { id: "ben", name: "Ben" };
const entries = () => [
  { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 10 } },
  { id: "c2", value: { t: "card", text: "Book club", lane: "ideas", by: ben, at: 20 } },
  { id: reactId("c1", "asha", "love"), value: { t: "react", card: "c1", kind: "love", by: asha, at: 30 } },
  { id: reactId("c1", "ben", "love"), value: { t: "react", card: "c1", kind: "love", by: ben, at: 31 } },
  { id: reactId("c1", "me", "agree"), value: { t: "react", card: "c1", kind: "agree", by, at: 32 } },
];

function fakeRoom(list: { id: string; value: unknown }[], readOnly = false) {
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}),
    batch: vi.fn(async (ops: Array<{ id: string }>, options?: { onApplied?(index: number, seq: number): void }) => {
      ops.forEach((_, i) => { options?.onApplied?.(i, i + 1); });
    }),
    update: vi.fn(async (id: string, value: unknown): Promise<CollabEntry<unknown>> => ({ id, value, seq: 7, by, at: 50 })),
  };
}

type FakeRoom = ReturnType<typeof fakeRoom>;
let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
});

async function open(settings: Record<string, unknown>, extra: { id: string; value: unknown }[] = [], readOnly = false) {
  fx.settings = settings;
  fx.room = fakeRoom([...entries(), ...extra], readOnly);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as FakeRoom;
}
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card")].find(c => c.querySelector(".card-text")?.textContent === text) as HTMLElement;
const pills = (c: HTMLElement) => [...c.querySelectorAll<HTMLButtonElement>(".react-pill")];
const reactButton = (c: HTMLElement) => c.querySelector<HTMLButtonElement>(".card-react button");
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe("card reactions", () => {
  it("changes nothing while the switch is off", async () => {
    await open({});
    expect(root.querySelector(".card-reacts")).toBeNull();
    expect(root.querySelector(".card-react")).toBeNull();
  });

  it("shows each reaction once with its count, and yours pressed", async () => {
    await open({ labsReactions: true });
    const list = pills(card("Hack week"));
    expect(list.map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([["\u{1F44D}1", "true"], ["\u2764\uFE0F2", "false"]]);
    expect(list[1]?.getAttribute("aria-label")).toBe("Love: 2, from Asha and Ben. Press to add yours.");
    expect(list[1]?.title).toBe("Love: Asha and Ben");
    expect(card("Book club").querySelector(".card-reacts")).toBeNull();
    expect(reactButton(card("Book club"))?.getAttribute("aria-label")).toBe("React to Book club");
  });

  it("adds yours from a pill, and takes yours back from your own", async () => {
    const room = await open({ labsReactions: true });
    const [agree, love] = pills(card("Hack week"));
    await act(() => { love?.click(); });
    await settle();
    expect(room.update).toHaveBeenCalledWith(reactId("c1", "me", "love"), expect.objectContaining({ t: "react", card: "c1", kind: "love", by }));
    expect(said()).toBe("Reacted Love to Hack week");
    await act(() => { agree?.click(); });
    await settle();
    expect(room.batch.mock.calls.map(([ops]) => ops)).toEqual([[{ op: "del", id: reactId("c1", "me", "agree") }]]);
    expect(said()).toBe("Took back your Agree on Hack week");
  });

  it("does not announce a pending addition as confirmed, even with a finite sequence", async () => {
    const room = await open({ labsReactions: true });
    room.update.mockImplementationOnce(async (id, value) => ({ id, value, seq: 7.5, by, at: 50, pending: true }));
    const [, love] = pills(card("Hack week"));
    expect(love?.getAttribute("aria-pressed")).toBe("false");
    await act(() => { love?.click(); });
    await settle();
    expect(room.update).toHaveBeenCalledExactlyOnceWith(reactId("c1", "me", "love"), expect.objectContaining({ t: "react", card: "c1", kind: "love", by }));
    expect(room.batch).not.toHaveBeenCalled();
    expect(room.patch).not.toHaveBeenCalled();
    expect(said()).toBe("Couldn't confirm your Love reaction to Hack week");
  });

  it.each([{ indices: [] }, { indices: [0, 0] }, { indices: [0, 1] }])("reports reaction removal only after every distinct receipt ($indices)", async ({ indices }) => {
    const room = await open({ labsReactions: true }, [
      { id: "older-agree", value: { t: "react", card: "c1", kind: "agree", by, at: 33 } },
    ]);
    room.batch.mockImplementationOnce(async (_ops, options) => {
      indices.forEach((index) => { options?.onApplied?.(index, index + 1); });
    });
    const [agree] = pills(card("Hack week"));
    expect(agree?.getAttribute("aria-pressed")).toBe("true");
    await act(() => { agree?.click(); });
    await settle();
    expect(said()).toBe(indices.includes(1) ? "Took back your Agree on Hack week" : "Couldn't confirm taking back your Agree on Hack week");
    expect(room.batch.mock.calls.map(([ops]) => ops)).toEqual([[
      { op: "del", id: reactId("c1", "me", "agree") },
      { op: "del", id: "older-agree" },
    ]]);
    expect(room.update).not.toHaveBeenCalled();
  });

  it("opens one row of the five reactions under React, with yours ticked", async () => {
    const room = await open({ labsReactions: true });
    await act(() => { reactButton(card("Hack week"))?.click(); });
    const row = [...document.querySelectorAll<HTMLButtonElement>(".react-pick .react-choice")];
    expect(row.map((b) => b.getAttribute("aria-label"))).toEqual(["Agree", "Applause", "Love", "Laugh", "Not sure"]);
    expect(row.map((b) => b.getAttribute("role"))).toEqual(Array(5).fill("menuitemcheckbox"));
    expect(row[0]?.getAttribute("aria-checked")).toBe("true");
    row[0]?.focus();
    await act(() => { row[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(document.activeElement).toBe(row[1]);
    await act(() => { row[3]?.click(); });
    await settle();
    expect(document.querySelector(".react-pick")).toBeNull();
    expect(room.update).toHaveBeenCalledWith(reactId("c1", "me", "laugh"), expect.objectContaining({ kind: "laugh" }));
  });

  it("while the votes are hidden, shows only your own reactions, without counts", async () => {
    await open({ labsReactions: true }, [{ id: RULES_ID, value: { t: "rules", votes: 0, hidden: true, by, at: 1 } }]);
    const list = pills(card("Hack week"));
    expect(list).toHaveLength(1);
    expect(list[0]?.querySelector(".react-n")).toBeNull();
    expect(list[0]?.getAttribute("aria-label")).toContain("hidden until the votes are shown");
  });

  it("lets people who can only read see the reactions, not change them", async () => {
    await open({ labsReactions: true }, [], true);
    expect(pills(card("Hack week")).every((b) => b.disabled)).toBe(true);
    expect(reactButton(card("Hack week"))).toBeNull();
  });

  it("names each reaction's favourite in the recap, and copies them, once the votes can be seen", async () => {
    const writeText = vi.fn(async (_t: string) => {});
    const had = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      await open({ labsReactions: true });
      await act(() => { root.querySelector<HTMLButtonElement>(".recap-toggle")?.click(); });
      const rows = [...root.querySelectorAll<HTMLElement>(".recap-award")];
      expect(rows.map((r) => r.querySelector(".recap-award-body")?.textContent)).toEqual(["Most agreed withHack week1 person", "Most lovedHack week2 people"]);
      expect(rows.every((r) => r.querySelector(".recap-award-mark")?.getAttribute("aria-hidden") === "true")).toBe(true);
      await act(async () => {
        [...root.querySelectorAll<HTMLButtonElement>(".recap button")].find((b) => b.textContent === "Copy summary")?.click();
        await Promise.resolve(); await Promise.resolve();
      });
      expect(writeText.mock.calls[0]?.[0]).toContain("## Reactions\n\n- Most agreed with: Hack week (1 person)\n- Most loved: Hack week (2 people)\n");
    } finally {
      if (had) Object.defineProperty(navigator, "clipboard", had); else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("keeps the recap's awards out while the votes are hidden, and while the switch is off", async () => {
    await open({ labsReactions: true }, [{ id: RULES_ID, value: { t: "rules", votes: 0, hidden: true, by, at: 1 } }]);
    await act(() => { root.querySelector<HTMLButtonElement>(".recap-toggle")?.click(); });
    expect(root.querySelector(".recap-awards")).toBeNull();
    await act(() => render(null, root));
    await open({});
    await act(() => { root.querySelector<HTMLButtonElement>(".recap-toggle")?.click(); });
    expect(root.querySelector(".recap")).toBeTruthy();
    expect(root.querySelector(".recap-awards")).toBeNull();
  });
});
