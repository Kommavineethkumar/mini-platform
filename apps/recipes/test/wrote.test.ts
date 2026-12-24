import { describe, expect, it } from "vitest";
import type { StepResult } from "../src/core";
import { WROTE_FIRST, atRest, wroteOf } from "../src/wrote";

const step = (text: string, more: Partial<StepResult> = {}, out: Record<string, unknown> = {}): StepResult => ({ action: "notes.create.v1", status: "ok", ms: 1, output: { note: { id: "n1", title: "Thursday", text }, ...out }, ...more });
const read = (text: string, more?: Partial<StepResult>, out?: Record<string, unknown>) => wroteOf({ steps: [step(text, more, out)] }, 0);

describe("wroteOf", () => {
  it("reads a note line by line, without its title and its marks", () => {
    expect(read("# Thursday\n\n## Meetings\n\n- **10:00** [Pricing](https://a.test/x_(1))\n  - with Sam\n- [ ] Call `Ana`\n- [x] Pay rent\nThe end")?.lines).toEqual([
      { kind: "head", text: "Meetings" }, { kind: "item", text: "10:00 Pricing" }, { kind: "item", text: "with Sam", deep: 1 },
      { kind: "todo", text: "Call Ana" }, { kind: "done", text: "Pay rent" }, { kind: "text", text: "The end" },
    ]);
  });
  it("hides what looks like a secret", () => {
    expect(JSON.stringify(read("Thursday\napi_key=sk-abcdefghijklmnopqrstuvwx1234567890"))).not.toContain("abcdefghijklmnop");
  });
  it("shows nothing for a note that is only its title, a step that wrote none, one that was taken back, or an answer kept in part", () => {
    expect(read("Thursday")).toBeNull();
    expect(read("Thursday\nx", { action: "notes.get.v1" })).toBeNull();
    expect(read("Thursday\nx", { status: "error" })).toBeNull();
    expect(read("Thursday\nx", { output: '{"note":{"text":"Thurs…' })).toBeNull();
    expect(wroteOf({ steps: [step("Thursday\nx")], undone: { at: 1, steps: [0] } }, 0)).toBeNull();
  });
});

describe("atRest", () => {
  const long = Array.from({ length: 20 }, (_, i) => `- line ${i}`).join("\n");
  it("starts with the first lines of a new note, and the last of one that was added to", () => {
    const made = read(long), added = read(long, { action: "notes.append.v1" }, { created: false });
    if (!made || !added) throw new Error("nothing read");
    expect(atRest(made)).toMatchObject({ left: 20 - WROTE_FIRST });
    expect(atRest(made).lines[0]?.text).toBe("line 0");
    expect(atRest(added).lines.at(-1)?.text).toBe("line 19");
    expect(read(long, { action: "notes.append.v1" }, { created: true })?.added).toBe(false);
  });
});
