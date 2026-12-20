// @vitest-environment happy-dom
// Light up: passive vote delivery may change the count without starting an old flash.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, settingsListeners: new Set<(value: Record<string, unknown>) => void>() }));

vi.mock("@mini/sdk", () => {
  const unused = () => { throw new Error("Outside passive synthetic Creative fixture"); };
  return {
    CollabError: class extends Error {}, CollabConflictError: class extends Error {}, MiniApiError: class extends Error {},
    LIVE_KEY: "fixture-live",
    livePhase: unused, parseLiveState: unused, parseWorkOutline: unused,
    serveWorkHere: unused, workHereOf: unused, workHereSource: unused,
    feedbackNoteId: unused, fitFeedback: unused, serveWorkFeedback: unused,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: (event: string, listener: (value: Record<string, unknown>) => void) => {
        if (event !== "settings") return () => {};
        fx.settingsListeners.add(listener);
        return () => { fx.settingsListeners.delete(listener); };
      },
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
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event === "change") listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    publish(entry: { id: string; value: unknown }) {
      list = [...list.filter(e => e.id !== entry.id), entry];
      for (const listener of listeners) listener();
    },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => {
      list = [...list.filter(e => e.id !== id), { id, value }];
      for (const cb of listeners) cb();
    }),
  };
}
let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); localStorage.clear(); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  fx.settingsListeners.clear();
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

it("does not flash for a vote received while Light up was off", async () => {
  const room = await open({});
  const target = card("Hack week");
  const vote = target?.querySelector<HTMLButtonElement>("button.vote");
  if (!vote) throw new Error("Missing fixture vote control");
  const owner = vote;
  const label = () => vote.getAttribute("aria-label");
  const flick = () => target.querySelector(".card-flick");
  const receive = (who: string, name: string, at: number) => act(() => {
    room.publish({ id: `v:c1:${who}`, value: { t: "vote", card: "c1", by: { id: who, name }, at } });
  });
  const setLight = (on: boolean) => act(() => {
    fx.settings = { labsLightUp: on };
    for (const listener of fx.settingsListeners) listener(fx.settings);
  });
  await act(() => vote.focus());
  expect(document.activeElement).toBe(owner);
  expect(label()).toContain("2 votes");
  await receive("fixture-one", "Fixture One", SINCE + 12);
  expect(label()).toContain("3 votes");
  expect(flick()).toBeNull();
  await setLight(true);
  expect(card("Hack week")).toBe(target);
  expect(document.activeElement).toBe(owner);
  expect(target.dataset.heat).toBe("4");
  expect(target.querySelector(".vote-stickers")).not.toBeNull();
  expect(label()).toContain("3 votes");
  expect(flick()).toBeNull();

  await receive("fixture-two", "Fixture Two", SINCE + 13);
  expect(label()).toContain("4 votes");
  const fresh = flick();
  expect(fresh?.hasAttribute("data-in")).toBe(false);
  await act(() => { fresh?.dispatchEvent(new Event("animationend", { bubbles: true })); });
  expect(fresh?.hasAttribute("data-in")).toBe(true);
  await setLight(false);
  await setLight(true);
  expect(flick()).toBeNull();
  expect(label()).toContain("4 votes");
  expect(document.activeElement).toBe(owner);
  expect(room.patch).not.toHaveBeenCalled();
  expect(room.update).not.toHaveBeenCalled();
  expect(room.batch).not.toHaveBeenCalled();
});

it.each(["menu-owned", "outside"] as const)("does not reopen the card reactions menu after %s focus", async (owner) => {
  const room = await open({ labsReactions: true });
  const target = card("Hack week");
  const trigger = () => target.querySelector<HTMLButtonElement>('button[aria-label^="React to "]');
  const menu = () => document.querySelector('[role="menu"][aria-label^="React to "]');
  const setReactions = (on: boolean) => act(() => {
    fx.settings = { labsReactions: on };
    for (const listener of fx.settingsListeners) listener(fx.settings);
  });
  const first = trigger();
  if (!first) throw new Error("Missing React control");
  const outside = root.appendChild(document.createElement("button"));
  try {
    first.focus();
    await act(() => first.click());
    expect(menu()).not.toBeNull();
    expect(first.getAttribute("aria-expanded")).toBe("true");
    const option = menu()?.querySelector<HTMLButtonElement>("button");
    if (!option) throw new Error("Missing reaction option");
    const focused = owner === "menu-owned" ? option : outside;
    focused.focus();
    expect(document.activeElement).toBe(focused);
    expect(menu()).not.toBeNull();

    await setReactions(false);
    expect(first.isConnected).toBe(false);
    expect(menu()).toBeNull();
    outside.focus();
    expect(document.activeElement).toBe(outside);

    await setReactions(true);
    expect(card("Hack week")).toBe(target);
    expect(menu()).toBeNull();
    const next = trigger();
    if (!next) throw new Error("Missing re-enabled React control");
    expect(next.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(outside);
    await act(() => next.click());
    expect(menu()).not.toBeNull();
    expect(next.getAttribute("aria-expanded")).toBe("true");
    expect(room.patch).not.toHaveBeenCalled();
    expect(room.update).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
  } finally {
    outside.remove();
  }
});
