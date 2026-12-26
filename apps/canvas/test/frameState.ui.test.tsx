// @vitest-environment happy-dom
// Where a frame stands, on a board two people have open (FrameState.tsx): said from the frame's menu, seen beside its name by everyone,
// "Changed since" after an edit, undone, listed in Comments, and told to the team. The whole Canvas over teamNet.ts's relay.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { MiniCollab } from "@mini/sdk";
import { personalCollabScope, type CollabRole } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as Record<string, unknown>, did: [] as string[], toast: vi.fn() }));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1" }; }, settings: {}, get view() { return { params: mocks.params }; },
      shared: { show: () => {}, did: (words: string) => { mocks.did.push(words); }, onOpen: () => () => {} },
      on: () => () => {}, handle, duplicate: real.makeDuplicate(handle), ui: { setTitle: () => {}, toast: mocks.toast, openView: vi.fn() }, activeInterval: () => () => {},
    },
  };
});
import { App } from "../src/App";
import { SETTLE_MS } from "../src/FrameState";
import { STATES_ROOM, type FrameStateValue } from "../src/frameStands";
import { validShape, type BoxShape } from "../src/model";
import { TEAM_LIST_ROOM } from "../src/teamBoards";
import { menuRows, moreRow, openMenu, rowLabel } from "./fixtures/boardMenus";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, {
  get: (_t, k) => (k === "measureText" ? (t: string) => ({ width: 7 * String(t).length }) : () => {}), set: () => true,
})) as unknown as typeof HTMLCanvasElement.prototype.getContext;
globalThis.ResizeObserver = class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const ASHA = { id: "usr_asha", name: "Asha" }, PRIYA = { id: "usr_priya", name: "Priya" }, F = "abc:1", INSIDE = "abc:2", OTHER = "abc:3";
const box = (over: Partial<BoxShape>): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 60, rot: 0, fill: "none", stroke: "accent", ...over }) as BoxShape;
let net: ReturnType<typeof relay>;
const opened: { close(): void }[] = [];
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const eventually = async (check: () => void) => { for (let i = 0; ; i++) { try { check(); return; } catch (e) { if (i > 80) throw e; } await tick(25); } };
const states = (board?: string) => net.room(board ? `${STATES_ROOM}.${board.split(".").at(-1)}` : STATES_ROOM);
const kept = (id = F) => { const e = states().entries.get(id); return e && !e.tomb ? (e.value as FrameStateValue) : undefined; };

/** Fills a board: a frame "Login" with a box in it, and another frame with no name. */
const fill = async (board = "canvas", device: MiniCollab = fakeCollab(teamScope("member", ASHA), net).collab) => {
  const room = await device.room(board, { validate: validShape });
  await room.batch([
    { op: "set", id: F, value: box({ kind: "frame", w: 300, h: 200, text: "Login" }) },
    { op: "set", id: INSIDE, value: box({ parent: { id: F, pos: "V" }, x: 20, y: 40, text: "Sign in" }) },
    { op: "set", id: OTHER, value: box({ kind: "frame", x: 400, w: 200, h: 200 }) },
  ] as never);
  room.close();
};
/** Someone else edits what is in the frame. */
const edit = async (text: string) => {
  const room = await fakeCollab(teamScope("member", PRIYA), net).collab.room("canvas", { validate: validShape });
  await act(async () => { await room.update(INSIDE, box({ parent: { id: F, pos: "V" }, x: 20, y: 40, text })); });
  room.close();
};
async function open(self: { id: string; name: string }, as: CollabRole | MiniCollab = "member") {
  const el = document.createElement("div");
  document.body.append(el);
  mocks.collab = typeof as === "string" ? fakeCollab(teamScope(as, self), net).collab : as;
  await act(async () => { render(<App />, el); });
  await tick(150);
  const me = {
    el, close() { render(null, el); el.remove(); },
    marks: () => [...el.querySelectorAll<HTMLButtonElement>(".state-mark")],
    words: () => me.marks().map((m) => m.textContent),
    /** The right-click menu on a point of the board; the view starts at world (-40, -40). */
    async menu(x: number, y: number) {
      await act(async () => { el.querySelector("canvas")?.dispatchEvent(new MouseEvent("contextmenu", { clientX: x + 40, clientY: y + 40, bubbles: true, cancelable: true })); });
      await tick();
      const fold = menuRows("Selected shapes").find((b) => rowLabel(b) === "More…");
      if (fold) await act(async () => { fold.click(); });
      return menuRows("Selected shapes").map(rowLabel);
    },
    async say(words: string, x = 250, y = 190) {
      await me.menu(x, y);
      for (const label of ["Where this frame stands…", words]) await row("Selected shapes", label);
    },
    /** A press on the mark, then on a row of its menu. */
    async pill(words: string) { await press(me.marks()[0]); await row("Where “Login” stands", words); },
    list: () => el.querySelector<HTMLElement>(".state-list"),
    button: (words: string) => [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === words),
  };
  opened.push(me);
  return me;
}
const press = async (b: HTMLElement | undefined | null) => { if (!b) throw new Error("nothing to press"); await act(async () => { b.click(); }); await tick(); };
const row = async (menu: string, label: string) => {
  const b = menuRows(menu).find((r) => rowLabel(r) === label);
  if (!b) throw new Error(`no "${label}" in ${menuRows(menu).map(rowLabel).join(", ")}`);
  await press(b);
};

