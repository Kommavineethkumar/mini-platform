// Where past commands ran (desk/ran.ts, desk/where.ts): what is noted, what never is, what an older version reads, how the picker groups
// them, and which project's folder a full path is in.
import { WORKSPACE, type FolderStat } from "@mini/kit/src/workspacePath";
import { parseProjectDesk } from "@mini/kit/src/projectDesk";
import { describe, expect, it, vi } from "vitest";
import { MAX_PLACES, RanLog, failedThere, groupPast, type Ran } from "../src/desk/ran";
import { FolderPlaces, homeFrom, strayIn } from "../src/desk/where";
import { CommandHistory, HISTORY_LIMIT } from "../src/history";

const both = (lines: string[] = []) => { const history = new CommandHistory(); for (const l of lines) history.add(l); return { history, log: new RanLog(history) }; };
const ran = (at: number, project?: string, o: Partial<Ran> = {}): Ran => ({ ...(project ? { project } : {}), folder: `/w/${project ?? ""}`, at, exit: 0, ...o });

describe("where a past command ran", () => {
  it("keeps the project, folder, time and exit code of the last run in each of two projects, the newest first", () => {
    const { log } = both(["pnpm test"]);
    log.note(" pnpm test ", ran(1, "shop"));
    log.note("pnpm test", ran(2, "trip", { exit: 1 }));
    log.note("pnpm test", ran(3, "shop", { exit: 2, folder: "/w/shop/web" }));
    expect(log.of("pnpm test")).toEqual([ran(3, "shop", { exit: 2, folder: "/w/shop/web" }), ran(2, "trip", { exit: 1 })]);
  });
  it("is bounded: a few places a line, and no more lines than the history", () => {
    const { history, log } = both(["ls"]);
    for (let i = 0; i < 9; i++) log.note("ls", ran(i + 1, `p${i}`));
    expect(log.of("ls").map((r) => r.project)).toEqual(["p8", "p7", "p6", "p5"]);
    expect(log.of("ls")).toHaveLength(MAX_PLACES);
    for (let i = 0; i < HISTORY_LIMIT * 2; i++) { history.add(`cmd ${i}`); log.note(`cmd ${i}`, ran(i + 1, "shop")); }
    expect(log.toJSON()).toHaveLength(HISTORY_LIMIT);
    expect([log.of("ls"), log.of("cmd 0")]).toEqual([[], []]);
  });
  it("notes nothing of a line the history left out", () => {
    const { history, log } = both();
    for (const l of ["export API_KEY=abc", "mysql --password hunter2", "a\nb", ""]) { history.add(l); log.note(l, ran(1, "shop")); }
    log.note("never kept", ran(1, "shop"));
    expect(log.toJSON()).toEqual([]);
  });
  it("is stored beside the lines, comes back under what is noted since, and what does not read is dropped", () => {
    const one = both(["ls", "make", "__proto__"]);
    one.log.note("ls", ran(5, "shop"));
    one.log.note("make", ran(6, undefined, { exit: null }));
    one.log.note("__proto__", ran(7, "trip"));
    const lines = JSON.parse(JSON.stringify(one.history.toJSON())), facts = JSON.parse(JSON.stringify(one.log.toJSON()));
    // An older version reads the lines as they always were, and knows nothing of the other key.
    expect(lines).toEqual(["ls", "make", "__proto__"]);
    const two = both();
    two.history.restore(lines);
    two.history.add("ls");
    two.log.note("ls", ran(9, "trip"));
    two.log.restore([...facts, ["make", [{ at: "x" }, { at: 3, folder: "/a\u001bb", project: 4, exit: "0" }]], ["rm -rf gone", [ran(1)]], "odd", ["x"], null]);
    expect(two.log.of("ls")).toEqual([ran(9, "trip"), ran(5, "shop")]);
    expect(two.log.of("make")).toEqual([ran(6, undefined, { exit: null })]);
    expect(two.log.of("__proto__")).toEqual([ran(7, "trip")]);
    expect(two.log.toJSON().map(([l]) => l)).not.toContain("rm -rf gone");
    two.log.restore({ odd: true });
    expect(two.log.toJSON()).toHaveLength(3);
  });
  it("one that was stopped did not fail", () => {
    expect([0, 1, 127, 130, null, undefined].map((exit) => failedThere({ at: 1, exit }))).toEqual([false, true, true, false, false, false]);
  });
});

