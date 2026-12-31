import { describe, expect, it } from "vitest";
import { buildPacket, packetShare, urlLooksSecret, PACKET_EXCERPT_MAX, PACKET_MAX_ENTRIES, PACKET_NOTE_MAX } from "./share";

const NOW = 1_700_000_000_000;
const to = { projectId: "p1", projectName: "Atlas" };

describe("buildPacket", () => {
  it("keeps the order picked, the note and excerpt apart, and the time added", () => {
    const { packet, excluded } = buildPacket([
      { url: "https://b.example/two", title: "Two", note: "read first", addedAt: 5 },
      { url: "https://a.example/one", title: "One", excerpt: "  some\n text ", addedAt: 9 },
      { url: "https://c.example/three" },
    ], { title: "Sources", now: NOW });
    expect(excluded).toEqual([]);
    expect(packet).toEqual({
      type: "research-packet", version: 1, title: "Sources", revision: 1,
      entries: [
        { url: "https://b.example/two", title: "Two", note: "read first", addedAt: 5 },
        { url: "https://a.example/one", title: "One", excerpt: "some text", addedAt: 9 },
        { url: "https://c.example/three", title: "c.example", addedAt: NOW },
      ],
    });
  });

  it("leaves out private tabs, non-web pages and secrets, and says which", () => {
    const { packet, excluded } = buildPacket([
      { url: "https://ok.example/", title: "OK" },
      { url: "https://secret.example/own-tab", title: "Mine", private: true },
      { url: "mini://start", title: "Start" },
      { url: "https://x.example/cb?access_token=abc123def456", title: "Callback" },
      { url: "https://user:hunter2@host.example/", title: "Creds" },
      { url: "https://y.example/", title: "Notes", excerpt: "my key is AKIAABCDEFGHIJKLMNOP" },
      { url: "https://z.example/", title: "Z", note: "password: correct-horse-battery" },
    ]);
    expect(packet.entries.map((e) => e.url)).toEqual(["https://ok.example/"]);
    expect(excluded.map((e) => e.reason)).toEqual(["private", "not-web", "secret", "secret", "secret", "secret"]);
    expect(JSON.stringify(excluded)).not.toMatch(/access_token|hunter2|AKIA|correct-horse/);
  });

  it("leaves out a page whose note holds a key of any of the common services, or a sign-in in an address", () => {
    const mix = "a1B2c3D4e5F6g7H8".repeat(3), kept = { url: "https://ok.example/", title: "OK", note: "Read this at https://a.example:8443/@ada" };
    for (const s of [`github${"_pat_"}${mix}`, `gl${"pat-"}${mix}`, `AI${"za"}${mix.slice(0, 35)}`, `sk${"_live_"}${mix}`, "postgres://app:sunshine@db.example/main"]) {
      const { packet, excluded } = buildPacket([kept, { url: "https://y.example/", title: "Y", note: `with ${s}` }]);
      expect(packet.entries.map((e) => e.url), s).toEqual(["https://ok.example/"]);
      expect(excluded.map((e) => e.reason), s).toEqual(["secret"]);
    }
  });

  it("drops duplicates (same page, any fragment) and pages over the limit", () => {
    const many = Array.from({ length: PACKET_MAX_ENTRIES + 2 }, (_, i) => ({ url: `https://s.example/${i}`, title: `P${i}` }));
    const { packet, excluded } = buildPacket([{ url: "https://s.example/0#a" }, ...many]);
    expect(packet.entries).toHaveLength(PACKET_MAX_ENTRIES);
    expect(excluded.filter((e) => e.reason === "duplicate")).toHaveLength(1);
    expect(excluded.filter((e) => e.reason === "over-limit")).toHaveLength(2);
  });

  it("caps note and excerpt length and can drop excerpts altogether", () => {
    const long = "x".repeat(5000);
    const a = buildPacket([{ url: "https://a.example/", note: long, excerpt: long }]).packet.entries[0];
    expect(a.note).toHaveLength(PACKET_NOTE_MAX);
    expect(a.excerpt).toHaveLength(PACKET_EXCERPT_MAX);
    const b = buildPacket([{ url: "https://a.example/", note: "n", excerpt: "e" }], { excerpts: false }).packet.entries[0];
    expect(b).not.toHaveProperty("excerpt");
    expect(b.note).toBe("n");
  });

  it("recognises credentials in URLs but not ordinary ones", () => {
    expect(urlLooksSecret("https://a.example/p?q=cats&page=2")).toBe(false);
    expect(urlLooksSecret("https://a.example/#section-2")).toBe(false);
    expect(urlLooksSecret("https://a.example/?api_key=zzzzzzzz")).toBe(true);
    expect(urlLooksSecret("https://a.example/#access_token=zzzzzzzz")).toBe(true);
  });
});

describe("packetShare", () => {
  it("is a project-scoped report snapshot and tells the sender what goes where", () => {
    const s = packetShare([
      { url: "https://a.example/", title: "A", excerpt: "seen" },
      { url: "https://b.example/", title: "B", private: true },
    ], to, { title: "Sources", now: NOW })!;
    expect(s.request).toMatchObject({ kind: "report", title: "Sources", visibility: "org", projectId: "p1" });
    expect(JSON.parse(s.request.content)).toEqual(s.packet);
    expect(s.confirm).toEqual([
      "Sending: “Sources” — 1 page, as links to the live pages, with a saved excerpt for 1.",
      "To: everyone who can view the project “Atlas” in the Portal. They open it read-only; nobody else can.",
      "The pages are not copied. Each person opens a page in their own browser, which may ask them to sign in.",
      "Left out (1): b.example (private page).",
      "A snapshot cannot be edited. Sending a revised pack later makes a new snapshot; the earlier one stays until you revoke it.",
    ]);
    expect(s.message("https://p/x")).toBe("Research pack for Atlas: “Sources” (1 page)\nhttps://p/x");
  });

  it("a revision is labelled as a new snapshot; links-only says nothing was saved", () => {
    const s = packetShare([{ url: "https://a.example/", excerpt: "e" }, { url: "https://b.example/" }], to, { title: "Sources", revision: 2, excerpts: false })!;
    expect(s.request.title).toBe("Sources (v2)");
    expect(s.confirm[0]).toBe("Sending: “Sources (v2)” — 2 pages, as links to the live pages (no excerpts saved).");
    expect(s.confirm[3]).toBe("Nothing was left out.");
    expect(s.confirm[4]).toBe("This is a new snapshot (revision 2). Earlier versions stay as they were until you revoke them.");
  });

  it("sends nothing when every page was left out", () => {
    expect(packetShare([{ url: "https://a.example/", private: true }], to)).toBeNull();
    expect(packetShare([], to)).toBeNull();
  });
});
