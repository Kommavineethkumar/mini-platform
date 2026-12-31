// Find a file (Labs): the phrases it understands, the words it leaves, which files fit, and the look through a folder.
import { describe, expect, it } from "vitest";
import { dateOrder, firstDayOf, unitSpan, type Clock } from "../src/finder/dates";
import { createLook, isParts, LIMITS, lookedWords, type LookIo } from "../src/finder/look";
import { arrange, fitsFilters, kindOf, kindWords, starters, whenOf, type FileFact } from "../src/finder/model";
import { queryOf } from "../src/finder/kept";
import { textOf, type Inside } from "../src/finder/inside";
import { understand, without } from "../src/finder/phrases";
import { MAX_KEPT, addKept, readKept, sameSearch, summaryOf, type Kept } from "../src/finder/kept";
import { bitsOf, fold, lineWith, nameBits, spansOf } from "../src/finder/words";

// Wednesday 16 December 2026, 15:00, where weeks start on Monday and the day comes first.
const NOW = new Date(2026, 11, 16, 15).getTime();
const GB: Clock = { now: NOW, firstDay: 1, locale: "en-GB" }, US: Clock = { now: NOW, firstDay: 7, locale: "en-US" };
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();
const read = (text: string, clock = GB) => { const p = understand(text, clock); return { words: p.words.map((w) => w.text), kinds: p.kinds, when: p.when?.label, size: p.size?.label }; };
const span = (text: string, clock = GB) => { const w = understand(text, clock).when; return w && [w.from, w.to]; };

