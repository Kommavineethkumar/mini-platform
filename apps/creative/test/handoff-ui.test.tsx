// @vitest-environment happy-dom
// Hand-offs on Creative's screens (handoff.ts). From a session: Put on a board and Make an app from this, in More, on a card and
// in the recap, open Canvas or Builder with exactly the keys each takes, and with no vote counts while the votes are hidden.
// Into Creative: Start a session about this offers a sheet that adds nothing until Start session; then the new session says
// where it came from and adds the cards the person kept, once.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FixtureActor = { id: string; name: string };
type FixtureScope = { key: string; kind: "personal"; label: { workspace: string }; self?: FixtureActor };
const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), openView: vi.fn(), send: vi.fn(async (_r: unknown): Promise<unknown> => ({ ok: true, handler: "x", status: "opened" })), request: vi.fn(), apps: [] as unknown, kv: new Map<string, unknown>(),
  params: null as null | ((p: unknown, h?: unknown) => unknown), settings: {} as Record<string, unknown>,
  actor: undefined as FixtureActor | undefined, scopeListeners: new Set<(s: FixtureScope) => void>(),
}));
function fixtureScope(): FixtureScope { return { kind: "personal", key: "k", label: { workspace: "k" }, ...(fx.actor ? { self: fx.actor } : {}) }; }
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => fixtureScope(),
      onScope: (fn: (s: FixtureScope) => void) => { fx.scopeListeners.add(fn); return () => fx.scopeListeners.delete(fn); },
      room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*"),
    },
    view: { instance: "v_1" }, intents: { send: (r: unknown) => fx.send(r) },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {},
    get settings() { return fx.settings; }, on: () => () => {},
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
  fx.rooms.clear(); fx.openView.mockReset(); fx.send.mockClear(); fx.request.mockReset(); fx.kv.clear(); fx.settings = {}; fx.actor = undefined; fx.scopeListeners.clear();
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

