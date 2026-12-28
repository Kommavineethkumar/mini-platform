import { tableProblems } from "../src/core/app/records";
import { isGlyph } from "../src/core/appIcon";
import { describe, expect, it } from "vitest";
import { checkApp } from "../src/core/app/check";
import { applyEdits } from "../src/core/app/edits";
import { DEFAULT_STYLE } from "../src/core/app/look";
import type { AppHeader } from "../src/core/app/format";
import {
  EDIT_PROMPT_TOKEN_BUDGET,
  briefSystemPrompt,
  continueMessages,
  createMessages,
  EDIT_INSTRUCTION,
  editMessages,
  FILE_LIMIT_KB,
  ROOMY_WINDOW,
  sizeText,
  sourceLimit,
  isSmallMemory,
  MAX_POLISH_FINDINGS,
  maxTokens,
  pageText,
  POLISH_FOCUS_CHARS,
  POLISH_INSTRUCTION,
  polishMessages,
  REPAIR_FORMAT,
  repairMessages,
  REVIEW_RULES_CHARS,
  reviewTrace,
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

  it("plans for a team where the app is for one, and leaves who may do what to Mini", () => {
    const plan = briefSystemPrompt();
    expect(plan).toContain("everyone in it sees and changes the same records");
    expect(plan).toContain("plan no roles or permissions");
    expect(plan).toContain("No record is hidden from some of them");
    expect(systemPrompt()).toContain('data-mini-needs="add leads"');
    expect(plan).not.toMatch(/Not there:[^\n]*several people/);
  });

  it("carries the house rules the probes showed small models need", () => {
    const prompt = systemPrompt();
    expect(prompt).toContain("Compute every number from one function");
    expect(prompt).toContain("Never use alert()");
    expect(prompt).toContain("Declare every const and let before any function that runs at start reads it.");
  });

  it("leaves the look to the page Mini supplies: no token sheet, no style direction, no sizes", () => {
    const prompt = systemPrompt();
    expect(prompt).toContain("Use the PAGE structure in the request and the supplied controls.");
    expect(prompt).toContain("Use one app style block for unique elements only. Leave the base classes intact.");
    // The colour variables are named, so the model never hard-codes a colour that breaks in dark mode.
    for (const v of ["--page", "--card", "--border", "--text", "--muted", "--accent", "--on-accent", "--danger"]) expect(prompt).toContain(`var(${v})`);
    expect(prompt).toContain("never a fixed colour");
    // No fixed sizes that contradict the compact density, and no load and save for the model to write itself.
    expect(prompt).not.toContain("inputs keep min-height 40px");
    expect(prompt).toContain("tables and settings, one render function per view");
    expect(prompt).toContain("Check the worked example before returning the file.");
    for (const gone of ["data-mini-look", "THE LOOK", "art director", "PATTERNS", "Build everything the brief asks for", "20-35 KB"]) expect(prompt).not.toContain(gone);
  });

  it("keeps records in tables, examples apart from them, and only settings under app: keys", () => {
    const prompt = systemPrompt();
    expect(prompt).toContain('mini.table("leads")');
    expect(prompt).toContain("shows examples until the person has a record of their own");
    expect(prompt).toContain("Keep settings and single values under app: keys with load() and save().");
    // The declaration it is shown is one the checks take.
    const shown = /<script type="application\/json" data-mini-tables>[\s\S]*?<\/script>/.exec(prompt)?.[0] ?? "";
    expect(tableProblems(shown, 'mini.table("leads"); mini.table("contacts");')).toEqual([]);
  });

  it("never offers schedule, which html apps cannot use", () => {
    expect(systemPrompt()).not.toContain('"schedule"');
  });

  it("lists only symbols an app can have", () => {
    const list = /"icon":"<one of: ([^>]+)>"/.exec(systemPrompt());
    expect(list).not.toBeNull();
    const icons = (list?.[1] ?? "").split(",").map((name) => name.trim());
    expect(icons.length).toBeGreaterThan(5);
    for (const icon of icons) expect(isGlyph(icon), icon).toBe(true);
  });
});