describe("phrases", () => {
  it.each([
    ["pdf from last week", { words: [], kinds: [".pdf"], when: "Last week", size: undefined }],
    ["pictures over 5 MB", { words: [], kinds: ["picture"], when: undefined, size: "Over 5 MB" }],
    ["spreadsheet invoice march", { words: ["invoice"], kinds: ["sheet"], when: "March", size: undefined }],
    ["it was a spreadsheet, a few weeks ago, something with invoice", { words: ["invoice"], kinds: ["sheet"], when: "A few weeks ago", size: undefined }],
    ["Word document about the lease", { words: ["lease"], kinds: [".docx"], when: undefined, size: undefined }],
    ["photos and videos from 2025", { words: [], kinds: ["picture", "video"], when: "2025", size: undefined }],
    [".psd files under 200kb", { words: [], kinds: [".psd"], when: undefined, size: "Under 200 KB" }],
    ["PDFs changed since monday", { words: [], kinds: [".pdf"], when: "Since Monday 14 Dec", size: undefined }],
    ["zip files between 1 and 5 mb", { words: [], kinds: ["zip"], when: undefined, size: "1 MB to 5 MB" }],
    ["quote >10mb", { words: ["quote"], kinds: [], when: undefined, size: "Over 10 MB" }],
  ])("%s", (text, wanted) => expect(read(text)).toEqual(wanted));

  it("leaves what is not certain as words", () => {
    // A door code, a year in a name, "word" and "sheet" alone, an amount with no "over", a name that is also a month's short form.
    expect(read("door code")).toEqual({ words: ["door", "code"], kinds: [], when: undefined, size: undefined });
    expect(read("budget 2025").words).toEqual(["budget", "2025"]);
    expect(read("cheat sheet word").words).toEqual(["cheat", "sheet", "word"]);
    expect(read("jan contract")).toMatchObject({ words: ["jan", "contract"], when: undefined });
    expect(read("5 mb plan").words).toEqual(["5", "mb", "plan"]);
    expect(read("last minute changes").words).toEqual(["last", "minute", "changes"]);
    expect(read("over the moon").words).toEqual(["over", "moon"]);
    expect(read("not pdf").kinds).toEqual([]);
  });

  it("takes words in quotes as they are", () => {
    expect(read("\"last week\" pdf")).toEqual({ words: ["last week"], kinds: [".pdf"], when: undefined, size: undefined });
    expect(read("“pictures” of “the sea”").words).toEqual(["pictures", "the sea"]);
    expect(read("\"march").words).toEqual(["march"]);
  });

  it("looks for small words when there is nothing else", () => {
    expect(read("the").words).toEqual(["the"]);
    expect(read("the pdf").words).toEqual([]);
    expect(read("").words).toEqual([]);
    expect(read("   ,, ").words).toEqual([]);
  });

  it("knows weeks as the person's country has them", () => {
    expect(span("this week")).toEqual([day(2026, 12, 14), day(2026, 12, 21)]);
    expect(span("this week", US)).toEqual([day(2026, 12, 13), day(2026, 12, 20)]);
    expect(span("last week", US)).toEqual([day(2026, 12, 6), day(2026, 12, 13)]);
    // On the first day of the week itself, that day begins it.
    expect(unitSpan("week", 0, { ...US, now: day(2026, 12, 13) }).from).toBe(day(2026, 12, 13));
  });

  it("reads a written date the way the person's country writes it", () => {
    expect(span("3/4/2026")).toEqual([day(2026, 4, 3), day(2026, 4, 4)]);
    expect(span("3/4/2026", US)).toEqual([day(2026, 3, 4), day(2026, 3, 5)]);
    // Only one way is a day at all.
    expect(span("25/11/2026", US)).toEqual([day(2026, 11, 25), day(2026, 11, 26)]);
    expect(span("2026-03-04", US)).toEqual([day(2026, 3, 4), day(2026, 3, 5)]);
    expect(span("before 3 march")).toEqual([undefined, day(2026, 3, 3)]);
    expect(span("after march 3rd 2025")).toEqual([day(2025, 3, 4), undefined]);
    expect(span("31/2/2026")).toBeUndefined();
    expect(span("99/99/2026")).toBeUndefined();
  });

  it("means the last month of that name that has been", () => {
    expect(span("in march")).toEqual([day(2026, 3, 1), day(2026, 4, 1)]);
    expect(span("from march", { ...GB, now: day(2026, 2, 10) })).toEqual([day(2025, 3, 1), day(2025, 4, 1)]);
    expect(span("last december")).toEqual([day(2025, 12, 1), day(2026, 1, 1)]);
    expect(span("march 2024")).toEqual([day(2024, 3, 1), day(2024, 4, 1)]);
    expect(span("from november to january", { ...GB, now: day(2026, 2, 10) })).toEqual([day(2025, 11, 1), day(2026, 2, 1)]);
    expect(span("between march and may")).toEqual([day(2026, 3, 1), day(2026, 6, 1)]);
    expect(span("between march and may", { ...GB, now: day(2026, 4, 10) })).toEqual([day(2025, 3, 1), day(2025, 6, 1)]);
    // A year said once, at the end, is for both.
    expect(span("from march to may 2025")).toEqual([day(2025, 3, 1), day(2025, 6, 1)]);
    expect(span("photos between 3 march and 5 may 2023")).toEqual([day(2023, 3, 3), day(2023, 5, 6)]);
    expect(span("from november to january 2025")).toEqual([day(2024, 11, 1), day(2025, 2, 1)]);
    expect(span("from november to january")).toEqual([day(2025, 11, 1), day(2026, 2, 1)]);
    expect(span("from march 2025 to may")).toEqual([day(2025, 3, 1), day(2026, 6, 1)]);
    expect(span("from 5/3/26 to 1/2/26")).toEqual([day(2026, 2, 1), day(2026, 3, 6)]);
  });

  it("counts back", () => {
    expect(span("last 3 days")).toEqual([day(2026, 12, 13), undefined]);
    expect(span("yesterday")).toEqual([day(2026, 12, 15), day(2026, 12, 16)]);
    expect(span("2 days ago")).toEqual([day(2026, 12, 14), day(2026, 12, 15)]);
    expect(span("a few weeks ago")).toEqual([day(2026, 11, 4), day(2026, 12, 3)]);
    expect(span("three weeks ago")).toEqual([day(2026, 11, 21), day(2026, 11, 30)]);
    expect(span("a year ago")).toEqual([day(2025, 1, 1), day(2026, 1, 1)]);
    // A month back from the 31st is the last day of the shorter month.
    expect(span("last 1 months", { ...GB, now: day(2026, 3, 31) })).toEqual([day(2026, 2, 28), undefined]);
  });

  it("knows months and days in the person's own language too", () => {
    const de: Clock = { ...GB, locale: "de-DE" }, ru: Clock = { ...GB, locale: "ru-RU" };
    expect(span("Rechnung gestern", de)).toEqual([day(2026, 12, 15), day(2026, 12, 16)]);
    expect(read("rechnung märz", de)).toMatchObject({ words: ["rechnung"], when: "März" });
    expect(span("3.4.2026", de)).toEqual([day(2026, 4, 3), day(2026, 4, 4)]);
    expect(span("3 марта", ru)).toEqual([day(2026, 3, 3), day(2026, 3, 4)]);
    expect(read("last week", { ...GB, locale: "not a locale" }).when).toBe("Last week");
  });

  it("takes back what it understood, and leaves a text that still reads", () => {
    const text = "pdf from last week invoice", p = understand(text, GB);
    expect(without(text, p, "when")).toBe("pdf invoice");
    expect(without(text, p, "kind")).toBe("from last week invoice");
    const two = "pictures and videos of the sea";
    expect(without(two, understand(two, GB), "kind")).toBe("of the sea");
    expect(without(text, p, "size")).toBe(text);
  });

  it("never throws or hangs on odd input", () => {
    for (const text of ["\"", "\"\"", "> mb", "between and", "from to", "last", "a few", "constructor toString __proto__", "🙂🙂 pdf", "\u0000", "0/0/0000", "-".repeat(5000), "march ".repeat(500), "ß İstanbul"]) expect(() => understand(text, GB)).not.toThrow();
    expect(read("constructor").words).toEqual(["constructor"]);
  });
});

