// @vitest-environment happy-dom
// What it can touch (round one hundred and fifty-seven): another workspace comes into view while a new worktree thread is
// made. It stops before the next step that acts (making the folder, making the chat), makes no chat for the old workspace,
// and says so in one calm line where it reports; a folder already made is left as it is, and the line says where. A
// workspace that changes and comes back between two checks counts as changed, for a move to a worktree too.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOVED_AWAY_NOTE, THREAD_MOVED_AWAY_NOTE, threadMovedAwayNote } from "../src/core/worktree";
import { setupHash } from "../src/core/worktree-config";
import type { Conversation } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { reviewNoteQueues } from "../src/ui/reviewNotes";
import { WorktreeDialog } from "../src/ui/WorktreeDialog";
import { CONFIG, REPO, WT, config, seedHost, seedInit } from "./worktreeSeedFixture";

const SCRIPT = "pnpm install --offline";
const HASH = setupHash(SCRIPT);
const FULL = config({ share: ["node_modules"], copy: [".env.local"], setup: SCRIPT });

type Hold = "branches" | "worktreeAdd" | "setupStart";

/**
 * A controller over the worktree fixture whose shell can bring another workspace into view, and whose git and setup start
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
      const out = await plain(cap, op, input);
      if (cap === "host.process" && op === "start") await wait("setupStart");
      return out;
    },
  };
  const c = new Controller(mini as never, seedInit as never);
  await c.load();
  const saved: Conversation[] = [];
  const save = c.store.saveConversation.bind(c.store);
  vi.spyOn(c.store, "saveConversation").mockImplementation(async (conv: Conversation) => { saved.push(conv); return save(conv); });
  const switchTo = (workspace: string) => {
    context.workspace = workspace;
    for (const cb of [...contexts]) cb({ context: { workspace } });
  };
  /** The chats saved with a worktree: a new worktree thread. */
  const threads = () => saved.filter((x) => x.worktree);
  return { ...host, c, switchTo, atHold, release, threads };
}

const settle = async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve(); };

describe("Controller: a new worktree thread when the workspace changes while it is made", () => {
  const controllers: Controller[] = [];
  afterEach(async () => {
    for (const c of controllers.splice(0)) await c.dispose();
    reviewNoteQueues.reset();
  });

  async function making(hold: Hold, back = false) {
    const host = await start(hold);
    controllers.push(host.c);
    const made = host.c.newWorktreeThread({ title: "Fix login", seed: { share: ["node_modules"], copy: [".env.local"], setupHash: HASH } });
    await host.atHold;
    host.switchTo("other");
    if (back) host.switchTo("test");
    host.release();
    return { ...host, id: await made };
  }

  it("makes no folder and no chat when the workspace changes before the folder is made, and says so in one calm line", async () => {
    const { c, added, removed, started, id, threads } = await making("branches");
    expect(id).toBeUndefined();
    expect(added).toEqual([]);
    expect(removed).toEqual([]);
    expect(started).toEqual([]);
    expect(threads()).toEqual([]);
    expect(c.state.error).toBe(THREAD_MOVED_AWAY_NOTE);
    expect(c.state.error).not.toMatch(/Could not|worktreeAdd|conv_|error/i);
  });

  it("leaves a folder already made as it is, makes no chat, and says where the folder is", async () => {
    const { c, added, removed, order, id, threads } = await making("worktreeAdd");
    expect(id).toBeUndefined();
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ share: ["node_modules"], copy: [".env.local"] });
    expect(removed).toEqual([]);
    expect(order).toEqual(["worktreeAdd"]);
    expect(threads()).toEqual([]);
    expect(c.state.error).toBe(threadMovedAwayNote(WT));
    expect(c.state.error).toContain("was not made");
    expect(c.state.error).toContain(`left as it is, at ${WT}.`);
  });

  it("stops a setup script it already started, since no chat holds it, and makes no chat", async () => {
    const { c, removed, order, id, threads } = await making("setupStart");
    expect(id).toBeUndefined();
    expect(order).toEqual(["worktreeAdd", "start task-1", "kill task-1"]);
    expect(removed).toEqual([]);
    expect(threads()).toEqual([]);
    expect(c.state.error).toBe(threadMovedAwayNote(WT));
  });

  it("keeps its line after the switch to the new workspace has settled", async () => {
    const { c } = await making("worktreeAdd");
    await settle();
    expect(c.state.error).toBe(threadMovedAwayNote(WT));
  });

  it("counts a workspace that changes and comes back as changed", async () => {
    const { c, added, id, threads } = await making("branches", true);
    expect(id).toBeUndefined();
    expect(added).toEqual([]);
    expect(threads()).toEqual([]);
    await settle();
    expect(c.state.error).toBe(THREAD_MOVED_AWAY_NOTE);
  });

  it("makes the thread as before when the workspace stays the same", async () => {
    const host = await start();
    controllers.push(host.c);
    const id = await host.c.newWorktreeThread({ title: "Fix login", seed: { share: [], copy: [], setupHash: HASH } });
    expect(id).toBeTruthy();
    expect(host.threads()).toHaveLength(1);
    expect(host.started).toHaveLength(1);
    expect(host.c.state.error).toBeUndefined();
  });

  it("says nothing once the Agent is closed", async () => {
    const host = await start("worktreeAdd");
    controllers.push(host.c);
    const made = host.c.newWorktreeThread({ title: "Fix login" });
    await host.atHold;
    await host.c.dispose();
    host.release();
    expect(await made).toBeUndefined();
    expect(host.removed).toEqual([]);
    expect(host.threads()).toEqual([]);
    expect(host.c.state.error).toBeUndefined();
  });
});

