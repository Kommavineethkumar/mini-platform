// @vitest-environment happy-dom
// Review one file after another, show.changes, and earlier versions of a file (Labs, `labsGitChanges`), through the app over a
// real git folder (gitHost.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { gitHost, refusal } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>,
  toast: vi.fn(), toastError: vi.fn(), send: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), kv: new Map<string, unknown>(),
  launched: null as unknown,
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return mocks.host.fs; }, get git() { return mocks.host.git; },
  kv: { get: async (k: string) => structuredClone(mocks.kv.get(k)), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }, delete: async () => {} },
  context: { workspace: "ws-git" }, handle: () => () => {}, view: {}, intents: { send: mocks.send },
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError, openView: vi.fn() },
  get settings() { return mocks.settings; },
  on: (name: string, fn: (v: unknown) => void) => {
    const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn));
    if (name === "intent" && mocks.launched) { const i = mocks.launched; mocks.launched = null; queueMicrotask(() => fn(i)); }
    return () => { set.delete(fn); };
  },
} }));
vi.setConfig({ testTimeout: 60_000 });
const soon = (fn: () => unknown) => vi.waitFor(fn, { timeout: 15_000 });
// happy-dom fires "selectionchange" synchronously while CodeMirror writes the DOM selection (see reopen.test.tsx).
const dispatchEvent = document.dispatchEvent.bind(document);
document.dispatchEvent = (e: Event) => (e.type === "selectionchange" ? true : dispatchEvent(e));

const TEXT = Array.from({ length: 30 }, (_, i) => `line ${i + 1}\n`).join("");
let root: HTMLDivElement;
const say = async (name: string, v: unknown) => { await act(async () => { for (const fn of [...(mocks.heard.get(name) ?? [])]) fn(v); }); };
const mount = async (settings: Record<string, unknown> = { labsGitChanges: true }) => { mocks.settings = settings; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const key = async (k: string, on: EventTarget | null = document.activeElement, init: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }); await act(async () => { on?.dispatchEvent(e); }); return e; };
const chord = () => key("G", window, { code: "KeyG", altKey: true, shiftKey: true });
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); };
const named = (label: string, within: ParentNode = document) => [...within.querySelectorAll("button, [role=menuitem], [role=tab]")].find((b) => b.textContent?.trim().startsWith(label) || b.getAttribute("aria-label") === label);
const panel = () => root.querySelector<HTMLElement>(".gitc");
const pane = () => root.querySelector<HTMLElement>(".rv");
const rows = () => [...(panel()?.querySelectorAll('[role="option"]') ?? [])].map((r) => r.getAttribute("aria-label") ?? r.textContent);
const file = () => pane()?.querySelector("h2")?.getAttribute("title") ?? null;
const at = () => pane()?.querySelector(".dr[data-at] .tx")?.textContent ?? null;
const showing = async (path: string, line?: string) => { await soon(() => { expect(file()).toBe(path); expect(pane()?.querySelector(".rv-body .diff, .rv-body .center h2, .rv-body .empty-t")).not.toBeNull(); if (line !== undefined) expect(at()).toBe(line); }); };
const front = () => root.querySelector('.tabs .tab[data-on="true"]')?.getAttribute("title") ?? null;
const editor = () => { const el = root.querySelector<HTMLElement>(".cm-editor"); const v = el && EditorView.findFromDOM(el); if (!v) throw new Error("no editor is mounted"); return v; };
const caretLine = () => { const s = editor().state; return s.doc.lineAt(s.selection.main.head).number; };
const open = async (name: string) => { const row = () => root.querySelector<HTMLElement>(`.trow[title="${name}"]`); await soon(() => expect(row()).not.toBeNull()); await press(row()); await soon(() => expect(front()).toBe(name)); };
/** Press Review, not "Review with the Agent". */
const review = async () => { const button = () => [...(panel()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Review"); await soon(() => expect(button()).toBeTruthy()); await press(button()); };
const kept = () => ((mocks.kv.get("editor.looked.v1:ws-git") ?? []) as { path: string }[]).map((t) => t.path).sort();
const fine = async () => { await soon(() => expect(named("Looks fine", pane() as HTMLElement)?.hasAttribute("disabled")).toBe(false)); await press(named("Looks fine", pane() as HTMLElement)); };
const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); };

beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.kv.clear(); mocks.launched = null;
  for (const f of [mocks.toast, mocks.toastError, mocks.send]) f.mockReset();
  mocks.send.mockResolvedValue({ ok: true });
  const h = gitHost(); mocks.host = h;
  h.run("init", "-q", "-b", "main");
  h.put("a.txt", TEXT); h.put("b.txt", TEXT); h.put("gone.txt", "was here\n");
  h.commit("Begin");
});
afterEach(() => { act(() => render(null, root)); root.remove(); mocks.host.end(); });
const change = () => { const h = mocks.host; h.put("a.txt", TEXT.replace("line 12\n", "line twelve\n").replace("line 25\n", "")); h.put("b.txt", `${TEXT}line 31\n`); h.remove("gone.txt"); };

