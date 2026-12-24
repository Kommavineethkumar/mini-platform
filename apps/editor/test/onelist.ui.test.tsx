// @vitest-environment happy-dom
// Changes since your last commit (`labsGitChanges`) and Review and commit (`labsCommit`) both on: one list, one way from what was
// looked at to the message and back, and git asked once for the two. Through the app, over a real git folder (gitHost.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { gitHost } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>,
  toast: vi.fn(), toastError: vi.fn(), send: vi.fn(), settings: {} as Record<string, unknown>, heard: new Map<string, Set<(v: unknown) => void>>(), kv: new Map<string, unknown>(),
  launched: null as unknown,
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return mocks.host.fs; },
  get git() {
    const h = mocks.host;
    return { ...h.git, stage: async (o: { paths: string[] }) => { h.run("add", "--", ...o.paths); }, unstage: async (o: { paths: string[] }) => { h.run("reset", "-q", "--", ...o.paths); },
      commit: async (o: { message: string; paths?: string[] }) => { h.run("commit", "-qm", o.message, "--", ...(o.paths ?? [])); return { short: h.run("rev-parse", "--short", "HEAD").trim() }; } };
  },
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
const mount = async (settings: Record<string, unknown> = { labsGitChanges: true, labsCommit: true }) => { mocks.settings = settings; root = document.createElement("div"); document.body.appendChild(root); await act(async () => { render(<App />, root); }); };
const key = async (k: string, on: EventTarget | null = document.activeElement, init: KeyboardEventInit = {}) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }); await act(async () => { on?.dispatchEvent(e); }); return e; };
const chord = () => key("G", window, { code: "KeyG", altKey: true, shiftKey: true });
const press = async (el: Element | null | undefined) => { if (!el) throw new Error("nothing to press"); await act(async () => { (el as HTMLElement).click(); }); };
const named = (label: string, within: ParentNode = document) => [...within.querySelectorAll("button, [role=menuitem], [role=tab]")].find((b) => b.textContent?.trim().startsWith(label) || b.getAttribute("aria-label") === label);
const pane = () => root.querySelector<HTMLElement>(".rv");
const file = () => pane()?.querySelector("h2")?.getAttribute("title") ?? null;
const at = () => pane()?.querySelector(".dr[data-at] .tx")?.textContent ?? null;
const showing = async (path: string, line?: string) => { await soon(() => { expect(file()).toBe(path); expect(pane()?.querySelector(".rv-body .diff, .rv-body .center h2, .rv-body .empty-t")).not.toBeNull(); if (line !== undefined) expect(at()).toBe(line); }); };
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

const view = () => root.querySelector<HTMLElement>(".ed-commit");
const rows = () => [...(view()?.querySelectorAll('[role="option"]') ?? [])];
const says = () => rows().map((r) => r.getAttribute("aria-label"));
const ticks = () => rows().filter((r) => r.getAttribute("aria-checked") === "true").map((r) => r.getAttribute("title"));
const list = async (n = 3) => { await soon(() => { expect(rows()).toHaveLength(n); expect(named("Untick all", view() as HTMLElement) ?? named("Tick all", view() as HTMLElement) ?? n === 1).toBeTruthy(); }); };
/** Press the button of exactly this name: "Review", not "Review with the Agent". */
const inList = (label: string) => [...(view()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label);
const go = async (label: string) => { await soon(() => expect(inList(label)).toBeTruthy()); await press(inList(label)); };
const lists = () => root.querySelectorAll(".ed-commit, .gitc").length;

it("Shift+Alt+G and the status bar open the same list, and More has no second row for it", async () => {
  change();
  await mount(); await chord(); await list();
  expect([lists(), root.querySelector(".gitc")]).toEqual([1, null]);
  await press(root.querySelector(".ed-branch")); expect(view()).toBeNull();
  await press(root.querySelector(".ed-branch")); await list();
  await key("Escape", view()); expect(lists()).toBe(0);
  await press(named("More")); expect(named("Changed files")).toBeUndefined();
});

it("one switch alone keeps its own list and row", async () => {
  change();
  await mount({ labsGitChanges: true });
  await press(named("More")); await soon(() => expect(named("Changed files")).toBeTruthy()); await press(named("Changed files"));
  await soon(() => expect(root.querySelectorAll('.gitc [role="option"]')).toHaveLength(3));
  expect([view(), root.querySelector(".ed-branch")]).toEqual([null, null]);
  await act(() => render(null, root)); root.remove();
  await mount({ labsCommit: true, labsGitChanges: false }); // switched off by the person: without a choice it comes along
  expect((await chord()).defaultPrevented).toBe(false);
  await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toBe("main, 3 changed"));
  await press(root.querySelector(".ed-branch")); await list();
  expect([inList("Review"), inList("Review with the Agent"), root.querySelector(".gitc")]).toEqual([undefined, undefined, null]);
});