describe("Controller: a move to a worktree when the workspace changes and comes back", () => {
  const controllers: Controller[] = [];
  afterEach(async () => {
    for (const c of controllers.splice(0)) await c.dispose();
    reviewNoteQueues.reset();
  });

  it("makes no folder and moves no chat", async () => {
    const host = await start("branches");
    controllers.push(host.c);
    await host.c.createBot("Relay", "Escalations");
    const move = host.c.moveToWorktree();
    await host.atHold;
    host.switchTo("other");
    host.switchTo("test");
    host.release();
    expect(await move).toBe(false);
    expect(host.added).toEqual([]);
    await settle();
    expect(host.c.state.error).toBe(MOVED_AWAY_NOTE);
  });
});

describe("WorktreeDialog: a thread not made because the workspace changed", () => {
  let root: HTMLElement;
  const controllers: Controller[] = [];
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
  afterEach(async () => {
    await act(() => render(null, root));
    root.remove();
    for (const c of controllers.splice(0)) await c.dispose();
    reviewNoteQueues.reset();
  });
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find((el) => el.textContent?.trim() === label);
    if (!found) throw new Error(`Missing button: ${label}`);
    return found;
  };

  it.each([false, true])("saves the new worktree thread without taking over a later chat (switched: %s)", async (switched) => {
    const host = await start("worktreeAdd");
    const c = host.c;
    controllers.push(c);
    await c.createBot("Later chat", "Offline fixture");
    const later = c.state.conv?.id;
    if (!later) throw new Error("Later chat was not saved");
    await c.store.setDraft(later, "Leave the newer chat's draft here");
    await c.createBot("Original chat", "Offline fixture");
    const original = c.state.conv?.id;
    expect(original).toBeTruthy();

    const paint = (dialog: boolean): void => { render(<><Chat c={c} />{dialog && <WorktreeDialog c={c} onClose={onClose} />}</>, root); };
    const onClose = vi.fn(() => { paint(false); });
    await act(async () => { paint(true); await settle(); });
    const title = root.querySelector<HTMLInputElement>(".ag-wt-form input.inp");
    if (!title) throw new Error("Worktree title editor missing");
    await act(() => {
      title.value = "Pending A worktree";
      title.dispatchEvent(new Event("input", { bubbles: true }));
      button("Make thread").click();
    });
    try {
      await host.atHold;
      expect(host.added).toHaveLength(1);
      expect(c.state.conv?.id).toBe(original);
      if (switched) {
        // The Shell's chat selection calls the same controller entry point while this dialog is busy.
        await act(async () => { await c.open(later); await settle(); });
        expect(c.state.conv?.id).toBe(later);
        await vi.waitFor(() => expect(root.querySelector("textarea")?.value).toBe("Leave the newer chat's draft here"));
      }
    } finally {
      await act(async () => { host.release(); await settle(); });
    }
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    const created = host.threads();
    expect(created).toHaveLength(1);
    const thread = created[0];
    if (!thread) throw new Error("No stored worktree thread");
    expect(thread.title).toBe("Pending A worktree");
    expect((await c.store.getConversation(thread.id))?.worktree?.path).toBe(WT);
    expect(host.removed).toEqual([]);
    expect(host.started).toEqual([]);
    expect(c.state.conv?.id).toBe(switched ? later : thread.id);
    if (switched) {
      expect(root.querySelector("textarea")?.value).toBe("Leave the newer chat's draft here");
      expect(await c.store.getDraft(later)).toBe("Leave the newer chat's draft here");
    }
  });

  it("shows the controller's calm line where it reports, stays open, and keeps the keyboard where it was", async () => {
    const host = await start("worktreeAdd");
    controllers.push(host.c);
    const onClose = vi.fn();
    await act(async () => { render(<WorktreeDialog c={host.c} onClose={onClose} />, root); await settle(); });
    const field = root.querySelector<HTMLInputElement>("input.inp");
    field?.focus();
    await act(async () => { button("Make thread").click(); await settle(); });
    await host.atHold;
    await act(async () => { host.switchTo("other"); host.release(); await settle(); });
    await vi.waitFor(() => expect(root.textContent).toContain(THREAD_MOVED_AWAY_NOTE));
    const line = [...root.querySelectorAll('[role="status"]')].find((el) => el.textContent?.startsWith(THREAD_MOVED_AWAY_NOTE));
    expect(line?.textContent).toBe(threadMovedAwayNote(WT));
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(root.textContent).not.toContain("Couldn’t confirm");
    expect(onClose).not.toHaveBeenCalled();
    expect(host.threads()).toEqual([]);
    expect(document.activeElement).toBe(field);
  });

  it("keeps its own line for a thread it could not confirm for another reason", async () => {
    const host = await start();
    controllers.push(host.c);
    vi.spyOn(host.c, "newWorktreeThread").mockResolvedValue(undefined);
    await act(async () => { render(<WorktreeDialog c={host.c} onClose={() => {}} />, root); await settle(); });
    await act(async () => { button("Make thread").click(); await settle(); });
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t confirm the new thread."));
  });
});
