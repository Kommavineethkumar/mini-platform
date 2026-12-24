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

describe("notes.about.v1 with Notes' search index", () => {
  /** fakeCtx behind a host with a warm index: `storage.docs/search` answers the keys whose text holds the term, any case. */
  function indexed() {
    const f = fakeCtx();
    const base = f.ctx.cap.bind(f.ctx);
    const searched: string[] = [];
    f.ctx.cap = (async (capability: string, op: string, args: Parameters<typeof base>[2]) => {
      if (capability === "storage.docs" && op === "search") {
        const term = String((args as { term?: unknown } | undefined)?.term ?? "");
        searched.push(term);
        f.calls.push({ capability, op, args });
        return { keys: [...f.store.entries()].filter(([k, v]) => k.startsWith(KEY_PREFIX) && String((v as Note).text).toLowerCase().includes(term)).map(([k]) => k).sort() };
      }
      return base(capability, op, args);
    }) as typeof f.ctx.cap;
    return { ...f, searched };
  }
  const put = (store: Map<string, unknown>, id: string, text: string, o: Partial<Note> = {}) => store.set(KEY_PREFIX + id, { id, text, pinned: false, createdAt: 1, updatedAt: 1, ...o } satisfies Note);

  it("a document is looked up through the index: only the notes that could cite it are read, with the same answer as a full read", async () => {
    const { ctx, store, calls, searched } = indexed();
    const path = "/home/ada/Papers/Ring Buffers.pdf";
    put(store, "n_a", `Read\n${path}, page 3`, { updatedAt: 3 });
    put(store, "n_b", "Lower case /home/ada/papers/ring buffers.pdf is another file", { updatedAt: 2 });
    put(store, "n_c", `Longer ${path}.bak is another document`, { updatedAt: 4 });
    put(store, "n_d", `Gone\n${path}`, { updatedAt: 5, trashedAt: 6 });
    for (let i = 0; i < 80; i++) put(store, `n_x${i}`, `Other ${i}`);
    calls.length = 0;
    const answer = await about(ctx, { path });
    expect(searched).toEqual(["/home/ada/papers/ring"]);
    expect(answer.sections.map((s) => [s.id, s.notes.map((n) => n.id)])).toEqual([["cites", ["n_a"]]]);
    // Read: the candidates only (n_a, n_b, n_c, n_d), never the whole library.
    const read = calls.filter((c) => c.capability === "storage.kv").flatMap((c) => c.args.keys ?? (c.args.key ? [c.args.key] : ["*"]));
    expect([...new Set(read)].sort()).toEqual(["note:n_a", "note:n_b", "note:n_c", "note:n_d"]);
    expect(calls.some((c) => c.op === "list" || c.op === "getPrefix")).toBe(false);
    // The same answer as a host without the index.
    const plain = fakeCtx();
    for (const [k, v] of store) plain.store.set(k, v);
    expect(await about(plain.ctx, { path })).toEqual(answer);
  });

  it("a page or a chat still reads the library whole: a clip names its page outside its text", async () => {
    const { ctx, store, searched } = indexed();
    put(store, "n_clip", "Saved without its address", { kind: "clip", source: { appId: "dev.mini.browser", id: "tab_1", page: README } });
    const answer = await about(ctx, { url: README });
    expect(searched).toEqual([]);
    expect(answer.sections.map((s) => [s.id, s.notes.map((n) => n.id)])).toEqual([["clips", ["n_clip"]]]);
    await about(ctx, { chatId: "c_1" });
    expect(searched).toEqual([]);
  });

  it("makes one note when a chat asks for the same one twice, and leaves everybody else's alone", async () => {
    const { ctx } = fakeCtx(), agent = as(ctx, { kind: "agent", appId: ABOUT_AGENT_APP }), text = "Exam\nBring a calculator";
    const first = await create(agent, { text, kinFrom: "c_ring" });
    expect(first).not.toHaveProperty("already");
    expect(await create(agent, { text, kinFrom: "c_ring" })).toMatchObject({ id: first.id, already: true, undo: null });
    // Another chat, other words, another kind, the person, or an agent that names no chat: a note of its own.
    for (const [who, input] of [[agent, { kinFrom: "c_other" }], [agent, { kinFrom: "c_ring", text: "Exam" }], [agent, { kinFrom: "c_ring", kind: "recipe" }], [as(ctx, { kind: "user" }), {}], [agent, {}]] as const) expect((await create(who, { text, ...input })).id).not.toBe(first.id);
    // Changed since, or in Trash: the person has made it something else, so the words asked for are a new note.
    await worker["notes.update.v1"]({ id: first.id, text: `${text}\nand a ruler` } as never, ctx);
    const second = await create(agent, { text, kinFrom: "c_ring" });
    expect(second.id).not.toBe(first.id);
    await worker["notes.delete.v1"]({ id: second.id } as never, ctx);
    expect((await create(agent, { text, kinFrom: "c_ring" })).id).not.toBe(second.id);
  });
});
