// @vitest-environment happy-dom
// Bring cards from another project (Labs) on the screen: the row shows only where it can be used, nothing is read before a press,
// the sheet goes session, then cards, and back, shows nothing private, and adds in one step with one Undo.
import type { LookAnswer, OtherPlace, PlacesAnswer } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { voteId, type Card, type Entry, type Item, type Kind, type SessionInfo } from "../src/model";
import { sharedRoom } from "./support/sharedRoom";

type Shared = ReturnType<typeof sharedRoom>;
const ANA = { id: "u_ana", name: "Ana" }, BEN = { id: "u_ben", name: "Ben Okafor" }, NOW = Date.now(), HOUR = 3_600_000;
const fx = vi.hoisted(() => ({
  room: undefined as unknown, me: { id: "u_ana", name: "Ana" }, viewOnly: false, settings: {} as Record<string, unknown>,
  commands: new Set<(c: { name: string }) => void>(), count: vi.fn(), read: vi.fn(), look: vi.fn(), take: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "project", key: "k", label: { workspace: "Design", project: "Launch plan" }, self: fx.me }), onScope: () => () => {},
      room: async () => {
        const r = (fx.room as Shared).as(fx.me, fx.viewOnly);
        return { ...r, scope: { ...r.scope, kind: "project", account: "a", orgId: "acme", label: { workspace: "Design", project: "Launch plan", org: "Acme" } } };
      },
    },
    places: { count: fx.count, read: fx.read, look: fx.look, take: fx.take },
    get settings() { return fx.settings; }, activeInterval: () => () => {}, request: async () => [],
    on: (event: string, fn: (c: { name: string }) => void) => { if (event !== "command") return () => {}; fx.commands.add(fn); return () => fx.commands.delete(fn); },
    kv: { get: async () => undefined, set: async () => {} }, ui: { setTitle: () => {}, openView: () => {} },
  },
}));
const { MORE_SESSION, Session } = await import("../src/Session");

const WEB = { account: "a", org: "acme", workspace: "a/design", project: "web" };
const listed = (id: string, title: string, o: Partial<SessionInfo> = {}) => ({ id, value: { title, kind: "brainstorm" as Kind, by: BEN, at: NOW - 48 * HOUR, ...o } });
const place = (o: Partial<OtherPlace> = {}): OtherPlace => ({ context: WEB, kind: "project", label: { workspace: "Design", project: "Website refresh", org: "Acme" }, state: "ready", entries: [listed("home", "Home page ideas"), listed("retro", "Launch retro", { kind: "review", at: NOW - 24 * HOUR })], ...o });
const beta = place({ context: { account: "a", org: "beta", workspace: "a/x" }, kind: "workspace", label: { workspace: "Elsewhere", org: "Beta" }, entries: [listed("their", "Their plans")] });
const PLACES: PlacesAnswer = { ok: true, places: [place()] };
const card = (id: string, text: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text, lane: "ideas", by: BEN, at: NOW - HOUR + id.charCodeAt(0), ...o } });
const THERE: LookAnswer = { ok: true, entries: [card("a", "Bigger search box", { label: "idea" }), card("b", "One clear button"), card("c", "Fewer menus", { lane: "decided" })] };

