// @vitest-environment happy-dom
// Ask teammates to look at a change (Labs, `labsComments`) through the app, with teammates in the same shared space.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { collapse, diffLines } from "../src/diff";
import { type Change, changeKey, type ChangeValue, changesOf, hashOf, partsOf, ROOM } from "../src/looks/model";
import { FakeRoom, Shared } from "./fakeComments";

const mocks = vi.hoisted(() => ({
  write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), toast: vi.fn(), toastError: vi.fn(), watch: vi.fn(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), context: { workspace: "ws-a" }, kept: new Map<string, unknown>(),
  collab: undefined as unknown, shown: [] as unknown[], openers: new Set<(key: string) => unknown>(),
  call: vi.fn(), cap: vi.fn(), did: vi.fn(), gone: vi.fn(), git: undefined as unknown,
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: mocks.context, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError },
  kv: { get: async (k: string) => mocks.kept.get(k) ?? null, set: async (k: string, v: unknown) => { mocks.kept.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { mocks.kept.delete(k); } },
  get settings() { return mocks.settings; },
  get collab() { return mocks.collab; }, get git() { return mocks.git; },
  call: mocks.call, cap: mocks.cap,
  shared: { did: mocks.did, gone: mocks.gone, show: (item: unknown) => { if (JSON.stringify(item) !== JSON.stringify(mocks.shown.at(-1) ?? null)) mocks.shown.push(item); }, onOpen: (fn: (key: string) => unknown) => { mocks.openers.add(fn); return () => { mocks.openers.delete(fn); }; } },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));

const PLAN = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
const ADA = { id: "u-ada", name: "Ada Park" }, SAM = { id: "u-sam", name: "Sam Reyes" }, LEE = { id: "u-lee", name: "Lee Wood" };
let disk: Record<string, string>, root: HTMLDivElement, spaces: Map<string, Shared>, rooms: { name: string; room: FakeRoom }[], scope: ReturnType<typeof scopeOf>, onScope: Set<(s: unknown) => void>, prepare: (r: FakeRoom) => void;
const scopeOf = (kind: string, ws = "ws-a") => ({ kind, key: `${kind[0]}:${ws}`, workspaceId: ws, label: { workspace: ws === "ws-a" ? "Studio North" : "Studio South" }, role: "member", self: ADA });
const space = (key = "w:ws-a", name = ROOM) => { const k = `${name}|${key}`, had = spaces.get(k) ?? new Shared(); spaces.set(k, had); return had; };
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => { setTimeout(r, ms); }); }); };
const until = (fn: () => void, timeout = 3_000) => vi.waitFor(async () => { await settle(); fn(); }, { timeout });
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const button = (label: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLButtonElement>("button")].find((b) => text(b) === label || b.getAttribute("aria-label") === label);
const press = async (el: Element | null | undefined, what = "it") => { if (!el) throw new Error(`nothing to press for ${what}`); await act(async () => { (el as HTMLElement).click(); }); await settle(20); };
const pressOn = (label: string, from?: ParentNode) => press(button(label, from), label);
const type = async (el: Element | null | undefined, words: string) => { if (!el) throw new Error("no box to type in"); await act(async () => { (el as HTMLTextAreaElement).value = words; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (init: KeyboardEventInit, on: EventTarget) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { cancelable: true, bubbles: true, ...init })); }); await settle(20); };
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const row = (label: string) => rows().find((r) => (r.querySelector(".t")?.textContent ?? text(r)).startsWith(label));
const more = async (label: string) => { await pressOn("More", root); if (!row(label) && row("More…")) await press(row("More…")); return row(label); };
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const pane = () => root.querySelector<HTMLElement>(".ed-lk");
const panel = () => root.querySelector<HTMLElement>(".ed-comments");
const items = () => [...root.querySelectorAll<HTMLElement>(".ed-lk-item")];
const looks = () => { const r = rooms.filter((x) => x.name === ROOM).at(-1)?.room; if (!r) throw new Error("no changes are open"); return r; };
const stored = (k = "w:ws-a"): Change[] => changesOf([...space(k).entries.values()], "nobody");

