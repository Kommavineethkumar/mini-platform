import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeLink, encodeLink } from "../../../../apps/canvas/src/links";
import type { ShapeId } from "../../../../apps/canvas/src/model";
import { parseOpenLink, type LinkApp } from "./openLink";
import { decodeTeamFrameLink, encodeTeamFrameLink, TEAM_FRAME_APP, TEAM_FRAME_LINK_MAX_LENGTH, TEAM_FRAME_VIEW, type TeamFrameLocation } from "./teamFrameLink";

const example: TeamFrameLocation = {
  portalFingerprint: "a1".repeat(32),
  orgId: `org_${"a".repeat(32)}`,
  workspaceId: `ws_${"b".repeat(32)}`,
  projectId: `prj_${"c".repeat(32)}`,
  frameId: "abcdef0123456789:123456789",
};
const wire = `mini://open?app=dev.mini.canvas&view=team-frame&share=v1.${example.portalFingerprint}.${example.orgId}.${example.workspaceId}.${example.projectId}.${example.frameId}`;
const shortWire = wire.replace(example.frameId, "a:1");
const oldManifest = JSON.parse(readFileSync(new URL("../../../../apps/canvas/manifest.json", import.meta.url), "utf8")) as LinkApp["manifest"];
const installed = (withTeamView = false) => new Map<string, LinkApp>([[TEAM_FRAME_APP, {
  id: TEAM_FRAME_APP,
  enabled: true,
  manifest: { ...oldManifest, views: [...(oldManifest.views ?? []), ...(withTeamView ? [{ id: TEAM_FRAME_VIEW }] : [])] },
}]]);

describe("version 1 Canvas team frame locator", () => {
  it("round trips the exact bounded wire spelling without a network destination, account or action", () => {
    expect(encodeTeamFrameLink(example)).toBe(wire);
    expect(wire).toHaveLength(TEAM_FRAME_LINK_MAX_LENGTH);
    expect(decodeTeamFrameLink(wire)).toEqual(example);
    expect(decodeTeamFrameLink(encodeTeamFrameLink({ ...example, frameId: "a:1" }))).toEqual({ ...example, frameId: "a:1" });
  });

  it.each([
    ["an alternate scheme", wire.replace("mini:", "https:")],
    ["another app", wire.replace("dev.mini.canvas", "dev.mini.reader")],
    ["the legacy main view", wire.replace("team-frame", "main")],
    ["another view", wire.replace("team-frame", "another-view")],
    ["an unknown version", wire.replace("share=v1.", "share=v2.")],
    ["a reordered query", `${wire.replace("view=team-frame&share=", "share=")}&view=team-frame`],
    ["an extra action", `${shortWire}&action=open`],
    ["an extra legacy go", `${shortWire}&go=frame:1`],
    ["an extra board", `${shortWire}&board=copy-1`],
    ["a duplicate field", `${shortWire}&share=v1.a`],
    ["a fragment", `${shortWire}#frame`],
    ["percent encoding", wire.replace(":123", "%3A123")],
    ["a leading space", ` ${wire}`],
    ["a final newline", `${shortWire}\n`],
    ["a final NUL", `${shortWire}\u0000`],
    ["a link without the envelope", `mini://open?app=${TEAM_FRAME_APP}&view=${TEAM_FRAME_VIEW}&go=frame:1`],
    ["two frames", wire.replace(example.frameId, "a:1,b:1")],
    ["unbounded input", "a".repeat(TEAM_FRAME_LINK_MAX_LENGTH + 1)],
  ])("refuses %s", (_what, invalid) => {
    expect(decodeTeamFrameLink(invalid)).toBeNull();
  });

  it.each([
    ["raw endpoint", { portalFingerprint: "https://portal.invalid/base" }],
    ["short fingerprint", { portalFingerprint: "a".repeat(63) }],
    ["noncanonical fingerprint", { portalFingerprint: "A".repeat(64) }],
    ["local account prefix", { workspaceId: `acct_fake/${example.workspaceId}` }],
    ["workspace slug", { workspaceId: "team" }],
    ["project ID used as workspace", { workspaceId: example.projectId }],
    ["missing project ID", { projectId: "" }],
    ["local workspace", { workspaceId: "local:ws_home" }],
    ["multiple frame IDs", { frameId: "a:1,b:1" }],
    ["long frame ID", { frameId: "abcdefghijklmnopq:1" }],
    ["newline in a short frame ID", { frameId: "a:1\n" }],
  ])("cannot emit %s", (_what, invalid) => {
    expect(encodeTeamFrameLink({ ...example, ...invalid })).toBeNull();
  });

  it("does not serialize fields outside the five locator fields", () => {
    const extra = { ...example, token: "fixture-only", url: "https://portal.invalid", account: "acct_fake", action: "noop" };
    expect(encodeTeamFrameLink(extra)).toBe(wire);
    expect(decodeTeamFrameLink(extra)).toBeNull();
    expect(decodeTeamFrameLink(null)).toBeNull();
  });

  it("is refused by the old Shell and old Canvas even if an updated view is installed", () => {
    expect(parseOpenLink(wire, installed())).toMatchObject({ ok: false, code: "unknown_view" });
    expect(parseOpenLink(wire, installed(true))).toMatchObject({ ok: false, code: "param_refused" });
    expect(parseOpenLink(wire, installed(true), "outside")).toMatchObject({ ok: false, code: "not_from_outside" });
    expect(decodeLink(wire)).toBeNull();
  });

  it("leaves the exact legacy link with a local copy and context untouched", () => {
    const former = encodeLink(["frame:3" as ShapeId], "copy-1", { workspace: "acct_123/ws_456", project: "prj_789" });
    if (!former) throw new Error("Legacy Canvas link could not be encoded");
    expect(former).toBe("mini://open?app=dev.mini.canvas&view=main&go=frame:3&board=copy-1&ws=acct_123/ws_456&prj=prj_789");
    expect(decodeTeamFrameLink(former)).toBeNull();
    expect(parseOpenLink(former, installed(true), "outside")).toMatchObject({ ok: true, viewId: "main", params: { go: "frame:3", board: "copy-1", ws: "acct_123/ws_456", prj: "prj_789" } });
    expect(decodeLink(former)).toEqual({ ids: ["frame:3"], board: "copy-1", place: { workspace: "acct_123/ws_456", project: "prj_789" } });
  });
});
