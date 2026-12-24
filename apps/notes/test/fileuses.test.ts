// Where a note points at a file, the note following it, and what must never change or be told (fileuses/refs.ts, serve.ts).
import { describe, expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import { parseFileUses } from "@mini/sdk/fileUses";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { citesPath } from "../src/about/match";
import { KEY_PREFIX, REV_PREFIX, type Note, type Revision } from "../src/core";
import { fileRefs, followMoves, plainPiece, refLine } from "../src/fileuses/refs";
import { MOVES_KEY, readKeptMoves } from "../src/fileuses/serve";

const FILES = { actor: { kind: "app", appId: "dev.mini.files" } as const };
const move = (text: string, from: string, to: string) => followMoves(text, [{ from, to }]);
const refs = (text: string, ...paths: string[]) => fileRefs(text, paths).map((r) => [r.path, r.how, r.line, text.slice(r.from, r.to), ...(r.loose ? ["loose"] : [])]);

describe("where a note points at a file", () => {
  it("finds a picture by its real name, however its address is written", () => {
    expect(refs("Garden\n\n![Beds](Pictures/a%20b.png)\n", "Pictures/a b.png")).toEqual([["Pictures/a b.png", "shows", 2, "Pictures/a%20b.png"]]);
    expect(refs("![x](Pictures/caf%C3%A9%20%281%29.png) ![y](Pictures/café%20%281%29.png)", "Pictures/café (1).png").map((r) => r[1])).toEqual(["shows", "shows"]);
  });
  it("finds links, sources, code spans and the path in words", () => {
    const text = "Plan\nSee [the plan](./docs/plan.md#costs) and [two](<docs/plan.md>).\n> — Source: Rings · papers/my rings.pdf, page 3 · via Reader\nOpen docs/plan.md, or `docs/plan.md`.";
    expect(refs(text, "docs/plan.md", "papers/my rings.pdf")).toEqual([
      ["docs/plan.md", "names", 1, "./docs/plan.md#costs"], ["docs/plan.md", "names", 1, "<docs/plan.md>"],
      ["papers/my rings.pdf", "names", 2, "papers/my rings.pdf"],
      ["docs/plan.md", "names", 3, "docs/plan.md"], ["docs/plan.md", "names", 3, "docs/plan.md"],
    ]);
  });
  it("a folder stands for what is in it, and a picture around a link is still a picture", () => {
    expect(refs("[![a](Pictures/a.png)](docs/a.md)\ndocs/b/c.csv", "Pictures", "docs")).toEqual([["Pictures/a.png", "shows", 0, "Pictures/a.png"], ["docs/a.md", "names", 0, "docs/a.md"], ["docs/b/c.csv", "names", 1, "docs/b/c.csv"]]);
  });
  it("is not taken in by a longer path, the web, code, or a chat called like a file", () => {
    for (const text of ["old/docs/a.md", "docs/a.md.bak", "https://x.example/docs/a.md", "[x](https://x.example/docs/a.md)", "https://x.example/(docs/a.md)", "```\ndocs/a.md\n```", "[x](/docs/a.md)", "[x](../docs/a.md)", "Docs/a.md"]) expect(refs(text, "docs/a.md"), text).toEqual([]);
    expect(move("> — Source: Read a.pdf · via Agent", "Read a.pdf", "b.pdf")).toBe("> — Source: Read a.pdf · via Agent");
  });
  it("says a bare name as a mention only, and a word that is no file not at all", () => {
    expect(refs("Fill in budget.csv today", "budget.csv")).toEqual([["budget.csv", "names", 0, "budget.csv", "loose"]]);
    expect(refs("The Plan is good", "Plan")).toEqual([]);
  });
  const firstLine = (text: string, path: string) => fileRefs(text, [path]).slice(0, 1).map((r) => refLine(text, r)).join();
  it("tells the line as words", () => {
    const text = "- [ ] Read [the plan](docs/plan.md) **first**\n";
    expect(firstLine(text, "docs/plan.md")).toBe("Read the plan first");
    const long = `${"word ".repeat(80)}docs/plan.md ${"more ".repeat(80)}`, line = firstLine(long, "docs/plan.md");
    expect(line).toContain("docs/plan.md");
    expect(line.length).toBeLessThan(170);
  });
  it("knows what every way of writing a path leaves as it is", () => {
    expect(plainPiece("Pictures/a b (1).png")).toBe("Pictures/a");
    expect(plainPiece("日本")).toBe("");
  });
  it("Kept about this finds a picture whose address is encoded, too", () => {
    expect(citesPath("![x](Pictures/a%20b.png)", "Pictures/a b.png")).toBe(true);
    expect(citesPath("![x](Pictures/a%20b.png)", "Pictures/a c.png")).toBe(false);
  });
});

describe("a note following a file", () => {
  it("changes the address and nothing else", () => {
    expect(move("a\n![Beds](Pictures/a%20b.png) and a b.png\r\nz", "Pictures/a b.png", "Pictures/Beds (new).png")).toBe("a\n![Beds](Pictures/Beds%20%28new%29.png) and a b.png\r\nz");
    expect(move("[p](./docs/plan.md#costs \"The plan\") [q](<docs/plan.md>)", "docs/plan.md", "my docs/plan.md")).toBe("[p](./my%20docs/plan.md#costs \"The plan\") [q](<my docs/plan.md>)");
    expect(move("> — Source: Rings · papers/a.pdf, page 3 · via Reader", "papers/a.pdf", "read/a b.pdf")).toBe("> — Source: Rings · read/a b.pdf, page 3 · via Reader");
    expect(move("Open docs/plan.md, or `docs/plan.md`.", "docs/plan.md", "docs/plan 2.md")).toBe("Open docs/plan 2.md, or `docs/plan 2.md`.");
  });
  it("a folder that moved takes what is in it along, with the rest written as it was", () => {
    expect(move("![x](Pictures/caf%C3%A9/a%20b.png) Pictures/list.md [f](Pictures)", "Pictures", "Our photos")).toBe("![x](Our%20photos/caf%C3%A9/a%20b.png) Our photos/list.md [f](Our%20photos)");
  });
  it("leaves words alone that only look like the folder", () => {
    for (const text of ["client/server", "The client/server split, see foo.md", "client", "the client.", "client-side", "my client/", "```\nclient/a.md\n```", "https://x.example/client/a.md"]) expect(move(text, "client", "clients"), text).toBe(text);
    for (const text of ["I like Node.js", "Every project needs a README.md"]) { expect(move(text, "Node.js", "x.js")).toBe(text); expect(move(text, "README.md", "about.md")).toBe(text); }
    // As the address of a link it can only be the file.
    expect(move("[r](README.md)", "README.md", "about.md")).toBe("[r](about.md)");
  });
  it("made twice is made once, and taken back gives the note as it was", () => {
    const text = "![a](Pictures/a%20b.png)\n> — Source: T · Pictures/a b.png\nPictures/c.png", there = move(text, "Pictures", "P (2)");
    expect(move(there, "Pictures", "P (2)")).toBe(there);
    expect(move(there, "P (2)", "Pictures")).toBe(text);
  });
  it("stays quick in a long note with many moves", () => {
    const text = Array.from({ length: 4000 }, (_, i) => `Line ${i} docs/${i}.md [x](docs/${i}.md) ((((( [[[[ `).join("\n").slice(0, 200_000), began = Date.now();
    followMoves(text, Array.from({ length: 200 }, (_, i) => ({ from: `docs/${i}.md`, to: `papers/${i}.md` })));
    expect(Date.now() - began).toBeLessThan(2500);
  });
});

describe("the two actions", () => {
  const note = (id: string, text: string, o: Partial<Note> = {}): Note => ({ id, text, pinned: false, createdAt: 1, updatedAt: 1, ...o });
  const host = (...notes: Note[]) => createTestHost({ manifest, kv: Object.fromEntries(notes.map((n) => [KEY_PREFIX + n.id, n])), caps: { "storage.docs": () => { throw new Error("Unknown capability storage.docs."); }, "shell.sidebar": () => ({ entries: [] }) } });
  const text = (h: ReturnType<typeof host>, id: string) => (h.kv.get(KEY_PREFIX + id) as Note).text;
  const lib = () => host(
    note("n_1", "Garden\n![Beds](Pictures/a%20b.png)\nand Pictures/a b.png again", { updatedAt: 5 }), note("n_2", "List\nLook at Pictures/a b.png", { updatedAt: 9 }),
    note("n_3", "Other"), note("n_4", "Gone\nPictures/a b.png", { trashedAt: 3 }), note("n_5", "Mine\n[b](Pictures/a%20b.png)", { agentAccess: "read" }),
  );

  it("says which notes point at a file, newest first, each once, with the place to open", async () => {
    const h = lib(), raw = await h.run(worker, "notes.file.used.v1", { paths: ["Pictures/a b.png"] }, FILES);
    expect(parseFileUses(raw, ["Pictures/a b.png"])).toEqual(raw);
    expect(raw).toEqual({ total: 3, noun: { one: "note", many: "notes" }, uses: [
      { path: "Pictures/a b.png", id: "n_2", title: "List", how: "names", line: "Look at Pictures/a b.png", open: { view: "main", params: { noteId: "n_2", line: 1 } } },
      { path: "Pictures/a b.png", id: "n_1", title: "Garden", how: "shows", open: { view: "main", params: { noteId: "n_1", line: 1 } } },
      { path: "Pictures/a b.png", id: "n_5", title: "Mine", how: "names", line: "b", open: { view: "main", params: { noteId: "n_5", line: 1 } } },
    ] });
    expect(h.calls.some((c) => c.op === "set")).toBe(false);
  });

  it("moves them, keeps the version before, and says how many; the notes that say nothing of it are not touched", async () => {
    const h = lib(), other = JSON.stringify(h.kv.get(`${KEY_PREFIX}n_3`)), gone = text(h, "n_4");
    const input = { moves: [{ from: "Pictures/a b.png", to: "Pictures/Beds.png" }] };
    expect(await h.run(worker, "notes.file.moved.v1", input, FILES)).toEqual({ changed: 3, noun: { one: "note", many: "notes" } });
    expect(text(h, "n_1")).toBe("Garden\n![Beds](Pictures/Beds.png)\nand Pictures/Beds.png again");
    expect((h.kv.get(`${REV_PREFIX}n_1`) as Revision[]).at(-1)?.text).toContain("Pictures/a%20b.png");
    // Kept from agents, not from the person's own move, and still kept from agents afterwards.
    expect(h.kv.get(`${KEY_PREFIX}n_5`)).toMatchObject({ text: "Mine\n[b](Pictures/Beds.png)", agentAccess: "read" });
    expect(JSON.stringify(h.kv.get(`${KEY_PREFIX}n_3`))).toBe(other);
    expect(text(h, "n_4")).toBe(gone);
    expect(readKeptMoves(h.kv.get(MOVES_KEY))).toMatchObject([{ moves: input.moves }]);
    expect(await h.run(worker, "notes.file.moved.v1", input, FILES)).toMatchObject({ changed: 0 });
  });

  it("a note saved while it follows is read again, so what was just written stays", async () => {
    const h = host(note("n_1", "Pictures/a.png")), cap = h.ctxFor(FILES);
    let reads = 0;
    const ctx = { ...cap, cap: (async (id: string, op: string, args: { key?: string }) => {
      const out = await cap.cap(id, op, args);
      // Someone saves right after the first read of this one note.
      if (op === "get" && args.key === `${KEY_PREFIX}n_1` && ++reads === 1) h.kv.set(`${KEY_PREFIX}n_1`, note("n_1", "Pictures/a.png and new words", { updatedAt: 2 }));
      return out;
    }) as typeof cap.cap };
    expect(await worker["notes.file.moved.v1"]({ moves: [{ from: "Pictures/a.png", to: "b.png" }] }, ctx)).toMatchObject({ changed: 1 });
    expect(text(h, "n_1")).toBe("b.png and new words");
  });

  it("tells nobody else what the notes hold, and lets nobody else move anything", async () => {
    const h = lib(), before = JSON.stringify([...h.kv]);
    for (const caller of [{ actor: { kind: "user" } }, { actor: { kind: "agent", appId: "dev.mini.agent" } }, { actor: { kind: "external", name: "x" } }, { actor: { kind: "app", appId: "dev.mini.reader" } }, { ...FILES, task: "run_1" }] as never[]) {
      expect(await h.run(worker, "notes.file.used.v1", { paths: ["Pictures/a b.png"] }, caller)).toEqual({ uses: [], total: 0 });
      await expect(h.run(worker, "notes.file.moved.v1", { moves: [{ from: "Pictures/a b.png", to: "x.png" }] }, caller)).rejects.toMatchObject({ code: "forbidden" });
    }
    expect(await h.run(worker, "notes.file.used.v1", { paths: ["../x"] }, FILES)).toEqual({ uses: [], total: 0 });
    for (const moves of [[], [{ from: "a", to: "../b" }], [{ from: "a", to: "b" }, { from: "b", to: "c" }]]) await expect(h.run(worker, "notes.file.moved.v1", { moves }, FILES)).rejects.toMatchObject({ code: "invalid_input" });
    expect(JSON.stringify([...h.kv])).toBe(before);
  });
});
