// What is new here (Labs): what is new, renamed or gone, since when, and what is kept of it. The disk and the storage are stand-ins.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AWAY_MS, isMine, itemsIn, Keep, KEEP_LIMITS, takeIn, type KeepIo } from "../src/newhere/keep";
import { compare, lookThrough, type Known } from "../src/newhere/look";
import { arrange, diffFolder, foldFolders, headline, itemsOf, leftOut, matchMoves, pack, shortWords, sinceWords, unpack, whatWords, type Change, type Fact, type Items, type Listed } from "../src/newhere/model";
import type { Clock } from "../src/finder/dates";
import { formatBytes } from "../src/core";

const at = (day: number, hour = 12) => new Date(2026, 11, day, hour, 20).getTime();
const NOW = at(24, 15), clock: Clock = { now: NOW, firstDay: 1, locale: "en-GB" };
const TUESDAY = at(22), sec = (ms: number) => Math.floor(ms / 1000);
const f = (size: number, when: number): Fact => ({ size, sec: sec(when) }), dir: Fact = { size: 0, sec: 0, dir: true };
const items = (all: Record<string, Fact>): Items => new Map(Object.entries(all));
const brief = (all: readonly Change[]) => all.map((c) => `${c.kind}${c.dir ? " folder" : ""} ${c.from ? `${c.from} > ` : ""}${c.path}${c.files !== undefined ? ` (${c.files})` : ""}`).sort();

describe("what is kept of a folder", () => {
  it("packs names, sizes and dates into a short text and back, in any script", () => {
    const was = items({ "Invoice 2041.pdf": f(240_113, TUESDAY), "تقرير الشقة.docx": f(0, 0), "a\nb|c\"d.txt": f(3, NOW), Clients: dir });
    expect(unpack(pack(was))).toEqual(was);
    expect(unpack("")).toEqual(new Map());
    const many: Items = new Map(Array.from({ length: 20_000 }, (_, i) => [`Receipt ${i} from the shop.pdf`, f(i * 37, TUESDAY + i * 1000)]));
    expect(pack(many).length).toBeLessThan(900_000);
    expect(unpack(pack(many)).size).toBe(20_000);
  });

  it("leaves out clutter, git, lock files, half downloads, program parts and blocked files", () => {
    const row = (name: string, more: Partial<Listed> = {}): Listed => ({ path: name, name, kind: "file", size: 5, hidden: false, blocked: false, mtime: TUESDAY, ...more });
    const kept = itemsOf([row("Plan.xlsx"), row(".DS_Store", { hidden: true }), row("Thumbs.db"), row("desktop.ini"), row("~$Plan.xlsx"), row("film.mp4.crdownload"), row(".git", { kind: "dir", hidden: true }), row("node_modules", { kind: "dir" }),
      row("key.pem", { blocked: true }), row("link", { kind: "symlink" }), row("Clients", { kind: "dir" })]);
    expect([...kept.keys()]).toEqual(["Plan.xlsx", "Clients"]);
    expect(leftOut("Partners.docx", new Set())).toBe(false);
  });
});

