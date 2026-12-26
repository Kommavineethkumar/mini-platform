import { describe, expect, it } from "vitest";
import { isGlyph } from "../src/core/appIcon";
import { DESCRIPTION_MAX, ICON_ALIASES, joinReply, namingLines, type ParsedReply, parseBlocks, parseReply } from "../src/core/app/format";

const DOC = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Habit Streaks</title>
<style>:root{--page:#f8f8fa}</style>
</head>
<body>
<main id="app"></main>
<script>
(function(){ document.getElementById('app').textContent = 'ok'; })();
</script>
</body>
</html>`;

const header = (json: string) => `@@APP\n${json}\n@@END\n`;
const HABIT = '{"name":"Habit Streaks","description":"Add daily habits, tick them off, and watch your streaks grow.","icon":"check","permissions":["storage.kv"]}';

function full(reply: string): Extract<ParsedReply, { kind: "full" }> {
  const parsed = parseReply(reply);
  if (parsed.kind !== "full") throw new Error(`expected a full reply, got ${JSON.stringify(parsed)}`);
  return parsed;
}

describe("parseReply: full app", () => {
  it("parses a probe-shaped reply (header then document, as qwen3.5 returned it)", () => {
    const r = full(`@@SAY Made a habit tracker with streaks.\n${header(HABIT)}${DOC}\n`);
    expect(r.say).toBe("Made a habit tracker with streaks.");
    expect(r.header).toEqual({
      name: "Habit Streaks",
      description: "Add daily habits, tick them off, and watch your streaks grow.",
      icon: "check",
      permissions: ["storage.kv"],
    });
    expect(r.html).toBe(DOC);
    expect(r.fixes).toEqual([]);
  });

  it("strips everything up to the last </think>", () => {
    const r = full(`<think>plan the app</think>\nmore <think>x</think>\n${header(HABIT)}${DOC}`);
    expect(r.header.name).toBe("Habit Streaks");
    expect(r.html).toBe(DOC);
  });

  it("unfences fenced output", () => {
    const r = full(`\`\`\`html\n${header(HABIT)}${DOC}\n\`\`\`\n`);
    expect(r.html).toBe(DOC);
    expect(r.header.icon).toBe("check");
  });

  it("drops a fence around the document alone", () => {
    expect(full(`${header(HABIT)}\`\`\`html\n${DOC}\n\`\`\``).html).toBe(DOC);
  });

  it("fixes curly quotes and a trailing comma in the header and records both", () => {
    const r = full(`${header("{“name”:“Habits”,“icon”:“check”,“permissions”:[“storage.kv”,],}")}${DOC}`);
    expect(r.header).toMatchObject({ name: "Habits", icon: "check", permissions: ["storage.kv"] });
    expect(r.fixes).toHaveLength(2);
    expect(r.fixes.join(" ")).toMatch(/curly quotes/);
    expect(r.fixes.join(" ")).toMatch(/trailing commas/);
  });

  it("leaves curly quotes inside a valid header alone", () => {
    const r = full(`${header('{"name":"Habits","description":"Track “daily” habits."}')}${DOC}`);
    expect(r.header.description).toBe("Track “daily” habits.");
    expect(r.fixes).toEqual([]);
  });

  it("inserts a missing @@END before the document", () => {
    const r = full(`@@APP\n${HABIT}\n${DOC}`);
    expect(r.header.name).toBe("Habit Streaks");
    expect(r.html).toBe(DOC);
    expect(r.fixes).toEqual([expect.stringMatching(/@@END/)]);
  });

  it("inserts a missing @@END before <html when there is no doctype", () => {
    const doc = DOC.replace("<!doctype html>\n", "");
    const r = full(`@@APP\n${HABIT}\n${doc}`);
    expect(r.html).toBe(doc);
    expect(r.header.icon).toBe("check");
  });

  it("falls back to the <title> when the header is missing", () => {
    const r = full(DOC);
    expect(r.header).toEqual({ name: "Habit Streaks", description: "", icon: "", permissions: [] });
    expect(r.fixes).toEqual([expect.stringMatching(/page title/)]);
  });

  it("names the app 'My app' when there is no header and no title", () => {
    expect(full(DOC.replace("<title>Habit Streaks</title>", "")).header.name).toBe("My app");
  });

  it("maps calendar to cal and sparkle to star", () => {
    expect(full(`${header('{"name":"Days","icon":"Calendar"}')}${DOC}`).header.icon).toBe("cal");
    expect(full(`${header('{"name":"Shine","icon":"sparkle"}')}${DOC}`).header.icon).toBe("star");
  });

  it("maps every alias to a symbol Mini has", () => {
    for (const target of Object.values(ICON_ALIASES)) expect(isGlyph(target), target).toBe(true);
  });

  it("leaves an unknown icon out with a warning, so the app shows its initials", () => {
    const r = full(`${header('{"name":"Launch","icon":"spaceship"}')}${DOC}`);
    expect(r.header.icon).toBe("");
    expect(r.fixes).toEqual([expect.stringMatching(/"spaceship".*initials/)]);
  });

  it("drops the schedule permission and keeps the allowed ones once", () => {
    const r = full(`${header('{"name":"Ping","permissions":["schedule","notify","storage.kv","notify"]}')}${DOC}`);
    expect(r.header.permissions).toEqual(["notify", "storage.kv"]);
    expect(r.fixes).toEqual([expect.stringMatching(/"schedule"/)]);
  });

  it("caps the name at 40 characters and the description at 120", () => {
    const r = full(`${header(JSON.stringify({ name: "n".repeat(60), description: "d".repeat(200) }))}${DOC}`);
    expect(r.header.name).toHaveLength(40);
    expect(r.header.description).toHaveLength(120);
  });

  it("ends a long @@SAY at a word, with an ellipsis, so the person never reads half of one", () => {
    const said = full(`@@SAY ${"Added a report. ".repeat(40)}\n${header(HABIT)}${DOC}`).say ?? "";
    expect(said.length).toBeLessThanOrEqual(281);
    expect(said).toMatch(/(?:Added|a|report)…$/);
    expect(full(`@@SAY Added a report.\n${header(HABIT)}${DOC}`).say).toBe("Added a report.");
  });

  it("reports a missing </html> as truncated", () => {
    expect(parseReply(`${header(HABIT)}${DOC.replace("</html>", "")}`)).toMatchObject({ kind: "error", code: "truncated" });
  });

  it("reports a reply without a document as no-html", () => {
    expect(parseReply("Sure! Here is your app.")).toMatchObject({ kind: "error", code: "no-html" });
  });

  it("reports a header that cannot be repaired as bad-header", () => {
    expect(parseReply(`${header("{name: Habits")}${DOC}`)).toMatchObject({ kind: "error", code: "bad-header" });
    expect(parseReply(`${header('{"name":}')}${DOC}`)).toMatchObject({ kind: "error", code: "bad-header" });
  });
});