it("goes through the changed files one by one, ticks them, and a later edit takes its tick off by itself", async () => {
  change();
  await mount(); await chord();
  await soon(() => expect(rows()).toHaveLength(3));
  expect(panel()?.textContent).not.toContain("looked at");
  await review();
  expect(panel()).toBeNull();
  await showing("a.txt", "line 12");
  expect(pane()?.textContent).toContain("File 1 of 3");
  expect(pane()?.textContent).toContain("Change 1 of 2");
  (named("Looks fine", pane() as HTMLElement) as HTMLElement | undefined)?.focus();
  await fine();
  await showing("b.txt", "line 31");
  expect(document.activeElement).toBe(pane()?.querySelector(".rv-body")); // the keys go on working after a press
  await fine();
  await showing("gone.txt", "was here");
  expect(named("Edit here", pane() as HTMLElement)).toBeUndefined();
  await fine();
  await soon(() => expect(pane()?.textContent).toContain("All looked at"));
  expect(kept()).toEqual(["a.txt", "b.txt", "gone.txt"]);
  expect(named("Go on to commit")).toBeUndefined();
  await press(named("Done", pane() as HTMLElement));
  expect(pane()).toBeNull();
  // Another edit, from anywhere: that file says so, the others stay ticked.
  mocks.host.put("b.txt", `${TEXT}line 31\nline 32\n`);
  await chord();
  await soon(() => expect(rows()).toEqual(["a.txt, Changed, 1 added, 2 removed, looked at", "b.txt, Changed, 2 added, 0 removed, changed since you looked", "gone.txt, Deleted, 0 added, 1 removed, looked at"]));
  expect(panel()?.querySelector(".fif-status")?.textContent).toContain("2 of 3 looked at");
  await press(named("Go on reviewing", panel() as HTMLElement));
  await showing("b.txt", "line 31");
  expect(pane()?.textContent).toContain("Changed since you looked");
  // Committed: there is nothing left to have looked at, and the ticks are gone with it.
  mocks.host.commit("All of it");
  await back();
  await soon(() => expect(pane()?.textContent).toContain("Nothing has changed since your last commit"));
  await soon(() => expect(kept()).toEqual([]));
});

it("moves by keys while the review has the keyboard, and leaves typing alone", async () => {
  change();
  await mount(); await chord();
  await review();
  await showing("a.txt", "line 12");
  await soon(() => expect(pane()?.contains(document.activeElement)).toBe(true));
  await key("n"); expect(at()).toBe("line 25");
  await key("p"); expect(at()).toBe("line 12");
  await key("ArrowDown"); expect(at()).toBe("line twelve");
  expect((await key("j", window)).defaultPrevented).toBe(false); // not in here: the key is nobody's
  expect(file()).toBe("a.txt");
  await press(named("Tell the Agent", pane() as HTMLElement));
  const field = () => pane()?.querySelector<HTMLInputElement>("input") ?? null;
  await soon(() => expect(document.activeElement).toBe(field()));
  for (const k of ["j", "n", "ArrowDown"]) expect((await key(k)).defaultPrevented).toBe(false);
  expect([file(), at()]).toEqual(["a.txt", "line twelve"]);
  await key("Escape");
  expect(field()).toBeNull();
  await key("j"); await showing("b.txt");
  await key("k"); await showing("a.txt", "line 12");
  await key("Enter"); await showing("b.txt");
  expect(kept()).toEqual(["a.txt"]);
  await key("Escape");
  expect(pane()).toBeNull();
  await soon(() => expect(panel()).not.toBeNull());
});

