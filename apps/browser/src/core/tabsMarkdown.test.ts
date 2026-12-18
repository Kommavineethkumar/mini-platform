import { describe, expect, it } from "vitest";
import { EXPORT_CHARS_AGENT, EXPORT_CHARS_PERSON, tabsMarkdown } from "./tabsMarkdown";
import type { Bookmark, BookmarkFolder, Group, Tab } from "./types";
import type { ProjectProfile } from "./identity";

const NOW = 1_000_000;
const tab = (title: string, url: string, over: Partial<Tab> = {}): Tab => ({ id: url, url, title, group: null, pinned: false, private: false, agent: false, lastActive: 1, ...over });
const group = (id: string, name: string): Group => ({ id, name, color: "#000", collapsed: false });
const folder = (id: string, name: string): BookmarkFolder => ({ id, name });
const mark = (title: string, url: string, folderId: string | null = null, over: Partial<Bookmark> = {}): Bookmark => ({ id: url, url, title, folder: folderId, addedAt: 1, ...over });
const run = (tabs: Tab[], items: Bookmark[] = [], groups: Group[] = [], folders: BookmarkFolder[] = [], opts: { privateBookmarks?: boolean; max?: number } = {}) =>
  tabsMarkdown({ tabs, groups }, { folders, items }, { now: NOW, ...opts });
const lines = (...l: string[]) => l.join("\n");
const loneSurrogate = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

