// @vitest-environment happy-dom
// Worktree threads, the Changes pane (git status and diff, stage, commit) and the Timeline tab in a real DOM, against a
// mock `mini.git`.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BranchBar, Chat, ConvList } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { DiffView } from "../src/ui/DiffView";
import { WorktreeDialog } from "../src/ui/WorktreeDialog";
import { computeUnifiedDiff } from "../src/core/diff";
import { paletteCommands } from "../src/ui/CommandPalette";
import { reviewNoteQueues } from "../src/ui/reviewNotes";

const WT = "/w/repo/.mini/worktrees/mini-fix-login";

function stub() {
  const data = new Map<string, unknown>();
  const listeners = new Map<string, Set<(v: unknown) => void>>();
  const calls: [string, any][] = [];
  const invoked: [string, unknown][] = [];
  const views: unknown[] = [];
  let staged = false;
  const status = () => ({
    repo: WT, branch: "mini/fix-login", head: "abc", upstream: null, ahead: 0, behind: 0, clean: false,
    files: [
      { path: "src/a.ts", index: staged ? "M" : ".", worktree: staged ? "." : "M", staged, unstaged: !staged, untracked: false, conflicted: false },
      { path: "notes.md", index: "?", worktree: "?", staged: false, unstaged: false, untracked: true, conflicted: false },
    ],
  });
  const git = {
    branches: async (a: unknown) => { calls.push(["branches", a]); return { branches: [{ name: "main", current: true }], current: "main" }; },
    worktreeAdd: async (a: any) => { calls.push(["worktreeAdd", a]); return { path: WT, branch: a.branch, head: "abc", base: a.base ?? null, repo: "/w/repo" }; },
    worktreeRemove: async (a: any) => { calls.push(["worktreeRemove", a]); return { removed: true, path: a.path, branchDeleted: !!a.deleteBranch }; },
    status: async (a: unknown) => { calls.push(["status", a]); return status(); },
    diff: async (a: any) => {
      calls.push(["diff", a]);
      const a1 = { path: "src/a.ts", additions: 1, deletions: 0, binary: false };
      const allFiles = a.staged ? (staged ? [a1] : []) : [...(staged ? [] : [a1]), { path: "notes.md", additions: 1, deletions: 0, binary: false, untracked: true }];
      const files = allFiles.filter((f) => !a.paths || a.paths.includes(f.path));
      const patch = files.map((f) => `diff --git a/${f.path} b/${f.path}\n--- a/${f.path}\n+++ b/${f.path}\n@@ -1 +1,2 @@\n x\n+y\n`).join("");
      return { files, patch: a.stat ? null : patch, patchHash: "hash1", truncated: false, additions: files.length, deletions: 0, staged: !!a.staged, base: a.base ?? null };
    },
    stageHunk: async (a: unknown) => { calls.push(["stageHunk", a]); return status(); },
    push: async (a: unknown) => { calls.push(["push", a]); return {url: "https://github.com/test/repo/compare/", branch: "mini/fix-login"}; },
    stage: async (a: unknown) => { calls.push(["stage", a]); staged = true; return status(); },
    unstage: async (a: unknown) => { calls.push(["unstage", a]); staged = false; return status(); },
    discard: async (a: unknown) => { calls.push(["discard", a]); return { ...status(), discarded: { tracked: 1, untracked: 0 } }; },
    commit: async (a: any) => { calls.push(["commit", a]); staged = false; return { sha: "def", short: "def1234", author: "a", email: "e", at: 1, parents: [], subject: a.message }; },
    log: async () => [],
  };
  const mini = {
    context: { workspace: "test" }, settings: {},
    on(ev: string, cb: (v: unknown) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(cb);
      return () => { listeners.get(ev)?.delete(cb); };
    },
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: any) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView(v: unknown) { views.push(v); } },
    invoke: async (action: string, input: unknown) => { invoked.push([action, input]); return { status: "ok", output: {} }; },
    git,
  };
  return { mini, calls, invoked, views };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" };

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  controllers.splice(0).forEach((c) => c.dispose());
  reviewNoteQueues.reset();
});

