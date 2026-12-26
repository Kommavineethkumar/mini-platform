// The shell's rules for a Creative invite (LINK_PARAMS and LINK_PLACE in openLink.ts) are a copy of Creative's own
// (INVITE_RULES in apps/creative/src/invite.ts), as the Canvas's are of its links. This ties the two: a param Creative
// adds or drops, or a pattern it changes, fails here instead of in someone's pasted invite.
import { describe, expect, it } from "vitest";
import { INVITE_APP, INVITE_RULES, INVITE_VIEW, inviteLink, readInvite } from "../../../../apps/creative/src/invite";
import { LINK_MAX_LENGTH, LINK_PARAMS, LINK_PLACE, type LinkApp, parseOpenLink } from "./openLink";

const INSTALLED = new Map<string, LinkApp>([[INVITE_APP, {
  id: INVITE_APP, enabled: true, manifest: { name: "Creative", views: [{ id: INVITE_VIEW }], entry: { ui: "ui/index.html" } },
}]]);
const SHELL = LINK_PARAMS[INVITE_APP] ?? {};
const RULES: Readonly<Record<string, RegExp>> = INVITE_RULES;
const text = (params: Record<string, string>) => `mini://open?${new URLSearchParams({ app: INVITE_APP, view: INVITE_VIEW, ...params })}`;

describe("the shell's list of Creative link params", () => {
  it("names the params Creative does, no more and no fewer", () => {
    expect(Object.keys(SHELL).sort()).toEqual(Object.keys(RULES).sort());
  });

  it("holds each to Creative's own pattern", () => {
    for (const k of Object.keys(RULES)) expect([k, SHELL[k]?.source, SHELL[k]?.flags]).toEqual([k, RULES[k]?.source, RULES[k]?.flags]);
  });

  it("reads the place from the params Creative writes it in", () => {
    expect(LINK_PLACE[INVITE_APP]).toEqual({ workspace: "ws", project: "prj" });
  });
});

describe("an invite Creative copies", () => {
  it("opens with the params Creative wrote, and reads back as the same session and place", () => {
    const place = { workspace: "acct_1/ws_b", project: "prj_1" };
    const link = inviteLink("s-1a2b.c3", place);
    const got = parseOpenLink(link, INSTALLED);
    expect(got).toMatchObject({ ok: true, appId: INVITE_APP, viewId: INVITE_VIEW, params: { session: "s-1a2b.c3", ws: "acct_1/ws_b", prj: "prj_1" }, place });
    expect(readInvite((got as Extract<typeof got, { ok: true }>).params)).toEqual({ session: "s-1a2b.c3", place });
  });

  it("stays a link at the longest session id and place names", () => {
    const link = inviteLink(`s${"x".repeat(60)}`, { workspace: `a${"w".repeat(95)}`, project: `p${"j".repeat(63)}` });
    expect(parseOpenLink(link, INSTALLED)).toMatchObject({ ok: true });
    expect(link?.length).toBeLessThanOrEqual(LINK_MAX_LENGTH);
  });

  it.each([
    ["a title, which a link may never carry", { session: "s1", title: "Renamed" }],
    ["a session out of shape", { session: "S 1" }],
    ["a session too long", { session: `s${"x".repeat(61)}` }],
    ["a workspace out of shape", { session: "s1", ws: "/ws" }],
    ["a project with no workspace", { session: "s1", prj: "prj_1" }],
  ])("is refused by the shell and by Creative alike: %s", (_what, params) => {
    expect(parseOpenLink(text(params), INSTALLED).ok).toBe(false);
    expect(readInvite(params)).toBeNull();
  });
});
