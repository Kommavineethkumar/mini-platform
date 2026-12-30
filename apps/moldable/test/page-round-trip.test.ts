// A page as markdown and back: copied, kept in Notes, or read, changed and written again by the Agent.
import { describe, expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import { fromMarkdown, newPage, newSnippet, toMarkdown, type Page, type SnippetKind } from "../src/core/notebook";
import worker from "../src/worker";
import manifest from "../manifest.json";

const page = (...parts: [SnippetKind, string][]): Page => ({ ...newPage("T"), snippets: parts.map(([k, s]) => newSnippet(k, s)) });
const parts = (p: Page) => p.snippets.map((s) => [s.kind, s.source]);

describe("a page as markdown", () => {
  it("keeps a script whole that writes a code block itself", () => {
    const made = page(["script", "const md = `\n```js\n1 + 1\n```\n`;\nmd.length"], ["text", "After"], ["example", "example('a', () => '````')"], ["script", "`\n````\n`"]);
    expect(parts(fromMarkdown(toMarkdown(made)))).toEqual(parts(made));
    // One that has none is written as before, so that older notes and pages read the same.
    expect(toMarkdown(page(["script", "1 + 1"]))).toBe("# T\n\n```moldscript\n1 + 1\n```\n");
  });

  it("keeps the scripts after a text whose code block was not closed", () => {
    const back = parts(fromMarkdown(toMarkdown(page(["text", "Look:\n```js\nlet a"], ["script", "2 + 2"], ["example", "example('x', () => 1)"]))));
    expect(back.slice(1)).toEqual([["script", "2 + 2"], ["example", "example('x', () => 1)"]]);
    expect(back[0][1]).toContain("let a");
  });
});

describe("the Agent writes a page", () => {
  it("that stays pinned, and stays the same when nothing was changed", async () => {
    const h = createTestHost({ manifest: manifest as never }), was: Page = { ...page(["text", "Hi"], ["script", "`\n```\n`"]), id: "p_1", title: "Orders", pinned: true };
    h.kv.set("page:p_1", was);
    const { markdown } = await h.run<{ markdown: string }>(worker, "moldable.page.read.v1", { title: "Orders" });
    expect(await h.run(worker, "moldable.page.write.v1", { title: "Orders", markdown })).toEqual({ id: "p_1", created: false });
    const now = h.kv.get("page:p_1") as Page;
    expect(now).toMatchObject({ id: "p_1", title: "Orders", pinned: true });
    expect(parts(now)).toEqual(parts(was));
  });
});
