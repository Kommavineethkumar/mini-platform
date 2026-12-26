// Tidy your tags (labs), the pure part: which "#words" are tags, what a change makes of a line and of a note, which pairs are
// offered as nearly the same, and how the writes go when a note moved, the workspace changed or storage refused.
import { describe, expect, it } from "vitest";
import { CHANGED_SINCE, extractTags, type Note } from "../src/core";
import { runWrites, type JobDeps, type Write } from "../src/tags/job";
import { readLibrary, type NotesKv } from "../src/tags/library";
import { changeLine, entryOf, filterTags, lineTags, linksTo, noteTags, notesWith, pieces, readName, reviewOf, rewrite, sortTags, tagRows, type Change } from "../src/tags/model";
import { nearlySame, slip } from "../src/tags/nearly";

const to = (from: string, name: string, under = false): Change => ({ kind: "rename", from, to: name, under });
const off = (from: string): Change => ({ kind: "remove", from });
const line = (text: string, change: Change, keep = true) => { const r = changeLine(text, change, keep); return r ? r.after : text; };
const note = (id: string, text: string, updatedAt = 1): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt });
const lib = (...texts: string[]) => new Map(texts.map((t, i) => [`n_${i}`, entryOf(note(`n_${i}`, t, i + 1))]));

describe("what is a tag", () => {
  it("reads what Notes reads", () => {
    for (const text of ["# Title\n\n#plan and (#work/q3), #Done.", "a#b &#39; #1 #x_y #trail- #trail/", "- [ ] Buy milk #shop #home", "| #a | b |", "**#bold** #tag", "#first", ""]) {
      expect([...noteTags(text).keys()]).toEqual(extractTags(text));
    }
  });
  it("leaves out code, links, addresses and paths", () => {
    const text = ["`#no` ``a #no b``", "[see #no](https://x.com/a#no)", "[top](#no)", "[[Plan #no]] and [[a|#no]]", "![#no](pic.png)", "https://x.com/?q=(#no) x.com/a?#no", "```", "#no", "```", "~~~js", "#no", "~~~", "#yes"].join("\n");
    expect([...noteTags(text).keys()]).toEqual(["yes"]);
  });
  it("reads a tag in any letters whole", () => {
    expect(extractTags("#café #घर")).toEqual(["café", "घर"]);
    expect(lineTags("#café #über é#x").map((s) => s.tag)).toEqual(["café", "über"]);
    expect(rewrite("#café #caf", to("caf", "coffee"))?.text).toBe("#café #coffee");
  });
  it("keeps every way a tag is written", () => {
    expect([...(noteTags("#Meeting #meeting\n#meeting").get("meeting") ?? [])]).toEqual([["Meeting", 1], ["meeting", 2]]);
  });
});

describe("renaming", () => {
  it("changes the whole tag and nothing that only starts like it", () => {
expect(line("#proj #project-x #proj-x x#proj", to("proj", "client"))).toBe("#client #project-x #proj-x x#proj");
    expect(line("(#proj), #proj.", to("proj", "client"))).toBe("(#client).");
  });
  it("leaves code and links as they are, on the same line and in a block", () => {
    const text = "Fix `#proj` in [the #proj page](https://a.b/#proj) and [[Plan #proj]] #proj\r\n```\r\n#proj\r\n```\r\nend #Proj\r\n";
    expect(rewrite(text, to("proj", "project"))?.text).toBe("Fix `#proj` in [the #proj page](https://a.b/#proj) and [[Plan #proj]] #project\r\n```\r\n#proj\r\n```\r\nend #project\r\n");
  });
  it("into a tag that is on the line already: it stands there once", () => {
    expect(line("Lunch #meetings #meeting", to("meetings", "meeting"))).toBe("Lunch #meeting");
    expect(line("Lunch #meeting #meetings", to("meetings", "meeting"))).toBe("Lunch #meeting");
    expect(line("#a, #b, #c", to("b", "a"))).toBe("#a, #c");
    expect(line("#proj #Proj", to("proj", "project"))).toBe("#project");
    expect(line("Ask #proj about #project", to("proj", "project"))).toBe("Ask project about #project");
  });
  it("does not tidy a line that had the tag twice before and does not change", () => {
    expect(rewrite("#project #project\n#proj", to("proj", "project"))?.text).toBe("#project #project\n#project");
  });
  it("the tags under it go along when asked, and one moved under itself is not moved twice", () => {
    expect(line("#work #work/q3 #workshop", to("work", "job"))).toBe("#job #work/q3 #workshop");
    expect(line("#work #work/q3 #workshop", to("work", "job", true))).toBe("#job #job/q3 #workshop");
    expect(line("#work #work/q3 #work/old", to("work", "work/old", true))).toBe("#work/old/q3 #work/old");
  });
  it("only the capitals", () => {
    expect(rewrite("#Meeting\n#meeting", to("meeting", "meeting"))?.lines).toHaveLength(1);
    expect(rewrite("#meeting", to("meeting", "meeting"))).toBeNull();
  });
  it("marks the tag before and after, also when names differ in length", () => {
    const r = changeLine("a #x b #x/ c", to("x", "longer"), false);
    expect(r?.was.map(([a, b]) => r.before.slice(a, b))).toEqual(["#x", "#x"]);
    expect(r?.now.map(([a, b]) => r.after?.slice(a, b))).toEqual(["#longer"]);
  });
});

