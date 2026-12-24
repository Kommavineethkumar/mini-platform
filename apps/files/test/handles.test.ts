// A file's handle on the side of Files: it stands for the file wherever Files takes it, tells nobody where that is, and is not for agents.
import { beforeEach, describe, expect, it } from "vitest";
import { HANDLE_PREFIX, HANDLES_KEPT, newFileRef } from "../src/handle/handles";
import { targetOf, UNKNOWN_FILE } from "../src/handle/openHandle";
import { FILE_REF } from "../src/handle/ref";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const FILES = { "Clients/Acme/Price list.pdf": "x", "Clients/Acme/notes.md": "n", "2026-12-31 invoice.pdf": "i", "loose.txt": "t", "Clients/list.md": "l" };
let h: ReturnType<typeof fakeCtx>;
beforeEach(() => { h = fakeCtx(FILES); h.ctx.settings = { labsMakeFrom: true }; });

const make = async (path: string) => (await worker["files.handle.v1"]({ path }, h.ctx)).ref;
const find = async (ref: string) => (await worker["files.handle.find.v1"]({ ref }, h.ctx)).found;
const here = (path: string, kind = "file") => ({ state: "here", path, kind });
const as = async <T,>(who: Record<string, unknown>, go: () => Promise<T>): Promise<T> => { const was = { actor: h.ctx.actor, task: h.ctx.task }; Object.assign(h.ctx, who); try { return await go(); } finally { Object.assign(h.ctx, was); } };

