// The index of a folder's definitions: its limits, what it says it left out, and that what it knows never outlives the file it came from.
import { describe, expect, it } from "vitest";
import { type Entry, NameIndex, mayHave, wordsOf } from "../src/names/index";
import { findNames } from "../src/names/names";

function disk(files: Record<string, string>, limits?: { files?: number; bytes?: number; ms?: number }) {
  const at = new Map(Object.entries(files).map(([p, text]) => [p, { text, mtime: 1 }])), reads: string[] = [], held = new Map<string, () => void>(), clock = { now: 1_000 };
  const index = new NameIndex({
    list: async (dir) => { const out = new Map<string, Entry>(), pre = dir ? `${dir}/` : ""; for (const [p, f] of at) if (p.startsWith(pre)) { const rest = p.slice(pre.length), s = rest.indexOf("/"); out.set(s < 0 ? rest : rest.slice(0, s), s < 0 ? { name: rest, kind: "file", size: f.text.length, mtime: f.mtime } : { name: rest.slice(0, s), kind: "dir", size: 0, mtime: 0 }); } return [...out.values()]; },
    read: async (p) => { reads.push(p); const f = at.get(p); if (held.has(p)) await new Promise<void>((ok) => held.set(p, ok)); if (!f) throw new Error("gone"); return f.text; },
    skipDir: (n) => n === "node_modules" || n === "dist", now: () => clock.now, rest: async () => {},
  }, limits);
  return { index, reads, clock, held, write: (p: string, text: string) => at.set(p, { text, mtime: (at.get(p)?.mtime ?? 1) + 1 }), remove: (p: string) => at.delete(p) };
}
const paths = (d: ReturnType<typeof disk>, name: string) => d.index.of(name).map((h) => h.path).sort();

describe("the index of a folder", () => {
  it("reads nothing until it is asked, then each file once, without what is ignored or made", async () => {
    const d = disk({ "a.ts": "export function go() {}", "node_modules/x/a.ts": "export function go() {}", "dist/a.js": "function go() {}", "b.min.js": "function go(){}", "c.txt": "function go() {}", "g.ts": "// @generated\nexport function go() {}" });
    expect(d.reads).toEqual([]);
    await Promise.all([d.index.build(), d.index.build()]);
    expect(d.reads.sort()).toEqual(["a.ts", "b.min.js", "g.ts"]);
    expect(paths(d, "go")).toEqual(["a.ts"]);
    expect(d.index.now()).toMatchObject({ state: "ready", note: null });
  });
  it("reads what is near first, and says how many it read when it stops at a limit", async () => {
    const files = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`far/f${i}.ts`, `export const x${i} = 1;`]));
    const d = disk({ ...files, "near/a.ts": "export const here = 1;", "near/b.test.ts": "export const later = 1;" }, { files: 5 });
    await d.index.build("near/z.ts");
    expect(d.reads[0]).toBe("near/a.ts");
    expect(d.reads).toHaveLength(5);
    expect(d.index.now().note).toBe("Only the first 5 files were read.");
    const slow = disk(files, { ms: 100 });
    const tick = setInterval(() => { slow.clock.now += 60; }, 0);
    await slow.index.build(); clearInterval(tick);
    expect(slow.index.now().state).toBe("ready");
    const big = disk({ "a.ts": "x".repeat(600), "b.ts": "y".repeat(600) }, { bytes: 1_000 });
    await big.index.build();
    expect(big.index.now().note).toBe("Only the first 1 files were read.");
  });
  it("follows a file that changed, came, went", async () => {
    const d = disk({ "a.ts": "export const one = 1;", "b.ts": "export const two = 1;" });
    await d.index.build();
    d.write("a.ts", "export const uno = 1;"); d.index.touch("a.ts");
    await d.index.fresh();
    expect([paths(d, "one"), paths(d, "uno")]).toEqual([[], ["a.ts"]]);
    d.write("c.ts", "export const three = 1;"); d.remove("b.ts"); d.index.stale(); d.clock.now += 60_000;
    await d.index.fresh();
    expect([paths(d, "two"), paths(d, "three")]).toEqual([[], ["c.ts"]]);
    // Nobody told: seen by its time once the last look is old, not before.
    d.write("a.ts", "export const eins = 1;");
    await d.index.fresh();
    expect(paths(d, "uno")).toEqual(["a.ts"]);
    d.clock.now += 60_000; await d.index.fresh();
    expect([paths(d, "uno"), paths(d, "eins")]).toEqual([[], ["a.ts"]]);
    expect(d.reads.filter((p) => p === "c.ts")).toHaveLength(1);
  });
  it("takes in what is typed and not saved", async () => {
    const d = disk({ "a.ts": "export const one = 1;" });
    await d.index.build();
    d.index.put("a.ts", "export const typed = 1;"); d.index.put("new.ts", "export const fresh = 1;");
    expect([paths(d, "one"), paths(d, "typed"), paths(d, "fresh")]).toEqual([[], ["a.ts"], ["new.ts"]]);
  });
  it("a folder that was left puts nothing back when its last read lands", async () => {
    const d = disk({ "a.ts": "export const one = 1;" });
    d.held.set("a.ts", () => {});
    const built = d.index.build();
    await new Promise((r) => setTimeout(r, 5));
    d.index.close(); d.held.get("a.ts")?.();
    await built;
    expect(d.index.of("one")).toEqual([]);
    expect(d.index.size()).toEqual({ files: 0, names: 0 });
  });
  it("a folder that cannot be listed can be tried again", async () => {
    let down = true;
    const index = new NameIndex({ list: async () => { if (down) throw new Error("no"); return [{ name: "a.ts", kind: "file", size: 5, mtime: 1 }]; }, read: async () => "export const one = 1;", skipDir: () => false, now: () => 1, rest: async () => {} });
    await expect(index.build()).rejects.toThrow("no");
    expect(index.now().state).toBe("failed");
    down = false; await index.build();
    expect(index.of("one")).toHaveLength(1);
  });
});

describe("which files may hold a word", () => {
  it("never says no to a word that is there, and seldom yes to one that is not", () => {
    const words = Array.from({ length: 800 }, (_, i) => `word${i}_${(i * 7919) % 1000}`), w = wordsOf(words.join(" + "));
    expect(words.every((x) => mayHave(w, x))).toBe(true);
    expect(Array.from({ length: 1_000 }, (_, i) => `other${i}`).filter((x) => mayHave(w, x)).length).toBeLessThan(80);
    expect(mayHave(wordsOf(".fif-file { }"), "fif-file")).toBe(true);
    expect(mayHave(wordsOf("naïve größe"), "größe")).toBe(true);
  });
});

describe("finding a name by its letters", () => {
  it("puts what is written like it first, functions before what only has the name, and says each once", async () => {
    const d = disk({ "a.ts": "export function openFile() {}\nexport interface Row { openFile: boolean }\nexport function overflowPile() {}\nfunction x() { const openFiles = () => 1; }", "b/openFile.test.ts": "export function openFile() {}", "c.md": "# Open file\n" });
    await d.index.build();
    expect(findNames(d.index, "opfi", "a.ts").map((f) => `${f.kind} ${f.name} ${f.path}`)).toEqual(["function openFile a.ts", "function openFiles a.ts", "function openFile b/openFile.test.ts", "heading Open file c.md", "property openFile a.ts"]);
    expect(findNames(d.index, "o", "a.ts")[0]?.name).toBe("openFile");
    expect(findNames(d.index, "zzz", "")).toEqual([]);
    expect(findNames(d.index, "  ", "")).toEqual([]);
  });
});
