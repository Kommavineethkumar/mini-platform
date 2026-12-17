// @vitest-environment happy-dom
// Hand-offs on Creative's screens (handoff.ts). From a session: Put on a board and Make an app from this, in More, on a card and
// in the recap, open Canvas or Builder with exactly the keys each takes, and with no vote counts while the votes are hidden.
// Into Creative: Start a session about this offers a sheet that adds nothing until Start session; then the new session says
// where it came from and adds the cards the person kept, once.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), openView: vi.fn(), request: vi.fn(), apps: [] as unknown, kv: new Map<string, unknown>(),
  params: null as null | ((p: unknown) => unknown),
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*") },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {},
    settings: {}, on: () => () => {},
    request: async (method: string, path: string) => { fx.request(method, path); if (fx.apps instanceof Error) throw fx.apps; return fx.apps; },
    kv: { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, v); } },
    ui: { setTitle: () => {}, openView: (o: unknown) => fx.openView(o) },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { App } from "../src/App";
import { Session } from "../src/Session";

const by = { id: "me", name: "Rico" };
const amy = { id: "amy", name: "Amy" };
function fakeRoom(initial: { id: string; value: unknown }[]) {
  let entries = [...initial];
  const listeners = new Set<() => void>();
  const changed = () => { for (const fn of listeners) fn(); };
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => { entries = [...entries.filter((e) => e.id !== id), { id, value }]; changed(); }),
  };
}
const board = (hidden = false) => fakeRoom([
  { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1, label: "idea" } },
  { id: "c2", value: { t: "card", text: "Customer day", lane: "ideas", by, at: 2 } },
  { id: "c3", value: { t: "card", text: "Book the venue", lane: "decided", by, at: 3, label: "action" } },
  { id: "v:c2:amy", value: { t: "vote", card: "c2", by: amy, at: 4 } },
  { id: "v:c2:me", value: { t: "vote", card: "c2", by, at: 5 } },
  ...(hidden ? [{ id: "rules", value: { t: "rules", votes: 0, hidden: true, by, at: 6 } }] : []),
]);

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.rooms.clear(); fx.openView.mockReset(); fx.request.mockReset(); fx.kv.clear();
  fx.apps = [{ id: "dev.mini.canvas", enabled: true }, { id: "dev.mini.builder", enabled: true }];
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu], .mini-dialog, .slide-out")) n.remove();
});
const flush = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const item = (label: string) => items().find((i) => i.textContent?.trim() === label);
const sent = () => fx.openView.mock.calls.at(-1)?.[0] as { app: string; view: string; params: { handoff: Record<string, unknown> } } | undefined;