const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); await settle(); };
const open = async (name: string) => {
  await until(() => expect(root.querySelector(`.trow[title="${name}"]`)).not.toBeNull());
  await press(root.querySelector(`.trow[title="${name}"]`));
  await until(() => expect(root.querySelector(`.tabs .tab[data-on="true"][title="${name}"]`)).not.toBeNull());
  await settle(20);
  root.querySelector<HTMLElement>(".cm-content")?.blur();
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor"); return v; };
const change = async (line: number, words: string) => { await act(async () => { const v = editor(), l = v.state.doc.line(line); v.dispatch({ changes: { from: l.from, to: l.to, insert: words } }); }); };
/** From More to the question, with what Diff shows behind it. */
const ask = async () => { await press(await more("Ask teammates to look…"), "Ask teammates to look"); await until(() => expect(dialog()).not.toBeNull()); };
const comments = async () => { await press(await more("Comments"), "Comments"); await until(() => expect(panel()).not.toBeNull()); };

const tick = (label: string) => [...(dialog()?.querySelectorAll("label") ?? [])].find((l) => text(l).startsWith(label))?.querySelector("input");
const base = () => text(root.querySelector('.ed-pane [role="radio"][aria-checked="true"]'));
/** Files keeps a copy of plan.txt from before: its diff to what is on disk. */
const checkpoints = (before: string) => {
  mocks.call.mockImplementation(async (id: string) => {
    if (id === "teamboard.project.people.v1") return { people: [ADA, SAM, LEE] };
    if (id === "files.checkpoint.list.v1") return { checkpoints: [{ id: "k1", path: "plan.txt", label: "Before" }] };
    if (id === "files.checkpoint.diff.v1") return { diff: diffLines(before, disk["plan.txt"] ?? "").map((l) => (l.kind === "add" ? "+" : l.kind === "del" ? "-" : " ") + l.text).join("\n") };
    throw new Error("no such action");
  });
};
/** Something else writes the file, and the Editor hears of it. */
const written = async (words: string) => { disk["plan.txt"] = words; mocks.stat.mockImplementation(async () => ({ kind: "file", size: 1, mtime: ++clock })); await act(async () => { window.dispatchEvent(new Event("focus")); for (const fn of [...(mocks.heard.get("visibility") ?? [])]) { fn(false); fn(true); } }); await settle(400); };
let clock = 1;
let ids = 0;
/** A teammate's change, as their Editor would share it. */
const theirs = (over: Partial<ChangeValue> = {}, by = SAM, k = "w:ws-a", now = PLAN.replace("line 5\n", "line five\nand more\n")) => {
  const id = `x${String(++ids).padStart(9, "0")}`, value: ChangeValue = { t: "change", v: 1, path: "src/cart.js", n: 1, words: "", to: [], parts: partsOf(collapse(diffLines(PLAN, now))), from: "commit", by, at: Date.now(), shared: Date.now(), ...over };
  space(k).set(changeKey(id), value, by.id);
  return { id, value };
};
const says = (id: string, who: typeof ADA, says: "good" | "changes", v: ChangeValue, line = "") => space().set(`a.${id}.${who.id}`, { t: "answer", v: 1, n: v.n, of: hashOf(v.parts), says, line, by: who, at: Date.now() }, who.id);
const arrive = async (k = "w:ws-a") => { await act(async () => { space(k).tell("change"); }); await settle(); };

beforeEach(() => {
  localStorage.clear();
  disk = { "plan.txt": PLAN, "other.txt": "one\ntwo\n", ".env": "KEY=abc\n" };
  spaces = new Map(); rooms = []; onScope = new Set(); prepare = () => {}; scope = scopeOf("workspace");
  mocks.shown.length = 0; mocks.openers.clear(); mocks.heard.clear(); mocks.kept.clear();
  for (const f of [mocks.toast, mocks.toastError, mocks.did, mocks.write]) f.mockClear();
  mocks.context.workspace = "ws-a"; mocks.settings = { labsComments: true }; mocks.git = undefined;
  mocks.write.mockReset().mockImplementation(async (p: string, words: string) => { disk[p.replace(/^.*\//, "")] = words; });
  mocks.call.mockReset().mockImplementation(async (id: string) => { if (id === "teamboard.project.people.v1") return { people: [ADA, SAM, LEE] }; throw new Error("no such action"); });
  mocks.cap.mockReset().mockResolvedValue({ actions: [] });
  const rel = (p: string) => p.replace(/^.*\//, "");
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  mocks.stat.mockImplementation(async (p: string) => { if (!(rel(p) in disk)) throw Object.assign(new Error("not found"), { code: "not_found" }); return { kind: "file", size: 1, mtime: 1 }; });
  mocks.read.mockImplementation(async (p: string) => disk[rel(p)]);
  mocks.collab = {
    scope: () => scope, onScope: (fn: (s: unknown) => void) => { onScope.add(fn); return () => { onScope.delete(fn); }; },
    room: async (name: string, opts: { validate: (id: string, v: unknown) => string | null }) => { const r = new FakeRoom(space(scope.key, name), scope, opts.validate); prepare(r); rooms.push({ name, room: r }); return r; },
  };
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe("asking", () => {
  it("is not there with the switch off, alone, or for someone who may only look", async () => {
    mocks.settings = {};
    await mount(); await open("plan.txt");
    expect(await more("Ask teammates to look…")).toBeUndefined();
    expect(rooms).toHaveLength(0);
    act(() => render(null, root)); root.remove();
    mocks.settings = { labsComments: true }; scope = scopeOf("personal");
    await mount(); await open("plan.txt");
    expect(await more("Ask teammates to look…")).toBeUndefined();
    expect(rooms).toHaveLength(0);
    act(() => render(null, root)); root.remove();
    scope = scopeOf("workspace"); prepare = (r) => { r.readOnly = true; };
    await mount(); await open("plan.txt");
    expect(await more("Comments")).toBeDefined();
    expect(row("Ask teammates to look…")).toBeUndefined();
  });
  it("is not there for a file that holds keys", async () => {
    await mount(); await open(".env");
    await more("Comments");
    expect(row("Ask teammates to look…")).toBeUndefined();
  });
  it("says what teammates will see, sends nothing before Share, and then shows it as they see it", async () => {
    await mount(); await open("plan.txt"); await change(5, "line five");
    await ask();
    expect(text(dialog())).toContain("Everyone in Studio North will be able to see this file's path (plan.txt) and 2 changed lines, with up to three lines around each. Nobody can change your file from there.");
    expect(root.querySelector('.ed-pane .diff')).not.toBeNull();
    await until(() => expect(text(dialog())).toContain("Choose nobody to ask everyone."));
    await type(dialog()?.querySelector("textarea"), "Is the name right?");
    await press([...(dialog()?.querySelectorAll("label") ?? [])].find((l) => text(l) === "Sam Reyes")?.querySelector("input"));
    expect(looks().sent).toEqual([]);
    await pressOn("Share", dialog() ?? undefined);
    await until(() => expect(pane()).not.toBeNull());
    expect(dialog()).toBeNull();
    expect(stored()).toMatchObject([{ path: "plan.txt", n: 1, words: "Is the name right?", to: [SAM], from: "saved", left: 0, by: ADA }]);
    expect(stored()[0]?.parts).toEqual([{ a: 2, b: 2, text: " line 2\n line 3\n line 4\n-line 5\n+line five\n line 6\n line 7\n line 8" }]);
    expect(text(pane())).toContain("Is the name right?");
    expect(text(pane()?.querySelector(".ed-lk-people"))).toBe("Sam ReyesNot yet");
    expect(mocks.did.mock.calls).toEqual([["asked teammates to look"]]);
    expect(mocks.shown.at(-1)).toEqual({ key: `change:${stored()[0]?.id}`, title: "plan.txt" });
    // The file is as it was, with its edit not saved, and Escape goes back to it.
    expect(mocks.write).not.toHaveBeenCalled();
    await key({ key: "Escape" }, pane() as Element);
    expect(pane()).toBeNull();
    expect(editor().state.doc.line(5).text).toBe("line five");
  });
  it("lets parts be left out, and warns about a line that looks like a key", async () => {
    await mount(); await open("plan.txt"); await change(5, "line five"); await change(25, "api_key = abcdef1234567");
    await ask();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe("A line you are about to share looks like it holds a password or a key (line 25). Teammates would see it.");
    await press([...(dialog()?.querySelectorAll("label") ?? [])].find((l) => text(l).startsWith("Line 25"))?.querySelector("input"));
    expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
    expect(text(dialog())).toContain("Teammates see that 1 other changed part is not shared.");
    await pressOn("Share", dialog() ?? undefined);
    await until(() => expect(stored()).toHaveLength(1));
    expect(JSON.stringify([...space().entries.values()])).not.toContain("abcdef");
    expect(stored()[0]).toMatchObject({ left: 1 });
    expect(text(pane())).toContain("1 other changed part not shared");
  });
  it("keeps that part out of the next version too", async () => {
    await mount(); await open("plan.txt"); await change(5, "line five"); await change(25, "api_key = abcdef1234567"); await ask();
    await press(tick("Line 25"));
    await pressOn("Share", dialog() ?? undefined); await until(() => expect(pane()).not.toBeNull());
    await pressOn("Back", pane() ?? undefined); await pressOn("Edit", root); await settle(20); await change(15, "line fifteen");
    await comments(); await press(items()[0]); await pressOn("Share version 2…", pane() ?? undefined);
    await until(() => expect(tick("Line 15")).toBeTruthy());
    expect([tick("Line 5")?.checked, tick("Line 15")?.checked, tick("Line 25")?.checked]).toEqual([true, true, false]);
    expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
    await pressOn("Share", dialog() ?? undefined);
    await until(() => expect(stored()[0]).toMatchObject({ n: 2, left: 1 }));
    expect(JSON.stringify(looks().sent)).not.toContain("abcdef");
  });
  it("keeps a part out when the file is read again, and never adds one that nobody has seen", async () => {
    checkpoints(PLAN); disk["plan.txt"] = PLAN.replace("line 5\n", "line five\n").replace("line 25\n", "not for others\n");
    await mount(); await open("plan.txt"); await ask();
    await until(() => expect(tick("Line 25")).toBeTruthy());
    await press(tick("Line 25"));
    await written(disk["plan.txt"]?.replace("line 15\n", "new in the middle\n") ?? "");
    await until(() => expect(tick("Line 15")).toBeTruthy());
    expect([tick("Line 5")?.checked, tick("Line 25")?.checked, tick("Line 15")?.checked]).toEqual([true, false, false]);
    expect(text(dialog()?.querySelector('[role="alert"]'))).toBe("The change is different now. What is new in it is not chosen, so look at it again before you share it.");
    // The one that was left out is written again: its new words are not shared either.
    await written(disk["plan.txt"]?.replace("not for others", "still not for others") ?? "");
    await until(() => expect(text(dialog())).toContain("Line 25 (+1 −1)line 25"));
    expect([tick("Line 5")?.checked, tick("Line 25")?.checked]).toEqual([true, false]);
    // What is shared is what is ticked, and shown.
    await pressOn("Share", dialog() ?? undefined);
    await until(() => expect(stored()).toHaveLength(1));
    expect(stored()[0]).toMatchObject({ left: 2, from: "checkpoint" });
    expect(JSON.stringify(looks().sent)).not.toMatch(/for others|new in the middle/);
  });
  it("refuses a change that is too big before anything is sent, and takes it with fewer parts", async () => {
    await mount(); await open("plan.txt");
    await change(25, "small"); await change(5, Array.from({ length: 2_000 }, (_, i) => `a rather long line that says number ${i}`).join("\n"));
    await ask();
    expect(text(dialog()?.querySelector(".ed-cm-formwarn"))).toMatch(/^This is \d+ KB, and 60 KB can be shared at once\. Choose fewer changed parts\.$/);
    expect(button("Share", dialog() ?? undefined)?.disabled).toBe(true);
    await press([...(dialog()?.querySelectorAll("label") ?? [])].find((l) => text(l).startsWith("Lines 5"))?.querySelector("input"));
    expect(button("Share", dialog() ?? undefined)?.disabled).toBe(false);
    expect(looks().sent).toEqual([]);
  });
  it("says so when there is nothing to share, and when the connection is gone", async () => {
    await mount(); await open("plan.txt"); await ask();
    // Without edits or Git it is the last checkpoint, which cannot be read here.
    expect(text(dialog())).toContain("There is nothing to share until Diff shows the change.");
    expect(button("Share", dialog() ?? undefined)?.disabled).toBe(true);
    await pressOn("Cancel", dialog() ?? undefined); await pressOn("Edit", root);
    await change(5, "line five"); await ask();
    await act(async () => { looks().setStatus("offline"); });
    expect(text(dialog())).toContain("You are offline. You can share this when you are back online.");
    expect(button("Share", dialog() ?? undefined)?.disabled).toBe(true);
    await act(async () => { looks().setStatus("live"); looks().fail = Object.assign(new Error("x"), { collabCode: "collab_offline" }); });
    await pressOn("Share", dialog() ?? undefined);
    expect(text(dialog()?.querySelector(".mini-error-note"))).toBe("You are offline. Try again when you are back online.");
    expect(stored()).toEqual([]);
  });
});

describe("a teammate's change", () => {
  it("is in Comments, for me first, and arrives while it is open", async () => {
    await mount(); await open("plan.txt"); await comments();
    expect(panel()?.textContent).not.toContain("Changes to look at");
    theirs({ to: [LEE], path: "src/lee.js" }); theirs({ to: [ADA], words: "Look at the total" });
    await arrive();
    expect(text(panel())).toContain("Changes to look at (2)");
    expect(items().map(text)).toEqual(["cart.jsFor youFrom Sam Reyes, just nowNobody has looked yet", "lee.jsFrom Sam Reyes, just nowNobody has looked yet"]);
    expect([...root.querySelectorAll(".ed-comments [role=status]")].map(text)).toContain("Sam Reyes asks you to look at a change to cart.js");
    expect(text((await more("Comments"))?.closest("button"))).toContain("1 for you");
  });
  it("opens read-only with its lines as text, takes a comment on a line, and an answer", async () => {
    const { id, value } = theirs({ to: [ADA], words: "<b>Look</b>" }, SAM, "w:ws-a", PLAN.replace("line 5\n", "<img src=x>\u202e\n"));
    await mount(); await open("plan.txt"); await comments(); await press(items()[0]);
    expect(pane()?.querySelector("img, b.x")).toBeNull();
    expect(text(pane()?.querySelector(".ed-lk-words"))).toBe("<b>Look</b>");
    expect([...(pane()?.querySelectorAll(".dr.add .tx, .dr.del .tx") ?? [])].map((x) => x.textContent)).toEqual(["line 5", "<img src=x>⟨U+202E⟩"]);
    expect(document.activeElement).toBe(pane()?.querySelector("h2"));
    // The Tab key stops at one line, and the arrows move it.
    const stops = [...(pane()?.querySelectorAll<HTMLElement>("[data-line]") ?? [])];
    expect(stops.filter((b) => b.tabIndex === 0).map((b) => b.dataset.line)).toEqual(["a5"]);
    stops.find((b) => b.tabIndex === 0)?.focus();
    await key({ key: "ArrowDown" }, document.activeElement as Element);
    expect((document.activeElement as HTMLElement).dataset.line).toBe("b5");
    await press(document.activeElement);
    await until(() => expect(document.activeElement?.tagName).toBe("TEXTAREA"));
    await type(document.activeElement, "Why a <i>picture</i>?");
    await key({ key: "Enter", ctrlKey: true }, document.activeElement as Element);
    await until(() => expect(text(pane()?.querySelector(".ed-lk-text"))).toBe("Why a <i>picture</i>?"));
    expect(stored()[0]?.notes).toMatchObject([{ side: "b", line: 5, now: true, by: ADA }]);
    expect(mocks.did).toHaveBeenLastCalledWith("commented on it");
    await pressOn("Needs changes…", pane() ?? undefined);
    await type(pane()?.querySelector(".ed-lk-form input"), "No pictures, please");
    await pressOn("Say it needs changes", pane() ?? undefined);
    await until(() => expect(text(pane())).toContain("Your answer: needs changes."));
    expect(space().entries.get(`a.${id}.${ADA.id}`)?.value).toMatchObject({ says: "changes", line: "No pictures, please", n: 1, of: hashOf(value.parts) });
    expect(mocks.did).toHaveBeenLastCalledWith("said it needs changes");
    expect(items()[0]?.textContent).toContain("Needs changes: you");
    expect(items()[0]?.textContent).not.toContain("For you");
    await pressOn("Looks good", pane() ?? undefined);
    await until(() => expect(text(pane())).toContain("Your answer: looks good."));
    await pressOn("Take back", pane() ?? undefined);
    await until(() => expect(space().entries.has(`a.${id}.${ADA.id}`)).toBe(false));
    // Nothing of their change touched a file here.
    expect(mocks.write).not.toHaveBeenCalled();
    await pressOn("Back", pane() ?? undefined);
    await until(() => expect(document.activeElement).toBe(items()[0]));
  });
  it("shows the next version as it comes, with what was said of the one before kept apart", async () => {
    const { id, value } = theirs({ to: [ADA] });
    says(id, ADA, "good", value); says(id, LEE, "changes", value, "Too long");
    space().set(`m.${id}.n0000000001`, { t: "note", v: 1, n: 1, of: hashOf(value.parts), side: "b", line: 6, quote: "and more", text: "More of what?", by: LEE, at: Date.now() }, LEE.id);
    await mount(); await open("plan.txt"); await comments(); await press(items()[0]);
    expect(text(pane()?.querySelector(".ed-lk-notes"))).toContain("More of what?");
    const v2 = { ...value, n: 2, parts: partsOf(collapse(diffLines(PLAN, PLAN.replace("line 5\n", "line V\n")))) };
    space().set(changeKey(id), v2, SAM.id);
    await arrive();
    expect(text(pane()?.querySelector(".rv-bar"))).toContain("Version 2");
    expect(text(pane()?.querySelector(".ed-lk-people"))).toContain("Looks good, for version 1");
    expect(text(pane()?.querySelector(".ed-lk-foot"))).toContain("You answered for an earlier version. How does version 2 look?");
    expect(text(pane()?.querySelector(".ed-lk-before"))).toContain("Version 1, line 6and more");
    expect(text(items()[0])).toContain("For you");
  });
  it("keeps a comment that was being written when the next version came, off the new lines", async () => {
    const { id, value } = theirs();
    await mount(); await open("plan.txt"); await comments(); await press(items()[0]);
    await press(pane()?.querySelector('[data-line="b5"]'));
    await type(pane()?.querySelector("textarea"), "Why five?");
    const parts = partsOf(collapse(diffLines(PLAN, PLAN.replace("line 5\n", "line V\n"))));
    space().set(changeKey(id), { ...value, n: 2, parts }, SAM.id);
    space().set(`m.${id}.n0000000002`, { t: "note", v: 1, n: 2, of: hashOf(parts), side: "b", line: 5, quote: "line V", text: "Roman now", by: LEE, at: Date.now() }, LEE.id);
    await arrive();
    const left = () => pane()?.querySelector(".ed-lk-left");
    expect(text(left())).toBe("Not sentYour comment on line 5. This was about version 1.Why five?Put awayCopy");
    expect(document.activeElement).toBe(pane()?.querySelector("h2"));
    // The same number of the new version starts empty, also under a comment that is there.
    expect(pane()?.querySelector("textarea")).toBeNull();
    await pressOn("Reply", pane() ?? undefined);
    expect(pane()?.querySelector("textarea")?.value).toBe("");
    const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await pressOn("Copy", left() ?? undefined);
    expect(copied).toHaveBeenCalledWith("Why five?");
    expect(mocks.toast).toHaveBeenLastCalledWith("Copied what you wrote");
    await pressOn("Put away", left() ?? undefined);
    expect(left()).toBeNull();
    expect(looks().sent).toEqual([]);
  });
  it("keeps what was being written when it is closed", async () => {
    const { id, value } = theirs();
    await mount(); await open("plan.txt"); await comments(); await press(items()[0]);
    await press(pane()?.querySelector('[data-line="b5"]'));
    await type(pane()?.querySelector("textarea"), "Why five?");
    await pressOn("Needs changes…", pane() ?? undefined);
    await type(pane()?.querySelector(".ed-lk-form input"), "Say it in words");
    space().set(changeKey(id), { ...value, parts: [], closed: Date.now() }, SAM.id); await arrive();
    expect([...(pane()?.querySelectorAll(".ed-lk-left li") ?? [])].map(text)).toEqual([
      "Your comment on line 5. This was about version 1.Why five?Put awayCopy", "What you wrote under Needs changes. This was about version 1.Say it in wordsPut awayCopy"]);
    expect(document.activeElement).toBe(pane()?.querySelector("h2"));
  });
  it("keeps what was being written when it is deleted, to copy or to put away", async () => {
    const { id } = theirs();
    await mount(); await open("plan.txt"); await comments(); await press(items()[0]);
    await press(pane()?.querySelector('[data-line="b5"]'));
    await type(pane()?.querySelector("textarea"), "Why five?");
    space().entries.delete(changeKey(id)); await arrive();
    expect(text(pane()?.querySelector("h2"))).toContain("cart.js");
    expect(text(pane())).toContain("This change was deleted.");
    expect(text(pane()?.querySelector(".ed-lk-left"))).toBe("Not sentYour comment on line 5. This was about version 1.Why five?Put awayCopy");
    expect(document.activeElement).toBe(pane()?.querySelector("h2"));
    await pressOn("Put away", pane() ?? undefined);
    expect(pane()).toBeNull();
    expect(looks().sent).toEqual([]);
  });
  it("gives the keyboard back to the line when one's comment on it is deleted, or to the title", async () => {
    const { id, value } = theirs(), note = (one: string, over: object) => space().set(`m.${id}.${one}`, { t: "note", v: 1, n: 1, of: hashOf(value.parts), side: "b", line: 6, quote: "and more", text: "Mine", by: ADA, at: Date.now(), ...over }, ADA.id);
    note("n0000000001", {}); note("n0000000002", { of: hashOf([]), line: 5 });
    await mount(); await open("plan.txt"); await comments(); await press(items()[0]);
    const del = async (from: string) => { const b = button("Delete", pane()?.querySelector(from) ?? undefined); b?.focus(); expect(document.activeElement).toBe(b); await press(b); };
    await del(".ed-lk-notes");
    await until(() => expect((document.activeElement as HTMLElement).dataset.line).toBe("b6"));
    // One about an earlier version: its line is not on show, whatever has its number now.
    await del(".ed-lk-before");
    await until(() => expect(document.activeElement).toBe(pane()?.querySelector("h2")));
    expect(stored()[0]?.notes).toEqual([]);
  });
  it("can be seen, and nothing said, by someone who may only look", async () => {
    prepare = (r) => { r.readOnly = true; };
    theirs();
    await mount(); await open("plan.txt"); await comments(); await press(items()[0]);
    expect(text(pane())).toContain("You can see the answers here, but not give one.");
    expect(pane()?.querySelector("[data-line]")).toBeNull();
    expect(button("Looks good", pane() ?? undefined)).toBeUndefined();
  });
  it("stays readable offline, with no way to answer", async () => {
    theirs();
    await mount(); await open("plan.txt"); await comments(); await press(items()[0]);
    await act(async () => { looks().setStatus("offline"); });
    expect(text(pane())).toContain("You are offline. This is what your Mini saw last. New answers show when you are back online.");
    expect(button("Looks good", pane() ?? undefined)).toBeUndefined();
    expect(pane()?.querySelectorAll(".dr.add")).toHaveLength(2);
  });
  it("is not shown when it is not what it says it is", async () => {
    const { value } = theirs({}, LEE);
    space().set(changeKey("y000000001"), { ...value, by: ADA }, SAM.id);
    space().set(changeKey("y000000002"), { ...value, path: "../../etc/passwd" }, SAM.id);
    space().set(changeKey("y000000003"), { ...value, parts: [{ a: 1, b: 1, text: { evil: true } }] }, SAM.id);
    await mount(); await open("plan.txt"); await comments();
    expect(items()).toHaveLength(1);
  });
  it("stays behind when the person goes to another workspace", async () => {
    theirs(); theirs({ path: "south.js" }, SAM, "w:ws-b");
    await mount(); await open("plan.txt"); await comments(); await press(items()[0]);
    const before = looks();
    scope = scopeOf("workspace", "ws-b");
    await act(async () => { for (const fn of [...onScope]) fn(scope); }); await settle(20);
    expect(before.status).toBe("closed");
    expect(pane()).toBeNull();
    expect(root.textContent).not.toContain("cart.js");
  });
  it("opens from a teammate's link, and says when it is gone", async () => {
    const { id } = theirs();
    await mount();
    await act(async () => { for (const fn of mocks.openers) await fn(`change:${id}`); });
    await until(() => expect(text(pane()?.querySelector("h2"))).toContain("cart.js"));
    await pressOn("Back", pane() ?? undefined);
    await act(async () => { for (const fn of mocks.openers) await fn("change:zzzzzzzzzz"); }); await settle();
    expect(mocks.toast).toHaveBeenLastCalledWith("That change is not here any more");
  });
  it("waits for the connection when a link leads to one that was not seen yet", async () => {
    prepare = (r) => { if (r.shared === space()) r.status = "offline"; };
    await mount(); await open("plan.txt");
    await act(async () => { for (const fn of mocks.openers) await fn("change:x999999999"); }); await arrive();
    expect(mocks.toast.mock.calls).toEqual([["You are offline. That change opens when you are back online."]]);
    const { value } = theirs();
    space().set(changeKey("x999999999"), { ...value, path: "src/late.js" }, SAM.id);
    await act(async () => { looks().setStatus("live"); });
    await until(() => expect(text(pane()?.querySelector("h2"))).toContain("late.js"));
    // Back online it is known that one is gone.
    await act(async () => { looks().setStatus("offline"); for (const fn of mocks.openers) await fn("change:zzzzzzzzzz"); looks().setStatus("live"); });
    expect(mocks.toast).toHaveBeenLastCalledWith("That change is not here any more");
  });
  it("gives way to a file that is opened", async () => {
    theirs();
    await mount(); await open("plan.txt"); await comments(); await press(items()[0]);
    await open("other.txt");
    expect(pane()).toBeNull();
  });
});

describe("one's own change", () => {
  const shareOne = async () => { await mount(); await open("plan.txt"); await change(5, "line five"); await ask(); await pressOn("Share", dialog() ?? undefined); await until(() => expect(pane()).not.toBeNull()); const [c] = stored(); if (!c) throw new Error("not shared"); return c; };
  it("shows who said what as it comes, and goes on to the next version of the same change", async () => {
    const c = await shareOne(), v = space().entries.get(changeKey(c.id))?.value as ChangeValue;
    says(c.id, SAM, "changes", v, "Say five"); await arrive();
    expect(text(pane()?.querySelector(".ed-lk-people"))).toBe("Sam ReyesNeeds changesSay five");
    expect([...(pane()?.querySelectorAll("[role=status]") ?? [])].map(text)).toContain("Sam Reyes says plan.txt needs changes");
    expect(button("Looks good", pane() ?? undefined)).toBeUndefined();
    await pressOn("Share version 2…", pane() ?? undefined);
    await until(() => expect(text(dialog())).toContain("It takes the place of version 1. Answers to that one stay, marked as for version 1. The lines are the same as in version 1."));
    expect(pane()).toBeNull();
    await pressOn("Share", dialog() ?? undefined);
    await until(() => expect(pane()).not.toBeNull());
    expect(stored()).toHaveLength(1);
    expect(stored()[0]).toMatchObject({ id: c.id, n: 2 });
    expect(text(pane()?.querySelector(".ed-lk-people"))).toContain("Needs changes, for version 1");
    expect(mocks.did).toHaveBeenLastCalledWith("shared a new version");
  });
  it("goes to its file for the next version, from another file", async () => {
    await shareOne();
    await open("other.txt"); await comments();
    await press(items()[0]);
    await pressOn("Share version 2…", pane() ?? undefined);
    await until(() => expect(text(dialog())).toContain("2 changed lines"));
    expect(root.querySelector('.tabs .tab[data-on="true"]')?.getAttribute("title")).toBe("plan.txt");
    expect(root.querySelector(".ed-pane .diff")).not.toBeNull();
  });
  const saveIt = async () => { await pressOn("Edit", root); await settle(20); root.querySelector<HTMLElement>(".cm-content")?.blur(); await key({ key: "s", ctrlKey: true }, window); await until(() => expect(disk["plan.txt"]).toBe(editor().state.doc.toString())); await settle(20); };
  const next = async () => { if (!panel()) await comments(); await press(items()[0]); await pressOn("Share version 2…", pane() ?? undefined); await until(() => expect(dialog()).not.toBeNull()); };
  it("compares the next version with the checkpoint once the edits are saved", async () => {
    await shareOne(); await pressOn("Back", pane() ?? undefined); checkpoints(PLAN);
    await saveIt(); await next();
    await until(() => expect(text(dialog())).toContain("2 changed lines"));
    expect(base()).toBe("Last checkpoint");
    expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
    await pressOn("Share", dialog() ?? undefined);
    await until(() => expect(stored()[0]).toMatchObject({ n: 2, from: "checkpoint" }));
  });
  it("says that saved edits are missing where only the unsaved ones can be compared", async () => {
    await shareOne(); await pressOn("Back", pane() ?? undefined);
    await saveIt(); await change(20, "line twenty"); await next();
    expect(base()).toBe("Unsaved changes");
    expect(text(dialog())).toContain("Edits you saved since version 1 are not in it.");
  });
  it("compares the next version with the last commit where there is one, with edits since that are not saved", async () => {
    mocks.settings = { labsComments: true, labsGitChanges: true };
    const patch = () => `diff --git a/plan.txt b/plan.txt\n--- a/plan.txt\n+++ b/plan.txt\n@@ -1,30 +1,30 @@\n${diffLines(PLAN, disk["plan.txt"] ?? "").map((l) => (l.kind === "add" ? "+" : l.kind === "del" ? "-" : " ") + l.text).join("\n")}\n`;
    const files = () => (disk["plan.txt"] === PLAN ? [] : [{ path: "plan.txt", index: ".", worktree: "M", untracked: false, conflicted: false, staged: false, unstaged: true }]);
    mocks.git = { status: async () => ({ repo: "/w", branch: "main", head: "abc1234def", upstream: null, ahead: 0, behind: 0, files: files(), clean: !files().length }), diff: async () => ({ files: files().map((f) => ({ path: f.path, additions: 1, deletions: 1, binary: false, untracked: false })), truncated: false, patch: files().length ? patch() : "" }) };
    await shareOne(); expect(stored()[0]?.from).toBe("saved"); await pressOn("Back", pane() ?? undefined);
    await saveIt(); await change(20, "line twenty"); await next();
    await until(() => expect(text(dialog())).toContain("2 changed lines"));
    expect(base()).toBe("Last commit");
    expect(text(dialog())).toContain("Your unsaved edits are not in it.");
    expect(text(dialog())).not.toContain("Edits you saved");
  });
  it("is not asked a second time when this person asked about the file in another window meanwhile", async () => {
    await mount(); await open("plan.txt"); await change(5, "line five"); await ask();
    const { id } = theirs({ path: "plan.txt" }, ADA); await arrive();
    await pressOn("Share", dialog() ?? undefined);
    expect(text(dialog()?.querySelector(".mini-error-note"))).toContain("This was changed somewhere else just now.");
    expect(stored().map((c) => c.id)).toEqual([id]);
  });
  it("is refused as a version when another came from this person's other computer meanwhile", async () => {
    const c = await shareOne(), v = space().entries.get(changeKey(c.id))?.value as ChangeValue;
    await pressOn("Share version 2…", pane() ?? undefined);
    await until(() => expect(dialog()).not.toBeNull());
    space().set(changeKey(c.id), { ...v, n: 2, words: "From my laptop" }, ADA.id); await arrive();
    await pressOn("Share", dialog() ?? undefined);
    expect(text(dialog()?.querySelector(".mini-error-note"))).toContain("This was changed somewhere else just now.");
    expect(stored()[0]?.words).toBe("From my laptop");
  });
  it("is closed after a question: its lines go, the answers stay, and it can be deleted", async () => {
    const c = await shareOne(), v = space().entries.get(changeKey(c.id))?.value as ChangeValue;
    says(c.id, SAM, "good", v); await arrive();
    await pressOn("Close…", pane() ?? undefined);
    expect(text(dialog())).not.toContain("quoted");
    expect(text(dialog())).toContain("Teammates no longer see its lines.");
    await pressOn("Close it", dialog() ?? undefined);
    await until(() => expect(text(pane())).toContain("You closed this, just now. Its lines are no longer shared."));
    expect(JSON.stringify(space().entries.get(changeKey(c.id)))).not.toContain("line five");
    expect(text(pane()?.querySelector(".ed-lk-people"))).toBe("Sam ReyesLooks good");
    const { key } = mocks.shown.filter(Boolean).at(-1) as { key: string };
    mocks.gone.mockClear();
    await pressOn("Delete", pane() ?? undefined);
    await pressOn("Delete", dialog() ?? undefined);
    await until(() => expect(space().entries.size).toBe(0));
    await until(() => expect(mocks.gone.mock.calls).toEqual([[key]]));
    expect(pane()).toBeNull();
  });
  it("says that lines that were commented on stay quoted, and can be deleted while it is open", async () => {
    const c = await shareOne(), note = { t: "note", v: 1, n: 1, of: c.of, side: "b", line: 5, quote: "line five", text: "Hm", by: SAM, at: Date.now() };
    space().set(`m.${c.id}.n0000000001`, note, SAM.id); await arrive();
    await pressOn("Close…", pane() ?? undefined);
    expect(text(dialog())).toContain("Lines that were commented on stay quoted. Delete it to take those out too.");
    await pressOn("Close it", dialog() ?? undefined);
    await until(() => expect(text(pane())).toContain("You closed this, just now. Its lines are no longer shared, but those that were commented on stay quoted. Delete it to take those out too."));
    act(() => render(null, root)); root.remove(); space().entries.clear();
    await shareOne();
    await pressOn("Delete this change", pane() ?? undefined);
    await pressOn("Delete", dialog() ?? undefined);
    await until(() => expect(space().entries.size).toBe(0));
    expect(pane()).toBeNull();
  });
});
