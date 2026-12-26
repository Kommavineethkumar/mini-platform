// @vitest-environment happy-dom
// A file named in an answer opens in the Editor at its line, from the chat's own folder when it has one, and says so when it is not
// there; a command in an answer, or one that failed in a run, is put at a terminal's prompt. Drawn and pressed as a person does.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Markdown } from "../src/ui/markdown";
import { forgetRoots, installFileOpen, openFileAt } from "../src/ui/openPlace";
import { installToTerminal } from "../src/ui/toTerminal";
import { StepRow } from "../src/ui/parts";

const ROOT = "/home/pat/code";
const COPY = `${ROOT}/.mini/worktrees/fix`;
let disk: string[];
let asked: number;
let opened: Record<string, unknown>[];
let sent: { intent: string; data: Record<string, unknown> }[];
let said: string[];
let searched: unknown[];
let state: Record<string, unknown>;
let bump: () => void;
let stops: (() => void)[];
let answer: () => Promise<unknown>;
let root: HTMLElement;

const stat = async (_cap: string, _op: string, { path }: { path: string }) => {
  asked++;
  const full = path.startsWith("/") ? path : `${ROOT}/${path}`;
  if (!full.startsWith(`${ROOT}/`)) throw Object.assign(new Error("outside"), { code: "forbidden" });
  const i = disk.indexOf(full.slice(ROOT.length + 1));
  return i < 0 ? { exists: false } : { exists: true, kind: "file", size: 10 + i, mtime: 1000 + i };
};
const c = () => ({
  subscribe: (fn: () => void) => { bump = fn; return () => {}; },
  get state() { return state; },
  mini: {
    context: { workspace: "w1" }, settings: {},
    cap: stat,
    invoke: async (_id: string, input: { query: string; path?: string }) => {
      searched.push(input);
      const hits = disk.filter((p) => (input.path ? p.startsWith(`${input.path}/`) : !p.startsWith(".")) && p.split("/").pop()?.includes(input.query));
      return { status: "ok", output: { results: hits.map((path) => ({ path, match: "name" })) } };
    },
    intents: { send: (r: (typeof sent)[number]) => { sent.push(r); return answer(); } },
    ui: { openView: (v: { params: Record<string, unknown> }) => { opened.push(v.params); }, toastError: (t: string) => { said.push(t); }, toast: (t: string) => { said.push(t); } },
  },
}) as never;

