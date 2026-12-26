// "Kept about this": the pure rules (src/about/match.ts). Addresses, the subject read from untrusted fields, and which
// section a note belongs in.
import { describe, expect, it } from "vitest";
import type { Note } from "../src/core";
import { captureText } from "../src/core";
import {
  ABOUT_AGENT_APP, SECTION_LIMIT, SITE_LIMIT, aboutLookup, aboutSections, aboutSnippet, aboutSubject, addressesIn, citesPath,
  jotInput, jotSaved, namesPage, parseAddress, sectionOf, sourceAddresses, subjectDetail, type AboutSubject,
} from "../src/about/match";

const key = (u: string) => parseAddress(u)?.key;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("Expected a value"); return v; };
let seq = 0;
const note = (text: string, extra: Partial<Note> = {}): Note => ({ id: `n_${(++seq).toString(36)}`, text, pinned: false, createdAt: 1, updatedAt: 1_000 + seq, ...extra });
const page = (url: string, title = "Mini README") => aboutSubject({ url, title }) as Extract<AboutSubject, { kind: "page" }>;
const README = "https://github.com/mini/mini/blob/main/README.md";
/** What the Browser's "Save page to Notes" stores: title, title, the address on its own line, then the text. */
const browserClip = (url: string, body: string, extra: Partial<Note> = {}) =>
  note(`Mini README\n\nMini README\n${url}\n\n${body}`, { kind: "clip", source: { appId: "dev.mini.browser", id: "tab_1", page: url.replace(/[?#].*$/, "") }, ...extra });
/** What a `share.url` capture stores: the citation footer. */
const cited = (url: string, body = "Worth a second read", extra: Partial<Note> = {}) => note(captureText(body, { url, title: "Mini README" }), extra);

describe("an address", () => {
  it("is compared without scheme or host case, a default port, a trailing slash or a fragment", () => {
    expect(key("HTTPS://GitHub.COM/mini/")).toBe("https://github.com/mini");
    expect(key("https://github.com:443/mini")).toBe("https://github.com/mini");
    expect(key("http://example.com:80")).toBe("http://example.com/");
    expect(key("https://example.com")).toBe(key("https://example.com/"));
    expect(key("https://example.com./a//")).toBe("https://example.com/a");
    expect(key("https://example.com/a#part")).toBe("https://example.com/a");
    expect(key("https://example.com/a%2fb")).toBe("https://example.com/a%2Fb");
    // The citation Notes writes escapes parentheses (core.ts `provenanceLine`); they are the same page.
    expect(key("https://example.com/wiki/Mini_%28app%29")).toBe(key("https://example.com/wiki/Mini_(app)"));
    expect(sectionOf(cited("https://example.com/wiki/Mini_(app)"), page("https://example.com/wiki/Mini_(app)"))).toBe("cites");
  });

  it("keeps what tells two places apart: the path's case, a port that is not the default, www and the scheme", () => {
    expect(key("https://example.com/Docs")).not.toBe(key("https://example.com/docs"));
    expect(key("https://example.com:8443/a")).toBe("https://example.com:8443/a");
    expect(key("http://example.com:443/a")).toBe("http://example.com:443/a");
    expect(key("https://www.example.com/a")).not.toBe(key("https://example.com/a"));
    expect(key("http://example.com/a")).not.toBe(key("https://example.com/a"));
    expect(key("http://[::1]:8080/a")).toBe("http://[::1]:8080/a");
  });

  it("drops tracking parameters from the query and sorts the rest", () => {
    expect(parseAddress("https://example.com/watch?v=abc&utm_source=x&fbclid=1")?.query).toBe("v=abc");
    expect(parseAddress("https://example.com/s?b=2&a=1")?.query).toBe(parseAddress("https://example.com/s?a=1&b=2")?.query);
    expect(parseAddress("https://example.com/a")?.query).toBe("");
  });

  it.each([
    ["another scheme", "javascript:alert(1)"], ["a file", "file:///etc/passwd"], ["no scheme", "github.com/mini"], ["no host", "https:///x"],
    ["user info", "https://user:pw@github.com/mini"], ["a host trick", "https://github.com@evil.example/mini"], ["white space", "https://github.com/a b"],
    ["a control character", "https://github.com/a\u0000"], ["a backslash", "https://github.com\\@evil.example"], ["a bad port", "https://github.com:80a/x"],
    ["too long", `https://github.com/${"a".repeat(2100)}`], ["not text", 42],
  ])("is refused when it is %s", (_why, raw) => expect(parseAddress(raw)).toBeNull());

  it("is read out of text as a whole word, with the sentence's punctuation cut", () => {
    const got = (t: string) => addressesIn(t).map((a) => a.key);
    expect(got(`See ${README}. And (https://example.com/a), then <https://example.com/b>!`)).toEqual([key(README), "https://example.com/a", "https://example.com/b"]);
    expect(got("[Mini README](https://example.com/wiki/Mini_(app))")).toEqual(["https://example.com/wiki/Mini_(app)"]);
    expect(got("**https://example.com/bold**")).toEqual(["https://example.com/bold"]);
  });

  it("is never found inside another address or a longer word", () => {
    const got = (t: string) => addressesIn(t).map((a) => a.host);
    expect(got("https://evil.example/go?u=https://github.com/mini")).toEqual(["evil.example"]);
    expect(got("https://web.archive.example/web/2020/https://github.com/mini")).toEqual(["web.archive.example"]);
    expect(got("evil.example/redirect/https://github.com/mini")).toEqual([]);
    expect(got("xhttps://github.com/mini")).toEqual([]);
    expect(got("https://github.com.evil.example/mini")).toEqual(["github.com.evil.example"]);
  });
});

describe("the subject, from text nobody vouched for", () => {
  it("is a web page for an http(s) address, named by its title or else its site", () => {
    const s = aboutSubject({ url: `${README}#install`, title: "  Mini\n README  " });
    expect(s).toMatchObject({ kind: "page", url: README, title: "Mini README" });
    expect(subjectDetail(must(s))).toBe("github.com");
    expect(aboutSubject({ url: README })?.title).toBe("github.com");
  });

  it("keeps only the known fields and cuts each to size", () => {
    const s = aboutSubject({ url: README, title: "t".repeat(500), html: "<script>", noteId: "n_1", __proto__: { chatId: "x" } });
    expect(Object.keys(must(s)).sort()).toEqual(["address", "kind", "title", "url"]);
    expect(s?.title).toHaveLength(200);
  });

  it.each([
    ["nothing", undefined], ["not an object", "https://github.com"], ["a list", [README]], ["no usable field", { url: "javascript:alert(1)", chatId: " ", path: "" }],
    ["a chat id with a space", { chatId: "c 1" }], ["a chat id that is too long", { chatId: "c".repeat(201) }], ["a path with a control character", { path: "/a\u0007.pdf" }],
    ["a path that is too long", { path: `/${"a".repeat(1100)}` }], ["an address that is not text", { url: { href: README } }],
  ])("is none for %s", (_why, input) => expect(aboutSubject(input)).toBeNull());

  it("is a chat of Mini's Agent for a bare chat id (the action), and a document for a path", () => {
    expect(aboutSubject({ chatId: "c_ring", title: "Ring buffers" })).toEqual({ kind: "chat", chatId: "c_ring", appId: ABOUT_AGENT_APP, title: "Ring buffers" });
    const doc = aboutSubject({ path: "/home/ada/papers/ring.pdf", page: 3 });
    expect(doc).toEqual({ kind: "document", path: "/home/ada/papers/ring.pdf", page: 3, title: "ring.pdf" });
    expect(subjectDetail(must(doc))).toBe("/home/ada/papers/ring.pdf, page 3");
    expect(aboutSubject({ path: "C:\\docs\\ring.pdf", page: 0 })).toEqual({ kind: "document", path: "C:\\docs\\ring.pdf", title: "ring.pdf" });
  });

  it("takes a chat only from the entry it is given when one is (the panel), never from the data", () => {
    expect(aboutSubject({ chatId: "c_forged", title: "T" }, null)).toBeNull();
    expect(aboutSubject({ chatId: "c_forged", title: "T" }, { id: "c_real", appId: "dev.example.bot" })).toEqual({ kind: "chat", chatId: "c_real", appId: "dev.example.bot", title: "T" });
  });

  it("prefers the address, then the chat, then the path", () => {
    expect(aboutSubject({ url: README, chatId: "c_1", path: "/a.pdf" })?.kind).toBe("page");
    expect(aboutSubject({ url: "nope", chatId: "c_1", path: "/a.pdf" })?.kind).toBe("chat");
  });
});

describe("a web page's sections", () => {
  it("lists a clip under the page it was saved from, by `source.page` or by the address it kept", () => {
    const fromTab = note("Mini README\n\nsome text", { kind: "clip", source: { appId: "dev.mini.browser", id: "tab_1", page: README } });
    const fromShare = cited(README, "A capture", { kind: "clip" });
    const bookmark = note("Mini\nHTTPS://GitHub.com:443/mini/mini/blob/main/README.md/", { kind: "bookmark" });
    const sections = aboutSections([fromTab, fromShare, bookmark], page(README));
    expect(sections.map((s) => [s.id, s.title, s.total])).toEqual([["clips", "Clips from this page", 3]]);
    expect(sections[0]?.notes.map((r) => r.id)).toEqual([bookmark.id, fromShare.id, fromTab.id]);
  });

  it("lists other notes whose text or citation holds the address under “Notes that cite it”", () => {
    const plain = cited(README);
    const mention = note(`Reading list\n- first ${README}, then lunch`);
    const clipElsewhere = browserClip("https://example.com/post", `It links to ${README} in passing`);
    const sections = aboutSections([plain, mention, clipElsewhere], page(README));
    expect(sections.map((s) => [s.id, s.title, s.total])).toEqual([["cites", "Notes that cite it", 3]]);
  });

  it("lists what was kept from the same site and another path under “From this site”, capped", () => {
    const others = Array.from({ length: SITE_LIMIT + 3 }, (_, i) => browserClip(`https://github.com/mini/mini/issues/${i}`, "an issue"));
    const [site] = aboutSections(others, page(README));
    expect(site).toMatchObject({ id: "site", title: "From this site", total: SITE_LIMIT + 3 });
    expect(site?.notes).toHaveLength(SITE_LIMIT);
    // The most recently edited ones are the ones shown.
    expect(site?.notes[0]?.id).toBe(others[others.length - 1]?.id);
  });

  it("puts each note in one section, in the order clips, cites, site, and leaves out Trash and other sites", () => {
    const clip = browserClip(README, "the page");
    const cite = cited(README);
    const site = browserClip("https://github.com/mini/mini/issues/1", "an issue");
    const trashed = browserClip(README, "gone", { trashedAt: 5 });
    const elsewhere = browserClip("https://github.com.evil.example/mini/mini/blob/main/README.md", "a look-alike");
    const subhost = cited("https://gist.github.com/mini/mini/blob/main/README.md");
    const embedded = note(`Redirects\nhttps://evil.example/go?u=${README}`);
    const sections = aboutSections([site, trashed, cite, elsewhere, subhost, embedded, clip, note("Shopping\nmilk")], page(README));
    expect(sections.map((s) => [s.id, s.notes.map((r) => r.id)])).toEqual([["clips", [clip.id]], ["cites", [cite.id]], ["site", [site.id]]]);
  });

  it("ignores the fragment, and the query unless it is what tells two pages apart", () => {
    const clip = browserClip(README, "the page");
    expect(sectionOf(clip, page(`${README}#usage`))).toBe("clips");
    expect(sectionOf(clip, page(`${README}?plain=1`))).toBe("clips");
    expect(sectionOf(browserClip(`${README}?utm_source=mail`, "x"), page(README))).toBe("clips");
    const videoA = browserClip("https://video.example/watch?v=aaa", "a talk");
    const videoB = browserClip("https://video.example/watch?v=bbb", "another talk");
    expect(sectionOf(videoA, page("https://video.example/watch?v=aaa&utm_medium=x"))).toBe("clips");
    expect(sectionOf(videoB, page("https://video.example/watch?v=aaa"))).toBe("site");
    // A clip that kept only origin and path cannot be told apart, so it is listed.
    const bare = note("A talk", { kind: "clip", source: { appId: "dev.mini.browser", id: "tab_2", page: "https://video.example/watch" } });
    expect(sectionOf(bare, page("https://video.example/watch?v=aaa"))).toBe("clips");
  });

  it("matches a page by `namesPage` only on the whole origin and path", () => {
    const p = must(parseAddress("https://github.com/mini"));
    const of = (...urls: string[]) => urls.map((u) => must(parseAddress(u)));
    expect(namesPage(of("https://github.com/mini/"), p)).toBe(true);
    expect(namesPage(of("https://github.com/mini/mini", "https://github.com/minimal", "https://github.com/"), p)).toBe(false);
  });

  it("reads where a note was kept from, not every address in it", () => {
    const clip = browserClip("https://example.com/post", `quotes ${README}`);
    expect(sourceAddresses(clip).map((a) => a.key)).toEqual(["https://example.com/post", "https://example.com/post"]);
    const deep = note(`One\nTwo\nThree\nFour\nFive\n${README}`, { kind: "clip" });
    expect(sourceAddresses(deep)).toEqual([]);
    expect(sectionOf(deep, page(README))).toBe("cites");
  });

  it("shows the newest of a long section and counts the rest", () => {
    const many = Array.from({ length: SECTION_LIMIT + 4 }, () => cited(README));
    const [cites] = aboutSections(many, page(README));
    expect(cites?.total).toBe(SECTION_LIMIT + 4);
    expect(cites?.notes).toHaveLength(SECTION_LIMIT);
  });
});

describe("an Agent chat's and a document's sections", () => {
  const chat = must(aboutSubject({ chatId: "c_ring", title: "Ring buffers" }));

  it("lists the notes the chat's runs made, and the notes that cite it, by ids of the same app only", () => {
    const made = note("Ring buffer summary", { madeBy: { appId: ABOUT_AGENT_APP, id: "c_ring" } });
    const jotted = note("Ask about wraparound", { source: { appId: ABOUT_AGENT_APP, id: "c_ring" } });
    const otherChat = note("Queues", { madeBy: { appId: ABOUT_AGENT_APP, id: "c_ring2" } });
    const otherApp = note("Same id, another app", { madeBy: { appId: "dev.example.bot", id: "c_ring" } });
    const inText = note("I mentioned c_ring here");
    const sections = aboutSections([made, jotted, otherChat, otherApp, inText], chat);
    expect(sections.map((s) => [s.id, s.title, s.notes.map((r) => r.id)])).toEqual([["made", "Notes this chat made", [made.id]], ["cites", "Notes that cite it", [jotted.id]]]);
  });

  it("lists the notes that name a document's whole path", () => {
    const doc = must(aboutSubject({ path: "/home/ada/papers/ring.pdf", page: 3 }));
    const yes = [note("Ring\n> — Source: ring.pdf · /home/ada/papers/ring.pdf, page 3"), note("See (/home/ada/papers/ring.pdf)."), note("file:///home/ada/papers/ring.pdf")];
    const no = [note("/home/ada/papers/ring.pdf.bak"), note("/backup/home/ada/papers/ring.pdf"), note("/home/ada/papers/ring.pdfx"), note("ring.pdf")];
    const sections = aboutSections([...yes, ...no], doc);
    expect(sections.map((s) => [s.id, s.title, s.total])).toEqual([["cites", "Notes that cite it", 3]]);
    expect(citesPath("", "")).toBe(false);
  });
});

describe("a row and a jotted note", () => {
  it("shows one line of the note's own words: no repeated title, bare address or citation", () => {
    expect(aboutSnippet(browserClip(README, "Mini is a small platform.\nIt runs apps.").text)).toBe("Mini is a small platform. It runs apps.");
    expect(aboutSnippet(cited(README, "Title\nWorth a second read").text)).toBe("Worth a second read");
    expect(aboutSnippet("Only a title")).toBe("");
    // A quote is known by its words, without the marks in front of them.
    expect(aboutSnippet(`T\n\n> A quay wall holds\n> > back the ground\n\n> — Source: [Quay](${README}) · via Browser`)).toBe("A quay wall holds back the ground");
    expect(aboutSnippet(`T\n${"word ".repeat(100)}`).length).toBeLessThanOrEqual(110);
  });

  it("is a plain note that carries the subject, and is found again by the same lookup", () => {
    const p = page(`${README}?plain=1`);
    expect(jotInput(p, "  Check the install steps  ")).toEqual({ text: "Check the install steps", kind: "note", url: `${README}?plain=1`, sourceTitle: "Mini README" });
    expect(jotSaved(p)).toBe("Saved with a link back to this page.");

    const chat = must(aboutSubject({ title: "Ring [draft]" }, { id: "c_ring", appId: ABOUT_AGENT_APP }));
    expect(jotInput(chat, "Follow up")).toEqual({ text: "Follow up\n\n> — Source: Ring (draft) · via Agent", kind: "note", aboutChat: { id: "c_ring", appId: ABOUT_AGENT_APP } });
    expect(jotSaved(chat)).toBe("Saved with a link back to this chat.");

    const doc = must(aboutSubject({ path: "/home/ada/papers/ring.pdf", page: 3, title: "Ring buffers" }));
    const jot = jotInput(doc, "Figure 2 is the one");
    expect(jot).toEqual({ text: "Figure 2 is the one\n\n> — Source: Ring buffers · /home/ada/papers/ring.pdf, page 3", kind: "note" });
    expect(jotSaved(doc)).toBe("Saved with a link back to this document.");
    expect(sectionOf(note(jot.text as string), doc)).toBe("cites");
    expect(jotInput(must(aboutSubject({ path: "/a/b.pdf", title: "/a/b.pdf" })), "x").text).toBe("x\n\n> — Source: /a/b.pdf");
  });
});

describe("the lookup", () => {
  it("reads nothing when nothing usable is named", async () => {
    let read = 0;
    expect(await aboutLookup({ url: "javascript:alert(1)" }, async () => { read++; })).toEqual({ subject: null, sections: [] });
    expect(read).toBe(0);
  });

  it("answers the subject as understood and the sections, from batches in any order", async () => {
    const clip = browserClip(README, "the page");
    const cite = cited(README);
    const answer = await aboutLookup({ url: README, title: "Mini README", extra: 1 }, async (each) => { each([cite, null, "junk"]); each([clip]); });
    expect(answer.subject).toEqual({ kind: "page", title: "Mini README", detail: "github.com", url: README });
    expect(answer.sections.map((s) => s.id)).toEqual(["clips", "cites"]);
    expect(answer.sections[0]?.notes[0]).toEqual({ id: clip.id, title: "Mini README", kind: "clip", pinned: false, createdAt: 1, updatedAt: clip.updatedAt, snippet: "the page" });
  });
});
