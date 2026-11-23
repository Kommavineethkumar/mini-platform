// Pinned facts: exact paths, URLs, ids and the person's own words survive compaction without asking the model.
import { describe, expect, it } from "vitest";
import { FACTS_MAX_CHARS, compactConversation } from "../src/core/compact";
import type { ContentBlock, Conversation, ModelMessage } from "../src/core/types";
import { FakePlatform, done, text } from "./fake";

const user = (t: string): ModelMessage => ({ role: "user", content: t });
const asst = (t: string): ModelMessage => ({ role: "assistant", content: t });
const use = (id: string, input: unknown = {}): ModelMessage => ({ role: "assistant", content: [{ type: "tool_use", id, name: "files__read__v1", input }] });
const res = (id: string, c: string): ModelMessage => ({ role: "user", content: [{ type: "tool_result", toolUseId: id, content: c }] });
const blocks = (m: ModelMessage): ContentBlock[] => (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content);
const conv = (history: ModelMessage[]): Conversation => ({ id: "c", title: "t", createdAt: 1, updatedAt: 1, items: [{ kind: "user", id: "m1", text: "x", at: 1 }], history });
const o = { now: 1, newId: (x: string) => x };
const factsOf = (c: Conversation) => blocks(c.history[0]).map((b) => (b.type === "text" ? b.text : "")).find((t) => t.includes("<facts>")) ?? "";
const compact = (c: Conversation) => compactConversation(new FakePlatform({ script: [[text("- short summary"), done()]] }), c, o);

const ID = "0b9f6c1e-3d2a-4c55-9a77-1f2e3d4c5b6a";
// The path sits after the 800 characters the summariser reads of a tool result.
const bigResult = `${"noise ".repeat(200)} found /srv/app/config/prod.yaml and https://example.com/api/v2/items?id=7 for order ${ID}`;

describe("pinned facts", () => {
  it("keeps exact values the summariser never saw, and the person's own words", async () => {
    const c = conv([user("Never touch the billing module, only edit src/a.ts"), use("t1", { path: "/srv/app/src/a.ts" }), res("t1", bigResult), asst("done"), user("go on")]);
    await compact(c);
    const f = factsOf(c);
    expect(f).toContain("/srv/app/src/a.ts");
    expect(f).toContain("/srv/app/config/prod.yaml");
    expect(f).toContain("https://example.com/api/v2/items?id=7");
    expect(f).toContain(ID);
    expect(f).toContain("Never touch the billing module, only edit src/a.ts");
    expect(f).toMatch(/do not guess/);
    expect(c.history[0].role).toBe("user");
  });

  it("carries facts through two compactions in a row, once each", async () => {
    const c = conv([user("first ask"), use("t1"), res("t1", "see /srv/one/first.txt"), asst("ok"), user("second ask")]);
    await compact(c);
    c.history.push(asst("ok"), use("t2"), res("t2", "see /srv/two/second.txt and /srv/one/first.txt"), asst("ok"), user("third ask"));
    await compact(c);
    const f = factsOf(c);
    expect(f).toContain("/srv/one/first.txt");
    expect(f).toContain("/srv/two/second.txt");
    expect(f.split("/srv/one/first.txt").length - 1).toBe(1);
    expect(f).toContain("first ask");
    expect(f).toContain("second ask");
    expect(f).not.toContain("<summary>"); // the old summary text is not mistaken for something the person said
  });

  it("holds the cap and drops the oldest first", async () => {
    const c = conv([user("start"), use("t1"), res("t1", Array.from({ length: 400 }, (_, i) => `/data/dir/file-${String(i).padStart(4, "0")}.log`).join("\n")), asst("ok"), user("next")]);
    await compact(c);
    const f = factsOf(c);
    const inner = f.slice(f.indexOf("<facts>") + 7, f.indexOf("</facts>"));
    expect(inner.length).toBeLessThanOrEqual(FACTS_MAX_CHARS);
    expect(f).toContain("file-0399.log");
    expect(f).not.toContain("file-0000.log");
  });
});
