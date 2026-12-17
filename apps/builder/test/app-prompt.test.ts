import { ICONS } from "@mini/kit/src/icons";
import { describe, expect, it } from "vitest";
import { applyEdits } from "../src/core/app/edits";
import type { AppHeader } from "../src/core/app/format";
import {
  createMessages,
  EDIT_INSTRUCTION,
  editMessages,
  isSmallMemory,
  maxTokens,
  repairMessages,
  systemPrompt,
  wantsFullRewrite,
} from "../src/core/app/prompt";

const HEADER: AppHeader = { name: "Habit tracker", description: "Track daily habits.", icon: "check", permissions: ["storage.kv"] };
const KB = 1024;
const sized = (bytes: number) => "a".repeat(bytes);

describe("systemPrompt", () => {
  it("is the planned text", () => {
    expect(systemPrompt()).toMatchSnapshot();
  });

  it("carries the house rules the probes showed small models need", () => {
    const prompt = systemPrompt();
    expect(prompt).toContain("Do not add a theme switch");
    expect(prompt).toContain("--on-accent (text on accent fills)");
    expect(prompt).toContain("never redefine them");
    expect(prompt).toContain("Compute every number from one function");
  });

  it("never offers schedule, which html apps cannot use", () => {
    expect(systemPrompt()).not.toContain('"schedule"');
  });

  it("lists only icons the kit has", () => {
    const list = /"icon":"<one of: ([^>]+)>"/.exec(systemPrompt());
    expect(list).not.toBeNull();
    const icons = (list?.[1] ?? "").split(",").map((name) => name.trim());
    expect(icons.length).toBeGreaterThan(5);
    for (const icon of icons) expect(Object.keys(ICONS)).toContain(icon);
  });
});

describe("messages", () => {
  it("create sends the system prompt and the request", () => {
    expect(createMessages("A habit tracker")).toEqual([
      { role: "system", content: systemPrompt() },
      { role: "user", content: "A habit tracker" },
    ]);
  });

  it("edit includes only the current file, never older turns or sources", () => {
    const history = { header: HEADER, turns: [{ ask: "A habit tracker" }, { ask: "Add streaks" }, { ask: "Make it blue" }] };
    const messages = editMessages(history, "<!doctype html><html>CURRENT</html>", "Add a reset button");
    expect(messages.map((message) => message.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(messages[1].content).toBe("A habit tracker");
    expect(messages[2].content).toBe(`@@APP\n${JSON.stringify(HEADER)}\n@@END\n<!doctype html><html>CURRENT</html>`);
    expect(messages[3].content).toBe(`${EDIT_INSTRUCTION}Add a reset button`);
    const all = messages.map((message) => message.content).join("\n");
    expect(all).not.toContain("Add streaks");
    expect(all).not.toContain("Make it blue");
  });

  it("the edit instruction ends ready for the change and allows one @@SAY line", () => {
    expect(EDIT_INSTRUCTION.endsWith("Change: ")).toBe(true);
    expect(EDIT_INSTRUCTION).toContain("you may start with one @@SAY line");
  });
});

describe("repairMessages", () => {
  const sent = createMessages("A habit tracker");

  it("an edit miss shows each failed SEARCH with the nearest lines or the matching lines", () => {
    const result = applyEdits("<ul>\n  <li>one</li>\n  <li>one</li>\n</ul>", [
      { search: "<li>one</li>", replace: "<li>two</li>" },
      { search: "<ol>", replace: "<ul>" },
    ]);
    if (result.ok) throw new Error("expected both blocks to fail");
    const messages = repairMessages(sent, "bad reply", { kind: "edit-miss", failures: result.failures });
    expect(messages.slice(0, 2)).toEqual(sent);
    expect(messages[2]).toEqual({ role: "assistant", content: "bad reply" });
    const text = messages[3].content;
    expect(text.startsWith("Some edit blocks did not match the current file.")).toBe(true);
    expect(text).toContain("Block 1: matches at lines 2, 3; add more context");
    expect(text).toContain("Block 2 SEARCH:\n<ol>\n");
    expect(text).toContain("Block 2: not found. Nearest lines:\n");
    expect(text.endsWith("copying the SEARCH text exactly from the current file.")).toBe(true);
  });

  it("problems are one per line with their line, code and the click that caused them", () => {
    const [, , , user] = repairMessages(sent, "reply", {
      kind: "problems",
      problems: [
        { code: "js.error", message: "total is not defined", line: 42, after: "Add" },
        { code: "html.network", message: "The app reaches the internet directly, which Mini blocks. Call a site only through mini.net.fetch, with its exact host declared in the header." },
      ],
    });
    expect(user.content).toBe(
      [
        "The app has problems. Fix them with edit blocks only:",
        'line 42 js.error: total is not defined (after clicking "Add")',
        "html.network: The app reaches the internet directly, which Mini blocks. Call a site only through mini.net.fetch, with its exact host declared in the header.",
        "Keep everything else unchanged.",
      ].join("\n"),
    );
  });

  it("a cut-off reply asks for a shorter whole file", () => {
    const [, , , user] = repairMessages(sent, "<!doctype html><html>", { kind: "truncated" });
    expect(user.content).toBe(
      "Your reply was cut off. Reply again with the whole file, shorter: remove extra comments and repeated styles, keep every feature.",
    );
  });
});

describe("budgets", () => {
  it("maxTokens follows min(14000, max(9000, round(bytes/3*1.3) + 2000))", () => {
    expect(maxTokens("")).toBe(9000);
    expect(maxTokens(sized(20 * KB))).toBe(10875);
    expect(maxTokens(sized(60 * KB))).toBe(14000);
  });

  it("maxTokens counts bytes, not characters", () => {
    expect(maxTokens("é".repeat(10 * KB))).toBe(maxTokens(sized(20 * KB)));
  });

  it("wantsFullRewrite is true up to 24 KB and false above", () => {
    expect(wantsFullRewrite(sized(24 * KB))).toBe(true);
    expect(wantsFullRewrite(sized(24 * KB + 1))).toBe(false);
  });

  it("a context window under 16384 is a small memory; an unknown one is not", () => {
    expect(isSmallMemory(8192)).toBe(true);
    expect(isSmallMemory(16384)).toBe(false);
    expect(isSmallMemory(undefined)).toBe(false);
  });
});
