// @vitest-environment happy-dom
// What it can touch (round one hundred and fifty-one): another workspace comes into view while the "New worktree thread"
// dialog is open. What it read for the old workspace goes at once (never shown for the new one), the file is read once for
// the new one (or the calm line shows when the folder is taken there), an answer for the old one that comes back late is
// dropped, and the keyboard stays in the dialog. Moving a chat to a worktree makes nothing when the workspace changes while
// the file is read.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupHash, type WorktreeSeedPlan } from "../src/core/worktree-config";
import { FOLDER_CAP, FolderWatch, TAKEN_LINE, type AccessWord, type FolderWord } from "../src/ui/accessTaken";
import { Controller } from "../src/ui/controller";
import { reviewNoteQueues } from "../src/ui/reviewNotes";
import { WorktreeDialog } from "../src/ui/WorktreeDialog";
import { CONFIG, REPO, config, seedHost, seedInit } from "./worktreeSeedFixture";

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  reviewNoteQueues.reset();
});

const lost: AccessWord = { lost: [FOLDER_CAP], back: [] };
const OTHER = "/w/other";
const settle = async () => { for (let turn = 0; turn < 10; turn++) await Promise.resolve(); };
const section = () => root.querySelector(".ag-wt-seed");
const button = (label: string) => {
  const found = [...root.querySelectorAll("button")].find((el) => el.textContent?.trim() === label);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
};
const titleField = () => root.querySelector<HTMLInputElement>("input.inp");

const SCRIPT = "pnpm install --offline";
const HASH = setupHash(SCRIPT);
const OLD: WorktreeSeedPlan = { share: ["node_modules"], copy: [".env.local"], setup: { script: SCRIPT, hash: HASH, trusted: true } };
const NEW: WorktreeSeedPlan = { share: ["vendor"], copy: [] };
const TAKEN: WorktreeSeedPlan = { share: [], copy: [], taken: true };

