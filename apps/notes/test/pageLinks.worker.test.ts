// Which pages the notes name, through the worker: `notes.page.links.v1` over a stored library, for the Browser and nobody else.
import { parsePageLinks } from "@mini/sdk/page-links";
import { describe, expect, it } from "vitest";
import { KEY_PREFIX, type Note } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const README = "https://github.com/mini/mini/blob/main/README.md";
const BROWSER = { kind: "app", appId: "dev.mini.browser" };
type Ctx = ReturnType<typeof fakeCtx>["ctx"];
const as = (ctx: Ctx, actor: unknown, task?: string) => ({ ...ctx, actor, ...(task ? { task } : {}) } as Ctx);
const create = async (ctx: Ctx, input: Record<string, unknown>) => (await worker["notes.create.v1"](input as never, ctx)).note;
/** The answer, which the Browser must be able to take as it is. */
async function links(ctx: Ctx) {
  const out = await worker["notes.page.links.v1"]({}, as(ctx, BROWSER));
  expect(parsePageLinks(JSON.parse(JSON.stringify(out)))).toEqual(out);
  return out;
}

describe("notes.page.links.v1", () => {
  it("names each note's pages, what it is and how to open it, without the trash and without its text", async () => {
    const { ctx } = fakeCtx();
    const clip = await create(as(ctx, BROWSER), { text: "Mini README\n\nA small platform.", kinFrom: "tab_1", kinPage: README });
    const mark = await create(ctx, { text: "Spec", kind: "bookmark", url: "https://example.com/spec?v=2", sourceTitle: "Spec" });
    const plain = await create(ctx, { text: "Plan\nsee [this](https://example.com/a) and www.example.org/b." });
    await create(ctx, { text: "Shopping\nmilk" });
    const old = await create(ctx, { text: `Old\n${README}` });
    await worker["notes.delete.v1"]({ id: old.id }, ctx);

    const { items } = await links(ctx);
    const row = (id: string) => items.find((i) => i.id === id);
    expect(items).toHaveLength(3);
    expect(row(clip.id)).toEqual({ id: clip.id, title: "Mini README", kind: "Clip", updatedAt: clip.updatedAt, open: { view: "main", params: { noteId: clip.id } }, pages: [README] });
    expect(row(mark.id)).toMatchObject({ title: "Spec", kind: "Bookmark", pages: ["https://example.com/spec?v=2"] });
    expect(row(plain.id)).toMatchObject({ title: "Plan", kind: "Note", pages: ["https://example.com/a", "https://www.example.org/b"] });
  });

  it("names a page by its full address when the note has it, so one video is not every video", async () => {
    const { ctx } = fakeCtx();
    await create(as(ctx, BROWSER), { text: "A talk\nhttps://video.example/watch?v=a", kinFrom: "tab_1", kinPage: "https://video.example/watch" });
    expect((await links(ctx)).items.map((i) => i.pages)).toEqual([["https://video.example/watch?v=a"]]);
  });

  it("answers the Browser acting for the person; everyone else hears nothing, and nothing is read for them", async () => {
    const { ctx, calls } = fakeCtx();
    await create(ctx, { text: `Cites\n${README}` });
    calls.length = 0;
    for (const c of [as(ctx, BROWSER, "run_1"), as(ctx, { kind: "agent", appId: "dev.mini.browser" }), as(ctx, { kind: "app", appId: "dev.mini.agent" }), as(ctx, { kind: "external" }), ctx]) {
      expect(await worker["notes.page.links.v1"]({}, c)).toEqual({ items: [] });
    }
    expect(calls).toEqual([]);
  });

  it("reads a library larger than one window, passes over what it cannot read, and changes nothing", async () => {
    const { ctx, store, calls } = fakeCtx();
    for (let i = 0; i < 70; i++) {
      const n: Note = { id: `n_${String(i).padStart(3, "0")}`, text: i % 10 === 0 ? `Cites ${i}\n${README}` : `Other ${i}`, pinned: false, createdAt: i + 1, updatedAt: i + 1 };
      store.set(KEY_PREFIX + n.id, n);
    }
    store.set(`${KEY_PREFIX}n_bad`, { id: "n_bad" });
    const before = JSON.stringify([...store]);
    calls.length = 0;
    expect((await links(ctx)).items.map((i) => i.title)).toEqual(["Cites 60", "Cites 50", "Cites 40", "Cites 30", "Cites 20", "Cites 10", "Cites 0"]);
    expect(JSON.stringify([...store])).toBe(before);
    expect(calls.every((c) => c.capability === "storage.kv" && ["get", "getMany", "getPrefix", "list"].includes(c.op))).toBe(true);
  });

  describe("in a team workspace or project", () => {
    const TEAM = "collab/v1/t/w:acct/acct/org/ws_1/notes", PROJECT = "collab/v1/t/j:acct/acct/org/ws_1/p1/notes";
    const at = { account: "acct", org: "acct/org", workspace: "ws_1" };
    const note = (id: string, text: string, over: Partial<Note> = {}): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: 5, ...over });
    const kept = (value: unknown) => ({ value, seq: 1, by: "u_2", at: 9 });
    const inTeam = (context: Record<string, unknown> = at) => {
      const f = fakeCtx();
      Object.assign(f.ctx.context, context);
      f.store.set(`${KEY_PREFIX}n_own`, note("n_own", `Mine\n${README}`));
      f.store.set(`${TEAM}/e/n_team`, kept(note("n_team", `Launch plan\n${README}`, { updatedAt: 8 })));
      f.store.set(`${TEAM}/e/n_mark`, kept(note("n_mark", "Spec\nhttps://example.com/spec", { kind: "bookmark" })));
      f.store.set(`${TEAM}/e/n_gone`, { tomb: true, seq: 2, by: "u_2", at: 9 });
      f.store.set(`${TEAM}/e/n_bad`, kept({ id: "n_other", text: README }));
      f.store.set(`${TEAM}/meta`, { v: 1, head: 3 });
      f.store.set(`${PROJECT}/e/n_project`, kept(note("n_project", `Of the project\n${README}`)));
      return f;
    };

    it("adds the team's notes from this device's copy, says whose they are, and opens no room", async () => {
      const { ctx, calls } = inTeam();
      const { items } = await links(ctx);
      expect(items.map((i) => [i.title, i.kind, i.sub])).toEqual([["Launch plan", "Note", "Team notes"], ["Mine", "Note", undefined], ["Spec", "Bookmark", "Team notes"]]);
      expect(items[0]).toMatchObject({ id: "team:n_team", updatedAt: 8, open: { view: "main", params: { noteId: "n_team" } }, pages: [README] });
      expect(calls.every((c) => c.capability === "storage.kv" && ["get", "getMany", "getPrefix", "list"].includes(c.op))).toBe(true);
    });

    it("answers the project's notes in a project, never the ones of the workspace around it", async () => {
      expect((await links(inTeam({ ...at, project: "p1" }).ctx)).items.map((i) => [i.title, i.sub])).toEqual([["Mine", undefined], ["Of the project", "Project notes"]]);
      expect((await links(inTeam({ ...at, project: "p2" }).ctx)).items.map((i) => i.title)).toEqual(["Mine"]);
    });

    it("leaves the team's notes out once access was taken away, and in a workspace that is only on this device", async () => {
      const taken = inTeam();
      taken.store.set(`${TEAM}/access-removed`, true);
      expect((await links(taken.ctx)).items.map((i) => i.title)).toEqual(["Mine"]);
      expect((await links(inTeam({ workspace: "ws_1" }).ctx)).items.map((i) => i.title)).toEqual(["Mine"]);
    });

    it("an agent run hears nothing of them", async () => {
      const { ctx, calls } = inTeam();
      expect(await worker["notes.page.links.v1"]({}, as(ctx, BROWSER, "run_1"))).toEqual({ items: [] });
      expect(calls).toEqual([]);
    });
  });

  it("says so when the notes cannot be read", async () => {
    const { ctx } = fakeCtx();
    ctx.cap = (async () => { throw new Error("storage is closed"); }) as typeof ctx.cap;
    await expect(worker["notes.page.links.v1"]({}, as(ctx, BROWSER))).rejects.toThrow("storage is closed");
  });
});
