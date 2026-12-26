// @vitest-environment happy-dom
// Edit together (Labs, `labsTogether`) through the app: this Editor is Ada's, and Ben is a second person in the same shared spaces who
// runs the same engine over a text of his own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { ChangeSet, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { capture } from "../src/comments/anchor";
import { type Copy, copyAt, onScreen, typed } from "../src/together/copy";
import { Engine, firstRows, textNow } from "../src/together/engine";
import { HEAD, liveId, placeId, roomOf } from "../src/together/model";
import { type Room, RoomPort } from "../src/together/session";
import { Team, TeamRoom } from "./fakeTogether";

const mocks = vi.hoisted(() => ({
  write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), toast: vi.fn(), toastError: vi.fn(), watch: vi.fn(), invoke: vi.fn(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), context: { workspace: "ws-a" }, kept: new Map<string, unknown>(),
  collab: undefined as unknown, shown: [] as unknown[], openers: new Set<(key: string) => unknown>(), did: vi.fn(), gone: vi.fn(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: mocks.context, handle: () => () => {}, view: {}, cap: mocks.invoke, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError },
  kv: { get: async (k: string) => mocks.kept.get(k) ?? null, set: async (k: string, v: unknown) => { mocks.kept.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { mocks.kept.delete(k); }, list: async (prefix = "") => [...mocks.kept.keys()].filter((k) => k.startsWith(prefix)) },
  get settings() { return mocks.settings; },
  get collab() { return mocks.collab; },
  shared: { did: mocks.did, gone: mocks.gone, show: (item: unknown) => { mocks.shown.push(item); }, onOpen: (fn: (key: string) => unknown) => { mocks.openers.add(fn); return () => { mocks.openers.delete(fn); }; } },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));

const PLAN = "alpha line one\nbeta line two\ngamma line three\n";
const ADA = { id: "u-ada", name: "Ada Park" }, BEN = { id: "u-ben", name: "Ben Ito" };
const scopeOf = (kind: string, ws = "ws-a", self = ADA) => ({ kind, key: `${kind[0]}:${ws}`, workspaceId: ws, label: { workspace: ws === "ws-a" ? "Studio North" : "Studio South" }, role: "member", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: kind === "personal" }, self });
let disk: Record<string, string>, root: HTMLDivElement, team: Team, mine: TeamRoom[], scope: ReturnType<typeof scopeOf>, onScope: Set<(s: unknown) => void>, readOnly: boolean, bens: Ben[];

/** Ben's Editor, without a window: a text, and the engine that keeps it in step. */
class Ben {
  room: TeamRoom;
  copy: Copy;
  engine: Engine;
  constructor(id: string, readonly host = false) {
    this.room = new TeamRoom(team, scopeOf("workspace", "ws-a", BEN), roomOf(id));
    const port = new RoomPort(this.room as unknown as Room), found = textNow(port);
    if (!found) throw new Error("nothing to join");
    this.copy = copyAt(found.base, found.v);
    this.engine = new Engine(port, { copy: () => this.copy, put: (c) => { this.copy = c; }, holding: () => false }, { now: () => Date.now(), after: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); } }, "benbenbenb", found.seen);
    this.room.subscribe("change", () => this.engine.wake());
    this.at(0);
    bens.push(this);
  }
  get text(): string { return onScreen(this.copy).toString(); }
  at(anchor: number, head = anchor): void { this.room.setPresence({ cursor: { anchor, head }, live: { c: "benbenbenb", v: this.copy.v, ...(this.host ? { h: 1 } : {}) } }); }
  type(from: number, insert: string, to = from): void { this.copy = typed(this.copy, ChangeSet.of({ from, to, insert }, onScreen(this.copy).length)); this.engine.wake(); }
  go(): void { this.engine.stop(); this.room.close(); }
}
/** Ben is editing a file of his with the team. */
function benShares(id = "benstext01", name = "cart.js", text = PLAN): { ben: Ben; lobby: TeamRoom } {
  const key = "w:ws-a", space = team.space(`${key}|${roomOf(id)}`);
  for (const r of firstRows(text) ?? []) space.set(r.id, { id: r.id, value: r.value, seq: ++team.seq, by: BEN.id, at: 1 });
  team.space(`${key}|together`).set(liveId(id), { id: liveId(id), value: { t: "file", name, by: BEN, at: 5 }, seq: ++team.seq, by: BEN.id, at: 1 });
  const lobby = new TeamRoom(team, scopeOf("workspace", "ws-a", BEN), "together");
  lobby.setPresence({ live: { h: [id] } });
  team.tell("change");
  return { ben: new Ben(id, true), lobby };
}

