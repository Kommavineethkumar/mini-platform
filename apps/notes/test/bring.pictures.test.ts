// @vitest-environment happy-dom
// Pictures that come along with an import ("Pictures in notes" on): each found where the text names it, kept one at a time and
// once, and every way it can fail leaves the note with the words it has without pictures.
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { zipFile, type ZipItem } from "@mini/bring/zip";
import { md5 } from "../src/bring/md5";
import { addNotes, addedWords, askHere, restWords } from "../src/bring/desk";
import { PictureKeeper } from "../src/bring/keepPictures";
import { picturesStay, readMemory } from "../src/bring/pictureMemory";
import { comeWords, marksOf, picturesOf, planImport, prepare, sizeWords, stayWords } from "../src/bring/plan";
import { readNotes, type Reading } from "../src/bring/read";
import type { AddInput } from "../src/bring/model";
import type { Note } from "../src/core";
import worker from "../src/worker";
import { enex, enml, file, KEEP, NOTION, OBSIDIAN, PNG, zip } from "./bring.files";
import { fakeCtx } from "./fake-ctx";

type Args = { action: string; input: { name: string; path: string; mediaType: string; data: string } };
const mocks = vi.hoisted(() => ({ cap: vi.fn(), kv: new Map<string, unknown>(), context: { workspace: "local:ws_1" } }));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return mocks.context; }, cap: mocks.cap,
  kv: { get: async (k: string) => structuredClone(mocks.kv.get(k)), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); } },
} }));

/** Picture number `n`: a PNG by its first bytes, and no other one's twin. */
const png = (n: number, more = 0): Uint8Array<ArrayBuffer> => { const b = new Uint8Array(12 + more); b.set(PNG); b.set([n & 255, n >> 8, 7, 7], 8); return b; };
let disk = new Map<string, string>();
let fail: ((args: Args) => void) | null = null;
let fake = fakeCtx();
beforeEach(() => {
  disk = new Map(); fail = null; fake = fakeCtx(); mocks.kv.clear(); mocks.context = { workspace: "local:ws_1" };
  mocks.cap.mockReset();
  mocks.cap.mockImplementation(async (_cap: string, _op: string, args: Args) => {
    fail?.(args);
    if (args.action === "files.picture.keep.v1") {
      let path = `Pictures/${args.input.name}.png`;
      for (let n = 2; disk.has(path); n++) path = `Pictures/${args.input.name} ${n}.png`;
      disk.set(path, args.input.data);
      return { status: "ok", output: { path } };
    }
    const data = disk.get(args.input.path);
    if (data === undefined) throw Object.assign(new Error("gone"), { code: "not_found" });
    return { status: "ok", output: { data, mediaType: "image/png" } };
  });
});
const a = {
  importAdd: (input: AddInput) => worker["notes.import.add.v1"](input, fake.ctx),
  importCheck: (marks: string[], expectedWorkspace?: string) => worker["notes.import.check.v1"]({ marks, expectedWorkspace }, fake.ctx),
} as unknown as Parameters<typeof addNotes>[3] & Parameters<typeof askHere>[1];
const live = (): Note[] => [...fake.store].filter(([k, v]) => k.startsWith("note:") && !(v as Note).trashedAt).map(([, v]) => v as Note);
const texts = (): string[] => live().map((n) => n.text).sort();
const read = (...files: Parameters<typeof readNotes>[0]) => readNotes(files, { pictures: true });
const planOf = async (r: Reading, copies = false) => {
  const ready = prepare(r, true), { addedAs } = await readMemory("local:ws_1");
  return planImport(ready.notes, await askHere(marksOf(ready.notes, addedAs), a, "local:ws_1"), copies, addedAs);
};
async function bring(r: Reading, opts: { stopped?: () => boolean; copies?: boolean } = {}) {
  if (!r.pictures) throw new Error("no pictures were looked for");
  const plan = await planOf(r, opts.copies), keeper = new PictureKeeper(r.pictures.found, "local:ws_1", opts);
  return { plan, done: await addNotes(plan, r.tool, !!opts.copies, a, { workspace: "local:ws_1", keeper }) };
}
const kept = () => mocks.cap.mock.calls.map((c) => c[2] as Args).filter((c) => c.action === "files.picture.keep.v1");

