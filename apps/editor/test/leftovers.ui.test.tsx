// @vitest-environment happy-dom
// The last look before a commit (Labs, `labsCommit`), through the app over a real git folder: the line above Commit, the list, and
// the one question about a password.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { gitHost, refusal } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>, git: {} as Record<string, unknown>, list: null as unknown as (p: string) => Promise<unknown[]>,
  send: vi.fn(), heard: new Map<string, Set<(v: unknown) => void>>(), kept: new Map<string, unknown>(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return { ...mocks.host.fs, list: mocks.list }; },
  get git() { return mocks.git; },
  context: { workspace: "ws-left" }, handle: () => () => {}, view: {}, intents: { send: mocks.send },
  ui: { setTitle: () => {}, toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
  settings: { labsCommit: true },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => mocks.kept.get(k), set: async (k: string, v: unknown) => { mocks.kept.set(k, v); }, delete: async (k: string) => { mocks.kept.delete(k); }, list: async () => [] },
} }));
vi.setConfig({ testTimeout: 40_000 });
const soon = <T,>(fn: () => T) => vi.waitFor(fn, { timeout: 8_000 });

let root: HTMLDivElement;
const h = () => mocks.host;
const commit = async (o: { message: string; paths?: string[] }) => { execFileSync("git", ["-C", h().dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", o.message, ...(o.paths ? ["--", ...o.paths] : [])], { stdio: "pipe" }); return { short: h().run("rev-parse", "--short", "HEAD").trim() }; };
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); };
const key = async (el: EventTarget, init: KeyboardEventInit) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); }); };
const view = () => root.querySelector<HTMLElement>(".ed-commit");
const btn = (words: string) => [...root.querySelectorAll<HTMLButtonElement>(".ed-commit .btn")].find((b) => b.textContent?.startsWith(words));
const line = () => root.querySelector<HTMLElement>(".lo-line");
const lineSays = (words: string) => soon(() => expect(line()?.textContent).toBe(words));
const rows = () => [...root.querySelectorAll<HTMLElement>(".lo-list li")].map((r) => [...r.querySelectorAll(".run-row span")].map((x) => x.textContent).join(" | "));
const ask = () => root.querySelector<HTMLElement>(".lo-ask");
const write = async (text: string) => { await act(async () => { const b = root.querySelector<HTMLTextAreaElement>(".gc-msg"); if (b) { b.value = text; b.dispatchEvent(new Event("input", { bubbles: true })); } }); };
const goCommit = async () => { await soon(() => expect(root.querySelector<HTMLButtonElement>(".gc-go .btn")?.disabled).toBe(false)); await press(root.querySelector(".gc-go .btn")); };
const chord = () => key(window, { key: "C", code: "KeyC", altKey: true, shiftKey: true });
const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); };
const start = async () => { await act(async () => { render(<App />, root); }); await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toContain("changed")); await chord(); await soon(() => expect(root.querySelector(".gc-row")).not.toBeNull()); };
const done = (words: string) => soon(() => expect(root.querySelector(".gc-said")?.textContent).toContain(words));
const log = () => h().run("log", "--format=%s").trim().split("\n");

const CART = Array.from({ length: 12 }, (_, i) => `export const n${i + 1} = ${i + 1};\n`).join(""), SECRET = "tr0ub4dor", PASS = `const pass${"word"} = "${SECRET}";\n`;
beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.kept.clear(); mocks.send.mockReset();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const host = gitHost(); mocks.host = host;
  host.run("init", "-q", "-b", "main"); host.put("src/cart.ts", CART); host.put("src/db.ts", "export const m = 1;\n"); host.commit("start");
  const at = (p: string) => join(host.dir, p.replace(/^\$\{workspace\}/, ""));
  mocks.list = async (p) => { if (!existsSync(at(p))) throw refusal("not_found", "gone"); return readdirSync(at(p), { withFileTypes: true }).filter((e) => p.endsWith(".git") || e.name !== ".git").map((e) => ({ name: e.name, path: e.name, kind: e.isDirectory() ? "dir" : "file", size: 1, mtime: statSync(join(at(p), e.name)).mtimeMs })); };
  mocks.git = { ...host.git, commit, stage: async (o: { paths: string[] }) => { host.run("add", "-A", "--", ...o.paths); }, unstage: async (o: { paths: string[] }) => { host.run("reset", "-q", "--", ...o.paths); } };
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); mocks.host.end(); vi.unstubAllGlobals(); });

