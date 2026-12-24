import { describe, expect, it } from "vitest";
import {
  AUDIENCES, AWAY_AFTER_DEFAULT, awayLine, decideAudience, glanceNotice, glanceRequest, glanceRow, parseGlancePrefs, quieter, rowSummary, shields, tapTarget,
  type GlanceInputs,
} from "./glanceSafe";
import type { SbEntry } from "./sidebarModel";

const calm: GlanceInputs = { manual: "you", presenting: false, screenShared: false, locked: false, idleMs: 0, awayAfterMs: 5 * 60_000 };

describe("who is looking", () => {
  it("is just you when nothing says otherwise", () => {
    expect(decideAudience(calm)).toEqual({ audience: "you", reasons: [] });
  });

  it("orders the audiences loudest first, and only 'just you' leaves details on", () => {
    expect(AUDIENCES).toEqual(["you", "beside", "sharing", "away"]);
    expect(AUDIENCES.filter(shields)).toEqual(["beside", "sharing", "away"]);
    expect(quieter("beside", "sharing")).toBe("sharing");
    expect(quieter("away", "beside")).toBe("away");
  });

  it("takes the quietest of what you picked and what Mini notices, so a detection never makes Mini louder", () => {
    expect(decideAudience({ ...calm, manual: "beside" }).audience).toBe("beside");
    expect(decideAudience({ ...calm, manual: "beside", presenting: true }).audience).toBe("sharing");
    expect(decideAudience({ ...calm, manual: "away", presenting: true }).audience).toBe("away");
    expect(decideAudience({ ...calm, manual: "beside", locked: true }).audience).toBe("away");
    expect(decideAudience({ ...calm, screenShared: true }).audience).toBe("sharing");
  });

  it("says what it noticed and what you set, quietest first", () => {
    const st = decideAudience({ ...calm, manual: "beside", presenting: true, idleMs: 6 * 60_000 });
    expect(st.audience).toBe("away");
    expect(st.reasons.map((r) => [r.kind, r.detected])).toEqual([["idle", true], ["presenting", false], ["manual", false]]);
    expect(st.reasons[0].text).toBe("No input in Mini for 6 minutes.");
  });

  it("counts no input as away only past the chosen time, and never with the setting at Never", () => {
    expect(decideAudience({ ...calm, idleMs: 4 * 60_000 }).audience).toBe("you");
    expect(decideAudience({ ...calm, idleMs: 5 * 60_000 }).audience).toBe("away");
    expect(decideAudience({ ...calm, idleMs: 60 * 60_000, awayAfterMs: 0 }).audience).toBe("you");
  });

  it("one tap goes back to just you, or from just you to the last quieter audience", () => {
    expect(tapTarget("you", "beside")).toBe("beside");
    expect(tapTarget("you", "sharing")).toBe("sharing");
    expect(tapTarget("beside", "beside")).toBe("you");
    expect(tapTarget("away", "beside")).toBe("you");
  });
});

describe("notices and requests", () => {
  it("leaves Mini's own plain notices and shortens anything from an app or a request", () => {
    expect(glanceNotice({ text: "Saved." }, "sharing")).toEqual({ text: "Saved.", reduced: false });
    expect(glanceNotice({ text: "Priya: lunch at 1?", from: "Chat" }, "you")).toEqual({ text: "Priya: lunch at 1?", reduced: false });
    expect(glanceNotice({ text: "Priya: lunch at 1?", from: "Chat" }, "beside")).toEqual({ text: "Chat sent a notice", reduced: true });
    expect(glanceNotice({ text: "Declined: send the invoice to Marco", private: true }, "away")).toEqual({ text: "A notice from Mini", reduced: true });
  });

  it("says only who asks while anyone else may look, and never offers to answer in place", () => {
    const r = { summary: "Send 'Q3 numbers' to marco@example.com", actor: "Agent", kindLabel: "Action" };
    expect(glanceRequest(r, "you")).toEqual({ text: r.summary, inPlace: true, reduced: false });
    expect(glanceRequest(r, "beside")).toEqual({ text: "Agent is asking you something", sub: "Action", inPlace: false, reduced: true });
    const sharing = glanceRequest(r, "sharing");
    expect(sharing.inPlace).toBe(false);
    expect(sharing.sub).toBeUndefined();
    expect(JSON.stringify(sharing)).not.toContain("marco");
  });
});

