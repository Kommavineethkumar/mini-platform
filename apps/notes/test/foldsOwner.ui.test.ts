// @vitest-environment happy-dom
// Preview folds' visit and write ownership: a mounted hook with a fictional note and in-memory layout preference only.
import { h, render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { foldsOf } from "../src/parts/folds";
import { useFolds } from "../src/parts/useFolds";

const f = vi.hoisted(() => ({
  book: {} as unknown,
  reads: [] as { key: string; workspace?: string }[],
  writes: [] as { key: string; value: unknown; workspace?: string }[],
  nextRead: null as null | { started: boolean; until: Promise<void> },
  nextWrite: null as null | { started: boolean; until: Promise<void> },
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "fictional-workspace" },
    kv: {
      get: async (key: string, workspace?: string) => {
        f.reads.push({ key, workspace });
        const value = structuredClone(f.book), wait = f.nextRead;
        f.nextRead = null;
        if (wait) { wait.started = true; await wait.until; }
        return value;
      },
      set: async (key: string, value: unknown, workspace?: string) => {
        const copy = structuredClone(value), wait = f.nextWrite;
        f.writes.push({ key, value: copy, workspace });
        f.nextWrite = null;
        if (wait) { wait.started = true; await wait.until; }
        f.book = copy;
      },
    },
  },
}));

const WS = "fictional-workspace", NOTE = "# Fictional note\n\nIntro.\n\n## Plan\nOne.\n\n## Costs\nTwo.\n\n## Thanks\nThree.";
const marks = foldsOf(NOTE);
const root = document.createElement("div");
function Probe({ on, id }: { on: boolean; id: string }) {
  const previewRef = useRef<HTMLDivElement>(null);
  const fold = useFolds({ on, noteId: id, workspace: WS, text: NOTE, mode: "preview", looking: null, previewRef });
  return h("div", { ref: previewRef }, marks.flatMap((m) => {
    const state = fold.view?.at(m.line);
    return state ? [h("button", { key: m.key, "aria-label": m.key, "aria-expanded": String(!state.folded), onClick: () => fold.view?.toggle(m.line) }, m.key)] : [];
  }));
}
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await Promise.resolve(); }); };
const show = async (on: boolean, id = "note-a") => { await act(async () => { render(h(Probe, { on, id }), root); }); await settle(); };
const closed = () => [...root.querySelectorAll("button[aria-expanded=false]")].map((b) => b.getAttribute("aria-label"));
const press = async (key: string) => {
  const b = root.querySelector<HTMLButtonElement>(`button[aria-label="${key}"]`);
  expect(b).toBeTruthy();
  await act(async () => b?.click()); await settle();
};
const hold = (kind: "nextRead" | "nextWrite") => {
  let release = () => {};
  const waiting = { started: false, until: new Promise<void>((r) => { release = r; }) };
  f[kind] = waiting;
  return { waiting, release };
};
const release = async (h: ReturnType<typeof hold>) => { await act(async () => h.release()); await settle(); };
const book = (id: string, keys: string[]) => ({ [id]: { keys, at: 1 } });

beforeEach(() => {
  f.book = {}; f.reads = []; f.writes = []; f.nextRead = f.nextWrite = null;
  document.body.append(root);
});
afterEach(async () => {
  expect([...f.reads, ...f.writes].every((c) => c.key === "folds" && c.workspace === WS)).toBe(true);
  await act(async () => { render(null, root); }); await settle(); root.remove();
});

it.each([
  { name: "another pane folded a different heading", stored: book("note-a", ["Costs"]), expected: ["Costs"] },
  { name: "another pane opened all headings", stored: {}, expected: [] },
])("reopens the authoritative fold preference after Off when $name", async ({ stored, expected }) => {
  f.book = book("note-a", ["Plan"]);
  await show(true);
  expect(closed()).toEqual(["Plan"]);
  await show(false);
  expect(root.querySelector("button")).toBeNull();
  const before = f.reads.length;
  f.book = stored; // Fictional other pane's already-persisted preference.
  await show(true);
  expect(f.reads).toHaveLength(before + 1);
  expect(closed()).toEqual(expected);
  expect(f.writes).toEqual([]);
});

it("a reopening waits for its own earlier deliberate folds, in order and without another write", async () => {
  await show(true);
  const write = hold("nextWrite");
  try {
    await press("Plan");
    expect(write.waiting.started).toBe(true);
    expect(closed()).toEqual(["Plan"]);
    await press("Costs");
    expect(closed()).toEqual(["Plan", "Costs"]);
    expect(f.writes).toHaveLength(1);
    expect(f.book).toEqual({});
    await show(false);
    const before = f.reads.length;
    await show(true);
    expect(f.reads).toHaveLength(before);
    await release(write);
    expect(f.reads).toHaveLength(before + 2); // The second deliberate write, then the fresh visit read.
    expect(closed()).toEqual(["Plan", "Costs"]);
    expect(f.writes.map((w) => w.value)).toEqual([
      expect.objectContaining({ "note-a": expect.objectContaining({ keys: ["Plan"] }) }),
      expect.objectContaining({ "note-a": expect.objectContaining({ keys: ["Plan", "Costs"] }) }),
    ]);
    expect(f.book).toMatchObject({ "note-a": { keys: ["Plan", "Costs"] } });
  } finally { write.release(); }
});

it("no new fold read starts after a waiting visit is turned Off again", async () => {
  await show(true);
  const write = hold("nextWrite");
  try {
    await press("Plan");
    expect(write.waiting.started).toBe(true);
    await show(false);
    const before = f.reads.length;
    await show(true);
    await show(false);
    await release(write);
    expect(f.reads).toHaveLength(before);
    expect(f.writes).toHaveLength(1);
    expect(root.querySelector("button")).toBeNull();
  } finally { write.release(); }
});

it("an unrelated note can read its folds while an earlier deliberate write waits", async () => {
  f.book = book("note-b", ["Costs"]);
  await show(true, "note-a");
  const write = hold("nextWrite");
  try {
    await press("Plan");
    expect(write.waiting.started).toBe(true);
    await show(true, "note-b");
    expect(closed()).toEqual(["Costs"]);
    await release(write);
    expect(closed()).toEqual(["Costs"]);
    expect(f.book).toMatchObject({ ...book("note-b", ["Costs"]), "note-a": { keys: ["Plan"] } });
    expect(f.writes).toHaveLength(1);
  } finally { write.release(); }
});

it("a newer deliberate fold survives the held initial preference of this visit", async () => {
  f.book = book("note-a", ["Plan"]);
  const read = hold("nextRead");
  try {
    await show(true);
    expect(read.waiting.started).toBe(true);
    expect(closed()).toEqual([]);
    await press("Costs");
    expect(closed()).toEqual(["Costs"]);
    await release(read);
    expect(closed()).toEqual(["Costs"]);
    expect(f.book).toMatchObject({ "note-a": { keys: ["Costs"] } });
    expect(f.writes).toHaveLength(1);
  } finally { read.release(); }
});

it("a retired read cannot repaint a newer visit for the same note", async () => {
  f.book = book("note-a", ["Plan"]);
  const read = hold("nextRead");
  try {
    await show(true);
    expect(read.waiting.started).toBe(true);
    await show(false);
    f.book = book("note-a", ["Costs"]);
    await show(true);
    expect(closed()).toEqual(["Costs"]);
    await release(read);
    expect(closed()).toEqual(["Costs"]);
    expect(f.writes).toEqual([]);
  } finally { read.release(); }
});
