// Stream's entries are Notes notes: the capture citation the Notes app writes is set apart, and tags and links are read.
import { describe, expect, it } from "vitest";
import { entriesFrom, parseCitation, postText, sourceLine, splitCitation, STREAM_APP, toEntry } from "../src/core/stream/entries";

// The footer exactly as apps/notes/src/core.ts `provenanceLine` writes it.
const cite = (what: string) => `> — Source: ${what}`;

describe("stream citations", () => {
  it("reads a page with its title and app", () => {
    expect(parseCitation(cite("[A page](https://example.com/a) · via Browser"))).toEqual({ url: "https://example.com/a", title: "A page", app: "Browser" });
  });

  it("reads a page with no app, and restores brackets the Notes app escaped", () => {
    expect(parseCitation(cite("[Foo](https://en.wikipedia.org/wiki/Foo_%28bar%29)"))).toEqual({ url: "https://en.wikipedia.org/wiki/Foo_(bar)", title: "Foo" });
  });

  it("reads a title with an app, and an app alone", () => {
    expect(parseCitation(cite("Meeting notes · via Mail"))).toEqual({ title: "Meeting notes", app: "Mail" });
    expect(parseCitation(cite(STREAM_APP))).toEqual({ app: STREAM_APP });
  });

  it("drops an address that is not http or https", () => {
    expect(parseCitation(cite("[x](javascript:alert(1)) · via Evil"))).toEqual({ title: "x", app: "Evil" });
  });

  it("is not fooled by an ordinary quote", () => {
    expect(parseCitation("> a quote")).toBeNull();
    expect(parseCitation("Source: nothing")).toBeNull();
  });

  it("takes the footer off the body", () => {
    expect(splitCitation(`Thought\n\n${cite("[P](https://p.com)")}\n`)).toEqual({ body: "Thought", citation: { url: "https://p.com", title: "P" } });
    expect(splitCitation("No footer\n\n")).toEqual({ body: "No footer" });
  });

  it("says where a capture came from only when its card does not", () => {
    expect(sourceLine({ citation: { app: STREAM_APP } })).toBeUndefined();
    expect(sourceLine({})).toBeUndefined();
    expect(sourceLine({ citation: { url: "https://p.com", title: "P" } })).toBeUndefined();
    expect(sourceLine({ citation: { url: "https://p.com", app: "Browser" } })).toBe("Sent from Browser");
    expect(sourceLine({ citation: { title: "Notes", app: "Mail" } })).toBe("From Notes, sent from Mail");
    expect(sourceLine({ citation: { title: "Notes" } })).toBe("From Notes");
    expect(sourceLine({ citation: { app: "Mail" } })).toBe("Sent from Mail");
  });
});

describe("stream entries", () => {
  const note = (over: Record<string, unknown>) => ({ id: "n_1", text: "Hello", pinned: false, createdAt: 100, updatedAt: 200, title: "Hello", ...over });

  it("turns a note into an entry with its tags and link cards", () => {
    const e = toEntry(note({ text: `Read this #reading https://x.com/a\n\n${cite("[Src](https://src.org) · via Browser")}` }));
    expect(e).toEqual({
      id: "n_1", body: "Read this #reading https://x.com/a", createdAt: 100, updatedAt: 200, pinned: false,
      citation: { url: "https://src.org", title: "Src", app: "Browser" }, tags: ["reading"],
      links: [{ url: "https://src.org", host: "src.org", title: "Src" }, { url: "https://x.com/a", host: "x.com" }],
    });
  });

  it("refuses shapes that are not notes and notes in Trash", () => {
    for (const bad of [null, "x", {}, note({ id: 3 }), note({ text: 5 }), note({ createdAt: undefined, updatedAt: undefined }), note({ trashedAt: 5 })]) {
      expect(toEntry(bad)).toBeNull();
    }
    expect(toEntry(note({ createdAt: undefined }))?.createdAt).toBe(200);
  });

  it("orders entries oldest first, whatever order Notes listed them in", () => {
    const out = entriesFrom({ notes: [note({ id: "n_c", createdAt: 30, pinned: true }), note({ id: "n_a", createdAt: 10 }), { junk: true }, note({ id: "n_b", createdAt: 10 })] });
    expect(out.map((e) => e.id)).toEqual(["n_a", "n_b", "n_c"]);
    expect(entriesFrom(undefined)).toEqual([]);
    expect(entriesFrom({ notes: "no" })).toEqual([]);
  });

  it("posts what was typed, without blank lines around it, and nothing for an empty box", () => {
    expect(postText("\n\n  Hello\n  world  \n\n")).toBe("  Hello\n  world");
    expect(postText("  \n \n")).toBeNull();
  });
});
