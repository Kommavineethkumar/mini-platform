// @vitest-environment happy-dom
// What it can touch (round one hundred and sixty): the "New worktree thread" dialog's own read of `.mini/worktree.json`
// (`worktreeSeedPlan`) counts each workspace that comes into view, as a move and a new thread do (`stillIn`). A workspace
// that changes and comes back while the file is read drops the late answer (never shown, never read as taken), and the
// folder watch tells `moved` for each step, so the dialog reads once more for the workspace it is in now.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupHash, type WorktreeSeedPlan } from "../src/core/worktree-config";
import { FOLDER_CAP, FolderWatch, type AccessWord, type FolderWord } from "../src/ui/accessTaken";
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

const SCRIPT = "pnpm install --offline";
const HASH = setupHash(SCRIPT);
const FULL = config({ share: ["node_modules"], copy: [".env.local"], setup: SCRIPT });
/** What the file says by the time the late answer is dropped: the dialog's last read shows this, never the old text. */
const NOW = config({ share: ["packages"], copy: [] });
const OLD: WorktreeSeedPlan = { share: ["node_modules"], copy: [".env.local"] };
const NEW: WorktreeSeedPlan = { share: ["packages"], copy: [] };

describe("the folder watch counts each workspace it tells", () => {
  it("tells a change and change back as two moves and counts both", () => {
    let ws: string | undefined = "a";
    const watch = new FolderWatch(() => ws);
    const heard = vi.fn<(word: FolderWord) => void>();
    watch.watch(heard);
    expect(watch.turns()).toBe(0);
    ws = "b";
    watch.moved();
    ws = "a";
    watch.moved();
    expect(heard.mock.calls).toEqual([[{ moved: true }], [{ moved: true }]]);
    expect(watch.turns()).toBe(2);
  });

  it("counts nothing for a context word that leaves the workspace as it was, or a word about the folder", () => {
    let ws: string | undefined = "a";
    const watch = new FolderWatch(() => ws);
    watch.moved();
    watch.access(lost);
    watch.access({ lost: [], back: [FOLDER_CAP] });
    expect(watch.turns()).toBe(0);
    ws = undefined;
    watch.moved();
    ws = "a";
    watch.moved();
    expect(watch.turns()).toBe(2);
  });
});

/**
 * A controller over the worktree fixture with two workspaces, "test" at REPO and "other" at OTHER. A read of the folder takes
 * the file's text as it is asked, then waits on `hold` (so a late answer carries what the file said back then).
 */
async function start(hold?: (path: string) => Promise<void> | undefined) {
  const host = seedHost({ files: { [`${REPO}/${CONFIG}`]: FULL, [`${OTHER}/${CONFIG}`]: config({ share: ["vendor"], copy: [] }) } });
  const context = host.mini.context;
  const access = new Set<(change: AccessWord) => void>();
  const contexts = new Set<(e: unknown) => void>();
  const plain = host.mini.cap;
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
      if (cap === "host.fs" && typeof path === "string") {
        asked.push(path);
        const out = await plain(cap, op, input);
        await hold?.(path);
        return out;
      }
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
  const changeAndBack = () => { switchTo("other"); switchTo("test"); };
  return { ...host, c, word, switchTo, changeAndBack, asked };
}

/** A hold on the first read of the folder only; the ones after it go straight through. */
function holdFirst() {
  let finish: () => void = () => {};
  let fail: (e: unknown) => void = () => {};
  const held = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
  let first = true;
  const hold = () => {
    if (!first) return undefined;
    first = false;
    return held;
  };
  return { hold, finish: () => finish(), fail: (e: unknown) => fail(e) };
}

