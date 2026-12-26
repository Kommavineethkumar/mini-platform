// What a list row says beside a page's name, and the searched words marked in it (History, Bookmarks, the start page).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";

vi.mock("../mini", () => ({ standalone: false, mini: { cap: vi.fn(async () => ({})), ui: {} } }));
const { Found, placeOf } = await import("./common");

let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("placeOf", () => {
  it.each([
    ["https://www.example.com/a/b", "A page", "example.com"],
    ["https://docs.example.com/handbook/first%20week?x=1", "", "/handbook/first week?x=1"],
    ["https://docs.example.com/", "", ""],
    ["https://www.example.com/a/b", "example.com", "/a/b"],
    ["https://www.example.com/a/b", "www.example.com", "/a/b"],
    ["https://example.com/", "example.com", ""],
    ["https://docs.example.com/%E0%A4%A", "", "/%E0%A4%A"],
    ["not an address", "", "not an address"],
  ])("%s titled %j reads %j", (url, title, said) => { expect(placeOf(url, title)).toBe(said); });
});

describe("Found", () => {
  const marks = (text: string, words: string[]) => {
    render(<Found text={text} words={words} />, root);
    expect(root.textContent).toBe(text);
    return [...root.querySelectorAll("mark.found")].map((m) => m.textContent);
  };
  it("marks each typed word where it appears, whatever its case, and keeps the text whole", () => {
    expect(marks("Hacker News, more news", ["news"])).toEqual(["News", "news"]);
    expect(marks("Hacker News", ["hack", "acker"])).toEqual(["Hacker"]);
  });
  it("marks nothing without words, without a match, or where lowercasing would shift the letters", () => {
    expect(marks("Hacker News", [])).toEqual([]);
    expect(marks("Hacker News", ["zebra"])).toEqual([]);
    expect(marks("\u0130zmir news", ["news"])).toEqual([]);
  });
});