describe("the difference", () => {
  const diff = (was: Record<string, Fact>, now: Record<string, Fact>) => diffFolder("In", items(was), items(now), TUESDAY, NOW);
  it("tells added, changed and gone apart, and takes a clock put back for no change", () => {
    expect(brief(diff({ "a.txt": f(1, TUESDAY), "b.txt": f(2, TUESDAY), "c.txt": f(3, TUESDAY) }, { "a.txt": f(1, TUESDAY - 3_600_000), "b.txt": f(9, NOW), "d.txt": f(4, NOW) }))).toEqual(["added In/d.txt", "changed In/b.txt", "gone In/c.txt"]);
  });

  it("calls the same size and date under a new name likely renamed, and does not guess among several alike", () => {
    const moved = matchMoves(diff({ "IMG_2041.jpg": f(900, at(3)) }, { "Porto, the tram.jpg": f(900, at(3)) }));
    expect(brief(moved)).toEqual(["moved In/IMG_2041.jpg > In/Porto, the tram.jpg"]);
    expect(moved[0] && whatWords(moved[0], formatBytes)).toBe("Likely renamed, was IMG_2041.jpg");
    expect(brief(matchMoves(diff({ "a.jpg": f(900, at(3)), "b.jpg": f(900, at(3)) }, { "c.jpg": f(900, at(3)), "d.jpg": f(900, at(3)) })))).toEqual(["added In/c.jpg", "added In/d.jpg", "gone In/a.jpg", "gone In/b.jpg"]);
    // Empty files are all alike.
    expect(brief(matchMoves(diff({ "a.txt": f(0, at(3)) }, { "b.txt": f(0, at(3)) })))).toEqual(["added In/b.txt", "gone In/a.txt"]);
    const [far] = matchMoves([{ ...f(5, at(3)), kind: "gone", path: "Inbox/Plan.pdf", after: 1, till: 2 }, { ...f(5, at(3)), kind: "added", path: "Clients/Plan.pdf", after: 1, till: 2 }]);
    expect(far && whatWords(far, formatBytes)).toBe("Likely moved, was in Inbox"); expect(far && whatWords({ ...far, path: "S/Clients/Plan.pdf", from: "S/Inbox/Plan.pdf" }, formatBytes, "S")).toBe("Likely moved, was in Inbox");
    expect(far && whatWords({ ...far, path: "S/In/Plan.pdf", from: "S/Plan.pdf" }, formatBytes, "S")).toBe("Likely moved, was in S");
  });

  it("says a renamed or missing folder once", () => {
    const c = (kind: Change["kind"], path: string, more: Partial<Change> = {}): Change => ({ kind, path, size: 0, sec: 0, after: TUESDAY, till: NOW, ...more });
    const all = matchMoves([
      c("gone", "Old", { dir: true }), c("gone", "Old/a.pdf", { size: 5, sec: 50 }), c("gone", "Old/In/b.pdf", { size: 6, sec: 60 }), c("gone", "Old/In", { dir: true }),
      c("added", "New", { dir: true }), c("added", "New/a.pdf", { size: 5, sec: 50 }), c("added", "New/In", { dir: true }), c("added", "New/In/b.pdf", { size: 6, sec: 60 }),
      c("gone", "Lost", { dir: true }), c("gone", "Lost/x.pdf", { size: 7, sec: 70 }), c("gone", "Lost/y.pdf", { size: 8, sec: 80 }), c("added", "Empty", { dir: true }), c("added", "Full", { dir: true }), c("added", "Full/z.pdf", { size: 9, sec: 90 }),
    ]);
    expect(brief(foldFolders(all))).toEqual(["added Full/z.pdf", "added folder Empty (0)", "gone folder Lost (2)", "moved folder Old > New (2)"]);
  });
});

describe("in words", () => {
  const c = (kind: Change["kind"], i = 0, more: Partial<Change> = {}): Change => ({ kind, path: `${kind} ${i}.pdf`, size: 5, sec: sec(at(23)), after: TUESDAY, till: NOW, ...more });
  it("says it in one plain sentence", () => {
    const six = Array.from({ length: 6 }, (_, i) => c("added", i));
    expect(headline([...six, c("changed"), c("changed", 1)], "since Tuesday")).toBe("6 files came in since Tuesday, 2 changed");
    expect(headline([c("added"), c("moved"), c("gone")], "today")).toBe("1 file came in today, 1 was renamed or moved and 1 is gone");
    expect(headline([c("touched")], "this week")).toBe("1 file is new or changed this week");
    expect(headline([c("added"), c("touched"), c("gone")], "since 4 Dec")).toBe("1 file came in since 4 Dec, 1 is gone and 1 more has a date since then");
    expect(headline([], "since yesterday")).toBe("Nothing is new since yesterday");
    expect(shortWords([...six, c("gone")])).toBe("6 new, 1 gone");
  });
  it("names the time of the last look the way a person would", () => {
    expect(sinceWords(at(24, 9), clock)).toBe("since 9:20"); expect(sinceWords(at(23), clock)).toBe("since yesterday"); expect(sinceWords(TUESDAY, clock)).toBe("since Tuesday"); expect(sinceWords(at(1), clock)).toBe("since 1 Dec");
  });
  it("puts each change under its day, and does not make up a day it can't know", () => {
    const rows = arrange([c("added", 1, { sec: sec(at(24, 9)) }), c("changed", 2), c("added", 3, { sec: sec(at(2)) }), c("gone", 4), c("gone", 5, { after: at(23, 8), till: at(23, 9) })], clock, TUESDAY);
    expect(rows.map((r) => r.t === "head" ? r.label : `  ${r.change.path}`)).toEqual(["Today", "  added 1.pdf", "Yesterday", "  changed 2.pdf", "  gone 5.pdf", "Some time since Tuesday", "  added 3.pdf", "  gone 4.pdf"]);
  });
});

