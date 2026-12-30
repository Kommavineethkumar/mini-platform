// Notes in and out as files: a note as a Markdown file or a standalone web page, and `.md` files read as notes.
import { describe, expect, it } from "vitest";
import { MAX_TEXT, extractTags, titleOf } from "../src/core";
import { trimBareLinkTail } from "../src/kinLinks";
import { exportFileName, exportFormat, exportNote, noteHtml, noteMarkdown, readMarkdownFile } from "../src/portable";

const AT = Date.UTC(2026, 11, 16, 9, 30);
const note = (text: string) => ({ text, createdAt: AT, updatedAt: AT + 60_000 });

describe("exporting a note", () => {
  it("exports a note as Markdown with its title and tags", () => {
    const text = "# Trip plan\n\nBook flights #travel and a hotel #Work/q3.\n\n- [ ] passport";
    expect(noteMarkdown(note(text))).toBe([
      "---",
      'title: "Trip plan"',
      "tags: [travel, work/q3]",
      "created: 2026-12-16T09:30:00.000Z",
      "updated: 2026-12-16T09:31:00.000Z",
      "---",
      "",
      text,
      "",
    ].join("\n"));
    expect(exportNote(note(text), "markdown")).toMatchObject({ fileName: "Trip plan.md", mime: "text/markdown;charset=utf-8", title: "Trip plan" });
  });

  it("writes a title that holds quotes or a colon so it reads back as the same title", () => {
    const md = noteMarkdown(note('Plan: the "big" one\nbody'));
    expect(md).toContain('title: "Plan: the \\"big\\" one"');
    expect(md).toContain("tags: []");
  });

  it("exports a note as a standalone HTML file with text escaped", () => {
    const text = '# Tom & "Jerry" <script>alert(1)</script>\n\nA <b>bold</b> claim & a [link](https://example.com/?a=1&b=2), `<code>` and <img src=x onerror=alert(2)>.\n\n```html\n<script>bad()</script>\n```';
    const html = noteHtml(note(text));
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain("<title>Tom &amp; &quot;Jerry&quot; &lt;script&gt;alert(1)&lt;/script&gt;</title>");
    expect(html).toContain("<h1>Tom &amp; &quot;Jerry&quot; &lt;script&gt;alert(1)&lt;/script&gt;</h1>");
    expect(html).toContain("A &lt;b&gt;bold&lt;/b&gt; claim &amp; a ");
    expect(html).toContain('<a href="https://example.com/?a=1&amp;b=2" rel="noopener noreferrer">link</a>');
    expect(html).toContain("<code>&lt;code&gt;</code>");
    expect(html).toContain("&lt;img src=x onerror=alert(2)&gt;");
    expect(html).toMatch(/<pre><code( class="language-\w+")?>&lt;script&gt;bad\(\)&lt;\/script&gt;<\/code><\/pre>/);
    // Nothing the note says becomes markup, and the page runs nothing and loads nothing.
    expect(html).not.toMatch(/<script|<img|<b>|onerror=alert\(2\)>|<link|<iframe/i);
    expect(html).not.toMatch(/(src|href)="(?!https:\/\/example\.com)/);
    expect(exportNote(note(text), "html")).toMatchObject({ fileName: "Tom & Jerry scriptalert(1)script.html", mime: "text/html;charset=utf-8" });
  });

  it("a link that is not http, https or mailto is shown as its words, never as a link", () => {
    const html = noteHtml(note("Links\nPress [here](javascript:alert(1)) or [there](data:text/html,x) or [mail](mailto:a@b.test)"));
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:");
    expect([...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1])).toEqual(["mailto:a@b.test"]);
    expect(html).toContain('<a href="mailto:a@b.test" rel="noopener noreferrer">mail</a>');
    expect(html).toContain("<span>here</span>");
  });

  it("ends a bare address where the preview ends it", () => {
    for (const url of ["https://a.test/x.", "https://a.test/wiki/A_(b))", "https://a.test/q?a=1&b=2,", "https://a.test/(x)!'"]) {
      const kept = trimBareLinkTail(url);
      expect(noteHtml(note(`Links\nsee ${url}`))).toContain(`see <a href="${kept.replace(/&/g, "&amp;")}" rel="noopener noreferrer">${kept.replace(/&/g, "&amp;")}</a>${url.slice(kept.length).replace(/'/g, "&#39;")}</p>`);
    }
  });

  it("draws what the preview draws: headings, lists, tasks, quotes, tables, rules, tags and note links", () => {
    const html = noteHtml(note([
      "## List", "- one", "  - nested **bold** *soft* ~~gone~~", "1. first", "- [x] done", "- [ ] open", "",
      "> quoted <i>", "", "---", "", "| A | B |", "|---|--:|", "| 1 | <2> |", "", "See [[Other note|that one]] #plan", "line two",
    ].join("\n")));
    expect(html).toContain("<h2>List</h2>");
    expect(html).toContain("<li>one</li>");
    expect(html).toContain('<li style="margin-left:18px">nested <strong>bold</strong> <em>soft</em> <del>gone</del></li>');
    expect(html).toContain('<li class="num"><span class="marker">1.</span> first</li>');
    expect(html).toContain('<li class="task"><input type="checkbox" disabled checked> done</li>');
    expect(html).toContain('<li class="task"><input type="checkbox" disabled> open</li>');
    expect(html).toContain("<blockquote><p>quoted &lt;i&gt;</p></blockquote>");
    expect(html).toContain("<hr>");
    expect(html).toContain('<th scope="col">A</th>');
    expect(html).toContain('<td style="text-align:right">&lt;2&gt;</td>');
    expect(html).toContain('<span class="wiki">that one</span> <span class="tag">#plan</span><br>line two');
    expect(html).toContain('<p class="tags">Tags: #plan</p>');
  });

  it("names the file after the note, without characters a disk refuses", () => {
    expect(exportFileName("Q3: plans / ideas?", "md")).toBe("Q3 plans ideas.md");
    expect(exportFileName("  ..  ", "md")).toBe("Untitled.md");
    expect(exportFileName("Заметка 日本語", "html")).toBe("Заметка 日本語.html");
    expect(exportFileName("x".repeat(200), "md")).toBe(`${"x".repeat(80)}.md`);
    expect(exportFileName("CON", "md")).toBe("CON note.md");
    expect(exportFileName("a\tb\u0000c\u007fd\ne", "md")).toBe("a bcd e.md");
  });

  it("takes markdown or html as the format and says so otherwise", () => {
    expect(exportFormat(undefined)).toBe("markdown");
    expect(exportFormat("html")).toBe("html");
    expect(() => exportFormat("pdf")).toThrow('"format" must be markdown or html');
  });
});

