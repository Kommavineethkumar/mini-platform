// @vitest-environment happy-dom
// Cards selected in one session, copied to another one and taken back again.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copiesOf, COPY_TO_MAX, copyTargets } from "../src/copyCards";
import { boardOf, validItem, voteId, type Card, type Entry, type Item, type SessionInfo } from "../src/model";
import { COPY_TO } from "../src/PickedBar";
import { sharedRoom } from "./support/sharedRoom";

type Shared = ReturnType<typeof sharedRoom>;
const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), opened: [] as [string, unknown][], me: { id: "u_ana", name: "Ana" }, viewOnly: new Set<string>(), open: vi.fn<(session: string) => void>() }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "workspace", key: "k", label: { workspace: "Team" } }), onScope: () => () => {},
      room: async (name: string, o: { presenceMs?: number }) => {
        fx.opened.push([name, o.presenceMs]);
        const r = fx.rooms.get(name) as Shared | undefined;
        if (!r) throw new Error("This room cannot be opened.");
        return r.as(fx.me, fx.viewOnly.has(name));
      },
    },
    settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
  },
}));
const { Session } = await import("../src/Session");

const ANA = { id: "u_ana", name: "Ana" }, BEN = { id: "u_ben", name: "Ben" }, NOW = Date.now(), DAY = 86_400_000;
const row = (id: string, o: Partial<SessionInfo> = {}) => ({ id, value: { title: `Session ${id}`, kind: "meeting" as const, by: ANA, at: NOW - DAY, ...o } });
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "actions", by: BEN, at: NOW + Number(id.charCodeAt(0)), ...o } });
const cardsIn = (r: Shared) => r.ids().map((i) => r.value(i) as Card);

let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); fx.rooms.clear(); fx.opened = []; fx.viewOnly.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });
const until = (check: () => void) => vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); check(); });
const press = (name: string) => act(async () => { const b = [...document.querySelectorAll<HTMLElement>("button")].find((e) => (e.querySelector(".t")?.firstChild?.textContent ?? e.getAttribute("aria-label") ?? "").trim() === name || (e.textContent ?? "").trim() === name); if (!b) throw new Error(`No ${name}`); b.click(); });
const pick = (id: string) => act(async () => { const c = root.querySelector<HTMLElement>(`[data-card="${id}"]`); c?.focus(); c?.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true })); });
const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.querySelector(".t")?.firstChild?.textContent ?? "");

async function open(sessions = [row("here"), row("there"), row("ideas", { kind: "brainstorm", at: NOW - 2 * DAY })]) {
  const here = sharedRoom([card("a", { label: "risk" }), card("b", { lane: "notes" }), card("c"), { id: voteId("a", "u_ben"), value: { t: "vote", card: "a", by: BEN, at: NOW } }]);
  const there = sharedRoom(), ideas = sharedRoom();
  fx.rooms.set("s.here", here).set("s.there", there).set("s.ideas", ideas);
  await act(async () => { render(<Session opening={{ session: "here", title: "Session here", kind: "meeting" }} onBack={() => {}} sessions={sessions} onOpenSession={fx.open} />, root); });
  await until(() => expect(root.querySelector('[data-card="a"]')).toBeTruthy());
  return { here, there, ideas };
}

