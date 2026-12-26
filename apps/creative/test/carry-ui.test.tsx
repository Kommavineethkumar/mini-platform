// @vitest-environment happy-dom
// Take a session to another project (Labs) on the screen: the rows show only with the switch on and hand the shell exactly what
// goes; there, a sheet shows it all and writes nothing before the press; and Undo takes off exactly what was added.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Carry } from "../src/carry";
import type { Card, Entry, Item, SessionInfo } from "../src/model";
import { sharedRoom } from "./support/sharedRoom";

type Shared = ReturnType<typeof sharedRoom>;
const ANA = { id: "u_ana", name: "Ana" }, BEN = { id: "u_ben", name: "Ben" }, NOW = Date.now(), DAY = 86_400_000;
const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), listed: new Map<string, unknown>(), writes: [] as unknown[], me: { id: "u_ana", name: "Ana" }, viewOnly: false, kv: new Map<string, unknown>(), failNew: false,
  settings: {} as Record<string, unknown>, take: vi.fn(async (_ask: unknown): Promise<unknown> => ({ ok: true })), params: null as null | ((p: unknown, h?: unknown) => unknown), key: "k", onScope: new Set<(s: unknown) => void>(),
}));
const LABEL = { workspace: "Design", project: "Website refresh" };
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "project", key: fx.key, label: { workspace: "Design", project: "Website refresh" }, self: fx.me }),
      onScope: (fn: (s: unknown) => void) => { fx.onScope.add(fn); return () => fx.onScope.delete(fn); },
      room: async (name: string) => {
        if (name === "sessions") return index(fx.viewOnly);
        if (fx.failNew && !fx.rooms.has(name)) throw new Error("No connection.");
        if (!fx.rooms.has(name)) fx.rooms.set(name, sharedRoom());
        return (fx.rooms.get(name) as Shared).as(fx.me);
      },
    },
    places: { count: async () => 1, take: fx.take },
    get settings() { return fx.settings; }, on: () => () => {}, activeInterval: () => () => {}, request: async () => [],
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    kv: { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, v); } },
    ui: { setTitle: () => {}, openView: () => {} },
  },
}));
const { App } = await import("../src/App");
const { Session } = await import("../src/Session");

/** The list of sessions: what is written in it, with a change for everyone. */
const listeners = new Set<() => void>();
function index(readOnly: boolean) {
  const list = () => [...fx.listed].map(([id, value], i) => ({ id, value, seq: i + 1 }));
  let now = list();
  const changed = () => { now = list(); for (const fn of [...listeners]) fn(); };
  return {
    scope: { kind: "project", key: "k", label: LABEL, self: ANA, role: "member", capabilities: { canWrite: !readOnly, canArrange: !readOnly, canRead: true, isPersonal: false } }, status: "live", readOnly, capabilities: { canArrange: !readOnly, canRead: true, canWrite: !readOnly },
    entries: () => now, get: (id: string) => now.find((e) => e.id === id), arrangement: () => ({}), presence: () => [], setPresence: () => {}, close: () => {},
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    update: async (id: string, value: unknown) => { fx.writes.push(id); fx.listed.set(id, value); changed(); }, remove: async (id: string) => { fx.listed.delete(id); changed(); }, patch: async () => {},
  };
}

const row = (o: Partial<SessionInfo> = {}): SessionInfo => ({ title: "Weekly sync", kind: "meeting", by: BEN, at: NOW - DAY, ...o });
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "ideas", by: BEN, at: NOW + id.charCodeAt(0), ...o } });
let n = 0;
const carry = (o: Partial<Carry> = {}): Carry => ({ v: 1, id: `abcdefgh${++n}`, at: Date.now(), carries: "words", title: "Names for the launch", kind: "brainstorm", from: { place: "Launch plan" },
  cards: [{ text: "Nimbus", lane: "ideas", label: "idea" }, { text: "Harbour", lane: "decided" }, { text: "Relay", lane: "ideas" }], ...o });

