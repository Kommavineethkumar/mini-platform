// @vitest-environment happy-dom
// Gravity (design hub sidebar.html#gravity, "float back the moment something you are doing makes them relevant"): the Editor
// tells the shell what the file open in its pane links to, so tabs that sank to Later and are cited in it can be offered back.
// Only the path, the name and the pages (origin and path), only while the lab is on, never a draft, a binary file or a file
// with no links, and never the file's words.
import { describe, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { FRONT_MAX_PAGES, FRONT_SCAN_CHARS, frontOf, frontTeller, linkedPages, useGravityFront, type OpenFile } from "../src/gravityFront";
import type { GravityWord } from "../src/placePane";

function lab(on = false) {
  const subs = new Set<(on: boolean) => void>();
  const word = {
    on,
    subscribe(fn: (on: boolean) => void) { subs.add(fn); return () => { subs.delete(fn); }; },
    set(next: boolean) { word.on = next; for (const fn of [...subs]) fn(next); },
  };
  return word as GravityWord & { set(next: boolean): void };
}

const md = (path = "docs/audit design.md"): OpenFile => ({ path, name: path.split("/").pop() ?? path, kind: "text" });
const TEXT = "# Audit\n\nSee [bulk](https://www.Elastic.co/guide/bulk/?lang=en#top) and https://queues.example/paper.\n\nSecret plan words.\n";

describe("linkedPages", () => {
  it("reads web links once each as origin and path, in the order written", () => {
    expect(linkedPages(TEXT)).toEqual(["https://elastic.co/guide/bulk", "https://queues.example/paper"]);
    expect(linkedPages("(see https://a.example/x_(y)) and https://a.example/x_(y), mailto:a@b.c ftp://f.example/z")).toEqual(["https://a.example/x_(y)"]);
    expect(linkedPages("// fetched from https://api.example/v1/items?page=2\nconst u = 'https://api.example/v1/items';")).toEqual(["https://api.example/v1/items"]);
  });

  it("stops at so many pages, and reads only the start of a huge file", () => {
    const many = Array.from({ length: 60 }, (_, i) => `https://a.example/p${i}`).join("\n");
    expect(linkedPages(many)).toHaveLength(FRONT_MAX_PAGES);
    expect(linkedPages(`${" ".repeat(FRONT_SCAN_CHARS)}https://late.example/x`)).toEqual([]);
  });
});

describe("frontOf", () => {
  it("names the file by its path and name, with only the pages it links to", () => {
    const f = frontOf(md(), TEXT);
    expect(f).toEqual({ id: "docs/audit design.md", title: "audit design.md", pages: ["https://elastic.co/guide/bulk", "https://queues.example/paper"], tabs: [] });
    expect(JSON.stringify(f)).not.toContain("Secret");
  });

  it("tells nothing for no file, a draft, a file that is not text, or one with no links", () => {
    expect(frontOf(null, TEXT)).toBeNull();
    expect(frontOf({ ...md("draft:1"), draft: true }, TEXT)).toBeNull();
    expect(frontOf({ ...md(), kind: "binary" }, TEXT)).toBeNull();
    expect(frontOf({ ...md(), kind: "large" }, TEXT)).toBeNull();
    expect(frontOf(md(), "# Just words\n")).toBeNull();
  });
});

describe("telling the shell", () => {
  it("tells only a change", () => {
    const got: unknown[] = [];
    const tell = frontTeller((m) => got.push(m));
    tell(null);
    const f = frontOf(md(), TEXT);
    tell(f);
    tell(frontOf(md(), TEXT));
    tell(null);
    expect(got).toEqual([{ type: "gravity.front", note: f }, { type: "gravity.front", note: null }]);
  });

  it("tells while the lab is on, follows the open file, a save and the lab, and says none when the view goes", () => {
    const got: { type: string; note: { id: string; pages: string[] } | null }[] = [];
    const word = lab(false);
    let text = TEXT;
    const root = document.createElement("div");
    const Pane = ({ file, version }: { file: OpenFile | null; version: number }) => {
      useGravityFront(file, () => text, version, word, (m) => got.push(m));
      return null;
    };
    act(() => { render(h(Pane, { file: md(), version: 0 }), root); });
    expect(got).toEqual([]);
    act(() => { word.set(true); });
    expect(got.map((m) => m.note?.id ?? null)).toEqual(["docs/audit design.md"]);
    // Typing alone tells nothing; the save (a new version) does.
    text = "# Audit\n\nNow only https://other.example/page\n";
    act(() => { render(h(Pane, { file: md(), version: 0 }), root); });
    expect(got).toHaveLength(1);
    act(() => { render(h(Pane, { file: md(), version: 1 }), root); });
    expect(got.at(-1)?.note?.pages).toEqual(["https://other.example/page"]);
    act(() => { render(h(Pane, { file: md("notes.md"), version: 1 }), root); });
    expect(got.at(-1)?.note?.id).toBe("notes.md");
    act(() => { render(h(Pane, { file: null, version: 1 }), root); });
    expect(got.at(-1)?.note).toBeNull();
    act(() => { render(h(Pane, { file: md(), version: 1 }), root); });
    act(() => { word.set(false); });
    expect(got.at(-1)?.note).toBeNull();
    act(() => { word.set(true); });
    expect(got.at(-1)?.note?.id).toBe("docs/audit design.md");
    act(() => { render(null, root); });
    expect(got.at(-1)?.note).toBeNull();
  });
});
