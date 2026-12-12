import { describe, expect, it } from "vitest";
import { buildInbox, buildSites, isLayout, type SbEntry } from "./sidebarModel";

const entry = (id: string, props: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, ...props });

describe("inbox and sites layouts", () => {
  it("recognizes saved layouts without accepting unknown values", () => {
    expect(["browser", "day", "stacks", "zero", "sites"].every(isLayout)).toBe(true);
    expect(isLayout("rail")).toBe(false);
  });
  it("separates snoozed items without closing them and sorts by return time", () => {
    const open = entry("open"), later = entry("later", { snoozedUntil: 300 }), sooner = entry("sooner", { snoozedUntil: 200 });
    const model = buildInbox([later, open, sooner], 100);
    expect(model.open).toEqual([open]);
    expect(model.later).toEqual([sooner, later]);
    expect(buildInbox([later, open, sooner], 300).open).toHaveLength(3);
  });
  it("groups alternate IPv4 forms with the canonical host and rejects invalid numeric hosts", () => {
    const rows = ["127.1", "127.0.0.1", "0x7f000001", "999.1"].map(host => entry(host, { url: `https://${host}/` }));
    const model = buildSites(rows, 100);
    expect(model.sites).toEqual([{ host: "127.0.0.1", entries: rows.slice(0, 3) }]);
    expect(model.other).toEqual(rows.slice(3));
  });
  it("groups exact hosts and keeps redacted, non-tab and hostless entries visible", () => {
    const a = entry("a", { url: "https://www.example.com/a" });
    const b = entry("b", { url: "https://example.com/b" });
    const sub = entry("sub", { url: "https://sub.example.com" });
    const privateItem = entry("private", { redacted: true, url: "https://private.example" });
    const item = entry("item", { kind: "item" });
    const blank = entry("blank", { url: "about:blank" });
    const snoozed = entry("snoozed", { url: "https://example.com", snoozedUntil: 200 });
    const credentials = entry("credentials", { url: "https://user:pass@EXAMPLE.com:8443/path" });
    const ipv6 = entry("ipv6", { url: "https://[::1]:8080/" });
    const invalid = entry("invalid", { url: "https://bad host/" });
    const result = buildSites([a, b, sub, privateItem, item, blank, snoozed, credentials, ipv6, invalid], 100);
    expect(result.sites.map((s) => [s.host, s.entries.map((e) => e.id)])).toEqual([["www.example.com", ["a"]], ["example.com", ["b"]], ["sub.example.com", ["sub"]], ["example.com:8443", ["credentials"]], ["[::1]:8080", ["ipv6"]]]);
    expect(result.other).toEqual([privateItem, item, blank, invalid]);
  });
});