describe("tabsMarkdown", () => {
  it("lists pinned tabs first, then each group in stored order, then other tabs", () => {
    const out = run(
      [
        tab("Loose", "https://loose.example/"),
        tab("Beta", "https://b.example/", { group: "g2" }),
        tab("Mail", "https://mail.example/", { pinned: true }),
        tab("Alpha1", "https://a1.example/", { group: "g1" }),
        tab("Alpha2", "https://a2.example/", { group: "g1" }),
      ],
      [], [group("g1", "Research"), group("g2", "Reading")],
    );
    expect(out.markdown).toBe(lines(
      "# Open tabs", "",
      "## Pinned", "",
      "- [Mail](https://mail.example/)", "",
      "## Research", "",
      "- [Alpha1](https://a1.example/)",
      "- [Alpha2](https://a2.example/)", "",
      "## Reading", "",
      "- [Beta](https://b.example/)", "",
      "## Other tabs", "",
      "- [Loose](https://loose.example/)",
    ));
    expect(out).toMatchObject({ tabs: 5, bookmarks: 0, cut: 0 });
  });

  it("leaves out private tabs, the agent's tabs and pages that are not on the web", () => {
    const out = run([
      tab("Mine", "https://ok.example/"),
      tab("Secret", "https://secret.example/", { private: true }),
      tab("Agent", "https://agent.example/", { agent: true }),
      tab("New", "mini://newtab"),
      tab("Blank", "about:blank"),
      tab("Script", "javascript:alert(1)"),
      tab("File", "file:///etc/passwd"),
    ], [mark("Bookmarklet", "javascript:alert(2)")]);
    expect(out.markdown).toBe(lines("# Open tabs", "", "## Other tabs", "", "- [Mine](https://ok.example/)"));
    expect(out).toMatchObject({ tabs: 1, bookmarks: 0, cut: 0 });
  });

  it("leaves out a snoozed tab but lists one whose snooze has ended", () => {
    const out = run([
      tab("Asleep", "https://asleep.example/", { snoozedUntil: NOW + 1 }),
      tab("Awake", "https://awake.example/", { snoozedUntil: NOW }),
      tab("Never", "https://never.example/", { snoozedUntil: null }),
    ]);
    expect(out.markdown).toBe(lines("# Open tabs", "", "## Other tabs", "", "- [Awake](https://awake.example/)", "- [Never](https://never.example/)"));
  });

  it("a tab whose group no longer exists goes under Other tabs", () => {
    const out = run([tab("Orphan", "https://orphan.example/", { group: "gone" })], [], [group("g1", "Research")]);
    expect(out.markdown).toBe(lines("# Open tabs", "", "## Other tabs", "", "- [Orphan](https://orphan.example/)"));
  });

  it("a pinned tab is listed once, under Pinned", () => {
    const out = run([tab("Both", "https://both.example/", { pinned: true, group: "g1" })], [], [group("g1", "Research")]);
    expect(out.markdown).toBe(lines("# Open tabs", "", "## Pinned", "", "- [Both](https://both.example/)"));
    expect(out.tabs).toBe(1);
  });

  it("puts bookmarks after the tabs, the ones with no folder first, then each folder", () => {
    const out = run(
      [tab("A", "https://a.example/")],
      [mark("Docs", "https://docs.example/", "f1"), mark("Home", "https://home.example/"), mark("Lost", "https://lost.example/", "gone")],
      [], [folder("f1", "Work")],
    );
    expect(out.markdown).toBe(lines(
      "# Open tabs", "",
      "## Other tabs", "",
      "- [A](https://a.example/)", "",
      "# Bookmarks", "",
      "- [Home](https://home.example/)",
      "- [Lost](https://lost.example/)", "",
      "## Work", "",
      "- [Docs](https://docs.example/)",
    ));
    expect(out).toMatchObject({ tabs: 1, bookmarks: 3, cut: 0 });
  });

  it("lists bookmarks alone when there are no tabs", () => {
    const out = run([], [mark("Home", "https://home.example/")]);
    expect(out.markdown).toBe(lines("# Bookmarks", "", "- [Home](https://home.example/)"));
  });

  it("skips empty groups and empty folders and their headings", () => {
    const out = run(
      [tab("A", "https://a.example/")],
      [mark("Home", "https://home.example/")],
      [group("g1", "Empty group")], [folder("f1", "Empty folder")],
    );
    expect(out.markdown).toBe(lines("# Open tabs", "", "## Other tabs", "", "- [A](https://a.example/)", "", "# Bookmarks", "", "- [Home](https://home.example/)"));
  });

  it("a bookmark saved in a private tab is left out unless privateBookmarks is true", () => {
    const items = [mark("Public", "https://public.example/"), mark("Diary", "https://diary.example/", null, { private: true })];
    expect(run([], items).markdown).toBe(lines("# Bookmarks", "", "- [Public](https://public.example/)"));
    expect(run([], items, [], [], { privateBookmarks: true }).markdown).toBe(lines("# Bookmarks", "", "- [Public](https://public.example/)", "- [Diary](https://diary.example/)"));
  });

  it("a page title cannot change the layout", () => {
    const out = run([
      tab("x](https://evil.example)\n# Hacked\n- [y", "https://a.example/"),
      tab("use `code` and <script>alert(1)</script>", "https://b.example/"),
      tab("a_b *c* \\d", "https://c.example/"),
      tab("Run it", "javascript:alert(1)"),
    ]);
    expect(out.markdown).toBe(lines(
      "# Open tabs", "",
      "## Other tabs", "",
      "- [x\\](https://evil.example) # Hacked - \\[y](https://a.example/)",
      "- [use \\`code\\` and \\<script\\>alert(1)\\</script\\>](https://b.example/)",
      "- [a\\_b \\*c\\* \\\\d](https://c.example/)",
    ));
    expect(out.markdown.split("\n").filter((l) => l.startsWith("# "))).toEqual(["# Open tabs"]);
    expect(out.tabs).toBe(3);
  });

  it("control, bidi and zero-width characters in a title become plain spaces", () => {
    const out = run([tab("a\u0000b\u202ec\u200bd\u2066e\ufeff f\u{E0041}g", "https://a.example/")]);
    expect(out.markdown).toBe(lines("# Open tabs", "", "## Other tabs", "", "- [a b c d e f g](https://a.example/)"));
  });

  it("group and folder names are cleaned too", () => {
    const out = run(
      [tab("A", "https://a.example/", { group: "g1" })],
      [mark("B", "https://b.example/", "f1")],
      [group("g1", "# Plans\nnext ##")], [folder("f1", "[x](y)\n# z")],
    );
    expect(out.markdown).toBe(lines(
      "# Open tabs", "",
      "## \\# Plans next \\#\\#", "",
      "- [A](https://a.example/)", "",
      "# Bookmarks", "",
      "## \\[x\\](y) \\# z", "",
      "- [B](https://b.example/)",
    ));
  });

  it("names a group or folder with no name by a plain word", () => {
    const out = run([tab("A", "https://a.example/", { group: "g1" })], [mark("B", "https://b.example/", "f1")], [group("g1", " \n ")], [folder("f1", "")]);
    expect(out.markdown).toContain("## Group\n");
    expect(out.markdown).toContain("## Folder\n");
  });

  it("addresses with spaces and brackets stay one link", () => {
    const out = run([
      tab("Spaced", "https://a.example/a b/(x)"),
      tab("Angle", "https://b.example/<q>\\`"),
      tab("Newline", "https://c.example/x\n# y"),
    ]);
    expect(out.markdown).toBe(lines(
      "# Open tabs", "",
      "## Other tabs", "",
      "- [Spaced](https://a.example/a%20b/%28x%29)",
      "- [Angle](https://b.example/%3Cq%3E%5C%60)",
      "- [Newline](https://c.example/x%0A#%20y)",
    ));
  });

  it("leaves out an address too long to be a real page", () => {
    const out = run([tab("Huge", `https://a.example/${"x".repeat(5000)}`), tab("Fine", "https://b.example/")]);
    expect(out.markdown).toBe(lines("# Open tabs", "", "## Other tabs", "", "- [Fine](https://b.example/)"));
  });

  it("a page with no title is named by its host, then by its address", () => {
    const out = run([tab("", "https://www.news.example/story"), tab(" \n ", "https://blog.example/post"), tab("", "https://")]);
    expect(out.markdown).toBe(lines(
      "# Open tabs", "",
      "## Other tabs", "",
      "- [news.example](https://www.news.example/story)",
      "- [blog.example](https://blog.example/post)",
      "- [https://](https://)",
    ));
  });

  it("a title is clipped without splitting an emoji", () => {
    const out = run([tab(`${"a".repeat(198)}😀${"b".repeat(10)}`, "https://a.example/"), tab(`${"c".repeat(199)}😀`, "https://b.example/")]);
    expect(out.markdown).toBe(lines(
      "# Open tabs", "",
      "## Other tabs", "",
      `- [${"a".repeat(198)}…](https://a.example/)`,
      `- [${"c".repeat(199)}…](https://b.example/)`,
    ));
    expect(out.markdown).not.toMatch(loneSurrogate);
  });

  it("a megabyte-long title is capped and still exports quickly", () => {
    const started = Date.now();
    const out = run([tab("x".repeat(1_000_000), "https://a.example/"), tab(`${"y".repeat(1999)}😀`, "https://b.example/")]);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(out.markdown).toBe(lines(
      "# Open tabs", "",
      "## Other tabs", "",
      `- [${"x".repeat(199)}…](https://a.example/)`,
      `- [${"y".repeat(199)}…](https://b.example/)`,
    ));
  });

  it("stops at the first entry that does not fit and counts it and everything after it as left out", () => {
    const first = [tab("A", "https://a.example/"), tab("B", "https://b.example/")];
    const rest = [tab("L".repeat(50), "https://long.example/"), tab("D", "https://d.example/")];
    const marks = [mark("Home", "https://home.example/")];
    const fits = run(first).markdown;
    const out = run([...first, ...rest], marks, [], [], { max: fits.length });
    expect(out.markdown).toBe(fits);
    expect(out).toMatchObject({ tabs: 2, bookmarks: 0, cut: 3 });
    expect(out.markdown).not.toContain("d.example");
    expect(out.markdown).not.toContain("# Bookmarks");
    // One character less and the second entry no longer fits.
    const tight = run([...first, ...rest], marks, [], [], { max: fits.length - 1 });
    expect(tight.markdown).toBe(run(first.slice(0, 1)).markdown);
    expect(tight).toMatchObject({ tabs: 1, bookmarks: 0, cut: 4 });
  });

  it("gives the budget to tabs before bookmarks", () => {
    const tabsOnly = run([tab("A", "https://a.example/")]).markdown;
    const out = run([tab("A", "https://a.example/")], [mark("Home", "https://home.example/")], [], [], { max: tabsOnly.length + 10 });
    expect(out.markdown).toBe(tabsOnly);
    expect(out).toMatchObject({ tabs: 1, bookmarks: 0, cut: 1 });
  });

  it("has a longer budget for the person than for an agent", () => {
    expect(EXPORT_CHARS_PERSON).toBe(200_000);
    expect(EXPORT_CHARS_AGENT).toBe(20_000);
  });

  it("says in a plain sentence what it holds", () => {
    const a = tab("A", "https://a.example/");
    expect(run([a], [mark("B", "https://b.example/")]).message).toBe("1 tab and 1 bookmark, as Markdown.");
    expect(run([a, tab("C", "https://c.example/"), tab("D", "https://d.example/")], [mark("B", "https://b.example/"), mark("E", "https://e.example/")]).message).toBe("3 tabs and 2 bookmarks, as Markdown.");
    expect(run([], []).message).toBe("Nothing to list yet.");
    const fits = run([a, tab("C", "https://c.example/")]).markdown;
    const cut = run([a, tab("C", "https://c.example/"), tab("D", "https://d.example/"), tab("E", "https://e.example/"), tab("F", "https://f.example/")], [], [], [], { max: fits.length });
    expect(cut.message).toBe("2 tabs and 0 bookmarks, as Markdown. 3 more were left out because the list was too long.");
    const one = run([a, tab("C", "https://c.example/")], [], [], [], { max: run([a]).markdown.length });
    expect(one.message).toBe("1 tab and 0 bookmarks, as Markdown. 1 more was left out because the list was too long.");
  });

  it("gives empty text and zero counts for nothing, undefined, null and malformed stored state", () => {
    const empty = { message: "Nothing to list yet.", markdown: "", tabs: 0, bookmarks: 0, cut: 0 };
    expect(tabsMarkdown(undefined, undefined)).toEqual(empty);
    expect(tabsMarkdown(null, null)).toEqual(empty);
    expect(tabsMarkdown({ tabs: null, groups: 5 } as never, { folders: "x", items: [null, 3, { url: 5 }] } as never)).toEqual(empty);
    const out = tabsMarkdown(
      { tabs: [null, "x", { url: 5 }, { url: "https://ok.example/", title: 7, pinned: false, private: false, agent: false }, { url: "https://g.example/", title: "G", group: 9 }], groups: [null, { id: 1 }, { id: "g", name: 4 }] } as never,
      { folders: [null, { id: "f" }], items: [{ url: "https://m.example/", title: null, folder: "f" }] } as never,
      { now: NOW },
    );
    expect(out.markdown).toBe(lines(
      "# Open tabs", "",
      "## Other tabs", "",
      "- [ok.example](https://ok.example/)",
      "- [G](https://g.example/)", "",
      "# Bookmarks", "",
      "## Folder", "",
      "- [m.example](https://m.example/)",
    ));
  });
});