describe("taking off", () => {
  it.each([
    ["- [ ] Buy milk #shop", "- [ ] Buy milk"],
    ["- [ ] #shop Buy milk", "- [ ] Buy milk"],
    ["#shop Buy milk", "Buy milk"],
    ["Buy milk #shop #home", "Buy milk #home"],
    ["Buy milk (#shop)", "Buy milk"],
    ["Tags: #home, #shop, #food", "Tags: #home, #food"],
    ["Tags: #shop, #food", "Tags: #food"],
    ["Tags: #home, #shop", "Tags: #home"],
    ["Bought it #shop.", "Bought it."],
    ["Call the #shop tomorrow", "Call the shop tomorrow"],
    ["  indented #shop", "  indented"],
    ["| milk | #shop | today |", "| milk | | today |"],
    ["Buy milk **#shop**", "Buy milk"],
    ["Buy ~~#shop~~", "Buy"],
    ["**#shop** #home", "#home"],
    ["Buy **milk #shop**", "Buy **milk**"],
  ])("%s", (before, after) => { expect(line(before, off("shop"))).toBe(after); });
  it("inside a sentence takes the word too when asked", () => { expect(line("Call the #shop tomorrow", off("shop"), false)).toBe("Call the tomorrow"); });
  it("a line that held only the tag goes, with one of the empty lines around it", () => {
    expect(rewrite("Plan\n\n#shop\n\nWords", off("shop"))?.text).toBe("Plan\n\nWords");
    expect(rewrite("Plan\n#shop", off("shop"))?.text).toBe("Plan");
    expect(rewrite("#shop\nPlan\n", off("shop"))?.text).toBe("Plan\n");
    expect(rewrite("- a\n- #shop\n- b", off("shop"))?.text).toBe("- a\n- b");
  });
});

describe("the review", () => {
  it("leaves a note out whose title others link to, and one that would be left empty", () => {
    const l = lib("Plan #proj\nwords", "See [[Plan #proj]]", "#proj", "Other\n#proj");
    const notes = [note("n_0", "Plan #proj\nwords", 1), note("n_2", "#proj", 3), note("n_3", "Other\n#proj", 4)];
    const items = reviewOf(notes, off("proj"), { linked: linksTo(l), most: 1000 });
    expect(items.map((i) => [i.id, !!i.caution, !!i.stuck])).toEqual([["n_3", false, false], ["n_2", false, true], ["n_0", true, false]]);
    expect(reviewOf(notes, to("proj", "a".repeat(20)), { most: 12 }).every((i) => i.stuck)).toBe(true);
  });
  it("shows a long line around its tag", () => {
    const words = `${"word ".repeat(200)}#proj ${"more ".repeat(200)}`, at = words.indexOf("#proj");
    const shown = pieces(words, [[at, at + 5]]);
    expect(shown.filter((p) => p.mark).map((p) => p.text)).toEqual(["#proj"]);
    expect(shown.map((p) => p.text).join("").length).toBeLessThan(260);
    expect(shown[0]?.text).toBe("…");
  });
});

describe("a new name", () => {
  it.each([["client work", "client-work"], ["café", "café"], ["अम्मा का घर", "अम्मा-का-घर"], ["##Q3", "Q3"], [" a/b- ", "a/b"]])("%s", (typed, name) => { expect(readName(typed)).toEqual({ name }); });
  it.each(["3d", "a.b", "घर?", "x".repeat(61)])("not %s", (typed) => { expect(readName(typed)).toHaveProperty("error"); });
  it("nothing typed is no mistake", () => { expect(readName(" # ")).toEqual({ error: "" }); });
});

