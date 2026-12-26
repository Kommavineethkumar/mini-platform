// @vitest-environment happy-dom
// Comments on a line (Labs, `labsComments`) through the app, with a teammate in the same shared comments.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { capture } from "../src/comments/anchor";
import { problemWith } from "../src/comments/model";
import { FakeRoom, Shared } from "./fakeComments";

const mocks = vi.hoisted(() => ({
  write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), toast: vi.fn(), toastError: vi.fn(), openView: vi.fn(), watch: vi.fn(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), context: { workspace: "ws-a" }, kept: new Map<string, unknown>(),
  collab: undefined as unknown, shown: [] as unknown[], openers: new Set<(key: string) => unknown>(),
  call: vi.fn(), cap: vi.fn(), did: vi.fn(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: mocks.context, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError, openView: mocks.openView },
  kv: { get: async (k: string) => mocks.kept.get(k) ?? null, set: async (k: string, v: unknown) => { mocks.kept.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { mocks.kept.delete(k); } },
  get settings() { return mocks.settings; },
  get collab() { return mocks.collab; },
  call: mocks.call, cap: mocks.cap,
  shared: { did: mocks.did, show: (item: unknown) => { if (JSON.stringify(item) !== JSON.stringify(mocks.shown.at(-1) ?? null)) mocks.shown.push(item); }, onOpen: (fn: (key: string) => unknown) => { mocks.openers.add(fn); return () => { mocks.openers.delete(fn); }; } },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
} }));

const PLAN = "alpha line one\nbeta line two\ngamma line three\n\ndelta line five\n";
const ADA = { id: "u-ada", name: "Ada Park" }, SAM = { id: "u-sam", name: "Sam Reyes" };
let disk: Record<string, string>, root: HTMLDivElement, shared: Record<string, Shared>, mine: FakeRoom[], scope: ReturnType<typeof scopeOf>, onScope: Set<(s: unknown) => void>, prepare: (r: FakeRoom) => void;