describe("where the pictures stand", () => {
  it("Obsidian: an embed is the picture, by name from any folder, and the words are those of an import without pictures", async () => {
    const without = await readNotes([zip("Vault.zip", OBSIDIAN)]), r = await read(zip("Vault.zip", OBSIDIAN));
    expect(prepare(r, true).notes.map((n) => [n.note.text, n.mark])).toEqual(prepare(without, true).notes.map((n) => [n.note.text, n.mark]));
    expect(without.offer).toBe(true);
    await bring(r);
    const garden = texts().find((t) => t.startsWith("# Garden plan")) ?? "";
    expect(garden).toContain("\n\n![bed layout](Pictures/bed%20layout.png)\n[[Seeds]]");
    expect(garden).toMatch(/\n\nTags: 2026\/spring\n#garden$/);
  });

  it("Notion: a picture beside its page, called after the page where it has no name", async () => {
    const r = await read(zip("Export.zip", [["Part-1.zip", zipFile(NOTION)]] as ZipItem[]));
    await bring(r);
    expect(kept().map((c) => c.input.name)).toEqual(["Trips: the long title that Notion cuts in the name"]);
    expect(texts().find((t) => t.startsWith("# Trips"))).toMatch(/Tags: travel\n\n!\[Trips[^\]]*\]\(Pictures\/Trips[^ )]*\.png\)\n\n#Home$/);
  });

  it("Google Keep: attachments follow the words, a wrong ending is seen through, and a note of pictures alone is a note", async () => {
    const keep = (v: object): string => JSON.stringify({ isTrashed: false, title: "", textContent: "", ...v });
    const r = await read(zip("takeout.zip", [...KEEP, ["Takeout/Keep/a.json", keep({ title: "Alone", attachments: [{ filePath: "one.jpeg", mimetype: "image/jpeg" }, { filePath: "two.png", mimetype: "image/png" }] })],
      ["Takeout/Keep/b.json", keep({ attachments: [{ filePath: "two.png", mimetype: "image/png" }] })], ["Takeout/Keep/c.json", keep({ attachments: [{ filePath: "nowhere.png", mimetype: "image/png" }] })],
      ["Takeout/Keep/one.jpg", png(1)], ["Takeout/Keep/two.png", png(2)]]));
    expect(r.left).toEqual([{ name: "c.json", reason: "It holds only pictures or recordings" }]);
    await bring(r);
    expect(texts()).toEqual(expect.arrayContaining(["Our door\n\n![door](Pictures/door.png)", "# Alone\n\n![one](Pictures/one.png)\n![two](Pictures/two.png)", "![two](Pictures/two.png)"]));
    expect(disk.size).toBe(3);
  });

  it("Evernote: each attachment where the page has its mark, whatever order they are in", async () => {
    const [one, two] = [png(1, 200), png(2)], hash = (b: Uint8Array) => createHash("md5").update(b).digest("hex");
    const res = (b: Uint8Array, name = "", mime = "image/png") => `<resource><data encoding="base64">\n${(Buffer.from(b).toString("base64").match(/.{1,76}/g) ?? []).join("\n")}\n</data><mime>${mime}</mime><recognition><![CDATA[<recoIndex/>]]></recognition><resource-attributes><file-name>${name}</file-name></resource-attributes></resource>`;
    const body = `<div>First</div><div><en-media type="image/png" hash="${hash(two)}"/></div><div>Then</div><div><en-media hash="${hash(one)}" type="image/png"/></div><en-media type="image/png" hash="${"0".repeat(32)}"/><en-media type="application/pdf" hash="x"/>`;
    const r = await read(file("Trip.enex", enex(`<note><title>Trip</title>${enml(body)}${res(one, "Fish &amp; chips.png")}${res(two)}${res(two, "x.pdf", "application/pdf")}</note>`)));
    const { plan } = await bring(r);
    expect(picturesOf(plan, r)).toMatchObject({ come: 2, stay: { missing: 1 } });
    expect(texts()).toEqual(["# Trip\n\nFirst\n![Trip](Pictures/Trip.png)\nThen\n![Fish & chips](Pictures/Fish%20&%20chips.png)\n\n(Picture) (File)"]);
  });

  it("web pages and Markdown: pictures inside the page, beside it, in links and in a list; those on the web stay links", async () => {
    const data = `data:image/png;base64,${Buffer.from(png(5)).toString("base64")}`;
    const r = await read(zip("site.zip", [
      ["p/Page.html", `<title>Bread</title><p>Flour</p><p><img src="img/a%20b.png?v=2" alt="Loaf"></p><p><a href="https://example.com/x"><img src="${data}" alt="Crust"></a></p><p><img src="https://example.com/w.png" alt="web"></p>`],
      ["p/img/a b.png", png(3)], ["Other.md", `# Other\n\n- one ![](p/img/a%20b.png) two\n\n[![Shop|300](p/img/c.png)](https://example.com/shop) and ![Inside](${data})\n\n![](../../../etc/passwd.png) \`![x](p/img/c.png)\``], ["p/img/c.png", png(4)], ["p/img/unused.gif", png(9)],
    ]));
    const { plan } = await bring(r);
    expect(texts()).toEqual([
      "# Bread\n\nFlour\n\n![Loaf](Pictures/a%20b.png)\n\n![Crust](Pictures/Crust.png) [Crust](https://example.com/x)\n\n[web](https://example.com/w.png)\n\n#p",
      "# Other\n\n- one ![a b](Pictures/a%20b.png) two\n\n![Shop](Pictures/c.png) [Shop](https://example.com/shop) and ![Inside](Pictures/Crust.png)\n\n(Picture: passwd.png) `![x](p/img/c.png)`",
    ]);
    expect(stayWords(picturesOf(plan, r), r.pictures ?? { unused: 0, web: 0 })).toEqual(["1 picture does not come along: it is not in these files. The text says where it was.", "1 picture on the web stays a link.", "1 picture that no note shows is left out."]);
  });

  it("a name two files have is nobody's, and an accent is one letter however a Mac wrote it", async () => {
    const r = await read(zip("v.zip", [["a.md", "# A\n![[same.png]] ![[Caf\u00e9.png]]"], ["x/same.png", png(1)], ["y/same.png", png(2)], ["x/Cafe\u0301.png", png(3)]]));
    await bring(r);
    expect(texts()[0]).toMatch(/^# A\n\(Picture: same\.png\) !\[Caf/);
  });

  it("Mini's own files are never touched", async () => {
    const r = await read(zip("n.zip", [["Plan.md", "---\ntitle: \"Plan\"\nmini: note\n---\n\n# Plan\n\n![Rota](Pictures/Rota.png)\n"], ["Pictures/Rota.png", PNG]]));
    await bring(r);
    expect(texts()).toEqual(["# Plan\n\n![Rota](Pictures/Rota.png)"]);
    expect(kept()).toEqual([]);
  });
});

describe("what comes along and what stays", () => {
  it("says how many and how large, and why the others do not", async () => {
    const r = await read(zip("v.zip", [["a.md", "# A\n![](a.png) ![](a.png) ![](logo.svg) ![](big.png) ![](old.bmp) ![](gone.png)"], ["a.png", png(1, 1_500_000)], ["logo.svg", "<svg/>"], ["big.png", png(2, 10 * 1024 * 1024)], ["old.bmp", "BM"]]));
    const asked: string[] = [];
    await r.pictures?.found.settleKinds(async (b) => { asked.push(b.type); return false; });
    expect(asked).toEqual(["image/bmp"]);
    const c = picturesOf(await planOf(r), r);
    expect(c).toMatchObject({ come: 1, stay: { kind: 2, large: 1, missing: 1 } });
    expect(comeWords(c)).toBe("1 picture comes along (1.5 MB). It is kept in your Pictures folder.");
    expect(stayWords(c, { unused: 0, web: 0 })).toEqual(["4 pictures do not come along: 2 are of a kind notes can't show, 1 is larger than 10 MB and 1 is not in these files. The text says where they were."]);
    expect([sizeWords(10), sizeWords(999_000), sizeWords(64_300_000)]).toEqual(["1 KB", "999 KB", "64 MB"]);
  });
  it("counts only the notes that are added, and nothing without the switch", async () => {
    const files = [zip("v.zip", [["a.md", "# A\n![](a.png)"], ["b.md", "# B"], ["a.png", png(1)]])];
    await bring(await read(...files));
    const r = await read(...files);
    expect(picturesOf(await planOf(r), r).come).toBe(0);
    const off = await readNotes(files);
    expect([off.pictures, off.offer, off.behind.pictures, off.drafts.some((d) => d.shown)]).toEqual([undefined, true, 1, false]);
    expect((await readNotes([file("a.md", "# A\n![](gone.png) ![w](https://example.com/w.png)")])).offer).toBeUndefined();
  });
  it("finds MD5 as Evernote does, at every edge of a block", () => {
    for (const n of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 1000]) { const b = Uint8Array.from({ length: n }, (_, i) => (i * 7) & 255); expect(md5(b)).toBe(createHash("md5").update(b).digest("hex")); }
    expect(md5(new Uint8Array([9, 9, 97, 98, 99, 9]).subarray(2, 5))).toBe("900150983cd24fb0d6963f7d28e17f72");
  });
});

