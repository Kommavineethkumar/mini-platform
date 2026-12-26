// The same file in another project (src/desk/twins.ts): where it would be, and bringing a part over as an edit.
import { describe, expect, it } from "vitest";
import { ChangeSet, Text } from "@codemirror/state";
import { parseProjectDesk } from "@mini/kit";
import { twinEdits, twinParts, twinPlaces, partWords, TWINS_MAX } from "../src/desk/twins";
import { diffLines, splitLines } from "../src/diff";
import { WORKSPACE } from "../src/paths";

const word = (...projects: [id: string, folder?: string, ids?: string[]][]) => parseProjectDesk({ workspace: "w", here: null, projects: projects.map(([id, folder, ids = []]) => ({ id, name: id, color: "#0a84ff", ids, ...(folder === undefined ? {} : { folder }) })) });
const places = (w: ReturnType<typeof word>, path: string | null) => { const t = twinPlaces(w, path); return t && [t.of.id, ...t.places.map((p) => `${p.project.id}: ${p.path}`)]; };

describe("where the same file would be", () => {
  const w = word(["shop", `${WORKSPACE}/shop`], ["trip", "trip"], ["bare"], ["home", "~/x"], ["all", WORKSPACE], ["api", "code/api"]);
  it("at the same path below each other project's folder", () => {
    expect(places(w, "shop/src/a.ts")).toEqual(["shop", "trip: trip/src/a.ts", "api: code/api/src/a.ts"]);
    expect(places(w, "code/api/tsconfig.json")).toEqual(["api", "shop: shop/tsconfig.json", "trip: trip/tsconfig.json"]);
  });
  it("nowhere for a file in no project's folder, also when it was put in one by hand", () => {
    const hand = word(["shop", "shop", ["notes.md"]], ["trip", "trip"]);
    expect([places(hand, "notes.md"), places(hand, "shopping/a.ts"), places(hand, null), places(null, "shop/a.ts")]).toEqual([null, null, null, null]);
    // One of the folder's own is found by its folder, whoever else has it by hand.
    expect(places(word(["shop", "shop"], ["trip", "trip", ["shop/a.ts"]]), "shop/a.ts")).toEqual(["shop", "trip: trip/a.ts"]);
  });
  it("with one project's folder inside another's, a place is the deepest one's", () => {
    const nested = word(["shop", "shop"], ["admin", "shop/admin"], ["trip", "trip"]);
    expect(places(nested, "shop/a.json")).toEqual(["shop", "admin: shop/admin/a.json", "trip: trip/a.json"]);
    expect(places(nested, "shop/admin/a.json")).toEqual(["admin", "shop: shop/a.json", "trip: trip/a.json"]);
    // trip/admin/x would be shop/admin/x for Shop, and that is Admin's.
    expect(places(nested, "trip/admin/x")).toEqual(["trip", "admin: shop/admin/admin/x"]);
  });
  it("not twice for two projects with one folder, and for a dozen at most", () => {
    expect(places(word(["shop", "shop"], ["shop2", "shop/"], ["trip", "trip"], ["trip2", "./trip"]), "shop/a")).toEqual(["shop", "trip: trip/a"]);
    expect(places(word(...Array.from({ length: 30 }, (_, i): [string, string] => [`p${i}`, `p${i}`])), "p0/a")).toHaveLength(TWINS_MAX + 1);
  });
});

/** What the Editor makes of the edit: its own document, whose lines end with "\n" whatever the file has. */
const applied = (ours: string, theirs: string, pick?: number) => {
  const parts = twinParts(diffLines(theirs, ours)), doc = Text.of(splitLines(ours));
  return ChangeSet.of(twinEdits(ours, theirs, pick === undefined ? parts : parts.slice(pick, pick + 1)), doc.length).apply(doc).toString();
};
const lf = (s: string) => splitLines(s).join("\n");

describe("bringing a part over", () => {
  it.each([
    ["the first line", "a\nb\nc\n", "A\nb\nc\n"], ["the last line, without a line break", "a\nb", "a\nB"], ["only the last line break", "a\nb", "a\nb\n"], ["one break too many", "a\n\n", "a"],
    ["more lines at the end", "a", "a\nb\nc"], ["fewer at the end", "a\nb\nc", "a"], ["lines at the top", "b\n", "a\nb\n"], ["fewer at the top", "a\nb\n", "b\n"],
    ["lines only there, in the middle", "a\nd\n", "a\nb\nc\nd\n"], ["lines only here, in the middle", "a\nb\nc\nd\n", "a\nd\n"],
    ["into an empty file", "", "a\nb\n"], ["an empty file", "a\nb\n", ""], ["an empty last line", "a\n", "a\n\n"], ["nothing in common", "x\ny\nz", "1\n2"],
    ["Windows line breaks here", "a\r\nb\r\nc\r\n", "a\nB\nc\nd\n"], ["Windows line breaks there", "a\nb\nc\n", "a\r\nB\r\nc\r\nd"],
  ])("all of them make the other text: %s", (_, ours, theirs) => { expect(applied(ours, theirs)).toBe(lf(theirs)); });

  it("one alone leaves the others as they are", () => {
    const ours = "one\ntwo\nthree\nfour\nfive\nextra\nsix", theirs = "ONE\ntwo\nthree\nnew\nfour\nfive\nsix\n";
    expect(twinParts(diffLines(theirs, ours))).toEqual([{ theirs: 1, theirsTo: 1, ours: 1, oursTo: 1 }, { theirs: 4, theirsTo: 4, ours: 4, oursTo: 3 }, { theirs: 7, theirsTo: 6, ours: 6, oursTo: 6 }, { theirs: 8, theirsTo: 8, ours: 8, oursTo: 7 }]);
    expect([0, 1, 2, 3].map((k) => applied(ours, theirs, k))).toEqual([ours.replace("one", "ONE"), ours.replace("three\n", "three\nnew\n"), ours.replace("extra\n", ""), `${ours}\n`]);
  });

  it("holds for any two texts", () => {
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    const text = () => Array.from({ length: next(7) }, () => ["a", "b", "c", ""][next(4)]).join("\n");
    for (let i = 0; i < 2000; i++) { const a = text(), b = text(); expect(applied(a, b), JSON.stringify([a, b])).toBe(b); }
  });

  it("says each part in words of its own", () => {
    const say = (theirs: number, theirsTo: number, ours: number, oursTo: number) => { const w = partWords({ theirs, theirsTo, ours, oursTo }, "Trip"); return [w.head, w.button, w.name]; };
    expect(say(12, 14, 9, 9)).toEqual(["Different: line 9", "Bring over", "Bring over lines 12 to 14 from Trip"]);
    expect(say(3, 3, 4, 3)).toEqual(["Only in Trip: line 3", "Bring over", "Bring over line 3 from Trip"]);
    expect(say(3, 2, 4, 5)).toEqual(["Only here: lines 4 to 5", "Remove here", "Remove lines 4 to 5, not in Trip"]);
  });
});
