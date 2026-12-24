// What another app sent with "Send to…", read from view params: every field is another app's words, so hostile, huge and half-made
// data must come out as short plain words or as nothing.
import { describe, expect, it } from "vitest";
import { readSent, SENT_LIMITS, sentAppIcon, sentAppName, sentId, sentOutline, webAddress, type SentIn } from "./sentIn";

const text = (data: unknown, from: unknown = "dev.mini.notes") => ({ intent: "share.text", data, from });
const page = (data: unknown, from: unknown = "dev.mini.browser") => ({ intent: "share.url", data, from });
/** As the SDK's `parseIntentBack` answers: the view and its params, or null. Its own test is sdk/js/test/intents.test.ts. */
const readBack = (v: unknown) => { const b = v as { view?: unknown; params?: unknown } | undefined; return typeof b?.view === "string" ? { view: b.view, params: b.params as Record<string, unknown> } : null; };
const value = (p: unknown): SentIn => { const r = readSent(p, readBack); if (!r?.ok) throw new Error(`refused: ${JSON.stringify(r)}`); return r.value; };
const outline = (t: string, title = "") => sentOutline({ title, text: t }, "Text from Notes");

describe("readSent", () => {
  it("leaves every other view param alone", () => {
    for (const p of [null, undefined, "x", [], {}, { handoff: {} }, { intent: "create.note", data: { text: "x" } }, { intent: 4 }]) expect(readSent(p, readBack)).toBeNull();
  });

  it("reads words with their title, who sent them and the way back, and no other key", () => {
    const v = value(text({ text: "- one\n- two", title: "Launch\nplan", back: { view: "main", params: { noteId: "n1" }, app: "dev.mini.other" }, votes: 3 }));
    expect(v).toEqual({ kind: "text", from: "dev.mini.notes", title: "Launch plan", text: "- one\n- two", back: { view: "main", params: { noteId: "n1" } } });
  });

  it("reads a page: only http and https, without a name or password in the address", () => {
    expect(value(page({ url: "https://me:secret@www.example.com/post?a=1", title: "A post", excerpt: "In  short\n\n…" })))
      .toEqual({ kind: "page", from: "dev.mini.browser", title: "A post", text: "In short …", url: "https://www.example.com/post?a=1", site: "example.com" });
    expect(value(page({ url: "https://example.com/" })).title).toBe("example.com");
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "example.com", "", 4, null, `https://a.example/${"x".repeat(SENT_LIMITS.url)}`, "https://a.example/ b"]) {
      expect(readSent(page({ url }), readBack)).toEqual({ ok: false, reason: "link", from: "dev.mini.browser" });
    }
  });

  it("takes words that are only an address as that page", () => {
    expect(value(text({ text: "  https://example.com/a  " }))).toMatchObject({ kind: "page", url: "https://example.com/a", site: "example.com", title: "example.com" });
    expect(value(text({ text: "https://example.com/a is good" })).kind).toBe("text");
  });

  it("refuses nothing-words and data that is not data", () => {
    for (const d of [null, "x", [], {}, { text: "" }, { text: " \n\t " }, { text: 5 }, { text: "\u0000\u0007" }]) expect(readSent(text(d), readBack)).toEqual({ ok: false, reason: "empty", from: "dev.mini.notes" });
  });

  it("believes no app name that is not one, and keeps no way back it cannot read", () => {
    for (const from of [undefined, 4, "Notes", "<b>x</b>.y", "../x", `a.${"b".repeat(200)}`]) expect(value({ intent: "share.text", data: { text: "x" }, from }).from).toBeUndefined();
    expect("back" in value(text({ text: "x", back: "main" }))).toBe(false);
  });

  it("stays quick on huge and awkward words", () => {
    const started = performance.now();
    for (const t of ["[".repeat(1_000_000), "**".repeat(500_000), "`a".repeat(400_000), "- x\n".repeat(250_000), "# ".repeat(500_000), `${" ".repeat(999_999)}x`, "> ".repeat(500_000), "a\n".repeat(500_000)]) {
      const v = value(text({ text: t, title: t }));
      expect(v.title.length).toBeLessThanOrEqual(SENT_LIMITS.title);
      const o = sentOutline(v, "Text");
      expect(o.sections.reduce((n, s) => n + s.parts.length, 0)).toBeLessThanOrEqual(SENT_LIMITS.parts);
      for (const s of o.sections) for (const p of s.parts) expect(p.text.length).toBeLessThanOrEqual(SENT_LIMITS.part);
    }
    expect(performance.now() - started).toBeLessThan(4000);
  });
});

