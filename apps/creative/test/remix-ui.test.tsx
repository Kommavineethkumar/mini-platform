// @vitest-environment happy-dom
// Remix (Labs) on the screen: the Remix button under the title opens the invitation, which starts a remix with the cards
// and their writers; a remix says where it came from, and the family tree opens from that line. Off by default: nothing.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RemixHooks, RemixStart } from "../src/RemixLine";
import { Session } from "../src/Session";
import type { Entry, SessionInfo } from "../src/model";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown> }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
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

const me = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, at: number, who = me): Row => ({ id, value: { t: "card", text, lane: "ideas", by: who, at } });

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: me }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {},
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  vi.restoreAllMocks();
});

const list: Entry<SessionInfo>[] = [
  { id: "x1", value: { title: "Offsite ideas", kind: "brainstorm", by: ben, at: 1 } },
  { id: "x2", value: { title: "Remix of Offsite ideas", kind: "build", by: me, at: 2, from: { session: "x1", title: "Offsite ideas", kind: "brainstorm", makers: [ben, me], people: 2, cards: 2 } } },
];

async function open(settings: Record<string, unknown>, session = "x1", hooks: Partial<RemixHooks> = {}) {
  fx.settings = settings;
  fx.room = fakeRoom([cardRow("c1", "Picnic by the lake", 1, ben), cardRow("c2", "Boat trip", 2)]);
  const remix: RemixHooks = { entries: list, me: "me", canStart: true, start: vi.fn(async () => {}), open: vi.fn(), arrived: false, ...hooks };
  const info = (list.find((e) => e.id === session) as Entry<SessionInfo>).value;
  await act(async () => { render(<Session opening={{ session, title: info.title, kind: info.kind }} onBack={() => {}} remix={remix} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return remix;
}
const button = (name: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes(name));

describe("Remix a session", () => {
  it("shows nothing while the lab is off", async () => {
    await open({});
    expect(root.querySelector(".remix-line")).toBeNull();
    expect(root.querySelector(".remix-go")).toBeNull();
  });

  it("starts a remix with the cards and their writers kept", async () => {
    const hooks = await open({ labsRemix: true });
    expect(button("Remixed once")).toBeTruthy();
    await act(async () => { root.querySelector<HTMLButtonElement>(".remix-go")?.click(); });
    const dialog = document.body.querySelector('[role="dialog"]') as Element;
    expect(dialog.textContent).toContain("Remix this session");
    expect(dialog.textContent).toContain("Credit stays with Ben and you.");
    expect([...dialog.querySelectorAll(".remix-deck-text")].map((e) => e.textContent)).toEqual(["Picnic by the lake", "Boat trip"]);
    await act(async () => { button("Start my remix")?.click(); await new Promise((r) => setTimeout(r, 300)); });
    expect(hooks.start).toHaveBeenCalledTimes(1);
    const start = (hooks.start as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as RemixStart;
    expect(start.title).toBe("Remix of Offsite ideas");
    expect(start.kind).toBe("brainstorm");
    expect(start.from).toMatchObject({ session: "x1", people: 2, cards: 2 });
    expect(start.cards.map((c) => [c.card.text, c.card.by?.name])).toEqual([["Picnic by the lake", "Ben"], ["Boat trip", "Rico"]]);
  });

  it("says where a remix came from and opens the family tree", async () => {
    await open({ labsRemix: true }, "x2");
    const credit = button("Remix of Offsite ideas") as HTMLButtonElement;
    expect(credit.textContent).toContain("made by Ben and you");
    await act(async () => { credit.click(); });
    const dialog = document.body.querySelector('[role="dialog"]') as Element;
    expect(dialog.textContent).toContain("How this session travelled");
    expect(dialog.querySelectorAll(".remix-node")).toHaveLength(2);
    expect(dialog.querySelector(".remix-node.here")?.textContent).toContain("You are here");
    expect(dialog.querySelectorAll(".remix-tree-line")).toHaveLength(1);
  });

  it("offers no remix where a new session cannot be listed", async () => {
    await open({ labsRemix: true }, "x1", { canStart: false });
    expect(root.querySelector(".remix-go")).toBeNull();
  });
});
