// Words cut to a length are never cut inside an emoji: the half shows as a box, on screen, in a widget and to the Agent.
import { expect, it } from "vitest";
import { cut, cutBoth } from "../src/core/cut";
import { newPage, newSnippet, searchPages } from "../src/core/notebook";
import { scriptTitle } from "../src/core/playHistory";
import { preview } from "../src/core/views";
import { keptList } from "../src/noteRuns";
import { recentPagesWidget } from "../src/widgets";

const halved = (s: string) => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);

it("a title, a found line, a value and a script's name", () => {
  for (let n = 0; n < 4; n++) {
    const long = (at: number) => `${"a".repeat(at - 4 + n)}😀😀😀😀😀😀`;
    const page = { ...newPage(long(60)), updated: 5, snippets: [newSnippet("text", `${"😀".repeat(20)}${"c".repeat(n)}needle${"d".repeat(n)}${"😀".repeat(40)}`)] };
    expect(halved(recentPagesWidget([page]).items![0].title)).toBe(false);
    expect(halved(keptList([{ ...page, title: long(200) }], undefined).items[0].title)).toBe(false);
    expect(halved(searchPages([page], "needle")[0].excerpt)).toBe(false);
    expect(searchPages([page], "needle")[0].excerpt).toContain("needle");
    expect(halved(preview(long(500), 500))).toBe(false);
    expect(halved(scriptTitle(`// ${long(48)}`))).toBe(false);
    expect([halved(cut(long(9), 9)), halved(cutBoth("😀😀😀😀", n, 4 + n))]).toEqual([false, false]);
  }
  expect([cut("abc", 3), cut("abcd", 3), cut("a😀b", 3)]).toEqual(["abc", "ab…", "a…"]);
});
