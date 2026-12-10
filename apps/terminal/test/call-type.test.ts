// Copy as call, typed into the Terminal (src/callType.ts): only one plain `mini call` line as Mini writes it, and only into a
// pane that sits at an empty shell prompt.
import { describe, expect, it } from "vitest";
import { plainCallLine, typeRefusal, type PaneNow } from "../src/callType";
import { LiveSession } from "../src/live";

describe("plainCallLine", () => {
  it("takes the lines Mini writes", () => {
    expect(plainCallLine("mini call notes.create.v1")).toBe("mini call notes.create.v1");
    expect(plainCallLine(`  mini call notes.create.v1 '{"title":"<title>","pinned":<pinned>}'  `)).toBe(`mini call notes.create.v1 '{"title":"<title>","pinned":<pinned>}'`);
    // A quote inside a value is closed, escaped and reopened, as shellWord writes it.
    expect(plainCallLine(`mini call tag.v1 '{"name":"Sam'\\''s"}'`)).toBe(`mini call tag.v1 '{"name":"Sam'\\''s"}'`);
    // Inside single quotes nothing is special to the shell.
    expect(plainCallLine(`mini call a.v1 '{"q":"$(rm -rf ~); echo \`x\` | y > z"}'`)).not.toBeNull();
  });

  it("refuses anything a shell would read as more than the one call", () => {
    for (const bad of [
      "mini call a.v1; rm -rf ~",
      "mini call a.v1 && echo hi",
      "mini call a.v1 | tee out",
      "mini call a.v1 > out",
      "mini call a.v1 $(whoami)",
      "mini call a.v1 `whoami`",
      "mini call a.v1 $HOME",
      'mini call a.v1 "{}"',
      "mini call a.v1 '{}",
      "mini call a.v1 \\x",
      "mini call a.v1\nrm -rf ~",
      "mini call a.v1\rrm -rf ~",
      "mini call a.v1 '\u001b[31m'",
      "mini call",
      "echo mini call a.v1",
      "mini  call a.v1",
      `mini call ${"a".repeat(16_400)}`,
    ]) expect(plainCallLine(bad), bad).toBeNull();
    expect(plainCallLine(undefined)).toBeNull();
    expect(plainCallLine(42)).toBeNull();
  });
});

describe("typeRefusal", () => {
  const ready: PaneNow = { exists: true, accepting: true, fullscreen: false, running: false, agent: false, secret: false, typed: false };
  it("types only at an empty prompt in a view on screen", () => {
    expect(typeRefusal(true, ready)).toBeNull();
    expect(typeRefusal(false, ready)).toBe("hidden");
    expect(typeRefusal(true, { ...ready, exists: false })).toBe("none");
    expect(typeRefusal(true, { ...ready, accepting: false })).toBe("closed");
    expect(typeRefusal(true, { ...ready, agent: true })).toBe("agent");
    expect(typeRefusal(true, { ...ready, fullscreen: true })).toBe("fullscreen");
    expect(typeRefusal(true, { ...ready, running: true })).toBe("running");
    expect(typeRefusal(true, { ...ready, secret: true })).toBe("secret");
    expect(typeRefusal(true, { ...ready, typed: true })).toBe("typed");
  });
});

describe("LiveSession.callTypeNow", () => {
  const pane = (o: { line?: string; type?: string; running?: boolean; typed?: string | null; accepting?: boolean }) => ({
    term: { buffer: { active: { type: o.type ?? "normal", baseY: 0, cursorY: 0, getLine: () => ({ translateToString: () => o.line ?? "~/src $ " }) } } },
    tracker: { current: o.typed === undefined ? "" : o.typed },
    marks: { running: o.running ?? false },
    accepting: o.accepting ?? true,
  });
  const now = (o: Parameters<typeof pane>[0], agent = false) => LiveSession.prototype.callTypeNow.call(pane(o) as never, agent);
  it("reads the pane as it is", () => {
    expect(typeRefusal(true, now({}))).toBeNull();
    expect(typeRefusal(true, now({ type: "alternate" }))).toBe("fullscreen");
    expect(typeRefusal(true, now({ running: true }))).toBe("running");
    expect(typeRefusal(true, now({ typed: "git st" }))).toBe("typed");
    expect(typeRefusal(true, now({ typed: null }))).toBe("typed");
    expect(typeRefusal(true, now({ line: "Password: " }))).toBe("secret");
    expect(typeRefusal(true, now({ accepting: false }))).toBe("closed");
    expect(typeRefusal(true, now({}, true))).toBe("agent");
  });
});