describe("sentOutline", () => {
  it("makes a part of each list item and paragraph, and a section of each heading", () => {
    expect(outline("Before we start.\nTwo lines.\n\n## Do\n- [ ] Book *the* **room**\n- [x] Ask Rico\n  about lunch\n\n1. First\n2) Second\n\n## Later\nA thought.", "Launch plan")).toEqual({
      title: "Launch plan", sections: [
        { parts: [{ text: "Before we start.\nTwo lines." }] },
        { title: "Do", parts: [{ text: "Book *the* room", item: true }, { text: "Ask Rico\nabout lunch", item: true, done: true }, { text: "First", item: true }, { text: "Second", item: true }] },
        { title: "Later", parts: [{ text: "A thought." }] },
      ],
    });
  });

  it("takes a list a person typed without marks, but not one wrapped paragraph", () => {
    expect(outline("milk\neggs\nbread").sections).toEqual([{ parts: ["milk", "eggs", "bread"].map((t) => ({ text: t, item: true })) }]);
    const wrapped = "This is a paragraph that someone's mail program broke into lines of\nabout seventy characters each, which is still one thing that they said.";
    expect(outline(wrapped).sections).toEqual([{ parts: [{ text: wrapped }] }]);
  });

  it("names it: what was sent, else the first heading, else a short first line, else the fallback", () => {
    expect(outline("# Launch plan\n\n- a\n- b")).toEqual({ title: "Launch plan", sections: [{ parts: [{ text: "a", item: true }, { text: "b", item: true }] }] });
    expect(outline("To buy:\n- milk")).toEqual({ title: "To buy", sections: [{ parts: [{ text: "milk", item: true }] }] });
    expect(outline("- milk").title).toBe("Text from Notes");
    expect(outline("Only this.")).toEqual({ title: "Text from Notes", sections: [{ parts: [{ text: "Only this." }] }] });
  });

  it("says the title once", () => {
    expect(outline("# Launch plan\n\nGo.", "Launch plan").sections).toEqual([{ parts: [{ text: "Go." }] }]);
    expect(outline("Launch plan\nGo.", "launch plan").sections).toEqual([{ parts: [{ text: "Go.", item: true }] }]);
    expect(outline("Launch plan", "Launch plan").sections).toEqual([]);
  });

  it("keeps a link's address, a block of code as it stands, and drops rules and quote marks", () => {
    expect(outline("> quoted\n\n---\n\nSee [the post](https://a.example/x).\n\n```\n- not a list\n```", "Reading").sections)
      .toEqual([{ parts: [{ text: "quoted" }, { text: "See the post (https://a.example/x)." }, { text: "- not a list" }] }]);
    expect(webAddress("https://a.example/x")?.site).toBe("a.example");
  });

  it("keeps markup as words", () => {
    expect(outline('- <img src=x onerror="alert(1)">').sections[0]?.parts[0]?.text).toBe('<img src=x onerror="alert(1)">');
  });
});

describe("who sent it, and once", () => {
  it("names the app from the installed ones, else Mini's own, else not at all", () => {
    expect(sentAppName("dev.mini.teamboard")).toBe("Board");
    expect(sentAppName("acme.crm", [{ id: "acme.crm", name: "Acme\nCRM" }])).toBe("Acme CRM");
    for (const f of [undefined, "acme.crm", "dev.mini.constructor", "dev.mini.toString"]) expect(sentAppName(f, [null, { id: 4 }])).toBeNull();
    expect([sentAppIcon("dev.mini.schedule"), sentAppIcon("acme.crm"), sentAppIcon("acme.crm", "page"), sentAppIcon("dev.mini.constructor")]).toEqual(["cal", "send", "globe", "send"]);
  });
  it("gives one send into one pane one id", () => {
    const p = text({ text: "a" });
    expect(sentId("v1", p)).toMatch(/^[a-z0-9]{8,40}$/);
    expect(sentId("v1", p)).toBe(sentId("v1", text({ text: "a" })));
    expect(new Set([sentId("v1", p), sentId("v2", p), sentId("v1", text({ text: "b" })), sentId("v1", text({ text: "a" }, "dev.mini.voice"))]).size).toBe(4);
  });
});
