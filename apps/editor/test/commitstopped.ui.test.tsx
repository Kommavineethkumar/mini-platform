// @vitest-environment happy-dom
// From "a check stopped this commit" to committed (Labs, `labsCommit`), through the app over a real git folder with real hooks.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EditorView } from "@codemirror/view";
import { App } from "../src/App";
import { gitHost, refusal } from "./gitHost";

const mocks = vi.hoisted(() => ({
  host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>, git: {} as Record<string, unknown>, list: null as unknown as (p: string) => Promise<unknown[]>,
  toast: vi.fn(), toastError: vi.fn(), send: vi.fn(), heard: new Map<string, Set<(v: unknown) => void>>(), kept: new Map<string, unknown>(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return { ...mocks.host.fs, list: mocks.list }; },
  get git() { return mocks.git; },
  context: { workspace: "ws-hook" }, handle: () => () => {}, view: {}, intents: { send: mocks.send },
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError, openView: vi.fn() },
  settings: { labsCommit: true },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => mocks.kept.get(k), set: async (k: string, v: unknown) => { mocks.kept.set(k, v); }, delete: async (k: string) => { mocks.kept.delete(k); }, list: async () => [] },
} }));
vi.setConfig({ testTimeout: 40_000 });
const soon = <T,>(fn: () => T) => vi.waitFor(fn, { timeout: 8_000 });

let root: HTMLDivElement;
const h = () => mocks.host;
const hook = (name: string, body: string) => { const dir = join(h().dir, ".git/hooks"); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`); chmodSync(join(dir, name), 0o755); };
/** The host's `commit` (crates/mini-caps/src/git.rs): the message, the paths, and on a refusal what was printed. */
const commit = async (o: { message: string; paths?: string[] }) => {
  try { execFileSync("git", ["-C", h().dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", o.message, ...(o.paths ? ["--", ...o.paths] : [])], { encoding: "utf8", stdio: "pipe" }); }
  catch (e) { const x = e as { stderr: string; status: number }; throw refusal("conflict", `git: ${x.stderr.split("\n")[0]}`, { stderr: x.stderr.slice(0, 4000), code: x.status }); }
  return { short: h().run("rev-parse", "--short", "HEAD").trim() };
};
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); };
const key = async (el: EventTarget, init: KeyboardEventInit) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); }); };
const view = () => root.querySelector<HTMLElement>(".ed-commit");
const said = () => root.querySelector(".gc-said")?.textContent ?? "";
const says = (words: string) => soon(() => expect(said()).toContain(words));
const btn = (words: string) => [...root.querySelectorAll<HTMLButtonElement>(".ed-commit .btn")].find((b) => b.textContent?.startsWith(words));
const box = () => root.querySelector<HTMLTextAreaElement>(".gc-msg");
const write = async (text: string) => { await act(async () => { const b = box(); if (b) { b.value = text; b.dispatchEvent(new Event("input", { bubbles: true })); } }); };
const goCommit = async () => { await soon(() => expect(root.querySelector<HTMLButtonElement>(".gc-go .btn")?.disabled).toBe(false)); await press(root.querySelector(".gc-go .btn")); };
const chord = () => key(window, { key: "C", code: "KeyC", altKey: true, shiftKey: true });
const start = async () => {
  await act(async () => { render(<App />, root); });
  await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toContain("changed"));
  await chord();
  await soon(() => expect(root.querySelector(".gc-row")).not.toBeNull());
};
const caretLine = () => { const el = root.querySelector<HTMLElement>(".cm-editor"), v = el && EditorView.findFromDOM(el); return v ? v.state.doc.lineAt(v.state.selection.main.head).number : null; };
const back = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); };
const log = () => h().run("log", "--format=%s").trim().split("\n");

const CART = Array.from({ length: 20 }, (_, i) => `export const n${i + 1} = ${i + 1};\n`).join("");
beforeEach(() => {
  localStorage.clear(); mocks.heard.clear(); mocks.kept.clear();
  for (const f of [mocks.toast, mocks.toastError, mocks.send]) f.mockReset();
  mocks.send.mockResolvedValue({ ok: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const host = gitHost(); mocks.host = host;
  host.run("init", "-q", "-b", "main");
  host.put("src/cart.ts", CART); host.put("src/money.ts", "export const m = 1;\n");
  host.commit("start");
  const at = (p: string) => join(host.dir, p.replace(/^\$\{workspace\}/, ""));
  mocks.list = async (p) => { if (!existsSync(at(p))) throw refusal("not_found", "gone"); return readdirSync(at(p), { withFileTypes: true }).filter((e) => p.endsWith(".git") || e.name !== ".git").map((e) => ({ name: e.name, path: e.name, kind: e.isDirectory() ? "dir" : "file", size: 1, mtime: statSync(join(at(p), e.name)).mtimeMs })); };
  mocks.git = { ...host.git, commit, stage: async (o: { paths: string[] }) => { host.run("add", "-A", "--", ...o.paths); }, unstage: async (o: { paths: string[] }) => { host.run("reset", "-q", "--", ...o.paths); } };
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); mocks.host.end(); vi.unstubAllGlobals(); });

it("a check of the files: the places it names open at their line, F8 goes on, and once they are fixed the same button commits", async () => {
  hook("pre-commit", `if grep -q BAD src/cart.ts; then echo "src/cart.ts(11,3): error TS2322: Type 'string' is not assignable to type 'number'."; echo "src/cart.ts(17,5): error TS2304: Cannot find name 'cents'."; exit 1; fi`);
  h().put("src/cart.ts", `${CART}// BAD\n`);
  await start(); await write("Count the cart"); await goCommit();
  await says("A check that runs before each commit stopped this one, so nothing was committed.");
  await says("It names 2 places in src/cart.ts.");
  const places = () => [...root.querySelectorAll<HTMLElement>(".gc-places button")];
  expect(places().map((p) => p.textContent)).toEqual(["Line 11Type 'string' is not assignable to type 'number'. (TS2322)", "Line 17Cannot find name 'cents'. (TS2304)"]);
  expect(said()).not.toContain("Files changed since");
  await press(places()[0]);
  await soon(() => expect([view(), caretLine()]).toEqual([null, 11]));
  await key(window, { key: "F8" });
  await soon(() => expect(caretLine()).toBe(17));
  expect(root.querySelector(".status")?.textContent).toContain("2 of 2");

  // Back in the view everything is as it was; the fix is saved, and the box says so.
  await chord();
  await says("It names 2 places in src/cart.ts.");
  expect(box()?.value).toBe("Count the cart");
  h().put("src/cart.ts", `${CART}// good\n`);
  await back();
  await says("Files changed since. Try the commit again.");
  await goCommit();
  await says("Committed 1 file to main.");
  expect(log()[0]).toBe("Count the cart");
  expect(root.querySelector(".gc-stop")).toBeNull();
  // The check has had its answer: its places leave the status bar too.
  await soon(() => expect(root.querySelector(".status")?.textContent).not.toContain("2 of 2"));
});