describe("files.handle.v1", () => {
  it("gives a random id and nothing else, so nothing of the file's name or folder", async () => {
    const out = await worker["files.handle.v1"]({ path: "Clients/Acme/Price list.pdf" }, h.ctx);
    expect(out).toEqual({ ref: expect.stringMatching(FILE_REF) });
    expect(newFileRef("01234567-89ab-4def-8123-456789abcdef")).toBe("f_0123456789abcdef");
  });
  it("gives a file the handle it has, and two files two", async () => {
    const a = await make("loose.txt");
    expect(await make("loose.txt")).toBe(a);
    expect(await make("Clients")).not.toBe(a);
    expect((await worker["files.handle.find.v1"]({ path: "loose.txt" }, h.ctx))).toEqual({ ref: a });
    expect(await worker["files.handle.find.v1"]({ path: "Clients/list.md" }, h.ctx)).toEqual({});
  });
  it("is for Files and the person, and refuses every other app, every agent and every run", async () => {
    await as({ actor: { kind: "app", appId: "dev.mini.files" } }, () => make("loose.txt"));
    const before = h.store.size;
    for (const who of [{ actor: { kind: "agent", appId: "dev.mini.agent", task: "t1" } }, { actor: { kind: "external", agentId: "x", name: "X" } }, { actor: { kind: "system" } }, { actor: { kind: "app", appId: "dev.mini.canvas" } }, { actor: { kind: "app", appId: "dev.mini.files" }, task: "t1" }, { task: "t1" }]) {
      await expect(as(who, async () => make("Clients"))).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(h.store.size).toBe(before);
  });
  it("is off, and keeps nothing, while the switch is; what was given out still opens", async () => {
    const ref = await make("loose.txt"), kept = h.store.size;
    h.ctx.settings = {};
    await expect(make("Clients")).rejects.toMatchObject({ code: "forbidden" });
    expect(h.store.size).toBe(kept);
    expect(await find(ref)).toEqual(here("loose.txt"));
  });
  it("refuses what Files keeps closed, the workspace itself, Trash, a way out and a file that is not there", async () => {
    for (const path of [".env", "keys/server.pem", "", ".mini-trash/t_1/a", "../other", "/etc/passwd", "gone.md"]) await expect(make(path), path).rejects.toThrow();
    expect([...h.store.keys()].filter((k) => k.startsWith(HANDLE_PREFIX))).toEqual([]);
  });
  it("keeps a bounded list: the one given out longest ago goes", async () => {
    for (let i = 0; i < HANDLES_KEPT; i++) h.store.set(`${HANDLE_PREFIX}f_${String(i).padStart(16, "0")}`, { path: `old/${i}`, at: i + 1 });
    const ref = await make("loose.txt"), kept = [...h.store.keys()].filter((k) => k.startsWith(HANDLE_PREFIX));
    expect(kept).toHaveLength(HANDLES_KEPT);
    expect(kept).toContain(HANDLE_PREFIX + ref);
    expect(kept).not.toContain(`${HANDLE_PREFIX}f_${"0".repeat(16)}`);
  });
});

describe("a handle follows its file", () => {
  it("through a rename, a move, and a rename of a folder above it", async () => {
    const ref = await make("Clients/Acme/Price list.pdf"), folder = await make("Clients/Acme");
    await worker["files.rename.v1"]({ path: "Clients/Acme/Price list.pdf", name: "Prices.pdf" }, h.ctx);
    expect(await find(ref)).toEqual(here("Clients/Acme/Prices.pdf"));
    await worker["files.rename.v1"]({ path: "Clients/Acme", name: "Acme Ltd" }, h.ctx);
    expect(await find(ref)).toEqual(here("Clients/Acme Ltd/Prices.pdf"));
    expect(await find(folder)).toEqual(here("Clients/Acme Ltd", "dir"));
    await worker["files.move.v1"]({ path: "Clients/Acme Ltd/Prices.pdf", to: "" }, h.ctx);
    expect(await find(ref)).toEqual(here("Prices.pdf"));
  });
  it("through a tidy and its undo", async () => {
    const ref = await make("loose.txt");
    const done = await worker["files.tidy.apply.v1"]({ by: "kind" }, h.ctx);
    const moved = await find(ref);
    expect(moved).toMatchObject({ state: "here", path: expect.stringMatching(/\/loose\.txt$/) });
    await worker["files.tidy.undo.v1"](done.undo?.input as { id: string }, h.ctx);
    expect(await find(ref)).toEqual(here("loose.txt"));
  });
  it("into Trash and back, also under another name, and never to a new file in its old place", async () => {
    const ref = await make("Clients/Acme/notes.md");
    const { item } = await worker["files.trash.v1"]({ path: "Clients/Acme" }, h.ctx);
    expect(await find(ref)).toEqual({ state: "trash", name: "notes.md" });
    await worker["files.folder.create.v1"]({ path: "Clients/Acme" }, h.ctx);
    await worker["files.create.v1"]({ path: "Clients/Acme/notes.md", content: "another" }, h.ctx);
    expect(await find(ref)).toEqual({ state: "trash", name: "notes.md" });
    expect(await make("Clients/Acme/notes.md")).not.toBe(ref);
    const back = await worker["files.trash.restore.v1"]({ id: item.id }, h.ctx);
    expect(back.keptBoth).toBe(true);
    expect(await find(ref)).toEqual(here(`${back.path}/notes.md`));
  });
  it("and says only that it is not here once Trash was emptied, or for one from another computer", async () => {
    const ref = await make("loose.txt");
    await worker["files.trash.v1"]({ path: "loose.txt" }, h.ctx);
    await worker["files.trash.empty.v1"](undefined, h.ctx);
    for (const unknown of [ref, "f_ffffffffffffffff", "loose.txt"]) expect(await find(unknown)).toEqual({ state: "unknown" });
    expect(targetOf({ state: "unknown" })).toEqual({ problem: UNKNOWN_FILE });
    expect(UNKNOWN_FILE).toBe("This file is on another computer, or was removed.");
  });
});

it("where a handle leads is told to Files and the person alone", async () => {
  const ref = await make("loose.txt");
  await expect(as({ actor: { kind: "app", appId: "dev.mini.files" } }, async () => find(ref))).resolves.toEqual(here("loose.txt"));
  for (const who of [{ actor: { kind: "app", appId: "dev.mini.teamboard" } }, { actor: { kind: "agent", appId: "dev.mini.agent", task: "t" } }, { actor: { kind: "external", agentId: "x", name: "X" } }, { task: "t1" }]) {
    await expect(as(who, async () => find(ref))).rejects.toMatchObject({ code: "forbidden" });
    await expect(as(who, async () => worker["files.handle.find.v1"]({ path: "loose.txt" }, h.ctx))).rejects.toMatchObject({ code: "forbidden" });
  }
});
