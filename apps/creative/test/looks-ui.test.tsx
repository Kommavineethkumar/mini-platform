// @vitest-environment happy-dom
// Session looks (Labs) on the screen: whoever runs the session picks a look from More, everyone's board takes it, and a
// change is said once. Off by default: no row in the menu, and the board stays plain whatever the session holds.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOOK_ID } from "../src/looks";
import { Session } from "../src/Session";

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

const by = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
type Row = { id: string; value: unknown };

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb(); },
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
  document.documentElement.removeAttribute("data-motion");
  vi.restoreAllMocks();
});
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;
const main = () => root.querySelector("main");
const settle = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const card: Row = { id: "c1", value: { t: "card", text: "An idea", lane: "ideas", by, at: 1 } };
const lookRow = (look: string, who = ben): Row => ({ id: LOOK_ID, value: { t: "look", look, by: who, at: 2 } });

async function open(settings: Record<string, unknown>, list: Row[]) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}

describe("session looks", () => {
  it("stays plain and offers no look while the switch is off", async () => {
    await open({}, [card, lookRow("studio")]);
    expect(main()?.hasAttribute("data-session-look")).toBe(false);
    expect(main()?.classList.contains("dark")).toBe(false);
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    expect(items().some((i) => i.textContent?.includes("Session look"))).toBe(false);
  });

  it("opens in the session's look at once, without saying it", async () => {
    await open({ labsLooks: true }, [card, lookRow("studio")]);
    await settle();
    expect(main()?.getAttribute("data-session-look")).toBe("studio");
    expect(main()?.classList.contains("dark")).toBe(true);
    expect(root.querySelector(".look-shift")).toBeNull();
    expect(said()).toBe("");
  });

  it("lets whoever runs the session pick a look for everyone", async () => {
    const room = await open({ labsLooks: true }, [card]);
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    const row = items().find((i) => i.textContent?.includes("Session look"));
    expect(row?.textContent).toContain("Plain");
    await act(() => { row?.click(); });
    const tiles = [...root.querySelectorAll<HTMLButtonElement>(".look-tile")];
    expect(tiles).toHaveLength(6);
    expect(tiles[0]?.getAttribute("aria-pressed")).toBe("true");
    const paper = tiles.find((t) => t.textContent?.includes("Newspaper"));
    await act(() => { paper?.click(); });
    expect(room.update).toHaveBeenCalledWith(LOOK_ID, expect.objectContaining({ t: "look", look: "paper", by: expect.objectContaining({ id: "me" }) }));
    expect(root.querySelector(".creative-looks")).toBeNull();
  });

  it("takes a look someone else picked, says so once, and sweeps it in", async () => {
    const list = [card];
    const room = await open({ labsLooks: true }, list);
    await settle();
    list.push(lookRow("stickers"));
    await act(() => { room.change(); });
    await settle();
    expect(said()).toBe("Ben gave the session the Sticker board look.");
    const shift = root.querySelector(".look-shift");
    expect(shift?.getAttribute("data-session-look")).toBe("stickers");
    expect(shift?.getAttribute("aria-hidden")).toBe("true");
    // Under the sweep the board still shows the old look; the moment ends on its own even when no animation runs.
    expect(main()?.hasAttribute("data-session-look")).toBe(false);
    await settle(1000);
    expect(main()?.getAttribute("data-session-look")).toBe("stickers");
    expect(root.querySelector(".look-stamp")?.textContent).toContain("Sticker board");
    expect(root.querySelector(".look-stamp")?.textContent).toContain("Ben picked this look");
    await settle(1600);
    expect(root.querySelector(".look-shift")?.getAttribute("data-phase")).toBe("leave");
    await settle(500);
    expect(root.querySelector(".look-shift")).toBeNull();
  });

  it("changes at once with less motion, and draws the Aurora field from the session", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    const list = [card];
    const room = await open({ labsLooks: true }, list);
    await settle();
    list.push(lookRow("aurora"));
    await act(() => { room.change(); });
    await settle();
    expect(main()?.getAttribute("data-session-look")).toBe("aurora");
    expect(root.querySelector(".look-shift-disc")).toBeNull();
    expect(root.querySelector(".look-shift.still .look-stamp")).not.toBeNull();
    const field = root.querySelector(".work > pre.look-field");
    expect(field?.getAttribute("aria-hidden")).toBe("true");
    expect(field?.textContent?.length).toBeGreaterThan(100);
  });

  it("offers no look to someone who can only look", async () => {
    fx.settings = { labsLooks: true };
    fx.room = { ...fakeRoom([card]), readOnly: true };
    await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    await act(() => { root.querySelector<HTMLElement>('button[aria-label="More"]')?.click(); });
    expect(items().some((i) => i.textContent?.includes("Session look"))).toBe(false);
  });
});