const scopeOf = (kind: string, ws = "ws-a", self = ADA) => ({ kind, key: `${kind[0]}:${ws}`, workspaceId: ws, label: { workspace: ws === "ws-a" ? "Studio North" : "Studio South" }, role: "member", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: kind === "personal" }, self });
const sharedOf = (key: string) => (shared[key] ??= new Shared());
const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); }); };
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => { setTimeout(r, ms); }); }); };
const until = (fn: () => void, timeout = 3_000) => vi.waitFor(async () => { await settle(); fn(); }, { timeout });
const mount = async () => { root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); await settle(); };
const open = async (name: string) => {
  const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`);
  await until(() => expect(row()).not.toBeNull());
  await act(async () => { row()?.click(); });
  await until(() => expect(root.querySelector(`.tabs .tab[data-on="true"][title="${name}"]`)).not.toBeNull());
  await settle(20);
  // happy-dom reports a selection change in the middle of a CodeMirror update, which a focused editor refuses.
  root.querySelector<HTMLElement>(".cm-content")?.blur();
};
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); const v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor is mounted"); return v; };
const caret = async (line: number) => { await act(async () => { const v = editor(); v.dispatch({ selection: { anchor: v.state.doc.line(line).from } }); }); };
const key = async (init: KeyboardEventInit, on: EventTarget = window) => { const e = new KeyboardEvent("keydown", { cancelable: true, bubbles: true, ...init }); await act(async () => { on.dispatchEvent(e); }); await settle(20); return e; };
const commentKey = () => key({ code: "KeyN", key: "˜", shiftKey: true, altKey: true });
const f7 = (shiftKey = false) => key({ key: "F7", shiftKey });
const panel = () => root.querySelector<HTMLElement>(".ed-comments");
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const button = (label: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLButtonElement>("button")].find((b) => text(b) === label || b.getAttribute("aria-label") === label);
const press = async (el: Element | null | undefined, what = "it") => { if (!el) throw new Error(`nothing to press for ${what}`); await act(async () => { (el as HTMLElement).click(); }); await settle(20); };
const type = async (el: Element | null | undefined, words: string) => { if (!el) throw new Error("no box to type in"); await act(async () => { (el as HTMLTextAreaElement).value = words; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const more = async () => { await press(root.querySelector('[aria-label="More"]')); return [...document.querySelectorAll('[role="menuitem"]')].map((r) => r.querySelector(".t")?.textContent ?? ""); };
const count = () => text(root.querySelector(".ed-comments-count"));
const threads = () => [...root.querySelectorAll<HTMLElement>(".ed-cm-thread")];
const marked = () => [...root.querySelectorAll(".cm-comment")];

let ids = 0;
const nextId = () => `t${String(++ids).padStart(9, "0")}`;
/** A teammate's comment, written as their Editor would. */
const wrote = (key: string, path: string, line: number, words: string, over: Record<string, unknown> = {}, body = disk[path] ?? PLAN, who = SAM) => {
  const id = nextId(), a = capture(body.split("\n"), line, line);
  sharedOf(key).set(`t.${id}`, { t: "thread", v: 1, path, ...a, text: words, by: who, at: sharedOf(key).clock, ...over }, who.id);
  return id;
};
const answered = (key: string, on: string, words: string, who = SAM) => { const r = nextId(); sharedOf(key).set(`r.${on}.${r}`, { t: "reply", on, text: words, by: who, at: sharedOf(key).clock }, who.id); return r; };
const arrive = async (key = "w:ws-a") => { await act(async () => { sharedOf(key).tell("change"); }); await settle(); };
const room = () => { const r = mine.at(-1); if (!r) throw new Error("no comments are open"); return r; };

beforeEach(() => {
  localStorage.clear();
  disk = { "plan.txt": PLAN, "other.txt": "first of other\nsecond of other\n", ".env": "KEY=abc\nTOKEN=def\n" };
  shared = {}; mine = []; onScope = new Set(); prepare = () => {};
  scope = scopeOf("workspace");
  mocks.shown.length = 0; mocks.openers.clear();
  mocks.heard.clear(); mocks.toast.mockClear(); mocks.toastError.mockClear(); mocks.kept.clear(); mocks.context.workspace = "ws-a";
  mocks.call.mockReset().mockRejectedValue(new Error("no such action")); mocks.cap.mockReset().mockResolvedValue({ actions: [] }); mocks.did.mockClear();
  mocks.settings = { labsComments: true };
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  const rel = (p: string) => p.replace(/^.*\//, "");
  mocks.stat.mockImplementation(async (p: string) => { if (!(rel(p) in disk)) throw Object.assign(new Error("not found"), { code: "not_found" }); return { kind: "file", size: 1, mtime: 1 }; });
  mocks.read.mockImplementation(async (p: string) => disk[rel(p)]);
  mocks.write.mockImplementation(async (p: string, t: string) => { disk[rel(p)] = t; });
  mocks.collab = {
    scope: () => scope, onScope: (fn: (s: unknown) => void) => { onScope.add(fn); return () => { onScope.delete(fn); }; },
    // The changes to look at have a space of their own (looks.ui.test.tsx): nothing of it is among the comments.
    room: vi.fn(async (name: string, opts: { validate: (id: string, v: unknown) => string | null }) => { if (name !== "comments") return new FakeRoom(sharedOf(`${name}:${scope.key}`), scope, opts.validate); const r = new FakeRoom(sharedOf(scope.key), scope, opts.validate); prepare(r); mine.push(r); return r; }),
  };
});
afterEach(async () => { act(() => render(null, root)); root.remove(); });

describe("where nobody could read a comment", () => {
  const nothing = async () => {
    expect(root.querySelector(".cm-comments, .ed-comments, .ed-comments-count, .ed-cm-people")).toBeNull();
    expect((await more()).join()).not.toContain("omment");
    expect((await commentKey()).defaultPrevented).toBe(false);
    expect((await f7()).defaultPrevented).toBe(false);
  };
  it("shows nothing while the switch is off, and opens nothing", async () => {
    mocks.settings = {};
    await mount(); await open("plan.txt"); await nothing();
    expect(mine).toHaveLength(0);
  });
  it("shows nothing in a personal workspace", async () => {
    scope = scopeOf("personal");
    await mount(); await open("plan.txt"); await nothing();
    expect(mine).toHaveLength(0);
  });
  it("shows nothing in a Mini that has no shared spaces", async () => {
    mocks.collab = undefined;
    await mount(); await open("plan.txt"); await nothing();
  });
  it("comes and goes with the switch while a file is open", async () => {
    mocks.settings = {};
    wrote("w:ws-a", "plan.txt", 2, "Hello");
    await mount(); await open("plan.txt");
    mocks.settings = { labsComments: true }; await say("settings", mocks.settings);
    await until(() => expect(marked()).toHaveLength(1));
    mocks.settings = {}; await say("settings", mocks.settings); await settle(20);
    expect(root.querySelector(".cm-comments")).toBeNull();
    expect(count()).toBe("");
    expect(room().status).toBe("closed");
  });
});

describe("writing a comment", () => {
  it("says what teammates will see, sends that and nothing before, and opens it", async () => {
    await mount(); await open("plan.txt"); await caret(2);
    expect(room().sent).toEqual([]);
    expect((await commentKey()).defaultPrevented).toBe(true);
    await until(() => expect(panel()?.querySelector("textarea")).not.toBeNull());
    expect(text(panel())).toContain("Teammates in Studio North will see your comment, this file's path (plan.txt) and these lines.");
    expect([...(panel()?.querySelectorAll(".ed-cm-sent pre") ?? [])].map((p) => p.textContent)).toEqual(["alpha line one", "beta line two", "gamma line three\ndelta line five"]);
    expect(document.activeElement).toBe(panel()?.querySelector("textarea"));
    expect(button("Post comment")?.disabled).toBe(true);
    await type(panel()?.querySelector("textarea"), "Is this <b>right</b>?");
    await settle(600);
    expect(room().sent).toEqual([]);
    await key({ key: "Enter", ctrlKey: true }, panel()?.querySelector("textarea") as Element);
    await until(() => expect(sharedOf("w:ws-a").entries.size).toBe(1));
    const [e] = [...sharedOf("w:ws-a").entries.values()];
    expect(problemWith(e?.id ?? "", e?.value)).toBeNull();
    expect(e?.value).toMatchObject({ path: "plan.txt", line: 2, to: 2, quote: "beta line two", text: "Is this <b>right</b>?", by: ADA });
    await until(() => expect(marked()).toHaveLength(1));
    expect(threads()).toHaveLength(1);
    expect(text(threads()[0]?.querySelector(".ed-cm-words"))).toBe("Is this <b>right</b>?");
    expect(threads()[0]?.querySelector(".ed-cm-words b")).toBeNull();
    expect(count()).toBe("1 comment");
  });
  it("is in More and in the bar of selected lines", async () => {
    await mount(); await open("plan.txt");
    expect(await more()).toEqual(expect.arrayContaining(["Comment on this line", "Comments"]));
    await press([...document.querySelectorAll('[role="menuitem"]')].find((r) => text(r).startsWith("Comments")));
    await until(() => expect(text(panel())).toContain("No comments in this file"));
    await act(async () => { const v = editor(); v.dispatch({ selection: { anchor: 0, head: v.state.doc.line(3).from } }); });
    await press(button("Comment", root.querySelector('[role="toolbar"][aria-label="Selected lines"]') ?? document.createElement("i")));
    await until(() => expect(text(panel()?.querySelector(".ed-cm-new h3"))).toBe("Comment on lines 1–2"));
  });
  it("keeps what was typed when Escape puts it away, and has it again for this file only", async () => {
    await mount(); await open("plan.txt"); await caret(1); await commentKey();
    await until(() => expect(panel()?.querySelector("textarea")).not.toBeNull());
    await type(panel()?.querySelector("textarea"), "Half a thought");
    await key({ key: "Escape" }, panel()?.querySelector("textarea") as Element);
    expect(panel()?.querySelector(".ed-cm-new")).toBeNull();
    expect(sharedOf("w:ws-a").entries.size).toBe(0);
    root.querySelector<HTMLElement>(".cm-content")?.blur();
    await caret(3); await commentKey();
    await until(() => expect(panel()?.querySelector("textarea")?.value).toBe("Half a thought"));
    await open("other.txt");
    expect(panel()?.querySelector(".ed-cm-new")).toBeNull();
    await commentKey();
    await until(() => expect(panel()?.querySelector("textarea")?.value).toBe(""));
  });
  it("leaves a comment begun in the next file alone when the last one is slow to go", async () => {
    await mount(); await open("plan.txt"); await caret(1); await commentKey();
    await until(() => expect(panel()?.querySelector("textarea")).not.toBeNull());
    await type(panel()?.querySelector("textarea"), "Slow");
    let sent = () => {};
    const r = room(), send = r.update.bind(r);
    r.update = async (id, value) => { await new Promise<void>((done) => { sent = done; }); return send(id, value); };
    await press(button("Post comment"));
    await open("other.txt"); await commentKey();
    await type(panel()?.querySelector("textarea"), "The next one");
    await act(async () => { sent(); });
    await until(() => expect(sharedOf("w:ws-a").entries.size).toBe(1));
    await settle(20);
    expect(panel()?.querySelector<HTMLTextAreaElement>(".ed-cm-new textarea")?.value).toBe("The next one");
    expect(button("Post comment")?.disabled).toBe(false);
  });
  it("is not offered on an empty line, nor in a file that holds keys", async () => {
    await mount(); await open("plan.txt"); await caret(4); await commentKey();
    expect(mocks.toast).toHaveBeenLastCalledWith("This line is empty. Choose one with words on it.");
    await open(".env"); await commentKey();
    expect(mocks.toast).toHaveBeenLastCalledWith("This file holds keys or passwords, so it can't have comments");
    expect(panel()).toBeNull();
    expect(room().sent).toEqual([]);
  });
  it("warns when the line looks like a password, and never sends one from the lines around it", async () => {
    disk["plan.txt"] = "host = one\npassword = hunter2hunter2\nport = 80\n";
    await mount(); await open("plan.txt"); await caret(3); await commentKey();
    await until(() => expect(panel()?.querySelector(".ed-cm-sent")).not.toBeNull());
    expect(text(panel()?.querySelector(".ed-cm-sent"))).toBe("host = oneport = 80");
    expect(panel()?.querySelector(".ed-cm-warn")).toBeNull();
    await caret(2); await commentKey();
    await until(() => expect(text(panel()?.querySelector(".ed-cm-warn"))).toContain("looks like it holds a password"));
  });
  it("shows the lines again when they changed under the composer, before it sends them", async () => {
    await mount(); await open("plan.txt"); await caret(2); await commentKey();
    await until(() => expect(panel()?.querySelector("textarea")).not.toBeNull());
    await type(panel()?.querySelector("textarea"), "Words");
    root.querySelector<HTMLElement>(".cm-content")?.blur();
    await act(async () => { editor().dispatch({ changes: { from: editor().state.doc.line(2).to, insert: " and more" } }); });
    await act(async () => { button("Post comment")?.click(); });
    expect(sharedOf("w:ws-a").entries.size).toBe(0);
    expect(mocks.toast).toHaveBeenLastCalledWith("Those lines just changed. Look at them again, then post.");
    await settle(20);
    expect(text(panel()?.querySelector(".ed-cm-sent"))).toContain("beta line two and more");
    await press(button("Post comment"));
    await until(() => expect(sharedOf("w:ws-a").entries.size).toBe(1));
  });
});

describe("words typed while others are on their way", () => {
  /** The next change waits until it is let go. */
  const hold = () => {
    const r = room(), update = r.update.bind(r);
    let go = () => {};
    r.update = async (...a) => { r.update = update; await new Promise<void>((done) => { go = done; }); return update(...a); };
    return () => act(async () => { go(); });
  };
  const written = () => [...sharedOf("w:ws-a").entries.values()].map((e) => (e.value as { text?: string }).text);
  it("keeps them for the next comment, and leaves the box open", async () => {
    await mount(); await open("plan.txt"); await caret(2); await commentKey();
    await until(() => expect(box("Your comment")).not.toBeNull());
    await typeAt(box("Your comment"), "First");
    const go = hold();
    await press(button("Post comment"));
    await typeAt(box("Your comment"), "First and a second thing");
    await go();
    await until(() => expect(box("Your comment")?.value).toBe("and a second thing"));
    expect(written()).toEqual(["First"]);
    await press(button("Post comment"));
    await until(() => expect(written()).toEqual(["First", "and a second thing"]));
    expect(box("Your comment")).toBeNull();
  });
  it("keeps a reply that was being written when the comment is deleted, to copy or to put away", async () => {
    const id = wrote("w:ws-a", "plan.txt", 2, "Look here"), other = wrote("w:ws-a", "plan.txt", 3, "And here");
    await mount(); await open("plan.txt"); await openFirst();
    await typeAt(box("Your reply"), "Yes, but why?");
    sharedOf("w:ws-a").entries.delete(`t.${id}`); await arrive();
    expect(threads().map((t) => t.dataset.thread)).toEqual([other]);
    const left = () => panel()?.querySelector(".ed-cm-left");
    expect(text(left())).toBe("Not sentYour reply to a comment that was deleted.Yes, but why?Put awayCopy");
    await press(button("Put away", left() ?? undefined));
    expect(left()).toBeNull();
    expect(room().sent.filter((x) => x.id?.startsWith("r."))).toEqual([]);
  });
  it("keeps them in a reply and in an edit", async () => {
    wrote("w:ws-a", "plan.txt", 2, "Look here");
    await mount(); await open("plan.txt"); await openFirst();
    await typeAt(box("Your reply"), "Yes");
    let go = hold();
    await press(button("Reply"));
    await typeAt(box("Your reply"), "Yes, and one more");
    await go();
    await until(() => expect(box("Your reply")?.value).toBe(", and one more"));
    await press(threads()[0]?.querySelector(`[aria-label="Edit"]`));
    await typeAt(box("Edit your words"), "Yes please");
    go = hold();
    await press(button("Save"));
    await typeAt(box("Edit your words"), "Yes please, today");
    await go();
    await until(() => expect(written()).toEqual(["Look here", "Yes please"]));
    expect(box("Edit your words")?.value).toBe("Yes please, today");
    await press(button("Save"));
    await until(() => expect(written()).toEqual(["Look here", "Yes please, today"]));
    expect(box("Edit your words")).toBeNull();
    // What is typed stays while the app is open, so it is taken out for the tests after this.
    await typeAt(box("Your reply"), "");
  });
});

describe("with a teammate", () => {
  it("shows a comment as it arrives, counts it as new until it is read, and says it once", async () => {
    await mount(); await open("plan.txt");
    sharedOf("w:ws-a").clock = Date.now() + 1_000;
    const id = wrote("w:ws-a", "plan.txt", 3, "Look here"); await arrive();
    await until(() => expect(marked()).toHaveLength(1));
    expect(count()).toBe("1 comment, 1 new");
    expect(root.querySelector(".cm-comment-new")).not.toBeNull();
    await until(() => expect(text(root.querySelector('.status .sr-only[role="status"]'))).toBe("New comment from Sam Reyes on line 3 of plan.txt"));
    answered("w:ws-a", id, "One"); answered("w:ws-a", id, "Two"); await arrive();
    await until(() => expect(text(root.querySelector('.status .sr-only[role="status"]'))).toBe("2 new comments from Sam Reyes"));
    expect(count()).toBe("1 comment, 3 new");
    await f7();
    await until(() => expect(threads()[0]?.querySelectorAll(".ed-cm-said")).toHaveLength(3));
    expect([...(threads()[0]?.querySelectorAll(".ed-cm-tag") ?? [])]).toHaveLength(3);
    await until(() => expect(count()).toBe("1 comment"));
    await until(() => expect([...mocks.kept.keys()].some((k) => k.startsWith("mini.editor.comments.seen"))).toBe(true));
  });
  it("answers, resolves, finds it under Resolved and reopens it", async () => {
    const id = wrote("w:ws-a", "plan.txt", 2, "Rename this?");
    await mount(); await open("plan.txt");
    await until(() => expect(marked()).toHaveLength(1));
    await f7();
    await until(() => expect(threads()[0]?.dataset.on).toBe("true"));
    expect(document.activeElement).toBe(threads()[0]?.querySelector(".ed-cm-head"));
    expect(root.querySelector(".cm-commented")?.textContent).toBe("beta line two");
    await type(threads()[0]?.querySelector("textarea"), "Yes, done");
    // The button has nothing to send after it: the keyboard goes to the box, not nowhere.
    button("Reply")?.focus(); await press(button("Reply"));
    await until(() => expect(sharedOf("w:ws-a").entries.size).toBe(2));
    expect(document.activeElement).toBe(threads()[0]?.querySelector("textarea"));
    expect([...sharedOf("w:ws-a").entries.values()][1]).toMatchObject({ by: ADA.id, value: { on: id, text: "Yes, done", by: ADA } });
    await press(button("Resolve"));
    await until(() => expect(marked()).toHaveLength(0));
    expect(text(panel())).toContain("Nothing open in this file");
    await press([...(panel()?.querySelectorAll('[role="tab"]') ?? [])].find((t) => text(t) === "Resolved 1"));
    await press(threads()[0]?.querySelector(".ed-cm-head"));
    expect(text(threads()[0])).toContain("Resolved by Ada Park");
    await press(button("Reopen"));
    await until(() => expect(marked()).toHaveLength(1));
  });
  it("lets a person change and delete their own words only", async () => {
    const id = wrote("w:ws-a", "plan.txt", 2, "Sam's words");
    answered("w:ws-a", id, "My words", ADA);
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f7();
    await until(() => expect(threads()[0]?.querySelectorAll(".ed-cm-said")).toHaveLength(2));
    const [his, my] = [...(threads()[0]?.querySelectorAll<HTMLElement>(".ed-cm-said") ?? [])];
    expect(button("Edit", his)).toBeUndefined();
    expect(button("Delete", his)).toBeUndefined();
    await press(button("Edit", my));
    await type(my?.querySelector("textarea"), "Better words"); await press(button("Save", my));
    await until(() => expect(text(my)).toContain("Better words"));
    expect(text(my)).toContain("Edited");
    await press(button("Delete", my));
    await press([...document.querySelectorAll<HTMLElement>(".mini-dialog button")].find((b) => text(b) === "Delete"));
    await until(() => expect([...sharedOf("w:ws-a").entries.keys()]).toEqual([`t.${id}`]));
  });
  it("goes from comment to comment with F7, and opens the pressed mark's", async () => {
    wrote("w:ws-a", "plan.txt", 1, "First"); wrote("w:ws-a", "plan.txt", 5, "Last");
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(2));
    const reading = () => text(threads().find((t) => t.dataset.on === "true")?.querySelector(".ed-cm-words"));
    await caret(3); await f7(); await until(() => expect(reading()).toBe("Last"));
    await f7(); expect(reading()).toBe("First");
    await f7(true); expect(reading()).toBe("Last");
    // happy-dom lays nothing out, so every press is on the first line.
    await act(async () => { root.querySelector(".cm-comment")?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); }); await settle(20);
    expect(reading()).toBe("First");
    await key({ key: "Escape" }, document.activeElement ?? window);
    expect(panel()).toBeNull();
    root.querySelector<HTMLElement>(".cm-content")?.blur();
  });
  it("leaves Review and commit and Run and fix their keys", async () => {
    wrote("w:ws-a", "plan.txt", 1, "First");
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1));
    for (const taken of [{ code: "KeyC", key: "C", shiftKey: true, altKey: true }, { key: "F9" }, { key: "F9", shiftKey: true }, { key: "F8" }]) expect((await key(taken)).defaultPrevented).toBe(false);
    expect(panel()).toBeNull();
  });
  it("moves a mark with its line, and lists a comment whose line is not here instead of marking another", async () => {
    wrote("w:ws-a", "plan.txt", 3, "On gamma"); wrote("w:ws-a", "plan.txt", 1, "On a line you lack", {}, "a line only Sam has\nbeta line two\n");
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1));
    await act(async () => { editor().dispatch({ changes: { from: 0, insert: "new first line\n" } }); });
    await press(root.querySelector(".ed-comments-count"));
    await until(() => expect(threads().map((t) => text(t.querySelector(".ed-cm-line")))).toEqual(["Line 4", "Was line 1"]));
    expect(text(panel())).toContain("Not in your copy of this file");
    expect(text(panel())).toContain("a line only Sam has");
    await act(async () => { const v = editor(), l = v.state.doc.line(4); v.dispatch({ changes: { from: l.from, to: l.to + 1 } }); });
    await until(() => expect(marked()).toHaveLength(0));
    await until(() => expect(threads().map((t) => text(t.querySelector(".ed-cm-line")))).toEqual(["Was line 3", "Was line 1"]));
  });
  it("lists other files, opens one at its comment, and says when this copy has no such file", async () => {
    wrote("w:ws-a", "other.txt", 2, "Over here"); wrote("w:ws-a", "src/gone.ts", 1, "You cannot open this", {}, "x marks\n");
    await mount(); await open("plan.txt"); await press([...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "More"));
    await press([...document.querySelectorAll('[role="menuitem"]')].find((r) => text(r).startsWith("Comments")));
    await until(() => expect([...root.querySelectorAll(".ed-cm-file")].map(text)).toEqual(["other.txt1 comment", "gone.tssrc1 comment"]));
    await press(root.querySelectorAll(".ed-cm-file")[1]);
    await until(() => expect(text(panel())).toContain("gone.ts is not in your copy of this folder. These are its comments."));
    expect(threads()).toHaveLength(1);
    await press(button("Back to the open file"));
    await press(root.querySelector(".ed-cm-file"));
    await until(() => expect(root.querySelector('.tabs .tab[data-on="true"]')?.getAttribute("title")).toBe("other.txt"));
    await until(() => expect(text(threads().find((t) => t.dataset.on === "true"))).toContain("Over here"));
    await settle(120);
    expect(editor().state.doc.lineAt(editor().state.selection.main.head).number).toBe(2);
    root.querySelector<HTMLElement>(".cm-content")?.blur();
  });
});

describe("who else has the file open", () => {
  it("sends that a file is open only once it has comments, as a comment's id and a line", async () => {
    await mount(); await open("plan.txt"); await caret(3); await settle(600);
    expect(room().sent).toEqual([]);
    const id = wrote("w:ws-a", "plan.txt", 2, "Now it has one"); await arrive();
    await until(() => expect(room().live).toEqual({ file: { on: id, line: 3 } }));
    expect(JSON.stringify(room().sent)).not.toContain("plan");
    await open("other.txt");
    await until(() => expect(room().live).toBeNull());
  });
  it("shows them by the file's name and goes to their line", async () => {
    const id = wrote("w:ws-a", "plan.txt", 2, "Hello");
    const sam = new FakeRoom(sharedOf("w:ws-a"), scopeOf("workspace", "ws-a", SAM));
    await mount(); await open("plan.txt");
    expect(root.querySelector(".ed-cm-people")).toBeNull();
    await act(async () => { sam.setPresence({ live: { file: { on: id, line: 5 } } }); });
    await until(() => expect(root.querySelector(".phead .ed-cm-people")?.getAttribute("aria-label")).toBe("Sam Reyes has this file open"));
    await press(root.querySelector(".ed-cm-people"));
    await press([...document.querySelectorAll('[role="menuitem"]')].find((r) => text(r).includes("Sam Reyes")));
    await until(() => expect(editor().state.doc.lineAt(editor().state.selection.main.head).number).toBe(5));
    root.querySelector<HTMLElement>(".cm-content")?.blur();
    await act(async () => { sam.close(); });
    await until(() => expect(root.querySelector(".ed-cm-people")).toBeNull());
  });
});

describe("when it cannot be as usual", () => {
  it("lets a guest read, with nothing to write with", async () => {
    prepare = (r) => { r.readOnly = true; };
    wrote("w:ws-a", "plan.txt", 2, "For all to read");
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f7();
    await until(() => expect(text(panel())).toContain("For all to read"));
    expect(text(panel())).toContain("You can read comments here, but not write them.");
    expect(panel()?.querySelector("textarea")).toBeNull();
    for (const b of ["Resolve", "Reply", "Edit", "Delete", "Comment on this line"]) expect(button(b, panel() ?? document), b).toBeUndefined();
    await commentKey();
    expect(mocks.toast).toHaveBeenLastCalledWith("You can read comments here, but not write them");
  });
  it("keeps a comment written offline, says so, and sends it when back", async () => {
    await mount(); await open("plan.txt");
    await act(async () => { room().setStatus("offline"); });
    await caret(2); await commentKey();
    await until(() => expect(text(panel())).toContain("You are offline. What you write is sent when you are back online."));
    await type(panel()?.querySelector("textarea"), "From the train"); await press(button("Post comment"));
    await until(() => expect(text(threads()[0])).toContain("Not sent yet"));
    expect(sharedOf("w:ws-a").entries.size).toBe(0);
    await act(async () => { room().setStatus("live"); });
    await until(() => expect(text(threads()[0])).not.toContain("Not sent yet"));
    expect(sharedOf("w:ws-a").entries.size).toBe(1);
  });
  it("leaves nothing of one workspace in the next", async () => {
    wrote("w:ws-a", "plan.txt", 2, "In North"); wrote("w:ws-b", "plan.txt", 3, "In South");
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f7();
    await until(() => expect(text(panel())).toContain("In North"));
    const north = room();
    scope = scopeOf("workspace", "ws-b"); mocks.context.workspace = "ws-b";
    await say("context", { workspace: "ws-b" });
    await act(async () => { for (const fn of onScope) fn(scope); });
    await until(() => expect(room()).not.toBe(north));
    expect(north.status).toBe("closed");
    expect(text(root)).not.toContain("In North");
    await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f7();
    await until(() => expect(text(panel())).toContain("In South"));
    expect(text(root)).not.toContain("In North");
    scope = scopeOf("personal", "ws-b");
    await act(async () => { for (const fn of onScope) fn(scope); });
    await until(() => expect(panel()).toBeNull());
    expect(marked()).toHaveLength(0);
  });
  it("shows nothing of an entry that is not what it should be, and all of the others", async () => {
    const s = sharedOf("w:ws-a");
    wrote("w:ws-a", "plan.txt", 2, "A good one");
    wrote("w:ws-a", "../../.ssh/id_rsa", 1, "Path out"); wrote("w:ws-a", ".env", 1, "Secret file");
    s.set("t.zzzzzzzzzz", { t: "thread", v: 1, text: { html: "<img onerror=alert(1)>" } }, SAM.id);
    s.set("t.yyyyyyyyyy", { ...(s.entries.values().next().value?.value as object), text: "Forged", by: ADA }, "u-mallory");
    s.set("nonsense", 7, SAM.id);
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f7();
    await until(() => expect(text(panel())).toContain("A good one"));
    expect(threads()).toHaveLength(1);
    expect(root.querySelector(".ed-cm-file")).toBeNull();
    expect(text(root)).not.toMatch(/Path out|Secret file|Forged/);
    expect(root.querySelector("img")).toBeNull();
  });
  it("says when it could not be posted, and keeps the words", async () => {
    await mount(); await open("plan.txt"); await caret(2); await commentKey();
    await until(() => expect(panel()?.querySelector("textarea")).not.toBeNull());
    room().fail = Object.assign(new Error("full"), { collabCode: "collab_too_large" });
    await type(panel()?.querySelector("textarea"), "Too late"); await press(button("Post comment"));
    expect(mocks.toastError).toHaveBeenLastCalledWith("There is no room for more comments here. Clear old resolved ones, then try again.");
    expect(panel()?.querySelector("textarea")?.value).toBe("Too late");
  });
  it("offers to clear old resolved comments when space runs out, and asks first", async () => {
    const s = sharedOf("w:ws-a"), old = Date.now() - 40 * 86_400_000;
    s.clock = old;
    for (let i = 0; i < 910; i++) { const id = wrote("w:ws-a", "other.txt", 1, "Old"); s.set(`s.${id}`, { t: "state", on: id, resolved: true, by: SAM, at: old }, SAM.id); }
    s.clock = Date.now();
    const fresh = wrote("w:ws-a", "plan.txt", 2, "Still open");
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f7();
    await until(() => expect(text(panel())).toContain("910 comments resolved over a month ago can be cleared."));
    await press(button("Clear old ones"));
    expect(s.entries.size).toBe(1_821);
    await press(button("Clear them"));
    await until(() => expect([...s.entries.keys()]).toEqual([`t.${fresh}`]));
  });
  it("shows what could not be shared, to try again or let go", async () => {
    prepare = (r) => { r.kept = [{ id: "r.aaaaaaaaaa.bbbbbbbbbb", op: "set", value: { t: "reply", on: "aaaaaaaaaa", text: "Held back", by: ADA, at: 1 }, code: "conflict", at: 1 }]; };
    wrote("w:ws-a", "plan.txt", 2, "Hello");
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f7();
    await until(() => expect(text(panel())).toContain("Held back"));
    button("Let it go")?.focus(); await press(button("Let it go"));
    await until(() => expect(text(panel())).not.toContain("Held back"));
    await until(() => expect(document.activeElement).toBe(panel()?.querySelector("h2")));
  });
  it("offers to try again when the comments could not be opened", async () => {
    const api = mocks.collab as { room: ReturnType<typeof vi.fn> };
    api.room.mockRejectedValueOnce(new Error("no network"));
    await mount(); await open("plan.txt");
    await more(); await press([...document.querySelectorAll('[role="menuitem"]')].find((r) => text(r).startsWith("Comments")));
    await until(() => expect(text(panel())).toContain("Comments could not be opened"));
    await press(button("Try again"));
    await until(() => expect(text(panel())).toContain("No comments in this file"));
  });
});

describe("suggesting a change", () => {
  const W = "w:ws-a";
  const code = () => panel()?.querySelector<HTMLTextAreaElement>(".ed-cm-suggest textarea");
  const body = () => editor().state.doc.toString();
  const notes = () => [...root.querySelectorAll('.ed-cm-thread[data-on="true"] .ed-cm-note')].map(text);
  const rows = () => [...root.querySelectorAll('.ed-cm-suggested .dr')].map((r) => `${r.querySelector(".sg")?.getAttribute("aria-label") ?? ""} ${r.querySelector(".tx")?.textContent ?? ""}`);
  const applied = () => [...sharedOf(W).entries.values()].filter((e) => e.id.startsWith("a."));
  const undoPressed = () => say("command", { name: "toast.action", args: { action: "Undo change" } });
  /** Sam's suggestion for line 2 of plan.txt, open in the panel. */
  const suggested = async (suggest: string, over: Record<string, unknown> = {}) => {
    const id = wrote(W, "plan.txt", 2, "Shorter?", { suggest, ...over });
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f7();
    await until(() => expect(threads()[0]?.dataset.on).toBe("true"));
    return id;
  };

  it("puts the lines into a box to change, says that they are sent, and needs no words", async () => {
    await mount(); await open("plan.txt"); await caret(2); await commentKey();
    await until(() => expect(button("Suggest a change")).toBeDefined());
    expect(text(panel()?.querySelector(".ed-cm-new"))).not.toContain("you suggest");
    await type(panel()?.querySelector("textarea"), ""); // another test's words may be kept for this file
    await press(button("Suggest a change"));
    await until(() => expect(document.activeElement).toBe(code()));
    expect(code()?.value).toBe("beta line two");
    expect(text(panel())).toContain("this file's path (plan.txt), these lines and the lines you suggest.");
    expect(text(panel())).toContain("Nothing is changed yet, so no suggestion is sent.");
    expect(button("Post comment")?.disabled).toBe(true);
    // Tab is the browser's own there, so it leaves the box.
    expect((await key({ key: "Tab" }, code() as Element)).defaultPrevented).toBe(false);
    await type(code(), "beta <b>2</b>\nand more");
    expect(room().sent).toEqual([]);
    await press(button("Post comment"));
    await until(() => expect(sharedOf(W).entries.size).toBe(1));
    const [e] = [...sharedOf(W).entries.values()];
    expect(problemWith(e?.id ?? "", e?.value)).toBeNull();
    expect(e?.value).toMatchObject({ quote: "beta line two", suggest: "beta <b>2</b>\nand more", text: "Suggested a change" });
    await until(() => expect(rows()).toEqual(["Removed beta line two", "Added beta <b>2</b>", "Added and more"]));
    expect(root.querySelector(".ed-cm-suggested b")).toBeNull();
    expect(body()).toBe(PLAN);
  });
  it("sends a comment without one when nothing was changed or it was removed, and stops one that is too long", async () => {
    await mount(); await open("plan.txt"); await caret(2); await commentKey();
    await until(() => expect(button("Suggest a change")).toBeDefined());
    await type(panel()?.querySelector("textarea"), "Just words");
    await press(button("Suggest a change"));
    await type(code(), "x\n".repeat(200));
    expect(text(panel())).toContain("This is too long. A suggestion can have 200 lines, or about 8,000 letters.");
    expect(button("Post comment")?.disabled).toBe(true);
    await press(button("Remove suggestion"));
    await until(() => expect(document.activeElement).toBe(button("Suggest a change")));
    await press(button("Post comment"));
    await until(() => expect(sharedOf(W).entries.size).toBe(1));
    expect([...sharedOf(W).entries.values()][0]?.value).not.toHaveProperty("suggest");
  });
  it("warns of a password in it, and is not offered for lines that are too long to quote whole", async () => {
    disk["plan.txt"] = `beta\n${"long words ".repeat(60)}\n`;
    await mount(); await open("plan.txt"); await caret(1); await commentKey();
    await press(await vi.waitFor(() => button("Suggest a change") ?? Promise.reject(new Error("no button"))));
    expect(panel()?.querySelector(".ed-cm-warn")).toBeNull();
    await type(code(), "password = hunter2hunter2");
    expect(text(panel()?.querySelector(".ed-cm-warn"))).toContain("One of the suggested lines looks like it holds a password");
    root.querySelector<HTMLElement>(".cm-content")?.blur();
    await caret(2); await commentKey();
    await until(() => expect(text(panel())).toContain("To suggest a change, choose fewer lines."));
    expect(button("Suggest a change")).toBeUndefined();
  });
  it("keeps it with the words when Escape puts the comment away, for the same lines only", async () => {
    await mount(); await open("plan.txt"); await caret(2); await commentKey();
    await press(await vi.waitFor(() => button("Suggest a change") ?? Promise.reject(new Error("no button"))));
    await type(code(), "beta 2");
    await key({ key: "Escape" }, code() as Element);
    expect(panel()?.querySelector(".ed-cm-new")).toBeNull();
    root.querySelector<HTMLElement>(".cm-content")?.blur();
    await caret(3); await commentKey(); await until(() => expect(button("Suggest a change")).toBeDefined());
    expect(code()).toBeNull();
    await caret(2); await commentKey(); await until(() => expect(code()?.value).toBe("beta 2"));
    await press(button("Remove suggestion"));
  });

  it("applies in one step to undo, tells everybody, offers Resolve, and never applies twice", async () => {
    const id = await suggested("beta 2\nbeta 3");
    expect(threads()[0]?.querySelector(".ed-cm-suggested")).not.toBeNull();
    await press(button("Apply"));
    expect(body()).toBe(PLAN.replace("beta line two", "beta 2\nbeta 3"));
    expect(disk["plan.txt"]).toBe(PLAN);
    expect(mocks.toast).toHaveBeenLastCalledWith("Applied to lines 2–3", "Undo change");
    await until(() => expect(applied()).toHaveLength(1));
    expect(applied()[0]).toMatchObject({ by: ADA.id, value: { t: "applied", on: id, by: ADA } });
    expect(sharedOf(W).entries.get(`s.${id}`)).toBeUndefined();
    await until(() => expect(notes()).toEqual(["Applied by you", "Resolve the comment if nothing is left to do."]));
    expect(button("Apply")).toBeUndefined();
    await until(() => expect(document.activeElement).toBe(button("Resolve")));
    // Typed after it: the toast takes back those lines alone.
    await act(async () => { editor().dispatch({ changes: { from: 0, insert: "new\n" } }); });
    await undoPressed();
    expect(body()).toBe(`new\n${PLAN}`);
    await until(() => expect(applied()).toHaveLength(0));
    await until(() => expect(button("Apply")).toBeDefined());
  });
  it("takes back that it is applied when it is undone in the text", async () => {
    await suggested("beta 2");
    await press(button("Apply"));
    await until(() => expect(applied()).toHaveLength(1));
    const { undo } = await import("@codemirror/commands");
    await act(async () => { undo(editor()); });
    expect(body()).toBe(PLAN);
    await until(() => expect(applied()).toHaveLength(0));
  });
  it("deletes lines, and brings them back", async () => {
    await suggested("");
    expect(rows()).toEqual(["Removed beta line two"]);
    expect(button("Copy")).toBeUndefined();
    await press(button("Apply"));
    expect(body()).toBe(PLAN.replace("beta line two\n", ""));
    expect(mocks.toast).toHaveBeenLastCalledWith("Deleted 1 line", "Undo change");
    await until(() => expect(applied()).toHaveLength(1));
    expect(text(panel())).toContain("Applied by you");
    await undoPressed();
    expect(body()).toBe(PLAN);
    await until(() => expect(applied()).toHaveLength(0));
  });
  it("shows who else applied it, and lets each person apply it in their own copy", async () => {
    const id = await suggested("beta 2");
    const { textHash } = await import("../src/undo");
    sharedOf(W).set(`a.${id}.bbbbbbbbbb`, { t: "applied", on: id, of: textHash("beta 2"), by: SAM, at: sharedOf(W).clock }, SAM.id); await arrive();
    await until(() => expect(notes()).toEqual(["Applied by Sam Reyes"]));
    await press(button("Apply"));
    await until(() => expect(notes()[0]).toBe("Applied by Sam Reyes and you"));
    expect(applied()).toHaveLength(2);
  });
  it("says why it cannot be applied, and still copies: other words here, no such lines", async () => {
    await suggested("beta 2");
    await act(async () => { editor().dispatch({ changes: { from: editor().state.doc.line(2).to, insert: "!" } }); });
    await until(() => expect(notes()).toEqual(["Your copy says something else on these lines, so it can't be applied here."]));
    expect(button("Apply")).toBeUndefined();
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await press(button("Copy"));
    expect(copy).toHaveBeenLastCalledWith("beta 2");
    await act(async () => { const v = editor(), l = v.state.doc.line(2); v.dispatch({ changes: { from: l.from, to: l.to + 1 } }); });
    await until(() => expect(text(threads()[0])).toContain("These lines are not in your copy, so it can't be applied here."));
    expect(button("Copy")).toBeDefined();
    expect(applied()).toHaveLength(0);
  });
  it("does nothing when the lines changed in the last moment", async () => {
    await suggested("beta 2");
    const press2 = button("Apply");
    await act(async () => { editor().dispatch({ changes: { from: editor().state.doc.line(2).to, insert: "!" } }); press2?.click(); });
    expect(body()).toContain("beta line two!");
    expect(mocks.toast).toHaveBeenLastCalledWith("Those lines just changed. Look at them again first.");
    expect(applied()).toHaveLength(0);
  });
  it("finds the comment by the suggested lines in a copy that has them already", async () => {
    const id = nextId(), a = capture(PLAN.split("\n"), 2, 2);
    sharedOf(W).set(`t.${id}`, { t: "thread", v: 1, path: "plan.txt", ...a, text: "Shorter?", suggest: "beta 2", by: SAM, at: sharedOf(W).clock }, SAM.id);
    disk["plan.txt"] = PLAN.replace("beta line two", "beta 2");
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f7();
    await until(() => expect(notes()).toEqual(["Your copy already has this change."]));
    expect(button("Apply")).toBeUndefined();
  });
  it("lets its writer change it and take it back, and shows an older one as applied before", async () => {
    const id = wrote(W, "plan.txt", 2, "Suggested a change", { suggest: "beta 2", by: ADA }, PLAN, ADA);
    const { textHash } = await import("../src/undo");
    sharedOf(W).set(`a.${id}.bbbbbbbbbb`, { t: "applied", on: id, of: textHash("beta 2"), by: SAM, at: sharedOf(W).clock }, SAM.id);
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f7();
    await press(await vi.waitFor(() => button("Edit", panel() ?? document.createElement("i")) ?? Promise.reject(new Error("no button"))));
    // The words that only stand in for it are not there to edit.
    expect(panel()?.querySelector<HTMLTextAreaElement>(".ed-cm-said textarea")?.value).toBe("");
    expect(code()?.value).toBe("beta 2");
    await type(code(), "beta 22"); await press(button("Save"));
    await until(() => expect(sharedOf(W).entries.get(`t.${id}`)?.value).toMatchObject({ suggest: "beta 22", text: "Suggested a change", by: ADA }));
    await until(() => expect(notes()).toEqual(["Applied by Sam Reyes before it was changed"]));
    await press(button("Edit", panel() ?? document)); await press(button("Remove suggestion"));
    expect(button("Save")?.disabled).toBe(true);
    await type(panel()?.querySelector(".ed-cm-said textarea"), "Never mind"); await press(button("Save"));
    await until(() => expect(root.querySelector(".ed-cm-suggested")).toBeNull());
    expect(sharedOf(W).entries.get(`t.${id}`)?.value).not.toHaveProperty("suggest");
    await press(button("Delete"));
    await press([...document.querySelectorAll<HTMLElement>(".mini-dialog button")].find((b) => text(b) === "Delete"));
    await until(() => expect(sharedOf(W).entries.size).toBe(0));
  });
  it("shows a guest the change and Copy, and no way to apply it", async () => {
    prepare = (r) => { r.readOnly = true; };
    await suggested("beta 2");
    expect(rows()).toEqual(["Removed beta line two", "Added beta 2"]);
    expect(button("Copy")).toBeDefined();
    for (const b of ["Apply", "Suggest a change", "Edit"]) expect(button(b, panel() ?? document), b).toBeUndefined();
  });
  it("applies offline, and tells the others when back", async () => {
    await suggested("beta 2");
    await act(async () => { room().setStatus("offline"); });
    await press(button("Apply"));
    expect(body()).toContain("beta 2");
    expect(applied()).toHaveLength(0);
    await act(async () => { room().setStatus("live"); });
    await until(() => expect(applied()).toHaveLength(1));
  });
  it("keeps the change when the others cannot be told, and says so", async () => {
    await suggested("beta 2");
    room().fail = new Error("no");
    await press(button("Apply"));
    expect(body()).toContain("beta 2");
    expect(mocks.toastError).toHaveBeenLastCalledWith("It is in your copy, but your teammates could not be told");
  });
  it("shows nothing of a suggestion that is not what it should be, and does not apply letters that hide", async () => {
    wrote(W, "plan.txt", 5, "Bad one", { suggest: { html: "<img>" } });
    await suggested("beta\u202E 2");
    expect(threads()).toHaveLength(1);
    expect(rows()).toEqual(["Removed beta line two", "Added beta 2"]);
    expect(notes()).toEqual(["It has letters that don't show, so it can't be applied here."]);
    expect(button("Apply")).toBeUndefined();
  });
  it("undoes nothing in the next workspace", async () => {
    await suggested("beta 2");
    await press(button("Apply"));
    await until(() => expect(applied()).toHaveLength(1));
    scope = scopeOf("workspace", "ws-b"); mocks.context.workspace = "ws-b";
    await say("context", { workspace: "ws-b" });
    await act(async () => { for (const fn of onScope) fn(scope); });
    await until(() => expect(room().scope.key).toBe("w:ws-b"));
    await settle(50);
    await open("plan.txt");
    const now = body();
    await undoPressed();
    expect(body()).toBe(now);
    expect(applied()).toHaveLength(1);
  });
});

describe("a file with comments as one of the team's shared items", () => {
  const named = () => mocks.shown.at(-1) ?? null;
  const link = async (key: string) => { expect(mocks.openers.size).toBe(1); await act(async () => { for (const fn of mocks.openers) await fn(key); }); await settle(40); root.querySelector<HTMLElement>(".cm-content")?.blur(); };
  const front = () => root.querySelector('.tabs .tab[data-on="true"]')?.getAttribute("title") ?? null;

  it("names the file in front by its path only while it has comments", async () => {
    wrote("w:ws-a", "other.txt", 1, "Here");
    await mount(); await open("plan.txt"); await until(() => expect(room().status).toBe("live")); await settle(50);
    expect(mocks.shown).toEqual([]);
    await open("other.txt");
    await until(() => expect(named()).toEqual({ key: "other.txt", title: "other.txt" }));
    await open("plan.txt");
    await until(() => expect(named()).toBeNull());
    const id = wrote("w:ws-a", "plan.txt", 2, "Now it has one"); await arrive();
    await until(() => expect(named()).toEqual({ key: "plan.txt", title: "plan.txt" }));
    sharedOf("w:ws-a").entries.delete(`t.${id}`); await arrive();
    await until(() => expect(named()).toBeNull());
  });
  it("names none once the file is closed, the workspace is left or the switch is off", async () => {
    wrote("w:ws-a", "plan.txt", 2, "Hello");
    const again = async () => { await open("plan.txt"); await until(() => expect(named()).toEqual({ key: "plan.txt", title: "plan.txt" })); };
    await mount(); await again();
    await press(button("Close plan.txt")); await until(() => expect(named()).toBeNull());
    await again();
    scope = scopeOf("workspace", "ws-b"); await act(async () => { for (const fn of onScope) fn(scope); });
    expect(named()).toBeNull();
    scope = scopeOf("workspace"); await act(async () => { for (const fn of onScope) fn(scope); });
    await until(() => expect(named()).not.toBeNull());
    mocks.settings = {}; await say("settings", mocks.settings); await settle(20);
    expect(named()).toBeNull();
  });
  it("never names a file that holds keys, even when a teammate writes comments for it", async () => {
    wrote("w:ws-a", ".env", 1, "Look"); wrote("w:ws-a", "plan.txt", 1, "Hi");
    await mount(); await open(".env"); await settle(50);
    expect(mocks.shown).toEqual([]);
  });
  it("opens the file a teammate's link names, with its comments beside it and nothing counted as read", async () => {
    wrote("w:ws-a", "other.txt", 2, "Over here");
    await mount(); await open("plan.txt");
    expect(panel()).toBeNull();
    await link("other.txt");
    await until(() => expect(front()).toBe("other.txt"));
    await until(() => expect(threads()).toHaveLength(1));
    expect(threads()[0]?.dataset.on).toBeUndefined();
  });
  it("keeps what was typed in the file that was in front", async () => {
    wrote("w:ws-a", "other.txt", 2, "Over here");
    await mount(); await open("plan.txt");
    await act(async () => { editor().dispatch({ changes: { from: 0, insert: "Mine. " } }); });
    await link("other.txt"); await until(() => expect(front()).toBe("other.txt"));
    await open("plan.txt");
    expect(editor().state.doc.toString()).toBe(`Mine. ${PLAN}`);
    expect(mocks.write).not.toHaveBeenCalled();
  });
  it("says when the file is not in this copy, and shows its comments", async () => {
    wrote("w:ws-a", "src/cart.js", 1, "You cannot open this", {}, "x marks\n");
    await mount(); await open("plan.txt"); await link("src/cart.js");
    await until(() => expect(text(panel())).toContain("cart.js is not in your copy of this folder. These are its comments."));
    await until(() => expect(threads()).toHaveLength(1));
    expect(front()).toBe("plan.txt");
    await link("src/none.js");
    await until(() => expect(text(panel())).toContain("none.js is not in your copy of this folder. It has no open comments."));
  });
  it("opens nothing for a key that is no path in the folder, or one that holds keys", async () => {
    await mount(); await open("plan.txt");
    for (const key of ["../plan.txt", "/etc/passwd", ".env", "~/plan.txt", "draft:1", "a/../other.txt", ".ssh/id_rsa"]) await link(key);
    expect(front()).toBe("plan.txt");
    expect(mocks.toast.mock.calls.map(([w]) => w)).toEqual(Array(7).fill("That does not lead to a file you can open here"));
    expect(root.querySelectorAll(".tabs .tab")).toHaveLength(1);
  });
  it("finds a name two computers spell differently, and names it one way", async () => {
    disk["cafe\u0301.txt"] = PLAN;
    wrote("w:ws-a", "caf\u00e9.txt", 1, "Bonjour", {}, PLAN);
    await mount(); await open("plan.txt"); await link("caf\u00e9.txt");
    await until(() => expect(front()).toBe("cafe\u0301.txt"));
    await until(() => expect(named()).toEqual({ key: "caf\u00e9.txt", title: "caf\u00e9.txt" }));
    await until(() => expect(threads()).toHaveLength(1));
  });
  it("opens a link that came before the comments were there, for a guest and offline too", async () => {
    wrote("w:ws-a", "other.txt", 2, "Over here");
    prepare = (r) => { r.readOnly = true; r.status = "offline"; };
    root = document.createElement("div"); document.body.appendChild(root);
    await act(async () => { render(<App />, root); });
    for (const fn of mocks.openers) void fn("other.txt");
    await until(() => expect(front()).toBe("other.txt"));
    await until(() => expect(threads()).toHaveLength(1));
    expect(named()).toEqual({ key: "other.txt", title: "other.txt" });
    root.querySelector<HTMLElement>(".cm-content")?.blur();
  });
  it("opens it as any other file while the switch is off, and opens no shared comments", async () => {
    mocks.settings = {};
    await mount(); await link("other.txt");
    await until(() => expect(front()).toBe("other.txt"));
    await link("gone.txt");
    await until(() => expect(mocks.toast).toHaveBeenCalledExactlyOnceWith("gone.txt is not in your copy of this folder"));
    expect(mine).toHaveLength(0);
    expect(mocks.shown).toEqual([]);
    expect(panel()).toBeNull();
  });
  it("says what teammates can see", async () => {
    wrote("w:ws-a", "plan.txt", 2, "Hello");
    await mount(); await open("plan.txt"); await until(() => expect(count()).toBe("1 comment")); await press(root.querySelector(".ed-comments-count"));
    expect(text(panel()?.querySelector(".ed-cm-foot"))).toBe("Teammates can see that you have this file open, and which line you are on. Its name can also show beside yours in Here now.");
  });
});

describe("what is new in every file", () => {
  const later = { at: 0 };
  beforeEach(() => { later.at = sharedOf("w:ws-a").clock + 60_000; });
  /** Written after the comments were first opened here. */
  const fresh = (path: string, line: number, words: string, body?: string) => { sharedOf("w:ws-a").clock = later.at; return wrote("w:ws-a", path, line, words, { at: later.at }, body ?? disk[path] ?? "x marks\n"); };
  const files = () => [...root.querySelectorAll(".ed-cm-file")].map(text);
  const nextNew = () => key({ key: "F7", shiftKey: true, altKey: true });
  const openThread = () => text(threads().find((t) => t.dataset.on === "true"));
  const front = () => root.querySelector('.tabs .tab[data-on="true"]')?.getAttribute("title");

  it("puts files with something new first, and counts it", async () => {
    disk["aa.txt"] = PLAN; disk["zz.txt"] = PLAN;
    wrote("w:ws-a", "aa.txt", 1, "Old");
    await mount(); await open("plan.txt"); await settle(20);
    await more(); await press([...document.querySelectorAll('[role="menuitem"]')].find((x) => text(x).startsWith("Comments")));
    await until(() => expect(files()).toEqual(["aa.txt1 comment"]));
    expect(button("Next new comment")).toBeUndefined();
    fresh("zz.txt", 1, "New one"); fresh("zz.txt", 2, "New two"); await arrive();
    await until(() => expect(files()).toEqual(["zz.txt2 comments, 2 new", "aa.txt1 comment"]));
    expect(text(root.querySelector(".ed-cm-others"))).toBe("In other files2 newNext new comment");
  });
  it("goes through what is new here, then in the next file, then says there is no more", async () => {
    wrote("w:ws-a", "plan.txt", 1, "Old here");
    await mount(); await open("plan.txt"); await until(() => expect(count()).toBe("1 comment"));
    fresh("plan.txt", 3, "New here"); fresh("other.txt", 2, "New there"); fresh("src/gone.ts", 1, "New elsewhere"); await arrive();
    await until(() => expect(count()).toBe("2 comments, 1 new, 2 new in other files"));
    expect((await nextNew()).defaultPrevented).toBe(true);
    await until(() => expect(openThread()).toContain("New here"));
    expect(front()).toBe("plan.txt");
    await press(button("Next new comment"));
    await until(() => expect(front()).toBe("other.txt"));
    await until(() => expect(openThread()).toContain("New there"));
    root.querySelector<HTMLElement>(".cm-content")?.blur();
    await settle(120);
    expect(text(root.querySelector(".sr-only[role=status]"))).toBe("New comment in other.txt");
    await nextNew();
    await until(() => expect(text(panel())).toContain("gone.ts is not in your copy of this folder"));
    await until(() => expect(openThread()).toContain("New elsewhere"));
    expect(button("Next new comment")).toBeUndefined();
    await nextNew();
    expect(mocks.toast).toHaveBeenLastCalledWith("No new comments");
  });
  it("comes back from a file that is not here to what is new in the open one, and works with no file open", async () => {
    await mount(); await until(() => expect(mine).toHaveLength(1)); await settle(20);
    fresh("src/gone.ts", 1, "New elsewhere"); await arrive();
    await nextNew();
    await until(() => expect(openThread()).toContain("New elsewhere"));
    await press(button("Close comments"));
    await open("plan.txt");
    fresh("src/gone.ts", 1, "Another"); await arrive();
    await nextNew(); await until(() => expect(openThread()).toContain("Another"));
    fresh("plan.txt", 2, "Meanwhile"); await arrive();
    await until(() => expect(button("Next new comment")).toBeDefined());
    await nextNew(); await until(() => expect(openThread()).toContain("Meanwhile"));
    expect(button("Back to the open file")).toBeUndefined();
  });
  it("names the key when F7 finds nothing in this file, and leaves F7 in it", async () => {
    await mount(); await open("plan.txt"); await settle(20);
    fresh("other.txt", 2, "New there"); await arrive();
    await f7();
    expect(mocks.toast.mock.calls.at(-1)?.[0]).toMatch(/^No open comments in this file\. .*F7 goes to the new ones in other files\.$/);
    expect(front()).toBe("plan.txt");
  });
});

const BEN = { id: "u-ben", name: "Ben Ito" };
const LIST = "teamboard.tasks.list.v1", CREATE = "teamboard.task.create.v1", PEOPLE = "teamboard.project.people.v1";
/** The Board app is installed: its people, and the tasks it is given. */
const board = () => {
  const tasks: Record<string, unknown>[] = [];
  mocks.cap.mockResolvedValue({ actions: [LIST, CREATE, PEOPLE].map((id) => ({ id })) });
  mocks.call.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    if (id === PEOPLE) return { people: [{ ...ADA }, { ...SAM }, { ...BEN }] };
    if (id === LIST) return { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [...tasks] };
    if (id === CREATE) { const task = { id: `task_${tasks.length + 1}`, columnId: "todo", ...input }; tasks.push(task); return { task }; }
    throw new Error("no such action");
  });
  return tasks;
};
const box = (label: string) => root.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`);
const typeAt = async (el: HTMLTextAreaElement | null, words: string) => { if (!el) throw new Error("no box"); await act(async () => { el.value = words; el.setSelectionRange(words.length, words.length); el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(10); };
const names = () => [...root.querySelectorAll(".ed-cm-pick")].map((x) => text(x));
const openFirst = async () => { await more(); await press([...document.querySelectorAll('[role="menuitemcheckbox"], [role="menuitem"]')].find((x) => text(x).startsWith("Comments"))); await until(() => expect(threads().length).toBeGreaterThan(0)); await press(threads()[0]?.querySelector(".ed-cm-head")); };
const menuOf = async () => { await press(button("More for this comment")); return [...document.querySelectorAll('[role="menuitem"]')]; };

describe("the Board app comes later", () => {
  it("offers a task as soon as a comment's menu is opened with it there", async () => {
    mocks.cap.mockResolvedValue({ actions: [] });
    wrote("w:ws-a", "plan.txt", 2, "Hello");
    await mount(); await open("plan.txt"); await openFirst();
    expect((await menuOf()).map(text)).toEqual(["Copy link"]);
    board();
    await press(button("More for this comment")); // closes it
    await menuOf();
    await until(() => expect([...document.querySelectorAll('[role="menuitem"]')].map(text)).toEqual(["Make a task", "Copy link"]));
  });
});

describe("naming a teammate", () => {
  it("offers people from the keyboard, says what happens, and sends who it is", async () => {
    board();
    await mount(); await open("plan.txt"); await caret(2); await commentKey();
    await until(() => expect(box("Your comment")).not.toBeNull());
    expect(mocks.call).not.toHaveBeenCalled();
    await typeAt(box("Your comment"), "Please look @");
    await until(() => expect(names()).toEqual(["Ben Ito", "Sam Reyes"]));
    expect(box("Your comment")?.getAttribute("role")).toBe("combobox");
    await key({ key: "ArrowDown" }, box("Your comment") as Element);
    expect(text(root.querySelector('.ed-cm-pick[aria-selected="true"]'))).toBe("Sam Reyes");
    await key({ key: "ArrowUp" }, box("Your comment") as Element);
    await key({ key: "Enter" }, box("Your comment") as Element);
    expect(box("Your comment")?.value).toBe("Please look @Ben Ito ");
    expect(names()).toEqual([]);
    expect(box("Your comment")?.getAttribute("role")).toBeNull();
    expect(text(panel())).toContain("Ben Ito sees it when they open Comments.");
    expect(room().sent.filter((x) => x.op === "set")).toEqual([]);
    await press(button("Post comment"));
    await until(() => expect(room().sent.find((x) => x.op === "set")?.value).toMatchObject({ text: "Please look @Ben Ito", people: [BEN], to: 2 }));
    await until(() => expect(text(root.querySelector(".ed-cm-named"))).toBe("@Ben Ito"));
  });
  it("closes the list with Escape and keeps the words, and takes a press", async () => {
    board(); wrote("w:ws-a", "plan.txt", 2, "Hello");
    await mount(); await open("plan.txt"); await openFirst();
    await typeAt(box("Your reply"), "@s");
    await until(() => expect(names()).toEqual(["Sam Reyes"]));
    await key({ key: "Escape" }, box("Your reply") as Element);
    expect(names()).toEqual([]); expect(panel()).not.toBeNull();
    await typeAt(box("Your reply"), "@sa");
    await act(async () => { root.querySelector(".ed-cm-pick")?.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true })); });
    await press(button("Reply"));
    await until(() => expect(room().sent.filter((x) => x.op === "set").at(-1)?.value).toMatchObject({ t: "reply", text: "@Sam Reyes", people: [SAM] }));
  });
  it("still offers those in the comments without the Board", async () => {
    wrote("w:ws-a", "plan.txt", 2, "Hello");
    await mount(); await open("plan.txt"); await openFirst();
    await typeAt(box("Your reply"), "@");
    await until(() => expect(names()).toEqual(["Sam Reyes"]));
  });
  it("marks what is for me, in More and in the files, those first, until I answer", async () => {
    wrote("w:ws-a", "a-first.txt", 1, "Nothing for you", {}, "x\n");
    const id = wrote("w:ws-a", "other.txt", 2, "See this @Ada Park", { people: [ADA] });
    await mount(); await open("plan.txt");
    await press(root.querySelector('[aria-label="More"]'));
    const row = [...document.querySelectorAll('[role^="menuitem"]')].find((x) => text(x).startsWith("Comments"));
    expect(text(row)).toContain("1 for you");
    await press(row);
    await until(() => expect([...root.querySelectorAll(".ed-cm-file")].map((x) => text(x))).toEqual([expect.stringMatching(/^other.txtFor you/), expect.stringMatching(/^a-first.txt/)]));
    await press(root.querySelector(".ed-cm-file"));
    await until(() => expect(threads()[0]?.dataset.on).toBe("true"));
    expect(text(threads()[0])).toContain("For you");
    await typeAt(box("Your reply"), "Done"); await press(button("Reply"));
    await until(() => expect(text(threads()[0])).not.toContain("For you"));
    expect(threads()[0]?.dataset.thread).toBe(id);
  });
  it("draws a hostile name and hostile people as nothing but text", async () => {
    wrote("w:ws-a", "plan.txt", 2, "Hi @<img src=x>", { people: [{ id: "x", name: "<img src=x>" }] });
    wrote("w:ws-a", "plan.txt", 3, "Hi @Ada Park", { people: { id: ADA.id } });
    await mount(); await open("plan.txt"); await openFirst();
    expect(threads()).toHaveLength(1);
    expect(root.querySelector(".ed-comments img")).toBeNull();
    expect(text(root.querySelector(".ed-cm-named"))).toBe("@<img src=x>");
  });
});