describe("copying cards to another session", () => {
  it("writes them there with their labels and writers and without votes, and Undo takes them off", async () => {
    const { here, there } = await open();
    await pick("a");
    await pick("b");
    await press("Move to");
    await press(COPY_TO);
    expect(items().slice(1)).toEqual(["Session there", "Session ideas"]);
    expect(document.activeElement?.textContent).toBe("Back");
    await press("Session there");
    await until(() => expect(root.querySelector(".creative-undo")?.textContent).toContain("2 cards copied to Session there"));
    expect(cardsIn(there).map((c) => [c.t, c.text, c.lane, c.by?.name, c.label])).toEqual([["card", "Card b", "notes", "Ben", undefined], ["card", "Card a", "actions", "Ben", "risk"]]);
    expect(here.ids()).toHaveLength(4);
    // Nobody is shown as being in the other session.
    expect(fx.opened.filter(([n]) => n === "s.there")).toEqual([["s.there", 0]]);
    await press("Undo");
    await until(() => expect(there.ids()).toEqual([]));
  });

  it("offers to open the session they went to, beside Undo", async () => {
    await open();
    await pick("a");
    await press("Move to");
    await press(COPY_TO);
    await press("Session there");
    await until(() => expect(root.querySelector(".creative-undo")).toBeTruthy());
    expect([...root.querySelectorAll(".creative-undo button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Open Session there", "Undo", "Dismiss"]);
    await press("Open Session there");
    expect(fx.open.mock.calls).toEqual([["there"]]);
    // A step that stays here has no Open.
    await pick("b");
    await press("Delete");
    expect([...root.querySelectorAll(".creative-undo button")].map((b) => b.textContent)).not.toContain("Open");
  });

  it("puts a card in the lane people made in both, with its days on the timeline, and Undo takes both off", async () => {
    const own: Entry<Item> = { id: "lane:own-risks01", value: { t: "lane", title: "Risks", color: "", pos: 9000, gone: "", by: BEN, at: 1 } };
    const { here, there } = await open();
    await act(async () => {
      await there.write([{ op: "set", ...own }]);
      await here.write([{ op: "set", ...own }, { op: "set", id: "r", value: card("r", { lane: "own-risks01" }).value }, { op: "set", id: "when:r", value: { t: "when", card: "r", start: "2027-01-04", end: "2027-01-08", who: BEN, by: BEN, at: 1 } }]);
    });
    await until(() => expect(root.querySelector('[data-card="r"]')).toBeTruthy());
    await pick("r");
    await press("Move to");
    await press(COPY_TO);
    await press("Session there");
    await until(() => expect(root.querySelector(".creative-undo")?.textContent).toContain("1 card copied to Session there"));
    expect(there.ids().slice(1).map((i) => there.value(i))).toMatchObject([{ t: "card", text: "Card r", lane: "own-risks01" }, { t: "when", start: "2027-01-04", end: "2027-01-08", who: BEN, by: ANA }]);
    await press("Undo");
    await until(() => expect(there.ids()).toEqual([own.id]));
  });

  it("goes back to the lanes with the keyboard on the row it left", async () => {
    await open();
    await pick("a");
    await press("Move to");
    await press(COPY_TO);
    await press("Back");
    expect(items()).toEqual(["Agenda", "Notes", COPY_TO]);
    expect(document.activeElement?.textContent).toBe(COPY_TO);
  });

  it("says so when the other session can only be viewed, and is not offered where there is no other session", async () => {
    await open();
    fx.viewOnly.add("s.there");
    await pick("a");
    await press("Move to");
    await press(COPY_TO);
    await press("Session there");
    await until(() => expect(root.querySelector(".creative-notice")?.textContent).toContain("1 card could not be copied to Session there: You can only view that session."));
    await act(() => render(null, root));
    await open([row("here")]);
    await pick("a");
    await press("Move to");
    expect(items()).toEqual(["Agenda", "Notes"]);
  });
});

it("lists the sessions nearest to now, and puts a card in the first lane where its own is not there", () => {
  const rows = [row("here", { at: NOW }), row("old", { at: NOW - 9 * DAY }), row("soon", { at: NOW - 5 * DAY, starts: NOW + 1000, ends: NOW + 2000 }), ...Array.from({ length: 9 }, (_, i) => row(`n${i}`, { at: NOW - (i + 1) * 1e6 }))];
  const to = copyTargets(rows, "here", NOW).map((t) => t.session);
  expect(to).toHaveLength(COPY_TO_MAX);
  expect(to.slice(0, 3)).toEqual(["soon", "n0", "n1"]);
  const [first, second] = boardOf([card("a"), card("b", { lane: "notes" })], "meeting", "x").lanes.flatMap((l) => l.cards);
  if (!first || !second) throw new Error("No cards");
  let n = 0;
  expect(copiesOf([first, second], "brainstorm", ANA, 5, () => `i${++n}`)).toEqual([
    { id: "i1", card: { t: "card", text: "Card b", lane: "ideas", by: BEN, at: 5 } }, { id: "i2", card: { t: "card", text: "Card a", lane: "ideas", by: BEN, at: 6 } }]);
});

it("takes a card's picture, link or file along, and never puts a name on a card written while names were off", () => {
  const picture = { k: "picture", src: "data:image/png;base64,AAAA", w: 4, h: 3 } as const, link = { k: "link", url: "https://example.com/plan", host: "example.com" } as const;
  const { by: _, ...quiet } = card("d").value as Card;
  const board = boardOf([card("a", { text: "A picture", media: picture }), card("b", { media: link }), { id: "d", value: { ...quiet, anon: true } }], "meeting", "u_ana", true);
  const made = copiesOf(board.lanes.flatMap((l) => l.cards), "meeting", ANA, NOW).map((m) => m.card);
  expect(made.map((c) => c.media)).toEqual([picture, link, undefined]);
  expect(made.map((c) => [c.by?.name, c.anon])).toEqual([["Ben", undefined], ["Ben", undefined], [undefined, true]]);
  for (const c of made) expect(validItem("x", c)).toBeNull();
});

it("keeps a card's menu short in a session with many lanes: they are one step behind Move to", async () => {
  const lanes = ["a", "b", "c", "d"].map((x, i): Entry<Item> => ({ id: `lane:own-lane0${x}`, value: { t: "lane", title: `Lane ${x}`, color: "", pos: 9000 + i, gone: "", by: BEN, at: 1 } }));
  const here = sharedRoom([card("a"), ...lanes]);
  fx.rooms.set("s.here", here);
  await act(async () => { render(<Session opening={{ session: "here", title: "Session here", kind: "meeting" }} onBack={() => {}} />, root); });
  await until(() => expect(root.querySelector('[data-card="a"]')).toBeTruthy());
  await act(async () => { root.querySelector('[data-card="a"]')?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })); });
  expect(items().length).toBeLessThanOrEqual(10);
  expect(items()).toContain("Delete");
  expect(items().filter((i) => i.startsWith("Move to"))).toEqual(["Move to"]);
  await press("Move to");
  expect(items()).toEqual(["Back", "Agenda", "Notes", "Lane a", "Lane b", "Lane c", "Lane d"]);
  await press("Back");
  expect(document.activeElement?.textContent).toBe("Move to");
  await press("Move to");
  await press("Lane c");
  await until(() => expect(here.value("a")).toMatchObject({ lane: "own-lane0c" }));
});