describe("sidebar rows", () => {
  const tab = (o: Partial<SbEntry> = {}): SbEntry => ({
    appId: "dev.mini.browser", id: "t1", kind: "tab", title: "Inbox (3) – personal mail", subtitle: "From Priya, Tomas",
    url: "https://www.mail.example.com/u/0/#inbox", thumbnail: "data:image/png;base64,AAAA", spark: { values: [1, 2], label: "unread" }, ...o,
  });

  it("summarises a title as the site for a web tab, otherwise the kind", () => {
    expect(rowSummary({ kind: "tab", url: "https://www.mail.example.com/x" })).toBe("mail.example.com");
    expect(rowSummary({ kind: "tab" })).toBe("Tab");
    expect(rowSummary({ kind: "chat" })).toBe("Chat");
    expect(rowSummary({ kind: "session" })).toBe("Session");
  });

  it("steps down: details off beside, titles off except the one on screen while sharing, every title while away", () => {
    expect(glanceRow(tab(), "you")).toEqual(tab());
    const beside = glanceRow(tab(), "beside");
    expect(beside.title).toBe("Inbox (3) – personal mail");
    expect(beside.subtitle).toBeUndefined();
    expect(beside.thumbnail).toBeUndefined();
    expect(glanceRow(tab({ time: { start: 1, end: 2 } }), "beside").time).toBeUndefined();
    expect(glanceRow(tab({ about: { line: "1 decided" } }), "beside").about).toBeUndefined();
    expect(beside.spark).toEqual({ values: [1, 2] });
    expect(glanceRow(tab(), "sharing").title).toBe("mail.example.com");
    expect(glanceRow(tab({ selected: true }), "sharing").title).toBe("Inbox (3) – personal mail");
    expect(glanceRow(tab({ selected: true }), "away").title).toBe("mail.example.com");
  });

  it("leaves a placeholder row from the shared privacy step as it is, and never changes the row it was given", () => {
    const placeholder = { ...tab(), title: "Private tab", redacted: true };
    expect(glanceRow(placeholder, "away")).toBe(placeholder);
    const t = tab();
    glanceRow(t, "away");
    expect(t).toEqual(tab());
  });
});

describe("the away card and preferences", () => {
  it("shows counts only", () => {
    expect(awayLine({ requests: 0, notices: 0 })).toBe("Nothing is waiting.");
    expect(awayLine({ requests: 1, notices: 2 })).toBe("1 request waiting · 2 notices");
    expect(awayLine({ requests: 3, notices: 0 })).toBe("3 requests waiting");
  });

  it("reads what was kept, and falls back to the defaults for anything else", () => {
    expect(parseGlancePrefs(null)).toEqual({ awayAfterMin: AWAY_AFTER_DEFAULT, lastRaised: "beside" });
    expect(parseGlancePrefs({ awayAfterMin: 10, lastRaised: "sharing" })).toEqual({ awayAfterMin: 10, lastRaised: "sharing" });
    expect(parseGlancePrefs({ awayAfterMin: 0, lastRaised: "away" })).toEqual({ awayAfterMin: 0, lastRaised: "away" });
    expect(parseGlancePrefs({ awayAfterMin: 7, lastRaised: "you" })).toEqual({ awayAfterMin: AWAY_AFTER_DEFAULT, lastRaised: "beside" });
    expect(parseGlancePrefs("nonsense")).toEqual({ awayAfterMin: AWAY_AFTER_DEFAULT, lastRaised: "beside" });
  });
});
