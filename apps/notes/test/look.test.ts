// The icon and the cover of a note (src/look/model.ts): what they can be, and that they go where the note goes.
import { describe, expect, it } from "vitest";
import { emojiOf, coverOf, lookOf, lookPatch, patched, type NoteLook } from "../src/look/model";
import { EMOJI_GROUPS } from "../src/look/emojiData";
import { findEmoji, forTitle, oftenUsed } from "../src/look/emoji";
import { noteMarkdown, readMarkdownFile } from "../src/portable";
import { miniFile, readMiniFile } from "../src/bring/miniFile";
import { readFrontMatter } from "../src/bring/frontMatter";
import type { Note } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const LOOK: NoteLook = { icon: "🌱", cover: "Pictures/Kitchen 50%.png", at: 20 };
const note = (more: Partial<Note> = {}): Note => ({ id: "n_a", text: "# Kitchen\n\nWords", pinned: false, createdAt: 1000, updatedAt: 2000, look: LOOK, ...more });

describe("what they can be", () => {
  it("an icon is one emoji, and every emoji the picker offers is one", () => {
    const bad = EMOJI_GROUPS.flatMap((g) => g.rows.split("\n").map((r) => r.slice(0, r.indexOf(" ")))).filter((e) => !emojiOf(e));
    expect(bad).toEqual([]);
    expect(oftenUsed()).toHaveLength(27);
    for (const no of ["", "a", "ab", "🌱🌱", "🌱 ", "<b>", "7", "‍", "🇫🇷🇩🇪", 3, null]) expect(emojiOf(no)).toBeUndefined();
  });
  it("a cover is a named one or a picture inside the workspace", () => {
    for (const ok of ["color:blue", "gradient:dawn", "pattern:one-day", "Pictures/a b.png", "Pictures/50%.png"]) expect(coverOf(ok)).toBe(ok);
    for (const no of ["https://x.org/a.png", "/etc/a.png", "../a.png", "gradient:url(x)", "color:", "Pictures/a.txt", 1]) expect(coverOf(no)).toBeUndefined();
  });
  it("a value that is not one draws nothing, and a change that asks for one is refused in words", () => {
    expect(lookOf({ look: { icon: "<img>", cover: "javascript:x", at: "9" } })).toEqual({});
    expect(lookOf({ look: 7 })).toEqual({});
    expect(() => lookPatch({ icon: "word" })).toThrow(/one emoji/);
    expect(() => lookPatch({ cover: "http://a/b.png" })).toThrow(/cover/);
  });
  it("changes only what is named, and another cover starts at its middle", () => {
    expect(patched(LOOK, { icon: null })).toEqual({ cover: LOOK.cover, at: 20 });
    expect(patched(LOOK, { cover: "color:red" })).toEqual({ icon: "🌱", cover: "color:red" });
    expect(patched(LOOK, { cover: "Pictures/b.png" })).toEqual({ icon: "🌱", cover: "Pictures/b.png" });
  });
});

describe("finding an icon", () => {
  it("by the start of any of its words, the best name first, and none for words that are not there", () => {
    expect(findEmoji("birthday cake")[0]?.emoji).toBe("🎂");
    expect(findEmoji("roc").map((e) => e.name)).toContain("rocket");
    expect(findEmoji("🌱")[0]?.name).toBe("seedling");
    expect(findEmoji("zzz qqq")).toEqual([]);
  });
  it("offers what fits the title, never for its small words", () => {
    expect(forTitle("Books for the train", 9).some((e) => /book/.test(e.name))).toBe(true);
    expect(forTitle("Notes for the week", 9)).toEqual([]);
    // What is called so, before what only has to do with it.
    expect(forTitle("Garden plan", 6)[0]?.name).toBe("house with garden");
  });
});

describe("in files", () => {
  it("comes back from a file of all notes, and from one note saved as Markdown, with the words untouched", () => {
    expect(readMiniFile(miniFile(note()).content)).toMatchObject({ text: note().text, look: LOOK });
    const md = noteMarkdown(note());
    expect(md).toContain("icon: 🌱");
    const r = readMarkdownFile({ name: "Kitchen.md", text: md });
    expect(r).toMatchObject({ ok: true, text: "# Kitchen\n\nWords", look: LOOK });
    expect(readFrontMatter(md)).toMatchObject({ look: LOOK, rest: "" });
  });
  it("another program's icon or cover that cannot be shown stays in the text", () => {
    const md = "---\nicon: LiHome\ncover: https://x.org/a.png\n---\n# Trip\n\nWords";
    const r = readMarkdownFile({ name: "Trip.md", text: md });
    expect(r.ok && r.text).toContain("icon: LiHome");
    expect(readFrontMatter(md).look).toBeUndefined();
    expect(readFrontMatter(md).rest).toContain("cover: https://x.org/a.png");
    expect(readFrontMatter("---\ncover: attachments/a.png\n---\nWords").rest).toContain("attachments/a.png");
  });
});

describe("through the actions", () => {
  const setup = async () => {
    const f = fakeCtx(), made = await worker["notes.create.v1"]({ text: "Kitchen\nWords" }, f.ctx);
    f.store.set(`note:${made.id}`, { ...(f.store.get(`note:${made.id}`) as Note), updatedAt: 5000 });
    return { ...f, id: made.id, at: (id: string) => f.store.get(`note:${id}`) as Note };
  };
  it("is kept on the note without touching its words or the time they changed, and stays through an edit, Trash and a copy", async () => {
    const { ctx, id, at } = await setup();
    await worker["notes.update.v1"]({ id, look: { icon: "🌱" } }, ctx);
    await worker["notes.update.v1"]({ id, look: { cover: "Pictures/a.png", at: 10 } }, ctx);
    const look = { icon: "🌱", cover: "Pictures/a.png", at: 10 };
    expect(at(id)).toMatchObject({ text: "Kitchen\nWords", updatedAt: 5000, look });
    await worker["notes.update.v1"]({ id, text: "Kitchen\nOther words" }, ctx);
    await worker["notes.delete.v1"]({ id }, ctx);
    await worker["notes.restore.v1"]({ id }, ctx);
    expect(at(id).look).toEqual(look);
    expect((await worker["notes.copy.v1"]({ id }, ctx)).note.look).toEqual(look);
    await worker["notes.update.v1"]({ id, look: { icon: null, cover: null } }, ctx);
    expect("look" in at(id)).toBe(false);
  });
  it("words saved from another window at the same moment are not written over", async () => {
    const { ctx, id, at, store } = await setup();
    const cap = ctx.cap.bind(ctx);
    let raced = false;
    const racing = { ...ctx, cap: (async (c: string, op: string, input: unknown) => {
      if (op === "compareExchangeMany" && !raced) { raced = true; store.set(`note:${id}`, { ...at(id), text: "Kitchen\nTyped elsewhere", updatedAt: 6000 }); }
      return cap(c, op, input as never);
    }) as typeof ctx.cap };
    await worker["notes.update.v1"]({ id, look: { icon: "🌱" } }, racing);
    expect(raced).toBe(true);
    expect(at(id)).toMatchObject({ text: "Kitchen\nTyped elsewhere", look: { icon: "🌱" } });
  });
  it("one the person marked for agents to read only is not changed by an agent", async () => {
    const { ctx, id, at, store } = await setup();
    store.set(`note:${id}`, { ...at(id), agentAccess: "read" });
    await expect(worker["notes.update.v1"]({ id, look: { icon: "🌱" } }, { ...ctx, actor: { kind: "agent", appId: "dev.mini.agent" } } as never)).rejects.toThrow();
  });
});
