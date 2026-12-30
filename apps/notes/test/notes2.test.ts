import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { backlinksFor, captureText, extractTags, extractWikiLinks, findNoteByTitle, hasTag, liveNotes, provenanceLine, safeUrl, tagCounts, toggleTaskLine, trashedNotes, type Note } from "../src/core";
import { fakeCtx } from "./fake-ctx";

const note = (id: string, text: string, extra: Partial<Note> = {}): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: 1, ...extra });

describe("live checklists", () => {
  const md = "Plan\n- [ ] one\n  * [x] two\n1. [ ] three\nplain\n```\n- [ ] in code\n```\n- [ ] last";
  it("toggles exactly the given line and nothing else", () => {
    expect(toggleTaskLine(md, 1)).toBe(md.replace("- [ ] one", "- [x] one"));
    expect(toggleTaskLine(md, 2)).toBe(md.replace("* [x] two", "* [ ] two"));
    expect(toggleTaskLine(md, 3)).toBe(md.replace("1. [ ] three", "1. [x] three"));
    expect(toggleTaskLine(md, 8)).toBe(md.replace("- [ ] last", "- [x] last"));
  });
  it("forces a state, and leaves non-task, fenced and out-of-range lines alone", () => {
    expect(toggleTaskLine(md, 1, false)).toBe(md);
    expect(toggleTaskLine(md, 2, true)).toBe(md);
    expect(toggleTaskLine(md, 0)).toBe(md);
    expect(toggleTaskLine(md, 4)).toBe(md);
    expect(toggleTaskLine(md, 6)).toBe(md);
    expect(toggleTaskLine(md, 99)).toBe(md);
    expect(toggleTaskLine(md, -1)).toBe(md);
  });
  it("keeps CRLF line endings and identical duplicate lines apart", () => {
    expect(toggleTaskLine("- [ ] a\r\n- [ ] a\r\n", 1)).toBe("- [ ] a\r\n- [x] a\r\n");
  });
});

describe("#tags", () => {
  it("finds inline tags, ignoring headings, code, URL fragments and entities", () => {
    const md = "# Heading\n## Another #Plan\nSee #work/q3, #plan. and a#b &#39; https://x.com/#frag\n`#span`\n```\n#fenced\n```\n~~~\n#tilde\n~~~\n#123 #done-";
    expect(extractTags(md)).toEqual(["plan", "work/q3", "done"]);
    expect(hasTag({ text: md }, "PLAN")).toBe(true);
    expect(hasTag({ text: md }, "fenced")).toBe(false);
  });
  it("reads the title in a [[link]] and an address as the preview does: no tag, while one in a link's own words is", () => {
    expect(extractTags("See [[Plan #q3]] and [[Plan|the #plan]] #real")).toEqual(["real"]);
    expect(extractTags("https://a.b/?q=#no [#label](https://a.b/?q=#no) `#no`#no")).toEqual(["label"]);
    expect(extractTags("[[ #open and [x] #two](y)")).toEqual(["open", "two"]);
    expect(tagCounts([{ text: "[[Trip #lisbon]]" }, { text: "Trip #lisbon" }])).toEqual([{ tag: "lisbon", count: 1 }]);
  });
  it("counts notes per tag, most used first then A–Z", () => {
    expect(tagCounts([{ text: "#b #a" }, { text: "#b #b" }, { text: "#c" }])).toEqual([{ tag: "b", count: 2 }, { tag: "a", count: 1 }, { tag: "c", count: 1 }]);
  });
});

describe("[[backlinks]]", () => {
  it("extracts wiki links once each, with aliases, outside code", () => {
    expect(extractWikiLinks("[[Roadmap]] and [[ roadmap ]] then [[Q3 Plan|the plan]]\n`[[code]]`\n```\n[[fenced]]\n```\n[[]]")).toEqual(["Roadmap", "Q3 Plan"]);
  });
  it("resolves a title to the newest live note and lists who links here", () => {
    const notes = [
      note("a", "# Roadmap\nbody", { updatedAt: 5 }),
      note("old", "Roadmap", { updatedAt: 2 }),
      note("gone", "Roadmap", { updatedAt: 9, trashedAt: 10 }),
      note("b", "see [[roadmap]]", { updatedAt: 3 }),
      note("c", "also [[Roadmap|that]]", { updatedAt: 7 }),
      note("d", "trashed [[Roadmap]]", { trashedAt: 4 }),
      note("e", "`[[Roadmap]]` only in code"),
    ];
    expect(findNoteByTitle(notes, " ROADMAP ")?.id).toBe("a");
    expect(findNoteByTitle(notes, "Missing")).toBeUndefined();
    expect(findNoteByTitle(notes, "  ")).toBeUndefined();
    expect(backlinksFor(notes[0], notes).map((n) => n.id)).toEqual(["c", "b"]);
    expect(backlinksFor(note("x", ""), [note("y", "[[Untitled]]")])).toEqual([]);
  });
});