describe("keeping them", () => {
  const TWO: ZipItem[] = [["a.md", "# A\n![](x/one.png)"], ["b.md", "# B\n![](y/uno.png) ![](x/one.png)"], ["x/one.png", png(1)], ["y/uno.png", png(1)]];

  it("keeps the same picture once, in one import and in the next", async () => {
    const { done } = await bring(await read(zip("v.zip", TWO)));
    expect(done).toMatchObject({ added: 2, pictures: { there: 1, left: 0 } });
    expect(addedWords(done.added, done.from, done.pictures?.there)).toBe("2 notes and 1 picture added from your files");
    expect(restWords(done)).toBe("");
    expect([...disk.keys()]).toEqual(["Pictures/one.png"]);
    // Here already, though their text now names the picture; also when the switch is off by then.
    const again = await planOf(await read(zip("v.zip", TWO)));
    expect([again.adds.length, again.known]).toEqual([0, 2]);
    expect((await planOf(await readNotes([zip("v.zip", TWO)]))).known).toBe(2);
    // Taken back and brought in again, they are the same notes with the same file.
    const before = texts();
    await worker["notes.import.undo.v1"]({ import: done.import }, fake.ctx);
    expect(await picturesStay(done.import, "local:ws_1")).toBe(" The picture stays in your Pictures folder.");
    expect(await picturesStay("i_other", "local:ws_1")).toBe("");
    await bring(await read(zip("v.zip", TWO)));
    expect(texts()).toEqual(before);
    expect([...fake.store.keys()].filter((k) => k.startsWith("note:"))).toHaveLength(2);
    expect(disk.size).toBe(1);
  });

  it("does not show another picture that took the file's place", async () => {
    const { done } = await bring(await read(zip("v.zip", TWO)));
    await worker["notes.import.undo.v1"]({ import: done.import }, fake.ctx);
    disk.set("Pictures/one.png", Buffer.from(png(77)).toString("base64"));
    await bring(await read(zip("v.zip", TWO)));
    expect(texts()[0]).toContain("Pictures/one%202.png");
  });

  it("a picture that fails leaves its name, and never the note", async () => {
    fail = (c) => { if (c.input.name === "one") throw new Error("The disk is full."); };
    const { done } = await bring(await read(zip("v.zip", [["a.md", "# A\n![](one.png)\n![Two](two.png)"], ["one.png", png(1)], ["two.png", png(2)], ["liar.md", "# Liar\n![](liar.png)"], ["liar.png", "GIF? no"]])));
    expect(texts()).toEqual(["# A\n(Picture: one.png)\n![Two](Pictures/two.png)", "# Liar\n(Picture: liar.png)"]);
    expect(restWords(done)).toBe("2 pictures were not kept, so the notes say their names. The disk is full.");
  });

  it("asks once when no picture can be kept, and adds every note", async () => {
    fail = () => { throw Object.assign(new Error("No installed app provides files.picture.keep.v1 here."), { code: "not_found" }); };
    const { done } = await bring(await read(zip("v.zip", OBSIDIAN), zip("w.zip", [["a.md", "# A\n![](1.png) ![](2.png)"], ["1.png", png(1)], ["2.png", png(2)]])));
    expect(mocks.cap).toHaveBeenCalledTimes(1);
    expect(done).toMatchObject({ added: 4, pictures: { there: 0, left: 3 } });
    expect(texts()).toContain("# A\n(Picture: 1.png) (Picture: 2.png)");
    // Without pictures they are the notes an import without pictures adds, and are known as those.
    expect((await planOf(await read(zip("v.zip", OBSIDIAN)))).adds).toEqual([]);
  });

  it("stops between two pictures: what is whole is added and can be taken back, and a second try goes on", async () => {
    const many = Array.from({ length: 6 }, (_, i): ZipItem[] => [[`${i}.md`, `# N${i}\n![](p${i}.png)`], [`p${i}.png`, png(i)]]).flat();
    let stop = false;
    fail = (c) => { if (c.input.name === "p3") stop = true; };
    const { done } = await bring(await read(zip("v.zip", many)), { stopped: () => stop });
    expect(done).toMatchObject({ added: 4, stopped: true });
    expect(restWords(done)).toBe("You stopped it, so the rest was not added.");
    expect((await planOf(await read(zip("v.zip", many)))).adds.map((n) => n.title)).toEqual(["N4", "N5"]);
    stop = true;
    expect((await bring(await read(zip("v.zip", many)), { stopped: () => stop })).done).toMatchObject({ added: 0, stopped: true });
  });

  it("puts nothing in another workspace", async () => {
    fail = () => { mocks.context = { workspace: "local:ws_2" }; };
    await expect(bring(await read(zip("v.zip", [["a.md", "# A\n![](1.png) ![](2.png)"], ["1.png", png(1)], ["2.png", png(2)]])))).rejects.toThrow(/Workspace changed/);
    expect(kept()).toHaveLength(1);
    expect(texts()).toEqual([]);
  });

  it("holds one picture of 500 at a time, and sends Files only a name, never a place", async () => {
    const items = Array.from({ length: 500 }, (_, i): ZipItem[] => [[`n/${i}.md`, `# N${i}\n![[Trip ${i}.png]]`], [`n/Trip ${i}.png`, png(i, 2000)]]).flat();
    let open = 0, most = 0;
    const inner = mocks.cap.getMockImplementation();
    mocks.cap.mockImplementation(async (...args: unknown[]) => { most = Math.max(most, ++open); await Promise.resolve(); open--; return inner?.(...args); });
    const { done } = await bring(await read(zip("v.zip", items)));
    expect(done).toMatchObject({ added: 500, pictures: { there: 500, left: 0 } });
    expect(most).toBe(1);
    expect(kept().every((c) => /^Trip \d+$/.test(c.input.name))).toBe(true);
    const { kept: known, addedAs } = await readMemory("local:ws_1");
    expect([known.size, addedAs.size]).toEqual([500, 500]);
  });
});