describe("words", () => {
  it("does not mind capitals or accents, however the accents are kept", () => {
    expect(bitsOf("Café menu.pdf", [fold("CAFE")])).toEqual([{ text: "Café", hit: true }, { text: " menu.pdf" }]);
    const mac = "Cafe\u0301 menu.pdf";
    expect(bitsOf(mac, ["cafe"])).toEqual([{ text: "Cafe\u0301", hit: true }, { text: " menu.pdf" }]);
    expect(spansOf("İstanbul trip", ["stan"])).toEqual([[1, 5]]);
    expect(bitsOf("फ़ोटो 請求書.pdf", ["請求書"]).find((b) => b.hit)?.text).toBe("請求書");
  });
  it("shows the part of a long name where the word is", () => {
    const text = (name: string, word: string) => nameBits(name, [word]).map((b) => b.text).join("");
    expect(text("A scan of the second page of the letter about the roof and the invoice for it.pdf", "invoice")).toBe("A scan of the se…the invoice for it.pdf");
    expect(text("Invoice 2041.pdf", "invoice")).toBe("Invoice 2041.pdf"); expect(text(`${"x".repeat(90)}.pdf`, "invoice")).toBe(`${"x".repeat(90)}.pdf`);
  });
  it("shows the line that holds most of the words, cut to fit", () => {
    const text = `First invoice\r\n${"x ".repeat(100)}the invoice for Marta is here ${"y ".repeat(200)}\nlast`;
    const line = lineWith(text, ["invoice", "marta"]);
    expect(line).toMatch(/^….*invoice for Marta/);
    expect(line.length).toBeLessThan(165);
    expect(lineWith("é\nCafé au lait\n", ["lait"])).toBe("Café au lait");
    expect(lineWith("nothing", ["invoice"])).toBe("");
  });
});

const at = (daysBack: number) => NOW - daysBack * 86_400_000;
const fact = (path: string, size = 1000, mtime = at(1)): FileFact => ({ path, name: path.split("/").at(-1) ?? path, size, mtime });

