import { expect, it } from "vitest";
import { askedView, parseAsked } from "./inboxAskedLogic";

const NOW = new Date(2026, 11, 23, 10, 30).getTime(), H = 3_600_000, ME = "u1";
const pick = (who: string, picks: number[], id = "m1") => [`pick:${id}:${who}`, { value: { v: 1, conversation: "c1", place: 4, picks }, seq: 2, by: who, at: NOW - H }] as const;
const row = (body: string, picks: (readonly [string, unknown])[] = [], mentions: string[] = [], at = NOW - 2 * H) => ({
  message: { id: "m1", conversation: "c1", seq: 4, from: `user:${ME}`, subject: "question", body, mentions, at, hops: 0 }, title: "comments:notes:n1", workspaceId: "w1", projectId: null, entries: Object.fromEntries(picks),
});
const parse = (...questions: unknown[]) => parseAsked({ questions, names: { u2: "Ana Diaz", u3: "Ben Osei" } }, "acct", "o1", "Acme", NOW);
const says = (...x: Parameters<typeof row>) => { const v = askedView(null, parse(row(...x))[0], ME, NOW); return [v.title, v.status, v.canClose]; };
const Q = "Blue or green?\n1. Blue\n2. Green";

it("reads the open ones, and leaves out what is closed, old or no question", () => {
  expect(parseAsked(undefined, "a", "o", "O", NOW)).toEqual([]);
  expect(parse(null, {}, row("Hello"), row(Q, [["ask:m1", { value: { v: 1, conversation: "c1", place: 4, closed: 0 }, seq: 3, by: ME, at: NOW }]]), row(Q, [], [], NOW - 31 * 24 * H))).toEqual([]);
  const [a] = parse(row(Q));
  expect([a.item.note.messageId, a.item.note.title, a.item.note.workspaceId, a.q.answers]).toEqual(["m1", "comments:notes:n1", "w1", ["Blue", "Green"]]);
});

it("says what was picked, the most first, and who was asked and has not answered", () => {
  expect(says(Q)).toEqual(["Blue or green?", "No one has answered yet\u00a0· asked 2 h ago", false]);
  expect(says(Q, [pick("u2", [1]), pick("u3", [1]), pick("u4", [0])])).toEqual(["Blue or green?", "Green: 2, Blue: 1\u00a0· asked 2 h ago", true]);
  expect(says(`@{user:u2} ${Q}`, [], ["user:u2"])).toEqual(["Blue or green?", "Ana Diaz has not answered yet\u00a0· asked 2 h ago", false]);
  const both = [`@{user:u2} @{user:u3} ${Q}`, ["user:u2", "user:u3", "bot:u2/b"]] as const;
  expect(says(both[0], [], [...both[1]])[1]).toBe("Ana Diaz and Ben Osei have not answered yet\u00a0· asked 2 h ago");
  expect(says(both[0], [pick("u2", [0])], [...both[1]])[1]).toBe("Blue: 1\u00a0· Ben Osei has not answered yet");
  expect(says(both[0], [pick("u2", [0])], [...both[1], "user:u5", "user:u6"])[1]).toBe("Blue: 1\u00a0· 3 people have not answered yet");
  // Taken back is not answered, and nobody answers for somebody else.
  expect(says(`@{user:u2} ${Q}`, [pick("u2", [])], ["user:u2"])[2]).toBe(false);
  expect(says(Q, [["pick:m1:u2", { value: { v: 1, conversation: "c1", place: 4, picks: [0] }, seq: 2, by: "u3", at: NOW }]])[2]).toBe(false);
});

it("names the people inside the words", () => {
  expect(says("Does @{user:u3} come?\n1. Yes\n2. No", [], ["user:u3"])[0]).toBe("Does @Ben Osei come?");
});

it("says what it was asked about: the item, else its app, else the conversation", () => {
  const status = (words: Parameters<typeof askedView>[4], title = "comments:notes:n1") => askedView(null, parse({ ...row(Q), title })[0], ME, NOW, words).status.split("\u00a0· ").at(-1);
  const app = (id: string) => (id === "notes" ? "Notes" : undefined), none = () => undefined;
  expect(status({ app, item: () => "Launch plan" })).toBe("Launch plan");
  expect(status({ app, item: none })).toBe("in Notes");
  expect(status({ app: none, item: none })).toBe("asked 2 h ago");
  expect(status({ app, item: none }, "Design")).toBe("Design");
});