describe("the picker's groups", () => {
  const { history, log } = both(["both", "old shop", "trip only", "nowhere", "never noted"]);
  log.note("both", ran(1, "shop")); log.note("both", ran(9, "trip")); log.note("old shop", ran(4, "shop")); log.note("trip only", ran(5, "trip")); log.note("nowhere", ran(6));
  const list = (here: string | null, name = "Shop", q = "") => groupPast(history.search(q), (l) => log.of(l), here ? { id: here, name } : null).map((g) => [g.title, ...g.rows.map((r) => `${r.command}:${r.ran?.project ?? "-"}`)]);
  it("a project's own come first, by when they ran there, and a line run in two projects is found in both", () => {
    expect(list("shop")).toEqual([["In Shop", "old shop:shop", "both:shop"], ["Everywhere else", "never noted:-", "nowhere:-", "trip only:trip"]]);
    expect(list("trip", "Trip")).toEqual([["In Trip", "both:trip", "trip only:trip"], ["Everywhere else", "never noted:-", "nowhere:-", "old shop:shop"]]);
  });
  it("outside projects it is one list, in its own order, each with where it ran last", () => {
    expect(list(null)).toEqual([["", "never noted:-", "nowhere:-", "trip only:trip", "old shop:shop", "both:trip"]]);
  });
  it("a search keeps the groups, and one with nothing in it has no heading", () => {
    expect(list("shop", "Shop", "only")).toEqual([["Everywhere else", "trip only:trip"]]);
    expect(list("shop", "", "old")).toEqual([["In this project", "old shop:shop"]]);
    expect(list("shop", "Shop", "zzz")).toEqual([]);
  });
});

describe("whose folder a terminal is in", () => {
  const word = (folders: Record<string, string>) => parseProjectDesk({ workspace: "w", here: null, projects: Object.entries(folders).map(([id, folder]) => ({ id, name: id, color: "", folder, ids: [] })) });
  const of = (folders: Record<string, string>, cwd: string, rel: string | null, o: { home?: string; mine?: string } = {}) => {
    const w = word(folders);
    return strayIn(w, cwd, { rel, home: o.home ?? "" }, (w?.projects ?? []).filter((p) => p.id === o.mine))?.id ?? null;
  };
  it("a folder in the workspace folder, the deepest when one is in another, and never a name that only begins the same", () => {
    const two = { shop: "shop", admin: "shop/admin", trip: "trip" };
    expect(of(two, "/w/trip/src", "trip/src", { mine: "shop" })).toBe("trip");
    expect(of(two, "/w/shop/admin/x", "shop/admin/x", { mine: "shop" })).toBe("admin");
    expect(of(two, "/w/shop/admin/x", "shop/admin/x", { mine: "admin" })).toBeNull();
    expect(of(two, "/w/shop", "shop", { mine: "shop" })).toBeNull();
    expect(of(two, "/w/shopping", "shopping")).toBeNull();
    expect(of(two, "/w", "")).toBeNull();
  });
  it("says nothing when the host did not say where the session is, or the folder can't be compared", () => {
    expect(of({ shop: "shop" }, "/other/shop", null)).toBeNull();
    expect(of({ shop: "~/code/shop" }, "/Users/pat/code/shop", null)).toBeNull();
    expect(of({ shop: "/x/../shop", up: "../shop" }, "/x/../shop", null)).toBeNull();
    expect(of({ all: "." }, "/w/a", "a")).toBeNull();
    expect(of({ all: "/w", above: "/" }, "/w/a", "a")).toBeNull();
    expect(of({ shop: "shop" }, "", null)).toBeNull();
  });
  it("a full path, and one in the home folder once that is known", () => {
    expect(of({ shop: "/code/shop/" }, "/code/shop/src", null)).toBe("shop");
    expect(of({ shop: "~/code/shop" }, "/Users/pat/code/shop/src", null, { home: "/Users/pat" })).toBe("shop");
    expect(of({ shop: "~" }, "/Users/pat/code", null, { home: "/Users/pat" })).toBeNull();
    expect(of({ shop: "C:/Code/Shop" }, "C:\\code\\shop\\src", null)).toBe("shop");
    expect(of({ shop: "Shop" }, "C:\\Users\\pat\\w\\shop", "shop")).toBe("shop");
  });
  it("learns the home folder from what a terminal asked for and got", () => {
    expect(homeFrom("~/code/shop/", "/Users/pat/code/shop")).toBe("/Users/pat");
    expect(homeFrom("~\\code", "C:\\Users\\Pat\\code")).toBe("c:/users/pat");
    expect([homeFrom("~/shop", "/Volumes/x/store"), homeFrom("shop", "/w/shop"), homeFrom("~", "/Users/pat"), homeFrom(undefined, "/w"), homeFrom("~/a", undefined)]).toEqual(["", "", "", "", ""]);
  });
  it("asks the host once for a folder, and again only for one it could not place", async () => {
    const stat = vi.fn<FolderStat>(async (p) => (p === WORKSPACE || p === "/home/w" ? { name: "w", kind: "dir" } : null));
    const places = new FolderPlaces(stat);
    expect(await places.ask("ws", "/home/w/shop")).toBe("shop");
    const asked = stat.mock.calls.length;
    expect([await places.ask("ws", "/home/w/shop"), places.get("ws", "/home/w/shop"), places.get("other", "/home/w/shop")]).toEqual(["shop", "shop", undefined]);
    expect(stat.mock.calls.length).toBe(asked);
    expect(await places.ask("ws", "/etc")).toBeNull();
    expect(places.get("ws", "/etc")).toBeUndefined();
  });
});
