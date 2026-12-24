import { describe, expect, it } from "vitest";
import { activityDays, badEmails, bare, firstName, fmtDate, fmtTime, hostOf, hourlyBuckets, inviteWhen, isLocalContext, parseEmails, restoreRefusal, slugify } from "./util";

describe("ids and context", () => {
  it("strips the account prefix", () => {
    expect(bare("acct_1/ws_2")).toBe("ws_2");
    expect(bare("ws_2")).toBe("ws_2");
    expect(bare(undefined)).toBe("");
  });
  it("detects the local workspace", () => {
    expect(isLocalContext({ workspace: "local:ws_1" })).toBe(true);
    expect(isLocalContext({ account: "acct_1", workspace: "local:ws_1" })).toBe(true);
    expect(isLocalContext({ account: "acct_1", workspace: "acct_1/ws_1" })).toBe(false);
    expect(isLocalContext(undefined)).toBe(true);
  });
});

describe("badEmails", () => {
  it("says what each wrong address needs, and counts the ones past three", () => {
    expect(badEmails(["ana.acme.com"])).toBe("“ana.acme.com” has no @.");
    expect(badEmails(["ana@acme", "@acme.com", "a@b@c.com"])).toBe("“ana@acme” needs an ending, like .com. “@acme.com” has nothing before the @. “a@b@c.com” has more than one @.");
    expect(badEmails(["a", "b", "c", "d", "e"])).toContain("2 more cannot be used either.");
  });
});

describe("parseEmails", () => {
  it("reads lists copied from a mail program, where names stand before the addresses", () => {
    expect(parseEmails('Ana Reyes <Ana@x.com>, "Smith, J." <j@x.com>; mailto:li@x.com.\nBo <bo@x.com>')).toEqual({ emails: ["ana@x.com", "j@x.com", "li@x.com", "bo@x.com"], invalid: [] });
    expect(parseEmails("ana.x.com, Ben <ben@x.com>, cy@x")).toEqual({ emails: ["ben@x.com"], invalid: ["ana.x.com", "cy@x"] });
  });
  it("splits pasted lists, lowercases, dedupes and reports rejects", () => {
    const r = parseEmails("Ana@acme.com, joe@acme.com;\n li@acme.com  ana@acme.com <bo@acme.com> not-an-email");
    expect(r.emails).toEqual(["ana@acme.com", "joe@acme.com", "li@acme.com", "bo@acme.com"]);
    expect(r.invalid).toEqual(["not-an-email"]);
  });
  it("skips ones already added", () => {
    expect(parseEmails("a@x.com b@x.com", ["A@x.com"]).emails).toEqual(["b@x.com"]);
  });
});

describe("misc", () => {
  it("slugify", () => expect(slugify("  Mini 1.4 — Parity! ")).toBe("mini-1-4-parity"));
  it("firstName", () => {
    expect(firstName("Vinny Kumar")).toBe("Vinny");
    expect(firstName("", "ana@acme.com")).toBe("ana");
  });
  it("hostOf", () => {
    expect(hostOf("http://127.0.0.1:7420")).toBe("127.0.0.1:7420");
    expect(hostOf("acme.mini.host/x")).toBe("acme.mini.host");
  });
});

describe("activityDays", () => {
  const day = 86_400_000;
  const now = Date.UTC(2026, 10, 7, 12);
  it("places dated counts on the last day of a 140-day window", () => {
    const d = activityDays([{ day: "2026-11-07", count: 4 }, { day: "2026-11-06", count: 2 }, { date: now - 500 * day, count: 9 }], 20, now);
    expect(d).toHaveLength(140);
    expect(d[139]).toBe(4);
    expect(d[138]).toBe(2);
    expect(d.reduce((a, b) => a + b, 0)).toBe(6);
  });
  it("right-aligns a plain array and accepts maps", () => {
    const d = activityDays([1, 2, 3], 20, now);
    expect(d.slice(-3)).toEqual([1, 2, 3]);
    expect(activityDays({ "2026-11-07": 5 }, 20, now)[139]).toBe(5);
    expect(activityDays(undefined, 2, now)).toEqual(new Array(14).fill(0));
  });
});

describe("hourlyBuckets", () => {
  it("counts the last 24 hours", () => {
    const now = Date.UTC(2026, 10, 7, 12, 30);
    const h = 3_600_000;
    const b = hourlyBuckets([now, now - 1000, now - h, now - 30 * h], now);
    expect(b).toHaveLength(24);
    expect(b[23]).toBe(2);
    expect(b[22]).toBe(1);
    expect(b.reduce((a, c) => a + c, 0)).toBe(3);
  });
});

import { whenOptions } from "./util";
describe("whenOptions", () => {
  it("offers now, 1 h, tomorrow and Friday at 18:00 local", () => {
    const now = new Date(2026, 10, 4, 10, 15).getTime(); // a Wednesday
    const o = whenOptions(now);
    expect(o.map((x) => x.value)).toEqual(["now", "1h", "tomorrow", "friday", "custom"]);
    expect(o[0]!.at).toBe(now);
    expect(o[1]!.at).toBe(now + 3_600_000);
    const t = new Date(o[2]!.at!);
    expect([t.getDay(), t.getHours(), t.getMinutes()]).toEqual([4, 18, 0]);
    const f = new Date(o[3]!.at!);
    expect([f.getDay(), f.getHours(), f.getDate()]).toEqual([5, 18, 6]);
    expect(o[4]!.at).toBeUndefined();
  });
  it("skips a duplicate Friday when tomorrow is Friday, and rolls to next week after 18:00 on Friday", () => {
    const thu = new Date(2026, 10, 5, 9, 0).getTime();
    expect(whenOptions(thu).map((x) => x.value)).toEqual(["now", "1h", "tomorrow", "custom"]);
    const fri = new Date(2026, 10, 6, 19, 0).getTime();
    const f = new Date(whenOptions(fri).find((x) => x.value === "friday")!.at!);
    expect([f.getDay(), f.getDate()]).toEqual([5, 13]);
  });
});