describe("messages", () => {
  it("create sends the system prompt, the request and the page structure", () => {
    expect(createMessages("A habit tracker")).toEqual([
      { role: "system", content: systemPrompt() },
      { role: "user", content: `A habit tracker\n\n${pageText(DEFAULT_STYLE)}` },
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
        REPAIR_FORMAT,
      ].join("\n"),
    );
  });

  it("a repair that could not be used is named before the problems, so the next reply can correct it", () => {
    const [, , , user] = repairMessages(sent, "reply", {
      kind: "problems",
      problems: [{ code: "js.error", message: "total is not defined" }],
      unused: "Edit 1 did not match the app.",
    });
    expect(user.content.startsWith("Your last reply could not be used, so the file is unchanged: Edit 1 did not match the app.\n")).toBe(true);
    expect(user.content.endsWith(REPAIR_FORMAT)).toBe(true);
  });

  it("a cut-off reply asks for a shorter whole file", () => {
    const [, , , user] = repairMessages(sent, "<!doctype html><html>", { kind: "truncated" });
    expect(user.content).toBe(
      "Your reply was cut off. Reply again with the whole file, shorter, well under 90 KB: remove extra comments and repeated styles, keep every feature.",
    );
  });
});

describe("how large a file may be", () => {
  it("is told to the planner and the builder once, as what a reply holds and the checks take", () => {
    for (const prompt of [briefSystemPrompt(), systemPrompt()]) expect(prompt.split("90 KB")).toHaveLength(2);
    // Code runs at about 3.3 characters a token (measured on finished apps), so the whole reply budget is just over the number.
    expect(FILE_LIMIT_KB * KB).toBeLessThanOrEqual(maxTokens("") * 3.3);
    const sizeError = (kb: number) => checkApp(`<!doctype html><html><body><script>${sized(kb * KB)}</script></body></html>`, HEADER, [], sourceLimit(undefined)).some((p) => p.code === "html.size" && p.severity === "error");
    expect(sizeError(FILE_LIMIT_KB)).toBe(false);
    expect(sizeError(FILE_LIMIT_KB + 10)).toBe(true);
  });

  it("depends on what the model takes in at once, and a change to a large app is told what is left", () => {
    expect([undefined, 65_536, ROOMY_WINDOW - 1, ROOMY_WINDOW, 200_000].map((w) => sourceLimit(w) / KB)).toEqual([96, 96, 96, 160, 160]);
    expect(sizeText(sized(40 * KB), 96 * KB)).toBe("");
    expect(sizeText(sized(80 * KB), 160 * KB)).toBe("SIZE: the file is 80 KB and may be up to 160 KB, so 80 KB are left.");
    expect(sizeText(sized(92 * KB), 96 * KB)).toContain("so 4 KB are left. That is little: also shorten code");
    const history = { header: { name: "Tally", description: "Count.", icon: "check", permissions: [] }, turns: [{ ask: "A tally" }] };
    expect(editMessages(history, sized(92 * KB), "Add a chart", undefined, { limit: 160 * KB }).at(-1)?.content).toContain("so 68 KB are left.");
    const tooLarge = repairMessages([], "", { kind: "problems", problems: [{ code: "html.size", message: "The app is too large (108 KB). Keep it under 96 KB." }] }).at(-1)?.content;
    expect(tooLarge).toContain("Take nothing away that the person can see or do");
    expect(tooLarge).not.toContain("Keep everything else unchanged");
  });

  it("goes on with a cut-off reply only inside the budget of a turn that carries the file", () => {
    const sent = createMessages("A habit tracker");
    const messages = continueMessages(sent, `@@SAY Hi\n<!doctype html><html>${sized(300)}`, 5 * KB);
    expect(messages?.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    expect(messages?.at(-1)?.content).toContain("End the file within 5 KB more.");
    expect(continueMessages(sent, "<<<<<<< SEARCH\n<p>", 5 * KB)?.at(-1)?.content).not.toContain("KB");
    expect(continueMessages(sent, `<!doctype html>${sized(EDIT_PROMPT_TOKEN_BUDGET * 3)}`, 5 * KB)).toBeNull();
  });
});

describe("what a plan says of an export", () => {
  it("includes the linked records or says what it leaves out", () => {
    expect(briefSystemPrompt()).toContain("an export includes linked records (a candidate's notes) or says what it leaves out");
  });
});

describe("budgets", () => {
  it("maxTokens follows min(28000, max(22000, round(bytes/3*1.3) + 3000)), and all of it for a new app", () => {
    expect(maxTokens("")).toBe(28000);
    expect(maxTokens(sized(1 * KB))).toBe(22000);
    expect(maxTokens(sized(40 * KB))).toBe(22000);
    expect(maxTokens(sized(50 * KB))).toBe(25187);
    expect(maxTokens(sized(60 * KB))).toBe(28000);
  });

  it("polishMessages is the build prompt, the current file and the problems, and null over the budget", () => {
    const html = "<!doctype html><html><body><p>Hi</p></body></html>";
    const messages = polishMessages(html, [{ code: "layout.overlap", message: "Text overlaps other text." }]);
    expect(messages?.[0]).toEqual({ role: "system", content: systemPrompt() });
    expect(messages?.[1].content).toBe(`The app's current file:\n${html}\n\n${POLISH_INSTRUCTION}\nDefects (measured by rendering the app):\n- Text overlaps other text.`);
    expect(polishMessages(sized(EDIT_PROMPT_TOKEN_BUDGET * 3), [{ code: "layout.blank", message: "Empty." }])).toBeNull();
  });

  it("polishMessages names what the first frame keeps, at most 350 characters, and at most three defects", () => {
    const html = "<!doctype html><html><body><p>Hi</p></body></html>";
    const problems = ["One.", "Two.", "Three.", "Four."].map((message) => ({ code: "layout.overlap", message }));
    const content = polishMessages(html, problems, `the focal object (Balances) ${"x".repeat(600)}`)?.[1].content ?? "";
    expect(content).toContain("\nKeep: the focal object (Balances) x");
    expect(content.split("\n").find((l) => l.startsWith("Keep: "))!.length).toBe("Keep: ".length + POLISH_FOCUS_CHARS);
    expect(content).toContain("- Three.");
    expect(content).not.toContain("- Four.");
    expect(MAX_POLISH_FINDINGS).toBe(3);
  });

  it("the polish instruction is a measurable target: CSS and static classes only, no hiding, @@OK when it needs logic", () => {
    for (const part of ["at most three unique edit blocks", "Change CSS or static class attributes only", "Preserve scripts", "Never hide content", "overflow:hidden", "reply @@OK"]) {
      expect(POLISH_INSTRUCTION).toContain(part);
    }
  });

  it("reviewTrace asks for the worked example to be traced and carries at most 600 characters of RULES", () => {
    expect(reviewTrace("")).toContain("Trace the example through the actual handler, save, reload and render.");
    expect(reviewTrace("")).toContain("Fix the first failing transition.");
    expect(reviewTrace("")).not.toContain("RULES");
    const traced = reviewTrace(`Balance = paid - share. ${"y".repeat(2000)}`);
    expect(traced).toContain("RULES (from the plan)\nBalance = paid - share.");
    expect(traced.split("RULES (from the plan)\n")[1].length).toBe(REVIEW_RULES_CHARS);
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

describe("withSource", () => {
  it("quotes the line a problem points at, and leaves a problem without a line alone", async () => {
    const { withSource, repairMessages } = await import("../src/core/app/prompt");
    const html = "<script>\n  const a = ['x\", 1];\n</script>";
    const problems = withSource<import("../src/core/app/prompt").RepairProblem>([{ code: "js.syntax", message: "Bad.", line: 2 }, { code: "layout.blank", message: "Empty." }], html);
    expect(problems[0].source).toBe("const a = ['x\", 1];");
    expect(problems[1].source).toBeUndefined();
    const [, , user] = repairMessages([{ role: "user", content: "u" }], "r", { kind: "problems", problems });
    expect(user.content).toContain("That line reads: const a = ['x\", 1];");
  });

  it("cuts a very long line", async () => {
    const { withSource } = await import("../src/core/app/prompt");
    const [p] = withSource<import("../src/core/app/prompt").RepairProblem>([{ code: "js.syntax", message: "Bad.", line: 1 }], "x".repeat(900));
    expect(p.source?.length).toBe(401);
  });
});
