import { expect, it, describe } from "vitest";
import { chatDocument, takeOut, documentMarkdown, documentText, pickedTurns, answerWithQuestion, SHOW_FIRST, fileBase, type TakeOut } from "../src/core/takeout/document";
import { HIDE_FIRST, privacyOf, wordsToHide } from "../src/core/takeout/hide";
import { clipboardPage, pageFile } from "../src/core/takeout/page";
import { chatInMarkdown, chatInPage } from "../src/core/takeout/readBack";
import { LOOKS, lookOf } from "../src/core/takeout/styles";
import { plainWords, typedHtml, wordsHtml } from "../src/core/takeout/words";
import { readChat, scanChats } from "../src/core/chats-import";
import type { Conversation, Run } from "../src/core/types";

const AT = Date.UTC(2026, 11, 16, 12);
const run = (id: string, text: string, o: Partial<Run> = {}): Run => ({ id, conversationId: "c1", title: "t", prompt: "p", status: "done", startedAt: AT, endedAt: AT + 1000, mode: "ask", research: false, maxSteps: 25, steps: [], segments: [{ type: "text", text }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o }) as Run;
const conv = (o: Partial<Conversation> = {}): Conversation => ({ id: "c1", title: "Trip plan", createdAt: AT, updatedAt: AT, history: [], items: [
  { kind: "user", id: "m1", text: "Plan the trip", at: AT, attachments: [{ kind: "file", label: "itinerary.pdf" }] }, { kind: "run", id: "i1", runId: "r1", at: AT },
  { kind: "user", id: "m2", text: "My password is sunshine42. Mail priya@acme.test", at: AT }, { kind: "run", id: "i2", runId: "r2", at: AT },
], ...o });
const runs = () => ({
  r1: run("r1", "## Days\n\n- **Mon**: train\n- Tue: walk", { steps: [{ id: "s1", kind: "tool", title: "Search trains", action: "browser.search.v1", summary: "secret 3 results", status: "ok", startedAt: 1, endedAt: 2 }] as never, sources: [{ url: "https://rail.example/times", title: "Times", how: "read" }] }),
  r2: run("r2", "Sent. The password sunshine42 is in use."),
});
const all = (o: Partial<TakeOut> = {}): TakeOut => ({ pick: { kind: "all" }, show: SHOW_FIRST, hiding: HIDE_FIRST, title: "Trip plan", you: "You", ...o });

describe("what goes", () => {
  it("holds only the picked messages, and only what is shown of them", () => {
    const doc = chatDocument(conv(), runs());
    expect(doc.turns.map((t) => t.id)).toEqual(["m1", "i1", "m2", "i2"]);
    const plain = takeOut(doc, all());
    expect(JSON.stringify(plain)).not.toContain("Search trains");
    expect(JSON.stringify(plain)).not.toContain("itinerary");
    expect(plain.turns[1]?.sources).toHaveLength(1);
    const more = documentMarkdown(takeOut(doc, all({ show: { steps: true, sources: false, attached: true, times: false } })));
    expect(more).toContain("- [x] Search trains");
    expect(more).toContain("_Attached: itinerary.pdf_");
    expect(more).not.toContain("secret 3 results");
    expect(more).not.toContain("rail.example");
  });
  it("picks a range from either end, and one answer with its question", () => {
    const { turns } = chatDocument(conv(), runs());
    expect(pickedTurns(turns, { kind: "range", from: "m2", to: "i1" }).map((t) => t.id)).toEqual(["i1", "m2"]);
    expect(answerWithQuestion(turns, "i2")).toEqual(["m2", "i2"]);
    expect(pickedTurns(turns, { kind: "range", from: "gone", to: "i1" })).toEqual([]);
  });
  it("leaves an answer being written out and says so", () => {
    const doc = chatDocument(conv(), { ...runs(), r2: run("r2", "half", { status: "running" }) });
    expect(doc.writing).toBe(true);
    expect(doc.turns.map((t) => t.id)).toEqual(["m1", "i1", "m2"]);
  });
});

describe("what is private", () => {
  it("hides a password wherever it stands once a sentence gives it away, in every format", () => {
    const out = takeOut(chatDocument(conv(), runs()), all());
    for (const text of [documentMarkdown(out), documentText(out), pageFile(out, { look: lookOf("clean") }, "k"), clipboardPage(out)]) {
      expect(text).not.toContain("sunshine42");
      expect(text).toContain("priya@acme.test");
    }
  });
  it("names what it found and hides the rest on request, with words of the person's own", () => {
    const p = privacyOf(["password: hunter2222, call +44 20 7946 0958 or priya@acme.test, in /Users/priya/Docs", "Ask Priya at Acme"]);
    const found = p.found();
    expect(found.map((f) => f.kind)).toEqual(["secrets", "emails", "phones", "folders"]);
    expect(JSON.stringify(found[0])).not.toContain("hunter2222");
    const hide = p.hide({ secrets: true, emails: true, phones: true, folders: true, words: wordsToHide("Priya, Acme") });
    expect(hide("Ask Priya at Acme, priya@acme.test, +44 20 7946 0958, /Users/priya/Docs")).toBe("Ask [hidden] at [hidden], [hidden]@[hidden].test, [hidden], /Users/[hidden]/Docs");
  });
});

describe("the web page", () => {
  it("runs nothing, loads nothing, and escapes what was said", () => {
    const c = conv({ title: "</title><script>alert(1)</script>", items: [{ kind: "user", id: "m1", text: "<img src=x onerror=alert(1)> </script>", at: AT }, { kind: "run", id: "i1", runId: "r1", at: AT }] });
    const doc = chatDocument(c, { r1: run("r1", "![pic](https://spy.example/a.png) [x](javascript:alert(1)) <script>alert(2)</script>") });
    for (const look of LOOKS) {
      const html = pageFile(takeOut(doc, all({ title: c.title })), { look }, "k");
      expect(html.match(/<script/g)).toHaveLength(1);
      expect(html).not.toMatch(/<img|\ssrc="|href="javascript/);
      expect(html).toContain("default-src 'none'");
      expect(chatInPage(html)?.chat_messages).toHaveLength(2);
    }
  });
  it("comes back as the same chat, and so does the Markdown", async () => {
    const doc = takeOut(chatDocument(conv(), runs()), all({ you: "Vik", show: { ...SHOW_FIRST, steps: true, attached: true, sources: false } }));
    const html = pageFile(doc, { look: lookOf("night") }, "key1"), md = documentMarkdown(doc);
    for (const raw of [chatInPage(html), chatInMarkdown(md)]) {
      const chat = readChat(raw, AT + 5000);
      if (!chat || chat === "empty") throw new Error("not read");
      expect(chat).toMatchObject({ from: "Mini", title: "Trip plan" });
      expect(chat.turns.map((t) => t.who)).toEqual(["you", "them", "you", "them"]);
      expect(chat.turns[1]?.text).toBe("## Days\n\n- **Mon**: train\n- Tue: walk");
    }
    const found = await scanChats([new File([html], "a.html"), new File([md], "a.md")], AT + 5000);
    expect(found.chats).toHaveLength(2);
    expect(chatInMarkdown("# Notes\n\n## Shopping\n\nMilk")).toBeUndefined();
  });
});

describe("words", () => {
  it("draws what an answer uses", () => {
    expect(wordsHtml("a **b *c*** `d_e` snake_case_name ~~f~~")).toBe("<p>a <strong>b <em>c</em></strong> <code>d_e</code> snake_case_name <del>f</del></p>");
    expect(wordsHtml("1. one\n   - in\n   - it\n2. two\n\nafter")).toBe("<ol><li>one<ul><li>in</li><li>it</li></ul></li><li>two</li></ol>\n<p>after</p>");
    expect(wordsHtml("- [x] done\n- [ ] not")).toContain('<li class="task on"><span class="box">☑</span><div>done</div></li>');
    expect(wordsHtml("| a | b |\n|---|--:|\n| 1 | `x|y` |")).toContain('<td style="text-align:right"><code>x|y</code></td>');
    expect(wordsHtml("```js\nif (a < b) {}\n```")).toBe('<pre data-lang="js"><code>if (a &lt; b) {}</code></pre>');
    expect(wordsHtml("# Top\n> quote\n> more\n\n---")).toBe("<h3>Top</h3>\n<blockquote><p>quote<br>more</p></blockquote>\n<hr>");
    expect(wordsHtml("Yes.[^1]\n\n[^1]: From the **file**")).toContain('<sup>1</sup></p>\n<ol class="notes"><li>From the <strong>file</strong></li></ol>');
    expect(wordsHtml("1. a\n\n2. b\n\n3. c")).toBe('<ol class="loose"><li>a</li><li>b</li><li>c</li></ol>');
    expect(wordsHtml("key is [hidden]")).toContain('<span class="hid">hidden</span>');
    expect(typedHtml("a *b*\nsee https://x.example/a.")).toBe('<p>a *b*<br>see <a href="https://x.example/a" rel="noopener noreferrer">https://x.example/a</a>.</p>');
    expect(plainWords("## Hi\n- [x] **do** [it](https://x.example)\n\n| a | b |\n|---|---|\n| 1 | 2 |")).toBe("Hi\n☑ do it (https://x.example)\n\na\tb\n1\t2");
    expect(fileBase('Q3: plan / "draft".')).toBe("Q3 plan draft");
  });
  it("ends on any text", () => {
    for (const s of ["- ", "```", "|a|\n|-|", "> > > > > > > > > a", "- - - - - a", "$$", "\\[x", "[^1]: ", "*".repeat(400), `${"- a\n  ".repeat(60)}`, "1.\ta\n\n\n  b"]) expect(typeof wordsHtml(s)).toBe("string");
  });
});
