import { describe, expect, it } from "vitest";
import { accessLine, accessWords, sameSite } from "./mcpAccess";

describe("access in plain words", () => {
  it("reads the codes services use", () => {
    expect(["issues:write", "read:jira-work", "files.metadata.read", "https://www.googleapis.com/auth/calendar.readonly", "offline_access", "read", "send:mail"].map(accessWords))
      .toEqual(["Change issues", "Read jira work", "Read files metadata", "Read calendar", "Stay signed in until you sign out", "Read what you have there", "Send mail"]);
  });
  it("leaves a code it cannot read as it is", () => {
    expect(["mcp:tools", "repo", "https://api.example.com/", ""].map(accessWords)).toEqual(["mcp tools", "repo", "api example com", ""]);
  });
  it("makes one line of what was given, and nothing of nothing", () => {
    expect([accessLine(["read", "issues:write"]), accessLine([])]).toEqual([". Access given: Read what you have there, Change issues.", "."]);
  });
});

describe("the same site or another", () => {
  it("goes by the name people know", () => {
    expect(sameSite("mcp.linear.app", "linear.app")).toBe(true);
    expect(sameSite("api.shop.co.uk", "login.shop.co.uk")).toBe(true);
    expect(sameSite("127.0.0.1:4000", "127.0.0.1:5000")).toBe(true);
    for (const [a, b] of [["linear.app", "linear-app.com"], ["one.workers.dev", "two.workers.dev"], ["a.co.uk", "b.co.uk"], ["10.0.0.1", "10.0.1.1"], ["mcp.x.com", "x.us.auth0.com"]] as const) expect(sameSite(a, b), `${a} ${b}`).toBe(false);
  });
});
