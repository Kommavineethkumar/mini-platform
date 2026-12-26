// Finding anything said in the chats, without a screen: a chat as its messages, the words and filters, and the order of what is found.
import { expect, it } from "vitest";
import { findFor, NO_FILTERS, plainWords, readRecent, saidExcerpt, saidIn, saidTerms, searchSaid, sinceOf, withRecent, type SaidChat, type SaidFilters } from "../src/core/saidSearch";
import type { ConversationSummary, ConvItem, Run } from "../src/core/types";
import { run, said } from "./chatView";

const NOW = new Date(2026, 11, 26, 12).getTime(), DAY = 86_400_000;
const chat = (id: string, o: Partial<ConversationSummary> = {}): ConversationSummary => ({ id, title: id, updatedAt: NOW, ...o });
/** A chat from lines: "you: …" and "agent: …", a minute apart, `ago` days back. */
const lines = (id: string, ago: number, ...all: string[]): SaidChat => {
  const at = (i: number) => NOW - ago * DAY + i * 60_000, runs = new Map<string, Run>();
  const items = all.map((l, i): ConvItem => {
    const words = l.replace(/^\w+: /, "");
    if (l.startsWith("you")) return { ...said(`${id}-${i}`, words), at: at(i) } as ConvItem;
    runs.set(`run-${id}-${i}`, run(`run-${id}-${i}`, { segments: [{ type: "thinking", text: "secret plan" }, { type: "text", text: words }], startedAt: at(i), endedAt: at(i) }));
    return { kind: "run", id: `${id}-${i}`, runId: `run-${id}-${i}`, at: at(i) };
  });
  return saidIn({ id, items, updatedAt: at(all.length) }, runs);
};
const find = (chats: ConversationSummary[], known: SaidChat[], q: string, f: Partial<SaidFilters> = {}, sort: "best" | "newest" | "oldest" = "best") =>
  searchSaid(chats, new Map(known.map((k) => [k.id, k])), q, { ...NO_FILTERS, ...f }, sort, NOW);

it("reads a chat as its messages: the person's, the answers, what came with them, and not the thinking", () => {
  const c = saidIn({ id: "a", updatedAt: 9, items: [
    { kind: "user", id: "u", text: "See this", at: 1, attachments: [{ kind: "file", label: "Quote.pdf" }, { kind: "file", label: "Mine.pdf", private: true }] } as ConvItem,
    { kind: "run", id: "r", runId: "x", at: 2 }, { kind: "run", id: "gone", runId: "y", at: 3 }, { kind: "note", id: "n", text: "Summarised", at: 4 },
  ] }, new Map([["x", run("x", { segments: [{ type: "thinking", text: "hm" }, { type: "text", text: "**Total**: `4`\n```sh\nls\n```" }] })]]));
  expect(c.lines.map((l) => [l.item, l.who, l.low])).toEqual([["u", "you", "see this quote.pdf"], ["r", "agent", "total: 4 ls"]]);
  expect(c.lines[1]).toMatchObject({ code: true });
  expect(plainWords("# Plan\n- [the page](https://a.test/x)")).toBe("Plan\n• the page https://a.test/x");
});

it("finds messages with every word, words in quotes side by side, and marks the place", () => {
  const known = [lines("a", 0, "you: the roof quote please", "agent: A quote for the new roof came in")];
  expect(saidTerms('Roof "the  Quote" roof')).toEqual(["roof", "the quote"]);
  expect(find([chat("a")], known, "quote roof").messages).toBe(2);
  expect(find([chat("a")], known, '"roof quote"').groups[0]?.hits.map((h) => h.line.item)).toEqual(["a-0"]);
  expect(find([chat("a")], known, "secret").groups).toEqual([]);
  const long = lines("b", 0, `agent: ${"word ".repeat(200)}needle ${"word ".repeat(200)}`).lines[0]!;
  expect(saidExcerpt(long, ["needle"])).toContain("needle");
  expect(saidExcerpt(long, ["needle"]).length).toBeLessThan(260);
});

it("puts words side by side first, then newer ones; a chat with them apart, or only in its name, after those", () => {
  const known = [lines("apart", 0, "you: the roof", "agent: a quote"), lines("old", 9, "agent: the roof quote"), lines("loose", 1, "agent: a quote for the roof"), lines("named", 2, "you: hello")];
  const chats = [chat("apart"), chat("old"), chat("loose"), chat("named", { title: "Roof quote", updatedAt: NOW - 3 * DAY })];
  const best = find(chats, known, "roof quote");
  expect(best.groups.map((g) => g.chat.id)).toEqual(["old", "loose", "named", "apart"]);
  expect(best.groups[3]).toMatchObject({ apart: true });
  expect(best.groups[2]).toMatchObject({ named: true, hits: [] });
  expect(find(chats, known, "roof quote", {}, "newest").groups[0]?.chat.id).toBe("apart");
  expect(find(chats, known, "roof quote", {}, "oldest").groups[0]?.chat.id).toBe("old");
});

it("narrows by who, when, what and where, also with no words at all", () => {
  const known = [lines("a", 0, "you: see https://a.test", "agent: ```js\nx\n```"), lines("b", 40, "you: see it")];
  const chats = [chat("a", { project: "Home", projectId: "p", projectWorkspace: "w" }), chat("b", { bot: true, updatedAt: NOW - 40 * DAY })];
  const ids = (f: Partial<SaidFilters>, q = "") => find(chats, known, q, f).groups.flatMap((g) => g.hits.map((h) => h.line.item));
  expect(ids({})).toEqual([]);
  expect(ids({ who: "agent" })).toEqual(["a-1"]);
  expect(ids({ has: "code" })).toEqual(["a-1"]);
  expect(ids({ has: "link" })).toEqual(["a-0"]);
  expect(ids({ where: "bots" })).toEqual(["b-0"]);
  expect(ids({ where: "project:w/p" }, "see")).toEqual(["a-0"]);
  expect(ids({ when: "week" }, "see")).toEqual(["a-0"]);
  expect(sinceOf("day", NOW)).toBe(new Date(2026, 11, 26).getTime());
});

it("opens the find bar on words that are really in the message, and keeps the last searches once each", () => {
  const [l] = lines("a", 0, "agent: a quote for the roof").lines;
  expect(findFor(l!, "for the roof")).toBe("for the roof");
  expect(findFor(l!, "roof quote")).toBe("quote");
  expect(withRecent(["Roof", "b"], " roof ")).toEqual(["roof", "b"]);
  expect(withRecent(["b"], "x")).toEqual(["b"]);
  expect(readRecent(["a", 3, " "])).toEqual(["a"]);
});
