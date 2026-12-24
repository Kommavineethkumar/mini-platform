// Finding by project (labs.projects), the pure part: which project words name, what is found in it, and which project a thing is in.
import { describe, expect, it } from "vitest";
import { findInProjects, hitKeys, inWhich, inWords, itemKeys, whereabouts } from "./projectFind";
import type { Project, ProjectItem } from "./projects";

const BROWSER = "dev.mini.browser", NOTES = "dev.mini.notes", FILES = "dev.mini.files", READER = "dev.mini.reader";
let n = 0;
const note = (title: string, id = `n${++n}`): ProjectItem => ({ appId: NOTES, id, kind: "item", title, addedAt: ++n });
const page = (title: string, url: string): ProjectItem => ({ appId: BROWSER, id: `t${++n}`, kind: "tab", title, url, addedAt: ++n });
const file = (path: string, appId = FILES): ProjectItem => ({ appId, id: `open:${path}`, kind: "item", title: path.slice(path.lastIndexOf("/") + 1), addedAt: ++n });
const project = (name: string, items: ProjectItem[], openedAt = 0): Project => ({ id: `pj_${String(++n).padStart(8, "0")}`, name, color: "blue", apps: [], items, openedAt, createdAt: 0 });

/** What a query finds: "Kitchen: a, b", one line for each project. */
const find = (list: Project[], q: string, o = {}) => findInProjects(list, q, o).found.map((f) => `${f.project.name}: ${f.items.map((i) => i.title).join(", ")}`);

const kitchen = project("Kitchen", [note("Quote from Ana"), note("Colours"), page("Oak worktops", "https://www.quoteshop.example/oak"), file("home/quote.pdf")]);
const trip = project("Trip to Lisbon", [note("Packing list"), note("Quote for the van")]);

describe("a project named among the words", () => {
  it("finds what the other words name in it, by name and by a page's site, the best named first", () => {
    expect(find([kitchen, trip], "kitchen quote")).toEqual(["Kitchen: quote.pdf, Quote from Ana, Oak worktops"]);
    expect(find([kitchen, trip], "quote kitchen")).toEqual(find([kitchen, trip], "kitchen quote"));
    expect(find([kitchen, trip], "find that quote from the kitchen project")).toEqual(find([kitchen, trip], "kitchen quote"));
  });
  it("alone lists its latest things, a few of them, and says how many there are", () => {
    expect(find([kitchen, trip], "kitchen")).toEqual(["Kitchen: quote.pdf, Oak worktops, Colours, Quote from Ana"]);
    const big = project("Garden", Array.from({ length: 20 }, (_, i) => note(`Bed ${i}`)));
    const f = findInProjects([big], "garden").found[0];
    expect([f?.items.length, f?.total, f?.alone, f?.exact]).toEqual([4, 20, true, true]);
  });
  it("is named by a whole word of its name or a clear start of it, and not by less", () => {
    expect(find([trip], "lisbon van")).toEqual(["Trip to Lisbon: Quote for the van"]);
    expect(find([trip], "tri van")).toEqual(["Trip to Lisbon: Quote for the van"]);
    expect(find([trip], "trip to lis van")).toEqual(["Trip to Lisbon: Quote for the van"]);
    for (const q of ["tr van", "sbon van", "to van", "to", "", "van"]) expect(find([trip], q), q).toEqual([]);
  });
  it("with a name of one or two letters needs all of it", () => {
    const q3 = project("Q3", [note("Budget")]);
    expect(find([q3], "q3 budget")).toEqual(["Q3: Budget"]);
    expect(find([q3], "q budget")).toEqual([]);
  });
  it("of two that start alike takes the one that takes in more of the words, else the one named in full", () => {
    const sink = project("Kitchen sink", [note("Tap"), note("Quote for a tap")]);
    expect(find([kitchen, sink], "kitchen sink tap")).toEqual(["Kitchen sink: Tap, Quote for a tap"]);
    expect(find([sink, kitchen], "kitchen")).toEqual(["Kitchen: quote.pdf, Oak worktops, Colours, Quote from Ana"]);
    expect(find([sink, kitchen], "kitchen quote")).toEqual(["Kitchen: quote.pdf, Quote from Ana, Oak worktops", "Kitchen sink: Quote for a tap"]);
    expect(find([sink, kitchen], "kit").map((x) => x.split(":")[0])).toEqual(["Kitchen sink", "Kitchen"]);
    expect(find([sink, kitchen], "kit", { current: kitchen.id }).map((x) => x.split(":")[0])).toEqual(["Kitchen", "Kitchen sink"]);
  });
  it("reads accents, other spellings and scripts without spaces as the palette does", () => {
    const cafe = project("Café Décor", [note("Façade colours")]), ja = project("旅行計画", [note("東京 ホテル")]);
    expect(find([cafe], "cafe facade")).toEqual(["Café Décor: Façade colours"]);
    expect(find([cafe], "café color")).toEqual(["Café Décor: Façade colours"]);
    expect(find([ja], "旅行 東京")).toEqual(["旅行計画: 東京 ホテル"]);
  });
  it("forgives one slip, in the name or in the rest, and says that it did", () => {
    expect(find([kitchen], "kitchn quote")).toEqual(find([kitchen], "kitchen quote"));
    expect(findInProjects([kitchen], "kitchn quote").found[0]?.close).toBe(true);
    expect(find([kitchen], "kitchen colurs")).toEqual(["Kitchen: Colours"]);
    expect(findInProjects([kitchen], "kitchen colurs").found[0]?.close).toBe(true);
    expect(findInProjects([kitchen], "kitchen quote").found[0]?.close).toBe(false);
    expect(find([kitchen], "kitchn quote", { slips: false })).toEqual([]);
  });
  it("finds nothing for words that nothing in it has, and nothing in an empty one", () => {
    expect(find([kitchen], "kitchen passport")).toEqual([]);
    expect(find([project("Kitchen", [])], "kitchen")).toEqual([]);
  });
});