/** The recap's "What next" menu, open. */
const whatNext = async (name = "What next") => {
  await act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".recap-foot button")].find((b) => b.textContent?.trim() === name)?.click(); });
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

  it("shows at most ten rows in More with several Labs on, and a step opened from the rest goes back there", async () => {
    fx.settings = { labsWarmups: true, labsRound: true, labsGames: true, labsTemplates: true, labsBreakout: true, labsLinks: true, labsCommands: true };
    await openSession();
    await openMore();
    const said = () => items().map((i) => i.textContent?.trim());
    const front = said();
    expect(front).toHaveLength(10);
    for (const kept of ["Copy summary", "Show people", "Voting", "More for this session", "Most votes first"]) expect(front).toContain(kept);
    const go = async (label: string) => { await act(async () => { item(label)?.click(); }); };
    await go("More for this session");
    const rest = said();
    expect(rest[0]).toBe("Back");
    // Ten and more wait here, so they stand under a few names, one open at a time, and every row is under one of them.
    // A name for one row alone would say nothing: "Save as a template" stands by itself.
    expect(rest.slice(1)).toEqual(["Do something together", "See the cards another way", "Save as a template", "Find and shortcuts"]);
    const names = ["Do something together", "See the cards another way", "Find and shortcuts"];
    const under = new Map<string, string[]>();
    for (const n of names) { await go(n); const now = said() as string[]; under.set(n, now.slice(now.indexOf(n) + 1, now.indexOf(n) + 1 + now.length - rest.length)); }
    expect(under.get("Find and shortcuts")).toContain("Keyboard shortcuts?");
    const waited = [...under.values()].flat();
    expect(waited.length).toBeGreaterThan(7);
    expect(waited.filter((r) => (front as string[]).includes(r))).toEqual([]);
    await go("Do something together");
    const opened = said();
    await go("Warm up");
    await go("Back");
    expect(said()).toEqual(opened);
    expect(document.activeElement?.textContent?.trim()).toBe("Warm up");
    await go("Back");
    expect(said()).toEqual(front);
    expect(document.activeElement?.textContent?.trim()).toBe("More for this session");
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
    // One step behind, as this card has a label, so more than ten rows apply to it.
    await act(async () => { item("More for this card")?.click(); });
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
    await whatNext();
    await act(async () => { item("Make an app from this")?.click(); });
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
  const mount = async (readOnly = false) => {
    const sessions = fakeRoom([]);
    sessions.readOnly = readOnly;
    sessions.capabilities.canWrite = !readOnly;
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
    expect(root.querySelector("header.bar")?.textContent).toMatch(/From Canvas(?!:)/);
    const added = session.update.mock.calls.map((c) => (c[1] as { text: string; lane: string }));
    expect(added.map((c) => [c.text, c.lane])).toEqual([["Pick dates", "ideas"], ["Share the plan", "ideas"]]);
    expect(root.querySelector(".creative-notice")?.textContent).toContain("2 cards from Canvas added to Ideas.");
    // The way back opens the frame on the board it came from.
    await act(async () => { button("Open in Canvas", root.querySelector("header.bar"))?.click(); });
    await flush();
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.canvas", view: "main", params: { go: "f1:2" } });
  });

  it("describes the review's view-only limits before asking a teammate to review the draft", async () => {
    const { sessions, session } = await mount(true);
    await send(arrival());
    const sheet = dialog();
    const describedBy = sheet?.getAttribute("aria-describedby");
    const description = describedBy ? document.getElementById(describedBy) : null;
    const title = sheet?.querySelector<HTMLInputElement>('input[type="text"]');
    expect(description?.querySelector('[role="status"]')?.textContent).toContain("You can only view the sessions here");
    expect(description?.closest(".dh")).not.toBeNull();
    expect(sheet?.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(title?.value).toBe("Trip planner");
    expect(button("Start session", sheet)?.disabled).toBe(true);
    await act(() => { title?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(sessions.update).not.toHaveBeenCalled();
    expect(session.update).not.toHaveBeenCalled();
    await act(() => { button("Cancel", sheet)?.click(); });
    expect(dialog()).toBeNull();
  });

  it.each(["Origin", "Trail", "Reopened", "Same visit", "View only", "Newer Trail stop"] as const)(
    "keeps the Canvas source return local to its Creative visit: %s",
    async via => {
      const trail = via === "Trail" || via === "Newer Trail stop";
      fx.settings = trail ? { labsTrail: true } : {};
      const { sessions, session } = await mount();
      if (via === "View only") {
        session.readOnly = true;
        session.capabilities.canWrite = false;
      }
      const name = "Same planning title";
      const first = { go: "f1:2", board: "board-one" }, next = { go: "f2:4", board: "board-two" };
      async function start(id: string, back: typeof first) {
        const earlier = via === "Newer Trail stop" ? [{ from: "builder", title: "Original Build", at: Date.now(), back: { project: "fixture-build" } }] : undefined;
        await send(arrival({ id, title: name, cards: [], back, trail: earlier }));
        const start = button("Start session", dialog());
        if (!start) throw new Error("Missing Creative start offer");
        await act(() => start.click());
        await flush();
        const record = sessions.update.mock.lastCall?.[0];
        if (!record) throw new Error("Missing explicitly started session");
        expect(root.querySelector("main.session")).not.toBeNull();
        return record;
      }
      function sourceButton() {
        const header = root.querySelector("header.bar");
        const plain = button("Open in Canvas", header);
        const chip = header?.querySelector<HTMLButtonElement>('button[aria-label="Open in Canvas: Same planning title"]');
        const open = trail ? chip : plain;
        if (!open) throw new Error("Missing original Canvas source control");
        return open;
      }
      const firstId = await start("brd000001", first);
      if (via === "View only") expect(root.querySelector("header.bar")?.textContent).toContain("View only");
      const installed = fx.apps;
      let release = (_apps: unknown) => {};
      fx.apps = new Promise(resolve => { release = resolve; });
      const previous = via === "Newer Trail stop" ? root.querySelector<HTMLButtonElement>('button[aria-label="Open in Builder: Original Build"]') : sourceButton();
      if (!previous) throw new Error("Missing earlier Builder stop");
      await act(() => previous.click());
      expect(fx.openView).not.toHaveBeenCalled();

      if (via === "Reopened") {
        const all = root.querySelector<HTMLButtonElement>('button[aria-label="All sessions"]');
        if (!all) throw new Error("Missing Creative All sessions control");
        await act(() => all.click());
        expect(root.querySelector("main.session")).toBeNull();
        await send({ session: firstId, title: name, kind: "brainstorm" });
      } else if (via === "Origin" || via === "Trail") {
        expect(await start("brd000002", next)).not.toBe(firstId);
      }
      const visits = sessions.update.mock.calls.length;
      fx.apps = installed;
      if (via === "Newer Trail stop") {
        await act(() => sourceButton().click());
        await flush();
        expect(fx.openView).toHaveBeenCalledOnce();
      }
      await act(() => release(installed));
      await flush();
      const expected = (back: typeof first) => ({ app: "dev.mini.canvas", view: "main", params: back });
      const stillHere = via === "Same visit" || via === "View only";
      if (stillHere || via === "Newer Trail stop") {
        expect(fx.openView.mock.calls).toEqual([[expected(first)]]);
      } else {
        expect(fx.openView).not.toHaveBeenCalled();
        await act(() => sourceButton().click());
        await flush();
        expect(fx.openView.mock.calls).toEqual([[expected(via === "Reopened" ? first : next)]]);
      }
      expect(fx.request.mock.calls).toEqual(Array.from({ length: stillHere ? 1 : 2 }, () => ["GET", "/api/v1/apps?context=current"]));
      expect(sessions.update).toHaveBeenCalledTimes(visits);
      expect(session.update).not.toHaveBeenCalled();
    },
  );

  it.each(["different actor", "same actor returns"] as const)("retires a Canvas source return after a same-key identity change: %s", async mode => {
    const firstActor = { id: "actor-first", name: "Asha" }, secondActor = { id: "actor-second", name: "Ben" };
    fx.actor = firstActor;
    const { sessions, session } = await mount();
    const first = { go: "f1:2", board: "board-one" }, next = { go: "f2:4", board: "board-two" }, title = "Planning";
    const start = async (id: string, back: typeof first) => {
      await send(arrival({ id, title, cards: [], back }));
      const control = button("Start session", dialog());
      if (!control) throw new Error("Missing explicit start");
      await act(() => control.click());
      await flush();
      expect(root.querySelector("main.session")).not.toBeNull();
    };
    const changeActor = (actor: FixtureActor) => act(() => {
      fx.actor = actor;
      for (const update of fx.scopeListeners) update(fixtureScope());
    });
    const origin = () => {
      const control = button("Open in Canvas", root.querySelector("header.bar"));
      if (!control) throw new Error("Missing original source");
      return control;
    };
    await start("actor0001", first);
    const installed = fx.apps;
    let release = (_apps: unknown) => {};
    fx.apps = new Promise(resolve => { release = resolve; });
    const retained = origin();
    await act(() => retained.click());
    expect(fx.request).toHaveBeenCalledOnce();
    await changeActor(secondActor);
    if (mode === "same actor returns") await changeActor(firstActor);
    fx.apps = installed;
    await act(() => release(installed));
    await flush();
    expect(fx.openView).not.toHaveBeenCalled();
    if (mode === "different actor") {
      // A real current click from the still-rendered old session is also retired.
      await act(() => retained.click());
      await flush();
      expect(fx.request).toHaveBeenCalledOnce();
      expect(fx.openView).not.toHaveBeenCalled();
      await start("actor0002", next);
    }
    await act(() => origin().click());
    await flush();
    expect(fx.openView.mock.calls).toEqual([[{ app: "dev.mini.canvas", view: "main", params: mode === "same actor returns" ? first : next }]]);
    expect(fx.request.mock.calls).toEqual([["GET", "/api/v1/apps?context=current"], ["GET", "/api/v1/apps?context=current"]]);
    expect(sessions.update).toHaveBeenCalledTimes(mode === "same actor returns" ? 1 : 2);
    expect(session.update).not.toHaveBeenCalled();
  });

  it("keeps a refused source return in the current offer without changing its unsent choices", async () => {
    const { sessions, session } = await mount();
    const installed = fx.apps;
    await send(arrival());
    const sheet = dialog();
    const input = sheet?.querySelector<HTMLInputElement>("input");
    const choice = sheet?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    const source = button("Open in Canvas", sheet);
    if (!sheet || !input || !choice || !source) throw new Error("Missing Creative offer controls");
    await act(() => {
      input.value = "Keep the unsent title";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      choice.click();
      source.focus();
    });
    fx.apps = [{ id: "dev.mini.canvas", enabled: false }];
    await act(() => source.click());
    await flush();
    const message = "Canvas is turned off. Turn it on in the Library, then try again.";
    expect(sheet.querySelector('[role="alert"]')?.textContent).toBe(message);
    expect(root.querySelector("main.home")?.textContent).not.toContain(message);
    expect(fx.openView).not.toHaveBeenCalled();
    expect(input.value).toBe("Keep the unsent title");
    expect(choice.checked).toBe(false);
    expect(document.activeElement).toBe(source);
    fx.apps = installed;
    await act(() => source.click());
    await flush();
    expect(sheet.querySelector('[role="alert"]')).toBeNull();
    expect(fx.openView.mock.calls).toEqual([[{ app: "dev.mini.canvas", view: "main", params: { go: "f1:2" } }]]);
    expect(fx.request.mock.calls).toEqual(Array.from({ length: 2 }, () => ["GET", "/api/v1/apps?context=current"]));
    expect(sessions.update).not.toHaveBeenCalled();
    expect(session.update).not.toHaveBeenCalled();
  });

  it.each(["retry", "replacement", "Cancel", "actor change"] as const)("ignores an older failed offer return after %s", async (change) => {
    const { sessions } = await mount();
    const installed = fx.apps;
    await send(arrival());
    let release = (_apps: unknown) => {};
    fx.apps = new Promise(resolve => { release = resolve; });
    const openSource = button("Open in Canvas", dialog());
    if (!openSource) throw new Error("Missing Canvas source control");
    await act(() => openSource.click());
    expect(fx.request).toHaveBeenCalledOnce();
    fx.apps = installed;
    if (change === "retry") {
      await act(() => openSource.click());
      await flush();
    } else if (change === "replacement") {
      await send(arrival({ id: "different1", cards: ["Another same-title frame"], back: { go: "f1:3" } }));
      expect(dialog()?.textContent).toContain("Another same-title frame");
    } else if (change === "Cancel") {
      const cancel = button("Cancel", dialog());
      if (!cancel) throw new Error("Missing Cancel");
      await act(() => cancel.click());
      expect(dialog()).toBeNull();
    } else {
      await act(() => {
        fx.actor = { id: "new-actor", name: "New actor" };
        for (const update of fx.scopeListeners) update(fixtureScope());
      });
    }
    await act(() => release([{ id: "dev.mini.canvas", enabled: false }]));
    await flush();
    expect(root.textContent).not.toContain("Canvas is turned off.");
    expect(fx.openView.mock.calls).toEqual(change === "retry" ? [[{ app: "dev.mini.canvas", view: "main", params: { go: "f1:2" } }]] : []);
    expect(fx.request).toHaveBeenCalledTimes(change === "retry" ? 2 : 1);
    expect(sessions.update).not.toHaveBeenCalled();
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
    expect(dialog()?.querySelector('[aria-checked="true"]')?.textContent).toBe("Review");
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
      const action = await whatNext().then(() => item("Put on a board"));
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
      const action = await whatNext().then(() => item("Make an app from this"));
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

describe("words and pages from any app, into Creative", () => {
  const note = (o: Record<string, unknown> = {}, from = "dev.mini.notes") => ({ intent: "share.text", from, data: { title: "Launch plan", text: "- Pick a date\n- Book the room\n\nAsk Rico about lunch.", back: { view: "main", params: { noteId: "n1" } }, ...o } });
  const page = { intent: "share.url", from: "dev.mini.browser", data: { url: "https://example.com/post", title: "A post", excerpt: "What it says." } };
  const mount = async () => {
    const sessions = fakeRoom([]), session = fakeRoom([]);
    fx.rooms.set("sessions", sessions); fx.rooms.set("*", session);
    await act(async () => { render(<App />, root); });
    await flush();
    return { sessions, session };
  };
  const send = async (p: unknown, h?: unknown) => { await act(async () => { await fx.params?.(p, h); }); await flush(); };
  const sheet = () => document.body.querySelector<HTMLElement>(".creative-offer");
  const button = (name: string, within: ParentNode | null) => [...(within?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === name);

  it("offers a session with a card for each item and paragraph, and starts nothing until Start session", async () => {
    const { sessions, session } = await mount();
    await send(note());
    expect(sheet()?.textContent).toContain("From Notes: Launch plan");
    expect(sheet()?.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe("Launch plan");
    expect(sheet()?.textContent).toContain("All 3 cards will be added.");
    expect(sessions.update).not.toHaveBeenCalled();
    fx.apps = [...(fx.apps as unknown[]), { id: "dev.mini.notes", enabled: true }, { id: "dev.mini.browser", enabled: true }];
    await act(async () => { button("Open", sheet())?.click(); });
    await flush();
    expect(fx.openView).toHaveBeenLastCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } });
    await act(async () => { button("Start session", sheet())?.click(); });
    await flush();
    expect(session.update.mock.calls.map((c) => (c[1] as { text: string }).text)).toEqual(["Pick a date", "Book the room", "Ask Rico about lunch."]);
    expect(root.querySelector("header.bar")?.textContent).toMatch(/From Notes(?!:)/);
    expect(root.querySelector(".creative-notice")?.textContent).toContain("3 cards from Notes added to Ideas.");
    fx.openView.mockClear();
    // Each card keeps the way back.
    await act(async () => { root.querySelector<HTMLButtonElement>(".card-source")?.click(); });
    await flush();
    expect(fx.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } });
  });

  it("offers a page as one card, whose source is its address", async () => {
    await mount();
    await send(page);
    expect(sheet()?.textContent).toContain("From Browser: A post");
    expect([...(sheet()?.querySelectorAll(".offer-list li") ?? [])].map((l) => l.textContent)).toEqual(["A post\n\nWhat it says."]);
    fx.apps = [{ id: "dev.mini.browser", enabled: true }];
    await act(async () => { button("Open", sheet())?.click(); });
    await flush();
    expect(fx.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.browser", params: { url: "https://example.com/post" } }));
  });

  it("names an app Mini does not know as the installed apps have it", async () => {
    await mount();
    fx.apps = [{ id: "com.acme.crm", name: "Acme CRM", enabled: true }];
    await send(note({}, "com.acme.crm"));
    expect(sheet()?.textContent).toContain("From Acme CRM: Launch plan");
  });

  it("offers one send once when a restored view brings it back, and again on a fresh press", async () => {
    await mount();
    await send(note(), { initial: true });
    expect(sheet()).not.toBeNull();
    await act(async () => { button("Cancel", sheet())?.click(); });
    await send(note(), { initial: true });
    expect(sheet()).toBeNull();
    await send(note(), { initial: false });
    expect(sheet()).not.toBeNull();
  });

  it("says so when it cannot use a send, and when more came than it takes", async () => {
    const { sessions } = await mount();
    await send({ intent: "share.url", from: "dev.mini.notes", data: { url: "javascript:alert(1)" } });
    expect(sheet()).toBeNull();
    expect(root.textContent).toContain("Creative takes web pages only, so what Notes sent was not offered.");
    await send(note({ text: Array.from({ length: 42 }, (_, i) => `- Item ${i}`).join("\n") }));
    expect(sheet()?.textContent).toContain("All 40 cards will be added. 2 more did not fit.");
    expect(sessions.update).not.toHaveBeenCalled();
  });
});

describe("words and pages, while a session is open", () => {
  const note = { intent: "share.text", from: "dev.mini.notes", data: { title: "Launch plan", text: "- Pick a date\n- Book the room\n- Ask Rico about lunch" } };
  const sheet = () => document.body.querySelector<HTMLElement>(".creative-offer");
  const button = (name: string, within: ParentNode | null = sheet()) => [...(within?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => b.textContent?.trim() === name);
  const press = async (el: HTMLElement | undefined) => { expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
  const send = async (p: unknown) => { await act(async () => { await fx.params?.(p, {}); }); await flush(); };
  const mount = async (readOnly = false) => {
    const sessions = fakeRoom([{ id: "s-offsite", value: { title: "Offsite ideas", kind: "brainstorm", by, at: 1 } }]), session = board();
    sessions.readOnly = readOnly;
    fx.rooms.set("sessions", sessions); fx.rooms.set("*", session);
    await act(async () => { render(<App />, root); });
    await flush();
    await send({ session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" });
    expect(root.querySelector("main.session")).not.toBeNull();
    sessions.update.mockClear();
    return { sessions, session };
  };
  const added = (room: ReturnType<typeof fakeRoom>) => room.update.mock.calls.map((c) => c[1] as { text: string; lane: string }).map((v) => [v.lane, v.text]);

  it("go into it as cards, in the lane the person picks, with the session still behind the sheet", async () => {
    const { sessions, session } = await mount();
    await send(note);
    expect(sheet()?.textContent).toContain("Open now");
    expect(root.querySelector("main.session")).not.toBeNull();
    expect(sheet()?.querySelector('input[type="text"]')).toBeNull();
    await press([...(sheet()?.querySelectorAll<HTMLElement>('[role="radio"], [role="tab"], button') ?? [])].find((b) => b.textContent?.trim() === "Decided"));
    await act(async () => { sheet()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]?.click(); });
    expect(session.update).not.toHaveBeenCalled();
    await press(button("Add 2 cards"));
    expect(sheet()).toBeNull();
    expect(added(session)).toEqual([["decided", "Pick a date"], ["decided", "Ask Rico about lunch"]]);
    expect(root.textContent).toContain("2 cards from Notes added to Decided");
    expect(button("Undo", root)).toBeTruthy();
    expect(sessions.update).not.toHaveBeenCalled();
    // The same send again is a fresh press, and adds once more only when asked to.
    await send(note);
    await press(button("Cancel"));
    expect(added(session)).toHaveLength(2);
  });

  it("start a session of their own instead, when the person says so", async () => {
    const { sessions, session } = await mount();
    await send(note);
    await press([...(sheet()?.querySelectorAll<HTMLElement>(".add-row") ?? [])].find((b) => b.textContent?.includes("New session"))?.querySelector<HTMLElement>("input") ?? undefined);
    expect(sheet()?.querySelector<HTMLInputElement>('input:not([type="radio"], [type="checkbox"])')?.value).toBe("Launch plan");
    await press(button("Start session"));
    expect(sessions.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ title: "Launch plan" }));
    expect(added(session).map(([lane]) => lane)).toEqual(["ideas", "ideas", "ideas"]);
  });

  it("offer no lane where the person can only look", async () => {
    await mount(true);
    await send(note);
    expect(sheet()?.textContent).toContain("You can only view the sessions here");
    expect(sheet()?.querySelector(".foot button.primary, button.primary")?.hasAttribute("disabled") ?? true).toBe(true);
  });
});

describe("one card", () => {
  const back = { view: "main", params: { session: "s-offsite", card: "c1" } };
  const last = () => fx.send.mock.calls.at(-1)?.[0] as { intent: string; choose?: boolean; data: Record<string, unknown> };
  const menuOf = async (id: string) => { await act(async () => { root.querySelector<HTMLElement>(`[data-card="${id}"] .card-more button`)?.click(); }); };
  const press = async (label: string) => { await act(async () => { item(label)?.click(); }); await flush(); };

  it("goes on as its words, under the session and its lane, with nobody's name and no votes", async () => {
    await openSession();
    await menuOf("c1");
    await press("Send to…");
    expect(last()).toEqual({ intent: "share.text", choose: true, data: { text: "Idea: Hack week\n", title: "Offsite ideas · Ideas", back } });
    await menuOf("c2");
    await press("Send to…");
    expect(last().data).toMatchObject({ text: "Customer day\n", back: { params: { card: "c2" } } });
    // As a teammate last wrote it, not as it was when the menu opened.
    await menuOf("c3");
    const room = fx.rooms.get("*") as ReturnType<typeof board>;
    await act(async () => { await room.update("c3", { t: "card", text: "Book the big venue", lane: "decided", by, at: 3, label: "action" }); });
    await press("Send to…");
    expect(last().data).toMatchObject({ text: "Action: Book the big venue\n", title: "Offsite ideas · Decided" });
    expect(item("Send to…")).toBeUndefined();
  });

  it("shows at most ten rows with several Labs on, and keeps every other row one step behind", async () => {
    fx.settings = { labsStacks: true, labsStickers: true, labsLinks: true };
    await openSession();
    await menuOf("c3");
    const front = items().map((i) => i.textContent?.trim());
    expect(front).toHaveLength(10);
    expect(front.slice(-2)).toEqual(["More for this card", "Delete"]);
    expect(front).toContain("Send to…");
    expect(item("Make an app from this")).toBeUndefined();
    await press("More for this card");
    expect(items().map((i) => i.textContent?.trim())).toEqual(["Back", "SelectX", "Make an app from this", "Show only Action cards", "Connect to…"]);
    await press("Back");
    expect(document.activeElement?.textContent?.trim()).toBe("More for this card");
  });
});

describe("What next, at the foot of the recap", () => {
  const foot = async (hidden = false, menu?: string) => {
    await openSession(hidden);
    await act(async () => { root.querySelector<HTMLElement>(".recap-toggle")?.click(); });
    await whatNext(menu);
  };
  const press = async (label: string) => { await act(async () => { item(label)?.click(); }); await flush(); };
  const last = () => fx.send.mock.calls.at(-1)?.[0] as { intent: string; choose?: boolean; data: Record<string, unknown> };
  const back = { view: "main", params: { session: "s-offsite" } };

  it("keeps one primary button and the jobs in one menu", async () => {
    await foot();
    expect([...root.querySelectorAll(".recap-foot button")].map((b) => b.textContent?.trim())).toEqual(["Copy summary", "Send or save", "What next"]);
    expect(items().map((i) => i.textContent?.trim())).toEqual(["Make tasks…", "Plan on a timeline", "Plan a follow-up", "Put on a board", "Make an app from this", "Ask the Agent about this", "Add to a task…"]);
    // The words themselves, out of here: beside Copy summary, and not in What next as well.
    await whatNext();
    await whatNext("Send or save");
    expect(items().map((i) => i.textContent?.trim())).toEqual(["Make a report…", "Send to…", "Make a note", "Save as file"]);
  });

  it("asks the Agent with the recap, and tells the person in plain words if Agent is not installed", async () => {
    await foot();
    await press("Ask the Agent about this");
    expect(last()).toMatchObject({ intent: "ask.agent", data: { back } });
    expect(String(last().data.prompt)).toContain("Offsite ideas");
    expect(JSON.stringify(last())).not.toMatch(/Rico|Amy|"me"|amy/);

    fx.send.mockResolvedValueOnce({ ok: false, handler: null, status: "none" });
    await whatNext();
    await press("Ask the Agent about this");
    expect(root.textContent).toContain("Agent is not installed here");
  });

  it("sends the recap as Markdown, with a way back that is the session's id alone", async () => {
    await foot(false, "Send or save");
    await press("Send to…");
    expect(last()).toMatchObject({ intent: "share.text", choose: true, data: { title: "Offsite ideas", back } });
    expect(last().data.text).toMatch(/^Brainstorm · .* · 3 cards · 2 votes\n\n## Actions\n\n- \[ \] Book the venue \(Decided\)\n\n## Ideas\n\n- Customer day \(2 votes\)\n- Idea: Hack week\n$/);
    expect(JSON.stringify(last())).not.toMatch(/Rico|Amy|"me"|amy/);
  });

  it("sends no count and no order made from votes while they are hidden", async () => {
    await foot(true, "Send or save");
    await press("Send to…");
    expect(last().data.text).toMatch(/- Idea: Hack week\n- Customer day\n/);
    expect(JSON.stringify(last())).not.toMatch(/\d votes?\b|\(2|Rico|Amy/);
  });

  it("makes tasks of the picked cards only, and keeps the sheet when nothing was chosen", async () => {
    fx.rooms.set("*", fakeRoom([
      { id: "a1", value: { t: "card", text: "Book\nthe venue", lane: "actions", by, at: 1 } },
      { id: "a2", value: { t: "card", text: "Ask Lisbon", lane: "actions", by: amy, at: 2 } },
      { id: "a3", value: { t: "card", text: "Send the invite", lane: "notes", by, at: 3, label: "action" } },
      { id: "n1", value: { t: "card", text: "Only a note", lane: "notes", by, at: 4 } },
    ]));
    await act(async () => { render(<Session opening={{ session: "s-offsite", title: "Offsite", kind: "meeting" }} onBack={() => {}} />, root); });
    await flush();
    await act(async () => { root.querySelector<HTMLElement>(".recap-toggle")?.click(); });
    await whatNext();
    await press("Make tasks…");
    const sheet = () => document.body.querySelector<HTMLElement>(".creative-offer");
    const go = () => [...(sheet()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === "Send to…");
    expect(sheet()?.textContent).toContain("3 of 4 cards will become tasks.");
    // Over the whole session: the recap clips and moves what is inside it, a sheet too.
    expect(sheet()?.closest(".recap")).toBeNull();
    const ticked = () => boxes().map((b) => b.checked);
    const boxes = () => [...(sheet()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
    // What asks for something is ticked; any other card is there to pick.
    expect(ticked()).toEqual([true, true, true, false]);
    await act(async () => { boxes()[1]?.click(); });
    fx.send.mockResolvedValueOnce({ ok: false, handler: null, status: "cancelled" });
    await act(async () => { go()?.click(); });
    await flush();
    expect(last()).toEqual({ intent: "share.text", choose: true, data: { title: "Tasks from Offsite", text: "- [ ] Book the venue\n- [ ] Send the invite\n", back } });
    expect(sheet()).not.toBeNull();
    await act(async () => { boxes()[2]?.click(); });
    await act(async () => { go()?.click(); });
    await flush();
    expect(last()).toEqual({ intent: "create.task", choose: true, data: { title: "Book the venue", notes: 'From the session "Offsite".', back } });
    expect(sheet()).toBeNull();
  });

  it("plans a follow-up with what is still open", async () => {
    await foot();
    await press("Plan a follow-up");
    expect(last()).toEqual({ intent: "create.event", data: { title: "Follow-up: Offsite ideas", notes: "Decided:\n- Book the venue", start: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:[03]0$/), back } });
  });

  it("ticks nothing when no card asks for something to be done, and says when a send failed", async () => {
    fx.rooms.set("*", fakeRoom([{ id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1 } }]));
    await act(async () => { render(<Session opening={{ session: "s-offsite", title: "Offsite", kind: "brainstorm" }} onBack={() => {}} />, root); });
    await flush();
    await act(async () => { root.querySelector<HTMLElement>(".recap-toggle")?.click(); });
    await whatNext();
    await press("Make tasks…");
    const sheet = document.body.querySelector<HTMLElement>(".creative-offer");
    expect(sheet?.textContent).toContain("Pick at least one card.");
    expect([...(sheet?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === "Send to…")?.disabled).toBe(true);
    await act(async () => { [...(sheet?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === "Cancel")?.click(); });
    await whatNext("Send or save");
    fx.send.mockRejectedValueOnce(new Error("The shell did not answer."));
    await press("Send to…");
    expect(root.querySelector(".creative-notice")?.textContent).toContain("It could not be sent: The shell did not answer.");
  });
});
