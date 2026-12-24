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
  write: vi.fn(), stat: vi.fn(), read: vi.fn(), list: vi.fn(), toast: vi.fn(), toastError: vi.fn(), watch: vi.fn(),
  settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), context: { workspace: "ws-a" }, kept: new Map<string, unknown>(),
  collab: undefined as unknown,
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  fs: mocks, context: mocks.context, handle: () => () => {}, view: {}, ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError },
  kv: { get: async (k: string) => mocks.kept.get(k) ?? null, set: async (k: string, v: unknown) => { mocks.kept.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { mocks.kept.delete(k); } },
  get settings() { return mocks.settings; },
  get collab() { return mocks.collab; },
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
const commentKey = () => key({ code: "KeyC", key: "Ç", shiftKey: true, altKey: true });
const f9 = (shiftKey = false) => key({ key: "F9", shiftKey });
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
  mocks.heard.clear(); mocks.toast.mockClear(); mocks.toastError.mockClear(); mocks.kept.clear(); mocks.context.workspace = "ws-a";
  mocks.settings = { labsComments: true };
  mocks.list.mockImplementation(async () => Object.keys(disk).map((name) => ({ name, kind: "file" })));
  const rel = (p: string) => p.replace(/^.*\//, "");
  mocks.stat.mockImplementation(async (p: string) => { if (!(rel(p) in disk)) throw Object.assign(new Error("not found"), { code: "not_found" }); return { kind: "file", size: 1, mtime: 1 }; });
  mocks.read.mockImplementation(async (p: string) => disk[rel(p)]);
  mocks.write.mockImplementation(async (p: string, t: string) => { disk[rel(p)] = t; });
  mocks.collab = {
    scope: () => scope, onScope: (fn: (s: unknown) => void) => { onScope.add(fn); return () => { onScope.delete(fn); }; },
    room: vi.fn(async (_name: string, opts: { validate: (id: string, v: unknown) => string | null }) => { const r = new FakeRoom(sharedOf(scope.key), scope, opts.validate); prepare(r); mine.push(r); return r; }),
  };
});
afterEach(async () => { act(() => render(null, root)); root.remove(); });

describe("where nobody could read a comment", () => {
  const nothing = async () => {
    expect(root.querySelector(".cm-comments, .ed-comments, .ed-comments-count, .ed-cm-people")).toBeNull();
    expect((await more()).join()).not.toContain("omment");
    expect((await commentKey()).defaultPrevented).toBe(false);
    expect((await f9()).defaultPrevented).toBe(false);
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
    await f9();
    await until(() => expect(threads()[0]?.querySelectorAll(".ed-cm-said")).toHaveLength(3));
    expect([...(threads()[0]?.querySelectorAll(".ed-cm-tag") ?? [])]).toHaveLength(3);
    await until(() => expect(count()).toBe("1 comment"));
    await until(() => expect([...mocks.kept.keys()].some((k) => k.startsWith("mini.editor.comments.seen"))).toBe(true));
  });
  it("answers, resolves, finds it under Resolved and reopens it", async () => {
    const id = wrote("w:ws-a", "plan.txt", 2, "Rename this?");
    await mount(); await open("plan.txt");
    await until(() => expect(marked()).toHaveLength(1));
    await f9();
    await until(() => expect(threads()[0]?.dataset.on).toBe("true"));
    expect(document.activeElement).toBe(threads()[0]?.querySelector(".ed-cm-head"));
    expect(root.querySelector(".cm-commented")?.textContent).toBe("beta line two");
    await type(threads()[0]?.querySelector("textarea"), "Yes, done");
    await press(button("Reply"));
    await until(() => expect(sharedOf("w:ws-a").entries.size).toBe(2));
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
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f9();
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
  it("goes from comment to comment with F9, and opens the pressed mark's", async () => {
    wrote("w:ws-a", "plan.txt", 1, "First"); wrote("w:ws-a", "plan.txt", 5, "Last");
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(2));
    const reading = () => text(threads().find((t) => t.dataset.on === "true")?.querySelector(".ed-cm-words"));
    await caret(3); await f9(); await until(() => expect(reading()).toBe("Last"));
    await f9(); expect(reading()).toBe("First");
    await f9(true); expect(reading()).toBe("Last");
    // happy-dom lays nothing out, so every press is on the first line.
    await act(async () => { root.querySelector(".cm-comment")?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); }); await settle(20);
    expect(reading()).toBe("First");
    await key({ key: "Escape" }, document.activeElement ?? window);
    expect(panel()).toBeNull();
    root.querySelector<HTMLElement>(".cm-content")?.blur();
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
    await until(() => expect(text(panel())).toContain("This file isn't in your copy of the project"));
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
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f9();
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
    await until(() => expect(text(panel())).toContain("You are offline. What you write is sent when you are back."));
    await type(panel()?.querySelector("textarea"), "From the train"); await press(button("Post comment"));
    await until(() => expect(text(threads()[0])).toContain("Not sent yet"));
    expect(sharedOf("w:ws-a").entries.size).toBe(0);
    await act(async () => { room().setStatus("live"); });
    await until(() => expect(text(threads()[0])).not.toContain("Not sent yet"));
    expect(sharedOf("w:ws-a").entries.size).toBe(1);
  });
  it("leaves nothing of one workspace in the next", async () => {
    wrote("w:ws-a", "plan.txt", 2, "In North"); wrote("w:ws-b", "plan.txt", 3, "In South");
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f9();
    await until(() => expect(text(panel())).toContain("In North"));
    const north = room();
    scope = scopeOf("workspace", "ws-b"); mocks.context.workspace = "ws-b";
    await say("context", { workspace: "ws-b" });
    await act(async () => { for (const fn of onScope) fn(scope); });
    await until(() => expect(room()).not.toBe(north));
    expect(north.status).toBe("closed");
    expect(text(root)).not.toContain("In North");
    await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f9();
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
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f9();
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
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f9();
    await until(() => expect(text(panel())).toContain("910 comments resolved over a month ago can be cleared."));
    await press(button("Clear old ones"));
    expect(s.entries.size).toBe(1_821);
    await press(button("Clear them"));
    await until(() => expect([...s.entries.keys()]).toEqual([`t.${fresh}`]));
  });
  it("shows what could not be shared, to try again or let go", async () => {
    prepare = (r) => { r.kept = [{ id: "r.aaaaaaaaaa.bbbbbbbbbb", op: "set", value: { t: "reply", on: "aaaaaaaaaa", text: "Held back", by: ADA, at: 1 }, code: "conflict", at: 1 }]; };
    wrote("w:ws-a", "plan.txt", 2, "Hello");
    await mount(); await open("plan.txt"); await until(() => expect(marked()).toHaveLength(1)); await f9();
    await until(() => expect(text(panel())).toContain("Held back"));
    await press(button("Let it go"));
    await until(() => expect(text(panel())).not.toContain("Held back"));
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
