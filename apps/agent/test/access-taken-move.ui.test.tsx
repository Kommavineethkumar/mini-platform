// @vitest-environment happy-dom
// What it can touch (round one hundred and fifty-four): another workspace comes into view while a move to a worktree is
// already past the file's read. The move stops before the next step that acts (making the folder with what the file links
// and copies, moving the chat), does nothing more for the old workspace, and says so in one calm line where the move reports;
// a folder already made is left as it is, and the line says where. A worktree thread's approved setup script is not checked
// or run once the workspace changed.
import { afterEach, describe, expect, it } from "vitest";
import { MOVED_AWAY_NOTE, movedAwayNote } from "../src/core/worktree";
import { setupHash } from "../src/core/worktree-config";
import { Controller } from "../src/ui/controller";
import { reviewNoteQueues } from "../src/ui/reviewNotes";
import { CONFIG, REPO, WT, config, seedHost, seedInit } from "./worktreeSeedFixture";

const SCRIPT = "pnpm install --offline";
const HASH = setupHash(SCRIPT);
const FULL = config({ share: ["node_modules"], copy: [".env.local"], setup: SCRIPT });

type Hold = "branches" | "worktreeAdd" | "setupRead";

/**
 * A controller over the worktree fixture whose shell can bring another workspace into view, and whose git and file reads
 * can be held at one step until the test lets them go.
 */
async function start(hold?: Hold) {
  const host = seedHost({ files: { [`${REPO}/${CONFIG}`]: FULL, [`${WT}/${CONFIG}`]: FULL } });
  const context = host.mini.context;
  const contexts = new Set<(e: unknown) => void>();
  let reached: () => void = () => {};
  const atHold = new Promise<void>((resolve) => { reached = resolve; });
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const wait = async (step: Hold) => { if (hold === step) { reached(); await held; } };
  const plain = host.mini.cap;
  const mini = {
    ...host.mini,
    git: {
      ...host.mini.git,
      branches: async () => { await wait("branches"); return host.mini.git.branches(); },
      worktreeAdd: async (a: Record<string, unknown>) => { const made = await host.mini.git.worktreeAdd(a); await wait("worktreeAdd"); return made; },
    },
    on: (type: string, cb: (e: unknown) => void) => {
      if (type !== "context") return () => {};
      contexts.add(cb);
      return () => { contexts.delete(cb); };
    },
    cap: async (cap: string, op: string, input: unknown) => {
      const path = (input as { path?: unknown } | null)?.path;
      if (cap === "host.fs" && path === `${WT}/${CONFIG}`) await wait("setupRead");
      return plain(cap, op, input);
    },
  };
  const c = new Controller(mini as never, seedInit as never);
  await c.load();
  const switchTo = (workspace: string) => {
    context.workspace = workspace;
    for (const cb of [...contexts]) cb({ context: { workspace } });
  };
  return { ...host, c, switchTo, atHold, release };
}

describe("Controller: a move to a worktree past the file's read when the workspace changes", () => {
  const controllers: Controller[] = [];
  afterEach(async () => {
    for (const c of controllers.splice(0)) await c.dispose();
    reviewNoteQueues.reset();
  });

  async function moving(hold: Hold) {
    const host = await start(hold);
    controllers.push(host.c);
    await host.c.createBot("Relay", "Escalations");
    const conv = host.c.state.conv?.id;
    if (!conv) throw new Error("No chat in front");
    const move = host.c.moveToWorktree();
    await host.atHold;
    host.switchTo("other");
    host.release();
    return { ...host, conv, result: await move };
  }

  it("makes no folder when the workspace changes before it is made, and says so in one calm line", async () => {
    const { c, added, removed, conv, result } = await moving("branches");
    expect(result).toBe(false);
    expect(added).toEqual([]);
    expect(removed).toEqual([]);
    expect(c.state.error).toBe(MOVED_AWAY_NOTE);
    expect(c.state.error).not.toMatch(/Could not|worktreeAdd|conv_|error/i);
    expect((await c.store.getConversation(conv))?.worktree).toBeUndefined();
  });

  it("leaves a folder already made as it is, moves no chat, and says where the folder is", async () => {
    const { c, added, removed, conv, result, order } = await moving("worktreeAdd");
    expect(result).toBe(false);
    // The folder was made with what the file links and copies, in the one call, before the switch was heard.
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ share: ["node_modules"], copy: [".env.local"] });
    // Not undone: nothing removed, no branch deleted.
    expect(removed).toEqual([]);
    expect(order).toEqual(["worktreeAdd"]);
    expect(c.state.error).toBe(movedAwayNote(WT));
    expect(c.state.error).toContain("was not moved");
    expect(c.state.error).toContain(`left as it is, at ${WT}.`);
    expect((await c.store.getConversation(conv))?.worktree).toBeUndefined();
  });

  it("keeps its line after the switch to the new workspace has settled", async () => {
    const { c } = await moving("worktreeAdd");
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    expect(c.state.error).toBe(movedAwayNote(WT));
  });

  it("moves the chat as before when the workspace stays the same", async () => {
    const host = await start();
    controllers.push(host.c);
    await host.c.createBot("Relay", "Escalations");
    expect(await host.c.moveToWorktree()).toBe(true);
    expect(host.c.state.conv?.worktree?.path).toBe(WT);
    expect(host.c.state.error).toBeUndefined();
  });

  it("says nothing once the Agent is closed", async () => {
    const host = await start("worktreeAdd");
    controllers.push(host.c);
    await host.c.createBot("Relay", "Escalations");
    const move = host.c.moveToWorktree();
    await host.atHold;
    await host.c.dispose();
    host.release();
    expect(await move).toBe(false);
    expect(host.removed).toEqual([]);
    expect(host.c.state.error).toBeUndefined();
  });
});

describe("Controller: a worktree thread's approved setup script when the workspace changes", () => {
  const controllers: Controller[] = [];
  afterEach(async () => {
    for (const c of controllers.splice(0)) await c.dispose();
    reviewNoteQueues.reset();
  });

  it("neither checks nor runs the script when the workspace changes while the folder is made", async () => {
    const host = await start("worktreeAdd");
    controllers.push(host.c);
    const making = host.c.newWorktreeThread({ title: "Fix login", seed: { share: [], copy: [], setupHash: HASH } });
    await host.atHold;
    host.switchTo("other");
    host.release();
    await making;
    expect(host.added).toHaveLength(1);
    expect(host.reads).not.toContain(`${WT}/${CONFIG}`);
    expect(host.started).toEqual([]);
    expect(host.order).toEqual(["worktreeAdd"]);
  });

  it("does not run the script when the workspace changes while it is checked", async () => {
    const host = await start("setupRead");
    controllers.push(host.c);
    const making = host.c.newWorktreeThread({ title: "Fix login", seed: { share: [], copy: [], setupHash: HASH } });
    await host.atHold;
    host.switchTo("other");
    host.release();
    await making;
    expect(host.reads).toContain(`${WT}/${CONFIG}`);
    expect(host.started).toEqual([]);
  });

  it("runs the approved script as before when the workspace stays the same", async () => {
    const host = await start();
    controllers.push(host.c);
    const id = await host.c.newWorktreeThread({ title: "Fix login", seed: { share: [], copy: [], setupHash: HASH } });
    expect(id).toBeTruthy();
    expect(host.started).toHaveLength(1);
  });
});