describe("the folder watch hears another workspace", () => {
  it("tells each new workspace once, as moved, and a taken word as not moved", () => {
    let ws: string | undefined = "a";
    const watch = new FolderWatch(() => ws);
    const heard = vi.fn<(word: FolderWord) => void>();
    const off = watch.watch(heard);
    watch.moved();
    expect(heard).not.toHaveBeenCalled();
    ws = "b";
    watch.moved();
    watch.moved();
    expect(heard).toHaveBeenCalledExactlyOnceWith({ moved: true });
    watch.access(lost);
    expect(heard).toHaveBeenLastCalledWith({ moved: false });
    ws = undefined;
    watch.moved();
    expect(heard).toHaveBeenCalledTimes(3);
    expect(heard).toHaveBeenLastCalledWith({ moved: true });
    off();
    ws = "c";
    watch.moved();
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it("holds a word heard in a workspace when it comes back into view", () => {
    let ws = "a";
    const watch = new FolderWatch(() => ws);
    watch.access(lost);
    ws = "b";
    watch.moved();
    expect(watch.taken()).toBe(false);
    ws = "a";
    watch.moved();
    expect(watch.taken()).toBe(true);
  });
});

/** A controller over the worktree fixture with two workspaces, "test" at REPO and "other" at OTHER, and the shell's words. */
async function start(hold?: (path: string) => Promise<void> | undefined) {
  const FULL = config({ share: ["node_modules"], copy: [".env.local"], setup: SCRIPT });
  const SMALL = config({ share: ["vendor"], copy: [] });
  const host = seedHost({ files: { [`${REPO}/${CONFIG}`]: FULL, [`${OTHER}/${CONFIG}`]: SMALL } });
  const context = host.mini.context;
  const access = new Set<(change: AccessWord) => void>();
  const contexts = new Set<(e: unknown) => void>();
  const plain = host.mini.cap;
  /** Each read of the folder as it is asked, before any hold. */
  const asked: string[] = [];
  const mini = {
    ...host.mini,
    git: { ...host.mini.git, worktrees: async () => ({ repo: context.workspace === "other" ? OTHER : REPO, worktrees: [] }) },
    on: (type: string, cb: (e: never) => void) => {
      const set = type === "access" ? access : type === "context" ? contexts : undefined;
      if (!set) return () => {};
      set.add(cb as (e: unknown) => void);
      return () => { set.delete(cb as (e: unknown) => void); };
    },
    cap: async (cap: string, op: string, input: unknown) => {
      const path = (input as { path?: unknown } | null)?.path;
      if (cap === "host.fs" && typeof path === "string") { asked.push(path); await hold?.(path); }
      return plain(cap, op, input);
    },
  };
  const c = new Controller(mini as never, seedInit as never);
  await c.load();
  const word = (change: AccessWord) => { for (const cb of [...access]) cb(change); };
  const switchTo = (workspace: string) => {
    context.workspace = workspace;
    for (const cb of [...contexts]) cb({ context: { workspace } });
  };
  return { ...host, c, word, switchTo, contexts, asked };
}

describe("Controller: another workspace while the file is read", () => {
  const controllers: Controller[] = [];
  afterEach(async () => { for (const c of controllers.splice(0)) await c.dispose(); });

  it("drops an answer for the old workspace that comes back after the switch, and reads the new one's", async () => {
    let finish: () => void = () => {};
    const held = new Promise<void>((resolve) => { finish = resolve; });
    const host = await start((path) => (path.startsWith(REPO) ? held : undefined));
    controllers.push(host.c);
    const told = vi.fn<(word: FolderWord) => void>();
    host.c.watchFolder(told);
    const old = host.c.worktreeSeedPlan();
    await vi.waitFor(() => expect(host.asked).toEqual([`${REPO}/${CONFIG}`]));
    host.switchTo("other");
    expect(told).toHaveBeenCalledExactlyOnceWith({ moved: true });
    finish();
    expect(await old).toBeNull();
    expect(await host.c.worktreeSeedPlan()).toEqual({ share: ["vendor"], copy: [] });
    expect(host.reads).toEqual([`${REPO}/${CONFIG}`, `${OTHER}/${CONFIG}`]);
  });

  it("drops a refusal for the old workspace rather than reading it as taken in the new one", async () => {
    let fail: (e: unknown) => void = () => {};
    const held = new Promise<void>((_resolve, reject) => { fail = reject; });
    const host = await start((path) => (path.startsWith(REPO) ? held : undefined));
    controllers.push(host.c);
    const old = host.c.worktreeSeedPlan();
    await vi.waitFor(() => expect(host.asked).toEqual([`${REPO}/${CONFIG}`]));
    host.switchTo("other");
    fail(Object.assign(new Error("not granted"), { code: "capability_not_granted" }));
    expect(await old).toBeNull();
    expect(host.c.folderTaken()).toBe(false);
  });

  it("shows taken in a workspace where the word was heard, asking the host nothing", async () => {
    const host = await start();
    controllers.push(host.c);
    host.switchTo("other");
    host.word(lost);
    host.switchTo("test");
    expect(await host.c.worktreeSeedPlan()).toEqual({ share: ["node_modules"], copy: [".env.local"], setup: { script: SCRIPT, hash: HASH, trusted: false } });
    host.switchTo("other");
    expect(host.c.folderTaken()).toBe(true);
    expect(await host.c.worktreeSeedPlan()).toEqual(TAKEN);
    expect(host.reads).toEqual([`${REPO}/${CONFIG}`]);
  });

  it("moves no chat to a worktree when the workspace changes while the file is read", async () => {
    let finish: () => void = () => {};
    const held = new Promise<void>((resolve) => { finish = resolve; });
    const host = await start((path) => (path.startsWith(REPO) ? held : undefined));
    controllers.push(host.c);
    await host.c.createBot("Relay", "Escalations");
    expect(host.c.state.conv?.worktree).toBeUndefined();
    const moving = host.c.moveToWorktree();
    await vi.waitFor(() => expect(host.asked).toEqual([`${REPO}/${CONFIG}`]));
    host.switchTo("other");
    finish();
    expect(await moving).toBe(false);
    expect(host.added).toEqual([]);
  });

  it("stops hearing the workspace once closed", async () => {
    const host = await start();
    await host.c.dispose();
    const told = vi.fn();
    host.c.watchFolder(told);
    host.switchTo("other");
    expect(told).not.toHaveBeenCalled();
  });
});

describe("New worktree thread dialog: another workspace while it is open", () => {
  /** A dialog over a stub controller; each plan answer waits until the test gives it. */
  async function dialog() {
    const make = vi.fn<Controller["newWorktreeThread"]>().mockResolvedValue("thread");
    const listeners = new Set<(word: FolderWord) => void>();
    const answers: ((plan: WorktreeSeedPlan | null) => void)[] = [];
    const worktreeSeedPlan = vi.fn(() => new Promise<WorktreeSeedPlan | null>((resolve) => { answers.push(resolve); }));
    const c = {
      newWorktreeThread: make,
      gitBranches: vi.fn<Controller["gitBranches"]>().mockResolvedValue({ branches: [], current: "main" }),
      worktreeSeedPlan,
      watchFolder: (fn: (word: FolderWord) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
      openFolderLibrary: vi.fn(),
    };
    await act(async () => { render(<WorktreeDialog c={c} onClose={() => {}} />, root); await settle(); });
    const tell = async (word: FolderWord) => { await act(async () => { for (const fn of [...listeners]) fn(word); await settle(); }); };
    const answer = async (n: number, plan: WorktreeSeedPlan | null) => { await act(async () => { answers[n]?.(plan); await settle(); }); };
    return { make, worktreeSeedPlan, tell, answer };
  }

  it("drops the old workspace's lists and script at once, reads once for the new one, and shows its own", async () => {
    const { make, worktreeSeedPlan, tell, answer } = await dialog();
    await answer(0, OLD);
    expect(section()?.textContent).toContain("Copy: .env.local");
    await tell({ moved: true });
    expect(section()).toBeNull();
    expect(worktreeSeedPlan).toHaveBeenCalledTimes(2);
    // Made before the new answer: nothing from the old file goes with it.
    await act(async () => button("Make thread").click());
    expect(make).toHaveBeenLastCalledWith({ title: "" });
    await answer(1, NEW);
    expect(section()?.textContent).toContain("Link from the main checkout: vendor");
    expect(section()?.textContent).not.toContain(".env.local");
    expect(section()?.querySelector("pre")).toBeNull();
    expect(worktreeSeedPlan).toHaveBeenCalledTimes(2);
  });

  it("drops an answer for the old workspace that comes back after the switch", async () => {
    const { tell, answer } = await dialog();
    await tell({ moved: true });
    await answer(0, OLD);
    expect(section()).toBeNull();
    await answer(1, null);
    expect(section()).toBeNull();
  });

  it("shows the calm line when the folder is taken in the new workspace", async () => {
    const { tell, answer } = await dialog();
    await answer(0, OLD);
    await tell({ moved: true });
    await answer(1, TAKEN);
    expect(section()?.querySelector('[role="status"]')?.textContent).toBe(TAKEN_LINE);
    expect(section()?.textContent).not.toContain("node_modules");
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it("keeps the old answer's plan until a word that is not a switch brings a new one", async () => {
    const { tell, answer } = await dialog();
    await answer(0, OLD);
    await tell({ moved: false });
    expect(section()?.textContent).toContain("Copy: .env.local");
    await answer(1, TAKEN);
    expect(section()?.textContent).toContain(TAKEN_LINE);
  });

  it("keeps the keyboard in the dialog when what it was on goes", async () => {
    const { tell, answer } = await dialog();
    await answer(0, OLD);
    const script = section()?.querySelector<HTMLElement>("pre");
    script?.focus();
    expect(document.activeElement).toBe(script);
    await tell({ moved: true });
    expect(document.activeElement).toBe(titleField());
    await answer(1, NEW);
    expect(document.activeElement).toBe(titleField());
  });

  it("puts the keyboard on the file's section when the new answer takes away what it was on", async () => {
    const { tell, answer } = await dialog();
    await answer(0, OLD);
    section()?.querySelector<HTMLElement>("pre")?.focus();
    await tell({ moved: false });
    await answer(1, TAKEN);
    expect(document.activeElement).toBe(section());
  });
});

describe("New worktree thread dialog over the Agent's own controller", () => {
  const controllers: Controller[] = [];
  afterEach(async () => { for (const c of controllers.splice(0)) await c.dispose(); });

  it("reads the file once for the new workspace and never shows the old one's", async () => {
    const host = await start();
    controllers.push(host.c);
    await act(async () => { render(<WorktreeDialog c={host.c} onClose={() => {}} />, root); await settle(); });
    await vi.waitFor(() => expect(section()?.textContent).toContain("Copy: .env.local"));
    await act(async () => { host.switchTo("other"); await settle(); });
    await vi.waitFor(() => expect(section()?.textContent).toContain("Link from the main checkout: vendor"));
    expect(section()?.textContent).not.toContain(".env.local");
    expect(host.reads).toEqual([`${REPO}/${CONFIG}`, `${OTHER}/${CONFIG}`]);
  });

  it("shows the calm line, asking nothing, when the folder is taken in the new workspace", async () => {
    const host = await start();
    controllers.push(host.c);
    host.switchTo("other");
    host.word(lost);
    host.switchTo("test");
    await act(async () => { render(<WorktreeDialog c={host.c} onClose={() => {}} />, root); await settle(); });
    await vi.waitFor(() => expect(section()?.textContent).toContain("Copy: .env.local"));
    await act(async () => { host.switchTo("other"); await settle(); });
    await vi.waitFor(() => expect(section()?.textContent).toContain(TAKEN_LINE));
    expect(section()?.textContent).not.toContain(".env.local");
    expect(host.reads).toEqual([`${REPO}/${CONFIG}`]);
  });
});