const FILES = { id: "files.search.v1", appId: "dev.mini.files", sideEffect: "none" };
const TERMINAL = { id: "terminal.run.v1", appId: "dev.mini.terminal", sideEffect: "external" };
const draw = (text: string) => act(() => render(<Markdown text={text} />, root));
const links = () => [...root.querySelectorAll<HTMLElement>("[data-file]")];
const link = (i = 0) => links()[i] as HTMLElement;
const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`);
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); await new Promise((r) => setTimeout(r, 5)); };

beforeEach(() => {
  disk = ["src/a.ts", "packages/x/src/only.ts", "one/dup.ts", "two/dup.ts", ".mini/worktrees/fix/src/a.ts", ".mini/worktrees/fix/lib/new.ts"];
  asked = 0; opened = []; sent = []; said = []; searched = [];
  state = { conv: { id: "c1" }, convs: [], runs: {}, actions: [FILES, TERMINAL] };
  answer = async () => ({ ok: true, handler: "dev.mini.terminal" });
  root = document.body.appendChild(document.createElement("div"));
  const host = c();
  stops = [installFileOpen(host), installToTerminal(host)];
});
afterEach(() => { act(() => render(null, root)); root.remove(); for (const s of stops) s(); forgetRoots(); });

describe("a table named in an answer", () => {
  const TABLES = { id: "tables.open.v1", appId: "dev.mini.tables", sideEffect: "none" };
  it("opens in Tables where that is installed, and in the Editor at a line or without it", async () => {
    disk.push("Bills.csv");
    draw("I made `Bills.csv`, see `Bills.csv:3`.");
    expect(link().title).toBe("Open Bills.csv");
    const apps: string[] = [], host = c() as unknown as { mini: object };
    // `mini` is made once here; `state` stays the test's own.
    const seen = { subscribe: () => () => {}, get state() { return state; }, mini: { ...host.mini, ui: { openView: (v: { app: string }) => { apps.push(v.app); } } } };
    for (const s of stops) s();
    stops = [installFileOpen(seen as never)];
    await press(link());
    state = { ...state, actions: [FILES, TABLES] };
    await press(link()); await press(link(1));
    expect(apps).toEqual(["dev.mini.editor", "dev.mini.tables", "dev.mini.editor"]);
  });
});

describe("a file named in an answer", () => {
  it("is a link in code marks, in plain words with a line, and as a Markdown link's address; the words stay as written", () => {
    const text = "Look at `src/a.ts`, src/a.ts:12 and [the loop](src/a.ts#L40), not `npm test`, `res.json` or https://x.com/a.ts:3.";
    draw(text);
    expect(links().map((l) => [l.textContent, l.dataset.file])).toEqual([["src/a.ts", "src/a.ts"], ["src/a.ts:12", "src/a.ts:12"], ["the loop", "src/a.ts:40"]]);
    expect(link(1).title).toBe("Open src/a.ts in the Editor at line 12");
    expect(root.textContent).toContain("Look at src/a.ts, src/a.ts:12 and the loop, not npm test, res.json or ");
    expect(link().closest("code")?.className).toBe("md-code");
  });

  it("opens at its line and column on a press or Enter, once for a double press", async () => {
    draw("`src/a.ts:12:5`");
    await act(async () => { link().click(); link().click(); });
    await vi.waitFor(() => expect(opened).toEqual([{ path: "src/a.ts", line: 12, column: 5, kinFrom: "c1" }]));
    await act(async () => { link().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(opened).toHaveLength(2));
    expect(link().tabIndex).toBe(0);
    expect(link().getAttribute("role")).toBe("link");
  });

  it("opens the chat's own copy of the file when the chat works in its own folder", async () => {
    state = { ...state, conv: { id: "c1", worktree: { path: COPY, repo: ROOT, branch: "fix", createdAt: 1 } } };
    draw("`src/a.ts:3` and `new.ts:2` and `packages/x/src/only.ts`");
    await press(link(0));
    await press(link(1));
    expect(opened.map((o) => [o.path, o.line])).toEqual([[".mini/worktrees/fix/src/a.ts", 3], [".mini/worktrees/fix/lib/new.ts", 2]]);
    await press(link(2));
    expect(opened).toHaveLength(2);
    expect(said).toEqual(["packages/x/src/only.ts is not in this chat's own folder."]);
  });

  it("finds a file by its name when exactly one fits, reading no file's text", async () => {
    draw("`only.ts:7`, `src/only.ts`, `dup.ts:1` and `gone.ts:1`");
    await press(link(0));
    await press(link(1));
    expect(opened.map((o) => [o.path, o.line])).toEqual([["packages/x/src/only.ts", 7], ["packages/x/src/only.ts", undefined]]);
    expect(searched[0]).toMatchObject({ query: "only.ts", byteBudget: 1 });
    await press(link(2));
    await press(link(3));
    expect(opened).toHaveLength(2);
    expect(said).toEqual(["2 files here match dup.ts. Open the one you want from Files.", "gone.ts is not in this workspace."]);
  });

  it("opens an absolute path only when it is in the workspace, named as the workspace names it", async () => {
    draw(`\`${ROOT}/src/a.ts:4\` and \`/etc/hosts.conf:1\``);
    await press(link(0));
    await press(link(1));
    expect(opened.map((o) => [o.path, o.line])).toEqual([["src/a.ts", 4]]);
    expect(said).toEqual(["/etc/hosts.conf is not in this workspace."]);
  });

  it("opens nothing for a press that ends selecting the words, a Shift press or another button", async () => {
    draw("`src/a.ts:1`");
    link().dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    link().dispatchEvent(new MouseEvent("click", { bubbles: true, button: 1 }));
    const range = document.createRange();
    range.selectNodeContents(link());
    const selection = vi.spyOn(document, "getSelection").mockReturnValue({ isCollapsed: false, toString: () => "src/a.ts", containsNode: () => true } as never);
    await press(link());
    selection.mockRestore();
    expect(opened).toEqual([]);
  });

  it("never opens a path put in the page some other way", async () => {
    root.innerHTML = '<span data-file="../secret.ts:1">x</span>';
    await press(link());
    expect(opened).toEqual([]);
    expect(said).toEqual([]);
  });

  it("keeps the same link while the answer streams on, and asks nothing until a press", () => {
    draw("See `src/a.ts:12` and");
    const first = link();
    draw("See `src/a.ts:12` and src/a.ts:1");
    expect(link()).toBe(first);
    const second = link(1);
    draw("See `src/a.ts:12` and src/a.ts:14 too");
    expect(links()).toEqual([first, second]);
    expect(second.dataset.file).toBe("src/a.ts:14");
    expect(asked).toBe(0);
    expect(searched).toEqual([]);
  });

  it("leaves the words to whoever marks them, and stays plain words where nothing can open a file", () => {
    act(() => render(<Markdown text="a `src/a.ts:12` b" mark={(t, kind) => (kind === "code" ? <mark>{t}</mark> : undefined)} />, root));
    expect(root.querySelector("mark")?.textContent).toBe("src/a.ts:12");
    expect(links()).toEqual([]);
    act(() => render(null, root));
    stops.shift()?.();
    draw("a `src/a.ts:12` b src/a.ts:12");
    expect(links()).toEqual([]);
    expect(root.textContent).toBe("a src/a.ts:12 b src/a.ts:12");
  });
});

