// The shell's rules for a Canvas link (LINK_PARAMS and LINK_PLACE in openLink.ts) are a copy of the Canvas's own
// (LINK_RULES in apps/canvas/src/links.ts): the manifest has no field for link params yet. This ties the two. A param
// the Canvas adds or drops, an id or workspace pattern it changes, a different most-shapes-in-a-link: each fails here
// instead of in someone's pasted link.
import { describe, expect, it } from "vitest";
import { LINK_APP, LINK_MAX_TARGETS, LINK_RULES, LINK_VIEW, decodeLink, encodeLink, linkOfParams, linkParams } from "../../../../apps/canvas/src/links";
import type { ShapeId } from "../../../../apps/canvas/src/model";
import { LINK_MAX_LENGTH, LINK_MAX_PARAMS, LINK_MAX_VALUE, LINK_PARAMS, LINK_PLACE, type LinkApp, parseOpenLink } from "./openLink";

const INSTALLED = new Map<string, LinkApp>([[LINK_APP, {
  id: LINK_APP, enabled: true, manifest: { name: "Canvas", views: [{ id: LINK_VIEW }], entry: { ui: "ui/index.html" } },
}]]);
const id = (client: string, n: number) => `${client}:${n}` as ShapeId;
const opened = (text: string | null) => {
  expect(text).not.toBeNull();
  const got = parseOpenLink(text, INSTALLED);
  expect(got).toMatchObject({ ok: true });
  return got as Extract<typeof got, { ok: true }>;
};
const SHELL = LINK_PARAMS[LINK_APP] ?? {};
const RULES: Readonly<Record<string, RegExp>> = LINK_RULES;
const text = (params: Record<string, string>) => `mini://open?${new URLSearchParams({ app: LINK_APP, view: LINK_VIEW, ...params })}`;
const LONGEST = { ids: Array.from({ length: LINK_MAX_TARGETS }, (_, i) => id("a1b2c3d4e5f6g7h8", 999999000 + i)), board: "b".repeat(64), place: { workspace: `a${"w".repeat(95)}`, project: `p${"j".repeat(63)}` } };

describe("the shell's list of Canvas link params", () => {
  it("names the params the Canvas does, no more and no fewer", () => {
    expect(Object.keys(SHELL).sort()).toEqual(Object.keys(RULES).sort());
  });

  it("holds each to the Canvas's own pattern", () => {
    for (const k of Object.keys(RULES)) expect([k, SHELL[k]?.source, SHELL[k]?.flags]).toEqual([k, RULES[k]?.source, RULES[k]?.flags]);
  });

  it("reads the place from the params the Canvas writes it in", () => {
    const params = linkParams([id("me", 1)], null, { workspace: "acct_1/ws_b", project: "prj_1" });
    const place = LINK_PLACE[LINK_APP];
    expect(place).toBeDefined();
    expect(params).toMatchObject({ [place?.workspace ?? ""]: "acct_1/ws_b", [place?.project ?? ""]: "prj_1" });
    expect(Object.keys(RULES)).toEqual(expect.arrayContaining([place?.workspace, place?.project]));
  });
});

describe("a link the Canvas copies", () => {
  it("opens with the params the Canvas wrote, and reads back as the same target", () => {
    const ids = [id("me", 1), id("a1b2c3d4e5f6g7h8", 999999999)];
    const place = { workspace: "acct_1/ws_b", project: "prj_1" };
    const got = opened(encodeLink(ids, "copy-1.of_board", place));
    expect(got).toMatchObject({ appId: LINK_APP, viewId: LINK_VIEW, params: { go: ids.join(","), board: "copy-1.of_board", ws: "acct_1/ws_b", prj: "prj_1" }, place });
    expect(decodeLink(text(got.params))).toEqual({ ids, board: "copy-1.of_board", place });
  });

  it("opens from a local workspace, and with no workspace at all", () => {
    expect(opened(encodeLink([id("me", 1)], null, { workspace: "local:ws_home", project: null })).place).toEqual({ workspace: "local:ws_home" });
    const bare = opened(encodeLink([id("me", 1)]));
    expect(bare.place).toBeUndefined();
    expect(bare.params).toEqual({ go: "me:1" });
  });

  it("opens at the most shapes, the longest ids and the longest names the Canvas puts in one link", () => {
    const link = encodeLink(LONGEST.ids, LONGEST.board, LONGEST.place);
    const got = opened(link);
    expect(got.params.go?.split(",")).toHaveLength(LINK_MAX_TARGETS);
    expect(got.place).toEqual(LONGEST.place);
    expect(link?.length).toBeLessThanOrEqual(LINK_MAX_LENGTH);
    expect(Object.keys(got.params).length).toBeLessThanOrEqual(LINK_MAX_PARAMS);
    for (const v of Object.values(got.params)) expect(v.length).toBeLessThanOrEqual(LINK_MAX_VALUE);
  });

  it("is never made for more shapes than a link holds, and one written by hand is refused on both sides", () => {
    const ids = [...LONGEST.ids, id("me", 1)];
    expect(encodeLink(ids)).toBeNull();
    const params = { go: ids.join(",") };
    expect(parseOpenLink(text(params), INSTALLED)).toMatchObject({ ok: false, code: "bad_value" });
    expect(linkOfParams(params)).toBeNull();
  });

  it.each([
    ["an id out of shape", { go: "Me:1" }],
    ["an id too long", { go: `${"a".repeat(17)}:1` }],
    ["an empty id among others", { go: "me:1,,me:2" }],
    ["a board out of shape", { go: "me:1", board: "a b" }],
    ["a board too long", { go: "me:1", board: "b".repeat(65) }],
    ["a workspace out of shape", { go: "me:1", ws: "/ws" }],
    ["a workspace too long", { go: "me:1", ws: "w".repeat(97) }],
    ["a project out of shape", { go: "me:1", ws: "acct_1/ws_b", prj: "local:x" }],
    ["a project with no workspace", { go: "me:1", prj: "prj_1" }],
  ])("is refused by the shell and by the Canvas alike: %s", (_what, params) => {
    expect(parseOpenLink(text(params), INSTALLED).ok).toBe(false);
    expect(linkOfParams(params)).toBeNull();
    expect(decodeLink(text(params))).toBeNull();
  });
});