describe("parseReply: edits", () => {
  const EDIT = `<<<<<<< SEARCH
  <div id="listArea"></div>
=======
  <div class="card"><h2>This week</h2></div>
  <div id="listArea"></div>
>>>>>>> REPLACE`;

  it("returns an edits reply with @@SAY as kind edits", () => {
    expect(parseReply(`@@SAY Added a weekly view.\n${EDIT}\n`)).toEqual({
      kind: "edits",
      say: "Added a weekly view.",
      blocks: [{ search: '  <div id="listArea"></div>', replace: '  <div class="card"><h2>This week</h2></div>\n  <div id="listArea"></div>' }],
    });
  });

  it("treats blocks that come before any doctype as edits, even if a block holds a doctype", () => {
    const r = parseReply("<<<<<<< SEARCH\n<!doctype html>\n=======\n<!DOCTYPE html>\n>>>>>>> REPLACE");
    expect(r).toEqual({ kind: "edits", blocks: [{ search: "<!doctype html>", replace: "<!DOCTYPE html>" }] });
  });

  it("reports a block cut off before REPLACE as truncated", () => {
    expect(parseReply(`${EDIT}\n<<<<<<< SEARCH\nfoo\n=======\nbar`)).toMatchObject({ kind: "error", code: "truncated" });
  });

  it("reports a SEARCH with no divider and no complete block as truncated", () => {
    expect(parseReply("<<<<<<< SEARCH\nfoo")).toMatchObject({ kind: "error", code: "truncated" });
  });
});

describe("parseBlocks", () => {
  it("accepts 5 to 9 marker characters, trailing spaces and CRLF", () => {
    const text = "<<<<< SEARCH  \r\na\r\n=========\r\nb\r\n>>>>>>> REPLACE \r\n\r\n<<<<<<<<< SEARCH\nc\n=======\n\n>>>>>>>>> REPLACE";
    expect(parseBlocks(text)).toEqual({
      blocks: [
        { search: "a", replace: "b" },
        { search: "c", replace: "" },
      ],
    });
  });

  it("reports text with no blocks as no-blocks", () => {
    expect(parseBlocks("nothing here")).toMatchObject({ code: "no-blocks" });
  });
});

