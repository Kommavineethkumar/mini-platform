// Pick several notes (Labs): the rules with no view: tags in a note's own words, joining, file names, and one job over many notes.
import { describe, expect, it, vi } from "vitest";
import { zip } from "@mini/deck/zip";
import { CHANGED_SINCE, MAX_TEXT, extractTags, titleOf } from "../src/core";
import { noteFiles, zipName } from "../src/picknotes/files";
import { leftWords, resultWords, runJoin, runPins, runTags, runTrash, undoJob, type Item, type JobSteps, type JobWatch } from "../src/picknotes/job";
import { joinNotes, linkedFrom, moveTo, orderNotes, splitTitle, suggestTitle } from "../src/picknotes/join";
import { changeTags, changesTags, cleanTag, heldTags, putTagOn, takeTagOff } from "../src/picknotes/tags";

const text = (r: { text: string } | { why: string }) => { if ("why" in r) throw new Error(r.why); return r.text; };
const on = (t: string, tag: string) => text(putTagOn(t, tag));
const off = (t: string, tag: string) => text(takeTagOff(t, tag));

describe("tags in the words", () => {
  it("puts a tag on its own line at the end, or beside the tags already there, and takes exactly that back", () => {
    for (const before of ["Paint the shed", "Paint the shed\n", "Paint the shed\r\nTwo coats\r\n", "# Shed\n\n- [ ] Paint\n\n\n", "Shed\n\n#home", "Shed\n\n#home #garden\n"]) {
      const after = on(before, "spring");
      expect(extractTags(after)).toEqual([...extractTags(before), "spring"]);
      expect(off(after, "spring")).toBe(before);
      expect(titleOf(after)).toBe(titleOf(before));
    }
    expect(on("Shed\n\n#home\n", "spring")).toBe("Shed\n\n#home #spring\n");
    expect(on("Paint\r\ncoats\r\n", "spring")).toBe("Paint\r\ncoats\r\n\r\n#spring\r\n");
    expect(on("Shed #Home", "home")).toBe("Shed #Home");
  });
  it("takes a label off with its space, and leaves the word of a sentence", () => {
    expect(off("Call the plumber #home", "home")).toBe("Call the plumber");
    expect(off("Call #home #urgent", "home")).toBe("Call #urgent");
    expect(off("Ask #maria about the tiles", "maria")).toBe("Ask maria about the tiles");
    expect(off("See #maria.", "maria")).toBe("See maria.");
    expect(off("- #home\n- milk #home", "home")).toBe("- home\n- milk");
    expect(off("# Trip #travel\n\nBags", "travel")).toBe("# Trip\n\nBags");
    expect(off("A\n\n#a #b #c\n\nB", "b")).toBe("A\n\n#a #c\n\nB");
    expect(off("A\n\n#b\n\nB", "b")).toBe("A\n\nB");
  });
  it("touches only the whole tag, in any capitals, and never code or part of another tag", () => {
    const code = "Colours\n\n```css\n#plan { color: red }\n```\n\n`#plan` is code. #plan/q3 stays. #Plan";
    expect(off(code, "plan")).toBe(code.replace(" #Plan", ""));
    expect(off("nothing here", "plan")).toBe("nothing here");
  });
  it("leaves the title in a link and an address as they are written", () => {
    const text = "See [[Trip #plan]], [the page](https://a.b/?q=#plan) and https://a.b/?q=#plan now #plan";
    expect(off(text, "plan")).toBe(text.replace(/ #plan$/, ""));
    expect(off("See [[Trip #plan]]", "plan")).toBe("See [[Trip #plan]]");
  });
  it("says why when a tag has no place", () => {
    expect(takeTagOff("#home", "home")).toEqual({ why: "That tag is all this note says, so it stays." });
    expect(putTagOn("Notes\n```\nopen", "home")).toHaveProperty("why");
    expect(putTagOn("x".repeat(MAX_TEXT), "home")).toHaveProperty("why");
  });
  it("reads what is typed as Notes reads a tag, and refuses what it would not", () => {
    expect(["#Kitchen", " summer menu ", "work/Q3", "a-", "Küche", "अम्मा का घर"].map(cleanTag)).toEqual(["kitchen", "summer-menu", "work/q3", "a", "küche", "अम्मा-का-घर"]);
    expect(["", "#", "2026", "a!b", "x".repeat(81)].map(cleanTag)).toEqual(["", "", "", "", ""]);
  });
  it("adds and takes off together, and counts who has what", () => {
    const change = { add: ["spring"], off: ["old"] };
    expect(text(changeTags("Shed #old", change))).toBe("Shed\n\n#spring");
    expect(changesTags("Shed #spring", change)).toBe(false);
    expect([...heldTags(["a #x", "b #x #y"])]).toEqual([["x", 2], ["y", 1]]);
  });
});

describe("joining", () => {
  it("makes each title a heading and sets its own headings under it", () => {
    expect(joinNotes([{ text: "# Lisbon\n\n## Food\nPastries\n\n# Trains\nAt nine" }, { text: "Bags\nTwo small ones\n" }], " Trip  notes ")).toBe(
      "# Trip notes\n\n## Lisbon\n\n#### Food\nPastries\n\n### Trains\nAt nine\n\n## Bags\n\nTwo small ones\n");
  });
  it("loses no words: a first line that is a to-do, a quote or too long for a title stays", () => {
    expect(splitTitle("- [ ] Milk\n- [ ] Bread").body).toBe("- [ ] Milk\n- [ ] Bread");
    expect(splitTitle("> A quote\nand mine").body).toContain("> A quote");
    const long = "word ".repeat(40).trim();
    expect(splitTitle(long).body).toBe(long);
    expect(splitTitle("![Beach](Pictures/a.png)")).toEqual({ title: "Beach", body: "![Beach](Pictures/a.png)" });
    expect(splitTitle("  \n")).toEqual({ title: "Untitled", body: "" });
  });
  it("a note that begins with a table or a block of code keeps all of it", () => {
    const table = "| Room | Cost |\n|---|---|\n| Hall | 40 |", code = "```sh\n# start\nnpm test\n```";
    expect(splitTitle(table).body).toBe(table);
    expect(splitTitle(code).body).toBe(code);
    expect(joinNotes([{ text: code }, { text: "Next" }], "")).toContain(`\n\n${code}\n\n## Next`);
  });
  it("closes a block of code left open, and leaves what is in one alone", () => {
    const joined = joinNotes([{ text: "Script\n```sh\n# not a heading" }, { text: "Next" }], "");
    expect(joined).toBe("## Script\n\n```sh\n# not a heading\n```\n\n## Next\n");
  });
  it("offers a title, orders and moves", () => {
    const notes = [{ id: "n_2", text: "Beta", createdAt: 2 }, { id: "n_10", text: "alpha 10", createdAt: 3 }, { id: "n_9", text: "Alpha 9", createdAt: 1 }];
    expect(suggestTitle(notes)).toBe("Beta and 2 more");
    expect(orderNotes(notes, "oldest").map((n) => n.id)).toEqual(["n_9", "n_2", "n_10"]);
    expect(orderNotes(notes, "title").map((n) => n.id)).toEqual(["n_9", "n_10", "n_2"]);
    expect(moveTo(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveTo(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(linkedFrom(notes.slice(0, 1), [...notes, { id: "n_5", text: "see [[beta]]" }])).toBe(1);
  });
});

describe("files", () => {
  it("gives two notes of one title two names, and one zip that opens", () => {
    const at = { createdAt: 1, updatedAt: 2 };
    const files = noteFiles([{ text: "Plan\none", ...at }, { text: "plan\ntwo", ...at }, { text: "計画/夏", ...at }]);
    expect(files.map((f) => f.fileName)).toEqual(["Plan.md", "plan 2.md", "計画夏.md"]);
    expect(new TextDecoder().decode(zip(files.map((f) => [f.fileName, f.text])))).toContain("計画夏.md");
    expect(zipName(new Date(2026, 0, 5))).toBe("Notes 2026-01-05.zip");
  });
});

// ---------------------------------------------------------------- jobs

type Row = { id: string; text: string; pinned: boolean; updatedAt: number; trashedAt?: number };
const library = (texts: string[]) => {
  const db = new Map<string, Row>(texts.map((t, i) => [`n_${i + 1}`, { id: `n_${i + 1}`, text: t, pinned: false, updatedAt: 10 + i }]));
  let clock = 100;
  const live = (id: string) => { const n = db.get(id); if (!n) throw new Error(`No note with id ${id}`); if (n.trashedAt) throw new Error("That note is in Trash. Restore it to change it."); return n; };
  const guard = (n: Row, at: number) => { if (n.updatedAt !== at) throw new Error(CHANGED_SINCE); };
  const steps: JobSteps = {
    read: async (id) => ({ ...live(id) }),
    write: vi.fn(async (id, words, at) => { const n = live(id); guard(n, at); n.text = words; n.updatedAt = clock++; return { ...n }; }),
    pin: vi.fn(async (id, pinned, spots) => { const n = live(id); n.pinned = pinned; n.updatedAt = clock++; return spots ?? "spots"; }),
    trash: async (id, at) => { const n = live(id); guard(n, at); n.trashedAt = clock++; return n.trashedAt; },
    restore: async (id, at) => { const n = db.get(id); if (n?.trashedAt !== at) throw new Error("This note changed in Trash after that action."); delete n.trashedAt; },
    create: async (words) => { const n = { id: "n_new", text: words, pinned: false, updatedAt: clock++ }; db.set(n.id, n); return { ...n }; },
  };
  const items = (): Item[] => [...db.values()].map((n) => ({ id: n.id, title: titleOf(n.text), text: n.text, updatedAt: n.updatedAt }));
  const row = (id: string) => { const n = db.get(id); if (!n) throw new Error(`no ${id}`); return n; };
  return { db, row, steps, items, texts: () => [...db.values()].filter((n) => !n.trashedAt).map((n) => n.text) };
};
const watch = (over: Partial<JobWatch> = {}): JobWatch => ({ go: () => true, progress: () => {}, words: (e) => String((e as Error).message), ...over });
const TAG = { add: ["spring"], off: [] };

describe("one job over many notes", () => {
  it("tags what each note says now, keeps a change made meanwhile, and takes it all back", async () => {
    const lib = library(["Shed", "Bulbs", "Hose"]), items = lib.items();
    lib.row("n_2").text = "Bulbs\nFifty tulips"; lib.row("n_2").updatedAt = 50;
    const job = await runTags(items, TAG, lib.steps, watch());
    expect(resultWords(job)).toBe("Added #spring to 3 notes.");
    expect(lib.row("n_2").text).toBe("Bulbs\nFifty tulips\n\n#spring");
    const back = await undoJob(job, lib.steps, watch());
    expect(resultWords(back)).toBe("Put back 3 notes.");
    expect(lib.texts()).toEqual(["Shed", "Bulbs\nFifty tulips", "Hose"]);
  });
  it("leaves a note that keeps changing, one that is gone and one in Trash, each with why, and does the rest", async () => {
    const lib = library(["Shed", "Bulbs", "Hose", "Rake"]), items = lib.items();
    lib.db.delete("n_1"); lib.row("n_2").trashedAt = 1;
    const read = lib.steps.read;
    lib.steps.read = async (id) => { const n = await read(id); if (id === "n_3") lib.row(id).updatedAt++; return n; };
    const job = await runTags(items, TAG, lib.steps, watch());
    expect(job.left.map((l) => l.why)).toEqual(["It is not in your notes any more.", "It is in Trash.", "It changed after you picked it, so it was left alone."]);
    expect(resultWords(job)).toBe("Added #spring to 1 of 4 notes.");
    expect(leftWords(job)).toBe("3 notes left as they are");
  });
  it("does not move a note to Trash that changed after it was picked", async () => {
    const lib = library(["Shed", "Bulbs"]), items = lib.items();
    lib.row("n_1").updatedAt = 99;
    const job = await runTrash(items, lib.steps, watch());
    expect(resultWords(job)).toBe("Moved 1 of 2 notes to Trash.");
    expect(lib.texts()).toEqual(["Shed"]);
    expect(resultWords(await undoJob(job, lib.steps, watch()))).toBe("Put back 1 note.");
    expect(lib.texts()).toHaveLength(2);
  });
  it("stops between two notes, says so, and Undo takes back what was done", async () => {
    const lib = library(["a", "b", "c", "d"]);
    let asked = 0;
    const seen: number[] = [];
    const job = await runPins(lib.items(), true, lib.steps, watch({ go: () => ++asked <= 2, progress: (n) => seen.push(n) }));
    expect(resultWords(job)).toBe("Pinned 2 of 4 notes. Stopped before the rest.");
    expect(seen).toEqual([0, 1]);
    await undoJob(job, lib.steps, watch());
    expect([...lib.db.values()].some((n) => n.pinned)).toBe(false);
  });
  it("puts what was kept with a pin back when unpinning is undone", async () => {
    const lib = library(["a"]);
    await undoJob(await runPins(lib.items(), false, lib.steps, watch()), lib.steps, watch());
    expect(lib.steps.pin).toHaveBeenLastCalledWith("n_1", true, "spots");
  });
  it("undo leaves a note someone wrote in since", async () => {
    const lib = library(["Shed", "Bulbs"]), job = await runTags(lib.items(), TAG, lib.steps, watch());
    lib.row("n_1").text += "\nmore"; lib.row("n_1").updatedAt = 500;
    const back = await undoJob(job, lib.steps, watch());
    expect(back.left).toEqual([{ id: "n_1", title: "Shed", why: "It was changed after this, so it was left as it is now." }]);
    expect(resultWords(back)).toBe("Put back 1 of 2 notes.");
    expect(lib.row("n_1").text).toBe("Shed\n\n#spring\nmore");
  });
});

describe("joining as a job", () => {
  const make = (texts: readonly string[]) => ({ title: "All", text: joinNotes(texts.map((t) => ({ text: t })), "All") });
  it("makes the note first and moves the old ones after; Undo brings them back before the new one goes", async () => {
    const lib = library(["Shed\nPaint", "Bulbs"]), job = await runJoin(lib.items(), make, true, lib.steps, watch());
    expect(resultWords(job)).toBe("Joined 2 notes into “All”. The 2 notes are in Trash.");
    expect(lib.texts()).toEqual(["# All\n\n## Shed\n\nPaint\n\n## Bulbs\n"]);
    const back = await undoJob(job, lib.steps, watch());
    expect(resultWords(back)).toBe("The joined note is in Trash. Put back 2 notes.");
    expect(lib.texts()).toEqual(["Shed\nPaint", "Bulbs"]);
  });
  it("keeps the notes unless told otherwise", async () => {
    const lib = library(["Shed", "Bulbs"]), job = await runJoin(lib.items(), make, false, lib.steps, watch());
    expect(resultWords(job)).toBe("Joined 2 notes into “All”.");
    expect(lib.texts()).toHaveLength(3);
    expect(resultWords(await undoJob(job, lib.steps, watch()))).toBe("The joined note is in Trash.");
  });
  it("makes nothing when a note no longer says what the preview showed", async () => {
    const lib = library(["Shed", "Bulbs"]), items = lib.items();
    lib.row("n_2").text = "Bulbs, fifty";
    const job = await runJoin(items, make, true, lib.steps, watch());
    expect(resultWords(job)).toBe("Nothing was joined.");
    expect(job.left).toHaveLength(1);
    expect(lib.texts()).toEqual(["Shed", "Bulbs, fifty"]);
  });
  it("keeps the joined note when one of the old ones cannot come back", async () => {
    const lib = library(["Shed", "Bulbs"]), job = await runJoin(lib.items(), make, true, lib.steps, watch());
    lib.db.delete("n_1");
    const back = await undoJob(job, lib.steps, watch());
    expect(resultWords(back)).toBe("Put back 1 of 2 notes.");
    expect(lib.db.get("n_new")?.trashedAt).toBeUndefined();
  });
});

it("a picked note's file says nothing of where a PDF it quotes is on this computer", () => {
  const [file] = noteFiles([{ text: "T\n\n> a\n\n> — Source: Tides · private/tides.pdf, page 2 · via Reader", createdAt: 1, updatedAt: 1 }]);
  expect(file?.text).toContain("> — Source: Tides · page 2 · via Reader"); expect(file?.text).not.toContain("private");
});