async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init as never);
  controllers.push(c);
  await c.load();
  await act(() => render(<Chat c={c} />, root));
  return { c, ...s };
}
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const byLabel = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const tab = (name: string) => [...root.querySelectorAll('[role="tab"]')].find((t) => t.textContent === name);

describe("worktree threads and the Changes pane", () => {
  it("makes a worktree thread, shows its branch, and its runs are told where to work", async () => {
    const { c, calls } = await setup();
    let id: string | undefined;
    await act(async () => { id = await c.newWorktreeThread({ title: "Fix login" }); });
    expect(id).toBeTruthy();
    expect(calls.find(([op]) => op === "worktreeAdd")?.[1]).toEqual({ branch: "mini/fix-login", base: "main" });
    expect(c.state.conv?.worktree).toMatchObject({ path: WT, branch: "mini/fix-login", base: "main", repo: "/w/repo" });
    expect(c.state.convs.find((x) => x.id === id)?.worktree?.branch).toBe("mini/fix-login");
    await settle();
    expect(root.textContent).toContain("mini/fix-login");
    // A branch that already exists is refused before anything is made.
    await act(async () => { await c.newWorktreeThread({ branch: "main" }); });
    expect(c.state.error).toMatch(/already exists/);
    expect(calls.filter(([op]) => op === "worktreeAdd")).toHaveLength(1);
    // The palette offers the dialog and a terminal in the worktree.
    const cmds = paletteCommands(c, c.state);
    expect(cmds.some((x) => x.id === "chat.worktree")).toBe(true);
    const term = cmds.find((x) => x.id === "terminal.here") as (typeof cmds)[number];
    expect(term.label).toBe("Open a terminal in mini/fix-login");
  });

  it("lists changed files with their diff, stages one and commits", async () => {
    const { c, calls, invoked } = await setup();
    await act(async () => { await c.newWorktreeThread({ title: "Fix login" }); });
    await act(async () => { c.toggleInspector(true, "files"); });
    await settle();
    const pane = byLabel("Changes in the repository") as HTMLElement;
    expect(pane).toBeTruthy();
    expect(calls.find(([op]) => op === "status")?.[1]).toEqual({ repo: WT });
    expect(calls.find(([op]) => op === "diff")?.[1]).toEqual({ repo: WT, stat: true, includeUntracked: true });
    const rows = [...pane.querySelectorAll(".ag-change-name .p")].map((e) => e.textContent);
    expect(rows).toEqual(["notes.md", "src/a.ts"]);
    expect(pane.textContent).toContain("2 files");
    // Open a file's diff.
    await click([...pane.querySelectorAll<HTMLElement>(".ag-change-name")].find((b) => b.textContent?.includes("src/a.ts")));
    expect(pane.querySelector(".ag-change.open")).toBeTruthy();
    // Stage it.
    await click(byLabel("Stage src/a.ts"));
    await settle();
    expect(calls.find(([op]) => op === "stage")?.[1]).toEqual({ repo: WT, paths: ["src/a.ts"] });
    // Staged scope, then commit with a message.
    await click([...pane.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Staged")));
    await settle();
    expect([...pane.querySelectorAll(".ag-change-name .p")].map((e) => e.textContent)).toEqual(["src/a.ts"]);
    const ta = pane.querySelector('textarea[aria-label="Commit message"]') as HTMLTextAreaElement;
    await act(() => { ta.value = "Fix the login redirect"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { (ta.closest("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await Promise.resolve(); });
    await settle();
    expect(calls.find(([op]) => op === "commit")?.[1]).toEqual({ repo: WT, message: "Fix the login redirect" });
    expect(pane.textContent).toContain("Committed def1234");
    // Open a terminal in the worktree.
    await click(byLabel("Open a terminal here"));
    await settle();
    // Kin (round ninety-three): the chat's own row goes along, so the session joins the chat's thread.
    expect(invoked).toContainEqual(["terminal.start.v1", { cwd: WT, name: "mini/fix-login", kinFrom: c.state.conv?.id }]);
    expect(c.state.conv?.id).toBeTruthy();
  });

  it("uses the current Include unstaged choice when committing before repaint", async () => {
    const { c, calls } = await setup();
    await act(async () => { await c.newWorktreeThread({ title: "Fix login" }); });
    await act(async () => { c.toggleInspector(true, "files"); });
    await settle();
    await click(byLabel("Stage src/a.ts"));
    await settle();
    const pane = byLabel("Changes in the repository") as HTMLElement;
    await click([...pane.querySelectorAll("button")].find(b => b.textContent?.startsWith("Staged")));
    await settle();
    const form = pane.querySelector("form.ag-commit");
    const choice = form?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    const message = form?.querySelector("textarea");
    if (!form || !choice || !message) throw new Error("Missing commit controls");
    await act(() => { choice.click(); });
    expect(choice.checked).toBe(true);
    await act(async () => {
      choice.click();
      message.value = "Keep the unstaged notes out";
      message.dispatchEvent(new Event("input", { bubbles: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(calls.filter(([op]) => op === "commit")).toEqual([["commit", { repo: WT, message: "Keep the unstaged notes out" }]]);
  });

  it("commits the latest finished message once, not during text composition", async () => {
    const { c, calls, mini } = await setup();
    await act(async () => { await c.newWorktreeThread({ title: "Fix login" }); });
    await act(async () => { c.toggleInspector(true, "files"); });
    await settle();
    await click(byLabel("Stage src/a.ts"));
    await settle();
    const pane = byLabel("Changes in the repository") as HTMLElement;
    await click([...pane.querySelectorAll("button")].find(b => b.textContent?.startsWith("Staged")));
    await settle();
    const ta = pane.querySelector('[aria-label="Commit message"]') as HTMLTextAreaElement;
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    const commit = mini.git.commit;
    mini.git.commit = async (a) => { const result = await commit(a); await held; return result; };
    const send = () => (ta.closest("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const shortcut = (options: KeyboardEventInit = {}) =>
      ta.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter", metaKey: true, ...options }));
    const type = (value: string) => { ta.value = value; ta.dispatchEvent(new Event("input", { bubbles: true })); };

    await act(() => {
      ta.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      type("途中");
      shortcut({ isComposing: true });
      send();
      ta.dispatchEvent(new Event("compositionend", { bubbles: true }));
      shortcut({ repeat: true });
    });
    expect(calls.filter(([op]) => op === "commit")).toEqual([]);
    await act(() => { type("Redirect updated"); shortcut(); send(); });
    expect(calls.filter(([op]) => op === "commit")).toEqual([["commit", { repo: WT, message: "Redirect updated" }]]);
    await act(async () => { finish(); await held; });
    await settle();
    expect(pane.textContent).toContain("Committed def1234");
  });

  it("removes the worktree and keeps the chat", async () => {
    const { c, calls } = await setup();
    let id: string | undefined;
    await act(async () => { id = await c.newWorktreeThread({ title: "Fix login" }); });
    let ok = false;
    await act(async () => { ok = await c.removeWorktree(id!, { deleteBranch: true, force: true }); });
    expect(ok).toBe(true);
    expect(calls.find(([op]) => op === "worktreeRemove")?.[1]).toEqual({ repo: "/w/repo", path: WT, deleteBranch: true, force: true });
    expect(c.state.conv?.worktree).toBeUndefined();
    expect(c.state.convs.find((x) => x.id === id)).toBeTruthy();
  });

  it("refuses to remove a worktree a running fork shares, and clears it from every fork once removed", async () => {
    const { c, calls } = await setup();
    let id: string | undefined;
    await act(async () => { id = await c.newWorktreeThread({ title: "Fix login" }); });
    let fork: string | undefined;
    await act(async () => { fork = await c.forkChat(); });
    expect(c.state.convs.find((x) => x.id === fork)?.worktree?.path).toBe(WT);
    c.state.sessions[fork!] = { ...(c.state.sessions[fork!] ?? {}), running: true } as never;
    let ok = true;
    await act(async () => { ok = await c.removeWorktree(id!, { force: true }); });
    expect(ok).toBe(false);
    expect(calls.some(([op]) => op === "worktreeRemove")).toBe(false);
    c.state.sessions[fork!] = { ...c.state.sessions[fork!], running: false } as never;
    await act(async () => { ok = await c.removeWorktree(id!, { force: true }); });
    expect(ok).toBe(true);
    expect(c.state.convs.filter((x) => x.worktree?.path === WT)).toHaveLength(0);
  });

  it("shows the timeline of a chat", async () => {
    const { c } = await setup();
    await act(async () => { await c.newWorktreeThread({ title: "Fix login" }); });
    await act(async () => { c.toggleInspector(true, "timeline"); });
    await settle();
    expect(tab("Timeline")?.getAttribute("aria-selected")).toBe("true");
    const list = byLabel("What happened in this chat")!;
    expect(list.textContent).toContain("Worktree on mini/fix-login");
  });
});

it("clears discard and remove confirmations on switching chats", async () => {
  const { c, calls } = await setup();
  await act(async () => { await c.newWorktreeThread({ title: "A" }); c.toggleInspector(true, "files"); });
  await settle();
  await click(byLabel("Discard changes to src/a.ts"));
  await click([...root.querySelectorAll("button")].find((b) => b.textContent === "Remove worktree…"));
  expect(root.querySelectorAll('[role="alertdialog"]')).toHaveLength(2);
  await act(async () => { await c.newWorktreeThread({ title: "B" }); });
  await settle();
  expect(root.querySelectorAll('[role="alertdialog"]')).toHaveLength(0);
  expect(calls.filter(([op]) => op === "discard" || op === "worktreeRemove")).toHaveLength(0);
});

it("ignores a deferred checkout A response after checkout B loads", async () => {
  const { c, mini } = await setup();
  await act(async () => { await c.newWorktreeThread({ title: "A" }); });
  const original = mini.git.diff;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  mini.git.diff = async (args) => { const result = await original(args); await waiting; return { ...result, files: [{ path: "stale-a", additions: 1, deletions: 0, binary: false }], base: "a" }; };
  await act(() => { c.toggleInspector(true, "files"); });
  await settle();
  mini.git.diff = original;
  await act(async () => { await c.newWorktreeThread({ title: "B" }); });
  await settle();
  await act(async () => { release(); await waiting; });
  await settle();
  expect(byLabel("Changes in the repository")?.textContent).not.toContain("stale-a");
  expect(byLabel("Changes in the repository")?.textContent).toContain("src/a.ts");
});

it("keeps an explicit discard target and compares immutable or legacy bases", async () => {
  const { c, calls } = await setup();
  await act(async () => { await c.newWorktreeThread({ title: "A" }); });
  expect(c.state.conv?.worktree?.baseCommit).toBe("abc");
  await c.gitChanges("base");
  expect(calls.filter(([op]) => op === "diff").at(-1)?.[1].base).toBe("abc");
  const conv = c.state.conv!;
  await c.store.updateConversation(conv.id, { worktree: { ...conv.worktree!, baseCommit: undefined } });
  await act(async () => { await c.open(conv.id); });
  await c.gitChanges("base");
  expect(calls.filter(([op]) => op === "diff").at(-1)?.[1].base).toBe("main");
  await act(async () => { await c.newWorktreeThread({ title: "B" }); });
  await c.gitDiscard(["a"], false, { repo: "/checkout-a" });
  expect(calls.filter(([op]) => op === "discard").at(-1)?.[1].repo).toBe("/checkout-a");
});

it("a chat's row gives its time short, with the whole of it for a screen reader and on hover", async () => {
  const { c } = await setup();
  const s = { ...c.state, convs: [{ id: "a", title: "A long title that needs the room", updatedAt: Date.now() - 5 * 60_000 }] };
  await act(() => render(<ConvList c={c} s={s} />, root));
  const time = root.querySelector(".conv-open .status > span");
  expect(time?.firstChild?.textContent).toBe("5 min");
  expect(time?.textContent).toBe("5 min ago");
  expect(time?.getAttribute("title")).toBe("5 min ago");
});

it("groups equal project names by workspace identity and keeps pinned first", async () => {
  const { c } = await setup();
  const s = { ...c.state, convs: [
    { id: "a", title: "A", updatedAt: 1, project: "Same", projectId: "p", projectWorkspace: "w1" },
    { id: "b", title: "B", updatedAt: 1, project: "Same", projectId: "p", projectWorkspace: "w2" },
    { id: "pin", title: "Pinned chat", updatedAt: 1, pinned: true },
  ] };
  await act(() => render(<ConvList c={c} s={s} />, root));
  expect([...root.querySelectorAll(".list-head")].map((n) => n.textContent)).toEqual(["Pinned", "Same", "Same"]);
  const select = byLabel("Project") as HTMLSelectElement;
  expect(select.options[1].value).not.toBe(select.options[2].value);
  await act(() => { select.value = select.options[1].value; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(root.textContent).toContain("A");
  expect([...root.querySelectorAll(".conv-open .t")].map((n) => n.textContent)).toEqual(["A"]);
  // A title cut short with an ellipsis in a narrow list still reads in full on hover.
  expect([...root.querySelectorAll(".conv-open .t")].map((n) => n.getAttribute("title"))).toEqual(["A"]);
  expect([...root.querySelectorAll(".list-head")].map((n) => n.textContent)).toEqual(["Same"]);
  await act(() => render(<ConvList c={c} s={{ ...s, chatFilter: "running", search: { query: "match", hits: s.convs.map((x) => ({ id: x.id, title: x.title })) } }} />, root));
  expect(root.querySelectorAll(".hit")).toHaveLength(0);
});

it("keeps the typed chat name through an unconfirmed save and waits for an explicit retry", async () => {
  const { c, calls } = await setup();
  await act(async () => {
    await c.store.saveConversation({ id: "rename-me", title: "Original title", createdAt: 1, updatedAt: 1, items: [], history: [] }, { raw: true });
    c.set({ convs: await c.store.listConversations() });
  });
  let finish!: (accept: boolean) => void;
  const held = new Promise<boolean>(resolve => { finish = resolve; });
  const original = c.store.updateConversation.bind(c.store);
  const update = vi.spyOn(c.store, "updateConversation").mockImplementationOnce(async (id, patch) => {
    if (!await held) throw Error("Synthetic storage reply unavailable.");
    return original(id, patch);
  });
  const rename = vi.spyOn(c, "rename");
  const field = () => root.querySelector<HTMLInputElement>('[aria-label="Chat name"]');
  try {
    await click(byLabel("Actions for chat Original title"));
    await click([...document.querySelectorAll('[role="menuitem"]')].find(el => el.textContent?.trim() === "Rename"));
    const input = field();
    if (!input?.form) throw Error("Missing chat rename editor");
    const form = input.form;
    const submit = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => {
      input.focus();
      input.value = "New release review";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      submit();
      input.blur();
    });
    expect.soft(rename.mock.calls).toEqual([["rename-me", "New release review"]]);
    expect(field()?.value).toBe("New release review");
    expect(field()?.readOnly).toBe(true);
    expect((await c.store.getConversation("rename-me"))?.title).toBe("Original title");

    await act(async () => { finish(false); });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("Could not confirm the chat name."));
    expect(field()?.value).toBe("New release review");
    expect(field()?.readOnly).toBe(false);
    await act(() => { input.focus(); input.blur(); });
    expect(rename).toHaveBeenCalledTimes(1);
    expect((await c.store.getConversation("rename-me"))?.title).toBe("Original title");

    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry rename");
    if (!retry) throw Error("Missing explicit retry");
    await act(() => { retry.click(); submit(); });
    await vi.waitFor(async () => expect((await c.store.getConversation("rename-me"))?.title).toBe("New release review"));
    await vi.waitFor(() => expect(field()).toBeNull());
    expect(rename.mock.calls).toEqual([["rename-me", "New release review"], ["rename-me", "New release review"]]);
    expect(update).toHaveBeenCalledTimes(2);
    expect(root.querySelector(".conv-open .t")?.textContent).toBe("New release review");
    expect(calls).toEqual([]);
  } finally {
    // The exact old UI can fail while the first save is held; resolve it so no rejection escapes that red proof.
    finish(true);
    await Promise.allSettled(rename.mock.results.map(result => result.value));
    rename.mockRestore();
    update.mockRestore();
  }
});

it("labels shared fork checkout and renders partial diffs honestly", async () => {
  const { c } = await setup();
  await act(async () => { await c.newWorktreeThread({ title: "A" }); });
  const conv = { ...c.state.conv!, forkOf: { conversationId: "source", title: "Source", at: 1 } };
  await act(() => render(<BranchBar c={c} s={c.state} conv={conv} />, root));
  expect(root.textContent).toContain("shares worktree");
  const prefix = "x\n".repeat(50_000);
  await act(() => render(<DiffView diff={computeUnifiedDiff("a", prefix + "old", prefix + "new")} />, root));
  expect(root.textContent).toContain("Partial diff");
  expect(root.textContent).not.toContain("No changes to show");
});

it("offers branches and preserves a custom base revision", async () => {
  const { c, calls } = await setup();
  await act(() => render(<WorktreeDialog c={c} onClose={() => {}} />, root));
  await settle();
  expect(byLabel("Base branch")?.textContent).toContain("main");
  const input = [...root.querySelectorAll("label")].find((n) => n.textContent?.startsWith("Start from"))!.querySelector("input")!;
  await act(() => { input.value = "abc~2"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await click([...document.querySelectorAll("button")].find((n) => n.textContent === "Make thread"));
  expect(calls.find(([op]) => op === "worktreeAdd")?.[1].base).toBe("abc~2");
});

it("asks once for a worktree thread even if the form and button fire in the same tick", async () => {
  const { c } = await setup();
  let finish!: (id: string) => void;
  const pending = new Promise<string>(resolve => { finish = resolve; });
  const create = vi.spyOn(c, "newWorktreeThread").mockReturnValue(pending);
  const close = vi.fn();
  await act(() => render(<WorktreeDialog c={c} onClose={close} />, root));
  const title = root.querySelector<HTMLInputElement>('input[placeholder="Fix the login redirect"]')!;
  await act(() => { title.value = "Review a draft"; title.dispatchEvent(new Event("input", { bubbles:true })); });
  const submit = () => title.form!.dispatchEvent(new Event("submit", { bubbles:true, cancelable:true }));
  try {
    await act(() => {
      [...root.querySelectorAll("button")].find(b => b.textContent === "Make thread")!.click();
      submit();
    });
    expect(create.mock.calls).toEqual([[{ title:"Review a draft" }]]);
    expect(title.disabled).toBe(true);
    expect([...root.querySelectorAll("button")].find(b => b.textContent === "Cancel")?.disabled).toBe(true);
    expect(close).not.toHaveBeenCalled();
  } finally { await act(async () => { finish("fixture-thread"); await pending; }); }
  expect(close).toHaveBeenCalledTimes(1);
});

it("keeps the reviewed worktree inputs when creation is not confirmed", async () => {
  const { c } = await setup();
  const create = vi.spyOn(c, "newWorktreeThread").mockResolvedValue(undefined);
  const close = vi.fn();
  await act(() => render(<WorktreeDialog c={c} onClose={close} />, root));
  const title = root.querySelector<HTMLInputElement>('input[placeholder="Fix the login redirect"]')!;
  await act(() => { title.value = "Keep this title"; title.dispatchEvent(new Event("input", { bubbles:true })); });
  await act(() => [...root.querySelectorAll("button")].find(b => b.textContent === "Make thread")!.click());
  await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("Check Chats before trying again"));
  expect(title.value).toBe("Keep this title");
  expect(title.disabled).toBe(false);
  expect(create).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
});

it("loads only opened patches, caches them, invalidates scope and stages the chosen hunk", async () => {
  const { c, calls } = await setup();
  await act(async () => { await c.newWorktreeThread({ title: "Review" }); c.toggleInspector(true, "files"); });
  await settle();
  expect(calls.filter(([op, args]) => op === "diff" && !args.stat)).toHaveLength(0);
  const row = () => [...root.querySelectorAll(".ag-change-name")].find((e) => e.textContent?.includes("src/a.ts"));
  await click(row()); await settle();
  expect(calls.filter(([op, args]) => op === "diff" && !args.stat).map(([,args]) => args.paths)).toEqual([["src/a.ts"]]);
  await click(row()); await click(row()); await settle();
  expect(calls.filter(([op, args]) => op === "diff" && !args.stat)).toHaveLength(1);
  await click([...root.querySelectorAll("button")].find((e) => e.textContent === "Stage hunk")); await settle();
  expect(calls.find(([op]) => op === "stageHunk")?.[1]).toEqual({repo: WT, path: "src/a.ts", hunkHeader: "@@ -1 +1,2 @@", patchHash: "hash1"});
  const before = calls.filter(([op, args]) => op === "diff" && !args.stat).length;
  await click([...root.querySelectorAll("button")].find((e) => e.textContent?.startsWith("vs main"))); await settle();
  expect(calls.filter(([op, args]) => op === "diff" && !args.stat).length).toBeGreaterThan(before);
});

it("comments on a deleted line and cancel creates no comment", async () => {
  const comments: unknown[] = [];
  await act(() => render(<DiffView diff={{path: "a", unified: "@@ -1 +0,0 @@\n-removed\n"}} review={{repo: WT, patchHash: "hash"}} onComment={(c) => comments.push(c)} />, root));
  await click(byLabel("Comment on old line 1"));
  await click([...root.querySelectorAll("button")].find((b) => b.textContent === "Cancel"));
  expect(comments).toEqual([]);
  await click(byLabel("Comment on old line 1"));
  await act(() => { const t = byLabel("Line comment") as HTMLTextAreaElement; t.value = "Keep this"; t.dispatchEvent(new Event("input", {bubbles: true})); });
  await act(() => { root.querySelector("form")!.dispatchEvent(new Event("submit", {bubbles: true, cancelable: true})); });
  expect(comments).toEqual([{repo: WT, path: "a", side: "old", line: 1, excerpt: "removed", patchHash: "hash", text: "Keep this"}]);
});

it("pushes before returning a prefilled compare URL", async () => {
  const {c, calls} = await setup();
  const url = await c.gitCreatePR(WT, {title: "Fix login", body: "Tests passed"});
  expect(calls.at(-1)).toEqual(["push", {repo: WT}]);
  expect(new URL(url).searchParams.get("title")).toBe("Fix login");
  expect(new URL(url).searchParams.get("body")).toBe("Tests passed");
});

it("marks refreshed comments stale and sends one context block to their chat without running", async () => {
  const { c, mini } = await setup();
  await act(async () => { await c.newWorktreeThread({ title: "Review comments" }); c.toggleInspector(true, "files"); });
  const chat = c.state.conv!.id;
  await settle();
  await click([...root.querySelectorAll(".ag-change-name")].find((e) => e.textContent?.includes("src/a.ts"))); await settle();
  await click(byLabel("Comment on new line 2"));
  await act(() => { const t = byLabel("Line comment") as HTMLTextAreaElement; t.value = "Check this"; t.dispatchEvent(new Event("input", {bubbles: true})); });
  await act(() => { byLabel("Line comment")!.closest("form")!.dispatchEvent(new Event("submit", {bubbles: true, cancelable: true})); });
  const original = mini.git.diff;
  mini.git.diff = async (args) => ({...await original(args), patchHash: "hash2"});
  await click(byLabel("Refresh changes")); await settle();
  expect(root.textContent).toContain("1 stale");
  await click([...root.querySelectorAll("button")].find((e) => e.textContent === "Send 1 comment to agent")); await settle();
  expect(c.state.conv?.id).toBe(chat);
  expect(c.state.conv?.pinnedContext).toHaveLength(1);
  expect(c.state.conv?.pinnedContext?.[0]?.content).toContain('"stale": true');
  expect(c.state.session.running).toBe(false);
  expect(root.textContent).not.toContain("1 pending comment");
  // The note stays, marked as given to the agent, with nothing left to send.
  const sendAll = () => [...root.querySelectorAll("button")].find((e) => /^Send \d+ comments? to agent$/.test(e.textContent ?? ""));
  const notes = () => root.querySelector('[aria-label="Review notes"]');
  expect(notes()?.textContent).toContain("1 sent");
  expect(notes()?.textContent).toContain("Check this");
  expect(sendAll()).toBeUndefined();
  // Editing it queues it again, and sending pins the new text as well.
  await click(byLabel("Edit comment on src/a.ts line 2"));
  await act(() => { const t = byLabel("Edit comment") as HTMLTextAreaElement; t.value = "Check this again"; t.dispatchEvent(new Event("input", {bubbles: true})); });
  await click([...(notes()?.querySelectorAll("button") ?? [])].find((e) => e.textContent === "Save"));
  expect(notes()?.textContent).toContain("1 pending comment");
  expect(notes()?.textContent).not.toContain("Sent");
  await click(sendAll()); await settle();
  expect(c.state.conv?.id).toBe(chat);
  expect(c.state.conv?.pinnedContext).toHaveLength(2);
  expect(c.state.conv?.pinnedContext?.[1]?.content).toContain("Check this again");
  expect(c.state.session.running).toBe(false);
  // The queue outlasts the pane.
  await act(() => { c.toggleInspector(false); }); await settle();
  expect(notes()).toBeNull();
  await act(() => { c.toggleInspector(true, "files"); }); await settle();
  expect(notes()?.textContent).toContain("Check this again");
  expect(notes()?.textContent).toContain("1 sent");
  await act(async () => { await c.newWorktreeThread({title: "Other chat"}); }); await settle();
  expect(c.state.conv?.pinnedContext ?? []).toHaveLength(0);
  expect(notes()).toBeNull();
});

it("renders binary and renamed rows and expands their patches", async () => {
  const { c, mini } = await setup();
  const original = mini.git.diff;
  mini.git.diff = async (args) => ({...await original(args), files: [{path: "image.png", additions: 0, deletions: 0, binary: true}, {path: "renamed.txt", oldPath: "old.txt", additions: 0, deletions: 0, binary: false}], patch: args.stat ? null : "diff --git a/old.txt b/renamed.txt\nsimilarity index 100%\nrename from old.txt\nrename to renamed.txt\n"});
  await act(async () => { await c.newWorktreeThread({title: "Review"}); c.toggleInspector(true, "files"); }); await settle();
  await click([...root.querySelectorAll("button")].find((e) => e.textContent?.startsWith("vs main"))); await settle();
  expect(root.textContent).toContain("image.png");
  expect(root.textContent).toContain("binary");
  expect(root.querySelector('[title="old.txt → renamed.txt"]')).toBeTruthy();
  await click([...root.querySelectorAll("button")].find((e) => e.textContent === "Expand all")); await settle();
  expect(root.querySelectorAll(".ag-change.open")).toHaveLength(2);
});