describe("capture provenance", () => {
  it("only lets http(s) and mailto links through", () => {
    expect(safeUrl("https://example.com/a?b#c")).toBe("https://example.com/a?b#c");
    expect(safeUrl(" mailto:a@b.co ")).toBe("mailto:a@b.co");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "/relative", "https://", "https://a b.com", "java\nscript:x", 7, null, undefined]) expect(safeUrl(bad)).toBeNull();
  });
  it("formats a citation line", () => {
    expect(provenanceLine({ url: "https://example.com/a_(b)", title: "Example [1]\n page", app: "Browser" })).toBe("> — Source: [Example (1) page](https://example.com/a_%28b%29) · via Browser");
    expect(provenanceLine({ url: "https://example.com/path" })).toBe("> — Source: [example.com](https://example.com/path)");
    expect(provenanceLine({ app: "Browser" })).toBe("> — Source: Browser");
    expect(provenanceLine({ url: "javascript:alert(1)", title: "Evil" })).toBe("> — Source: Evil");
    expect(provenanceLine({ url: "javascript:alert(1)" })).toBe("");
    expect(provenanceLine(undefined)).toBe("");
  });
  it("moves the bare source URL into a footer and never cites twice", () => {
    const source = { url: "https://example.com/a", title: "Example", app: "Browser" };
    const once = captureText("Example\nhttps://example.com/a\n\nAn excerpt", source);
    expect(once).toBe("Example\n\nAn excerpt\n\n> — Source: [Example](https://example.com/a) · via Browser");
    expect(captureText(once, source)).toBe(once);
    expect(captureText("https://example.com/a", { url: "https://example.com/a" })).toBe("example.com\n\n> — Source: [example.com](https://example.com/a)");
    expect(captureText("plain", {})).toBe("plain");
  });
  it("notes.create.v1 keeps the source of a capture and leaves a plain note alone", async () => {
    const { ctx } = fakeCtx();
    const { note: n } = await worker["notes.create.v1"]({ text: "Title\nhttps://example.com/a\n\nbody", url: "https://example.com/a", sourceTitle: "Title", app: "Browser" }, ctx);
    expect(n.text).toBe("Title\n\nbody\n\n> — Source: [Title](https://example.com/a) · via Browser");
    expect(n.title).toBe("Title");
    expect((await worker["notes.create.v1"]({ text: "Just a note" }, ctx)).note.text).toBe("Just a note");
  });
});

