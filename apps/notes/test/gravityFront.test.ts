// @vitest-environment happy-dom
// Gravity in Notes (sidebar.html#gravity, "you open ADMP audit design, and Elasticsearch bulk API is cited in it"): what Notes
// tells the shell about the open note (ids, its title and the pages its links point to, never its words), when, and only
// while the shell says the lab is on. The shell's half: ui/shell/src/state/gravityFront.test.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", () => ({ mini: { on: () => () => {} } }));
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { FRONT_MAX_PAGES, FRONT_SETTLE_MS, GRAVITY_COMMAND, GRAVITY_FRONT, frontOf, frontTeller, gravityLab, linkedPages, useGravityFront, watchGravity } from "../src/gravityFront";
import type { Note } from "../src/core";

const note = (text: string, extra: Partial<Note> = {}): Note => ({ id: "n_1", text, pinned: false, createdAt: 1, updatedAt: 1, ...extra });
const AUDIT = "# ADMP audit design\nWe batch writes like [the bulk API](https://www.elastic.co/guide/bulk?lang=en#format).\nSecret plan: none.";

afterEach(() => { gravityLab.set(false); vi.useRealTimers(); });

describe("the shell's word on Gravity", () => {
  it("follows labs.gravity and nothing else", () => {
    let cb: ((c: { name: string; args?: unknown }) => void) | undefined;
    const off = watchGravity({ on: ((_ev: string, fn: typeof cb) => { cb = fn; return () => { cb = undefined; }; }) as never });
    cb?.({ name: "labs.kin", args: { on: true } });
    expect(gravityLab.on).toBe(false);
    cb?.({ name: GRAVITY_COMMAND, args: { on: true } });
    expect(gravityLab.on).toBe(true);
    cb?.({ name: GRAVITY_COMMAND, args: { on: "yes" } });
    expect(gravityLab.on).toBe(false);
    off();
  });
});

describe("linkedPages", () => {
  it("keeps origin and path of each web link once, in the order written", () => {
    const text = "See https://elastic.co/guide/bulk, then (https://a.example/x_(y)) and <https://b.example/p/>.\n[again](https://www.elastic.co/guide/bulk/) mailto:me@x.y ftp://c.example";
    expect(linkedPages(text)).toEqual(["https://elastic.co/guide/bulk", "https://a.example/x_(y)", "https://b.example/p"]);
  });

  it("associates the exact cited tabs when a URL path legitimately ends in Markdown punctuation", () => {
    const text = "[Build output](https://docs.example/build_) and (https://docs.example/releases/~). See https://docs.example/files/*.";
    expect(linkedPages(text)).toEqual(["https://docs.example/build_", "https://docs.example/releases/~", "https://docs.example/files/*"]);
  });

  it("still leaves paired Markdown emphasis around a bare link out of the tab match", () => {
    expect(linkedPages("**https://docs.example/one** _https://docs.example/two_ ~~https://docs.example/three~~.")).toEqual([
      "https://docs.example/one", "https://docs.example/two", "https://docs.example/three",
    ]);
  });

  it("stops at so many pages", () => {
    const text = Array.from({ length: 60 }, (_, i) => `https://e.example/${i}`).join(" ");
    expect(linkedPages(text)).toHaveLength(FRONT_MAX_PAGES);
  });
});

describe("frontOf", () => {
  it("tells the id, the title, the pages and the tab it was saved from, never the note's words", () => {
    const f = frontOf(note(AUDIT, { source: { appId: "dev.mini.browser", id: "tab-7" } }), AUDIT, true);
    expect(f).toEqual({ id: "n_1", title: "ADMP audit design", pages: ["https://elastic.co/guide/bulk"], tabs: ["tab-7"] });
    expect(JSON.stringify(f)).not.toMatch(/Secret|batch|lang=en|format/);
  });

  it("tells nothing for no note, a note in Trash, a team note, or one that relates to no tab", () => {
    expect(frontOf(null, AUDIT, true)).toBeNull();
    expect(frontOf(note(AUDIT, { trashedAt: 5 }), AUDIT, true)).toBeNull();
    expect(frontOf(note(AUDIT), AUDIT, false)).toBeNull();
    expect(frontOf(note("Plain words"), "Plain words", true)).toBeNull();
    // A source from another app is not a tab.
    expect(frontOf(note("x", { source: { appId: "dev.mini.reader", id: "r1" } }), "x", true)).toBeNull();
  });
});

describe("frontTeller", () => {
  it("posts only when what it would say changed", () => {
    const posts: unknown[] = [];
    const tell = frontTeller((m) => posts.push(m));
    tell(null);
    const f = { id: "n_1", title: "A", pages: ["https://a.example"], tabs: [] };
    tell(f); tell({ ...f });
    tell(null);
    expect(posts).toEqual([{ type: GRAVITY_FRONT, note: f }, { type: GRAVITY_FRONT, note: null }]);
  });
});

describe("useGravityFront", () => {
  const posts: unknown[] = [];
  const post = (m: unknown) => { posts.push(m); };
  function View({ n, text, personal = true }: { n: Note | null; text: string; personal?: boolean }) {
    useGravityFront(n, text, personal, post);
    return null;
  }

  it("says nothing with the lab off, tells at once when it turns on or a note opens, and after typing rests", () => {
    vi.useFakeTimers();
    posts.length = 0;
    const root = document.createElement("div");
    const a = note(AUDIT);
    act(() => render(h(View, { n: a, text: AUDIT }), root));
    expect(posts).toEqual([]);
    act(() => gravityLab.set(true));
    expect(posts).toEqual([{ type: GRAVITY_FRONT, note: { id: "n_1", title: "ADMP audit design", pages: ["https://elastic.co/guide/bulk"], tabs: [] } }]);
    // Typing a new link: told once the text rests.
    const more = `${AUDIT}\nhttps://c.example/queue`;
    act(() => render(h(View, { n: a, text: more }), root));
    expect(posts).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(FRONT_SETTLE_MS); });
    expect(posts.at(-1)).toMatchObject({ note: { pages: ["https://elastic.co/guide/bulk", "https://c.example/queue"] } });
    // Another note with no links: told at once that nothing relates.
    const b = { ...note("Groceries"), id: "n_2" };
    act(() => render(h(View, { n: b, text: "Groceries" }), root));
    expect(posts.at(-1)).toEqual({ type: GRAVITY_FRONT, note: null });
    // Back to the first, then the lab goes off, then the view goes away: null once.
    act(() => render(h(View, { n: a, text: AUDIT }), root));
    expect(posts.at(-1)).toMatchObject({ note: { id: "n_1" } });
    const n = posts.length;
    act(() => gravityLab.set(false));
    expect(posts.length).toBe(n + 1);
    expect(posts.at(-1)).toEqual({ type: GRAVITY_FRONT, note: null });
    act(() => render(null, root));
    expect(posts.length).toBe(n + 1);
  });

  it("tells null when the view goes away while a note was told", () => {
    posts.length = 0;
    gravityLab.set(true);
    const root = document.createElement("div");
    act(() => render(h(View, { n: note(AUDIT), text: AUDIT }), root));
    expect(posts).toHaveLength(1);
    act(() => render(null, root));
    expect(posts.at(-1)).toEqual({ type: GRAVITY_FRONT, note: null });
  });
});
