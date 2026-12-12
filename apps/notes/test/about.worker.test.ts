// "Kept about this" through the worker: `notes.about.v1` over a stored library, and the note jotted in the panel.
import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { aboutSource } from "../src/about/source";
import { ABOUT_AGENT_APP, aboutSubject, jotInput } from "../src/about/match";
import { APP_ID, KEY_PREFIX, type Note } from "../src/core";
import { fakeCtx } from "./fake-ctx";

const README = "https://github.com/mini/mini/blob/main/README.md";
const NOTES_UI = { kind: "app", appId: APP_ID };
const BROWSER = { kind: "app", appId: "dev.mini.browser" };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("Expected a value"); return v; };
const as = (ctx: ReturnType<typeof fakeCtx>["ctx"], actor: unknown) => ({ ...ctx, actor } as typeof ctx);
const about = (ctx: ReturnType<typeof fakeCtx>["ctx"], input: unknown) => worker["notes.about.v1"](input as never, ctx);
const create = (ctx: ReturnType<typeof fakeCtx>["ctx"], input: Record<string, unknown>) => worker["notes.create.v1"](input as never, ctx);

describe("notes.about.v1", () => {
  it("answers a page's clips, citing notes and site notes from what the real captures stored", async () => {
    const { ctx } = fakeCtx();
    // "Save page to Notes" from the Browser (`create.note` with the tab and its page), a `share.url` capture, a plain note.
    const clip = await create(as(ctx, BROWSER), { text: `Mini README\n\nMini README\n${README}\n\nMini is a small platform.`, kinFrom: "tab_1", kinPage: README });
    const shared = await create(ctx, { text: `Mini README\n${README}\n\nAn excerpt`, url: README, sourceTitle: "Mini README", app: "Browser", kind: "note" });
    const issue = await create(ctx, { text: "Issue 4", url: "https://github.com/mini/mini/issues/4", sourceTitle: "Issue 4" });
    await create(ctx, { text: "Shopping\nmilk" });
    const trashed = await create(ctx, { text: "Old", url: README });
    await worker["notes.delete.v1"]({ id: trashed.id }, ctx);

    const answer = await about(ctx, { url: `${README}#install`, title: "Mini README" });
    expect(answer.subject).toEqual({ kind: "page", title: "Mini README", detail: "github.com", url: README });
    expect(answer.sections.map((s) => [s.title, s.total, s.notes.map((n) => n.id)])).toEqual([
      ["Clips from this page", 1, [clip.id]],
      ["Notes that cite it", 1, [shared.id]],
      ["From this site", 1, [issue.id]],
    ]);
    expect(answer.sections[0]?.notes[0]).toMatchObject({ kind: "clip", title: "Mini README", snippet: "Mini is a small platform." });
    // A row is never the note: no text leaves with it.
    expect(Object.keys(must(answer.sections[0]?.notes[0])).sort()).toEqual(["createdAt", "id", "kind", "pinned", "snippet", "title", "updatedAt"]);
  });

  it("reads a library larger than one window, a window at a time, and changes nothing", async () => {
    const { ctx, store, calls } = fakeCtx();
    for (let i = 0; i < 70; i++) {
      const n: Note = { id: `n_${i.toString(36).padStart(3, "0")}`, text: i % 10 === 0 ? `Cites ${i}\n${README}` : `Other ${i}`, pinned: false, createdAt: i, updatedAt: i };
      store.set(KEY_PREFIX + n.id, n);
    }
    const before = JSON.stringify([...store]);
    calls.length = 0;
    const answer = await about(ctx, { url: README });
    expect(answer.sections).toHaveLength(1);
    expect(answer.sections[0]).toMatchObject({ id: "cites", total: 7 });
    expect(answer.sections[0]?.notes.map((n) => n.title)).toEqual(["Cites 60", "Cites 50", "Cites 40", "Cites 30", "Cites 20", "Cites 10", "Cites 0"]);
    expect(JSON.stringify([...store])).toBe(before);
    expect(calls.every((c) => c.capability === "storage.kv" && ["get", "getMany", "getPrefix", "list"].includes(c.op))).toBe(true);
  });

  it("reads nothing and answers no subject for input that names nothing usable", async () => {
    const { ctx, calls } = fakeCtx();
    for (const input of [undefined, {}, { url: "file:///etc/passwd" }, { url: "javascript:alert(1)", chatId: "a b" }, "https://github.com"]) {
      expect(await about(ctx, input)).toEqual({ subject: null, sections: [] });
    }
    expect(calls).toEqual([]);
  });

  it("answers the notes an Agent chat made and the notes jotted about it", async () => {
    const { ctx } = fakeCtx();
    const made = await create(as(ctx, { kind: "agent", appId: ABOUT_AGENT_APP }), { text: "Ring buffer summary", kinFrom: "c_ring" });
    await create(as(ctx, { kind: "agent", appId: ABOUT_AGENT_APP }), { text: "Queues", kinFrom: "c_other" });
    const chat = must(aboutSubject({ title: "Ring buffers" }, { id: "c_ring", appId: ABOUT_AGENT_APP }));
    const jot = await create(as(ctx, NOTES_UI), jotInput(chat, "Ask about wraparound"));
    expect(jot.note).toMatchObject({ kind: "note", source: { appId: ABOUT_AGENT_APP, id: "c_ring" }, text: "Ask about wraparound\n\n> — Source: Ring buffers · via Agent" });
    const answer = await about(ctx, { chatId: "c_ring", title: "Ring buffers" });
    expect(answer.subject).toEqual({ kind: "chat", title: "Ring buffers", detail: "Agent chat", chatId: "c_ring" });
    expect(answer.sections.map((s) => [s.title, s.notes.map((n) => n.id)])).toEqual([["Notes this chat made", [made.id]], ["Notes that cite it", [jot.id]]]);
  });
});