describe("the list", () => {
  it("counts notes, not uses, and names a tag as it is written most", () => {
    const rows = tagRows(lib("#Q3 #q3", "#Q3\n#food", "#food", "#food"));
    expect(sortTags(rows, "count").map((r) => [r.name, r.count, r.last])).toEqual([["food", 3, 4], ["Q3", 2, 2]]);
    expect(sortTags(rows, "name").map((r) => r.tag)).toEqual(["food", "q3"]);
    expect(filterTags(rows, "#OO").map((r) => r.tag)).toEqual(["food"]);
    expect(notesWith(lib("#a", "#b", "#a"), "a").map((e) => e.id)).toEqual(["n_2", "n_0"]);
  });
});

describe("nearly the same", () => {
  const offers = (counts: Record<string, number>, kept: string[] = []) => {
    const l = lib(...Object.entries(counts).flatMap(([t, n]) => Array.from({ length: n }, () => `#${t}`)));
    return nearlySame(tagRows(l), l, new Set(kept)).map((p) => (p.from === p.to ? `=${p.to.name}` : `${p.from.name}>${p.to.name}`));
  };
  it("offers plurals, hyphens, slips and capitals, the one on more notes stays", () => {
    expect(offers({ meeting: 5, meetings: 2 })).toEqual(["meetings>meeting"]);
    expect(offers({ story: 1, stories: 3 })).toEqual(["story>stories"]);
    expect(offers({ "client-work": 3, client_work: 1 })).toEqual(["client_work>client-work"]);
    expect(offers({ todo: 3, "to-do": 1 })).toEqual(["to-do>todo"]);
    expect(offers({ "team/meetings": 1, "team/meeting": 2 })).toEqual(["team/meetings>team/meeting"]);
    expect(offers({ recipies: 1, recipes: 9 })).toEqual(["recipies>recipes"]);
    expect(offers({ markteing: 1, marketing: 4 })).toEqual(["markteing>marketing"]);
    expect(offers({ Food: 1, food: 4 })).toEqual(["=food"]);
  });
  it("never offers words that only look alike", () => {
    expect(offers({ art: 9, cart: 1 })).toEqual([]);
    expect(offers({ contact: 9, contract: 1, project: 9, protect: 1, "q3-plan": 8, "q4-plan": 1, new: 5, news: 1, "2025-trip": 9, "2026-trip": 1 })).toEqual([]);
    expect(offers({ house: 9, horse: 1, class: 4, clas: 1, physics: 3, physic: 1, bus: 3, bu: 1, a1b2c3: 1, a1b2c4: 9 })).toEqual([]);
    expect(offers({ planning: 4, planing: 4 })).toEqual([]);
    expect(offers({ review: 9, preview: 1, reviewer: 1 })).toEqual([]);
    expect(slip("design", "resign")).toBe(false);
  });
  it("does not offer a slip when one note has both", () => {
    const l = lib("#kitchen #kitchin", "#kitchen", "#kitchen", "#kitchen");
    expect(nearlySame(tagRows(l), l)).toEqual([]);
  });
  it("remembers the ones to keep", () => {
    expect(offers({ meeting: 5, meetings: 2 }, ["meeting|meetings"])).toEqual([]);
    expect(offers({ Food: 1, food: 4 }, ["case|food"])).toEqual([]);
  });
  it("stays quick with 3,000 tags", () => {
    const l = lib(...Array.from({ length: 3000 }, (_, i) => `#topic${String.fromCharCode(97 + (i % 26), 97 + ((i / 26) % 26 | 0), 97 + ((i / 676) % 26 | 0))}word`));
    const t = performance.now();
    nearlySame(tagRows(l), l);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe("reading the whole library", () => {
  const kvOf = (all: Record<string, unknown>): NotesKv & { asked: number } => ({
    asked: 0,
    list: async () => Object.keys(all),
    async getMany<T>(keys: string[]) { this.asked += keys.length; return Object.fromEntries(keys.flatMap((k) => (all[k] ? [[k, all[k]]] : []))) as Record<string, T>; },
    get: async () => undefined,
  });
  it("goes past the newest 200, leaves Trash and broken values out, and says how far it is", async () => {
    const all = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`note:n_${i}`, note(`n_${i}`, `Note ${i} #t${i % 3 ? "a" : "b"}`)]));
    const kv = kvOf({ ...all, "note:n_x": { ...note("n_x", "#gone"), trashedAt: 5 }, "note:n_y": "broken" });
    const seen: number[] = [];
    const got = await readLibrary(kv, "ws", (d) => seen.push(d));
    expect(got.size).toBe(1000);
    expect(tagRows(got).map((r) => r.tag).sort()).toEqual(["ta", "tb"]);
    expect(seen[0]).toBe(0);
    expect(seen.at(-1)).toBe(1002);
  });
  it("stops when it is told to", async () => {
    const kv = kvOf(Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`note:n_${i}`, note(`n_${i}`, "#a")])));
    await readLibrary(kv, "ws", undefined, () => kv.asked >= 180);
    expect(kv.asked).toBeLessThan(400);
  });
});