beforeEach(async () => { net = relay(); mocks.did.length = 0; mocks.params = {}; mocks.toast.mockReset(); await fill(); });
afterEach(() => { for (const p of opened.splice(0)) p.close(); });

it("is said from the frame's menu, and seen beside its name by everyone who has the board open", async () => {
  const asha = await open(ASHA), priya = await open(PRIYA);
  // Nothing of it shows on a board where nobody has used it.
  expect([asha.marks(), asha.list()]).toEqual([[], null]);
  expect(await moreRow("Where frames stand", asha.el)).toBeNull();
  // Not on a shape that is no frame.
  expect(await asha.menu(60, 60)).not.toContain("Where this frame stands…");
  // The rows that take the menu's place say what is chosen with them.
  await asha.menu(250, 190);
  await row("Selected shapes", "Where this frame stands…");
  expect(openMenu("Selected shapes")?.querySelector(".sec")?.textContent).toBe("Where this frame stands");
  expect([...(openMenu("Selected shapes")?.querySelectorAll('[role="group"][aria-label="Where this frame stands"] [role="menuitem"]') ?? [])].map(rowLabel)).toEqual(["Working on it", "Ready to look at", "Agreed"]);
  await row("Selected shapes", "Ready to look at");
  await eventually(() => expect(priya.words()).toEqual(["Ready to look at"]));
  expect(asha.words()).toEqual(["Ready to look at"]);
  expect(priya.marks()[0]?.title).toBe("Ready to look at. Asha, just now.");
  expect(asha.marks()[0]?.title).toBe("Ready to look at. You, just now.");
  expect(priya.marks()[0]?.getAttribute("aria-label")).toBe("Login: Ready to look at. Asha, just now. Change it");
  // Kept in a room of its own: the frame is as it was, for a Canvas that knows nothing of it.
  expect(net.entries.get(F)?.value).toEqual(box({ kind: "frame", w: 300, h: 200, text: "Login" }));
  expect(mocks.did).toEqual(["said “Login” is ready to look at"]);

  await priya.pill("Agreed");
  await eventually(() => expect(asha.words()).toEqual(["Agreed"]));
  expect(asha.marks()[0]?.title).toBe("Agreed. Priya, just now.");
  expect(mocks.did.at(-1)).toBe("marked “Login” as agreed");
  await asha.pill("Working on it");
  await eventually(() => expect(priya.words()).toEqual(["Working on it"]));
  expect(mocks.did).toHaveLength(2);
  await priya.pill("Remove this mark");
  await eventually(() => expect(asha.marks()).toEqual([]));
  expect(kept()).toBeUndefined();
});

it("says so when the frame was edited after it was agreed, and anyone may agree again", async () => {
  const asha = await open(ASHA), priya = await open(PRIYA);
  await asha.say("Agreed");
  await eventually(() => expect(priya.words()).toEqual(["Agreed"]));
  await edit("Log in");
  // Not in the middle of an edit: a moment after it.
  expect(priya.words()).toEqual(["Agreed"]);
  await tick(SETTLE_MS + 100);
  expect([asha.words(), priya.words()]).toEqual([["Changed since agreed"], ["Changed since agreed"]]);
  expect(priya.marks()[0]?.title).toBe("Agreed. Asha, just now. Changed since then.");
  // Put back as it was, it is as it was agreed.
  await edit("Sign in");
  await eventually(() => expect(priya.words()).toEqual(["Agreed"]));
  await edit("Log in");
  await tick(SETTLE_MS + 100);
  await priya.pill("Still agreed");
  await eventually(() => expect(asha.words()).toEqual(["Agreed"]));
  expect(kept()?.by).toEqual(PRIYA);
  // Someone who opens the board later is told at once.
  await edit("Go");
  const late = await open({ id: "usr_ben", name: "Ben" });
  await eventually(() => expect(late.words()).toEqual(["Changed since agreed"]));
});

it("cannot be changed by someone who may only view the board", async () => {
  await (await open(ASHA)).say("Agreed");
  const vic = await open({ id: "usr_vic", name: "Vic" }, "viewer");
  await eventually(() => expect(vic.words()).toEqual(["Agreed"]));
  expect(await vic.menu(250, 190)).not.toContain("Where this frame stands…");
  const mark = vic.marks()[0];
  expect(mark?.hasAttribute("aria-haspopup")).toBe(false);
  // The press opens the list, and nothing there changes it either.
  await press(mark);
  await eventually(() => expect(vic.list()?.textContent).toContain("Login"));
  expect(vic.list()?.textContent).toContain("Asha, just now");
  expect(states().log).toHaveLength(1);
});