let root: HTMLDivElement;
beforeEach(() => {
  localStorage.clear(); listeners.clear(); fx.onScope.clear(); fx.rooms.clear(); fx.listed.clear(); fx.kv.clear(); fx.writes = []; fx.viewOnly = false; fx.failNew = false; fx.key = "k"; fx.settings = { labsCarry: true }; fx.take.mockClear(); fx.take.mockResolvedValue({ ok: true });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; });
const until = (check: () => void) => vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); check(); });
const name = (b: HTMLElement) => (b.getAttribute("aria-label") ?? b.querySelector(".t")?.firstChild?.textContent ?? b.textContent ?? "").trim();
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => name(b) === label);
const press = (label: string) => act(async () => { const b = button(label); if (!b) throw new Error(`No ${label}`); b.click(); });
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(name);
const TAKE = "Take to another project…", SHAPE = "Use this shape in another project…";

describe("sending", () => {
  const session = async (more: Entry<Item>[] = []) => {
    fx.rooms.set("s.here", sharedRoom([card("a", { label: "risk" }), card("b", { lane: "decided" }), { id: "rules", value: { t: "rules", votes: 3, hidden: true, by: BEN, at: 1 } }, ...more]));
    await act(async () => { render(<Session opening={{ session: "here", title: "Names for the launch", kind: "brainstorm" }} onBack={() => {}} />, root); });
    await until(() => expect(root.querySelector('[data-card="a"]')).toBeTruthy());
  };
  const pick = (id: string) => act(async () => { const c = root.querySelector<HTMLElement>(`[data-card="${id}"]`); c?.focus(); c?.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true })); });

  it("offers nothing while the switch is off", async () => {
    fx.settings = {};
    await session();
    await press("More");
    expect(items()).not.toContain(SHAPE);
    await press("More");
    await pick("a");
    await press("Move to");
    expect(items()).toEqual(["Shortlist", "Decided"]);
  });

  it("takes the picked cards' words, and nobody's name", async () => {
    await session();
    await pick("a");
    await pick("b");
    await press("Move to");
    expect(items()).toEqual(["Ideas", "Shortlist", "Decided", TAKE]);
    await press(TAKE);
    await until(() => expect(fx.take).toHaveBeenCalledTimes(1));
    const ask = fx.take.mock.calls[0]?.[0] as { params: { carry: Carry } };
    expect(ask).toMatchObject({ view: "main", carries: "words", what: { title: "Names for the launch", lines: ["Card a", "Card b"], count: 2 } });
    expect(ask.params.carry).toMatchObject({ kind: "brainstorm", from: { place: "Team" }, cards: [{ text: "Card a", lane: "ideas", label: "risk" }, { text: "Card b", lane: "decided" }] });
    expect(JSON.stringify(ask)).not.toMatch(/Ben|Ana|u_|rules/);
    expect(root.querySelector(".creative-notice")).toBeNull();
  });

  it("takes only the shape from More, and says why when it could not go", async () => {
    await session();
    fx.take.mockResolvedValue({ ok: false, reason: "nowhere" });
    await press("More");
    await press(SHAPE);
    await until(() => expect(root.querySelector(".creative-notice")?.textContent).toContain("You have no other project to take this to yet."));
    expect(fx.take.mock.calls[0]?.[0]).toMatchObject({ carries: "shape", what: { title: "Names for the launch" }, params: { carry: { cards: [], rules: { votes: 3, hidden: true } } } });
    expect(JSON.stringify(fx.take.mock.calls)).not.toMatch(/Card a|Ben/);
    expect(JSON.stringify((fx.take.mock.calls[0]?.[0] as { params?: unknown } | undefined)?.params)).not.toMatch(/Names|Website/);
  });

  it("takes a listed session's shape from its own menu, with its voting rules", async () => {
    fx.listed.set("here", row({ title: "Retro", kind: "review" }));
    fx.rooms.set("s.here", sharedRoom([{ id: "rules", value: { t: "rules", votes: 5, hidden: false, by: BEN, at: 1 } }]));
    await act(async () => { render(<App />, root); });
    await until(() => expect(button("More for Retro")).toBeTruthy());
    await press("More for Retro");
    fx.take.mockResolvedValue({ ok: false, reason: "hidden" });
    await press(SHAPE);
    await until(() => expect(root.querySelector(".creative-notice")?.textContent).toContain("Not while you are presenting or sharing your screen."));
    expect(fx.take.mock.calls[0]?.[0]).toMatchObject({ params: { carry: { kind: "review", rules: { votes: 5, hidden: false }, from: { place: "" }, cards: [] } }, what: { title: "Retro" } });
    expect(JSON.stringify((fx.take.mock.calls[0]?.[0] as { params?: unknown } | undefined)?.params)).not.toMatch(/Retro|Website/);
    expect(fx.writes).toEqual([]);
  });
});