describe("trash", () => {
  it("splits live and trashed notes, newest deletion first", () => {
    const notes = [note("a", "a"), note("b", "b", { trashedAt: 5 }), note("c", "c", { trashedAt: 9 })];
    expect(liveNotes(notes).map((n) => n.id)).toEqual(["a"]);
    expect(trashedNotes(notes).map((n) => n.id)).toEqual(["c", "b"]);
  });

  it("delete moves a note to Trash, hiding it everywhere until notes.restore.v1", async () => {
    const { ctx, store } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Groceries #home\n- [ ] milk", pinned: true }, ctx);
    const keep = await worker["notes.create.v1"]({ text: "Keep me" }, ctx);
    expect(await worker["notes.delete.v1"]({ id }, ctx)).toMatchObject({ deleted: true, undo: { action: "notes.restore.v1", input: { id } } });

    expect((store.get(`note:${id}`) as Note).trashedAt).toEqual(expect.any(Number));
    expect((await worker["notes.list.v1"](undefined, ctx)).notes.map((n) => n.id)).toEqual([keep.id]);
    expect((await worker["notes.search.v1"]({ query: "groceries" }, ctx)).notes).toEqual([]);
    expect(JSON.stringify(await worker["notes.widget.pinned.v1"](undefined, ctx))).not.toContain("Groceries");
    expect(JSON.stringify(await worker["notes.widget.recent.v1"](undefined, ctx))).not.toContain("Groceries");
    const trash = (await worker["notes.trash.list.v1"](undefined, ctx)).notes;
    expect(trash.map((n) => [n.id, n.title, n.pinned])).toEqual([[id, "Groceries #home", true]]);

    // a trashed note is read-only, and deleting it again is not a second delete
    await expect(worker["notes.update.v1"]({ id, text: "edit" }, ctx)).rejects.toThrow(/Trash/);
    await expect(worker["notes.revisions.restore.v1"]({ id, revisionId: "r_x" }, ctx)).rejects.toThrow(/Trash/);
    expect(await worker["notes.delete.v1"]({ id }, ctx)).toEqual({ deleted: false });

    const back = await worker["notes.restore.v1"]({ id }, ctx);
    expect(back.restored).toBe(true);
    expect(back.note).toMatchObject({ id, text: "Groceries #home\n- [ ] milk", pinned: true, title: "Groceries #home" });
    expect("trashedAt" in back.note).toBe(false);
    expect((await worker["notes.list.v1"](undefined, ctx)).notes.map((n) => n.id).sort()).toEqual([id, keep.id].sort());
    expect((await worker["notes.trash.list.v1"](undefined, ctx)).notes).toEqual([]);
    expect(await worker["notes.restore.v1"]({ id }, ctx)).toMatchObject({ restored: false });
  });

  it("permanent delete removes the note for good, from Trash or directly", async () => {
    const { ctx, store } = fakeCtx();
    const a = await worker["notes.create.v1"]({ text: "A" }, ctx);
    const b = await worker["notes.create.v1"]({ text: "B" }, ctx);
    await worker["notes.delete.v1"]({ id: a.id }, ctx);
    expect(await worker["notes.delete.v1"]({ id: a.id, permanent: true }, ctx)).toEqual({ deleted: true });
    expect(await worker["notes.delete.v1"]({ id: b.id, permanent: true }, ctx)).toEqual({ deleted: true });
    expect([...store.keys()]).toEqual([]);
    await expect(worker["notes.restore.v1"]({ id: a.id }, ctx)).rejects.toThrow(/No note/);
  });

  it("binds a reviewed permanent delete to the exact trashed note even if it is restored during confirmation", async () => {
    const { ctx, store, calls } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Original" }, ctx);
    const ws = ctx.context.workspace;
    await worker["notes.update.v1"]({ id, text: "Revised" }, ctx);
    await worker["notes.delete.v1"]({ id }, ctx);
    const [review] = (await worker["notes.trash.list.v1"](undefined, ctx)).notes;
    const history = await worker["notes.revisions.list.v1"]({ id }, ctx);
    expect(history.revisions).toHaveLength(1);
    const expectedTrashedAt = review.trashedAt!;
    const input = { id, permanent: true, expectedWorkspace: ws, expectedTrashedAt };
    expect(await worker["notes.delete.v1"]({ ...input, expectedTrashedAt: expectedTrashedAt + 1 }, ctx)).toEqual({ deleted: false });
    expect(calls.some(call => call.op === "compareExchangeMany" && call.args.deleteKeys)).toBe(false);
    const cap = ctx.cap;
    ctx.cap = async (capability, op, args) => {
      if (op === "compareExchangeMany") {
        ctx.cap = cap;
        await worker["notes.restore.v1"]({ id, expectedWorkspace: ws }, ctx);
      }
      return cap(capability, op, args);
    };
    expect(await worker["notes.delete.v1"](input, ctx)).toEqual({ deleted: false });
    expect(await worker["notes.revisions.list.v1"]({ id }, ctx)).toEqual(history);
    expect((await worker["notes.list.v1"](undefined, ctx)).notes).toEqual([expect.objectContaining({ id, text: "Revised" })]);

    await worker["notes.delete.v1"]({ id }, ctx);
    const [fresh] = (await worker["notes.trash.list.v1"](undefined, ctx)).notes;
    expect(await worker["notes.delete.v1"]({ ...input, expectedTrashedAt: fresh.trashedAt! }, ctx)).toEqual({ deleted: true });
    expect([...store.keys()]).toEqual([]);
  });

  it("never falls back to an unconditional delete when guarded storage is unavailable", async () => {
    const { ctx, store, calls } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Keep the reviewed note" }, ctx);
    await worker["notes.delete.v1"]({ id }, ctx);
    const [review] = (await worker["notes.trash.list.v1"](undefined, ctx)).notes;
    const cap = ctx.cap;
    ctx.cap = async (capability, op, args) => {
      if (op === "compareExchangeMany") throw new Error("unknown op compareExchangeMany");
      return cap(capability, op, args);
    };
    await expect(worker["notes.delete.v1"]({ id, permanent: true, expectedTrashedAt: review.trashedAt! }, ctx))
      .rejects.toThrow(/Update Mini/);
    expect(store.get(`note:${id}`)).toMatchObject({ text: "Keep the reviewed note", trashedAt: review.trashedAt });
    expect(calls.some(call => call.op === "delete" || call.op === "deleteGuarded")).toBe(false);
  });

  it("the sidebar drops a pinned note when it is trashed and gets it back on restore", async () => {
    const { ctx, calls } = fakeCtx();
    const { id } = await worker["notes.create.v1"]({ text: "Pinned", pinned: true }, ctx);
    const last = () => (calls.filter((c) => c.capability === "shell.sidebar").pop()?.args as { entries: { id: string }[] } | undefined)?.entries.map((e) => e.id);
    expect(last()).toEqual([id]);
    await worker["notes.delete.v1"]({ id }, ctx);
    expect(last()).toEqual([]);
    await worker["notes.restore.v1"]({ id }, ctx);
    expect(last()).toEqual([id]);
  });
});
