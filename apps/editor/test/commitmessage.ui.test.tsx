// @vitest-environment happy-dom
// "Write it with the Agent" and the way back into the message box (Labs, `labsCommit`), through the app over a real git folder.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/App";
import { gitHost, refusal } from "./gitHost";

const mocks = vi.hoisted(() => ({
  lab: true, host: null as unknown as ReturnType<typeof import("./gitHost").gitHost>, git: {} as Record<string, unknown>, list: null as unknown as (p: string) => Promise<unknown[]>,
  toast: vi.fn(), toastError: vi.fn(), send: vi.fn(), heard: new Map<string, Set<(v: unknown) => void>>(), kept: new Map<string, unknown>(),
}));
vi.mock("../src/lang", () => ({ loadLang: async () => null }));
vi.mock("@mini/sdk", () => ({ mini: {
  get fs() { return { ...mocks.host.fs, list: mocks.list }; },
  get git() { return mocks.git; },
  context: { workspace: "ws-msg" }, handle: () => () => {}, view: {}, intents: { send: mocks.send },
  ui: { setTitle: () => {}, toast: mocks.toast, toastError: mocks.toastError, openView: vi.fn() },
  get settings() { return { labsCommit: mocks.lab }; },
  on: (name: string, fn: (v: unknown) => void) => { const set = mocks.heard.get(name) ?? new Set(); mocks.heard.set(name, set.add(fn)); return () => { set.delete(fn); }; },
  kv: { get: async (k: string) => mocks.kept.get(k), set: async (k: string, v: unknown) => { mocks.kept.set(k, v); }, delete: async (k: string) => { mocks.kept.delete(k); }, list: async () => [] },
} }));
vi.setConfig({ testTimeout: 40_000 });
const soon = <T,>(fn: () => T) => vi.waitFor(fn, { timeout: 8_000 });

let root: HTMLDivElement;
const h = () => mocks.host;
/** The host's `commit` (crates/mini-caps/src/git.rs): the message, the paths, and on a refusal what was printed. */
const commit = async (o: { message: string; paths?: string[] }) => {
  try { execFileSync("git", ["-C", h().dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-m", o.message, ...(o.paths ? ["--", ...o.paths] : [])], { encoding: "utf8", stdio: "pipe" }); }
  catch (e) { const x = e as { stderr: string; status: number }; throw refusal("conflict", `git: ${x.stderr.split("\n")[0]}`, { stderr: x.stderr.slice(0, 4000), code: x.status }); }
  return { short: h().run("rev-parse", "--short", "HEAD").trim() };
};
const press = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); };
const key = async (el: EventTarget, init: KeyboardEventInit) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); }); };
const view = () => root.querySelector<HTMLElement>(".ed-commit");
const btn = (words: string) => [...root.querySelectorAll<HTMLButtonElement>(".ed-commit .btn")].find((b) => b.textContent?.startsWith(words));
const box = () => root.querySelector<HTMLTextAreaElement>(".gc-msg");
const write = async (text: string) => { await act(async () => { const b = box(); if (b) { b.value = text; b.dispatchEvent(new Event("input", { bubbles: true })); } }); };
const chord = () => key(window, { key: "C", code: "KeyC", altKey: true, shiftKey: true });
const start = async () => {
  await act(async () => { render(<App />, root); });
  await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toContain("changed"));
  await chord();
  await soon(() => expect(root.querySelector(".gc-row")).not.toBeNull());
};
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
  host.commit("Start the shop"); mocks.lab = true;
  const at = (p: string) => join(host.dir, p.replace(/^\$\{workspace\}/, ""));
  mocks.list = async (p) => { if (!existsSync(at(p))) throw refusal("not_found", "gone"); return readdirSync(at(p), { withFileTypes: true }).filter((e) => p.endsWith(".git") || e.name !== ".git").map((e) => ({ name: e.name, path: e.name, kind: e.isDirectory() ? "dir" : "file", size: 1, mtime: statSync(join(at(p), e.name)).mtimeMs })); };
  mocks.git = { ...host.git, commit, stage: async (o: { paths: string[] }) => { host.run("add", "-A", "--", ...o.paths); }, unstage: async (o: { paths: string[] }) => { host.run("reset", "-q", "--", ...o.paths); } };
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); mocks.host.end(); vi.unstubAllGlobals(); });