describe("a task from a comment", () => {
  const dialog = () => document.querySelector<HTMLElement>(".mini-dialog");
  const start = async (words = "Round this up\nand test it") => {
    const id = wrote("w:ws-a", "plan.txt", 2, words);
    await mount(); await open("plan.txt"); await openFirst();
    await until(async () => { const rows = await menuOf(); if (!rows.some((x) => text(x) === "Make a task")) { await press(button("More for this comment")); throw new Error("no row"); } await press(rows.find((x) => text(x) === "Make a task")); });
    await until(() => expect(dialog()).not.toBeNull());
    return id;
  };
  it("says what the Board will show, makes it, and everyone sees it", async () => {
    const tasks = board(), id = await start();
    expect(dialog()?.querySelector<HTMLInputElement>("input.inp")?.value).toBe("Round this up");
    expect(text(dialog())).toContain("Everyone who can see the Board in Studio North will see the title, this file's path (plan.txt), the line's number and a link to this comment.");
    await until(() => expect([...(dialog()?.querySelectorAll("option") ?? [])].map((o) => text(o))).toEqual(["No one yet", "Ada Park (you)", "Ben Ito", "Sam Reyes"]));
    expect(tasks).toEqual([]);
    await press(button("Make task"));
    await until(() => expect(dialog()).toBeNull());
    await until(() => expect(document.activeElement).toBe(button("More for this comment")));
    expect(tasks).toEqual([{ id: "task_1", columnId: "todo", title: "Round this up", notes: `From a comment on plan.txt, line 2.\n\nOpen the comment: mini://open?app=dev.mini.editor&item=comment%3A${id}&ws=ws-a` }]);
    expect(text(threads()[0])).toContain("Task made by you");
    await press(button("Open the task on the Board"));
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "task_1" } });
    expect((await menuOf()).map((x) => text(x))).toEqual(["Copy link"]);
  });
  it("sends the lines and the person only when chosen", async () => {
    const tasks = board(); await start();
    await until(() => expect(dialog()?.querySelectorAll("option").length).toBe(4));
    await act(async () => { const s = dialog()?.querySelector("select"); if (s) { s.value = BEN.id; s.dispatchEvent(new Event("change", { bubbles: true })); } });
    await act(async () => { dialog()?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click(); });
    expect(text(dialog())).toContain("the lines above");
    expect(text(dialog())).toContain("Ben Ito will be told it is theirs.");
    await press(button("Make task"));
    await until(() => expect(tasks).toHaveLength(1));
    expect(tasks[0]).toMatchObject({ assignee: "user:u-ben", notes: expect.stringContaining("beta line two") });
  });
  it("still says that no task was made when the form was closed on the way", async () => {
    const tasks = board();
    await start();
    const answer = mocks.call.getMockImplementation();
    let fail = () => {};
    mocks.call.mockImplementation((what: string, input: unknown) => (what === CREATE ? new Promise((_, no) => { fail = () => no(Object.assign(new Error("no"), { code: "forbidden" })); }) : answer?.(what, input)));
    await press(button("Make task"));
    await until(() => expect(text(dialog())).toContain("Making"));
    await settle(30);
    await press([...(dialog()?.querySelectorAll("button") ?? [])].find((b) => text(b) === "Close"));
    expect(dialog()).toBeNull();
    await act(async () => { fail(); });
    await until(() => expect(mocks.toastError).toHaveBeenLastCalledWith("You can't add tasks to this Board."));
    expect(tasks).toEqual([]);
  });
  it("shows a teammate's task arriving, and stops the form", async () => {
    const tasks = board(), id = await start();
    sharedOf("w:ws-a").set(`k.${id}`, { t: "task", on: id, state: "made", task: "task_9", title: "Theirs", by: SAM, at: Date.now() }, SAM.id);
    await arrive();
    await until(() => expect(text(dialog())).toContain("Sam Reyes already made a task from this comment."));
    expect(button("Make task")).toBeUndefined();
    expect(tasks).toEqual([]);
  });
  it("offers none without the Board, or to someone who can only read", async () => {
    wrote("w:ws-a", "plan.txt", 2, "Hello");
    await mount(); await open("plan.txt"); await openFirst();
    expect((await menuOf()).map((x) => text(x))).toEqual(["Copy link"]);
    act(() => render(null, root)); board(); prepare = (r) => { r.readOnly = true; };
    await mount(); await open("plan.txt"); await openFirst(); await settle(30);
    expect((await menuOf()).map((x) => text(x))).toEqual(["Copy link"]);
  });
  it("makes none offline, and puts the form away when the workspace changes", async () => {
    const tasks = board(); await start();
    room().status = "offline";
    await press(button("Make task"));
    await until(() => expect(text(dialog())).toContain("You are offline, so no task was made."));
    scope = scopeOf("workspace", "ws-b"); mocks.context.workspace = "ws-b";
    await act(async () => { for (const fn of onScope) fn(scope); }); await settle(30);
    expect(dialog()).toBeNull();
    expect(tasks).toEqual([]);
  });
});

