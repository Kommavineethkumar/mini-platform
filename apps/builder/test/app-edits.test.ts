import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyEdits, type EditResult, FULL_DOCUMENT_WINS_BYTES, preferFullDocument } from "../src/core/app/edits";
import { type EditBlock, parseReply } from "../src/core/app/format";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const SRC = `<!doctype html>
<html>
<body>
  <main id="app">
    <h1>Habits</h1>
    <ul id="list"></ul>
  </main>
<script>
  function render() {
    list.textContent = "";
  }
  render();
</script>
</body>
</html>`;

function ok(result: EditResult): Extract<EditResult, { ok: true }> {
  if (!result.ok) throw new Error(`expected the edit to apply, got ${JSON.stringify(result.failures)}`);
  return result;
}

function failed(result: EditResult): Extract<EditResult, { ok: false }> {
  if (result.ok) throw new Error("expected the edit to fail");
  return result;
}

describe("applyEdits: matching tiers", () => {
  it("applies an exact, unique match", () => {
    const r = ok(applyEdits(SRC, [{ search: "    <h1>Habits</h1>", replace: "    <h1>My habits</h1>" }]));
    expect(r.applied).toBe(1);
    expect(r.html).toBe(SRC.replace("<h1>Habits</h1>", "<h1>My habits</h1>"));
  });

  it("matches when the model added trailing whitespace", () => {
    const r = ok(applyEdits(SRC, [{ search: "    <h1>Habits</h1>  \n    <ul id=\"list\"></ul>\t", replace: "    <h2>Habits</h2>\n    <ul id=\"list\"></ul>" }]));
    expect(r.html).toContain("    <h2>Habits</h2>\n    <ul id=\"list\"></ul>\n  </main>");
  });

  it("matches with the wrong indentation and keeps the file's indentation", () => {
    const search = "function render() {\n  list.textContent = \"\";\n}";
    const replace = "function render() {\n  list.textContent = \"\";\n  count.textContent = \"0\";\n}";
    const r = ok(applyEdits(SRC, [{ search, replace }]));
    expect(r.html).toContain('  function render() {\n    list.textContent = "";\n    count.textContent = "0";\n  }\n  render();');
  });

  it("matches when a space or a line break inside is another one, and only in one place", () => {
    const source = '<script>\nconst t = {"started":"date","status":"choice: Active"};\nfunction go() { return 1; }\n</script>';
    const one = applyEdits(source, [{ search: '{"started":"date", "status": "choice: Active"}', replace: '{"started":"date","time":"text","status":"choice: Active"}' }]);
    expect(one).toMatchObject({ ok: true, html: source.replace('"date",', '"date","time":"text",') });
    const two = applyEdits(source, [{ search: "function go() {\n  return 1;\n}", replace: "function go() {\n  return 2;\n}" }]);
    expect(two).toMatchObject({ ok: true, html: expect.stringContaining("\nfunction go() {\n  return 2;\n}\n</script>") });
    expect(applyEdits(`${source}${source}`, [{ search: "function go() {\n  return 1;\n}", replace: "x" }]).ok).toBe(false);
    // A short one could stand anywhere.
    expect(applyEdits("a + b\n", [{ search: "a+b", replace: "x" }]).ok).toBe(false);
  });

  it("reports the line numbers of an ambiguous match", () => {
    const src = "<p>a</p>\n<p>b</p>\n<p>a</p>\n";
    const r = failed(applyEdits(src, [{ search: "<p>a</p>", replace: "<p>c</p>" }]));
    expect(r.failures).toEqual([{ block: 0, code: "ambiguous", search: "<p>a</p>", lines: [1, 3] }]);
  });

  it("reports ambiguity from the looser tiers too", () => {
    const src = "  <li>x</li>\n  <b>\n    <li>x</li>\n    <b>";
    const r = failed(applyEdits(src, [{ search: "<li>x</li>\n      <b>", replace: "" }]));
    expect(r.failures).toEqual([{ block: 0, code: "ambiguous", search: "<li>x</li>\n      <b>", lines: [1, 3] }]);
  });

  it("reports the 3 nearest lines when nothing matches", () => {
    const r = failed(applyEdits(SRC, [{ search: "    <h1>Habbits</h1>\n    <ol id=\"list\"></ol>", replace: "" }]));
    expect(r.failures).toHaveLength(1);
    const failure = r.failures[0];
    if (failure.code !== "not-found") throw new Error("expected not-found");
    expect(failure.nearest).toHaveLength(3);
    expect(failure.nearest[0]).toEqual({ line: 5, text: "    <h1>Habits</h1>" });
  });

  it("allows an empty SEARCH only when the source is empty", () => {
    expect(ok(applyEdits("", [{ search: "", replace: "<!doctype html>" }])).html).toBe("<!doctype html>");
    expect(failed(applyEdits(SRC, [{ search: "", replace: "x" }])).failures[0]).toMatchObject({ code: "not-found", nearest: [] });
  });
});

