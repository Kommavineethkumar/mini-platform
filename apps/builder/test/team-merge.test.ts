// Two people's changes to one app in one page: what goes together, and what does not.
import { describe, expect, it } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, snapshotSha } from "../src/core/app/history";
import { mergeText, together } from "../src/core/teamMerge";
import type { AppDraft } from "../src/core/types";

const t = (s: string) => s.split("").join("\n");
const merge = (base: string, mine: string, theirs: string) => mergeText(t(base), t(mine), t(theirs))?.replaceAll("\n", "") ?? null;

describe("two sets of changes", () => {
  it("go together where they are apart, whoever's come first", () => {
    expect(merge("abcdefg", "aXcdefg", "abcdefY")).toBe("aXcdefY");
    expect(merge("abcdefg", "abcdefY", "aXcdefg")).toBe("aXcdefY");
    expect(merge("abcdefg", "acdefg", "abcdZZefg")).toBe("acdZZefg");
    expect(merge("abcdefg", "abcdefg", "Qbcdefg")).toBe("Qbcdefg");
    expect(merge("abcdefg", "NabcdXfgE", "abcdefg")).toBe("NabcdXfgE");
  });
  it("count once when both made the same one", () => {
    expect(merge("abcdefg", "aXcdefg", "aXcdefY")).toBe("aXcdefY");
    expect(merge("abc", "abQc", "abQc")).toBe("abQc");
  });
  it("do not go together where they touch", () => {
    expect(merge("abcdefg", "aXcdefg", "aYcdefg")).toBeNull();
    expect(merge("abcdefg", "aXcdefg", "abYdefg")).toBeNull();
    expect(merge("abcdefg", "abcdefg1", "abcdefg2")).toBeNull();
    expect(merge("abcdefg", "aefg", "abcXdefg")).toBeNull();
  });
  it("give what one side has when the other changed nothing, for any pair of texts", () => {
    let seed = 7;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const text = () => Array.from({ length: next(12) }, () => "abcd"[next(4)]).join("");
    for (let i = 0; i < 400; i++) { const a = text(), b = text(); expect(merge(a, a, b)).toBe(b); expect(merge(a, b, a)).toBe(b); expect(merge(a, b, b)).toBe(b); }
  });
});

const HEADER: AppHeader = { name: "Habits", description: "Tick what you did", icon: "check", permissions: [] };
const page = (title: string, foot: string, script = "") => `<!doctype html>\n<html>\n<head><title>Habits</title></head>\n<body>\n<h1>${title}</h1>\n<main></main>\n<p>${foot}</p>\n<script>\nstart();\n${script}\nend();\n</script>\n</body>\n</html>`;
async function app(first: string, second: string, header = HEADER): Promise<{ app: AppDraft; since: string }> {
  const one = await commit(undefined, { html: first, header: HEADER, ask: "One", status: "done", at: 1 });
  return { app: await commit(one, { html: second, header, ask: "Two", status: "done", at: 2 }), since: await snapshotSha(first) };
}

describe("an app and a teammate's version of it", () => {
  it("are one page with both's changes, under the maker's name, asking for what both need", async () => {
    const mine = await app(page("A", "b"), page("A", "mine"), { ...HEADER, name: "Mine", permissions: ["notify"], uses: [{ id: "net.fetch", reason: "Weather", hosts: ["a.example"] }] });
    const made = together(mine.app, mine.since, { html: page("Theirs", "b"), header: { ...HEADER, name: "Theirs", permissions: ["storage.kv"], uses: [{ id: "net.fetch", reason: "News", hosts: ["b.example"] }] } });
    expect(made).toEqual({ page: { html: page("Theirs", "mine"), header: { ...HEADER, name: "Mine", permissions: ["notify", "storage.kv"], uses: [{ id: "net.fetch", reason: "Weather", hosts: ["a.example", "b.example"] }] } } });
  });
  it("leave out what one of them took away", async () => {
    const one = await commit(undefined, { html: page("A", "b"), header: { ...HEADER, permissions: ["notify"] }, ask: "One", status: "done", at: 1 });
    const two = await commit(one, { html: page("A", "c"), ask: "Two", status: "done", at: 2 });
    expect(together(two, await snapshotSha(page("A", "b")), { html: page("B", "b"), header: HEADER })).toMatchObject({ page: { header: { permissions: [] } } });
  });
  it("go together from a page that is not among the app's own versions, and then nothing that either asks for is left out", async () => {
    const mine = await app(page("A", "b"), page("A", "mine"), { ...HEADER, permissions: ["notify"] }), old = page("Older", "b");
    const since = await snapshotSha(old), theirs = { html: page("A", "b", "more();"), header: { ...HEADER, permissions: ["storage.kv" as const] } };
    expect(together(mine.app, since, theirs)).toBe("gone");
    expect(together(mine.app, since, theirs, old)).toMatchObject({ page: { html: page("A", "mine", "more();"), header: { permissions: ["notify", "storage.kv"] } } });
  });
  it("say why there is no such page", async () => {
    const mine = await app(page("A", "b"), page("A", "mine"));
    expect(together(mine.app, mine.since, { html: page("A", "theirs"), header: HEADER })).toBe("same");
    expect(together(mine.app, "f".repeat(64), { html: page("B", "b"), header: HEADER })).toBe("gone");
    // Apart in the page, but both under one name.
    const named = await app(page("A", "b"), page("A", "b", "const sorted = 1;"));
    expect(together(named.app, named.since, { html: page("A", "b").replace("<main></main>", "<main>\n<script>\nconst sorted = 2;\n</script>\n</main>"), header: HEADER })).toBe("same");
  });
});
