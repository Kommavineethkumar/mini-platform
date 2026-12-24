// Links of the Markdown preview that stay in the workspace: which there are, where they go, and which heading they name.
import { describe, expect, it } from "vitest";
import { parseMarkdown, renderMarkdown } from "../src/markdown";
import { headingAt, localHref, resolveLink, slugOf } from "../src/previewLinks";

describe("links inside the workspace", () => {
  it("takes a file's path or a heading, and nothing with a scheme or a host", () => {
    expect(["notes/trip.md", " ../a.md ", "#dates", "/top.md"].map(localHref)).toEqual(["notes/trip.md", "../a.md", "#dates", "/top.md"]);
    for (const no of ["javascript:alert(1)", " JavaScript:x", "data:text/html,x", "file:///etc/passwd", "//evil.test/a", "\\\\host\\a", "C:\\a", "#", "", "a\0b"]) expect(localHref(no)).toBeNull();
  });

  it("goes from the file the link is in, and never out of the folder", () => {
    expect(resolveLink("docs/plan.md", "trip.md")).toEqual({ path: "docs/trip.md", heading: "" });
    expect(resolveLink("docs/plan.md", "../read%20me.md#What%20now")).toEqual({ path: "read me.md", heading: "What now" });
    expect(resolveLink("docs/plan.md", "/top.md?x=1")).toEqual({ path: "top.md", heading: "" });
    expect(resolveLink("plan.md", "./plan.md#dates")).toEqual({ path: "", heading: "dates" });
    expect(resolveLink("plan.md", "#dates")).toEqual({ path: "", heading: "dates" });
    expect(resolveLink("docs/plan.md", "../../etc/passwd")).toBeNull();
    expect(resolveLink("docs/plan.md", "..%2F..%2Fsecret")).toBeNull();
    expect(resolveLink("docs/plan.md", "..")).toBeNull();
    expect(resolveLink("plan.md", "100%.md")).toEqual({ path: "100%.md", heading: "" });
  });

  it("finds a heading by the name other tools give it, and the second of two alike", () => {
    expect(slugOf("What's new? (2026)")).toBe("whats-new-2026");
    const all = ["Plan", "Dates", "Dates", "Días"];
    expect(["dates", "dates-1", "días", "Dates", "gone"].map((s) => headingAt(all, s))).toEqual([1, 2, 3, 1, -1]);
  });
});

it("draws such a link only where a press can follow it; elsewhere its words stay", () => {
  const src = "See [the **notes**](notes/trip.md).";
  expect(parseMarkdown(src)[0]).toMatchObject({ t: "para", children: ["See ", { t: "file", href: "notes/trip.md" }, "."] });
  expect(JSON.stringify(renderMarkdown(src))).not.toContain("notes/trip.md");
  expect(JSON.stringify(renderMarkdown(src, { onFile: () => {} }))).toContain("notes/trip.md");
});