it("one line above Commit; its list opens the place, each can be waved off, and nothing of it holds a commit back", async () => {
  h().put("src/cart.ts", `${CART}console.log(n1);\n// TODO: round\n`);
  await start(); await lineSays("2 things to look at: a console.log and a TODO");
  expect([line()?.getAttribute("aria-expanded"), rows()]).toEqual(["false", []]);
  await press(line());
  expect(rows()).toEqual(["console.log | cart.ts, line 13", "TODO: round | cart.ts, line 14"]);
  await press(root.querySelector(".lo-list .run-row"));
  await soon(() => expect(view()).toBeNull());
  const v = EditorView.findFromDOM(root.querySelector<HTMLElement>(".cm-editor") as HTMLElement);
  await soon(() => expect(v?.state.doc.lineAt(v.state.selection.main.head).number).toBe(13));

  await chord(); await lineSays("2 things to look at: a console.log and a TODO"); await press(line());
  await press(root.querySelector('.lo-fine[aria-label="It\'s fine: console.log, cart.ts, line 13"]'));
  await lineSays("1 thing to look at: a TODO");
  await soon(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("It's fine: TODO: round, cart.ts, line 14"));
  // Waved off stays so while the view is closed, and for a line that moved.
  await chord(); h().put("src/cart.ts", `// top\n${CART}console.log(n1);\n// TODO: round\n`); await chord(); await back();
  await lineSays("1 thing to look at: a TODO");
  await write("Count"); await goCommit(); await done("Committed 1 file to main.");
  expect([log()[0], line(), ask()]).toEqual(["Count", null, null]);
  // The next commit starts anew.
  h().put("src/db.ts", "export const m = 1;\nconsole.log(m);\n"); await back();
  await lineSays("1 thing to look at: a console.log");
});

it("Esc steps back one thing at a time: the list to its line, the question to the message, then Changes closes", async () => {
  h().put("src/db.ts", `export const m = 1;\n${PASS}`);
  await start(); await lineSays("1 thing to look at: what looks like a password");
  // Said beside the button: inside one a screen reader hears it only on the button itself.
  expect([line()?.querySelector("[role=status]"), line()?.previousElementSibling?.getAttribute("role"), line()?.previousElementSibling?.textContent]).toEqual([null, "status", line()?.textContent]);
  await press(line());
  const row = root.querySelector<HTMLElement>(".lo-list .run-row"); row?.focus();
  await key(row as Element, { key: "Escape" });
  expect([rows(), !!view(), document.activeElement]).toEqual([[], true, line()]);
  await write("Connect"); await goCommit(); await soon(() => expect(document.activeElement?.textContent).toBe("Don't commit yet"));
  await key(document.activeElement as Element, { key: "Escape" });
  expect([ask(), !!view(), document.activeElement?.className, log()[0]]).toEqual([null, true, "inp gc-msg", "start"]);
  await key(document.activeElement as Element, { key: "Escape" });
  await soon(() => expect(view()).toBeNull());
});

it("fixed on disk, or the file unticked: the line goes", async () => {
  h().put("src/cart.ts", `${CART}debugger;\n`); h().put("src/db.ts", "export const m = 2;\n"); h().put(".env", "PORT=1\n");
  await start(); await lineSays("2 things to look at: a debugger line and a file that usually stays out of git");
  await press(line()); await press(btn("Leave out"));
  await lineSays("1 thing to look at: a debugger line");
  expect(root.querySelector('.gc-row[title=".env"]')?.getAttribute("aria-checked")).toBe("false");
  h().put("src/cart.ts", `${CART}export {};\n`); await back();
  await soon(() => expect(line()).toBeNull());
});

