// @vitest-environment happy-dom
// Catch up (Labs): opening a session you have been in before says what came in since, marks those cards and walks
// through them. Off by default, and with the switch off the board is exactly as before.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NARROW } from "../src/LaneSwitch";
import { RULES_ID } from "../src/model";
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
const SINCE = 1000;
const entries = () => [
  { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 10 } },
  { id: "c2", value: { t: "card", text: "Customer day", lane: "ideas", by: asha, at: SINCE + 5 } },
  { id: "c3", value: { t: "card", text: "Book club", lane: "ideas", by: ben, at: 20 } },
  { id: "v:c1:ben", value: { t: "vote", card: "c1", by: ben, at: SINCE + 9 } },
  { id: "v:c1:asha", value: { t: "vote", card: "c1", by: asha, at: SINCE + 7 } },
  { id: "v:c3:me", value: { t: "vote", card: "c3", by, at: SINCE + 8 } },
];

function fakeRoom(list: { id: string; value: unknown }[]) {
  const status: CollabStatus = "live";
  const listeners = new Set<() => void>();
  const replacements = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event === "replaced") { replacements.add(cb); return () => { replacements.delete(cb); }; }
      if (event === "change") listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    receive(next: typeof list, replaced: boolean) {
      list = [...next];
      if (replaced) for (const cb of replacements) cb();
      for (const cb of listeners) cb();
    },
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => {
      list = [...list.filter(e => e.id !== id), { id, value }];
      for (const cb of listeners) cb();
    }),
  };
}
const KEY = "creative.seen.k.x1";
let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); localStorage.clear(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  localStorage.clear();
});

