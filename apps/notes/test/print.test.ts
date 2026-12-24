import { describe, expect, it } from "vitest";
import { headed, paperOf } from "../src/print/paper";

describe("a note on paper", () => {
  it("draws a plain first line as the heading, and leaves every other start as it is", () => {
    expect(headed("Team offsite\n\nTwo days")).toBe("# Team offsite\n\nTwo days");
    expect(headed("\n\nOnly a title")).toBe("\n\n# Only a title");
    for (const s of ["# Already", "- [ ] a to-do\n\nx", "1. one\n\nx", "> said\n\nx", "| a | b |\n|---|---|", "```\nx\n```", "---\n\nx", "![p](a.png)\n\nx", "A paragraph\nthat goes on", ""]) expect(headed(s), s).toBe(s);
  });
  it("names the PDF after the note, and escapes whatever the note says", () => {
    const p = paperOf("Budget: Q1/Q2\n\n<img src=x onerror=alert(1)> **bold**");
    expect(p.name).not.toMatch(/[/:]|\.html$/);
    expect(p.name).toContain("Budget");
    expect(p.html).toContain("<h1>Budget: Q1/Q2</h1>");
    expect(p.html).not.toContain("<img");
    expect(p.html).toContain("<strong>bold</strong>");
  });
});
