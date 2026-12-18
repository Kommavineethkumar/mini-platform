import { describe, expect, it } from "vitest";
import { parseTabFile, selectTabs, tabImportLine, TAB_IMPORT_MAX, type TabImport } from "./tabImport";

const tab = (id: string, parentID: string | null, url: string, title?: string) =>
  ({ id, parentID, title: null, data: { tab: { savedURL: url, ...(title ? { savedTitle: title } : {}) } } });
const folder = (id: string, parentID: string) => ({ id, parentID, title: "Folder", data: { list: {} } });
/** Items sit in the file as alternating id strings and objects. */
const flat = (...objs: { id: string }[]) => objs.flatMap((o) => [o.id, o]);

const arcFile = (extra: object[] = []) => JSON.stringify({
  sidebar: {
    containers: [
      { global: {} },
      {
        topAppsContainerIDs: [{ default: true }, "fav"],
        spaces: ["s1", { id: "s1", title: "Work", containerIDs: ["pinned", "pin", "unpinned", "unpin"] }],
        items: flat(
          tab("f1", "fav", "https://fav-one.example/", "Fav one"),
          tab("f2", "fav", "https://fav-two.example/", "Fav two"),
          folder("dir", "pin"),
          tab("p1", "dir", "https://in-folder-a.example/", "A"),
          tab("p2", "dir", "https://in-folder-b.example/", "B"),
          tab("p3", "pin", "https://loose-pinned.example/", "Loose"),
          tab("u1", "unpin", "https://unpinned-one.example/", "One"),
          tab("u2", "unpin", "https://unpinned-two.example/", "Two"),
          tab("u3", "unpin", "https://unpinned-three.example/", "Three"),
          tab("u4", "unpin", "arc://boost/abc", "Boost"),
          tab("u5", "unpin", "https://unpinned-one.example/", "Same page"),
          tab("orphan", "nowhere", "https://orphan.example/", "Orphan"),
          ...extra as { id: string }[],
        ),
      },
    ],
  },
});