/** A disk of folders as the listing gives it. */
const listOf = (tree: Record<string, Record<string, Fact>>) => async (folder: string) => {
  const all = tree[folder];
  if (!all) throw new Error("no folder");
  return { entries: Object.entries(all).map(([name, x]): Listed => ({ path: folder ? `${folder}/${name}` : name, name, kind: x.dir ? "dir" : "file", size: x.size, hidden: false, blocked: false, mtime: x.sec * 1000 })) };
};
const look = (tree: Record<string, Record<string, Fact>>, root = "", now = NOW) => lookThrough(root, { list: listOf(tree), stopped: () => false, now: () => now });
const kept = (all: Record<string, Record<string, Fact>>, when = TUESDAY): Known["folders"] => new Map(Object.entries(all).map(([p, x]) => [p, { at: when, first: when, items: pack(items(x)) }]));
const none: Known["mine"] = { files: new Map(), dirs: [] };

describe("through a folder and the ones inside it", () => {
  it("compares each folder with its own last look, and finds what moved between them", async () => {
    const looked = await look({ "": { Clients: dir, Inbox: dir, New: dir }, Clients: { "Plan.pdf": f(70, at(3)), "Sign.md": f(12, at(23)) }, Inbox: {}, New: { "Old photo.jpg": f(5, at(1)) } });
    const found = compare(looked, { folders: kept({ "": { Clients: dir, Inbox: dir, Archive: dir }, Clients: { "Sign.md": f(10, at(2)) }, Inbox: { "Plan.pdf": f(70, at(3)) }, Archive: { "x.pdf": f(1, at(1)), "y.pdf": f(2, at(1)) } }), log: [], mine: none });
    expect(brief(found.shown)).toEqual(["added New/Old photo.jpg", "changed Clients/Sign.md", "gone folder Archive (2)", "moved Inbox/Plan.pdf > Clients/Plan.pdf"]);
    expect(found.goneFolders).toEqual(["Archive"]);
  });

  it("goes only by dates where it had not looked before, and says so apart", async () => {
    const looked = await look({ "": { Clients: dir }, Clients: { "Sign.md": f(12, at(23)), "Old.pdf": f(9, at(3)) } });
    const found = compare(looked, { folders: kept({ "": { Clients: dir } }), log: [], mine: none });
    expect(brief(found.shown)).toEqual(["touched Clients/Sign.md"]); expect(found.strange).toBe(1);
  });

  it("says nothing of a folder it did not reach, or could not read", async () => {
    const tree = { "": { Shut: dir, "a.txt": f(1, at(1)) } };
    const found = compare(await look(tree), { folders: kept({ "": { Shut: dir, "a.txt": f(1, at(1)) }, Shut: { "x.pdf": f(1, at(1)) } }), log: [], mine: none });
    expect(found.shown).toEqual([]);
  });

  it("brings back what was seen this week, and drops what cancelled out or was put right", async () => {
    const old = (kind: Change["kind"], path: string, more: Partial<Change> = {}): Change => ({ kind, path, ...f(5, at(22)), after: at(21), till: at(22), ...more });
    const looked = await look({ "": { "Seen.pdf": f(5, at(22)), "Back.pdf": f(5, at(2)), "Today.pdf": f(8, at(24, 9)), "Mine.pdf": f(3, at(23)), "Long ago.pdf": f(1, at(2)) } });
    const known: Known = { folders: kept({ "": { "Seen.pdf": f(5, at(22)), "Back.pdf": f(5, at(2)), "Mine.pdf": f(3, at(23)), "Long ago.pdf": f(1, at(2)) } }), mine: { files: new Map([["Mine.pdf", f(3, at(23))]]), dirs: [] },
      log: [old("added", "Seen.pdf"), old("added", "Thrown away.pdf"), old("gone", "Back.pdf", { sec: sec(at(2)) }), old("gone", "Lost.pdf", { size: 77 }), old("added", "Before.pdf", { after: at(1), till: at(2) })] };
    expect(brief(compare(looked, known, new Date(2026, 11, 21).getTime()).shown)).toEqual(["added Seen.pdf", "added Today.pdf", "gone Lost.pdf"]);
    expect(compare(looked, known, new Date(2026, 11, 21).getTime()).own).toBe(1);
    expect(brief(compare(looked, known, new Date(2026, 11, 24).getTime()).shown)).toEqual(["added Today.pdf"]);
    expect(brief(compare(looked, known).shown)).toEqual(["added Today.pdf"]);
  });

  it("goes through 20,000 files quickly, lets the window draw, and stops when told", async () => {
    const tree: Record<string, Record<string, Fact>> = { "": {} };
    for (let i = 0; i < 400; i++) { (tree[""] as Record<string, Fact>)[`Box ${i}`] = dir; tree[`Box ${i}`] = Object.fromEntries(Array.from({ length: 50 }, (_, k) => [`Receipt ${i}-${k}.pdf`, f(i * 50 + k + 1, at(2) + k * 1000)])); }
    const looked = await look(tree);
    expect(looked.files).toBe(20_000);
    const was = structuredClone(tree);
    (was["Box 7"] as Record<string, Fact>)["Receipt 7-1.pdf"] = f(1, at(1)); delete (was["Box 9"] as Record<string, Fact>)["Receipt 9-3.pdf"];
    const began = performance.now(), found = compare(looked, { folders: kept(was), log: [], mine: none });
    expect(brief(found.shown)).toEqual(["added Box 9/Receipt 9-3.pdf", "changed Box 7/Receipt 7-1.pdf"]);
    expect(performance.now() - began).toBeLessThan(1500);
    let asked = 0;
    const part = await lookThrough("", { list: (p) => { asked++; return listOf(tree)(p); }, stopped: () => asked > 20 });
    expect(part.ended).toBe("stopped"); expect(asked).toBeLessThan(40);
    // What was not reached is not called gone.
    expect(compare(part, { folders: kept(tree), log: [], mine: none }).shown).toEqual([]);
  });
});