it("collects notes on lines, and puts them in the Agent's box only on the press", async () => {
  change();
  await mount(); await chord();
  await review();
  await showing("a.txt", "line 12");
  const tell = async (words: string) => {
    await press(named("Tell the Agent", pane() as HTMLElement));
    const el = pane()?.querySelector("input") as HTMLInputElement;
    await act(async () => { el.value = words; el.dispatchEvent(new Event("input", { bubbles: true })); });
    await key("Enter", el);
  };
  await key("ArrowDown"); await tell("Why not a number?");
  expect(pane()?.textContent).toContain("Your note: Why not a number?");
  await key("n"); await tell("Bring this back");
  expect(mocks.send).not.toHaveBeenCalled();
  await press(named("2 notes for the Agent", pane() as HTMLElement));
  expect(pane()?.textContent).toContain("3 files left to look at");
  await press(named("Send 2 notes to the Agent", pane() as HTMLElement));
  const sent = mocks.send.mock.calls[0]?.[0] as { intent: string; data: { prompt: string; attachments: { text: string }[] } };
  expect(sent.intent).toBe("ask.agent");
  expect(sent.data.prompt).toContain("1. a.txt:12: Why not a number?\n2. a.txt, a removed line (line 25 in the last commit): Bring this back");
  expect(sent.data.attachments[0]?.text).toContain("-line 12\n+line twelve\n line 13");
  await soon(() => expect(named("Send", pane() as HTMLElement)).toBeUndefined());
});