describe("parseTabFile", () => {
  it("parseTabFile reads Arc favourites and pinned as pinned tabs and unpinned as ordinary tabs", () => {
    const imp = parseTabFile(arcFile());
    expect(imp.recognized).toBe(true);
    expect(imp.kind).toBe("arc");
    expect(imp.tabs.filter((t) => t.pinned).map((t) => t.url)).toEqual([
      "https://fav-one.example/", "https://fav-two.example/", "https://in-folder-a.example/", "https://in-folder-b.example/", "https://loose-pinned.example/",
    ]);
    expect(imp.tabs.filter((t) => !t.pinned).map((t) => t.title)).toEqual(["One", "Two", "Three"]);
  });

  it("parseTabFile flattens a folder inside Arc Pinned into pinned tabs", () => {
    const imp = parseTabFile(arcFile());
    expect(imp.tabs.find((t) => t.title === "A")?.pinned).toBe(true);
  });

  it("parseTabFile ignores Arc items under no known container and survives a parent cycle", () => {
    const imp = parseTabFile(arcFile([tab("c1", "c2", "https://cycle-a.example/"), folder("c2", "c3"), folder("c3", "c2")]));
    expect(imp.tabs.map((t) => t.url)).not.toContain("https://orphan.example/");
    expect(imp.tabs.map((t) => t.url)).not.toContain("https://cycle-a.example/");
    expect(imp.tabs).toHaveLength(8);
  });

  it("parseTabFile stops at depth 64 and never copies __proto__ or constructor keys", () => {
    const deep = [tab("d0", "d1", "https://too-deep.example/")];
    for (let i = 1; i <= 70; i++) deep.push(folder(`d${i}`, i === 70 ? "pin" : `d${i + 1}`) as never);
    expect(parseTabFile(arcFile(deep)).tabs.map((t) => t.url)).not.toContain("https://too-deep.example/");
    const text = '{"sidebar":{"containers":[{"__proto__":{"polluted":1},"constructor":{"x":1},"topAppsContainerIDs":["fav"],"items":["a",{"id":"a","parentID":"fav","__proto__":{"y":1},"data":{"tab":{"savedURL":"https://ok.example/","savedTitle":"Ok"}}}]}]}}';
    const imp = parseTabFile(text);
    expect(imp.tabs).toEqual([{ url: "https://ok.example/", title: "Ok", pinned: true }]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(JSON.stringify(imp)).not.toContain("polluted");
  });

  it("parseTabFile counts arc:, chrome:, javascript:, file: and data: addresses as unsafe", () => {
    const imp = parseTabFile(["arc://a", "chrome://settings", "javascript:alert(1)", "file:///etc/passwd", "data:text/html,hi", "https://ok.example/"].join("\n"));
    expect(imp.skipped.unsafe).toBe(5);
    expect(imp.tabs.map((t) => t.url)).toEqual(["https://ok.example/"]);
  });

  it("parseTabFile keeps a duplicate once and lets the pinned copy win", () => {
    const imp = parseTabFile(JSON.stringify([
      { url: "https://dup.example/", title: "Later" },
      { url: "https://dup.example/", title: "Pinned copy", pinned: true },
    ]));
    expect(imp.tabs).toEqual([{ url: "https://dup.example/", title: "Pinned copy", pinned: true }]);
    expect(imp.skipped.duplicate).toBe(1);
  });

  it("parseTabFile skips addresses already open and counts them", () => {
    const imp = parseTabFile("https://open.example/\nhttps://new.example/", { existing: ["https://open.example/"] });
    expect(imp.tabs.map((t) => t.url)).toEqual(["https://new.example/"]);
    expect(imp.skipped.duplicate).toBe(1);
  });

  it("parseTabFile reads a tab-list array and windows[].tabs and treats only pinned:true as pinned", () => {
    const list = parseTabFile(JSON.stringify([{ url: "https://a.example/", title: "A", pinned: true }, { url: "https://b.example/", title: "B", pinned: "yes" }, { pinned: true }, "x"]));
    expect(list.kind).toBe("list");
    expect(list.tabs.map((t) => [t.url, t.pinned])).toEqual([["https://a.example/", true], ["https://b.example/", false]]);
    const win = parseTabFile(JSON.stringify({ windows: [{ tabs: [{ url: "https://w1.example/", pinned: true }] }, { tabs: [{ url: "https://w2.example/" }] }] }));
    expect(win.tabs.map((t) => [t.url, t.pinned])).toEqual([["https://w1.example/", true], ["https://w2.example/", false]]);
    expect(parseTabFile(JSON.stringify({ tabs: [{ url: "https://t.example/" }] })).tabs).toHaveLength(1);
  });

  it('parseTabFile reads a text list with "address | title" and ignores blanks and # lines', () => {
    const imp = parseTabFile("# my tabs\n\nhttps://a.example/ | Page A\nhttps://b.example/ Page B\r\nhttps://c.example/\n");
    expect(imp.kind).toBe("text");
    expect(imp.tabs).toEqual([
      { url: "https://a.example/", title: "Page A", pinned: false },
      { url: "https://b.example/", title: "Page B", pinned: false },
      { url: "https://c.example/", title: "", pinned: false },
    ]);
  });

  it("parseTabFile does not recognise prose, empty text, a bookmarks file or text over 8 MiB, and never throws", () => {
    const no = (s: string) => { const i = parseTabFile(s); expect(i.recognized).toBe(false); expect(i.tabs).toEqual([]); };
    no("Note: remember the milk\nand the bread\nhttps://one.example/");
    no("");
    no('{"roots":{"bookmark_bar":{"children":[{"type":"url","url":"https://a.example/","name":"A"}]}}}');
    no('<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://a.example/">A</A></DL>');
    no("{not json");
    no("x".repeat(8 * 1024 * 1024 + 1));
    no('{"sidebar":{"containers":"nope"}}');
    expect(() => parseTabFile(null as unknown as string)).not.toThrow();
  });

  it("parseTabFile strips control characters from titles and caps them at 300", () => {
    const imp = parseTabFile(JSON.stringify([{ url: "https://a.example/", title: `  Hi\u0000\u0007 there\u202e\n${"x".repeat(400)}` }]));
    const t = imp.tabs[0]?.title ?? "";
    expect(t.startsWith("Hi there")).toBe(true);
    expect(t.includes("\u202e")).toBe(false);
    expect([...t].some((ch) => (ch.codePointAt(0) ?? 99) < 0x20)).toBe(false);
    expect(t.length).toBe(300);
  });
});

const imp = (pinned: number, other: number): TabImport => ({
  tabs: [
    ...Array.from({ length: other }, (_, i) => ({ url: `https://o${i}.example/`, title: "", pinned: false })),
    ...Array.from({ length: pinned }, (_, i) => ({ url: `https://p${i}.example/`, title: "", pinned: true })),
  ],
  found: pinned + other, skipped: { unsafe: 0, duplicate: 0, overCap: 0 }, recognized: true, kind: "arc",
});

describe("selectTabs and tabImportLine", () => {
  it("selectTabs takes pinned first and reports what the cap left out", () => {
    const r = selectTabs(imp(3, 5), { pinned: true, other: true, max: 4 });
    expect(r.tabs.map((t) => t.url)).toEqual(["https://p0.example/", "https://p1.example/", "https://p2.example/", "https://o0.example/"]);
    expect(r.overCap).toBe(4);
    expect(selectTabs(imp(1, 1), { pinned: true, other: true }).overCap).toBe(0);
    expect(TAB_IMPORT_MAX).toBe(200);
  });

  it("selectTabs with both ticks off gives nothing", () => {
    expect(selectTabs(imp(2, 2), { pinned: false, other: false })).toEqual({ tabs: [], overCap: 0 });
  });

  it("tabImportLine says Nothing ticked, and counts pinned", () => {
    expect(tabImportLine(imp(2, 2), false, false)).toBe("Nothing ticked");
    expect(tabImportLine(imp(3, 9), true, true)).toBe("Opens 12 tabs · 3 pinned");
    expect(tabImportLine(imp(1, 0), true, false)).toBe("Opens 1 tab · 1 pinned");
    expect(tabImportLine(imp(0, 2), false, true)).toBe("Opens 2 tabs");
  });
});