const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); }); };
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => { setTimeout(r, ms); }); }); };
const until = (fn: () => void, timeout = 4_000) => vi.waitFor(async () => { await settle(5); fn(); }, { timeout });
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); await settle(20); };
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const button = (label: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLButtonElement>("button")].find((b) => text(b) === label || b.getAttribute("aria-label") === label);
const press = async (el: Element | null | undefined, what = "it") => { if (!el) throw new Error(`nothing to press for ${what}`); await act(async () => { (el as HTMLElement).click(); }); await settle(20); };
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await until(() => expect(row()).not.toBeNull());
  await press(row());
  await until(() => expect(root.querySelector(`.tabs .tab[data-on="true"][title="${name}"]`)).not.toBeNull());
  await settle(20);
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); const v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor is mounted"); return v; };
const doc = () => editor().state.doc.toString();
const type = async (from: number, insert: string, to = from) => { await act(async () => { editor().dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, userEvent: "input.type" }); }); };
const bar = () => root.querySelector<HTMLElement>(".ed-tg-bar");
const more = async () => { await press(root.querySelector('[aria-label="More"]')); return [...document.querySelectorAll('[role="menuitem"]')]; };
const row = async () => { const r = (await more()).map((x) => text(x.querySelector(".t"))).filter((t) => /ogether|^Join/.test(t)); await press(root.querySelector('[aria-label="More"]')); return r; };
const pick = async (words: string) => { const it = (await more()).find((r) => text(r.querySelector(".t")).startsWith(words)); await press(it, words); };
const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
const spaceOf = () => { const name = team.names().find((n) => n.includes("|together.")); if (!name) throw new Error("no text is shared"); return name.split("|together.")[1] ?? ""; };
const start = async (name = "plan.txt") => { await open(name); await pick("Edit together"); await press(button("Start"), "Start"); await until(() => expect(bar()).not.toBeNull()); return new Ben(spaceOf()); };

