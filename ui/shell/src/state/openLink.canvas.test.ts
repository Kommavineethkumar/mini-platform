// The shell's rules for a Canvas link (LINK_PARAMS in openLink.ts) are a copy of the Canvas's own (apps/canvas/src/links.ts):
// the manifest has no field for link params yet. This ties the two, so a change to the Canvas's ids or limits that the
// shell would start refusing fails here instead of in someone's pasted link.
import { describe, expect, it } from "vitest";
import { LINK_APP, LINK_MAX_TARGETS, LINK_VIEW, decodeLink, encodeLink } from "../../../../apps/canvas/src/links";
import type { ShapeId } from "../../../../apps/canvas/src/model";
import { LINK_PARAMS, type LinkApp, parseOpenLink } from "./openLink";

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

describe("a link the Canvas copies", () => {
  it("is listed for the app the Canvas names", () => {
    expect(Object.keys(LINK_PARAMS[LINK_APP] ?? {}).sort()).toEqual(["board", "go"]);
  });

  it("opens with the params the Canvas wrote, and reads back as the same target", () => {
    const ids = [id("me", 1), id("a1b2c3d4e5f6g7h8", 999999999)];
    const got = opened(encodeLink(ids, "copy-1.of_board"));
    expect(got).toMatchObject({ appId: LINK_APP, viewId: LINK_VIEW, params: { go: ids.join(","), board: "copy-1.of_board" } });
    const q = new URLSearchParams({ app: got.appId, view: got.viewId, ...got.params });
    expect(decodeLink(`mini://open?${q}`)).toEqual({ ids, board: "copy-1.of_board" });
  });

  it("opens at the most shapes the Canvas puts in one link", () => {
    const ids = Array.from({ length: LINK_MAX_TARGETS }, (_, i) => id("a1b2c3d4e5f6g7h8", 999999000 + i));
    const got = opened(encodeLink(ids, "b".repeat(64)));
    expect(got.params.go?.split(",")).toHaveLength(LINK_MAX_TARGETS);
  });
});