let root: HTMLDivElement;
beforeEach(() => {
  localStorage.clear();
  fx.room = sharedRoom([card("q", "Already here")]);
  fx.viewOnly = false; fx.settings = { labsCarry: true };
  fx.count.mockResolvedValue(2); fx.read.mockResolvedValue(PLACES); fx.look.mockResolvedValue(THERE);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); document.body.innerHTML = ""; fx.commands.clear(); vi.clearAllMocks(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const until = (check: () => void) => vi.waitFor(async () => { await settle(); check(); });
const name = (b: HTMLElement) => (b.getAttribute("aria-label") ?? b.querySelector(".t")?.firstChild?.textContent ?? b.textContent ?? "").trim();
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => name(b) === label);
const press = async (label: string) => { await act(async () => { const b = button(label); if (!b) throw new Error(`No ${label}`); b.focus(); b.click(); }); await settle(); };
const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const sheet = () => document.querySelector<HTMLElement>(".creative-bring");
const said = () => sheet()?.querySelector('[role="status"]')?.textContent;
const texts = () => [...(sheet()?.querySelectorAll(".carry-card") ?? [])].map((c) => c.textContent);
const titles = () => [...(sheet()?.querySelectorAll("[data-other] .t") ?? [])].map((t) => t.textContent);
const tick = (i: number) => act(async () => { sheet()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[i]?.click(); });
const type = (text: string) => act(async () => { const i = sheet()?.querySelector<HTMLInputElement>("input:not([type=checkbox])"); if (!i) throw new Error("No search"); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); });
const board = () => { const r = fx.room as Shared; return r.ids().map((id) => r.value(id)).filter((v): v is Card => v?.t === "card"); };
const BRING = "Bring cards from another project…", SHAPE = "Use this shape in another project…";
const session = async (kind: Kind = "brainstorm") => {
  await act(async () => { render(<Session opening={{ session: "here", title: "Names", kind }} onBack={() => {}} />, root); });
  await until(() => expect(root.querySelector('[data-card="q"]')).toBeTruthy());
};
const open = async (kind?: Kind) => { await session(kind); await press("More"); if (!button(BRING)) await press(MORE_SESSION); await press(BRING); };
const choose = async (title = "Home page ideas") => { await act(async () => { const row = [...(sheet()?.querySelectorAll<HTMLElement>(".session-open") ?? [])].find((r) => r.querySelector(".t")?.textContent === title); if (!row) throw new Error(`No ${title}`); row.click(); }); await settle(); };

describe("the row", () => {
  it("stands beside Use this shape, and nothing is read before its press", async () => {
    await session();
    await press("More");
    const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(name);
    expect(rows[rows.indexOf(SHAPE) + 1]).toBe(BRING);
    expect(fx.count).toHaveBeenCalledTimes(1);
    expect(fx.read).not.toHaveBeenCalled();
    await press(BRING);
    expect(fx.read.mock.calls).toEqual([["sessions"]]);
    expect(fx.look).not.toHaveBeenCalled();
  });
  it("is not there with the switch off, without another place, or for someone who can only look", async () => {
    const offered = async () => { await session(); await settle(); await press("More"); const is = !!button(BRING); await act(() => render(null, root)); return is; };
    fx.settings = {};
    expect(await offered()).toBe(false);
    expect(fx.count).not.toHaveBeenCalled();
    fx.settings = { labsCarry: true }; fx.count.mockResolvedValue(0);
    expect(await offered()).toBe(false);
    fx.count.mockResolvedValue(2); fx.viewOnly = true;
    expect(await offered()).toBe(false);
  });
});

describe("the sessions", () => {
  it("says it is reading, then lists them by place, the most recent first", async () => {
    let answer: (a: PlacesAnswer) => void = () => {};
    fx.read.mockReturnValue(new Promise((r) => { answer = r; }));
    await open();
    expect(sheet()?.getAttribute("role")).toBe("dialog");
    expect(sheet()?.querySelector("h2")?.textContent).toBe("Bring cards from another project");
    expect(said()).toBe("Reading the sessions in your other projects…");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Bring cards from another project");
    answer(PLACES);
    await settle();
    expect(sheet()?.querySelector("h3")?.textContent).toBe("Website refresh");
    expect(titles()).toEqual(["Launch retro", "Home page ideas"]);
    expect(said()).toBe("2 sessions to choose from");
    expect(sheet()?.textContent).not.toContain("Join");
    expect(sheet()?.querySelector("input")).toBeNull();
  });
  it("leaves out another organisation's, with one line that says so", async () => {
    fx.read.mockResolvedValue({ ok: true, places: [place(), beta] });
    await open();
    expect(sheet()?.textContent).not.toContain("Their plans");
    expect(sheet()?.textContent).toContain("Cards of another organisation stay there.");
  });
  it("says when there is none, when it could not be read, and when it is hidden", async () => {
    fx.read.mockResolvedValue({ ok: true, places: [place({ entries: [] })] });
    await open();
    expect(said()).toBe("No sessions to bring cards from yet.");
    await press("Close");
    fx.read.mockResolvedValue({ ok: false, reason: "failed" });
    await press("More"); await press(BRING);
    expect(said()).toBe("Your other projects could not be read.");
    fx.read.mockResolvedValue({ ok: false, reason: "hidden" });
    await press("Try again");
    expect(said()).toBe("Not shown while you are presenting or someone is beside you.");
    fx.read.mockResolvedValue(PLACES);
    await press("Try again");
    expect(titles()).toHaveLength(2);
  });
  it("shows four a place, a search from nine on, and runs from the keyboard", async () => {
    fx.read.mockResolvedValue({ ok: true, places: [place({ entries: Array.from({ length: 9 }, (_, i) => listed(`p${i}`, `Plan ${i}`, { at: NOW - (30 + i) * HOUR })) })] });
    await open();
    expect(titles()).toEqual(["Plan 0", "Plan 1", "Plan 2", "Plan 3"]);
    await key("ArrowDown"); await key("ArrowDown");
    expect(document.activeElement?.textContent).toContain("Plan 1");
    await key("End");
    expect(name(document.activeElement as HTMLElement)).toBe("Show 5 more in Website refresh");
    await key("Home"); await key("ArrowUp");
    expect(document.activeElement?.tagName).toBe("INPUT");
    await type("plan 7");
    expect(titles()).toEqual(["Plan 7"]);
    await choose("Plan 7");
    expect(fx.look.mock.calls).toEqual([[WEB, "s.p7"]]);
    // Back: the search as it was, and the keyboard on the row.
    await press("Back");
    expect(titles()).toEqual(["Plan 7"]);
    expect(document.activeElement?.textContent).toContain("Plan 7");
    await type("zzz");
    expect(said()).toBe("None of these match.");
  });
});