it("a path that cannot be checked still opens, so the Editor can explain", async () => {
  const open: unknown[] = [];
  openFileAt({ state, mini: { context: {}, ui: { openView: (v: unknown) => open.push(v) } } } as never, "/x/a.ts", 2);
  expect(open).toHaveLength(1);
});

describe("Put in Terminal", () => {
  const PUT = "Put in Terminal. It waits at the prompt";
  it("stands beside Copy on a one-line shell block and sends the line, never running it, with the chat's own folder", async () => {
    draw("```bash\n$ npm test\n```");
    await press(button(PUT) as HTMLElement);
    expect(sent).toEqual([{ intent: "open.terminal", data: { command: "npm test" } }]);
    state = { ...state, conv: { id: "c1", worktree: { path: COPY, repo: ROOT, branch: "fix", createdAt: 1 } } };
    await press(root.querySelector("button.md-copy") as HTMLElement);
    expect(sent[1]).toEqual({ intent: "open.terminal", data: { command: "npm test", cwd: COPY } });
    expect(button("Copy bash code")).not.toBeNull();
  });
  it("is not there for other code, several lines, a block still being written, or with no Terminal", () => {
    for (const t of ["```ts\nnpm test\n```", "```bash\nnpm i\nnpm test\n```", "```bash\nnpm te"]) { draw(t); expect(button(PUT)).toBeNull(); }
    draw("```bash\nnpm test\n```");
    expect(button(PUT)).not.toBeNull();
    act(() => { state = { ...state, actions: [FILES] }; bump(); });
    expect(button(PUT)).toBeNull();
  });
  it("shows no tick when the Terminal did not take it, and says so only when nothing could be asked", async () => {
    draw("```bash\nnpm test\n```");
    answer = async () => ({ ok: false, handler: null });
    await press(button(PUT) as HTMLElement);
    expect(root.querySelector('.md-copy[data-state="active"]')).toBeNull();
    expect(said).toEqual([]);
    answer = async () => { throw new Error("gone"); };
    await press(button(PUT) as HTMLElement);
    expect(said).toEqual(["Could not open the Terminal."]);
  });
});

describe("a failed command in a run", () => {
  const step = (exitCode: number, output: string, command = "npm test") => ({ id: "s1", kind: "tool", action: "terminal.run.v1", title: "Run a command", status: "ok", startedAt: 1, input: { sessionId: "p", command }, output: { ok: true, exitCode, output } });
  const show = (s: unknown) => act(() => render(<StepRow step={s as never} startOpen />, root));
  const out = "src/a.ts:12:5 - error\none/dup.ts(3,1): error\nb.ts:1: x\nc.ts:2: x\nc.ts:2: x";

  it("lists the first places its output names, more behind a fold, and offers the command again", async () => {
    show(step(1, out));
    const row = () => root.querySelector(".ag-failed-places");
    expect(row()?.textContent).toContain("4 places:");
    expect(links().map((l) => l.textContent)).toEqual(["src/a.ts:12", "one/dup.ts:3", "b.ts:1"]);
    await press(link(0));
    expect(opened[0]).toMatchObject({ path: "src/a.ts", line: 12, column: 5 });
    await press([...root.querySelectorAll("button")].find((b) => b.textContent === "1 more") as HTMLElement);
    expect(links()).toHaveLength(4);
    await press(button("Put in Terminal") as HTMLElement);
    expect(sent).toEqual([{ intent: "open.terminal", data: { command: "npm test" } }]);
  });
  it("shows nothing for a command that worked or was stopped, and no line for one of several lines", () => {
    show(step(0, out));
    expect(root.querySelector(".ag-failed-places")).toBeNull();
    act(() => render(null, root));
    show(step(130, out));
    expect(root.querySelector(".ag-failed-places")).toBeNull();
    act(() => render(null, root));
    show(step(1, "bad", "a\nb"));
    expect(root.querySelector(".ag-failed-places")?.childElementCount).toBe(0);
  });
});