describe("arriving", () => {
  const sheet = () => document.querySelector<HTMLElement>(".creative-carry");
  const arrive = async (c: unknown) => {
    if (!fx.params) await act(async () => { render(<App />, root); });
    await until(() => expect(root.querySelector("main.home form.new, main.home .hint")).toBeTruthy());
    await act(async () => { await fx.params?.({ carry: c }, { initial: true }); });
    await until(() => {});
  };
  const cardsIn = (session: string) => { const r = fx.rooms.get(`s.${session}`) as Shared | undefined; return (r?.ids() ?? []).map((i) => r?.value(i)).filter((v): v is Card => v?.t === "card"); };
  const newest = () => [...fx.listed.keys()].find((k) => k !== "sync") ?? "";
  const choose = (value: string) => act(async () => { const s = sheet()?.querySelector("select"); if (!s) throw new Error("No choice"); s.value = value; s.dispatchEvent(new Event("change", { bubbles: true })); });
  const box = (i: number) => act(async () => { sheet()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[i]?.click(); });

  it("shows it all, also with the switch off here, and writes nothing before the press or on Cancel", async () => {
    fx.settings = {};
    await arrive(carry());
    expect(sheet()?.getAttribute("role")).toBe("dialog");
    expect(sheet()?.textContent).toContain("Bring in “Names for the launch”");
    expect(sheet()?.textContent).toContain("From Launch plan. Everyone in Website refresh will see what you add.");
    expect([...(sheet()?.querySelectorAll(".carry-card") ?? [])].map((c) => c.textContent)).toEqual(["Nimbus", "Harbour", "Relay"]);
    expect(sheet()?.querySelector("[aria-live]")?.textContent).toBe("3 of 3 cards ticked");
    // One place to go to is no choice.
    expect(sheet()?.querySelector("select")).toBeNull();
    await press("Untick all");
    expect(button("Start the session")?.disabled).toBe(true);
    await press("Cancel");
    expect(sheet()).toBeNull();
    expect(fx.writes).toEqual([]);
    // The list's own groups and archive (shelf.ts) are read; no session is.
    expect([...fx.rooms.keys()].filter((name) => name !== "sessions.shelf")).toEqual([]);
  });

  it("starts a session with the ticked cards, and Undo takes it all away again", async () => {
    await arrive(carry());
    await box(1);
    await press("Start the session");
    await until(() => expect(root.querySelector(".creative-undo")?.textContent).toContain("2 cards added"));
    const id = newest();
    expect(fx.listed.get(id)).toMatchObject({ title: "Names for the launch", kind: "brainstorm", by: ANA });
    expect(cardsIn(id).map((c) => [c.text, c.lane, c.label, c.by?.name])).toEqual([["Nimbus", "ideas", "idea", "Ana"], ["Relay", "ideas", undefined, "Ana"]]);
    await press("Undo");
    await until(() => expect(root.querySelector("main.home")).toBeTruthy());
    expect(fx.listed.size).toBe(0);
    expect(cardsIn(id)).toEqual([]);
  });

  it("keeps the new session on Undo once somebody else has put something in it", async () => {
    await arrive(carry());
    await press("Start the session");
    await until(() => expect(root.querySelector(".creative-undo")).toBeTruthy());
    const id = newest(), room = fx.rooms.get(`s.${id}`) as Shared;
    await act(async () => { await room.write([{ op: "set", ...card("z") }]); });
    await press("Undo");
    await until(() => expect(cardsIn(id).map((c) => c.text)).toEqual(["Card z"]));
    expect(fx.listed.has(id)).toBe(true);
    expect(root.querySelector(".creative-notice")?.textContent).toContain("so it stays on the list");
  });

  it("adds to a session that is here, in the lanes it has, and Undo leaves what was there", async () => {
    fx.listed.set("sync", row());
    fx.rooms.set("s.sync", sharedRoom([card("q", { lane: "agenda" })]));
    await arrive(carry());
    await choose("sync");
    expect(sheet()?.textContent).toContain("Cards whose lane is not there go to Agenda.");
    expect(sheet()?.querySelector('input:not([type="checkbox"])')).toBeNull();
    await press("Add 3 cards");
    await until(() => expect(root.querySelector(".creative-undo")?.textContent).toContain("3 cards added"));
    expect(root.textContent).toContain("Weekly sync");
    expect(cardsIn("sync").map((c) => [c.text, c.lane])).toEqual([["Card q", "agenda"], ["Nimbus", "agenda"], ["Harbour", "agenda"], ["Relay", "agenda"]]);
    expect(fx.writes).toEqual([]);
    await press("Undo");
    await until(() => expect(cardsIn("sync").map((c) => c.text)).toEqual(["Card q"]));
    expect(fx.listed.has("sync")).toBe(true);
  });

  it("starts a session of the shape, with its rules and no cards", async () => {
    await arrive(carry({ carries: "shape", kind: "review", cards: [], rules: { votes: 3, hidden: true } }));
    expect(sheet()?.textContent).toContain("Comes with the lanes Works well, Questions and To change, and no cards. 3 votes each, hidden until shown.");
    expect(sheet()?.querySelector("fieldset, select")).toBeNull();
    await press("Start the session");
    await until(() => expect(root.querySelector(".creative-undo")?.textContent).toContain("Session started"));
    const id = newest();
    expect((fx.rooms.get(`s.${id}`) as Shared).value("rules")).toMatchObject({ votes: 3, hidden: true, by: ANA });
    await press("Undo");
    await until(() => expect(fx.listed.size).toBe(0));
  });

  it("keeps the sheet and says so when it could not be added, and lists nothing", async () => {
    fx.failNew = true;
    await arrive(carry());
    await press("Start the session");
    await until(() => expect(sheet()?.querySelector('[role="alert"]')?.textContent).toBe("The session could not be started: No connection."));
    expect(fx.writes).toEqual([]);
    fx.failNew = false;
    await press("Start the session");
    await until(() => expect(cardsIn(newest())).toHaveLength(3));
  });

  it("says one sentence to someone who can only look here", async () => {
    fx.viewOnly = true;
    await arrive(carry());
    expect(sheet()?.textContent).toContain("You can only view the sessions here, so nothing can be added.");
    expect(sheet()?.querySelector("input, select, .btn.primary")).toBeNull();
    expect([...(sheet()?.querySelectorAll(".df button") ?? [])].map((b) => b.textContent)).toEqual(["Close"]);
  });

  it("is offered once on this device, and one that is old or malformed leaves the plain list with no word", async () => {
    const c = carry();
    await arrive(c);
    await press("Cancel");
    await act(() => render(null, root));
    await arrive(c);
    expect(sheet()).toBeNull();
    for (const bad of [carry({ at: Date.now() - 11 * 60_000 }), carry({ cards: [] }), "x"]) { await arrive(bad); expect(sheet()).toBeNull(); }
    expect(root.querySelector(".creative-notice")).toBeNull();
    expect(root.querySelector("main.home")).toBeTruthy();
  });

  it("goes away with the place it came to", async () => {
    await arrive(carry());
    fx.key = "other";
    await act(async () => { for (const fn of [...fx.onScope]) fn({ kind: "project", key: "other", label: LABEL, self: ANA }); });
    expect(sheet()).toBeNull();
  });
});
