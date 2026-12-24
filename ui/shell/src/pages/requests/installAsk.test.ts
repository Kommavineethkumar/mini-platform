// What an install request asks for (logic): the install review's lines read from an untyped detail, sensitive ones first.
import { describe, expect, it } from "vitest";
import { capabilityInfo } from "@mini/types";
import { DONT_ALLOW, INSTALL_LINES_MAX, bundledNote, detailView, installAsk, morePermissionsLabel } from "./logic";
import { must } from "../../testSupport";
import { PLATFORM_TOOLS_DETAIL, WORKSPACE } from "./installAsk.fixture";

describe("what an install request asks for", () => {
  it("reads the lines the host sends for Platform tools, sensitive ones first, in the install review's words", () => {
    const ask = must(installAsk("install", PLATFORM_TOOLS_DETAIL));
    expect(ask.lines.map((l) => [l.title, l.sentence, l.sensitive])).toEqual([
      ["Network", "Send and receive data with any website", true],
      ["Run programs", "Run programs on this computer: git, node, npm and 14 more", true],
      ["Git (read and change)", `See and change (stage, commit, worktrees, fetch and push) git repositories in ${WORKSPACE}`, true],
      ["Activity log", "Read the activity log", true],
    ]);
    expect(ask.rest.map((l) => l.title)).toEqual(["Notifications", "Its own storage", "AI models", "Schedule", "Shorten or translate text"]);
    expect(ask.rest.some((l) => l.sensitive)).toBe(false);
    expect(ask.more).toBe(0);
    // Every line is the shared table's, never a sentence of this page's own.
    for (const l of [...ask.lines, ...ask.rest]) {
      const c = must(PLATFORM_TOOLS_DETAIL.capabilities.find((x) => x.id === l.id));
      const info = capabilityInfo(l.id, { ...c.constraints, reason: c.reason });
      expect([l.title, l.sentence, l.sensitive]).toEqual([info.title, info.sentence, info.sensitive]);
      expect(l.reason).toBe(c.reason);
    }
    expect(ask.description).toBe(PLATFORM_TOOLS_DETAIL.description);
    expect(ask.note).toBe(bundledNote("Platform tools"));
    expect(ask.note).toBe(`Platform tools is part of Mini and was added in an update. If you choose ${DONT_ALLOW}, nothing changes, and you can still add it from the Library.`);
    // The raw lines, the reason code and the name are said above, so they are not rows again.
    expect(ask.rows.map(([k]) => k)).toEqual(["App id", "Version", "Publisher", "Source", "Scope", "Checksum"]);
  });

  it("says the bundled sentence only for a bundled addition", () => {
    expect(installAsk("install", { ...PLATFORM_TOOLS_DETAIL, reason: "other" })?.note).toBeUndefined();
    expect(installAsk("install", { capabilities: [{ id: "notify" }], reason: "bundled_addition" })?.note).toMatch(/^This app is part of Mini/);
  });

  it("keeps a short list whole and in the app's order after the sensitive ones", () => {
    const ask = must(installAsk("install", { capabilities: [{ id: "notify" }, { id: "host.pty" }, { id: "model" }] }));
    expect(ask.lines.map((l) => l.id)).toEqual(["host.pty", "notify", "model"]);
    expect(ask.rest).toEqual([]);
  });

  it("never puts a sensitive line behind the disclosure, and lights a permission it does not know", () => {
    const ids = ["notify", "model", "schedule", "condense", "host.pty", "vault", "browser.data", "portal.api", "device.microphone", "from.the.future"];
    const ask = must(installAsk("install", { capabilities: ids.map((id) => ({ id, perUse: id === "vault" })) }));
    expect(ask.lines.map((l) => l.id)).toEqual(["host.pty", "vault", "browser.data", "portal.api", "device.microphone", "from.the.future"]);
    expect(ask.lines.every((l) => l.sensitive)).toBe(true);
    expect(ask.lines.find((l) => l.id === "vault")?.perUse).toBe(true);
    expect(ask.rest.map((l) => l.id)).toEqual(["notify", "model", "schedule", "condense"]);
  });

  it("ignores entries of the wrong shape and caps a very long list with a count", () => {
    const bad = [null, 3, "net.fetch", [], {}, { id: 7 }, { id: "" }, { id: "x".repeat(500) }];
    const ask = must(installAsk("install", { capabilities: [...bad, { id: "net.fetch", constraints: "nope", reason: 9 }, { id: "notify", constraints: [1] }] }));
    expect(ask.lines.map((l) => [l.id, l.sentence, l.reason])).toEqual([["net.fetch", "Send and receive data over the internet", undefined], ["notify", "Show progress and messages in Mini", undefined]]);
    const many = must(installAsk("install", { capabilities: Array.from({ length: 500 }, () => ({ id: "notify" })) }));
    expect(many.lines.length + many.rest.length).toBe(INSTALL_LINES_MAX);
    expect(many.more).toBe(500 - INSTALL_LINES_MAX);
    const long = must(installAsk("install", { capabilities: [{ id: "notify", reason: "r".repeat(5000) }], description: "d".repeat(5000) }));
    expect(must(long.lines[0]?.reason).length).toBeLessThanOrEqual(300);
    expect(must(long.description).length).toBeLessThanOrEqual(300);
  });

  it("is nothing for a malformed detail or another kind, so the page shows what it always did", () => {
    for (const d of [undefined, null, "text", 4, [], {}, { capabilities: "all" }, { capabilities: [] }, { capabilities: [null, 1, {}] }, { capabilities: { id: "notify" } }]) {
      expect(() => installAsk("install", d)).not.toThrow();
      expect(installAsk("install", d)).toBeUndefined();
    }
    for (const k of ["action", "capability", "credential", "agent_connect", "update", "question"] as const) expect(installAsk(k, PLATFORM_TOOLS_DETAIL)).toBeUndefined();
    // The plain rows of every kind are as before.
    expect(detailView({ capabilities: ["a", "b"] }).rows).toEqual([["Capabilities", "a, b"]]);
  });

  it("counts the hidden lines in plain words", () => {
    expect(morePermissionsLabel(1)).toBe("1 more permission");
    expect(morePermissionsLabel(5)).toBe("5 more permissions");
  });
});