describe("the writes", () => {
  const rig = (texts: Record<string, string>, extra: Partial<JobDeps> = {}) => {
    const db = new Map(Object.entries(texts).map(([id, t]) => [id, note(id, t, 1)]));
    const deps: JobDeps = {
      get: async (id) => { const n = db.get(id); if (!n) throw new Error(`No note with id ${id}`); return n; },
      update: async (id, text, at) => { const n = db.get(id); if (!n || n.updatedAt !== at) throw new Error(CHANGED_SINCE); const next = { ...n, text, updatedAt: at + 1 }; db.set(id, next); return next; },
      here: () => true, typing: () => false, wrote: () => {}, explain: (e) => String((e as Error).message), ...extra,
    };
    return { db, deps };
  };
  const writes: Write[] = ["a", "b", "c", "d", "e"].map((id) => ({ id, title: id.toUpperCase(), before: `#x ${id}`, after: `#y ${id}` }));
  const all = Object.fromEntries(writes.map((w) => [w.id, w.before]));
  const never = () => false;

  it("writes what it was shown and names what moved since", async () => {
    const { db, deps } = rig({ ...all, b: "#x b, and more" }, { typing: (w) => w.id === "c" });
    db.delete("d");
    const end = await runWrites(writes, deps, () => {}, never);
    expect(end.written.map((w) => w.id)).toEqual(["a", "e"]);
    expect(end.left.map((l) => [l.title, l.why])).toEqual([["B", "changed"], ["C", "open"], ["D", "gone"]]);
    expect(db.get("b")?.text).toBe("#x b, and more");
  });
  it("a note written between the read and the write keeps the other's words", async () => {
    const { db, deps } = rig(all);
    const get = deps.get;
    deps.get = async (id) => { const n = await get(id); if (id === "a" && n.updatedAt === 1) db.set("a", { ...n, text: "#x a, theirs", updatedAt: 7 }); return n; };
    const end = await runWrites(writes, deps, () => {}, never);
    expect(db.get("a")?.text).toBe("#x a, theirs");
    expect(end.left).toEqual([{ title: "A", why: "changed" }]);
  });
  it("typed in while it was being written: the note is not counted as changed, since its next save has the old tag", async () => {
    const { deps } = rig(all, { wrote: (n) => n.id !== "b" });
    const end = await runWrites(writes, deps, () => {}, never);
    expect(end.written.map((w) => w.id)).toEqual(["a", "c", "d", "e"]);
    expect(end.left).toEqual([{ title: "B", why: "open" }]);
  });
  it("only pinned in between: it is still written", async () => {
    const { db, deps } = rig(all);
    const get = deps.get;
    let once = true;
    deps.get = async (id) => { const n = await get(id); if (once) { once = false; db.set(id, { ...n, pinned: true, updatedAt: 7 }); } return n; };
    expect((await runWrites(writes, deps, () => {}, never)).written).toHaveLength(5);
  });
  it("stops when told, and says how many it did not come to", async () => {
    const { deps } = rig(all);
    let done = 0;
    const end = await runWrites(writes, deps, (n) => { done = n; }, () => done >= 2);
    expect([end.ended, end.written.length, end.skipped]).toEqual(["stopped", 2, 3]);
  });
  it("stops when the workspace changes under it", async () => {
    const { db, deps } = rig(all);
    let n = 0;
    deps.here = () => n < 2;
    const update = deps.update;
    deps.update = async (...a) => { n++; return update(...a); };
    const end = await runWrites(writes, deps, () => {}, never);
    expect([end.ended, end.written.length, end.skipped]).toEqual(["workspace", 2, 3]);
    expect(db.get("c")?.text).toBe("#x c");
  });
  it("gives up after three that could not be saved, and counts one whose answer was lost as written", async () => {
    const { deps } = rig(all, { update: async () => { throw new Error("disk full"); } });
    const end = await runWrites(writes, deps, () => {}, never);
    expect([end.ended, end.left.length, end.skipped]).toEqual(["failing", 3, 2]);
    const lost = rig(all), update = lost.deps.update;
    lost.deps.update = async (...a) => { await update(...a); throw new Error("no answer"); };
    expect((await runWrites(writes, lost.deps, () => {}, never)).written).toHaveLength(5);
  });
});