describe("a link to a comment", () => {
  const follow = async (key: string) => { await act(async () => { for (const fn of mocks.openers) fn(key); }); await settle(30); };
  it("opens the file at the comment, a resolved one too", async () => {
    wrote("w:ws-a", "other.txt", 1, "Not this");
    const id = wrote("w:ws-a", "other.txt", 2, "This one");
    sharedOf("w:ws-a").set(`s.${id}`, { t: "state", on: id, resolved: true, by: SAM, at: 1 }, SAM.id);
    await mount(); await follow(`comment:${id}`);
    await until(() => expect(threads().find((t) => t.dataset.on === "true")?.dataset.thread).toBe(id));
    expect(root.querySelector('.tabs .tab[data-on="true"][title="other.txt"]')).not.toBeNull();
  });
  it("shows it in the panel when the file is not here, and says so when it is gone", async () => {
    const id = wrote("w:ws-a", "gone.txt", 2, "Far away");
    await mount(); await follow(`comment:${id}`);
    await until(() => expect(text(panel())).toContain("Far away"));
    expect(text(panel())).toContain("gone.txt is not in your copy of this folder");
    await follow("comment:ffffffffffffffff");
    expect(mocks.toast).toHaveBeenLastCalledWith("That comment is not here any more");
  });
  it("names the switch when it is off, and the place in a personal workspace", async () => {
    mocks.settings = {};
    await mount(); await follow("comment:ffffffffffffffff");
    await until(() => expect(mocks.toast).toHaveBeenLastCalledWith(expect.stringContaining("Turn on Comments on a line in Settings")));
    mocks.settings = { labsComments: true }; scope = scopeOf("personal"); await say("settings", mocks.settings); await settle(50);
    await follow("comment:ffffffffffffffff");
    await until(() => expect(mocks.toast).toHaveBeenLastCalledWith(expect.stringContaining("team workspace")));
  });
});

describe("what changed", () => {
  it("tells Mini of a comment and of resolving it once they are saved, never what they say", async () => {
    await mount(); await open("plan.txt"); await caret(2); await commentKey();
    await until(() => expect(box("Your comment")).not.toBeNull());
    await typeAt(box("Your comment"), "Secret plan");
    expect(mocks.did).not.toHaveBeenCalled();
    await press(button("Post comment"));
    await until(() => expect(mocks.did.mock.calls).toEqual([["added a comment"]]));
    await press(button("Resolve"));
    await until(() => expect(mocks.did.mock.calls).toEqual([["added a comment"], ["resolved a comment"]]));
  });
  it("says nothing of a teammate's comment, of reopening, or of what was written offline", async () => {
    const id = wrote("w:ws-a", "plan.txt", 2, "Hello");
    sharedOf("w:ws-a").set(`s.${id}`, { t: "state", on: id, resolved: true, by: SAM, at: 1 }, SAM.id);
    wrote("w:ws-a", "plan.txt", 3, "Open one");
    await mount(); await open("plan.txt"); await openFirst();
    await act(async () => { room().setStatus("offline"); });
    await press(button("Resolve")); await settle(30);
    expect(mocks.did).not.toHaveBeenCalled();
  });
});
