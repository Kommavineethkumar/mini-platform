// What the checks found, said to the person in everyday words. The model that repairs the app gets the exact text (app-engine.test.ts).
import { describe, expect, it } from "vitest";
import { useProblems } from "../src/core/app/crossApp";
import { checkApp } from "../src/core/app/check";
import { fixingWords, problemLines, problemWords } from "../src/core/app/problemWords";
import { FETCH_MESSAGES } from "../src/core/app/reach";
import { checkUses, UNCAUGHT_MESSAGE } from "../src/core/app/uses";

const CODE = /mini\.|script|html|manifest|table|[<>{}"`]|\w\.\w|undefined/i;
const page = (body: string, head = "") => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const icon = { icon: "check" };

describe("problem words", () => {
  it("says a table that is never used as what the person would lose", () => {
    const html = page('<script type="application/json" data-mini-tables>{"leads":{"one":"lead","title":"name","fields":{"name":"text"}}}</script><script>let a = 1;</script>');
    const found = checkApp(html, icon).find((p) => p.code === "app.tables");
    expect(found?.message).toContain("mini.table()");
    expect(found && fixingWords(found)).toBe("Fixing a problem: What people add would not be kept");
  });

  it("has no code name for any problem the checks write", () => {
    const pages = [
      page("<p>No code</p>"),
      page('<button onclick="go()">Go</button><script>mini?.fetch("x"); fetch("https://a.example"); window.open("x"); indexedDB.open("a");</script>'),
      page('<script>mini.table("leads"); mini.keepFile(f); mini.fetch(url);</script>'),
      page('<script type="application/json" data-mini-tables>{"a b":{},"c":{"title":"x","fields":{"n":"link:zzz"}}}</script><script>mini.table("c");</script>'),
    ];
    const problems = [
      ...pages.flatMap((html) => checkApp(html, icon).filter((p) => p.severity === "error")),
      ...useProblems(page('<script>mini.use("made.up.v1", {}); mini.use(name);</script>'), []),
      ...checkUses(page("<script>mini.model.ask('hi'); mini.fs.read('a');</script>"), []),
      { code: "js.error", message: UNCAUGHT_MESSAGE },
      { code: "html.fetch-url", message: FETCH_MESSAGES.unclear },
      { code: "js.error", message: "The app hit an error: undefined is not an object (evaluating 'a.b')." },
      { code: "js.syntax", message: "The script has a mistake and cannot run: Unexpected token '}'." },
    ];
    expect(new Set(problems.map((p) => p.code)).size).toBeGreaterThan(8);
    for (const p of problems) {
      expect(fixingWords(p), p.message).not.toMatch(CODE);
      expect(fixingWords(p), p.message).toMatch(/^Fixing a problem: /);
      expect(problemWords({ message: p.message }), p.message).not.toMatch(CODE);
    }
  });

  it("falls back calmly on technical text it does not know, and passes plain sentences on", () => {
    expect(fixingWords({ code: "x.new", message: "manifest.contributes[0] is null" })).toBe("Fixing a problem in the app");
    expect(problemWords({ message: "Ask for storage.kv first." })).toBe("Something in the app does not work yet.");
    expect(fixingWords({ code: "app.timeout", message: "The app took too long to start." })).toBe("Fixing a problem: The app took too long to start");
    expect(problemWords({ message: "Could not reach example.com." })).toBe("Could not reach example.com.");
  });

  it("lists each thing once and keeps the exact text beside it", () => {
    expect(problemLines(["The app hit an error: a is null.", "The app hit an error: b is null."])).toEqual([
      { words: "The app ran into an error when it was tried.", exact: "The app hit an error: a is null." },
    ]);
  });
});