it("leaves out what it cannot read, and marks nothing for a frame that is gone", async () => {
  const good = { kind: "frame-state", state: "working", by: PRIYA, at: 5 };
  for (const [id, value] of [[F, { ...good, state: "shipped" }], [OTHER, good], ["abc:9", good], [INSIDE, good]] as const) states().entries.set(id, { value, seq: 1, by: PRIYA.id });
  const asha = await open(ASHA);
  await eventually(() => expect(asha.marks().map((m) => m.getAttribute("aria-label"))).toEqual([expect.stringContaining("Frame 2: Working on it.")]));
});

it("takes back what was said with Undo, and not what someone else said since", async () => {
  const asha = await open(ASHA), priya = await open(PRIYA);
  await asha.say("Ready to look at");
  await asha.pill("Agreed");
  await press(asha.button("Undo"));
  await eventually(() => expect(priya.words()).toEqual(["Ready to look at"]));
  await asha.pill("Agreed");
  await eventually(() => expect(priya.words()).toEqual(["Agreed"]));
  await priya.pill("Working on it");
  await eventually(() => expect(asha.words()).toEqual(["Working on it"]));
  await press(asha.button("Undo"));
  await tick(60);
  expect(priya.words()).toEqual(["Working on it"]);
  expect(asha.el.textContent).toContain("Someone changed this frame’s mark since, so it was left as it is.");
});

it("tells the team only what is saved, and keeps what someone else said at the same moment", async () => {
  const asha = await open(ASHA), priya = await open(PRIYA);
  states().pause();
  await asha.say("Agreed");
  expect(mocks.did).toEqual([]);
  await priya.say("Ready to look at");
  states().resume();
  await eventually(() => expect(priya.words()).toEqual(["Agreed"]));
  await tick(60);
  expect(mocks.did).toEqual(["marked “Login” as agreed"]);
  expect(priya.el.textContent).toContain("Someone changed this frame’s mark at the same moment.");
  expect(asha.words()).toEqual(["Agreed"]);
});

it("lists every frame by where it stands, and one press goes there", async () => {
  const asha = await open(ASHA);
  await asha.say("Agreed");
  await asha.say("Ready to look at", 550, 150);
  await press(await moreRow("Where frames stand", asha.el));
  await eventually(() => expect(asha.list()).not.toBeNull());
  const list = asha.list() as HTMLElement;
  // The keyboard goes with it.
  expect(list.contains(document.activeElement)).toBe(true);
  expect([...list.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Ready to look at", "Agreed"]);
  expect([...list.querySelectorAll(".state-name")].map((h) => h.textContent)).toEqual(["Frame 2", "Login"]);
  await press(list.querySelectorAll<HTMLButtonElement>("li button")[0]);
  // The list is still there for the next one.
  expect(asha.list()?.querySelectorAll("li")).toHaveLength(2);
  // From a mark's own menu too, which is closed behind it.
  await press(asha.button("Where frames stand"));
  expect(asha.list()?.querySelectorAll("li")).toHaveLength(0);
  await asha.pill("Where frames stand");
  await eventually(() => expect(asha.list()?.querySelectorAll("li")).toHaveLength(2));
  expect(menuRows("Where “Login” stands")).toEqual([]);
  expect(asha.list()?.contains(document.activeElement)).toBe(true);
});

it("keeps another team board's marks apart from the first one's", async () => {
  const LAUNCH = "canvas.team.launch1";
  await fill(LAUNCH);
  net.room(TEAM_LIST_ROOM).entries.set(LAUNCH, { value: { title: "Launch", by: ASHA, at: 5 }, seq: 1, by: ASHA.id });
  await (await open(ASHA)).say("Agreed");
  mocks.params = { board: LAUNCH };
  const priya = await open(PRIYA);
  await tick(300);
  expect(priya.marks()).toEqual([]);
  await priya.say("Working on it");
  await eventually(() => expect(priya.words()).toEqual(["Working on it"]));
  expect(kept()?.state).toBe("agreed");
});

it("works on a person's own board too, and not on a board that is only on this device", async () => {
  const device = fakeCollab(personalCollabScope("local:ws_1", { workspace: "My space" }), net);
  for (const name of ["canvas", "canvas.copy.mine"]) await fill(name, device.collab);
  const asha = await open(ASHA, device.collab);
  await asha.say("Working on it");
  await eventually(() => expect(asha.words()).toEqual(["Working on it"]));
  expect(asha.marks()[0]?.title).toBe("Working on it. You, just now.");
  await asha.pill("Agreed");
  await eventually(() => expect(asha.words()).toEqual(["Agreed"]));
  mocks.params = { board: "canvas.copy.mine" };
  const copy = await open(ASHA, device.collab);
  const rows = await copy.menu(250, 190);
  expect(rows).toContain("Bring forward");
  expect(rows).not.toContain("Where this frame stands…");
  expect(copy.marks()).toEqual([]);
});