beforeEach(() => {
  // happy-dom reports a selection change in the middle of a CodeMirror update, which a focused editor refuses.
  vi.spyOn(EditorView.prototype, "focus").mockImplementation(() => {});
  localStorage.clear();
  disk = { "plan.txt": PLAN, "other.txt": "first of other\n", ".env": "KEY=abc\n" };
  team = new Team(); mine = []; bens = []; onScope = new Set(); readOnly = false;
  scope = scopeOf("workspace");
  mocks.shown.length = 0; mocks.did.mockClear(); mocks.openers.clear(); mocks.heard.clear(); mocks.toast.mockClear(); mocks.toastError.mockClear(); mocks.kept.clear(); mocks.context.workspace = "ws-a"; mocks.invoke.mockReset(); mocks.write.mockReset();
  mocks.settings = { labsTogether: true };
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  const rel = (p: string) => p.replace(/^.*\//, "");
  mocks.stat.mockImplementation(async (p: string) => { if (!(rel(p) in disk)) throw Object.assign(new Error("not found"), { code: "not_found" }); return { kind: "file", size: 1, mtime: 1 }; });
  mocks.read.mockImplementation(async (p: string) => disk[rel(p)]);
  mocks.write.mockImplementation(async (p: string, t: string) => { disk[rel(p)] = t; });
  mocks.collab = {
    scope: () => scope, onScope: (fn: (s: unknown) => void) => { onScope.add(fn); return () => { onScope.delete(fn); }; },
    room: vi.fn(async (name: string) => { const r = new TeamRoom(team, scope, name); r.readOnly = readOnly; mine.push(r); return r; }),
  };
});
afterEach(async () => { vi.restoreAllMocks(); for (const b of bens) b.go(); act(() => render(null, root)); root.remove(); });

describe("where there is nobody to edit with", () => {
  it.each([["the switch is off", () => { mocks.settings = {}; }], ["the workspace is personal", () => { scope = scopeOf("personal"); }], ["Mini has no shared spaces", () => { mocks.collab = undefined; }]])("shows nothing and opens nothing when %s", async (_why, set) => {
    set();
    await mount(); await open("plan.txt");
    expect(await row()).toEqual([]);
    expect(bar()).toBeNull();
    expect(team.opened).toEqual([]);
  });
});

describe("starting", () => {
  it("says what is sent, sends nothing before, and then all of the text", async () => {
    await mount(); await open("plan.txt");
    expect(await row()).toEqual(["Edit together…"]);
    await pick("Edit together");
    expect(text(dialog())).toContain("Edit plan.txt together?");
    expect(text(dialog())).toContain("Everyone in Studio North can then open plan.txt and type in it with you.");
    expect(text(dialog())).toContain("all of its text as it is now, and every change until you stop. Only you save the file.");
    expect(team.names()).toEqual([]);
    await press(button("Cancel"));
    expect(dialog()).toBeNull();
    expect(team.names()).toEqual([]);
    const ben = await start();
    expect(ben.text).toBe(PLAN);
    expect(JSON.stringify([...team.space("w:ws-a|together").values()])).not.toContain("/");
    await until(() => expect(text(bar())).toContain("Editing together. Ben Ito is here."));
    expect(await row()).toEqual([]);
    await until(() => expect(mocks.shown.at(-1)).toMatchObject({ key: `live:${spaceOf()}`, title: "plan.txt, together" }));
    await until(() => expect(mocks.did.mock.calls).toEqual([["opened it for typing together"]]));
  });
  it("is not offered for a file that holds keys, a draft, or a text that is too large", async () => {
    disk["big.txt"] = "x".repeat(300_000);
    await mount();
    await open(".env"); expect(await row()).toEqual([]);
    await open("big.txt"); expect(await row()).toEqual([]);
    await open("plan.txt"); expect(await row()).toEqual(["Edit together…"]);
  });
  it("is not offered to someone who may only look", async () => {
    readOnly = true;
    await mount(); await open("plan.txt");
    expect(await row()).toEqual([]);
  });
  it("warns about lines that look like a password", async () => {
    disk["plan.txt"] = "hello\npassword = hunter2hunter2\n";
    await mount(); await open("plan.txt"); await pick("Edit together");
    expect(text(dialog()?.querySelector('[role="alert"]'))).toBe("Line 2 may hold a password or a key. Teammates would see it.");
  });
  it("leaves nothing behind when it fails", async () => {
    await mount(); await open("plan.txt"); await pick("Edit together");
    const room = TeamRoom.prototype.batch;
    TeamRoom.prototype.batch = async () => { throw Object.assign(new Error("x"), { collabCode: "collab_offline" }); };
    try { await press(button("Start")); await until(() => expect(text(dialog())).toContain("That did not work, and nobody can open the file.")); } finally { TeamRoom.prototype.batch = room; }
    expect(bar()).toBeNull();
    await press(button("Cancel"));
    await until(() => expect(team.names()).toEqual([]));
  });
});

describe("one's own file", () => {
  it("takes both people's typing, and Undo takes back only one's own", async () => {
    await mount(); const ben = await start();
    await type(0, "Ada ");
    ben.type(PLAN.length, "from Ben\n");
    const both = `Ada ${PLAN}from Ben\n`;
    await until(() => { expect(doc()).toBe(both); expect(ben.text).toBe(both); });
    await act(async () => { undo(editor()); });
    await until(() => expect(ben.text).toBe(`${PLAN}from Ben\n`));
    expect(doc()).toBe(ben.text);
  });
  it("is saved by its owner as always, with what the others typed, and counts as edited until then", async () => {
    await mount(); const ben = await start();
    ben.type(0, "Ben ");
    await until(() => expect(doc()).toBe(`Ben ${PLAN}`));
    await until(() => expect(root.querySelector('.tab[data-on="true"] .dirty')).not.toBeNull());
    expect(disk["plan.txt"]).toBe(PLAN);
    await act(async () => { editor().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "s", code: "KeyS", ctrlKey: true, bubbles: true, cancelable: true })); });
    await until(() => expect(disk["plan.txt"]).toBe(`Ben ${PLAN}`));
  });
  it("passes on a file that changed on disk as one more edit, the lines that differ only", async () => {
    await mount(); const ben = await start(), space = team.space(`w:ws-a|${roomOf(spaceOf())}`);
    disk["plan.txt"] = PLAN.replace("beta line two", "beta line 2");
    mocks.stat.mockImplementation(async () => ({ kind: "file", size: 1, mtime: 99 }));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await until(() => expect(ben.text).toBe(disk["plan.txt"]));
    expect(doc()).toBe(ben.text);
    expect(JSON.stringify(space.get(placeId(0))?.value).length).toBeLessThan(120);
    expect(root.querySelector('.tab[data-on="true"] .dirty')).toBeNull();
  });
  it("goes on while another tab is in front", async () => {
    await mount(); const ben = await start();
    await open("other.txt");
    expect(bar()).toBeNull();
    ben.type(0, "Ben ");
    await until(() => expect(root.querySelector('.tab[data-tab="plan.txt"] .dirty')).not.toBeNull());
    expect(doc()).toBe("first of other\n");
    await press(root.querySelector('.tab[data-tab="plan.txt"] .name'));
    expect(doc()).toBe(`Ben ${PLAN}`);
    expect(bar()).not.toBeNull();
  });
  it("shows where the others are, by shape and name, and goes there", async () => {
    await mount(); const ben = await start();
    await act(async () => { ben.at(15, 19); });
    await until(() => expect(text(root.querySelector(".cm-peer"))).toMatch(/^\S Ben Ito$/));
    const caret = root.querySelector<HTMLElement>(".cm-peer");
    expect(caret?.closest(".cm-line")?.textContent).toContain("line two");
    expect(caret?.dataset.fresh).toBe("");
    expect(caret?.getAttribute("aria-hidden")).toBe("true");
    expect(text(root.querySelector(".cm-peer-sel"))).toBe("beta");
    await press(root.querySelector(".ed-tg-people"));
    expect(text([...document.querySelectorAll('[role="menuitem"]')].at(-1))).toContain("Line 2");
    await until(() => expect(root.querySelector<HTMLElement>(".cm-peer")?.dataset.fresh).toBeUndefined());
    ben.go();
    await until(() => expect(root.querySelector(".cm-peer")).toBeNull());
    expect(text(bar())).toContain("Nobody else is here yet");
  });
  it("stops for everyone, empties the shared space, and leaves the file alone", async () => {
    await mount(); const ben = await start();
    const { key } = mocks.shown.filter(Boolean).at(-1) as { key: string };
    mocks.gone.mockClear();
    await press(button("Stop"));
    expect(bar()).toBeNull();
    await until(() => expect(ben.engine.ended).toBe(true));
    expect(mocks.gone.mock.calls).toEqual([[key]]);
    ben.go();
    await until(() => expect(team.names()).toEqual([]));
    expect(ben.text).toBe(PLAN);
    expect(doc()).toBe(PLAN);
    await type(0, "x");
    await settle(400);
    expect(team.names()).toEqual([]);
    expect(mocks.shown.at(-1)).toBeNull();
    // Once the space is empty nothing is remembered of it either.
    await until(() => expect([...mocks.kept.keys()].filter((k) => k.includes("together"))).toEqual([]));
  });
  it("stops when its tab is closed, and says so", async () => {
    await mount(); await start();
    await press(button("Close plan.txt"));
    expect(mocks.toast).toHaveBeenCalledWith("plan.txt is closed, so editing it together has stopped");
    await until(() => expect(team.space("w:ws-a|together").size).toBe(0));
  });
  it("keeps typing while offline and sends it on the way back", async () => {
    await mount(); const ben = await start(), room = mine.find((r) => r.name.startsWith("together."));
    await act(async () => { room?.line(false); });
    expect(text(bar())).toContain("You are offline. What you type is kept here and goes out when you are back online.");
    await type(0, "offline ");
    ben.type(PLAN.length, "meanwhile\n");
    await settle(500);
    expect(ben.text).not.toContain("offline");
    await act(async () => { room?.line(true); });
    await until(() => expect(ben.text).toBe(`offline ${PLAN}meanwhile\n`));
    expect(doc()).toBe(ben.text);
  });
  it("offers to go on after Mini was closed, and the others can type again", async () => {
    await mount(); const ben = await start(), id = spaceOf();
    ben.type(0, "Ben ");
    await until(() => expect(doc()).toBe(`Ben ${PLAN}`));
    act(() => render(null, root)); root.remove(); mine.length = 0;
    expect(team.names()).toHaveLength(2);
    localStorage.clear();
    await mount();
    await until(() => expect(text(bar())).toContain("You were editing plan.txt with your team"));
    await press(button("Go on"));
    await until(() => expect(text(bar())).toContain("Editing together"));
    expect(spaceOf()).toBe(id);
    expect(doc()).toBe(`Ben ${PLAN}`);
    expect(disk["plan.txt"]).toBe(PLAN);
    await type(0, "Ada ");
    await until(() => expect(ben.text).toBe(`Ada Ben ${PLAN}`));
  });
  it("still says that it is there while Mini is out of sight", async () => {
    await mount(); await start();
    const entry = () => [...team.space("w:ws-a|together").values()][0], was = entry()?.seq;
    await say("visibility", false);
    await until(() => expect(entry()?.seq).toBeGreaterThan(was ?? 0));
    expect(JSON.stringify(entry()?.value)).toContain("plan.txt");
  });
  it("stops for everyone when the switch goes off", async () => {
    await mount(); const ben = await start(); ben.go();
    mocks.settings = {}; await say("settings", mocks.settings);
    expect(bar()).toBeNull();
    await until(() => expect(team.names()).toEqual([]));
    await until(() => expect(mine.every((r) => r.status === "closed")).toBe(true));
    await type(0, "mine ");
    expect(doc()).toBe(`mine ${PLAN}`);
  });
  it("puts nothing into the text while letters are being composed", async () => {
    await mount(); const ben = await start(), v = editor();
    const composing = vi.spyOn(v, "composing", "get").mockReturnValue(true);
    ben.type(0, "Ben "); ben.at(2);
    await settle(1_300);
    expect(doc()).toBe(PLAN);
    composing.mockReturnValue(false);
    await act(async () => { v.contentDOM.dispatchEvent(new Event("compositionend", { bubbles: true })); });
    await until(() => expect(doc()).toBe(`Ben ${PLAN}`));
  });
  it("says so when stopping cannot clear what the team has yet", async () => {
    await mount(); await start();
    for (const r of mine) r.readOnly = true;
    await press(button("Stop"));
    expect(mocks.toast).toHaveBeenCalledWith("You stopped here, but may no longer change what the team shares: its copy of plan.txt goes only when you can");
    expect(bar()).toBeNull();
  });
  it("can also stop it then", async () => {
    await mount(); const ben = await start(); ben.go();
    act(() => render(null, root)); root.remove();
    await mount();
    await until(() => expect(button("Go on")).toBeTruthy());
    await press(button("Stop"));
    expect(bar()).toBeNull();
    await until(() => expect(team.names()).toEqual([]));
  });
  it("leaves out a step that is none, and draws no markup from a teammate", async () => {
    await mount(); const ben = await start(), space = team.space(`w:ws-a|${roomOf(spaceOf())}`);
    space.set(placeId(0), { id: placeId(0), value: { t: "step", n: 0, c: "benbenbenb", i: 1, d: [[4_000, "x"]] }, seq: ++team.seq, by: BEN.id, at: 1 });
    ben.room.setPresence({ cursor: { anchor: -5, head: 1e9 }, live: { c: "benbenbenb", v: 0 } });
    await act(async () => { team.tell("change"); });
    await type(0, "ok ");
    await until(() => expect(ben.text).toBe(`ok ${PLAN}`));
    ben.type(0, "<img src=x onerror=alert(1)>");
    await until(() => expect(doc()).toContain("<img src=x"));
    expect(root.querySelector(".cm-content img")).toBeNull();
  });
  it("closes with the workspace it belongs to", async () => {
    await mount(); await start();
    const was = mine.slice();
    scope = scopeOf("workspace", "ws-b"); mocks.context.workspace = "ws-b";
    await say("context", { workspace: "ws-b" });
    await act(async () => { for (const fn of [...onScope]) fn(scope); });
    await settle(50);
    expect(was.every((r) => r.status === "closed")).toBe(true);
    expect(bar()).toBeNull();
    expect(team.names().every((n) => n.startsWith("w:ws-a|"))).toBe(true);
  });
  it("works beside comments on the same file", async () => {
    mocks.settings = { labsTogether: true, labsComments: true };
    team.space("w:ws-a|comments").set("t.t000000001", { id: "t.t000000001", value: { t: "thread", v: 1, path: "plan.txt", ...capture(PLAN.split("\n"), 2, 2), text: "Hello", by: BEN, at: Date.now() }, seq: ++team.seq, by: BEN.id, at: 1 });
    await mount(); const ben = await start();
    const commented = team.names().filter((n) => n.includes("comment"));
    expect(commented).toHaveLength(1);
    await act(async () => { ben.type(0, "new first line\n"); ben.at(3); });
    await until(() => expect(doc()).toBe(`new first line\n${PLAN}`));
    await until(() => { expect(root.querySelectorAll(".cm-comment").length).toBe(1); expect(root.querySelector(".cm-peer")).not.toBeNull(); });
    expect((mocks.shown.at(-1) as { key?: string } | null)?.key).toBe(`live:${spaceOf()}`);
    await press(button("Stop"));
    await until(() => expect((mocks.shown.at(-1) as { key?: string } | null)?.key).toBe("plan.txt"));
  });
});