describe("which files fit", () => {
  it("sorts files into kinds people know", () => {
    expect(["a.PDF", "b.csv", "c.heic", "d.tar.gz", "e", ".gitignore", "f.rs", "g.key.pdf"].map(kindOf)).toEqual(["document", "sheet", "picture", "zip", "other", "other", "code", "document"]);
    expect(kindWords([])).toBe("Any kind"); expect(kindWords([".pdf", "sheet", "zip"])).toBe("PDF and 2 more");
  });
  it("a month finds files changed then, and files that say it", () => {
    const q = understand("invoice march", GB), filters = { kinds: q.kinds, when: q.when, size: q.size };
    expect(fitsFilters(fact("a.pdf", 1, day(2026, 3, 9)), filters)).toBe(true);
    expect(fitsFilters(fact("Invoice March.pdf"), filters)).toBe(true);
    expect(fitsFilters(fact("b.pdf"), filters)).toBe(false);
    // Said to be about the change, only the change counts.
    const told = understand("invoice changed in march", GB);
    expect(told.words.map((w) => w.text)).toEqual(["invoice"]);
    expect(fitsFilters(fact("Invoice March.pdf"), { kinds: [], when: told.when })).toBe(false);
  });
  it("a file with no known date is not said to be from any time", () => {
    const before = whenOf({ t: "before", date: "2026-01-01" }, GB);
    expect(fitsFilters(fact("a", 1, 0), { kinds: [], when: before })).toBe(false);
    expect(whenOf({ t: "before", date: "2026-02-31" }, GB)).toBeUndefined();
    expect(whenOf({ t: "between", from: "2026-03-09", to: "2026-03-01" }, GB)).toMatchObject({ from: day(2026, 3, 1), to: day(2026, 3, 10) });
  });
  it("groups by day, newest first, and has no groups in another order", () => {
    const hits = [fact("old", 5, at(40)), fact("monday", 9, day(2026, 12, 14)), fact("now", 1, NOW - 1000)].map((file) => ({ file }));
    expect(arrange(hits, "date", GB).map((r) => r.t === "head" ? r.label : r.hit.file.name)).toEqual(["Today", "now", "This week", "monday", "Earlier", "old"]);
    expect(arrange(hits, "size", GB).map((r) => r.t === "hit" && r.hit.file.name)).toEqual(["monday", "old", "now"]);
    expect(arrange([], "date", GB)).toEqual([]);
    expect(arrange(hits.slice(0, 1), "date", GB)).toEqual([{ t: "hit", hit: hits[0] }]);
  });
  it("starters come from what is there, and never show nothing or everything", () => {
    expect(starters([], GB)).toEqual([]);
    expect(starters([fact("a.txt")], GB)).toEqual([]);
    const files = [fact("a.csv", 10, at(1)), fact("b.csv", 10, at(300)), fact("c.png", 12 * 1024 * 1024, at(90)), fact("d.xlsx", 9, at(400))];
    expect(starters(files, GB).map((s) => [s.label, s.count])).toEqual([["Changed this week", 1], ["Spreadsheets this month", 1], ["Files over 10 MB", 1]]);
  });
});

describe("kept searches", () => {
  const kept = (name: string): Kept => ({ id: name, name, text: name, kinds: [], root: "" });
  it("keeps twenty and says when it is full", () => {
    let all: Kept[] = [];
    for (let i = 0; i < MAX_KEPT; i++) all = addKept(all, kept(`s${i}`)) ?? all;
    expect(all).toHaveLength(20);
    expect(addKept(all, kept("one more"))).toBeUndefined();
  });
  it("reads only what it can use", () => {
    expect(readKept(undefined)).toEqual([]); expect(readKept({ items: "x" })).toEqual([]);
    expect(readKept({ items: [null, { id: "a" }, { id: "b", name: "B", text: "pdf", root: "../..", kinds: ["nonsense", ".pdf"], when: { t: "between", from: 3 }, size: "huge" }] }))
      .toEqual([{ id: "b", name: "B", text: "pdf", root: "", kinds: [".pdf"] }]);
  });
  it("describes a search in words", () => {
    expect(summaryOf({ text: "invoice", kinds: ["sheet"], when: { t: "week" } }, GB)).toBe("“invoice”, spreadsheets, this week");
    expect(sameSearch({ text: " pdf ", kinds: [], root: "" }, { text: "pdf", kinds: [], root: "" })).toBe(true);
  });
});

