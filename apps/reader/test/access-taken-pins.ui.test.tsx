// @vitest-environment happy-dom
// What it can touch, round one hundred and twenty-four (round one hundred and fifteen's gap): the pinned PDFs' rows in Mini's
// sidebar while the person has the Reader's workspace folder taken back. Nothing is asked of the folder; each row keeps what it
// last showed and leads with why it is not checked; put back, the files are checked again.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  context: { account: "fixture-account", workspace: "local:one" },
  listeners: new Map<string, Set<(v: unknown) => void>>(),
  calls: [] as { op: string; path: string }[],
  answer: (() => undefined) as (op: string) => Error | undefined,
  kv: new Map<string, unknown>(),
  rows: [] as { id: string; subtitle?: string; actions: { id: string }[] }[][],
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    context: fx.context, theme: "light", view: { params: {}, slot: "full-page" },
    on: (name: string, callback: (v: unknown) => void) => {
      const set = fx.listeners.get(name) ?? new Set();
      fx.listeners.set(name, set);
      set.add(callback);
      return () => { set.delete(callback); };
    },
    handle: () => () => {}, ui: { setTitle: () => {}, toast: () => {}, openView: () => {} }, intents: { initial: () => null },
    fs: {
      stat: async (path: string) => {
        fx.calls.push({ op: "stat", path });
        const e = fx.answer("stat");
        if (e) throw e;
        if (path.includes("gone")) throw Object.assign(new Error("not found"), { code: "not_found" });
        return { kind: "file", size: 100, mtime: 1 };
      },
      read: async (path: string) => { fx.calls.push({ op: "whole", path }); throw new Error("not read in these tests"); },
    },
    kv: {
      get: async (k: string, ws?: string) => fx.kv.get(`${ws}|${k}`),
      set: async (k: string, v: unknown, ws?: string) => { fx.kv.set(`${ws}|${k}`, v); },
    },
    sidebar: { set: async (rows: never[]) => { fx.rows.push(rows); return 0; }, on: () => () => {} },
    typed: () => ({ call: async (name: string) => (name === "reader.library.list.v1" ? { documents: [] } : {}) }),
  },
}));
vi.mock("../src/view/PageScroller", () => ({ PageScroller: () => <p>Pages</p> }));

import { App } from "../src/App";
import { FOLDER_CAP } from "../src/accessTaken";
import { placesKey } from "../src/place";

const root = document.createElement("div");
const refusal = () => Object.assign(new Error("Reader is not allowed to do that."), { code: "capability_not_granted" });
const tell = (name: string, v: unknown) => act(() => { for (const fn of fx.listeners.get(name) ?? []) fn(v); });
const word = (lost: string[], back: string[] = []) => tell("access", { lost, back });
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0)); });
const stats = () => fx.calls.filter((c) => c.op === "stat");
const lines = () => (fx.rows.at(-1) ?? []).map((r) => [r.id, r.subtitle]);
const spot = (size: number) => ({ v: 1, page: 1, y: 0, view: "page", fit: "width", zoom: 1, words: "", doc: { size, mtime: 1, pages: 3 }, at: 1 });
const pin = (path: string, size?: number) => ({ path, title: path, at: 1, ...(size ? { spot: spot(size) } : {}) });
const seed = (ws: string, pins: unknown[]) => { fx.kv.set(`${ws}|${placesKey(ws)}`, { v: 1, pins }); };

beforeEach(() => {
  document.body.append(root);
  fx.context.workspace = "local:one";
  fx.calls.length = 0; fx.answer = () => undefined; fx.kv.clear(); fx.rows.length = 0;
  seed("local:one", [pin("books/kept.pdf", 100), pin("books/moved.pdf", 99), pin("books/gone.pdf", 100)]);
});
afterEach(async () => {
  // The session lives for the module: put the folder back so the next test starts allowed.
  fx.context.workspace = "local:one";
  await word([], [FOLDER_CAP]);
  await act(() => render(null, root));
  root.remove();
  fx.listeners.clear();
});

async function mount() {
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(fx.rows.length).toBeGreaterThan(0));
  await settle();
}
const CHECKED = [
  ["books/gone.pdf", "Not in the folder now · books"],
  ["books/moved.pdf", "Changed since your spot · books"],
  ["books/kept.pdf", "books"],
];

describe("the pinned PDFs' rows when the folder is taken back", () => {
  it("asks the folder nothing, keeps what each row showed and says why; put back, checks them again", async () => {
    await mount();
    expect(lines()).toEqual(CHECKED);
    expect(stats()).toHaveLength(3);
    fx.calls.length = 0;
    await word([FOLDER_CAP]);
    await settle();
    expect(stats()).toEqual([]);
    const held = "Not checked: access was taken back";
    expect(lines()).toEqual(CHECKED.map(([id, line]) => [id, `${held} · ${line}`]));
    // The kept state stays: the moved row still offers to forget its moved spot, the missing one only Unpin and spot.
    expect(fx.rows.at(-1)?.find((r) => r.id === "books/moved.pdf")?.actions.map((a) => a.id)).toContain("forgetSpot");
    expect(fx.rows.at(-1)?.find((r) => r.id === "books/gone.pdf")?.actions.map((a) => a.id)).not.toContain("place");
    // A refresh while taken (another workspace's word coming back here) still asks nothing.
    await tell("context", {});
    await settle();
    expect(stats()).toEqual([]);
    expect(lines()[0]?.[1]).toContain(held);

    await word([], [FOLDER_CAP]);
    await settle();
    expect(stats()).toHaveLength(3);
    expect(lines()).toEqual(CHECKED);
  });

  it("ignores a word about another area", async () => {
    await mount();
    fx.calls.length = 0;
    const published = fx.rows.length;
    await word(["storage.kv", "portal.api"]);
    await settle();
    expect(stats()).toEqual([]);
    expect(fx.rows.length).toBe(published);
    expect(lines()).toEqual(CHECKED);
  });

  it("says Reader is not allowed, asked once, when the folder refuses the check with no word", async () => {
    fx.answer = (op) => (op === "stat" ? refusal() : undefined);
    await mount();
    await vi.waitFor(() => expect(lines()[0]?.[1]).toContain("Not checked: Reader is not allowed to read the folder"));
    expect(stats()).toHaveLength(3);
    expect(root.querySelector<HTMLElement>("[data-access-taken]")?.dataset.accessTaken).toBe("refusal");
    expect(JSON.stringify(fx.rows)).not.toContain("not allowed to do that");
  });

  it("checks the pins of another workspace, where the folder was not taken", async () => {
    seed("local:two", [pin("notes/two.pdf", 100)]);
    await mount();
    await word([FOLDER_CAP]);
    await settle();
    fx.calls.length = 0;
    fx.context.workspace = "local:two";
    await tell("context", {});
    await settle();
    expect(stats().map((c) => c.path)).toEqual([expect.stringContaining("notes/two.pdf")]);
    expect(lines()).toEqual([["notes/two.pdf", "notes"]]);
    fx.calls.length = 0;
    fx.context.workspace = "local:one";
    await tell("context", {});
    await settle();
    expect(stats()).toEqual([]);
    expect(lines()[0]?.[1]).toContain("Not checked: access was taken back");
  });
});