describe("a teammate's file", () => {
  const joined = async () => { const b = benShares(); await mount(); await until(() => expect(button("Join Ben Ito in cart.js")).toBeTruthy()); await press(button("Join Ben Ito in cart.js")); await until(() => expect(bar()).not.toBeNull()); return b; };
  it("is found in an empty Editor and in More, and opens in a tab of its own", async () => {
    const { ben } = benShares();
    await mount();
    await until(() => expect(text(root.querySelector(".ed-tg-welcome"))).toContain("Ben Ito in cart.js"));
    expect(await row()).toEqual(["Join Ben Ito in cart.js"]);
    expect(team.opened.filter((o) => o.startsWith("Ada") && o.includes("together."))).toEqual([]);
    await pick("Join Ben Ito");
    await until(() => expect(text(bar())).toContain("Ben Ito's cart.js."));
    expect(doc()).toBe(PLAN);
    expect(text(root.querySelector('.tab[data-on="true"]'))).toContain("a teammate's, edited together");
    await type(0, "Ada ");
    await until(() => expect(ben.text).toBe(`Ada ${PLAN}`));
    expect(root.querySelector('.tab[data-on="true"] .dirty')).toBeNull();
    expect(text(root.querySelector(".status"))).toContain("Not in your files");
    expect(mocks.write).not.toHaveBeenCalled();
    expect(await row()).toEqual([]);
  });
  it("is saved as a copy only, under a name of one's own", async () => {
    await joined();
    await act(async () => { editor().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "s", code: "KeyS", ctrlKey: true, bubbles: true, cancelable: true })); });
    await until(() => expect(text(dialog())).toContain("Save a copy"));
    expect(dialog()?.querySelector("input")?.value).toBe("cart.js");
    mocks.invoke.mockResolvedValue({});
    await press(button("Create copy"));
    await until(() => expect(mocks.invoke).toHaveBeenCalledWith("host.fs", "create", expect.objectContaining({ content: PLAN })));
    expect(bar()).not.toBeNull();
  });
  it("asks before it is closed with words that have not gone out", async () => {
    const { ben } = await joined(), room = mine.find((r) => r.name.startsWith("together."));
    await act(async () => { room?.line(false); });
    await type(0, "offline ");
    const asked = "What you typed last reached nobody. It will be lost if you don't save a copy.";
    for (const close of [() => button("Leave"), () => button("Close cart.js")]) {
      await press(close());
      expect(text(dialog())).toContain(asked);
      await press(button("Cancel"));
      expect(doc()).toBe(`offline ${PLAN}`);
    }
    await press(button("Leave"));
    await press(button("Save a copy…", dialog() ?? document));
    await until(() => expect(dialog()?.querySelector("input")?.value).toBe("cart.js"));
    await press(button("Cancel"));
    expect(doc()).toBe(`offline ${PLAN}`);
    // Once they have gone out there is nothing to ask.
    await act(async () => { room?.line(true); });
    await until(() => expect(ben.text).toBe(`offline ${PLAN}`));
    await settle(50);
    await press(button("Leave"));
    expect(dialog()).toBeNull();
    expect(bar()).toBeNull();
  });
  const words = () => [...mocks.kept.entries()].filter(([k]) => k.includes("together.words"));
  const closeWindow = () => { act(() => render(null, root)); root.remove(); mine.length = 0; localStorage.clear(); };
  it("keeps what was typed offline when the window closes, and gives it back with the text", async () => {
    const { ben } = await joined(), room = mine.find((r) => r.name.startsWith("together."));
    await type(0, "Ada ");
    await until(() => expect(ben.text).toBe(`Ada ${PLAN}`));
    await act(async () => { room?.line(false); });
    await type(0, "offline ");
    await until(() => expect(words()).toHaveLength(1));
    closeWindow();
    const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await mount();
    await settle(1_700);
    expect(bar()).toBeNull(); // the text is still there: they come back with it
    await press(button("Join Ben Ito in cart.js"));
    await until(() => expect(text(bar())).toContain("You wrote something here before, and it did not reach your team. Your words are kept."));
    expect(doc()).toBe(`Ada ${PLAN}`);
    // Typing goes on, and they stay until they are taken.
    await type(0, "more ");
    await until(() => expect(ben.text).toBe(`more Ada ${PLAN}`));
    expect(words()).toHaveLength(1);
    await press(button("Copy my words"));
    expect(copied.mock.calls).toEqual([["offline "]]);
    await until(() => expect(words()).toEqual([]));
    expect(text(bar())).toContain("Ben Ito's cart.js.");
  });
  it("keeps it too when the workspace is left, and gives it back when the text is over by then", async () => {
    const { ben, lobby } = await joined(), room = mine.find((r) => r.name.startsWith("together."));
    await act(async () => { room?.line(false); });
    await type(0, "offline ");
    const go = async (ws: string) => {
      scope = scopeOf("workspace", ws); mocks.context.workspace = ws;
      await say("context", { workspace: ws });
      await act(async () => { for (const fn of [...onScope]) fn(scope); });
      await settle(50);
    };
    await go("ws-b");
    expect(words().map(([k]) => k.includes("w%3Aws-a:"))).toEqual([true]);
    await settle(1_700);
    expect(bar()).toBeNull(); // nothing of it in another workspace
    await act(async () => { ben.go(); await lobby.remove(liveId("benstext01")); lobby.close(); });
    await go("ws-a");
    await until(() => expect(text(bar())).toContain("You wrote something in Ben Ito's cart.js, and it may not have reached your team."));
    await press(button("Let them go"));
    expect(bar()).toBeNull();
    await until(() => expect(words()).toEqual([]));
  });
  it("offers nothing back that did arrive, or that the person let go", async () => {
    const { ben } = await joined(), room = mine.find((r) => r.name.startsWith("together."));
    // The answer to the last step never comes before the window closes, but the step is there.
    if (room) { const write = room.writeNow.bind(room); room.writeNow = async (op) => { await write(op); return new Promise<number>(() => {}); }; }
    await type(0, "Ada ");
    await until(() => expect(ben.text).toBe(`Ada ${PLAN}`));
    await until(() => expect(words()).toHaveLength(1));
    closeWindow();
    await mount();
    await until(() => expect(button("Join Ben Ito in cart.js")).toBeTruthy());
    await press(button("Join Ben Ito in cart.js"));
    await until(() => expect(text(bar())).toContain("Ben Ito's cart.js."));
    expect(words()).toEqual([]);
    const now = mine.find((r) => r.name.startsWith("together."));
    await act(async () => { now?.line(false); });
    await type(0, "offline ");
    await until(() => expect(words()).toHaveLength(1));
    await press(button("Leave"));
    await press(button("Don't save", dialog() ?? document));
    await until(() => expect(words()).toEqual([]));
  });
  it.each(["Leave", "Close cart.js"])("still sends the last words when it is closed right after them (%s)", async (how) => {
    const { ben } = await joined(), room = mine.find((r) => r.name.startsWith("together."));
    await type(0, "Ada ");
    await press(button(how));
    expect([dialog(), bar()]).toEqual([null, null]);
    await until(() => expect(ben.text).toBe(`Ada ${PLAN}`));
    await until(() => expect(room?.status).toBe("closed"));
    expect(mocks.toast).not.toHaveBeenCalled();
  });
  it("pauses typing while its owner is away, and goes on when they are back", async () => {
    const { ben, lobby } = await joined();
    await act(async () => { lobby.close(); ben.go(); });
    await until(() => expect(text(bar())).toContain("Ben Ito is away, so typing is paused."), 9_000);
    expect(editor().state.readOnly).toBe(true);
    await type(0, "no");
    expect(doc()).toBe(PLAN);
    await act(async () => { new Ben("benstext01", true); });
    await until(() => expect(editor().state.readOnly).toBe(false));
  }, 15_000);
  it("goes on while its owner's Editor is only out of sight", async () => {
    const { ben, lobby } = await joined(), space = team.space("w:ws-a|together"), e = space.get("f.benstext01");
    if (!e) throw new Error("no entry");
    await act(async () => { lobby.close(); ben.go(); });
    space.set(e.id, { ...e, value: { ...(e.value as object), sign: 1 }, seq: ++team.seq });
    await act(async () => { team.tell("change", "w:ws-a|together"); });
    await settle(8_000);
    expect(text(bar())).not.toContain("away");
    expect(editor().state.readOnly).toBe(false);
  }, 15_000);
  it("says when its owner stopped, and keeps the text", async () => {
    const { ben, lobby } = await joined();
    await type(0, "Ada ");
    await until(() => expect(ben.text).toBe(`Ada ${PLAN}`));
    await act(async () => { await ben.room.remove(HEAD); lobby.close(); });
    await until(() => expect(text(bar())).toContain("Ben Ito stopped editing together. This is the text as it was."));
    expect(doc()).toBe(`Ada ${PLAN}`);
    expect(editor().state.readOnly).toBe(true);
    await press(button("Close"));
    expect(root.querySelector(".tabs .tab")).toBeNull();
    expect(mocks.toast).not.toHaveBeenCalled();
  });
  it("says when the last words reached nobody, and asks before they are closed away", async () => {
    const { ben, lobby } = await joined(), room = mine.find((r) => r.name.startsWith("together."));
    await act(async () => { room?.line(false); });
    await type(0, "Ada ");
    await act(async () => { await ben.room.remove(HEAD); lobby.close(); });
    await act(async () => { room?.line(true); });
    await until(() => expect(text(bar())).toContain("Ben Ito stopped editing together. This is the text as it was. What you typed last reached nobody: save a copy to keep it."));
    expect(doc()).toBe(`Ada ${PLAN}`);
    await press(button("Close"));
    expect(text(dialog())).toContain("Save a copy of cart.js?What you typed last reached nobody. It will be lost if you don't save a copy.");
    await press(button("Save a copy…", dialog() ?? undefined));
    mocks.invoke.mockResolvedValue({});
    await press(button("Create copy"));
    await until(() => expect(mocks.invoke).toHaveBeenCalledWith("host.fs", "create", expect.objectContaining({ content: `Ada ${PLAN}` })));
    await until(() => expect(root.querySelector(".tabs .tab")).toBeNull());
  });
  it("stays as a draft of one's own when the person goes to their own space, and joining again leaves it alone", async () => {
    await joined();
    const team = scope;
    scope = { ...scopeOf("personal"), workspaceId: "ws-a" };
    await act(async () => { for (const fn of [...onScope]) fn(scope); });
    await settle(50);
    expect([bar(), mocks.toast.mock.calls.at(-1)?.[0]]).toEqual([null, "cart.js is no longer shared with you here. Its text stays open as a draft of your own."]);
    await type(0, "Mine ");
    scope = team;
    await act(async () => { for (const fn of [...onScope]) fn(scope); });
    await until(async () => { await pick("Join Ben Ito"); });
    await until(() => expect(text(bar())).toContain("Ben Ito's cart.js."));
    expect(doc()).toBe(PLAN);
    const tabs = [...root.querySelectorAll<HTMLElement>(".tabs .tab .name")];
    expect(tabs).toHaveLength(2);
    await press(tabs[0]);
    expect(doc()).toBe(`Mine ${PLAN}`);
  });
  it("can be read, not changed, by someone who may only look", async () => {
    readOnly = true;
    const { ben } = await joined();
    expect(text(bar())).toContain("You can read along in Ben Ito's cart.js, but not type.");
    expect(editor().state.readOnly).toBe(true);
    ben.type(0, "Ben ");
    await until(() => expect(doc()).toBe(`Ben ${PLAN}`));
  });
  it("opens from Mini's link, and says when that is over", async () => {
    benShares();
    await mount(); await open("plan.txt");
    await act(async () => { for (const fn of mocks.openers) fn("live:benstext01"); });
    await until(() => expect(text(bar())).toContain("Ben Ito's cart.js."));
    await act(async () => { for (const fn of mocks.openers) fn("live:nothere001"); });
    await until(() => expect(mocks.toast).toHaveBeenCalledWith("That text is no longer being edited together"));
  });
  it("is not offered without its owner, nor when the entry is not what it says", async () => {
    const { ben, lobby } = benShares();
    team.space("w:ws-a|together").set("f.hostile001", { id: "f.hostile001", value: { t: "file", name: "x", by: { id: "u-else", name: "Someone else" }, at: 1 }, seq: ++team.seq, by: BEN.id, at: 1 });
    lobby.setPresence({ live: { h: ["benstext01", "hostile001"] } });
    await mount(); await open("plan.txt");
    expect(await row()).toEqual(["Join Ben Ito in cart.js…"]);
    await act(async () => { lobby.close(); ben.go(); });
    expect(await row()).toEqual(["Edit together…"]);
  });
  it("offers both at once in one question", async () => {
    benShares();
    await mount(); await open("plan.txt"); await pick("Join Ben Ito");
    expect(text(dialog())).toContain("Ben Ito in cart.js");
    expect(button("Start with plan.txt")).toBeTruthy();
    await press(button("Join Ben Ito in cart.js", dialog() ?? document));
    await until(() => expect(text(bar())).toContain("Ben Ito's cart.js."));
    expect(dialog()).toBeNull();
  });
});

it("a buffer without a shared text is as it was", () => { expect(EditorState.create({ doc: "a" }).readOnly).toBe(false); });