const link = (words: string) => [...root.querySelectorAll<HTMLButtonElement>(".gc-agent button")].find((b) => b.textContent === words);
const line = () => root.querySelector(".gc-agent")?.textContent ?? "";
/** The Agent's answer, as the shell delivers it after the person's press there. */
const answer = async (text: string, ref = "ws-msg") => { await act(async () => { for (const fn of mocks.heard.get("intent") ?? []) fn({ intent: "commit.message", data: { text, ref }, from: "dev.mini.agent" }); }); };
const MESSAGE = "Cart: count two more\n\n- so the total is right";

it("hands the ticked files' changes and the last subjects to a chat of its own, and sends nothing by itself", async () => {
  h().put("src/cart.ts", `${CART}export const more = 2;\n`); h().put("src/money.ts", "export const m = 7;\n"); h().put(".env", "KEY=1\n"); h().put("new.ts", "export const fresh = 1;\n");
  await start();
  await press([...root.querySelectorAll(".gc-row")].find((r) => r.getAttribute("title") === "src/money.ts")?.querySelector(".gc-tick"));
  expect(mocks.send).not.toHaveBeenCalled();
  await press(link("Write it with the Agent"));
  await soon(() => expect(mocks.send).toHaveBeenCalledTimes(1));
  const { intent, data } = mocks.send.mock.calls[0]?.[0] as { intent: string; data: { prompt: string; chat: string; reply: unknown; attachments: { text: string }[] } }, all = JSON.stringify(data);
  expect([intent, data.chat, data.reply]).toEqual(["ask.agent", "new", { intent: "commit.message", ref: "ws-msg" }]);
  expect(data.attachments[0]?.text).toContain("+export const more = 2;");
  expect(data.attachments[0]?.text).toContain("+export const fresh = 1;");
  expect(data.attachments[1]?.text).toBe("Start the shop");
  expect(all).not.toMatch(/m = 7|\.env|KEY=1/);
  expect(data.prompt).toContain("1 changed file is not attached, because it may hold passwords or keys.");
  expect(box()?.value).toBe("");
});

it("the answer lands in an empty box with the keyboard there, nothing is committed, and Undo changes the two", async () => {
  h().put("src/cart.ts", `${CART}//\n`);
  await act(async () => { render(<App />, root); });
  await soon(() => expect(root.querySelector(".ed-branch")?.textContent).toContain("changed"));
  await answer(MESSAGE); // the Changes view was closed: it comes up
  await soon(() => expect(box()?.value).toBe(MESSAGE));
  await soon(() => expect(document.activeElement).toBe(box()));
  expect(line()).toBe("The Agent's message is in the box.Undo");
  expect(log()).toEqual(["Start the shop"]);
  await write(`${MESSAGE}, always`);
  await press(link("Undo"));
  expect([box()?.value, line()]).toEqual(["", "The box is empty again.Use the Agent's again"]);
  await press(link("Use the Agent's again"));
  expect(box()?.value).toBe(`${MESSAGE}, always`); // with the person's edit
  await soon(() => expect(root.querySelector<HTMLButtonElement>(".gc-go .btn")?.disabled).toBe(false));
  await press(root.querySelector(".gc-go .btn"));
  await soon(() => expect(log()).toEqual(["Cart: count two more", "Start the shop"]));
  h().put("src/cart.ts", CART);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await soon(() => expect(line()).toBe("Write it with the Agent")); // the next commit starts anew
});