it("Ask the Agent: what it said, the files' names and the message, never a file or a line that may hold a key", async () => {
  hook("pre-commit", `echo "src/cart.ts:3:1: error: no"; echo "api_key = sk_live_1234567890abcdef"; exit 1`);
  h().put("src/cart.ts", `${CART}//\n`); h().put(".env", "KEY=1\n");
  await start(); await write("Count the cart"); await goCommit();
  await says("It names 1 place in src/cart.ts.");
  expect(mocks.send).not.toHaveBeenCalled();
  await press(btn("Ask the Agent to fix it"));
  const sent = mocks.send.mock.calls[0]?.[0] as { intent: string; data: { prompt: string; attachments: { title: string; text: string }[] } }, all = JSON.stringify(sent);
  expect(sent.intent).toBe("ask.agent");
  expect(sent.data.attachments[0]?.text).toContain("src/cart.ts:3:1: error: no");
  expect(sent.data.attachments[1]?.text).toBe("Files in the commit:\nsrc/cart.ts\nand 1 file not named here\n\nCommit message:\nCount the cart");
  expect(all).not.toMatch(/sk_live|\.env/);
});

it("a formatter that changes a file and says no: which file, that it goes in too, and a press for one that is not ticked", async () => {
  hook("pre-commit", `if grep -q "  =" src/cart.ts src/money.ts; then sed -i 's/  =/ =/' src/cart.ts src/money.ts; exit 1; fi`);
  h().put("src/cart.ts", `${CART}export const z  = 1;\n`); h().put("src/money.ts", "export const m  = 200;\n"); // another length than before: git goes by size and second
  await start(); await write("Tidy");
  await press([...root.querySelectorAll(".gc-row")].find((r) => r.getAttribute("title") === "src/money.ts")?.querySelector(".gc-tick"));
  await goCommit();
  await says("cart.ts and money.ts changed while the check ran. One of them still needs to go into the commit too.");
  await press(btn("Add it"));
  await says("They are ticked, so their new text goes into the commit. Try the commit again.");
  await goCommit();
  await says("Committed 2 files to main. Nothing is left to commit.");
  expect(h().run("show", "HEAD:src/money.ts")).toBe("export const m = 200;\n");
});

it("a formatter that lets the commit through: what it changed is said to be left", async () => {
  hook("pre-commit", `sed -i 's/  =/ =/' src/cart.ts`);
  h().put("src/cart.ts", `${CART}export const z  = 1;\n`);
  await start(); await write("Tidy"); await goCommit();
  await says("Committed 1 file to main. 1 file left. cart.ts changed while a check ran, and that is not in the commit.");
});

it("a check of the message: its rules in words, and the keyboard in the message", async () => {
  hook("commit-msg", `if ! grep -q "^[a-z]*: " "$1"; then echo "⧗   input: $(cat $1)"; echo "✖   subject may not be empty [subject-empty]"; echo "✖   type may not be empty [type-empty]"; echo; echo "✖   found 2 problems, 0 warnings"; exit 1; fi`);
  h().put("src/cart.ts", `${CART}//\n`);
  await start(); await write("Count the cart"); await goCommit();
  await says("The check of the commit message stopped this one, so nothing was committed.");
  await soon(() => expect(document.activeElement).toBe(box()));
  expect([...root.querySelectorAll(".gc-rules li")].map((l) => l.textContent)).toEqual(["subject may not be empty", "type may not be empty"]);
  expect(document.getElementById(box()?.getAttribute("aria-describedby") ?? "")?.textContent).toContain("type may not be empty");
  expect([btn("Ask the Agent"), box()?.value]).toEqual([undefined, "Count the cart"]);
  await write("feat: count the cart"); await goCommit();
  await says("Committed 1 file to main.");
});

it("a check of the message with words of its own: those words are shown", async () => {
  hook("commit-msg", `echo "Start with a ticket, like SHOP-12."; exit 1`);
  h().put("src/cart.ts", `${CART}//\n`);
  await start(); await write("Count the cart"); await goCommit();
  await says("The check of the commit message stopped this one");
  await says("Start with a ticket, like SHOP-12.");
  await soon(() => expect(document.activeElement).toBe(box()));
});
