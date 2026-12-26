// Invite people to a session (Labs, invite.ts): the link an invite carries, what it may not carry, and who it says can
// join. The shell's copy of these rules is tied to Creative's in ui/shell/src/state/openLink.creative.test.ts.
import { describe, expect, it } from "vitest";
import { encodeQr } from "@mini/kit";
import { HOW_TO_OPEN, inEye, inviteLab, inviteLink, inviteMessage, invitePlaceOf, readInvite, rippleAt, whoCanJoin } from "../src/invite";

describe("an invite link", () => {
  it("names the session and the place it lives, and nothing that describes it", () => {
    const link = inviteLink("s-1a2b", { workspace: "acct_1/ws_b", project: "prj_1" });
    expect(link).toBe("mini://open?app=dev.mini.creative&view=main&session=s-1a2b&ws=acct_1/ws_b&prj=prj_1");
    expect(link).not.toMatch(/title|kind/);
  });

  it("reads back as the same session and place", () => {
    const place = { workspace: "local:ws_home", project: null };
    const link = inviteLink("s-1", place);
    const params = Object.fromEntries(new URL(link?.replace("mini://open?", "http://x/?") ?? "").searchParams);
    expect(readInvite(params)).toEqual({ session: "s-1", place });
  });

  it("carries no place when the view's context cannot be written into a link", () => {
    expect(inviteLink("s-1", invitePlaceOf(null))).toBe("mini://open?app=dev.mini.creative&view=main&session=s-1");
    expect(invitePlaceOf({ workspace: "/bad" })).toBeNull();
    expect(invitePlaceOf({ workspace: "acct_1/ws_b", project: "acct_1/ws_b/prj_1" })).toEqual({ workspace: "acct_1/ws_b", project: "prj_1" });
  });

  it("is never made for a session id that cannot go in a link", () => {
    expect(inviteLink("Not an id", null)).toBeNull();
  });

  it("fits a QR code for an ordinary workspace and project", () => {
    const link = inviteLink("m4k2x9-q7w3e5", { workspace: "acct_7a8b9c/ws_4d5e6f", project: "prj_0a1b2c" }) ?? "";
    expect(() => encodeQr(link)).not.toThrow();
  });
});

describe("reading an opening as an invite", () => {
  it.each([
    ["a hand-over that names a title", { session: "s1", title: "From Schedule" }],
    ["a hand-over that names a kind", { session: "s1", kind: "meeting" }],
    ["a session out of shape", { session: "S 1" }],
    ["a workspace out of shape", { session: "s1", ws: "/ws" }],
    ["a project with no workspace", { session: "s1", prj: "prj_1" }],
    ["no session", { ws: "acct_1/ws_b" }],
    ["not params at all", ["s1"]],
  ])("is not an invite: %s", (_what, params) => {
    expect(readInvite(params)).toBeNull();
  });
});

describe("who can join", () => {
  it("names the workspace or the project the session lives in", () => {
    expect(whoCanJoin({ kind: "workspace", label: { workspace: "Studio" } })).toEqual({ can: true, line: "Anyone in Studio can join with this link." });
    expect(whoCanJoin({ kind: "project", label: { workspace: "Studio", project: "Launch" } }).line).toBe("Anyone in the Launch project can join with this link.");
  });

  it("says a session on this device has no one else to invite", () => {
    const who = whoCanJoin({ kind: "personal", label: { workspace: "Mine" } });
    expect(who.can).toBe(false);
    expect(who.line).toMatch(/on this device only/);
  });
});

describe("the invite message", () => {
  it("names the session, says how to open it, and puts the link on its own line", () => {
    const msg = inviteMessage("Plan the offsite", "mini://open?x");
    expect(msg.split("\n")).toEqual(["Join “Plan the offsite” in Creative. Paste this into Mini's search:", "mini://open?x"]);
    expect(HOW_TO_OPEN).toMatch(/Mini's search/);
  });
});

describe("the drawn code", () => {
  it("ripples out from the middle: the centre first, the corners last", () => {
    expect(rippleAt(10, 10, 21)).toBe(0);
    expect(rippleAt(0, 0, 21)).toBe(1);
    expect(rippleAt(5, 10, 21)).toBeGreaterThan(0);
    expect(rippleAt(5, 10, 21)).toBeLessThan(1);
  });

  it("knows the three finder eyes, and only them", () => {
    expect(inEye(0, 0, 21)).toBe(true);
    expect(inEye(20, 6, 21)).toBe(true);
    expect(inEye(6, 20, 21)).toBe(true);
    expect(inEye(20, 20, 21)).toBe(false);
    expect(inEye(10, 3, 21)).toBe(false);
  });
});

describe("the switch", () => {
  it("is on only when the setting is exactly true", () => {
    expect(inviteLab({ labsInvite: true })).toBe(true);
    expect(inviteLab({ labsInvite: "true" })).toBe(false);
    expect(inviteLab(undefined)).toBe(false);
  });
});
