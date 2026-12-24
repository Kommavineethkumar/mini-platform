import { describe, expect, it } from "vitest";
import { dedupe, type CrossHit } from "./crossSearch";
import { hitsFromTeamPages, stillShared } from "./teamPageHits";

const B = "dev.mini.browser";
const OUT = { pages: [
  { url: "https://www.tides.example/today", title: "Tide  tables", sharedBy: "Ben", why: "For Friday’s sail", groups: ["Whale trip"], shortLinks: ["go/tides"] },
  { url: "https://boats.example/", title: "Boats", sharedBy: "you" },
  { url: "https://rota.example/", title: "", sharedBy: "Asha", why: "Who is on" },
  { url: "javascript:alert(1)", title: "Tide trick", sharedBy: "Ben" }, { url: "mini://settings", title: "Tide settings" }, { title: "Tide nowhere" }, null, "tide",
] };
const found = (q: string, max?: number) => hitsFromTeamPages(OUT, q, B, max).map((h) => h.url);

describe("the team's pages in Mini's search", () => {
  it("are found by title, address, why, who, tab group and short name", () => {
    for (const q of ["tide", "tides.example", "friday", "ben", "whale", "go/tides"]) expect(found(q), q).toEqual(["https://www.tides.example/today"]);
    expect(found("whale friday")).toHaveLength(1);
    expect(found("whale boats")).toEqual([]);
    expect(found("example", 2)).toHaveLength(2);
  });
  it("say where the page is and why it was shared, or who shared it", () => {
    const [tides] = hitsFromTeamPages(OUT, "tide", B);
    expect(tides).toEqual({ id: `teampage:${B}:https://www.tides.example/today`, kind: "teampage", title: "Tide tables", sub: "tides.example · Ben: For Friday’s sail", url: "https://www.tides.example/today", appId: B });
    expect(hitsFromTeamPages(OUT, "boats", B)[0]?.sub).toBe("boats.example · Shared by you");
    expect(hitsFromTeamPages(OUT, "rota", B)[0]).toMatchObject({ title: "https://rota.example/", sub: "rota.example · Asha: Who is on" });
    expect(hitsFromTeamPages({ pages: [{ url: "https://a.example/", title: "Long", sharedBy: "Ben", why: "x".repeat(300) }] }, "long", B)[0]?.sub?.length).toBeLessThan(120);
  });
  it("take nothing from an answer that is not one", () => {
    for (const out of [null, undefined, {}, { pages: "no" }, "x"]) expect(hitsFromTeamPages(out, "tide", B)).toEqual([]);
    expect(stillShared(OUT, "https://boats.example/")).toBe(true);
    expect(stillShared(OUT, "javascript:alert(1)")).toBe(false);
    expect(stillShared({}, "https://boats.example/")).toBe(false);
  });
  it("stand in for a visit to the same page, and give way to the tab that has it open", () => {
    const h = (kind: CrossHit["kind"], url: string): CrossHit => ({ id: `${kind}:${url}`, kind, title: url, url, appId: B });
    const kinds = (...hits: CrossHit[]) => dedupe(hits).map((x) => x.kind);
    expect(kinds(h("bookmark", "https://a/"), h("teampage", "https://a/"), h("history", "https://a/"), h("history", "https://b/"))).toEqual(["bookmark", "teampage", "history"]);
    expect(kinds(h("tab", "https://a/"), h("teampage", "https://a/"), h("history", "https://a/"))).toEqual(["tab"]);
  });
});