it("a password: Commit asks once, in place, without its value; not yet, then anyway", async () => {
  h().put("src/db.ts", `export const m = 1;\n${PASS}`);
  await start(); await lineSays("1 thing to look at: what looks like a password");
  await write("Connect"); await goCommit();
  await soon(() => expect(ask()?.querySelector("p")?.textContent).toBe("This looks like a password. Commit it anyway?"));
  expect(rows()).toEqual(["db.ts, line 2"]);
  expect([log()[0], root.querySelector(".gc-go"), document.activeElement?.textContent]).toEqual(["start", null, "Don't commit yet"]);
  // Pressing on with the shortcut is no yes.
  await key(root.querySelector(".gc-msg") as Element, { key: "Enter", ctrlKey: true });
  expect([log()[0], !!ask()]).toEqual(["start", true]);
  expect((root.querySelector(".gc-foot") as HTMLElement).outerHTML).not.toContain(SECRET);
  await press(btn("Don't commit yet"));
  expect([ask(), !!line()]).toEqual([null, true]);
  await goCommit(); await soon(() => expect(ask()).not.toBeNull());
  await press(btn("Commit anyway")); await done("Committed 1 file to main.");
  expect(log()[0]).toBe("Connect");
  expect([JSON.stringify([...mocks.kept]), mocks.send.mock.calls]).toEqual([expect.not.stringContaining(SECRET), []]);
});

it("waved off before, a password is not asked about; and one that is fixed while it asks is not asked about any more", async () => {
  h().put("src/db.ts", `export const m = 1;\n${PASS}`);
  await start(); await lineSays("1 thing to look at: what looks like a password");
  await write("Connect"); await goCommit(); await soon(() => expect(ask()).not.toBeNull());
  h().put("src/db.ts", "export const m = 3;\n"); await back();
  await soon(() => expect([ask(), line(), !!root.querySelector(".gc-go")]).toEqual([null, null, true]));
  h().put("src/db.ts", `export const m = 1;\n${PASS}`); await back();
  await lineSays("1 thing to look at: what looks like a password"); await press(line()); await press(btn("It's fine"));
  await soon(() => expect(line()).toBeNull());
  await goCommit(); await done("Committed 1 file to main.");
});

it("a password that was typed and not saved yet is asked about too; a look that fails stops nothing", async () => {
  h().put("src/cart.ts", `${CART}export {};\n`);
  await act(async () => { render(<App />, root); });
  await soon(() => expect(root.querySelector('[data-path="src"]')).not.toBeNull()); await press(root.querySelector('[data-path="src"]'));
  await soon(() => expect(root.querySelector('[data-path="src/cart.ts"]')).not.toBeNull()); await press(root.querySelector('[data-path="src/cart.ts"]'));
  await soon(() => expect(root.querySelector(".cm-editor")).not.toBeNull());
  await act(async () => { await new Promise((ok) => setTimeout(ok, 60)); });
  const v = EditorView.findFromDOM(root.querySelector<HTMLElement>(".cm-editor") as HTMLElement);
  await act(async () => { v?.contentDOM.blur(); v?.dispatch({ changes: { from: 0, insert: PASS } }); });
  await chord(); await soon(() => expect(root.querySelector(".gc-row")).not.toBeNull());
  await write("Count"); await goCommit();
  await soon(() => expect(ask()?.textContent).toContain("Commit it anyway?cart.ts, line 1"));
  expect(log()[0]).toBe("start");
  await press(btn("Don't commit yet"));
  const diff = mocks.git.diff as (o: { stat?: boolean }) => Promise<unknown>;
  mocks.git.diff = async (o: { stat?: boolean }) => { if (!o.stat) throw new Error("no"); return diff(o); };
  await goCommit(); await done("Committed 1 file to main.");
});