describe("a new description with a change", () => {
  it("is one line above the edits, cut like the header's, and can be the whole reply", () => {
    expect(parseReply("@@ABOUT “Track laptops and mobiles.”")).toMatchObject({ kind: "edits", description: "Track laptops and mobiles.", blocks: [] });
    const long = namingLines(`@@ABOUT ${"word ".repeat(60)}`).description ?? "";
    expect([...long].length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(long.endsWith("…")).toBe(true);
    // An empty line says nothing, and a line of the app that looks like one is left alone.
    expect(namingLines("@@ABOUT  ").description).toBeUndefined();
    const inside = "<<<<<<< SEARCH\n@@ABOUT us\n=======\n@@ABOUT them\n>>>>>>> REPLACE";
    expect(parseReply(inside)).toMatchObject({ kind: "edits", blocks: [{ search: "@@ABOUT us", replace: "@@ABOUT them" }] });
    expect(namingLines(inside).description).toBeUndefined();
  });
});

describe("joinReply", () => {
  const whole = `${header(HABIT)}${DOC}`;
  const cut = (mark: string): [string, string] => { const at = whole.indexOf(mark) + mark.length; return [whole.slice(0, at), whole.slice(at)]; };

  it("puts an exact continuation back, wherever the reply stopped", () => {
    for (let at = whole.indexOf("<!doctype") + 20; at < whole.length - 1; at += 1) expect(joinReply(whole.slice(0, at), whole.slice(at)), whole.slice(at - 20, at)).toBe(whole);
  });

  it("takes what was said again once: lines, the line that was cut, or the word", () => {
    const [have, rest] = cut("getElementById('app').textCon");
    for (const again of ["textCon", "  (function(){ document.getElementById('app').textCon", "(function(){ document.getElementById('app').textCon", "<script>\n(function(){ document.getElementById('app').textCon"])
      expect(joinReply(have, again + rest), again).toBe(whole);
  });

  it("takes off a fence and words before the rest, and Windows line ends", () => {
    const [have, rest] = cut("<main id=\"app\">");
    expect(joinReply(have, `\`\`\`html\n${rest}`)).toBe(whole);
    expect(joinReply(have, `Here is the rest of the file:\n${rest}`)).toBe(whole);
    expect(joinReply(have, `Continuing from where it stopped:\n${rest}`)).toBe(whole);
    expect(joinReply(have.replace(/\n/g, "\r\n"), rest.replace(/\n/g, "\r\n"))).toBe(whole);
    expect(joinReply(have, `<think>where was I</think>${rest}`)).toBe(whole);
  });

  it("does not take code that only looks alike for the same place", () => {
    expect(joinReply("<!doctype html><p>a</p>\n});", "});\n</html>")).toBe("<!doctype html><p>a</p>\n});});\n</html>");
    expect(joinReply("<!doctype html><script>f(a, b)", ")")).toBe("<!doctype html><script>f(a, b))");
    expect(joinReply("<!doctype html>\n    </div>\n  ", "  </div>\n</div>")).toBe("<!doctype html>\n    </div>\n    </div>\n</div>");
    // The end of one line and the start of the next are the same place, however short.
    expect(joinReply("<!doctype html><script>\n});\nco", "});\nconst a = 1;")).toBe("<!doctype html><script>\n});\nconst a = 1;");
  });

  it("takes a file that was started over when it is complete, with the header it had, and nothing else", () => {
    const [have] = cut("(function(){ doc");
    expect(joinReply(have, whole)).toBe(whole);
    expect(joinReply(have, DOC)).toBe(whole);
    expect(joinReply(have, `@@SAY Again.\n${whole}`)).toBe(`@@SAY Again.\n${whole}`);
    expect(joinReply(have, whole.slice(0, -40))).toBeNull();
    expect(joinReply(have, " \n")).toBeNull();
    // A document the app writes from its own script is no new start.
    expect(joinReply("<!doctype html><script>const page = `", "<!doctype html><p>Report</p></html>`;</script></html>")).toBe("<!doctype html><script>const page = `<!doctype html><p>Report</p></html>`;</script></html>");
  });

  it("starts an open edit again when the model does, and keeps the ones before it", () => {
    const one = "<<<<<<< SEARCH\na\n=======\nb\n>>>>>>> REPLACE\n";
    const two = "<<<<<<< SEARCH\nc\n=======\nd\n>>>>>>> REPLACE";
    expect(joinReply(`${one}<<<<<<< SEARCH\nc\n===`, two)).toBe(one + two);
    expect(joinReply(one, two)).toBe(one + two);
    expect(joinReply(`${one}<<<<<<< SEARCH\nc\n===`, "====\nd\n>>>>>>> REPLACE")).toBe(one + two);
  });
});
