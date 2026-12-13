// What it can touch (round one hundred and forty-eight): the Agent's own views hear the word that the person took the
// workspace folder back on the map (`host.fs`), stop asking the host for it, and read it again once it is put back. A run's
// own tool calls are not followed here.
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupHash } from "../src/core/worktree-config";
import { FOLDER_CAP, FolderWatch, TAKEN_LINE, folderBack, folderLost, libraryTarget, refusedAccess, type AccessWord } from "../src/ui/accessTaken";
import { Controller } from "../src/ui/controller";
import { CONFIG, REPO, WT, config, seedHost, seedInit } from "./worktreeSeedFixture";

const lost: AccessWord = { lost: [FOLDER_CAP], back: [] };
const back: AccessWord = { lost: [], back: [FOLDER_CAP] };

describe("what the Agent's views make of the word", () => {
  it("follows only the folder, and an id on both sides says nothing", () => {
    expect(folderLost(lost)).toBe(true);
    expect(folderBack(back)).toBe(true);
    expect(folderLost({ lost: ["host.git", "storage.kv"], back: [] })).toBe(false);
    expect(folderBack({ lost: [], back: ["host.process"] })).toBe(false);
    const both = { lost: [FOLDER_CAP], back: [FOLDER_CAP] };
    expect(folderLost(both)).toBe(false);
    expect(folderBack(both)).toBe(false);
  });

  it("reads only a missing grant as taken", () => {
    expect(refusedAccess({ code: "capability_not_granted" })).toBe(true);
    expect(refusedAccess({ code: "capability_not_declared" })).toBe(false);
    expect(refusedAccess({ code: "forbidden" })).toBe(false);
    expect(refusedAccess(new Error("Not allowed"))).toBe(false);
    expect(refusedAccess(null)).toBe(false);
  });

  it("says it in plain words with no ids, and opens the Agent's own page in the Library", () => {
    expect(TAKEN_LINE).toBe("Mini no longer has access to Files for the Agent. Put it back in Library.");
    expect(TAKEN_LINE).not.toMatch(/host\.fs|dev\.mini|capability/);
    expect(libraryTarget(5)).toEqual({ app: "core", view: "library", params: { appId: "dev.mini.agent", section: "granted", n: 5 } });
  });

  it("holds the word in its own workspace, tells only a change, and ignores another area", () => {
    let ws = "a";
    const watch = new FolderWatch(() => ws);
    const heard = vi.fn();
    const off = watch.watch(heard);
    watch.access({ lost: ["host.git"], back: [] });
    expect(watch.taken()).toBe(false);
    expect(heard).not.toHaveBeenCalled();
    watch.access(lost);
    expect(watch.taken()).toBe(true);
    watch.access(lost);
    expect(heard).toHaveBeenCalledTimes(1);
    ws = "b";
    expect(watch.taken()).toBe(false);
    ws = "a";
    expect(watch.taken()).toBe(true);
    watch.access(back);
    expect(watch.taken()).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
    off();
    watch.access(lost);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe("Controller: the worktree setup file while the folder is taken", () => {
  const SCRIPT = "pnpm install --offline";
  const HASH = setupHash(SCRIPT);
  const FULL = config({ share: ["node_modules"], copy: [".env.local"], setup: SCRIPT });
  const both = { [`${REPO}/${CONFIG}`]: FULL, [`${WT}/${CONFIG}`]: FULL };
  const controllers: Controller[] = [];
  afterEach(async () => { for (const c of controllers.splice(0)) await c.dispose(); });

  /** The worktree fixture, with the shell's `access` word kept so a test can send it. */
  async function start(opts: Parameters<typeof seedHost>[0] = {}, cap?: (cap: string, op: string, input: unknown, next: () => Promise<unknown>) => Promise<unknown>) {
    const host = seedHost(opts);
    const heard = new Set<(change: AccessWord) => void>();
    const plain = host.mini.cap;
    const openView = vi.fn();
    const mini = {
      ...host.mini,
      ui: { ...host.mini.ui, openView },
      on: (type: string, cb: (change: AccessWord) => void) => {
        if (type !== "access") return () => {};
        heard.add(cb);
        return () => { heard.delete(cb); };
      },
      cap: (c: string, op: string, input: unknown) => (cap ? cap(c, op, input, () => plain(c, op, input)) : plain(c, op, input)),
    };
    const c = new Controller(mini as never, seedInit as never);
    controllers.push(c);
    await c.load();
    const word = (change: AccessWord) => { for (const cb of [...heard]) cb(change); };
    return { ...host, c, word, heard, openView, mini };
  }

  it("asks the host nothing while taken, and reads the file again once put back", async () => {
    const { c, word, reads } = await start({ files: both });
    const told = vi.fn();
    c.watchFolder(told);
    word(lost);
    expect(c.folderTaken()).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
    expect(await c.worktreeSeedPlan()).toEqual({ share: [], copy: [], taken: true });
    expect(await c.worktreeSeedPlan()).toEqual({ share: [], copy: [], taken: true });
    expect(reads).toEqual([]);
    word(back);
    expect(c.folderTaken()).toBe(false);
    expect(told).toHaveBeenCalledTimes(2);
    expect(await c.worktreeSeedPlan()).toEqual({ share: ["node_modules"], copy: [".env.local"], setup: { script: SCRIPT, hash: HASH, trusted: false } });
    expect(reads).toEqual([`${REPO}/${CONFIG}`]);
  });

  it("still has no plan with the lab off, taken or not", async () => {
    const { c, word, reads } = await start({ lab: false, files: both });
    word(lost);
    expect(await c.worktreeSeedPlan()).toBeNull();
    expect(reads).toEqual([]);
  });

  it("ignores a word about another area", async () => {
    const { c, word, reads } = await start({ files: both });
    word({ lost: ["host.git", "host.process"], back: [] });
    expect(c.folderTaken()).toBe(false);
    expect((await c.worktreeSeedPlan())?.share).toEqual(["node_modules"]);
    expect(reads).toHaveLength(1);
  });

  it("does not carry a word heard in one workspace to another, and holds it again on coming back", async () => {
    const { c, word, mini, reads } = await start({ files: both });
    word(lost);
    mini.context.workspace = "other";
    expect(c.folderTaken()).toBe(false);
    expect((await c.worktreeSeedPlan())?.taken).toBeUndefined();
    expect(reads).toHaveLength(1);
    mini.context.workspace = "test";
    expect(await c.worktreeSeedPlan()).toEqual({ share: [], copy: [], taken: true });
    expect(reads).toHaveLength(1);
  });

  it("reads a refusal for want of the grant as taken, in place of could not be read", async () => {
    const { c } = await start({ files: both }, async (cap, _op, _input, next) => {
      if (cap === "host.fs") throw Object.assign(new Error("capability host.fs not granted to dev.mini.agent"), { code: "capability_not_granted" });
      return next();
    });
    expect(await c.worktreeSeedPlan()).toEqual({ share: [], copy: [], taken: true });
    // Another refusal keeps its own words.
    const denied = await start({ unreadable: [`${REPO}/${CONFIG}`] });
    expect(await denied.c.worktreeSeedPlan()).toEqual({ share: [], copy: [], problem: "it could not be read" });
  });

  it("never lets an answer to a read sent before the word undo it", async () => {
    let finish: () => void = () => {};
    const held = new Promise<void>((resolve) => { finish = resolve; });
    let asked = false;
    const { c, word } = await start({ files: both }, async (cap, _op, _input, next) => {
      if (cap === "host.fs") { asked = true; await held; }
      return next();
    });
    const plan = c.worktreeSeedPlan();
    await vi.waitFor(() => expect(asked).toBe(true));
    word(lost);
    finish();
    expect(await plan).toEqual({ share: [], copy: [], taken: true });
  });

  it("does not check or run the approved script while taken, and makes the thread", async () => {
    const { c, word, reads, started, added } = await start({ files: both });
    word(lost);
    const id = await c.newWorktreeThread({ title: "Fix login", seed: { share: [], copy: [], setupHash: HASH } });
    expect(id).toBeTruthy();
    expect(added).toHaveLength(1);
    expect(reads).toEqual([]);
    expect(started).toEqual([]);
    expect(c.state.conv?.worktree?.setup).toMatchObject({ hash: HASH, skipped: "unavailable" });
  });

  it("opens the Agent's own page in the Library and changes nothing", async () => {
    const { c, openView, reads, started } = await start({ files: both });
    c.openFolderLibrary();
    expect(openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ app: "core", view: "library", params: expect.objectContaining({ appId: "dev.mini.agent", section: "granted" }) }));
    expect(reads).toEqual([]);
    expect(started).toEqual([]);
  });

  it("stops hearing the word once closed", async () => {
    const { c, heard } = await start({ files: both });
    expect(heard.size).toBe(1);
    await c.dispose();
    expect(heard.size).toBe(0);
  });
});