/** A folder tree to look through: path to size, time and text. */
function disk(files: Record<string, { size?: number; mtime?: number; text?: string }>) {
  const calls = { list: 0, read: [] as string[] };
  const io: LookIo = {
    list: async (folder) => {
      calls.list++;
      const under = Object.keys(files).filter((p) => !folder || p.startsWith(`${folder}/`)), names = new Map<string, boolean>();
      if (folder && !under.length) throw Object.assign(new Error("gone"), { code: "not_found" });
      for (const p of under) { const rest = p.slice(folder ? folder.length + 1 : 0), slash = rest.indexOf("/"); names.set(slash < 0 ? rest : rest.slice(0, slash), slash >= 0); }
      return { entries: [...names].map(([name, dir]) => { const path = folder ? `${folder}/${name}` : name, f = files[path];
        return { path, name, kind: dir ? "dir" : "file", size: f?.size ?? f?.text?.length ?? 100, mtime: f?.mtime ?? at(1), hidden: name.startsWith("."), blocked: name.endsWith(".pem") }; }) };
    },
    read: async (path) => { calls.read.push(path); const f = files[path]; if (!f) throw new Error("gone"); return f.text; },
    breathe: async () => {},
  };
  return { files, calls, io };
}
const idle = async (look: { state: { phase: string } }) => { for (let i = 0; i < 200; i++) { await new Promise((r) => setTimeout(r, 0)); if (look.state.phase === "idle") return; } };
const query = (text: string, clock = GB) => { const p = understand(text, clock); return { words: p.words.map((w) => w.text), kinds: p.kinds, when: p.when, size: p.size }; };
const names = (look: { state: { hits: readonly { file: FileFact }[] } }) => look.state.hits.map((h) => h.file.name).sort();