describe("applyEdits: several blocks", () => {
  it("applies blocks in order, each against the result of the one before", () => {
    const blocks: EditBlock[] = [
      { search: "<h1>Habits</h1>", replace: "<h1>Habits</h1>\n    <p id=\"count\"></p>" },
      { search: '<p id="count"></p>', replace: '<p id="count" class="sub"></p>' },
    ];
    const r = ok(applyEdits(SRC, blocks));
    expect(r.applied).toBe(2);
    expect(r.html).toContain('<h1>Habits</h1>\n    <p id="count" class="sub"></p>\n    <ul');
  });

  it("is atomic: one failure commits nothing, and partial shows the blocks that did match", () => {
    const blocks: EditBlock[] = [
      { search: "<h1>Habits</h1>", replace: "<h1>Changed</h1>" },
      { search: "<footer></footer>", replace: "" },
    ];
    const r = failed(applyEdits(SRC, blocks));
    expect(r.failures.map((f) => [f.block, f.code])).toEqual([[1, "not-found"]]);
    expect(r.partial).toContain("<h1>Changed</h1>");
    expect(r).not.toHaveProperty("html");
  });

  it("works on CRLF source and CRLF blocks", () => {
    const crlf = SRC.replace(/\n/g, "\r\n");
    const r = ok(applyEdits(crlf, [{ search: "    <h1>Habits</h1>\r\n    <ul id=\"list\"></ul>", replace: "    <ul id=\"list\"></ul>" }]));
    expect(r.html).not.toContain("\r");
    expect(r.html).toContain('  <main id="app">\n    <ul id="list"></ul>\n  </main>');
  });
});

describe("applyEdits: whole replies", () => {
  it("applies a reply with 7-character markers", () => {
    const parsed = parseReply('<<<<<<< SEARCH\n    <h1>Habits</h1>\n=======\n    <h1>Today</h1>\n>>>>>>> REPLACE\n');
    if (parsed.kind !== "edits") throw new Error("expected edits");
    expect(ok(applyEdits(SRC, parsed.blocks)).html).toContain("<h1>Today</h1>");
  });

  it("applies the probe's E7 edit reply (weekly chart for the habit tracker) cleanly", () => {
    const parsed = parseReply(fixture("e7_edit.txt"));
    if (parsed.kind !== "edits") throw new Error("expected edits");
    expect(parsed.blocks).toHaveLength(8);
    const r = ok(applyEdits(fixture("e7_base.html"), parsed.blocks));
    expect(r.applied).toBe(8);
    expect(r.html).toContain('<div class="chart" id="chart"></div>');
    expect(r.html).toContain(".bar .col.has{background:var(--accent)}");
    expect(r.html.trimEnd().endsWith("</html>")).toBe(true);
  });
});

describe("preferFullDocument", () => {
  const reply = `<<<<<<< SEARCH\n<h1>Habits</h1>\n=======\n<h1>x</h1>\n>>>>>>> REPLACE\n@@APP\n{"name":"Habits","description":"","icon":"check","permissions":[]}\n@@END\n${SRC}`;

  it("takes the whole document when the source is at most 24 KB", () => {
    const rest = preferFullDocument(SRC, reply);
    expect(rest).not.toBeNull();
    const parsed = parseReply(rest ?? "");
    expect(parsed.kind).toBe("full");
  });

  it("applies the blocks instead when the source is larger, or the reply has no whole document", () => {
    expect(preferFullDocument("x".repeat(FULL_DOCUMENT_WINS_BYTES + 1), reply)).toBeNull();
    expect(preferFullDocument(SRC, "<<<<<<< SEARCH\na\n=======\n</html>\n>>>>>>> REPLACE")).toBeNull();
  });
});
