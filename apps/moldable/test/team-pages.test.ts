// What a shared page is as entries of a room, and reading back what other people's devices put there.
import { describe, expect, it } from "vitest";
import { newPage, newSnippet, parseBlocks, type Page } from "../src/core/notebook";
import { cleanLine, cleanText, countWords, entriesOf, entryProblem, inOrder, isTeamId, movedCaret, newPartId, newTeamId, pageKey, pagesOf, partKey, readKey, secretInPage, type TeamEntry } from "../src/core/teamPages";

const page = (): Page => ({ ...newPage("Plan"), snippets: [newSnippet("text", "Hello"), newSnippet("script", "1 + 1"), newSnippet("example", "example('a', () => 1)")] });
const asEntries = (list: { id: string; value: unknown }[]) => list.map((e) => ({ ...e, value: e.value as TeamEntry, at: 5 }));

describe("shared notebook pages as entries", () => {
  it("reads back the page it wrote, under new ids and with nothing else in it", () => {
    const from = { ...page(), result: "secret", updated: 1 } as Page;
    const id = newTeamId(), made = entriesOf(from, id, "Kim", 100);
    const [back] = pagesOf(asEntries(made), {});
    expect(back).toMatchObject({ id, title: "Plan", by: "Kim", updated: 5 });
    expect(back.snippets.map(({ kind, source }) => ({ kind, source }))).toEqual(from.snippets.map(({ kind, source }) => ({ kind, source })));
    expect(back.snippets.some((s) => from.snippets.some((o) => o.id === s.id))).toBe(false);
    expect(JSON.stringify(made)).not.toContain("secret");
    expect(isTeamId(id)).toBe(true);
    expect(isTeamId(from.id)).toBe(false);
  });

  it("stops at what looks like a secret, and says where", () => {
    const secret = `ghp_${"a1B2".repeat(9)}`;
    expect(secretInPage(page())).toBeNull();
    expect(secretInPage({ ...page(), title: secret })).toContain("The title looks like a secret");
    expect(secretInPage({ ...page(), snippets: [newSnippet("text", "Hello"), newSnippet("script", `1 + 1\nconst key = "${secret}"`)] })).toBe("Line 2 of snippet 2 looks like a secret, so this page cannot be shared. Take it out first.");
  });

  it("orders snippets as arranged, then the rest by when they were made", () => {
    const s = (id: string, made: number) => ({ id, kind: "text" as const, source: "", made });
    const ids = (arranged: unknown) => inOrder([s("a", 3), s("b", 1), s("c", 2)], arranged).map((x) => x.id);
    expect(ids(undefined)).toEqual(["b", "c", "a"]);
    expect(ids(["a", "gone", "c"])).toEqual(["a", "c", "b"]);
    expect(ids("junk")).toEqual(["b", "c", "a"]);
    expect(ids([null, {}, 7, "c"])).toEqual(["c", "b", "a"]);
  });

  it("refuses entries of another shape and leaves out snippets with no page", () => {
    const good = { v: 1, kind: "script", source: "", made: 1 };
    expect(entryProblem(partKey("w_1", "s_1"), good)).toBeNull();
    expect(entryProblem(pageKey("w_1"), { v: 1, title: "A", by: "Kim" })).toBeNull();
    const bad: [string, unknown][] = [
      ["x", good], ["s/w_1", good], ["p/w_1/s_1", good], ["s/../s_1", good], [pageKey("w_1"), good], [partKey("w_1", "s_1"), { v: 1, title: "A", by: "Kim" }],
      [partKey("w_1", "s_1"), { ...good, kind: "html" }], [partKey("w_1", "s_1"), { ...good, source: 5 }], [partKey("w_1", "s_1"), { ...good, made: Number.NaN }],
      [partKey("w_1", "s_1"), { ...good, v: 2 }], [pageKey("w_1"), null], [pageKey("w_1"), { v: 1, title: "A".repeat(5000), by: "Kim" }], [pageKey("w_1"), { v: 1, title: "A", by: {} }],
    ];
    for (const [key, value] of bad) expect(entryProblem(key, value), `${key} ${JSON.stringify(value)?.slice(0, 60)}`).not.toBeNull();
    expect(readKey(`p/${"a".repeat(65)}`)).toBeNull();
    expect(pagesOf(asEntries([...bad.map(([id, value]) => ({ id, value })), { id: partKey("w_9", "s_1"), value: good }]), {})).toEqual([]);
  });

  it("takes out characters that hide or reorder text, and keeps every script's own", () => {
    expect(cleanText("a\u202eb\u2066c\u0000d\r\ne\tf")).toBe("abcd\ne\tf");
    expect(cleanText("x\u2028y\ufeff")).toBe("xy");
    expect(cleanText("👩‍💻 தமிழ் 日本")).toBe("👩‍💻 தமிழ் 日本");
    expect(cleanLine(`two\nlines\u200b ${"x".repeat(200)}`, 20)).toBe("two lines xxxxxxxxxx");
    expect(cleanLine("👍".repeat(5), 3)).toBe("👍👍👍");
  });

  it("reads hostile text in no time", () => {
    const nasty = ["[".repeat(60_000), "*".repeat(60_000), `# ${" ".repeat(60_000)}x`, "`a".repeat(30_000), "[[a".repeat(20_000), `- ${"**a".repeat(20_000)}`, "[a](".repeat(15_000), "# a\u2028b"];
    for (const text of nasty) {
      const from = performance.now();
      parseBlocks(text);
      expect(performance.now() - from, text.slice(0, 12)).toBeLessThan(400);
    }
  });

  it("lets nobody be called what the reader is", () => {
    const by = (name: string) => pagesOf([{ id: pageKey("w_1"), value: { v: 1, title: "A", by: name }, at: 1 }], {})[0]?.by;
    expect([" You ", "y\u200bou", "Kim\nLee", "Kim", ""].map(by)).toEqual(["A teammate", "A teammate", "Kim Lee", "Kim", ""]);
  });

  it("counts what goes in words", () => {
    expect(countWords(page().snippets)).toBe("1 text, 1 script and 1 example");
    expect(countWords([newSnippet("text"), newSnippet("text")])).toBe("2 texts");
    expect(countWords([])).toBe("no snippets");
  });

  it("keeps the caret with the words around it", () => {
    expect(movedCaret("one two", "ONE one two", 7)).toBe(11);
    expect(movedCaret("one two", "one two three", 3)).toBe(3);
    expect(movedCaret("one two", "one", 7)).toBe(3);
    expect(movedCaret("abc", "abc", 2)).toBe(2);
    expect(new Set([newPartId(), newPartId()]).size).toBe(2);
  });
});
