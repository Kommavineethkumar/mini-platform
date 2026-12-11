// Kin links on sidebar entries: the `from` field of CONTRACT § 3.4 and ROOMS-SPEC.md 3.8.
// The cases are shared: the host's entry check is meant to run the same sdk/js/contract/sidebar-kin.cases.json.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KIN_RELS, MAX_KIN_LINKS, MAX_KIN_PAGE, checkEntryKin, kinCitedPage, type KinCheck, type KinLink, type SidebarEntry } from "@mini/types";

type Case = { name: string; entry: unknown; expect: KinCheck };
const doc = JSON.parse(readFileSync(new URL("../contract/sidebar-kin.cases.json", import.meta.url), "utf8")) as { cases: Case[] };

describe("sidebar entry kin: the shared cases", () => {
  it("has the whole table", () => expect(doc.cases.length).toBeGreaterThanOrEqual(20));
  for (const c of doc.cases) {
    it(c.name, () => {
      const got = checkEntryKin(c.entry);
      if (c.expect.ok) expect(got).toEqual(c.expect);
      else {
        expect(got.ok).toBe(false);
        expect(got.ok === false && got.error.length > 0).toBe(true);
      }
    });
  }
});

describe("sidebar entry kin: the type", () => {
  it("old entries without from type-check and validate", () => {
    const old: SidebarEntry = { id: "a", kind: "tab", title: "A", parentId: "z" };
    expect(checkEntryKin(old)).toEqual({ ok: true });
  });
  it("a published opened link round-trips through JSON", () => {
    const link: KinLink = { rel: "opened", id: "t1" };
    const e: SidebarEntry = { id: "t2", kind: "tab", title: "B", from: [link] };
    expect(checkEntryKin(JSON.parse(JSON.stringify(e)))).toEqual({ ok: true, from: [link] });
  });
  it("knows the five relations it keeps and the cap of three", () => {
    expect([...KIN_RELS]).toEqual(["opened", "found", "made", "cites", "forked"]);
    expect(MAX_KIN_LINKS).toBe(3);
  });
  it("keeps a made link like a found one: same app or another, never to itself, never on a private row", () => {
    const made: KinLink = { rel: "made", id: "c1", appId: "dev.mini.agent" };
    expect(checkEntryKin({ id: "n1", kind: "item", title: "Plan", from: [made] })).toEqual({ ok: true, from: [made] });
    expect(checkEntryKin({ id: "c1", kind: "item", title: "Plan", from: [{ rel: "made", id: "c1" }] })).toEqual({ ok: true });
    expect(checkEntryKin({ id: "n1", kind: "item", title: "Plan", private: true, from: [made] })).toEqual({ ok: true });
  });
  it("keeps a forked link like a found one: to the original in the same app, never to itself, never on a private row", () => {
    const forked: KinLink = { rel: "forked", id: "n_1" };
    expect(checkEntryKin({ id: "n_copy", kind: "item", title: "Copy of Queue notes", from: [forked] })).toEqual({ ok: true, from: [forked] });
    expect(checkEntryKin({ id: "n_1", kind: "item", title: "Queue notes", from: [forked] })).toEqual({ ok: true });
    expect(checkEntryKin({ id: "n_copy", kind: "item", title: "Copy", private: true, from: [forked] })).toEqual({ ok: true });
    // A relation no host knows yet is still dropped, not refused.
    expect(checkEntryKin({ id: "n_copy", kind: "item", title: "Copy", from: [{ rel: "copied", id: "n_1" }] })).toEqual({ ok: true });
  });
  it("refuses something that is not an entry", () => {
    expect(checkEntryKin(null).ok).toBe(false);
    expect(checkEntryKin([]).ok).toBe(false);
  });
});

describe("sidebar entry kin: a cites link's page", () => {
  it("keeps origin and path, cuts a query or fragment, and measures what it keeps", () => {
    expect(kinCitedPage("https://example.com/a/b")).toBe("https://example.com/a/b");
    expect(kinCitedPage("http://example.com#x")).toBe("http://example.com");
    expect(kinCitedPage(`https://example.com/a?${"q".repeat(5000)}`)).toBe("https://example.com/a");
    const atCap = `https://example.com/${"a".repeat(MAX_KIN_PAGE - 20)}`;
    expect(atCap.length).toBe(MAX_KIN_PAGE);
    expect(kinCitedPage(atCap)).toBe(atCap);
    expect(kinCitedPage(`${atCap}b`)).toBeNull();
    // Bytes, as the host counts them: 1020 two-byte letters after the host are 2060 bytes, over the cap.
    expect(kinCitedPage(`https://example.com/${"é".repeat(1020)}`)).toBeNull();
  });
  it("is no page for anything that is not an http(s) address of a host", () => {
    for (const v of ["javascript:alert(1)", "about:blank", "mini://notes", "https://", "https://?q", "https://u@example.com/", "https://example.com/\u0085", "https://example.com/\u3000", "", 7, null, undefined, {}]) {
      expect(kinCitedPage(v)).toBeNull();
    }
  });
  it("is kept on a cites link only", () => {
    const page = "https://example.com/a";
    expect(checkEntryKin({ id: "n1", kind: "item", title: "N", from: [{ rel: "cites", id: "t7", appId: "dev.mini.browser", page }] }))
      .toEqual({ ok: true, from: [{ rel: "cites", id: "t7", appId: "dev.mini.browser", page }] });
    expect(checkEntryKin({ id: "n1", kind: "item", title: "N", from: [{ rel: "made", id: "c1", appId: "dev.mini.agent", page }] }))
      .toEqual({ ok: true, from: [{ rel: "made", id: "c1", appId: "dev.mini.agent" }] });
  });
});