describe("reading a .md file as a note", () => {
  const ok = (name: string, text: string) => {
    const r = readMarkdownFile({ name, text });
    if (!r.ok) throw new Error(`skipped: ${r.reason}`);
    return r;
  };
  const skipped = (file: unknown) => {
    const r = readMarkdownFile(file);
    if (r.ok) throw new Error("taken");
    return { file: r.file, code: r.code, reason: r.reason };
  };

  it("takes the title from the first heading when the file opens with one", () => {
    const r = ok("2026-plan.md", "\n# Launch plan\n\nShip it.\n");
    expect(r).toMatchObject({ file: "2026-plan.md", title: "Launch plan", text: "\n# Launch plan\n\nShip it." });
  });

  it("puts the file name on top as the title when the file does not open with a heading", () => {
    const r = ok("notes/Shopping list.MD", "- milk\n- eggs\n\n## Later\n- tea");
    expect(r.title).toBe("Shopping list");
    expect(r.text).toBe("# Shopping list\n\n- milk\n- eggs\n\n## Later\n- tea");
    expect(ok("C:\\docs\\ideas.markdown", "one idea").text).toBe("# ideas\n\none idea");
    // Already says its own name on the first line: nothing is added.
    expect(ok("Groceries.md", "Groceries\nmilk").text).toBe("Groceries\nmilk");
  });

  it("reads a file Notes exported back to the note's own text", () => {
    for (const text of ["# Trip plan\n\nBook flights #travel", "Groceries\nmilk and eggs", "- [ ] first line is a task\nmore", 'Plan: the "big" one\nbody', "Pasted\u2028from a page\nbody", "\u2028 Pasted\nbody"]) {
      const out = exportNote(note(text), "markdown");
      expect(ok(out.fileName, out.text)).toMatchObject({ text, title: titleOf(text) });
    }
  });

  it("reads and writes a note of one enormous odd line in a moment, as every list and search does", () => {
    const before = performance.now();
    for (const mark of ["![", "[", "[[", ">", "> "]) {
      const text = `Odd\n${mark.repeat(Math.floor(MAX_TEXT / mark.length) - 10)}`, n = note(text);
      expect(titleOf(text.slice(4)).length).toBeLessThanOrEqual(80);
      expect(exportNote(n, "html").text).toContain("</html>");
      expect(ok("odd.md", exportNote(n, "markdown").text).text).toBe(text.trimEnd());
    }
    // It took minutes, and the marks of quotes stopped it.
    expect(performance.now() - before).toBeLessThan(20_000);
  });

  it("keeps front matter it does not know as the person wrote it", () => {
    const text = "---\nlayout: post\ntitle: Hello\n---\n\nBody";
    expect(ok("hello.md", text).text).toBe(`# hello\n\n${text}`);
  });

  it("carries the tags of another tool's front matter over as #tags, written inline or as a list", () => {
    const inline = ok("taxes.md", "---\ntitle: Tax return\ntags: [work, tax]\n---\n\nSend the forms.");
    expect(inline.text).toBe("# Tax return\n\nSend the forms.\n\n#work #tax");
    expect(extractTags(inline.text)).toEqual(["work", "tax"]);
    const list = ok("taxes.md", "---\ntitle: 'Tax return'\ntags:\n  - work\n  - \"#tax\"\n  - Home Office\n---\n# Tax return\n\nSend the forms.");
    expect(list.text).toBe("# Tax return\n\nSend the forms.\n\n#work #tax #Home-Office");
    expect(extractTags(list.text)).toEqual(["work", "tax", "home-office"]);
    expect(ok("one.md", "---\ntags: errands, home\n---\nBuy milk").text).toBe("# one\n\nBuy milk\n\n#errands #home");
    // A tag the text already carries is not written twice.
    expect(ok("t.md", "---\ntags: [Work, tax]\n---\n# T\n\nFiled under #work.").text).toBe("# T\n\nFiled under #work.\n\n#tax");
  });

  it("leaves front matter in place when it holds anything Notes cannot carry over, and still adds the tags", () => {
    const other = "---\ntitle: Hello\naliases: [hi]\ntags:\n  - work\n---\n\nBody";
    expect(ok("hello.md", other).text).toBe(`# hello\n\n${other}\n\n#work`);
    // "2024" cannot be a Notes tag (a tag starts with a letter), so the header that names it stays.
    const year = "---\ntags: [2024, tax]\n---\n\nBody";
    expect(ok("y.md", year).text).toBe(`# y\n\n${year}\n\n#tax`);
    const nested = "---\ntitle:\n  short: A\ntags: [a]\n---\nBody";
    expect(ok("n.md", nested).text).toBe(`# n\n\n${nested}\n\n#a`);
  });

  it("does not read a rule and the text under it as front matter", () => {
    const text = "---\nJust a thought: tags: [a]\nmore words\n---\nBody";
    expect(ok("r.md", text).text).toBe(`# r\n\n${text}`);
  });

  it("reads a byte-order mark and Windows line ends as plain text", () => {
    expect(ok("win.md", "\uFEFF# Title\r\n\r\nline one\r\nline two\r\n").text).toBe("# Title\n\nline one\nline two");
    expect(ok("mac.md", "# Old Mac\rline").text).toBe("# Old Mac\nline");
  });

  it("reports files it skipped and why", () => {
    expect(skipped({ name: "photo.png", text: "x" })).toEqual({ file: "photo.png", code: "not_markdown", reason: "Not a Markdown file (.md)" });
    expect(skipped({ name: "empty.md", text: "" })).toEqual({ file: "empty.md", code: "empty", reason: "The file is empty" });
    expect(skipped({ name: "blank.md", text: "\uFEFF \r\n\t\n" })).toMatchObject({ code: "empty" });
    expect(skipped({ name: "huge.md", text: "x".repeat(MAX_TEXT + 1) })).toEqual({ file: "huge.md", code: "too_long", reason: "Too long: a note holds up to 200,000 characters" });
    expect(skipped({ name: "bin.md", text: "PK\u0000\u0003binary" })).toEqual({ file: "bin.md", code: "not_text", reason: "Not a text file" });
    expect(skipped({ name: "odd.md", text: 5 })).toEqual({ file: "odd.md", code: "unreadable", reason: "Could not be read" });
    expect(skipped({ text: "x" })).toMatchObject({ file: "Unnamed file", code: "unreadable" });
    expect(skipped(null)).toMatchObject({ file: "Unnamed file", code: "unreadable" });
  });

  it("counts the heading it adds toward the length a note holds", () => {
    expect(skipped({ name: "long.md", text: "x".repeat(MAX_TEXT) })).toMatchObject({ code: "too_long" });
    expect(ok("long.md", `# T\n${"x".repeat(MAX_TEXT - 4)}`).text).toHaveLength(MAX_TEXT);
  });
});