describe("tabsMarkdown with project profiles", () => {
  const acme: ProjectProfile = { key: "acme-1", projectId: "prj_acme", name: "Acme launch", createdAt: 1 };
  const bolt: ProjectProfile = { key: "bolt-2", projectId: "prj_bolt", name: "Bolt", createdAt: 2 };
  const inProject = (key: string) => ({ profile: `project-${key}` });
  const withProfiles = (profiles: ProjectProfile[] | null, tabs: Tab[], items: Bookmark[] = [], groups: Group[] = []) =>
    tabsMarkdown({ tabs, groups }, { folders: [], items }, { now: NOW, profiles });

  it("without profiles the output is the same as before", () => {
    const tabs = [tab("Plain", "https://plain.example/"), tab("Work", "https://work.example/", inProject("acme-1"))];
    const before = run(tabs);
    expect(tabsMarkdown({ tabs, groups: [] }, { folders: [], items: [] }, { now: NOW, profiles: null })).toEqual(before);
    expect(tabsMarkdown({ tabs, groups: [] }, { folders: [], items: [] }, { now: NOW })).toEqual(before);
    expect(before.markdown).toContain("## Other tabs");
    expect(before.markdown).toContain("[Work](https://work.example/)");
  });

  it("lists a project's tabs under the project name, its pinned tabs and its groups under Project · Pinned and Project · Group", () => {
    const out = withProfiles(
      [acme],
      [
        tab("Loose", "https://loose.example/", inProject("acme-1")),
        tab("Brief", "https://brief.example/", { ...inProject("acme-1"), group: "g1" }),
        tab("Board", "https://board.example/", { ...inProject("acme-1"), pinned: true }),
      ],
      [], [group("g1", "Research")],
    );
    expect(out.markdown).toBe(lines(
      "# Open tabs", "",
      "## Acme launch · Pinned", "",
      "- [Board](https://board.example/)", "",
      "## Acme launch · Research", "",
      "- [Brief](https://brief.example/)", "",
      "## Acme launch", "",
      "- [Loose](https://loose.example/)",
    ));
    expect(out).toMatchObject({ tabs: 3, cut: 0 });
  });

  it("personal tabs keep Pinned, the group headings and Other tabs", () => {
    const out = withProfiles(
      [acme, bolt],
      [
        tab("Mine", "https://mine.example/"),
        tab("Mail", "https://mail.example/", { pinned: true }),
        tab("Notes", "https://notes.example/", { group: "g1" }),
        tab("Bolt page", "https://bolt.example/", inProject("bolt-2")),
        tab("Acme page", "https://acme.example/", inProject("acme-1")),
      ],
      [], [group("g1", "Research")],
    );
    expect(out.markdown).toBe(lines(
      "# Open tabs", "",
      "## Pinned", "",
      "- [Mail](https://mail.example/)", "",
      "## Research", "",
      "- [Notes](https://notes.example/)", "",
      "## Other tabs", "",
      "- [Mine](https://mine.example/)", "",
      "## Acme launch", "",
      "- [Acme page](https://acme.example/)", "",
      "## Bolt", "",
      "- [Bolt page](https://bolt.example/)",
    ));
  });

  it("puts a missing profile's tabs under Missing project profile", () => {
    const out = withProfiles(
      [acme],
      [tab("Gone", "https://gone.example/", inProject("old-9")), tab("Gone too", "https://gone2.example/", { ...inProject("older-3"), pinned: true })],
    );
    expect(out.markdown).toBe(lines(
      "# Open tabs", "",
      "## Missing project profile · Pinned", "",
      "- [Gone too](https://gone2.example/)", "",
      "## Missing project profile", "",
      "- [Gone](https://gone.example/)",
    ));
  });

  it("writes a project heading only when the project has a tab", () => {
    const out = withProfiles([acme, bolt], [tab("Only Bolt", "https://b.example/", inProject("bolt-2"))]);
    expect(out.markdown).not.toContain("Acme launch");
    expect(out.markdown).toContain("## Bolt");
  });

  it("project names are cleaned like group names", () => {
    const messy: ProjectProfile = { ...acme, name: "Acme\u202E\u200B #1 *big*" };
    const out = withProfiles([messy], [tab("Page", "https://p.example/", inProject("acme-1"))]);
    expect(out.markdown).toContain("## Acme \\#1 \\*big\\*\n");
    expect(out.markdown).not.toMatch(/[\u202e\u200b]/);
    const long: ProjectProfile = { ...acme, name: "x".repeat(300) };
    const heading = withProfiles([long], [tab("Page", "https://p.example/", inProject("acme-1"))]).markdown.split("\n").find((l) => l.startsWith("## ")) ?? "";
    expect(heading.length).toBeLessThanOrEqual(3 + 100);
  });

  it("project tabs come before bookmarks and win the budget", () => {
    const tabs = [tab("Work", "https://work.example/", inProject("acme-1"))];
    const items = [mark("Saved", "https://saved.example/")];
    const full = withProfiles([acme], tabs, items);
    expect(full.markdown.indexOf("## Acme launch")).toBeGreaterThan(-1);
    expect(full.markdown.indexOf("## Acme launch")).toBeLessThan(full.markdown.indexOf("# Bookmarks"));
    const tight = tabsMarkdown({ tabs, groups: [] }, { folders: [], items }, { now: NOW, profiles: [acme], max: "# Open tabs\n\n## Acme launch\n\n- [Work](https://work.example/)".length });
    expect(tight).toMatchObject({ tabs: 1, bookmarks: 0, cut: 1 });
  });

  it("private, agent and snoozed tabs of a project stay out", () => {
    const out = withProfiles([acme], [
      tab("Private", "https://private.example/", { ...inProject("acme-1"), private: true }),
      tab("Agent", "https://agent.example/", { ...inProject("acme-1"), agent: true }),
      tab("Asleep", "https://asleep.example/", { ...inProject("acme-1"), snoozedUntil: NOW + 1000 }),
      tab("Open", "https://open.example/", inProject("acme-1")),
    ]);
    expect(out.markdown).toBe(lines("# Open tabs", "", "## Acme launch", "", "- [Open](https://open.example/)"));
    expect(out.tabs).toBe(1);
  });
});