describe("the cards", () => {
  it("shows them by lane, none ticked, and says where they come from and who will see them", async () => {
    await open();
    await choose();
    expect(sheet()?.querySelector("h2")?.textContent).toBe("Cards from “Home page ideas”");
    // The keyboard starts on the first card, not on the sheet around it.
    expect(document.activeElement?.closest("li")?.textContent).toContain("Bigger search box");
    expect(sheet()?.textContent).toContain("From Website refresh. Everyone in Launch plan will see what you add.");
    expect([...(sheet()?.querySelectorAll("h3") ?? [])].map((h) => h.textContent)).toEqual(["Ideas", "Decided"]);
    expect(texts()).toEqual(["Bigger search box", "One clear button", "Fewer menus"]);
    expect(said()).toBe("0 of 3 cards ticked");
    expect(button("Add cards")?.disabled).toBe(true);
    await press("Tick all in Ideas");
    expect(said()).toBe("2 of 3 cards ticked");
    expect(button("Add 2 cards")?.disabled).toBe(false);
    await press("Untick all in Ideas");
    expect(button("Add cards")?.disabled).toBe(true);
  });
  it("shows nothing private: no names, votes, rules, and nothing face down or hidden", async () => {
    fx.look.mockResolvedValue({ ok: true, entries: [
      card("a", "Bigger search box"), { id: voteId("a", "u_x"), value: { t: "vote", card: "a", by: { id: "u_x", name: "Voter Vee" }, at: 1, n: 3 } }, { id: "rules", value: { t: "rules", votes: 3, hidden: true, by: BEN, at: 1 } },
      { id: "round", value: { t: "round", starts: NOW - HOUR / 2, ends: Date.now() + HOUR / 3, by: BEN, at: 1 } }, card("d", "Face down secret", { at: NOW - 1000 }), card("e", "Hidden secret"), { id: "cc:e", value: { t: "calmc", card: "e", by: BEN, at: 1 } },
      { id: "r:a:u_x:love", value: { t: "react", card: "a", kind: "love", by: BEN, at: 1 } },
    ] });
    await open();
    await choose();
    expect(texts()).toEqual(["Bigger search box"]);
    expect(sheet()?.outerHTML).not.toMatch(/secret|Ben|Voter|vote|Love/i);
  });
  it("says when the session is gone, could not be read, or has no cards, and Escape goes one step back, then closes", async () => {
    fx.look.mockResolvedValue({ ok: false, reason: "gone" });
    await open();
    await choose();
    expect(said()).toBe("This session cannot be opened now.");
    expect(button("Add cards")).toBeUndefined();
    await key("Escape");
    expect(titles()).toHaveLength(2);
    fx.look.mockResolvedValue({ ok: false, reason: "failed" });
    await choose();
    expect(said()).toBe("The cards could not be read.");
    fx.look.mockResolvedValue({ ok: true, entries: [] });
    await press("Try again");
    expect(said()).toBe("This session has no cards to bring.");
    await key("Escape"); await key("Escape");
    expect(sheet()).toBeNull();
  });
  it("offers a search from thirteen cards on, and says when more than sixty are ticked", async () => {
    fx.look.mockResolvedValue({ ok: true, entries: Array.from({ length: 62 }, (_, i) => card(`n${i}`, `Note ${i}`, { at: NOW - HOUR + i })) });
    await open();
    await choose();
    await press("Tick all in Ideas");
    expect(sheet()?.querySelector('[role="alert"]')?.textContent).toBe("Bring at most 60 cards at a time. Untick 2 to go on.");
    expect(button("Add 62 cards")?.disabled).toBe(true);
    await type("note 61");
    expect(texts()).toEqual(["Note 61"]);
    expect(said()).toBe("62 of 62 cards ticked");
  });
  it("empties at once when someone else may be looking, and a late answer does not bring it back", async () => {
    let late: (a: LookAnswer) => void = () => {};
    await open();
    fx.look.mockReturnValue(new Promise((r) => { late = r; }));
    await choose();
    await act(async () => { for (const fn of [...fx.commands]) fn({ name: "places.hide" }); });
    late(THERE);
    await settle();
    expect(said()).toBe("Not shown while you are presenting or someone is beside you.");
    expect(sheet()?.textContent).not.toMatch(/Home page|search box|Website/);
    expect(sheet()?.contains(document.activeElement)).toBe(true);
  });
});