it("Review and commit alone brings the review along, in its one list", async () => {
  change();
  await mount({ labsCommit: true }); await chord(); await list();
  expect([lists(), root.querySelector(".gitc")]).toEqual([1, null]);
  await go("Review"); await showing("a.txt"); await fine(); await showing("b.txt");
  await key("Escape", pane()); await list();
  expect(view()?.textContent).toContain("1 of 3 looked at");
});

it("looking at a file ticks nothing by itself: the list says what was looked at, and a press puts only that in the commit", async () => {
  change();
  await mount(); await chord(); await list();
  expect(ticks()).toEqual(["a.txt", "b.txt", "gone.txt"]);
  expect(view()?.textContent).not.toContain("looked at");
  await go("Review");
  expect(view()).toBeNull();
  await showing("a.txt"); await fine();
  await showing("b.txt");
  await key("Escape", pane()); await list();
  expect(rows().find((r) => r.getAttribute("aria-selected") === "true")?.getAttribute("title")).toBe("b.txt"); // the one the review was at
  expect(says()).toEqual(["a.txt, changed, 1 line added, 2 lines removed, ticked, looked at", "b.txt, changed, 1 line added, ticked", "gone.txt, deleted, 1 line removed, ticked"]);
  expect(view()?.textContent).toContain("1 of 3 looked at");
  await go("Tick only that one");
  expect(ticks()).toEqual(["a.txt"]);
  expect(view()?.textContent).toContain("1 of 3 looked at, and only that one is ticked");
  expect(named("Tick only", view() as HTMLElement)).toBeUndefined();
  // The tick for the commit is the person's: taking it off does not forget that the file was looked at.
  await press(rows()[0]?.querySelector(".gc-tick")); expect(ticks()).toEqual([]);
  expect(view()?.textContent).toContain("1 of 3 looked at");
  // An edit from anywhere: looked at no longer holds.
  mocks.host.put("a.txt", "other\n"); await back();
  await soon(() => expect(says()[0]).toContain("changed since you looked"));
  expect(view()?.textContent).not.toContain("looked at");
  await go("Review"); await showing("a.txt");
});

