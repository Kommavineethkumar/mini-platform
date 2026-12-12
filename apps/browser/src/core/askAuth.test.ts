// Labs, Ask from where it asked: the rules and words of a sign-in dialog's lines (core/askAuth.ts).
import { describe, expect, it } from "vitest";
import { AUTH_PRESS_MS, authControlLine, authFromLines, authFromOf, authLookFrom, authSiteLine, authSiteOf, authStepCaused } from "./askAuth";
import type { AgentStep } from "./askDialog";
import { ASK_ANCHOR_FRESH_MS } from "./askAnchor";

const at = 100_000;
const step = (over: Partial<AgentStep> = {}): AgentStep => ({ tabId: "t1", kind: "used", name: "Open report", role: "link", startedAt: at - 900, endedAt: at - 600, ...over });
const anchor = { kind: "element" as const, name: "Open report" };

describe("authSiteOf", () => {
  it("names the site of the host the engine gave", () => {
    expect(authSiteOf("files.example.com")).toBe("example.com");
    expect(authSiteOf("intranet.example:8443")).toBe("intranet.example");
    expect(authSiteOf("https://reports.bbc.co.uk/x")).toBe("bbc.co.uk");
    expect(authSiteOf("")).toBe("");
  });
});

describe("authFromOf", () => {
  it("gives nothing for a proxy's sign-in", () => {
    expect(authFromOf({ host: "proxy.corp", isProxy: true, at }, "https://news.example/", undefined, anchor)).toBeNull();
  });

  it("keeps the site that asks beside the page's", () => {
    expect(authFromOf({ host: "files.example.com", isProxy: false, at }, "https://news.example/a", undefined, null)).toEqual({ asker: "example.com", page: "news.example" });
  });

  it("names the control the person used", () => {
    const f = authFromOf({ host: "news.example", isProxy: false, at }, "https://news.example/", undefined, anchor);
    expect(f?.control).toEqual({ by: "you", name: "Open report" });
  });

  it("names the agent when it drove the tab", () => {
    const f = authFromOf({ host: "news.example", isProxy: false, at, agent: true }, "https://news.example/", undefined, anchor);
    expect(f?.control).toEqual({ by: "agent", name: "Open report" });
  });

  it("prefers the agent's own step on its tab", () => {
    const f = authFromOf({ host: "news.example", isProxy: false, at, agent: true }, "https://news.example/", step(), { kind: "element", name: "Other" });
    expect(f?.control).toEqual({ step: { kind: "used", name: "Open report", role: "link" } });
  });

  it("never uses a step on the person's own tab", () => {
    const f = authFromOf({ host: "news.example", isProxy: false, at }, "https://news.example/", step(), null);
    expect(f?.control).toBeUndefined();
  });

  it("drops an embedded frame as a control", () => {
    const f = authFromOf({ host: "news.example", isProxy: false, at }, "https://news.example/", undefined, { kind: "frame", name: "" });
    expect(f?.control).toBeUndefined();
  });
});

describe("authStepCaused", () => {
  it("counts a step that ran or ended within the press window", () => {
    expect(authStepCaused(step({ endedAt: undefined }), at)).toBe(true);
    expect(authStepCaused(step({ endedAt: at - AUTH_PRESS_MS }), at)).toBe(true);
    expect(authStepCaused(step({ endedAt: at - AUTH_PRESS_MS - 1 }), at)).toBe(false);
    expect(authStepCaused(step({ startedAt: at + 1, endedAt: at + 5 }), at)).toBe(false);
    expect(authStepCaused(step({ kind: "none" }), at)).toBe(false);
  });
  it("looks back far enough for a server round trip", () => {
    expect(at - authLookFrom(at) + ASK_ANCHOR_FRESH_MS).toBe(AUTH_PRESS_MS);
  });
});

describe("the lines", () => {
  it("say the control the person or the agent used", () => {
    expect(authControlLine({ asker: "a", page: "a", control: { by: "you", name: "Open report" } })).toBe("Asked right after you used “Open report”.");
    expect(authControlLine({ asker: "a", page: "a", control: { by: "agent", name: "  Open\n report " } })).toBe("Asked right after the agent used “Open report”.");
    expect(authControlLine({ asker: "a", page: "a", control: { by: "you", name: "" } })).toBe("Asked right after you used a control.");
    expect(authControlLine({ asker: "a", page: "a", control: { step: { kind: "typed", name: "Search", role: "textbox" } } })).toBe("Asked right after the agent typed into “Search”.");
    expect(authControlLine({ asker: "a", page: "a" })).toBeNull();
  });

  it("say the site only when it is not the page's own", () => {
    expect(authSiteLine({ asker: "files.example", page: "news.example" })).toBe("Asked by files.example, not by news.example, the page in this tab. It may be a link being opened or a part of this page.");
    expect(authSiteLine({ asker: "news.example", page: "news.example" })).toBeNull();
    expect(authSiteLine({ asker: "files.example", page: "" })).toBeNull();
  });

  it("list the control first and nothing when nothing is known", () => {
    expect(authFromLines({ asker: "files.example", page: "news.example", control: { by: "you", name: "Report" } }).map((l) => l.kind)).toEqual(["control", "site"]);
    expect(authFromLines({ asker: "news.example", page: "news.example" })).toEqual([]);
  });
});