it("something the person wrote is asked about first: Keep mine leaves it, Replace keeps it under Undo", async () => {
  h().put("src/cart.ts", `${CART}//\n`);
  await start(); await write("My own words");
  await answer(MESSAGE);
  await soon(() => expect(line()).toContain("you have written one too. Replace yours with this?"));
  expect(root.querySelector(".gc-agent pre")?.textContent).toBe(MESSAGE);
  expect(box()?.value).toBe("My own words");
  await press(link("Keep mine"));
  expect([box()?.value, line()]).toEqual(["My own words", "Write it with the Agent"]);
  await answer(MESSAGE);
  await soon(() => expect(link("Replace")).toBeDefined());
  await press(link("Replace"));
  expect(box()?.value).toBe(MESSAGE);
  await answer("Cart: shorter"); // the Agent's own, not touched since: a second answer takes its place
  await soon(() => expect(box()?.value).toBe("Cart: shorter"));
  await press(link("Undo"));
  expect(box()?.value).toBe(MESSAGE);
});

it("a message kept on this device from last time is asked about too, not lost", async () => {
  mocks.kept.set("mini.editor.commitmessage.v1:ws-msg", "From yesterday");
  h().put("src/cart.ts", `${CART}//\n`);
  await act(async () => { render(<App />, root); });
  await answer(MESSAGE);
  await soon(() => expect(link("Replace")).toBeDefined());
  expect(box()?.value).toBe("From yesterday");
});

it("says why not: another workspace, nothing left to commit, or the switch is off", async () => {
  await act(async () => { render(<App />, root); });
  await answer(MESSAGE, "ws-other");
  await soon(() => expect(mocks.toast).toHaveBeenLastCalledWith("That message is for changes in another workspace. Go there first, then use it."));
  await answer(MESSAGE);
  await soon(() => expect(mocks.toast).toHaveBeenLastCalledWith("There is nothing left to commit, so the message was not used."));
  mocks.lab = false;
  await act(async () => { render(null, root); }); await act(async () => { render(<App />, root); });
  await answer(MESSAGE);
  await soon(() => expect(mocks.toast).toHaveBeenLastCalledWith("Turn on Review and commit in Settings > Labs to use a commit message here."));
});

it("with nothing left to commit, a branch's own commits can be described for a pull request; not on main", async () => {
  const run = (...a: string[]) => h().run(...a);
  mocks.git = { ...mocks.git,
    branches: async () => ({ current: null, branches: run("for-each-ref", "--format=%(refname:short)", "refs/heads").trim().split("\n").map((name) => ({ name, remote: false })) }),
    log: async (o: { since?: string }) => run("log", "--format=%H%x1f%P%x1f%s", ...(o.since ? [`${o.since}..HEAD`] : [])).trim().split("\n").filter(Boolean).map((l) => { const [sha = "", p = "", subject = ""] = l.split("\x1f"); return { sha, parents: p.split(" ").filter(Boolean), subject }; }),
    commitInfo: async (o: { rev: string }) => ({ body: run("log", "-1", "--format=%b", o.rev) }),
    diff: async (o: { to?: string; base?: string; stat?: boolean }) => o.to ? { files: run("diff", "--name-only", o.base ?? "", o.to).trim().split("\n").map((path) => ({ path, additions: 1, deletions: 0, binary: false })), patch: o.stat ? null : run("diff", o.base ?? "", o.to) } : h().git.diff(o as never) };
  await act(async () => { render(<App />, root); });
  await soon(() => expect(root.querySelector(".ed-branch")).not.toBeNull());
  await chord();
  await soon(() => expect(view()?.textContent).toContain("Nothing to commit"));
  expect(link("Describe this branch for a pull request")).toBeUndefined();
  run("switch", "-qc", "fix-total"); h().put("src/money.ts", "export const m = 2;\n"); h().commit("Count the money twice");
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await soon(() => expect(link("Describe this branch for a pull request")).toBeDefined());
  await press(link("Describe this branch for a pull request"));
  await soon(() => expect(mocks.send).toHaveBeenCalledTimes(1));
  const { data } = mocks.send.mock.calls[0]?.[0] as { data: { prompt: string; attachments: { text: string }[] } };
  expect(data.prompt).toContain("from this commit on the branch fix-total");
  expect(data.attachments[0]?.text).toBe("- Count the money twice");
  expect(data.attachments[1]?.text).toContain("+export const m = 2;");
});