/** Storage in memory, as the host keeps it, and a disk that answers for single files. */
function store(disk: Record<string, Fact> = {}) {
  const values = new Map<string, string>(), io: KeepIo = {
    all: async (prefix) => [...values].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, value: JSON.parse(v) as unknown })),
    get: async (key) => { const v = values.get(key); return v === undefined ? undefined : JSON.parse(v) as unknown; },
    set: async (key, value) => { const text = JSON.stringify(value); if (new TextEncoder().encode(text).length > 1024 * 1024) throw new Error("value is larger than 1 MB"); values.set(key, text); },
    remove: async (key) => { values.delete(key); },
    fact: async (path) => disk[path],
  };
  return { values, io, disk };
}

describe("what Files keeps in mind", () => {
  beforeEach(() => { vi.useFakeTimers({ now: NOW }); });
  afterEach(() => { vi.useRealTimers(); });
  const open = async (io: KeepIo, limits = KEEP_LIMITS) => { const keep = new Keep(io, () => Date.now(), limits); await keep.load(); return keep; };

  it("begins with nothing new, and knows the folder again next time", async () => {
    const { io } = store(), a = await open(io);
    a.begin("In", items({ "a.pdf": f(5, at(3)) }), NOW); await a.save();
    const b = await open(io), rec = b.folders.get("In");
    expect(rec && itemsIn(rec)).toEqual(items({ "a.pdf": f(5, at(3)) }));
    expect(rec?.first).toBe(NOW);
  });

  it("notes what was seen once the person moved on, for this week", async () => {
    const { io } = store(), keep = await open(io);
    keep.begin("In", items({ "a.pdf": f(5, at(3)) }), TUESDAY);
    keep.commit("In", items({ "a.pdf": f(5, at(3)), "b.pdf": f(6, at(23)) }), NOW);
    expect(brief(keep.log)).toEqual(["added In/b.pdf"]); await keep.save();
    const again = await open(io);
    expect(brief(again.log)).toEqual(["added In/b.pdf"]); expect(again.log[0]?.after).toBe(TUESDAY); expect(again.folders.get("In")?.at).toBe(NOW);
  });

  it("keeps the marks of a folder that is suddenly empty until the person says so", async () => {
    const keep = await open(store().io), full = items(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`${i}.pdf`, f(i + 1, at(3))])));
    keep.begin("Drive", full, TUESDAY); keep.commit("Drive", new Map(), NOW);
    const rec = keep.folders.get("Drive");
    expect(rec && itemsIn(rec).size).toBe(12);
    keep.commitAll(new Map([["Drive", new Map()]]), [], [], NOW);
    expect(keep.folders.get("Drive")?.items).toBe("");
  });

  it("counts what was on screen when Files was put away only after a while away", async () => {
    const { io } = store(), keep = await open(io), more = items({ "a.pdf": f(5, at(3)), "b.pdf": f(6, at(23)) });
    keep.begin("In", items({ "a.pdf": f(5, at(3)) }), TUESDAY); keep.hold("In", more, NOW); await keep.save();
    vi.setSystemTime(NOW + 60_000);
    expect((await open(io)).folders.get("In")?.at).toBe(TUESDAY);
    vi.setSystemTime(NOW + AWAY_MS);
    const later = await open(io);
    expect(later.folders.get("In")?.at).toBe(NOW); expect(brief(later.log)).toEqual(["added In/b.pdf"]);
  });

  it("does not call the person's own work new: written, moved, renamed with its folder, put in Trash", async () => {
    const { io, disk } = store({ "In/Mine.md": f(9, NOW), "In/Better.pdf": f(5, at(3)), "Old folder": dir }), keep = await open(io);
    keep.begin("In", items({ "a.pdf": f(5, at(3)), "b.pdf": f(6, at(3)) }), TUESDAY); keep.begin("Work", items({ "x.pdf": f(1, at(3)) }), TUESDAY); keep.begin("Work/Deep", items({ "y.pdf": f(1, at(3)) }), TUESDAY);
    keep.own({ did: "wrote", path: "In/Mine.md" }); keep.own({ did: "moved", from: "In/a.pdf", to: "In/Better.pdf" }); keep.own({ did: "gone", path: "In/b.pdf" });
    // While it is not known yet what came of it, nothing is said of it.
    expect(keep.isMine("In/Mine.md", f(9, NOW))).toBe(true);
    disk.Trips = dir; keep.own({ did: "moved", from: "Work", to: "Trips" });
    await vi.advanceTimersByTimeAsync(400);
    const rec = keep.folders.get("In");
    expect(rec && diffFolder("In", itemsIn(rec), items({ "Mine.md": f(9, NOW), "Better.pdf": f(5, at(3)) }), TUESDAY, NOW, keep.isMine)).toEqual([]);
    expect([...keep.folders.keys()].sort()).toEqual(["In", "Trips", "Trips/Deep"]);
    // Someone else's change to the same file later is new.
    expect(rec && brief(diffFolder("In", itemsIn(rec), items({ "Mine.md": f(12, NOW + 9000), "Better.pdf": f(5, at(3)) }), TUESDAY, NOW, keep.isMine))).toEqual(["changed In/Mine.md"]);
    expect(isMine({ files: new Map(), dirs: [{ path: "Copy", till: NOW }] }, "Copy/a.pdf", f(5, NOW))).toBe(true);
    expect(isMine({ files: new Map(), dirs: [{ path: "Copy", till: NOW }] }, "Copy/a.pdf", f(5, NOW + 60_000))).toBe(false);
  });

  it("stays within its limits: the folders looked at longest ago go first, and it says so", async () => {
    const { io, values } = store(), keep = await open(io, { ...KEEP_LIMITS, chars: 20_000, log: 5 });
    for (let i = 0; i < 40; i++) keep.begin(`F${i}`, items(Object.fromEntries(Array.from({ length: 30 }, (_, k) => [`Receipt ${k}.pdf`, f(k + 1, at(3))]))), TUESDAY + i);
    expect(keep.folders.has("F39")).toBe(true); expect(keep.folders.has("F0")).toBe(false); expect(keep.letGo).toBe(true);
    keep.commit("F39", items(Object.fromEntries(Array.from({ length: 30 }, (_, k) => [`New ${k}.pdf`, f(k + 1, at(4) + k * 1000)]))), NOW);
    expect(keep.log).toHaveLength(5); expect(keep.since).toBeGreaterThan(0);
    await keep.save();
    expect([...values.values()].join("").length).toBeLessThan(30_000);
    expect((await open(io)).letGo).toBe(true);
    expect(keep.begin("Huge", new Map(Array.from({ length: 40_000 }, (_, i) => [`A long enough name for a file ${i}.pdf`, f(i, NOW)])), NOW)).toBe(false);
  });

  it("holds a very large folder beside small ones without going over what one value may hold", async () => {
    const { io, values } = store(), keep = await open(io);
    keep.begin("Large", new Map(Array.from({ length: 20_000 }, (_, i) => [`Receipt ${i} from the shop.pdf`, f(i, TUESDAY)])), TUESDAY);
    for (let i = 0; i < 300; i++) keep.begin(`F${i}`, items({ "a.pdf": f(i, at(3)) }), TUESDAY);
    await keep.save();
    expect((await open(io)).folders.size).toBe(301); expect(values.size).toBeLessThan(30);
    keep.commit("Large", items({ "one.pdf": f(1, NOW) }), NOW); await keep.save();
    expect([...values.keys()].some((k) => k.includes("large:"))).toBe(false);
  });

  it("two windows: each keeps its own folders, and the newer look at one wins", async () => {
    const { io } = store(), a = await open(io), b = await open(io), one = items({ "a.pdf": f(1, at(3)) });
    a.begin("In", one, TUESDAY); await a.save(); b.begin("In", one, TUESDAY - 1000); b.begin("Out", one, TUESDAY); await b.save();
    const c = await open(io);
    expect([...c.folders.keys()].sort()).toEqual(["In", "Out"]); expect(c.folders.get("In")?.at).toBe(TUESDAY);
  });

  it("unreadable storage: begins anew and writes nothing over what is there; bad values are passed over", async () => {
    const { io, values } = store(), set = vi.spyOn(io, "set"), broken = await open({ ...io, all: async () => { throw new Error("no storage"); } });
    broken.begin("In", items({}), NOW); await broken.save();
    expect(broken.broken).toBe(true); expect(set).not.toHaveBeenCalled();
    values.set("files:newhere:3", JSON.stringify({ v: 1, folders: { In: { at: "x" }, Out: { at: 1, first: 1, items: "a.pdf/5/1//" } } })); values.set("files:newhere:log", JSON.stringify({ v: 1, log: [["a"], null, 4], files: [["a"]], dirs: [{}] }));
    const keep = await open(io);
    expect([...keep.folders.keys()]).toEqual(["Out"]); expect(keep.log).toEqual([]);
  });

  it("takes in the folder a file of the person's own came with", () => {
    const { folders } = takeIn(kept({ "": { A: dir } }), [{ did: "wrote", path: "Back/In/x.pdf", fact: f(1, NOW) }]), top = folders.get("");
    expect(top && [...itemsIn(top).keys()]).toEqual(["A", "Back"]);
  });

  it("takes in a folder that was renamed twice", () => {
    const { folders } = takeIn(kept({ "": { A: dir }, A: { "x.pdf": f(1, at(3)) }, "A/In": { "y.pdf": f(1, at(3)) } }), [{ did: "moved", from: "A", to: "B", fact: dir }, { did: "moved", from: "B", to: "C", fact: dir }]);
    expect([...folders.keys()].sort()).toEqual(["", "C", "C/In"]); const top = folders.get(""); expect(top && [...itemsIn(top).keys()]).toEqual(["C"]);
  });
});