async function open(settings: Record<string, unknown>, extra: { id: string; value: unknown }[] = [], initial = entries()) {
  fx.settings = settings;
  const room = fakeRoom([...initial, ...extra]);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card")].find(c => c.querySelector(".card-text")?.textContent === text) as HTMLElement;
const line = () => root.querySelector<HTMLElement>(".catch-up");
const step = () => [...(line()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.getAttribute("aria-label") !== "Dismiss");
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;

describe("catching up on a session", () => {
  it("changes nothing while the switch is off", async () => {
    localStorage.setItem(KEY, String(SINCE));
    await open({});
    expect(line()).toBeNull();
    expect(root.querySelector(".catch-mark")).toBeNull();
    expect(localStorage.getItem(KEY)).toBe(String(SINCE));
  });

  it("says nothing on a first visit, and remembers it", async () => {
    await open({ labsCatchUp: true });
    expect(line()).toBeNull();
    expect(Number(localStorage.getItem(KEY))).toBeGreaterThan(SINCE);
  });

  it("says what other people added since, marks those cards, and walks through them", async () => {
    localStorage.setItem(KEY, String(SINCE));
    await open({ labsCatchUp: true });
    expect(line()?.getAttribute("aria-label")).toBe("Since you were here");
    expect(line()?.querySelector(".catch-text")?.textContent).toBe("Since you were here: 1 new card and 2 votes, from Ben and Asha.");
    expect(card("Hack week").querySelector(".catch-mark")?.textContent).toBe("2 new votes");
    expect(card("Customer day").querySelector(".catch-mark")?.textContent).toBe("New");
    expect(card("Book club").querySelector(".catch-mark")).toBeNull();
    expect(step()?.textContent).toBe("Show me");
    await act(() => { step()?.click(); });
    expect(card("Hack week").querySelector(".catch-mark")).toBeNull();
    expect(card("Hack week").querySelector(".catch-pulse")).not.toBeNull();
    expect(said()).toBe("1 of 2: Hack week");
    expect(step()?.textContent).toBe("Next (2 of 2)");
    await act(() => { step()?.click(); });
    expect(card("Customer day").querySelector(".catch-pulse")).not.toBeNull();
    expect(step()?.textContent).toBe("Done");
    await act(() => { step()?.click(); });
    expect(line()).toBeNull();
    expect(root.querySelector(".catch-mark")).toBeNull();
  });

  it.each([true, false])("keeps a recap only for its original board generation (replacement: %s)", async (replaced) => {
    localStorage.setItem(KEY, String(SINCE));
    const live = { id: "c2", value: { t: "card", text: "Fixture newer card", lane: "ideas", by: asha, at: SINCE + 5 } };
    const old = { ...live, value: { ...live.value, text: "Fixture restored card", at: SINCE - 5 } };
    const room = await open({ labsCatchUp: true }, [], [live]);
    expect(line()?.querySelector(".catch-text")?.textContent).toBe("Since you were here: 1 new card, from Asha.");
    expect(card("Fixture newer card").querySelector(".catch-mark")?.textContent).toBe("New");
    expect(step()?.textContent).toBe("Show me");
    const main = root.querySelector("main");
    await act(() => room.receive([old], replaced));
    expect(root.querySelector("main")).toBe(main);
    expect(card("Fixture restored card").getAttribute("data-card")).toBe("c2");
    expect(room.update).not.toHaveBeenCalled();
    expect(room.patch).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
    if (replaced) {
      expect(line()).toBeNull();
      expect(card("Fixture restored card").querySelector(".catch-mark, .catch-pulse")).toBeNull();
    } else {
      expect(step()?.textContent).toBe("Show me");
      expect(card("Fixture restored card").querySelector(".catch-mark")?.textContent).toBe("New");
    }
  });

  it("updates the summary and faces when votes become hidden during a visit", async () => {
    localStorage.setItem(KEY, String(SINCE));
    const room = await open({ labsCatchUp: true, labsLightUp: true });
    expect(line()?.querySelector(".catch-text")?.textContent).toContain("2 votes, from Ben and Asha");
    await act(async () => { await room.update(RULES_ID, { t: "rules", votes: 3, hidden: true, by, at: 50 }); });
    expect(line()?.querySelector(".catch-text")?.textContent).toBe("Since you were here: 1 new card, from Asha.");
    expect(line()?.querySelector(".catch-faces")?.textContent).toBe("A");
    expect(card("Hack week").querySelector(".catch-mark")).toBeNull();
    expect(root.querySelector(".vote-stickers, [data-heat]")).toBeNull();
    expect(card("Customer day").querySelector(".catch-mark")?.textContent).toBe("New");
  });

  it("keeps an unvisited card in the walk after a vote-only stop is hidden", async () => {
    localStorage.setItem(KEY, String(SINCE));
    const room = await open({ labsCatchUp: true });
    await act(() => { step()?.click(); });
    expect(said()).toBe("1 of 2: Hack week");
    await act(async () => { await room.update(RULES_ID, { t: "rules", votes: 3, hidden: true, by, at: 50 }); });
    expect(step()?.textContent).toBe("Show me");
    expect(card("Hack week").querySelector(".catch-pulse")).toBeNull();
    expect(card("Customer day").querySelector(".catch-mark")?.textContent).toBe("New");
    await act(() => { step()?.click(); });
    expect(said()).toBe("1 of 1: Customer day");
    expect(step()?.textContent).toBe("Done");
    await act(async () => { await room.update(RULES_ID, { t: "rules", votes: 3, hidden: false, by, at: 51 }); });
    expect(step()?.textContent).toBe("Done");
    expect(root.querySelector(".catch-mark")).toBeNull();
  });

  it("retires a queued vote-only scroll when the person hides votes through Voting, then walks the next lane", async () => {
    localStorage.setItem(KEY, String(SINCE));
    const media = window.matchMedia.bind(window);
    const query = vi.spyOn(window, "matchMedia").mockImplementation((q) => {
      const result = media(q);
      if (q === NARROW) Object.defineProperty(result, "matches", { value: true });
      return result;
    });
    const click = (el?: HTMLElement | null) => act(() => {
      if (!el) throw new Error("Missing Catch Up or Voting control");
      el.focus(); el.click();
    });
    const item = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menu"][aria-label="Session options"] [role="menuitem"]')]
      .find((el) => el.textContent?.trim().startsWith(label));
    const shown = () => [...root.querySelectorAll("section.lane:not([hidden])")].map((el) => el.getAttribute("aria-label"));
    const tab = (lane: string) => root.querySelector<HTMLElement>(`.lane-switch [role="tab"][data-lane="${lane}"]`);
    const drain = () => act(() => { vi.advanceTimersByTime(0); });
    try {
      const initial = entries().map((e) => e.id === "c2" ? { ...e, value: { ...e.value, lane: "shortlist" } } : e);
      const room = await open({ labsCatchUp: true }, [
        { id: "v:c2:ben", value: { t: "vote", card: "c2", by: ben, at: SINCE + 10 } },
      ], initial);
      expect(shown()).toEqual(["Ideas"]);
      const voteScroll = vi.fn(), cardScroll = vi.fn();
      card("Hack week").scrollIntoView = voteScroll;
      const walk = step();
      expect(line()?.querySelector(".catch-text")?.textContent).toContain("1 new card and 3 votes");

      vi.useFakeTimers();
      await click(walk);
      expect(said()).toBe("1 of 2: Hack week");
      expect(voteScroll).not.toHaveBeenCalled();

      await click(root.querySelector<HTMLElement>('header.bar button[aria-label="More"]'));
      await click(item("Voting"));
      await click(item("Hide votes until I show them"));
      await drain();
      expect(said()).toBe("Votes are hidden until they are shown.");
      expect(room.update).toHaveBeenCalledExactlyOnceWith(RULES_ID, expect.objectContaining({ hidden: true }));
      expect(line()?.querySelector(".catch-text")?.textContent).toBe("Since you were here: 1 new card, from Asha.");
      expect(line()?.querySelector(".catch-faces")?.textContent).toBe("A");
      expect(card("Hack week").querySelector(".catch-mark, .catch-pulse")).toBeNull();
      expect(voteScroll).not.toHaveBeenCalled();
      await click(tab("shortlist"));
      expect(card("Customer day").querySelector(".catch-mark")?.textContent).toBe("New");
      await click(tab("ideas"));
      expect(shown()).toEqual(["Ideas"]);
      expect(step()).toBe(walk);
      expect(walk?.textContent).toBe("Show me");

      await click(walk);
      expect(shown()).toEqual(["Shortlist"]);
      card("Customer day").scrollIntoView = cardScroll;
      await drain();
      expect(cardScroll).toHaveBeenCalledOnce();
      expect(document.activeElement).toBe(walk);
      expect(said()).toBe("1 of 1: Customer day");
      expect(walk?.textContent).toBe("Done");

      const show = [...root.querySelectorAll<HTMLButtonElement>(".vote-meter button")]
        .find((el) => el.textContent?.trim() === "Show votes");
      await click(show);
      await drain();
      expect(said()).toBe("Votes are shown.");
      expect(room.update).toHaveBeenCalledTimes(2);
      expect(room.update).toHaveBeenLastCalledWith(RULES_ID, expect.objectContaining({ hidden: false }));
      expect(walk?.textContent).toBe("Done");
      await click(walk);
      expect(line()).toBeNull();
      expect(shown()).toEqual(["Shortlist"]);
      expect(voteScroll).not.toHaveBeenCalled();
      expect(room.batch).not.toHaveBeenCalled();
      expect(room.patch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      query.mockRestore();
    }
  });

  it("can be dismissed at once", async () => {
    localStorage.setItem(KEY, String(SINCE));
    await open({ labsCatchUp: true });
    await act(() => { line()?.querySelector<HTMLElement>('button[aria-label="Dismiss"]')?.click(); });
    expect(line()).toBeNull();
    expect(root.querySelector(".catch-mark")).toBeNull();
  });

  it("leaves the votes out while they are hidden", async () => {
    localStorage.setItem(KEY, String(SINCE));
    await open({ labsCatchUp: true }, [{ id: RULES_ID, value: { t: "rules", votes: 3, hidden: true, by, at: 5 } }]);
    expect(line()?.querySelector(".catch-text")?.textContent).toBe("Since you were here: 1 new card, from Asha.");
    expect(card("Hack week").querySelector(".catch-mark")).toBeNull();
  });
});
