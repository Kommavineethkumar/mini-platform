import { beforeEach, describe, expect, it, vi } from "vitest";
import { collabScopeKey } from "@mini/types";
import { capture } from "../src/comments/anchor";
import { ME_KEY } from "../src/comments/model";
import worker from "../src/worker";

const BODY = "alpha line one\nbeta line two\ngamma line three\n";
const place = { account: "acc", workspace: "ws-a" }, SCOPE = collabScopeKey("workspace", { account: "acc", workspaceId: "ws-a" }), AT = `collab/v1/t/${SCOPE}/comments`;
const ADA = { id: "u-ada", name: "Ada" }, SAM = { id: "u-sam", name: "Sam" };
let kv: Map<string, unknown>, files: Record<string, string>, settings: Record<string, unknown>, context: Record<string, unknown>, asked: string[], n = 0;
const cap = vi.fn(async (what: string, op: string, args: { key?: string; keys?: string[]; prefix?: string; path?: string }) => {
  asked.push(`${what}.${op}`);
  if (op === "getMany") return { values: Object.fromEntries((args.keys ?? []).filter((k) => kv.has(k)).map((k) => [k, kv.get(k)])) };
  if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(args.prefix ?? "?")).map(([key, value]) => ({ key, value })) };
  const file = files[(args.path ?? "").replace(/^.*?([\w-]+\.\w+)$/, "$1")];
  if (op === "stat") return { exists: file !== undefined, kind: "file" };
  if (op === "read" && file !== undefined) return { content: file };
  throw new Error(`no ${what}.${op}`);
});
const list = (input?: { path?: string }) => (worker as unknown as Record<string, (i: unknown, c: unknown) => Promise<{ summary: string; comments: Record<string, unknown>[]; count: number; untrusted?: unknown }>>)["editor.comments.list.v1"]?.(input, { cap, settings, context, log: () => {} });
const put = (id: string, value: unknown, by = SAM.id, over = {}) => kv.set(`${AT}/e/${id}`, { value, seq: ++n, by, at: 1_700_000_000_000 + n, ...over });
const comment = (path: string, line: number, text: string, over = {}, who = SAM) => { const id = `c${String(++n).padStart(9, "0")}`; put(`t.${id}`, { t: "thread", v: 1, path, ...capture(BODY.split("\n"), line, line), text, by: who, at: 1, ...over }, who.id); return id; };

beforeEach(() => {
  kv = new Map<string, unknown>([[`${AT}/meta`, { v: 1 }], [ME_KEY + encodeURIComponent(SCOPE), { v: 1, id: ADA.id, in: "Studio North", at: Date.now() }]]);
  files = { "plan.txt": `new first line\n${BODY}` }; settings = { labsComments: true }; context = place; asked = [];
});

describe("the open comments, for an agent", () => {
  it("lists them with who, where and what, those for this person first, as teammates' words", async () => {
    comment("plan.txt", 2, "Is this right?", { suggest: "beta 2" });
    const id = comment("zeta.txt", 1, "See @Ada", { people: [ADA] });
    put(`r.${id}.aaaaaaaa`, { t: "reply", on: id, text: "Soon", by: SAM, at: 2 });
    const out = await list();
    expect(out).toMatchObject({ summary: "2 open comments in Studio North, 1 for you.", count: 2, untrusted: { source: "teammates" } });
    expect(out?.comments).toMatchObject([{ file: "zeta.txt", line: 1, who: "Sam", forYou: true, suggestion: false, replies: [{ who: "Sam", words: "Soon" }] }, { file: "plan.txt", line: 2, found: false, words: "Is this right?", quote: "beta line two", suggestion: true }]);
    expect(asked).not.toContain("host.fs.read");
  });
  it("says where a file's lines are now, and gives nothing else of the file", async () => {
    comment("plan.txt", 2, "Is this right?"); comment("other.txt", 1, "Not this one");
    const out = await list({ path: "plan.txt" });
    expect(out?.comments).toMatchObject([{ file: "plan.txt", line: 3, found: true }]);
    expect(JSON.stringify(out)).not.toMatch(/new first line|gamma|alpha/);
  });
  it("leaves out resolved and deleted ones, hostile entries, and lines that may hold a key", async () => {
    const done = comment("plan.txt", 1, "Done");
    put(`s.${done}`, { t: "state", on: done, resolved: true, by: SAM, at: 3 });
    comment("plan.txt", 1, "Not by Sam", {}, SAM); kv.set([...kv.keys()].at(-1) ?? "", { ...(kv.get([...kv.keys()].at(-1) ?? "") as object), by: "u-eve" });
    comment("../up.txt", 1, "Outside"); comment(".env", 1, "Keys");
    put("t.zzzzzzzzzz", { t: "thread" }); put("t.yyyyyyyyyy", null, SAM.id, { tomb: true });
    comment("plan.txt", 1, "Take this out", { quote: "password = hunter2hunter2" });
    const out = await list();
    expect(out?.comments.map((c) => c.words)).toEqual(["Take this out"]);
    expect(JSON.stringify(out)).not.toContain("hunter2");
  });
  it.each([
    ["the switch is off", () => { settings = {}; }, "off"],
    ["the workspace is personal", () => { context = { workspace: "ws-a" }; }, "personal workspace"],
    ["they were never opened here", () => { kv.delete(`${AT}/meta`); }, "not opened"],
    ["the person may no longer read them", () => { kv.set(`${AT}/access-removed`, true); }, "not opened"],
    ["they were opened long ago", () => { kv.set(ME_KEY + encodeURIComponent(SCOPE), { v: 1, id: ADA.id, at: 1 }); }, "not opened"],
  ])("gives none when %s, and says why", async (_why, set, words) => {
    comment("plan.txt", 2, "Private words"); set();
    const out = await list();
    expect(out).toMatchObject({ comments: [], count: 0, summary: expect.stringContaining(words) });
    expect(JSON.stringify(out)).not.toContain("Private words");
  });
});