it("keeps notes that were not sent when the Editor goes away, until they are sent", async () => {
  change();
  await mount(); await chord(); await review(); await showing("a.txt", "line 12");
  await press(named("Tell the Agent", pane() as HTMLElement));
  const el = pane()?.querySelector("input") as HTMLInputElement;
  await act(async () => { el.value = "Why not a number?"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await key("Enter", el);
  await act(async () => { render(null, root); });
  await mount(); await chord(); await review();
  await soon(() => expect(named("1 note for the Agent", pane() as HTMLElement)).toBeTruthy());
  await press(named("1 note for the Agent", pane() as HTMLElement));
  await press(named("Send 1 note to the Agent", pane() as HTMLElement));
  expect((mocks.send.mock.calls[0]?.[0] as { data: { prompt: string } } | undefined)?.data.prompt).toContain("Why not a number?");
  await soon(() => expect(mocks.kv.get("editor.reviewnotes.v1:ws-git")).toEqual([]));
});

it("leads on to the commit once all is looked at, only where the Editor can commit", async () => {
  mocks.host.put("a.txt", `${TEXT}more\n`);
  await mount({ labsGitChanges: true, labsCommit: true }); await chord();
  const list = (words: string) => [...root.querySelectorAll(".ed-commit button")].find((x) => x.textContent === words);
  await soon(() => expect(list("Review")).toBeTruthy()); await press(list("Review"));
  await showing("a.txt", "more");
  await fine();
  await soon(() => expect(pane()?.textContent).toContain("All looked at"));
  await press(named("Go on to commit", pane() as HTMLElement));
  expect(pane()).toBeNull();
  await soon(() => expect(root.querySelector(".ed-commit")).not.toBeNull());
  // The review takes its place again when it is asked for.
  await soon(() => expect(list("Look again")).toBeTruthy());
  await press(list("Look again"));
  await showing("a.txt", "more");
  expect(root.querySelector(".ed-commit")).toBeNull();
});

it("never offers a note on a file that may hold keys", async () => {
  mocks.host.put(".env", "KEY=1\n");
  await mount(); await chord();
  await review();
  await showing(".env", "KEY=1");
  expect(named("Tell the Agent", pane() as HTMLElement)).toBeUndefined();
  expect(pane()?.textContent).toContain("may hold passwords or keys");
});

it("Edit here opens the file at the marked change, and the status bar leads back", async () => {
  change();
  await mount(); await chord();
  await review();
  await showing("a.txt", "line 12");
  await key("n");
  await press(named("Edit here", pane() as HTMLElement));
  expect(pane()).toBeNull();
  await soon(() => { expect(front()).toBe("a.txt"); expect(caretLine()).toBe(25); });
  await press(named("Back to review"));
  await showing("a.txt");
});

it("show.changes with the switch off: those files first under its title, the rest behind one row, and nothing stays on after", async () => {
  change();
  mocks.launched = { intent: "show.changes", data: { paths: ["b.txt", "same.txt"], title: "Changed by the Agent" } };
  await mount({});
  await soon(() => expect(rows()).toEqual(["b.txt, Changed, 1 added, 0 removed", "Other changes2 files"]));
  expect(panel()?.querySelector(".gitc-head")?.textContent).toBe("Changed by the Agent");
  expect(panel()?.querySelector(".fif-status")?.textContent).toContain("1 file you came to see is the same as in your last commit.");
  // Review looks at what was asked for, and offers the others at its end.
  await review();
  await showing("b.txt");
  expect(pane()?.textContent).toContain("File 1 of 1");
  await fine();
  await soon(() => expect(pane()?.textContent).toContain("2 other files changed too."));
  await press(named("Review the other files", pane() as HTMLElement));
  await showing("a.txt");
  await key("Escape", pane());
  await soon(() => expect(panel()).not.toBeNull());
  const fold = panel()?.querySelector(".gitc-fold"); if (fold) await press(fold);
  expect(rows()).toHaveLength(3);
  await key("Escape", panel());
  const asked = mocks.host.asked.length;
  await back(); expect((await chord()).defaultPrevented).toBe(false);
  expect(mocks.host.asked).toHaveLength(asked);
  // An Editor that is open takes it the same way.
  await say("intent", { intent: "show.changes", data: {} });
  await soon(() => expect(rows()).toHaveLength(3));
});

it("show.changes says plainly when nothing changed, or why git can't be read", async () => {
  await mount({});
  await say("intent", { intent: "show.changes", data: { paths: ["a.txt"] } });
  await soon(() => expect(panel()?.textContent).toContain("Nothing has changed since your last commit"));
  await key("Escape", panel());
  mocks.host.refused.error = refusal("not_found", "that folder is not inside a git repository", { reason: "not_a_repository" });
  await say("intent", { intent: "show.changes", data: { paths: ["a.txt"] } });
  await soon(() => expect(panel()?.textContent).toContain("not kept in git"));
});

const more = async () => { await press(root.querySelector('[aria-label="More"]')); };
it("earlier versions: compares one with now, copies it, and puts it in the editor as one Undo step without saving", async () => {
  const h = mocks.host;
  h.put("a.txt", TEXT.replace("line 3\n", "line three\n")); h.commit("Spell out three");
  h.put("a.txt", TEXT.replace("line 3\n", "line three\n").replace("line 9\n", "line nine\n"));
  await mount(); await open("a.txt");
  await soon(async () => { if (!document.querySelector('[role="menu"]')) await more(); expect(named("Earlier versions")).toBeTruthy(); });
  await press(named("Earlier versions"));
  await soon(() => expect([...(panel()?.querySelectorAll(".ver .n") ?? [])].map((e) => e.textContent)).toEqual(["Spell out three", "Begin"]));
  await key("ArrowDown", panel()?.querySelector('[role="listbox"]'));
  await key("Enter", panel()?.querySelector('[role="listbox"]'));
  await soon(() => expect([...(pane()?.querySelectorAll(".dr:is(.add, .del) .tx") ?? [])].map((r) => r.textContent)).toEqual(["line 3", "line three", "line 9", "line nine"]));
  expect(pane()?.querySelector("h2")?.textContent).toBe("Begin");
  await press(named("Use this version", pane() as HTMLElement));
  expect(pane()).toBeNull();
  expect(editor().state.doc.toString()).toBe(TEXT);
  expect(h.text("a.txt")).toContain("line nine");
  expect(mocks.toast.mock.calls.at(-1)?.[0]).toMatch(/is in the editor, not saved yet$/);
  await act(async () => { undo(editor()); });
  expect(editor().state.doc.toString()).toBe(h.text("a.txt"));
});

it("earlier versions: says why one can't be shown, and that a new file has none", async () => {
  const h = mocks.host;
  h.remove("b.txt"); h.commit("Take b out");
  h.put("b.txt", "again\n"); h.commit("Bring b back");
  h.put("fresh.txt", "new\n");
  await mount(); await open("b.txt");
  await soon(async () => { if (!document.querySelector('[role="menu"]')) await more(); expect(named("Earlier versions")).toBeTruthy(); });
  await press(named("Earlier versions"));
  await soon(() => expect(panel()?.querySelectorAll(".ver")).toHaveLength(3));
  await press(panel()?.querySelectorAll(".ver")[1]);
  await soon(() => expect(pane()?.textContent).toContain("The file was taken out in this version"));
  expect(named("Use this version", pane() as HTMLElement)).toBeUndefined();
  await key("Escape", pane());
  await press(panel()?.querySelectorAll(".ver")[0]);
  await soon(() => expect(pane()?.textContent).toContain("reads the same as the file now"));
  await key("Escape", pane()); await key("Escape", panel());
  await open("fresh.txt"); await more(); await press(named("Earlier versions"));
  await soon(() => expect(panel()?.textContent).toContain("has not been committed yet"));
});