describe("Controller: a change and change back while the file is read", () => {
  const controllers: Controller[] = [];
  afterEach(async () => { for (const c of controllers.splice(0)) await c.dispose(); });

  it("drops the late answer, tells each step as moved, and the next read is the file as it is now", async () => {
    const gate = holdFirst();
    const host = await start(gate.hold);
    controllers.push(host.c);
    const told = vi.fn<(word: FolderWord) => void>();
    host.c.watchFolder(told);
    const late = host.c.worktreeSeedPlan();
    await vi.waitFor(() => expect(host.asked).toEqual([`${REPO}/${CONFIG}`]));
    host.changeAndBack();
    expect(told.mock.calls).toEqual([[{ moved: true }], [{ moved: true }]]);
    host.files.set(`${REPO}/${CONFIG}`, NOW);
    gate.finish();
    expect(await late).toBeNull();
    expect(await host.c.worktreeSeedPlan()).toEqual(NEW);
    expect(host.reads).toEqual([`${REPO}/${CONFIG}`, `${REPO}/${CONFIG}`]);
  });

  it("drops a refusal from before the change rather than reading it as taken", async () => {
    const gate = holdFirst();
    const host = await start(gate.hold);
    controllers.push(host.c);
    const late = host.c.worktreeSeedPlan();
    await vi.waitFor(() => expect(host.asked).toHaveLength(1));
    host.changeAndBack();
    gate.fail(Object.assign(new Error("not granted"), { code: "capability_not_granted" }));
    expect(await late).toBeNull();
    expect(host.c.folderTaken()).toBe(false);
    expect(await host.c.worktreeSeedPlan()).toMatchObject(OLD);
  });

  it("drops an answer whose trust lookup finishes after a change and change back", async () => {
    const host = await start();
    controllers.push(host.c);
    let lookedUp: () => void = () => {};
    const looking = new Promise<void>((resolve) => { lookedUp = resolve; });
    const read = host.c.store.worktreeTrust.bind(host.c.store);
    let reached: () => void = () => {};
    const atLookup = new Promise<void>((resolve) => { reached = resolve; });
    vi.spyOn(host.c.store, "worktreeTrust").mockImplementationOnce(async () => { reached(); await looking; return read(); });
    const late = host.c.worktreeSeedPlan();
    await atLookup;
    host.changeAndBack();
    lookedUp();
    expect(await late).toBeNull();
    expect(await host.c.worktreeSeedPlan()).toEqual({ ...OLD, setup: { script: SCRIPT, hash: HASH, trusted: false } });
  });

  it("keeps the answer when the workspace stays as it was, and with a word about the folder meanwhile it shows the line", async () => {
    const gate = holdFirst();
    const host = await start(gate.hold);
    controllers.push(host.c);
    const kept = host.c.worktreeSeedPlan();
    await vi.waitFor(() => expect(host.asked).toHaveLength(1));
    host.switchTo("test");
    gate.finish();
    expect(await kept).toMatchObject(OLD);
    host.word(lost);
    expect(await host.c.worktreeSeedPlan()).toEqual({ share: [], copy: [], taken: true });
    expect(host.reads).toEqual([`${REPO}/${CONFIG}`]);
  });

  it("a change and change back still stops a move to a worktree before the folder is made", async () => {
    const gate = holdFirst();
    const host = await start(gate.hold);
    controllers.push(host.c);
    await host.c.createBot("Relay", "Escalations");
    const moving = host.c.moveToWorktree();
    await vi.waitFor(() => expect(host.asked).toHaveLength(1));
    host.changeAndBack();
    gate.finish();
    expect(await moving).toBe(false);
    expect(host.added).toEqual([]);
  });
});

describe("New worktree thread dialog: a change and change back while it reads", () => {
  it("drops the late answer and shows its last read, for the workspace it is in", async () => {
    const listeners = new Set<(word: FolderWord) => void>();
    const answers: ((plan: WorktreeSeedPlan | null) => void)[] = [];
    const worktreeSeedPlan = vi.fn(() => new Promise<WorktreeSeedPlan | null>((resolve) => { answers.push(resolve); }));
    const c = {
      newWorktreeThread: vi.fn<Controller["newWorktreeThread"]>().mockResolvedValue("thread"),
      gitBranches: vi.fn<Controller["gitBranches"]>().mockResolvedValue({ branches: [], current: "main" }),
      worktreeSeedPlan,
      watchFolder: (fn: (word: FolderWord) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
      openFolderLibrary: vi.fn(),
    };
    await act(async () => { render(<WorktreeDialog c={c} onClose={() => {}} />, root); await settle(); });
    await act(async () => { for (const fn of [...listeners]) fn({ moved: true }); for (const fn of [...listeners]) fn({ moved: true }); await settle(); });
    const last = worktreeSeedPlan.mock.calls.length - 1;
    expect(last).toBeGreaterThan(0);
    await act(async () => { answers[0]?.(OLD); await settle(); });
    expect(section()).toBeNull();
    await act(async () => { answers[last]?.(NEW); await settle(); });
    expect(section()?.textContent).toContain("Link from the main checkout: packages");
    expect(section()?.textContent).not.toContain(".env.local");
  });

  it("over the Agent's own controller, reads once more and shows the file as it is now", async () => {
    const gate = holdFirst();
    const host = await start(gate.hold);
    try {
      await act(async () => { render(<WorktreeDialog c={host.c} onClose={() => {}} />, root); await settle(); });
      await vi.waitFor(() => expect(host.asked).toHaveLength(1));
      host.files.set(`${REPO}/${CONFIG}`, NOW);
      await act(async () => { host.changeAndBack(); await settle(); });
      await act(async () => { gate.finish(); await settle(); });
      await vi.waitFor(() => expect(section()?.textContent).toContain("Link from the main checkout: packages"));
      expect(section()?.textContent).not.toContain(".env.local");
      expect(host.reads.at(-1)).toBe(`${REPO}/${CONFIG}`);
      expect(host.reads).not.toContain(`${OTHER}/${CONFIG}`);
    } finally {
      await host.c.dispose();
    }
  });
});
