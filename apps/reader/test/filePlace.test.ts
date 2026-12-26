// A PDF opened from the computer comes back to the page it was left at (filePlace.ts), known by its bytes alone.
import { beforeEach, expect, it, vi } from "vitest";
import type { PdfDocument } from "../src/pdf";

const h = vi.hoisted(() => ({ kv: new Map<string, unknown>(), workspace: "ws-a" as string | undefined, down: false, pages: 300 }));
vi.mock("@mini/sdk", () => ({ mini: {
  get context() { return h.workspace ? { workspace: h.workspace } : undefined; },
  typed: () => ({ call: async (name: string) => { throw new Error(`the library was asked: ${name}`); } }),
  kv: {
    get: async (k: string) => { if (h.down) throw new Error("storage is down"); return structuredClone(h.kv.get(k)); },
    set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); },
    compareExchange: async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(h.kv.get(k)) !== JSON.stringify(was)) return false; h.kv.set(k, structuredClone(next)); return true; },
  },
} }));
vi.mock("../src/pdf", async (load) => ({
  ...await load<typeof import("../src/pdf")>(),
  openPdf: async () => ({
    numPages: h.pages, getMetadata: async () => ({ info: { Title: "Private title" } }), getOutline: async () => null, destroy: async () => {},
    getPage: async () => ({ getViewport: () => ({ width: 600, height: 800 }), getTextContent: async () => ({ items: [], styles: {} }), cleanup: () => {} }),
  }) as unknown as PdfDocument,
}));
import { FilePlaces, fileKey, MAX_FILES, readFiles } from "../src/filePlace";
import { ReaderSession } from "../src/session";

const file = (words: string, name = "manual.pdf") => new File([words], name, { type: "application/pdf" });
const kept = (ws = "ws-a") => readFiles(h.kv.get(fileKey(ws)));
/** Read `f` to `page` and close it, as one visit. */
async function visit(f: File, page?: number) {
  const s = new ReaderSession();
  await s.openFile(f);
  const { status, page: at, rotation } = s.state;
  if (page) s.goto(page);
  s.close();
  await vi.waitFor(() => { if (page && page > 1 && !h.down && h.workspace) expect(kept(h.workspace)[0]?.page).toBe(page); });
  return { status, at, rotation };
}

beforeEach(() => { h.kv.clear(); h.workspace = "ws-a"; h.down = false; h.pages = 300; });

it("opens the same file where it was left, under another name too, and another file at its start", async () => {
  expect((await visit(file("the manual"), 212)).at).toBe(1);
  expect((await visit(file("the manual", "Downloads copy (2).pdf"))).at).toBe(212);
  expect((await visit(file("another manual"))).at).toBe(1);
});

it("comes back turned the way it was", async () => {
  const s = new ReaderSession();
  await s.openFile(file("a scan"));
  s.setRotation(90); s.close();
  await vi.waitFor(() => expect(kept()).toHaveLength(1));
  expect(await visit(file("a scan"))).toMatchObject({ at: 1, rotation: 90 });
});

it("stores no name, title or words, and only in the workspace it was read in", async () => {
  await visit(file("the manual"), 9);
  const stored = JSON.stringify([...h.kv]);
  for (const word of ["manual", "Private", "title"]) expect(stored).not.toContain(word);
  h.workspace = "ws-b";
  expect((await visit(file("the manual"))).at).toBe(1);
});

it("keeps nothing for a file left on its first page, and lets go of one taken back there", async () => {
  await visit(file("one"), 1);
  expect(kept()).toEqual([]);
  await visit(file("one"), 5);
  await visit(file("one"), 1);
  await vi.waitFor(() => expect(kept()).toEqual([]));
});

it("opens at the first page when storage is down, when no workspace is named, and when the pages do not match", async () => {
  await visit(file("the manual"), 40);
  h.down = true;
  expect(await visit(file("the manual"), 41)).toMatchObject({ status: "ready", at: 1 });
  h.down = false; h.workspace = undefined;
  expect(await visit(file("the manual"))).toMatchObject({ status: "ready", at: 1 });
  h.workspace = "ws-a"; h.pages = 12;
  expect((await visit(file("the manual"))).at).toBe(1);
});

it("keeps what another window saved meanwhile, and only so many files", async () => {
  const id = (n: number) => n.toString(16).padStart(32, "0");
  const store = { get: async (k: string) => h.kv.get(k), set: async (k: string, v: unknown) => { h.kv.set(k, v); } };
  for (let i = 0; i < MAX_FILES + 3; i++) await new FilePlaces(store, "ws-a", Promise.resolve(id(i)), () => i).save({ page: 2, pages: 3, rotation: 0 });
  expect(kept()).toHaveLength(MAX_FILES);
  expect(kept()[0]?.id).toBe(id(MAX_FILES + 2));
  let first = true;
  const raced = { ...store, compareExchange: async (k: string, _was: unknown, next: unknown) => {
    if (first) { first = false; h.kv.set(k, [{ id: id(999), page: 3, pages: 3, rotation: 0, at: 5000 }]); return false; }
    h.kv.set(k, next); return true;
  } };
  await new FilePlaces(raced, "ws-a", Promise.resolve(id(7)), () => 6000).save({ page: 3, pages: 3, rotation: 0 });
  expect(kept().map((k) => k.id)).toEqual([id(7), id(999)]);
  expect(readFiles([{ id: "x", page: 1, pages: 1, at: 1 }, { id: id(1), page: 9, pages: 3, at: 1 }, null])).toEqual([]);
});

it("can say on closing which page opening it again comes back to, and nothing for one left at its start", async () => {
  const s = new ReaderSession();
  await s.openFile(file("the manual"));
  expect(s.comesBackAt()).toBe(0);
  s.goto(9);
  expect(s.comesBackAt()).toBe(9);
  s.close();
  expect(s.comesBackAt()).toBe(0);
});