import { logoProblem } from "./util";
describe("logoProblem", () => {
  it("accepts empty and plain svg", () => {
    expect(logoProblem("")).toBe("");
    expect(logoProblem('<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>')).toBe("");
  });
  it("rejects scripts, handlers, non-svg and huge input", () => {
    expect(logoProblem("<svg><script>alert(1)</script></svg>")).toMatch(/scripts/);
    expect(logoProblem('<svg onload="x()"></svg>')).toMatch(/scripts/);
    expect(logoProblem("hello")).toMatch(/full SVG/);
    expect(logoProblem("<svg>" + "a".repeat(30_000) + "</svg>")).toMatch(/too large/);
  });
});

describe("inviteWhen", () => {
  const at = Date.UTC(2026, 11, 3, 12);
  const day = new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  it("says when a pending invitation expires", () => {
    expect(inviteWhen({ state: "pending", expiresAt: at })).toBe(`Expires ${day}`);
    expect(inviteWhen({ expiresAt: at })).toBe(`Expires ${day}`);
  });
  it("uses the past tense for an expired one and drops a missing or zero date", () => {
    expect(inviteWhen({ state: "expired", expiresAt: at })).toBe(`Expired ${day}`);
    for (const bad of [0, 1, -5, 1_700_000_000, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, null, undefined]) {
      expect(inviteWhen({ state: "expired", expiresAt: bad })).toBe("Expired");
      expect(inviteWhen({ state: "pending", expiresAt: bad })).toBe("");
      expect(inviteWhen({ state: "accepted", acceptedAt: bad })).toBe("");
      expect(inviteWhen({ state: "revoked", revokedAt: bad })).toBe("");
    }
    expect(inviteWhen({ state: "expired" })).toBe("Expired");
    expect(inviteWhen({})).toBe("");
    expect(`${inviteWhen({ state: "expired", expiresAt: 0 })}`).not.toMatch(/1970|Invalid/);
  });
  it("shows no expiry for accepted or revoked, only their own date when there is one", () => {
    expect(inviteWhen({ state: "accepted", expiresAt: at })).toBe("");
    expect(inviteWhen({ state: "revoked", expiresAt: at })).toBe("");
    expect(inviteWhen({ state: "accepted", expiresAt: at, acceptedAt: at })).toBe(`Accepted ${day}`);
    expect(inviteWhen({ state: "revoked", expiresAt: at, revokedAt: at })).toBe(`Revoked ${day}`);
  });
  it("says nothing for an unknown state", () => { expect(inviteWhen({ state: "paused", expiresAt: at })).toBe(""); });
});

describe("restoreRefusal", () => {
  it("says each refusal in one plain sentence with no code", () => {
    const late = restoreRefusal({ code: "conflict", status: 409, message: "x", detail: { code: "restore_window_passed" } });
    expect(late).toBe("They were removed more than 30 days ago, so they cannot be restored. Invite them again instead.");
    expect(restoreRefusal({ code: "conflict", message: "This person was removed more than 30 days ago and can no longer be restored. Invite them again instead." })).toBe(late);
    expect(restoreRefusal({ code: "forbidden", status: 403, message: "Only an owner can restore an owner." })).toBe("Only an owner can restore an owner.");
    expect(restoreRefusal({ code: "conflict", status: 409, message: "", detail: { code: "not_removed" } })).toContain("still being offboarded");
    expect(restoreRefusal({ code: "not_found", status: 404, message: "Member not found." })).toContain("no longer in the removed list");
    expect(restoreRefusal({ code: "conflict", status: 409, message: "changed" })).toContain("Someone else changed this person first");
    for (const s of [late, restoreRefusal({ code: "conflict", status: 409 })!]) expect(s).not.toMatch(/restore_window|not_removed|conflict|409/i);
  });
  it("leaves other failures to the usual message", () => {
    expect(restoreRefusal(new Error("Mini cannot reach the portal"))).toBeUndefined();
    expect(restoreRefusal(null)).toBeUndefined();
  });
});

describe("fmtDate and fmtTime", () => {
  it("never render a date for a zero, missing, negative or non-finite timestamp", () => {
    for (const bad of [0, -1, 5, 1_700_000_000, Number.NaN, Number.POSITIVE_INFINITY, null, undefined]) {
      expect(fmtDate(bad)).toBe("");
      expect(fmtTime(bad)).toBe("");
    }
  });
  it("renders a real timestamp", () => { expect(fmtDate(Date.UTC(2026, 11, 3, 12))).toMatch(/2026/); });
});

describe("offboarding times", () => {
  it("name the whole clock time, also where it is written with AM or PM", () => {
    const tomorrow = whenOptions(new Date(2026, 2, 4, 9).getTime()).find((o) => o.value === "tomorrow");
    expect(tomorrow?.label).toBe(`Tomorrow, ${new Date(tomorrow?.at ?? 0).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`);
    expect(tomorrow?.label).toMatch(/^Tomorrow, .*\d.*00/);
  });
});