describe("the look through a folder", () => {
  it("finds by name, folder and the words inside, with the line", async () => {
    const d = disk({ "Shop/Invoices/2041.pdf": {}, "Shop/Invoice March.xlsx": {}, "Shop/letter.txt": { text: "Dear Marta,\nthe invoice is paid\n" }, "Shop/plan.txt": { text: "nothing" }, ".secret/invoice.txt": { text: "invoice" }, "Shop/invoice.pem": {} });
    const look = createLook(d.io);
    look.ask("", query("invoice"));
    await idle(look);
    expect(names(look)).toEqual(["2041.pdf", "Invoice March.xlsx", "letter.txt"]);
    expect(look.state.hits.find((h) => h.file.name === "letter.txt")?.line).toBe("the invoice is paid");
    expect(lookedWords(look.state, true).main).toBe("Looked at 4 files, 2 of them inside");
    // Another word needs no listing again, and no reading again.
    const { list } = d.calls, reads = d.calls.read.length;
    look.ask("", query("marta"));
    await idle(look);
    expect(names(look)).toEqual(["letter.txt"]);
    expect(d.calls.list).toBe(list); expect(d.calls.read.length).toBe(reads);
    // A folder inside it is known already too, and the name of the folder looked in is not a match.
    look.ask("Shop", query("shop"));
    await idle(look);
    expect(names(look)).toEqual([]); expect(d.calls.list).toBe(list);
  });

  it("reads only the files that could fit, and says what it did not read", async () => {
    const d = disk({ "a.txt": { text: "rent" }, "b.txt": { text: "rent", mtime: at(300) }, "big.txt": { size: 9_000_000 }, "scan.pdf": {}, "photo.jpg": {} });
    const look = createLook(d.io);
    look.ask("", query("rent this month"));
    await idle(look);
    expect(d.calls.read).toEqual(["a.txt"]);
    expect(lookedWords(look.state, true).more).toEqual(["1 large file was not read.", "1 PDF or older Office file was not read inside."]);
    expect(names(look)).toEqual(["a.txt"]);
  });

  it("a file called just what was typed is found, also when a word of it was read as a kind or a time", async () => {
    const d = disk({ "Video script.docx": {}, "clips/script read.mp4": {}, "Photo permission form.pdf": {}, "beach permission form.jpg": {}, "Last week summary.md": { mtime: at(200) }, "summary.txt": { mtime: at(9) } });
    const look = createLook(d.io);
    const ask = async (text: string) => { look.ask("", queryOf({ text, kinds: [] }, GB)); await idle(look); return names(look); };
    expect(await ask("video script")).toEqual(["Video script.docx", "script read.mp4"]);
    expect(await ask("photo permission form")).toEqual(["Photo permission form.pdf", "beach permission form.jpg"]);
    expect(await ask("last week summary")).toEqual(["Last week summary.md", "summary.txt"]);
    // A kind that was chosen, not typed, is meant.
    look.ask("", queryOf({ text: "script", kinds: ["video"] }, GB)); await idle(look);
    expect(names(look)).toEqual(["script read.mp4"]);
  });

  it("looks inside Word, Excel and PowerPoint files too, and says how many it read, which not, and which only in part", async () => {
    const d = disk({ "lease.docx": { size: 9000 }, "costs.xlsx": { size: 900 }, "old.doc": {}, "macro.xlsm": {}, "film.pptx": { size: 200_000_000 }, "locked.docx": {}, "Tiles.pptx": {}, "note.txt": { text: "tiles too" } });
    const asked: string[] = [], said: Record<string, Inside> = { "lease.docx": { text: "The rent\nTiles are the owner's to pay" }, "costs.xlsx": { text: "Budget\nPaint\t40", partly: true } };
    const look = createLook({ ...d.io, office: async (file) => { asked.push(file.path); const got = said[file.path]; if (!got) throw new Error("password"); return got; } });
    look.ask("", query("tiles")); await idle(look);
    expect(names(look)).toEqual(["Tiles.pptx", "lease.docx", "note.txt"]);
    expect(look.state.hits.find((h) => h.file.name === "lease.docx")?.line).toBe("Tiles are the owner's to pay");
    expect(lookedWords(look.state, true)).toEqual({ main: "Looked at 8 files, 3 of them inside (2 Word, Excel or PowerPoint)", more: [
      "1 large file was not read.", "Only the beginning of 1 long Office file was read.", "2 PDF and older Office files were not read inside.", "1 item could not be read."] });
    // Kept for the next word, as text files are; one that could not be read is asked again.
    asked.length = 0;
    look.ask("", query("paint")); await idle(look);
    expect(names(look)).toEqual(["costs.xlsx"]); expect(asked.sort()).toEqual(["Tiles.pptx", "locked.docx"]);
    // No more than so many in one go.
    const few = createLook({ ...d.io, office: async () => ({ text: "tiles" }) }, { ...LIMITS, offices: 1 });
    few.ask("", query("tiles rent")); await idle(few);
    expect(few.state.left.rest).toBe(3);
  });

  it("stops at its limits and says so", async () => {
    const d = disk(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`n${i}.txt`, { text: "word" }])));
    const look = createLook(d.io, { ...LIMITS, files: 8 });
    look.ask("", query("word"));
    await idle(look);
    expect(names(look)).toHaveLength(8);
    expect(lookedWords(look.state, true).more).toEqual(["22 files were not read inside, to keep this quick."]);
  });

  it("can be stopped, keeps what it found, and can go on", async () => {
    const d = disk({ "a/one.txt": {}, "a/b/two.txt": {}, "three.txt": {} });
    let open = () => {};
    const gate = new Promise<void>((done) => { open = done; }), real = d.io.list;
    const look = createLook({ ...d.io, list: async (f) => { if (f === "a/b") await gate; return real(f); } });
    look.ask("", query(".txt"));
    await new Promise((r) => setTimeout(r, 20));
    look.stop();
    expect(look.state.phase).toBe("idle"); expect(look.state.stopped).toBe(true);
    expect(names(look)).toEqual(["one.txt", "three.txt"]);
    expect(lookedWords(look.state, false).main).toBe("Stopped after 2 files");
    open();
    look.recheck();
    await idle(look);
    expect(names(look)).toEqual(["one.txt", "three.txt", "two.txt"]); expect(look.state.stopped).toBe(false);
  });

  it("lists again when the folder changes, reads again only what changed, and keeps the results on screen meanwhile", async () => {
    const d = disk({ "a.txt": { text: "tea" }, "b.txt": { text: "tea" } });
    const look = createLook(d.io);
    look.ask("", query("tea"));
    await idle(look);
    d.files["c.txt"] = { text: "tea" }; d.files["a.txt"] = { text: "coffee", mtime: at(0) }; delete d.files["b.txt"];
    d.calls.read.length = 0;
    look.recheck();
    expect(names(look)).toEqual(["a.txt", "b.txt"]);
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    expect(names(look)).toEqual(["c.txt"]); expect(d.calls.read.sort()).toEqual(["a.txt", "c.txt"]);
  });

  it("says when the folder cannot be read, and tries again when asked", async () => {
    const d = disk({ "a.txt": {} });
    const look = createLook(d.io);
    look.ask("gone", query("a"));
    await idle(look);
    expect((look.state.failed as Error).message).toBe("gone");
    look.ask("", query(".txt"));
    await idle(look);
    expect(look.state.failed).toBeUndefined(); expect(names(look)).toEqual(["a.txt"]);
  });

  it("leaves out folders of program parts, but not a person's own folder of that name", () => {
    expect(isParts("node_modules", new Set())).toBe(true); expect(isParts("dist", new Set(["package.json"]))).toBe(true);
    expect(isParts("target", new Set(["Sales.xlsx"]))).toBe(false); expect(isParts("constructor", new Set())).toBe(false);
  });

  it("20,000 files: listed, sorted and searched in moments", async () => {
    const files = Array.from({ length: 20_000 }, (_, i) => [`f${i % 200}/Report ${i} café.docx`, { mtime: at(i % 400) }] as const), byFolder = new Map<string, [string, number][]>();
    for (const [p, f] of files) { const [folder = "", name = ""] = p.split("/"); byFolder.set(folder, [...(byFolder.get(folder) ?? []), [name, f.mtime]]); }
    const look = createLook({ list: async (folder) => ({ entries: folder ? (byFolder.get(folder) ?? []).map(([name, mtime]) => ({ path: `${folder}/${name}`, name, kind: "file", size: 9, mtime, hidden: false, blocked: false })) : [...byFolder.keys()].map((name) => ({ path: name, name, kind: "dir", size: 0, hidden: false, blocked: false })) }), read: async () => undefined, breathe: async () => {} });
    look.ask("", query("report"));
    await idle(look);
    expect(look.state.hits).toHaveLength(20_000);
    const began = performance.now();
    look.ask("", query("199 cafe"));
    const rows = arrange(look.state.hits, "date", GB);
    expect(rows.length).toBeGreaterThan(20);
    expect(performance.now() - began).toBeLessThan(400);
  });
});

it("reads the week and the order of a date from the locale", () => {
  expect([firstDayOf("en-US"), firstDayOf("en-GB"), firstDayOf("nonsense!")]).toEqual([7, 1, 1]);
  expect([dateOrder("en-US"), dateOrder("de-DE"), dateOrder("ja-JP")]).toEqual(["mdy", "dmy", "ymd"]);
});

it("reads text as it was saved: with or without a mark at its start, by Excel on Windows, and not a file that is no text", () => {
  const bytes = (...b: number[]) => new Uint8Array(b);
  expect(textOf(new TextEncoder().encode("Café"))).toBe("Café");
  expect(textOf(bytes(0x43, 0x61, 0x66, 0xe9, 0x3b, 0x34, 0x30))).toBe("Café;40");
  expect(textOf(bytes(0xff, 0xfe, 0x48, 0, 0x69, 0))).toBe("Hi");
  expect(textOf(bytes(0x50, 0x4b, 0, 1, 0xff))).toBeUndefined();
});