describe("what a key costs", () => {
  const full = Array.from({ length: 60 }, (_, p) => project(`Client ${p} ${"abcdefghij"[p % 10]}work`, Array.from({ length: 300 }, (_, i) => note(`Thing ${i} of ${p}`))));
  it("reads the things of the projects that were named and of no other", () => {
    expect(findInProjects(full, "thing").looked).toBe(0);
    expect(findInProjects(full, "zebra quote").looked).toBe(0);
    expect(findInProjects(full, "client 7 thing").looked).toBe(300);
  });
  it("stops at what is shown, so sixty of one name cost two, and all of them at worst once and a slip in three", () => {
    expect(findInProjects(full, "client thing").looked).toBe(600);
    expect(findInProjects(full, "client passport").looked).toBe(63 * 300);
  });
});

describe("which project a thing is in", () => {
  const a = project("Kitchen", [note("Quote", "n-quote"), file("home/plan.pdf", READER), page("Oak", "https://shop.example/oak")], 10);
  const b = project("Budget", [note("Quote", "n-quote")], 20);
  const all = whereabouts([b, a]);
  const at = (h: Parameters<typeof hitKeys>[0], current?: string) => { const w = inWhich(all, hitKeys(h), current); return w && inWords(w); };
  it("is known by its app's id, a file by its path whichever app found it, a page by its address", () => {
    expect(at({ appId: FILES, kind: "file", ref: "home/plan.pdf" })).toBe("in Kitchen");
    expect(at({ appId: BROWSER, kind: "history", url: "https://shop.example/oak" })).toBe("in Kitchen");
    expect(at({ appId: BROWSER, kind: "tab", ref: "another-tab", url: "https://shop.example/oak" })).toBe("in Kitchen");
    expect(at({ appId: NOTES, kind: "note", ref: "other" })).toBeNull();
    expect(at({ appId: FILES, kind: "note", ref: "n-quote" })).toBeNull();
  });
  it("in several is the one the window is in, else the one opened last, and says how many more", () => {
    expect(at({ appId: NOTES, kind: "note", ref: "n-quote" })).toBe("in Budget and 1 other project");
    expect(at({ appId: NOTES, kind: "note", ref: "n-quote" }, a.id)).toBe("in Kitchen and 1 other project");
  });
  it("gives a kept thing and the same thing found by its app one key at least", () => {
    for (const [i, h] of [[a.items[0], { appId: NOTES, kind: "note", ref: "n-quote" }], [a.items[1], { appId: READER, kind: "document", ref: "home/plan.pdf" }]] as const) {
      expect(itemKeys(i as ProjectItem).some((k) => hitKeys(h).includes(k))).toBe(true);
    }
  });
});