async function openSession(hidden = false) {
  fx.rooms.set("*", board(hidden));
  await act(async () => { render(<Session opening={{ session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await flush();
}
const openMore = async () => {
  const more = [...root.querySelectorAll<HTMLElement>("header.bar button")].find((b) => b.getAttribute("aria-label") === "More");
  await act(() => { more?.click(); });
};

describe("from a session", () => {
  it("puts the session on a board from More, one group per lane, most votes first, with exactly the keys Canvas takes", async () => {
    await openSession();
    await openMore();
    await act(async () => { item("Put on a board")?.click(); });
    await flush();
    const o = sent();
    expect(o?.app).toBe("dev.mini.canvas");
    expect(o?.view).toBe("main");
    expect(Object.keys(o?.params ?? {})).toEqual(["handoff"]);
    expect(Object.keys(o?.params.handoff ?? {})).toEqual(["v", "id", "at", "from", "title", "about", "groups", "back"]);
    expect(o?.params.handoff.groups).toEqual([
      { title: "Ideas", items: ["Customer day\n\n2 votes", "Idea: Hack week"] },
      { title: "Shortlist", items: [] },
      { title: "Decided", items: ["Action: Book the venue"] },
    ]);
    expect(o?.params.handoff.back).toEqual({ session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" });
    expect(JSON.stringify(o)).not.toMatch(/Rico|Amy|"me"|amy/);
  });

  it("sends no count and no order made from votes while they are hidden", async () => {
    await openSession(true);
    await openMore();
    await act(async () => { item("Put on a board")?.click(); });
    await flush();
    expect(sent()?.params.handoff.groups).toEqual([
      { title: "Ideas", items: ["Idea: Hack week", "Customer day"] },
      { title: "Shortlist", items: [] },
      { title: "Decided", items: ["Action: Book the venue"] },
    ]);
    expect(JSON.stringify(sent())).not.toMatch(/\d votes?/);
  });

  it("makes an app from one card, from its menu, with exactly the keys Builder takes", async () => {
    await openSession();
    const more = [...root.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === "More for Hack week");
    await act(() => { more?.click(); });
    await act(async () => { item("Make an app from this")?.click(); });
    await flush();
    const o = sent();
    expect(o?.app).toBe("dev.mini.builder");
    expect(Object.keys(o?.params.handoff ?? {})).toEqual(["v", "id", "at", "from", "title", "prefill", "back"]);
    expect(o?.params.handoff.prefill).toBe('Make an app for this idea (idea) from the session "Offsite ideas":\nHack week');
  });

  it("offers both in the recap, and says so in plain words when the other app is not installed", async () => {
    fx.apps = [];
    await openSession();
    await act(async () => { root.querySelector<HTMLElement>(".recap-toggle")?.click(); });
    const buttons = [...root.querySelectorAll<HTMLButtonElement>(".recap-foot button")];
    await act(async () => { buttons.find((b) => b.textContent?.trim() === "Make an app from this")?.click(); });
    await flush();
    expect(fx.openView).not.toHaveBeenCalled();
    expect(root.querySelector(".creative-notice")?.textContent).toContain("Builder is not installed here. Install it from the Library, then try again.");
  });
});

describe("when the apps list cannot be read", () => {
  it("opens the other app anyway and claims nothing in its own line: the shell says so if the open is refused", async () => {
    fx.apps = new Error("Forbidden");
    await openSession();
    await openMore();
    await act(async () => { item("Put on a board")?.click(); });
    await flush();
    expect(sent()?.app).toBe("dev.mini.canvas");
    expect(root.querySelector(".creative-notice")).toBeNull();
  });
});

describe("into Creative", () => {
  const arrival = (o: Record<string, unknown> = {}) => ({
    handoff: { v: 1, id: "abc12345def", at: Date.now(), from: "canvas", title: "Trip planner", kind: "brainstorm", cards: ["Pick dates", "Budget", "Share the plan"], back: { go: "f1:2" }, ...o },
  });
  const mount = async () => {
    const sessions = fakeRoom([]);
    const session = fakeRoom([]);
    fx.rooms.set("sessions", sessions);
    fx.rooms.set("*", session);
    await act(async () => { render(<App />, root); });
    await flush();
    return { sessions, session };
  };
  const send = async (p: unknown) => { await act(async () => { await fx.params?.(p); }); await flush(); };
  const dialog = () => document.body.querySelector<HTMLElement>(".creative-offer");
  const button = (name: string, within: ParentNode | null = document.body) => [...(within?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === name);

  it("offers the session on a sheet and adds nothing until Start session", async () => {
    const { sessions, session } = await mount();
    await send(arrival());
    expect(dialog()).not.toBeNull();
    expect(dialog()?.textContent).toContain("From Canvas: Trip planner");
    expect(dialog()?.querySelector<HTMLInputElement>("input")?.value).toBe("Trip planner");
    expect(dialog()?.textContent).toContain("All 3 cards will be added.");
    expect(sessions.update).not.toHaveBeenCalled();
    // The person leaves one card out.
    const boxes = [...(dialog()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
    expect(boxes.every((b) => b.checked)).toBe(true);
    await act(async () => { boxes[1]?.click(); });
    expect(dialog()?.textContent).toContain("2 of 3 cards will be added.");
    await act(async () => { button("Start session", dialog())?.click(); });
    await flush();
    expect(sessions.update).toHaveBeenCalledWith(expect.stringMatching(/^c/), expect.objectContaining({ title: "Trip planner", kind: "brainstorm" }));
    expect(root.querySelector("main.session")).not.toBeNull();
    expect(root.querySelector("header.bar")?.textContent).toContain("From Canvas: Trip planner");
    const added = session.update.mock.calls.map((c) => (c[1] as { text: string; lane: string }));
    expect(added.map((c) => [c.text, c.lane])).toEqual([["Pick dates", "ideas"], ["Share the plan", "ideas"]]);
    expect(root.querySelector(".creative-notice")?.textContent).toContain("2 cards from Canvas added to Ideas.");
    // The way back opens the frame on the board it came from.
    await act(async () => { button("Open in Canvas", root.querySelector("header.bar"))?.click(); });
    await flush();
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.canvas", view: "main", params: { go: "f1:2" } });
  });

  it("offers the same send once, and Cancel changes nothing", async () => {
    const { sessions } = await mount();
    await send(arrival());
    await act(async () => { button("Cancel", dialog())?.click(); });
    expect(dialog()).toBeNull();
    await send(arrival());
    expect(dialog()).toBeNull();
    expect(sessions.update).not.toHaveBeenCalled();
    expect(fx.kv.get("mini.creative.handoffs.v1")).toEqual(["abc12345def"]);
  });

  it("offers it over the list, not over the session that is open, and Cancel goes back to that session as it was", async () => {
    const { sessions } = await mount();
    await send({ session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" });
    expect(root.querySelector("main.session")).not.toBeNull();
    await send(arrival());
    expect(dialog()).not.toBeNull();
    // Home is under the sheet; the open session is not, and nothing was written to it or to the list.
    expect(root.querySelector("main.session")).toBeNull();
    expect(sessions.update.mock.calls.filter((c) => c[0] !== "s-offsite")).toEqual([]);
    await act(async () => { button("Cancel", dialog())?.click(); });
    await flush();
    expect(dialog()).toBeNull();
    expect(root.querySelector("main.session")).not.toBeNull();
    expect(root.querySelector("main.session h1, main.session .title")?.textContent ?? root.querySelector("header.bar")?.textContent).toContain("Offsite ideas");
  });

  it("starts a Review session from Builder with no cards, and says why a send it cannot read was not offered", async () => {
    await mount();
    await send(arrival({ id: "bld000001", from: "builder", title: "Review: Tally", kind: "review", cards: [], back: { project: "1b9d6bcd-bbfd-4b2d" } }));
    expect(dialog()?.textContent).toContain("From Builder: Review: Tally");
    expect(dialog()?.textContent).toContain("The session starts with no cards.");
    expect(dialog()?.querySelector('[aria-selected="true"]')?.textContent).toBe("Review");
    await act(async () => { button("Cancel", dialog())?.click(); });
    await send(arrival({ id: "old000001", at: Date.now() - 3_600_000 }));
    expect(dialog()).toBeNull();
    expect(root.textContent).toContain("That was sent a while ago, so Creative did not offer it. Try again from Canvas.");
  });
});

it.each(["More", "Recap", "Closed and reopened"] as const)("retires a pending Canvas handoff from %s after leaving its Creative session", async via => {
  const index = fakeRoom([
    { id: "s-first", value: { title: "Planning", kind: "brainstorm", by, at: 1 } },
    { id: "s-next", value: { title: "Planning", kind: "brainstorm", by, at: 2 } },
  ]);
  const first = fakeRoom([{ id: "c1", value: { t: "card", text: "First fixture card", lane: "ideas", by, at: 1 } }]);
  const next = fakeRoom([{ id: "c2", value: { t: "card", text: "Next fixture card", lane: "ideas", by, at: 2 } }]);
  fx.rooms.set("sessions", index);
  fx.rooms.set("s.s-first", first);
  fx.rooms.set("s.s-next", next);
  await act(() => render(<App />, root));
  const visit = async (session: string, word: string) => {
    await act(async () => { await fx.params?.({ session, title: "Planning", kind: "brainstorm" }); });
    await vi.waitFor(() => expect(root.querySelector("main.session")?.textContent).toContain(word));
  };
  const offerCanvas = async () => {
    if (via !== "Recap") {
      await openMore();
      const action = item("Put on a board");
      if (!action) throw new Error("Missing Canvas handoff action");
      await act(() => action.click());
    } else {
      const toggle = root.querySelector<HTMLButtonElement>(".recap-toggle");
      if (!toggle) throw new Error("Missing Recap");
      await act(() => toggle.click());
      const action = [...root.querySelectorAll<HTMLButtonElement>(".recap-foot button")].find(b => b.textContent?.trim() === "Put on a board");
      if (!action) throw new Error("Missing Canvas Recap action");
      await act(() => action.click());
    }
  };
  await visit("s-first", "First fixture card");
  const installed = fx.apps;
  let release!: (apps: unknown) => void;
  fx.apps = new Promise(resolve => { release = resolve; });
  await offerCanvas();
  expect(fx.openView).not.toHaveBeenCalled();
  if (via === "Closed and reopened") {
    const back = root.querySelector<HTMLButtonElement>('button[aria-label="All sessions"]');
    if (!back) throw new Error("Missing Creative session Back control");
    await act(() => back.click());
    expect(root.querySelector("main.session")).toBeNull();
    await visit("s-first", "First fixture card");
  } else await visit("s-next", "Next fixture card");
  fx.apps = installed;
  await act(() => release(installed));
  await flush();
  expect(fx.openView).not.toHaveBeenCalled();
  if (via === "Closed and reopened") await visit("s-next", "Next fixture card");
  expect(root.querySelector("main.session")?.textContent).toContain("Next fixture card");

  await offerCanvas();
  await vi.waitFor(() => expect(fx.openView).toHaveBeenCalledOnce());
  expect(sent()?.app).toBe("dev.mini.canvas");
  expect(sent()?.params.handoff.back).toEqual({ session: "s-next", title: "Planning", kind: "brainstorm" });
  expect(JSON.stringify(sent())).toContain("Next fixture card");
  expect(JSON.stringify(sent())).not.toContain("First fixture card");
  expect(index.update).not.toHaveBeenCalled();
  expect(first.update).not.toHaveBeenCalled();
  expect(next.update).not.toHaveBeenCalled();
});

it.each(["Card", "Recap", "Closed and reopened", "Same visit"] as const)(
  "keeps a pending Builder handoff owned by the Creative visit from %s",
  async via => {
    const name = "Planning";
    const index = fakeRoom([
      { id: "s-first", value: { title: name, kind: "brainstorm", by, at: 1 } },
      { id: "s-next", value: { title: name, kind: "brainstorm", by, at: 2 } },
    ]);
    const first = fakeRoom([{ id: "c1", value: { t: "card", text: "First fixture card", lane: "ideas", by, at: 1 } }]);
    const next = fakeRoom([{ id: "c2", value: { t: "card", text: "Next fixture card", lane: "ideas", by, at: 2 } }]);
    fx.rooms.set("sessions", index);
    fx.rooms.set("s.s-first", first);
    fx.rooms.set("s.s-next", next);
    await act(() => render(<App />, root));
    const visit = async (session: string, word: string) => {
      await act(async () => { await fx.params?.({ session, title: name, kind: "brainstorm" }); });
      await vi.waitFor(() => expect(root.querySelector("main.session")?.textContent).toContain(word));
    };
    const offerCard = async (word: string) => {
      const more = root.querySelector<HTMLButtonElement>(`button[aria-label="More for ${word}"]`);
      if (!more) throw new Error("Missing card menu");
      await act(() => more.click());
      const action = item("Make an app from this");
      if (!action) throw new Error("Missing Builder card handoff");
      await act(() => action.click());
    };
    const offerRecap = async () => {
      const toggle = root.querySelector<HTMLButtonElement>(".recap-toggle");
      if (!toggle) throw new Error("Missing Recap");
      await act(() => toggle.click());
      const action = [...root.querySelectorAll<HTMLButtonElement>(".recap-foot button")].find(b => b.textContent?.trim() === "Make an app from this");
      if (!action) throw new Error("Missing Builder Recap handoff");
      await act(() => action.click());
    };
    await visit("s-first", "First fixture card");
    const installed = fx.apps;
    let release!: (apps: unknown) => void;
    fx.apps = new Promise(resolve => { release = resolve; });
    if (via === "Recap") await offerRecap();
    else await offerCard("First fixture card");
    expect(fx.request.mock.calls).toEqual([["GET", "/api/v1/apps?context=current"]]);
    expect(fx.openView).not.toHaveBeenCalled();
    if (via === "Closed and reopened") {
      const back = root.querySelector<HTMLButtonElement>('button[aria-label="All sessions"]');
      if (!back) throw new Error("Missing Creative session Back control");
      await act(() => back.click());
      expect(root.querySelector("main.session")).toBeNull();
      await visit("s-first", "First fixture card");
    } else if (via === "Same visit") {
      await visit("s-first", "First fixture card");
    } else await visit("s-next", "Next fixture card");
    fx.apps = installed;
    await act(() => release(installed));
    await flush();
    if (via === "Same visit") {
      expect(fx.openView).toHaveBeenCalledOnce();
      expect(sent()?.params.handoff).toMatchObject({
        prefill: 'Make an app for this idea from the session "Planning":\nFirst fixture card',
        back: { session: "s-first", title: name, kind: "brainstorm" },
      });
    } else {
      expect(fx.openView).not.toHaveBeenCalled();
      if (via === "Closed and reopened") await visit("s-next", "Next fixture card");
      await offerCard("Next fixture card");
      await vi.waitFor(() => expect(fx.openView).toHaveBeenCalledOnce());
      expect(sent()?.app).toBe("dev.mini.builder");
      expect(sent()?.params.handoff).toMatchObject({
        prefill: 'Make an app for this idea from the session "Planning":\nNext fixture card',
        back: { session: "s-next", title: name, kind: "brainstorm" },
      });
    }
    const ledgers = via === "Same visit" ? 1 : 2;
    expect(fx.request.mock.calls).toEqual(Array.from({ length: ledgers }, () => ["GET", "/api/v1/apps?context=current"]));
    expect(index.update).not.toHaveBeenCalled();
    expect(first.update).not.toHaveBeenCalled();
    expect(next.update).not.toHaveBeenCalled();
    expect(fx.kv.size).toBe(0);
  },
);