describe("a note jotted about the subject", () => {
  it("about a page is a plain note with the citation, found again under “Notes that cite it”", async () => {
    const { ctx } = fakeCtx();
    const page = must(aboutSubject({ url: README, title: "Mini README" }));
    const jot = await create(as(ctx, NOTES_UI), jotInput(page, "Check the install steps"));
    expect(jot.note.kind).toBe("note");
    expect(jot.note.text).toBe(`Check the install steps\n\n> — Source: [Mini README](${README})`);
    expect(jot.note.source).toBeUndefined();
    expect((await about(ctx, { url: README })).sections.map((s) => [s.id, s.notes.map((n) => n.id)])).toEqual([["cites", [jot.id]]]);
  });

  it("about a document names its path, found again by the path", async () => {
    const { ctx } = fakeCtx();
    const doc = must(aboutSubject({ path: "/home/ada/papers/ring.pdf", page: 3, title: "Ring buffers" }));
    const jot = await create(as(ctx, NOTES_UI), jotInput(doc, "Figure 2"));
    const answer = await about(ctx, { path: "/home/ada/papers/ring.pdf" });
    expect(answer.subject).toEqual({ kind: "document", title: "ring.pdf", detail: "/home/ada/papers/ring.pdf", path: "/home/ada/papers/ring.pdf" });
    expect(answer.sections.map((s) => [s.id, s.notes.map((n) => n.id)])).toEqual([["cites", [jot.id]]]);
  });

  it("keeps the chat as its source only from Notes' own view", async () => {
    const chat = { id: "c_ring", appId: ABOUT_AGENT_APP };
    expect(aboutSource(chat, NOTES_UI)).toEqual({ appId: ABOUT_AGENT_APP, id: "c_ring" });
    for (const actor of [{ kind: "user" }, { kind: "agent", appId: ABOUT_AGENT_APP }, { kind: "external" }, BROWSER, { kind: "app", appId: `${APP_ID}.evil` }, undefined]) {
      expect(aboutSource(chat, actor)).toBeUndefined();
    }
    for (const bad of [undefined, "c_ring", { id: "c_ring" }, { id: "", appId: ABOUT_AGENT_APP }, { id: "a\u0000b", appId: ABOUT_AGENT_APP }, { id: "n_1", appId: APP_ID }]) {
      expect(aboutSource(bad, NOTES_UI)).toBeUndefined();
    }
    const { ctx } = fakeCtx();
    const byAgent = await create(as(ctx, { kind: "agent", appId: ABOUT_AGENT_APP }), { text: "x", aboutChat: chat });
    expect(byAgent.note.source).toBeUndefined();
    const byPerson = await create(ctx, { text: "x", aboutChat: chat });
    expect(byPerson.note.source).toBeUndefined();
  });

  it("never replaces the tab a Browser capture came from", async () => {
    const { ctx } = fakeCtx();
    const clip = await create(as(ctx, BROWSER), { text: "T", kinFrom: "tab_1", kinPage: README, aboutChat: { id: "c_ring", appId: ABOUT_AGENT_APP } });
    expect(clip.note.source).toEqual({ appId: "dev.mini.browser", id: "tab_1", page: README });
  });
});