it("from All looked at to the message with the keyboard in it, back to the review, and a commit of exactly the ticked files", async () => {
  change();
  await mount(); await chord(); await list(); await go("Review");
  for (const f of ["a.txt", "b.txt", "gone.txt"]) { await showing(f); await fine(); }
  await soon(() => expect(pane()?.textContent).toContain("All looked at"));
  await press(named("Go on to commit", pane() as HTMLElement));
  expect(pane()).toBeNull();
  await list();
  const box = view()?.querySelector("textarea") as HTMLTextAreaElement;
  await soon(() => expect(document.activeElement).toBe(box));
  expect([box.value, box.placeholder]).toEqual(["", "What changed, and why. For example: Update a.txt, b.txt and gone.txt"]);
  expect(view()?.textContent).toContain("All looked at");
  await go("Look again"); await showing("a.txt"); await key("Escape", pane()); await list();
  await press(rows()[1]?.querySelector(".gc-tick"));
  const again = view()?.querySelector("textarea") as HTMLTextAreaElement;
  expect(again.placeholder).toContain("For example: Update a.txt and gone.txt");
  await act(async () => { again.value = "Say it"; again.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(named("Commit 2 files", view() as HTMLElement));
  await soon(() => expect(view()?.querySelector(".gc-said")?.textContent).toBe("Committed 2 files to main. 1 file left.Take back")); // and its button
  expect(mocks.host.run("show", "--format=%s", "--name-only", "HEAD").trim().split(/\n+/)).toEqual(["Say it", "a.txt", "gone.txt"]);
  await soon(() => expect(ticks()).toEqual([]));
  await soon(() => expect(view()?.textContent).toContain("All looked at")); // b.txt was, and what is committed needs none
});

it("asks git once for the two of them: on opening, on coming back, and after a save", async () => {
  change();
  await mount();
  await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toBe("main, 3 changed"));
  const asked = (op: string) => mocks.host.asked.filter((a) => a === op).length;
  expect(asked("status")).toBe(1);
  await back(); await soon(() => expect(asked("status")).toBe(2));
  await act(async () => { await new Promise((ok) => setTimeout(ok, 100)); });
  expect([asked("status"), asked("diff stat")]).toEqual([2, 0]);
  await chord(); await list(); await soon(() => expect(says()[0]).toContain("added"));
  await act(async () => { await new Promise((ok) => setTimeout(ok, 100)); });
  expect([asked("status"), asked("diff stat")]).toEqual([3, 1]);
  await go("Review"); await showing("a.txt");
  expect(pane()?.textContent).toContain("File 1 of 3");
  expect([asked("status"), asked("diff stat")]).toEqual([3, 1]);
});

it("show.changes: those files first under its title in the same list, and the review goes through them", async () => {
  change();
  mocks.launched = { intent: "show.changes", data: { paths: ["b.txt", "same.txt"], title: "Changed by the Agent" } };
  await mount(); await list();
  expect(root.querySelector(".gitc")).toBeNull();
  await soon(() => expect([...(view()?.querySelectorAll(".gc-group") ?? [])].map((g) => g.textContent)).toEqual(["Changed by the Agent", "Other changes"]));
  expect(rows().map((r) => r.getAttribute("title"))).toEqual(["b.txt", "a.txt", "gone.txt"]);
  expect(view()?.querySelector(".gc-path")?.getAttribute("title") ?? "b.txt").toBe("b.txt");
  await soon(() => expect(view()?.textContent).toContain("1 file you came to see is the same as in your last commit."));
  await go("Review"); await showing("b.txt");
  expect(pane()?.textContent).toContain("File 1 of 1");
  await fine();
  await soon(() => expect(pane()?.textContent).toContain("2 other files changed too."));
  await press(named("Go on to commit", pane() as HTMLElement)); await list();
  expect(view()?.querySelectorAll(".gc-group")).toHaveLength(2);
  await go("Tick only that one"); expect(ticks()).toEqual(["b.txt"]);
  // Closed and opened again: an ordinary list.
  await key("Escape", view()); await chord(); await list();
  expect(view()?.querySelectorAll(".gc-group")).toHaveLength(0);
});

it("a long list can be narrowed down by typing, which changes no tick", async () => {
  for (let i = 0; i < 24; i++) mocks.host.put(`src/f${i}.ts`, "x\n");
  await mount(); await chord(); await list(24);
  const field = view()?.querySelector<HTMLInputElement>(".gc-find input") as HTMLInputElement;
  await act(async () => { field.value = "f23"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(rows().map((r) => r.getAttribute("title"))).toEqual(["src/f23.ts"]);
  expect(named("Commit 24 files", view() as HTMLElement)).toBeTruthy();
  await key("Escape", field); expect(rows()).toHaveLength(24);
});

it("the other switch flipped while the list is open: one list stays, or none", async () => {
  change();
  await mount(); await chord(); await list();
  mocks.settings = { labsCommit: true, labsGitChanges: false }; await say("settings", mocks.settings);
  await soon(() => expect(inList("Review")).toBeUndefined());
  expect(rows()).toHaveLength(3);
  mocks.settings = { labsGitChanges: true }; await say("settings", mocks.settings);
  await soon(() => expect(lists()).toBe(0));
  await chord(); await soon(() => expect(root.querySelectorAll('.gitc [role="option"]')).toHaveLength(3));
  mocks.settings = { labsGitChanges: true, labsCommit: true }; await say("settings", mocks.settings);
  await soon(() => expect(lists()).toBe(0));
  await chord(); await list(); expect(lists()).toBe(1);
});

it("More keeps to ten rows with the coding switches on; the rows with a key of their own wait behind More… and are all there", async () => {
  change();
  await mount({ labsGitChanges: true, labsCommit: true, labsRunErrors: true, labsRun: true, labsNames: true, labsParts: true, labsLines: true, labsTwoFiles: true });
  const inTree = () => root.querySelector('.trow[title="a.txt"]');
  await soon(() => expect(inTree()).not.toBeNull());
  await press(inTree());
  await soon(() => { expect(root.querySelector(".cm-content")).not.toBeNull(); expect(root.querySelector(".ed-branch")?.textContent).toBe("main, 3 changed"); });
  await press(named("More"));
  const menu = () => [...document.querySelectorAll('[role="menuitem"]')].map((r) => r.querySelector(".t")?.textContent ?? "");
  await soon(() => expect(menu()).toContain("Earlier versions"));
  expect(menu().length).toBeLessThanOrEqual(10);
  // What has no other way in by keyboard stays in sight.
  for (const kept of ["Find in files", "Earlier versions", "Sort and tidy lines"]) expect(menu()).toContain(kept);
  const before = menu();
  await press(named("More…"));
  expect(menu().length).toBeGreaterThan(before.length);
  for (const waited of ["Go to line", "Find a name", "New file", "Keyboard shortcuts", "Rename file"]) expect(menu()).toContain(waited);
});