describe("adding", () => {
  it("puts the ticked cards here in one step as the person's own, with the keyboard on the first, and Undo takes off exactly those", async () => {
    await open();
    await choose();
    await tick(0); await tick(2);
    await press("Add 2 cards");
    expect(sheet()).toBeNull();
    await until(() => expect(root.querySelector(".creative-undo")?.textContent).toContain("2 cards added"));
    expect(board().map((c) => [c.text, c.lane, c.label, c.by?.name])).toEqual([["Already here", "ideas", undefined, "Ben Okafor"], ["Bigger search box", "ideas", "idea", "Ana"], ["Fewer menus", "decided", undefined, "Ana"]]);
    await until(() => expect(document.activeElement?.textContent).toContain("Bigger search box"));
    expect(document.activeElement?.hasAttribute("data-card")).toBe(true);
    await press("Undo");
    await until(() => expect(board().map((c) => c.text)).toEqual(["Already here"]));
  });
  it("says where cards go whose lane is not here", async () => {
    await open("meeting");
    await choose();
    await tick(0);
    expect(sheet()?.textContent).toContain("Cards whose lane is not here go to Agenda.");
    await press("Add 1 card");
    await until(() => expect(board().map((c) => c.lane)).toEqual(["ideas", "agenda"]));
  });
  it("adds without a name while the session's names are off", async () => {
    fx.room = sharedRoom([card("q", "Already here"), { id: "names", value: { t: "names", off: true, by: BEN, at: 1 } }]);
    await open();
    await choose();
    await tick(1);
    await press("Add 1 card");
    await until(() => expect(board()).toHaveLength(2));
    expect(board()[1]).toMatchObject({ text: "One clear button", anon: true });
    expect(board()[1]?.by).toBeUndefined();
  });
  it("does not add to a lane the host locked", async () => {
    fx.room = sharedRoom([card("q", "Already here"), { id: "calm", value: { t: "calm", paused: false, lanes: ["decided"], join: "anyone", allowed: [], by: BEN, at: 1 } }]);
    await open();
    await choose();
    await tick(2);
    expect(sheet()?.querySelector('[role="alert"]')?.textContent).toBe("Decided is locked here for now, so no cards can go there.");
    expect(button("Add 1 card")?.disabled).toBe(true);
  });
  it("says so when they could not be added, and offers no Undo", async () => {
    await open();
    await choose();
    await tick(0);
    (fx.room as Shared).gate.fail = new Error("No connection.");
    await press("Add 1 card");
    await until(() => expect(root.querySelector(".creative-notice")?.textContent).toContain("The cards could not be added"));
    expect(root.querySelector(".creative-undo")).toBeNull();
    expect(board()).toHaveLength(1);
  });
});
