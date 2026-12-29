import { describe, expect, it } from "vitest";
import { BUILTINS, builtinSpec, builtinsFor } from "../src/core/builtins";
import { exportDoc, parseImport } from "../src/core/doc";
import { dashboardPartOf, docFromPart } from "../src/core/layoutPart";
import { parseTeamLayout, teamDoc } from "../src/core/orgPolicy";
import { PRESETS } from "../src/core/presets";
import type { Doc } from "../src/core/types";
import { HAS_CODE, addressProblem, between, dayWords, endPos, hasLogin, leftovers, linksProblem, moveTo, readLinks, siteShown, targetOf, teamAddress, whoWords, type RoomEntry } from "../src/core/teamLinks";

let seq = 0;
const NOW = new Date(2026, 0, 14, 10, 30).getTime();
const entry = (id: string, value: unknown, by = "asha", at = NOW): RoomEntry => ({ id, value, by, at, seq: ++seq });
const link = (key: string, pos: string, o: object = {}, by = "asha", at = NOW) => entry(`link.${key}`, { url: `https://${key}.example.com/`, title: key, name: by === "asha" ? "Asha" : "Ben", pos, ...o }, by, at);
const keys = (l: { key: string }[]) => l.map((x) => x.key).join("");

describe("what may be a team link", () => {
  it("takes web addresses, apps' views and Mini's own pages, and nothing else", () => {
    expect(targetOf({ url: "https://example.com/x" })).toEqual({ url: "https://example.com/x" });
    expect(targetOf({ app: "dev.mini.teamboard" })).toEqual({ app: "dev.mini.teamboard", view: "main" });
    expect(targetOf({ app: "core", view: "map" })).toEqual({ app: "core", view: "map" });
    for (const no of [
      { url: "javascript:alert(1)" }, { url: " javascript:alert(1)" }, { url: "JaVaScRiPt://example.com/%0aalert(1)" }, { url: "data:text/html,x" }, { url: "file:///etc/hosts" }, { url: "mini://core/vault" },
      { url: "example.com" }, { url: 5 }, { url: "https://a.example.com", app: "core" }, { url: `https://example.com/${"x".repeat(2100)}` }, { url: "https://asha:secret@example.com/" },
      { app: "core", view: "wipe" }, { app: "core" }, { app: "../x" }, { app: "a b" }, { app: "dev.x", view: "a/../b" }, { app: "dev.x", view: 3 }, {}, null, "x",
    ]) expect(targetOf(no), JSON.stringify(no)).toBeNull();
  });
  it("refuses an address with a sign-in in it, and can say so", () => {
    expect(teamAddress("example.com/rota")).toBe("https://example.com/rota");
    expect(teamAddress("https://asha:secret@example.com")).toBeNull();
    expect(hasLogin("https://asha:secret@example.com")).toBe(true);
    expect(hasLogin("example.com")).toBe(false);
    for (const u of ["https://example.com/list?access_token=abc", "example.com/magic-link/9f3a7c2b1d8e4f60aa", "https://example.com/#id_token=x"]) {
      expect(teamAddress(u), u).toBeNull();
      expect(addressProblem(u), u).toBe(HAS_CODE);
    }
    for (const u of ["https://example.com/search?q=rota&page=2", "https://example.com/authors/asha#week-3"]) expect(teamAddress(u)).toBe(u);
    expect(addressProblem("rota")).toBe("Type a web address, like example.com.");
  });
  it("keeps a link that is in the list already, so it can be changed or removed", () => {
    const url = "https://example.com/list?access_token=abc";
    expect(readLinks([link("a", "V", { url })])).toMatchObject([{ url }]);
  });
  it("the same rule holds on the way in and on the way out", () => {
    const bad = link("a", "V", { url: "javascript:alert(1)" });
    expect(linksProblem(bad.id, bad.value)).toBe("not an address");
    const good = link("b", "V", { title: "Rota\u202e\n<b>x</b>" });
    expect(linksProblem(good.id, good.value)).toBeNull();
    expect(readLinks([bad, good, entry("x", {}), entry("link.", {}), entry("link.c", null), link("d", "0"), link("e", "V", { title: " " }), entry("title.zz", { title: "No link" })]).map((l) => l.title)).toEqual(["Rota <b>x</b>"]);
  });
  it("a later address is where it goes, unless it may not be opened; an app from before it reads the rest as it was", () => {
    const moved = entry("url.a", { url: "https://wiki.example.org/x", name: "Ben" }, "ben");
    expect(readLinks([link("a", "V"), moved])).toMatchObject([{ url: "https://wiki.example.org/x", title: "a", added: { by: "asha" }, readdressed: { by: "ben" }, urlSeq: moved.seq }]);
    for (const value of [{ url: "javascript:alert(1)" }, { url: "https://a:b@example.com" }, { app: "core", view: "map" }, { url: "example.com" }, {}]) {
      expect(linksProblem("url.a", value)).toBe("not an address");
      expect(readLinks([link("a", "V"), entry("url.a", value, "ben")])).toMatchObject([{ url: "https://a.example.com/", urlSeq: 0 }]);
    }
    // What the app before this one makes of the new entry: no title, so not one it knows (its room leaves such an entry out).
    expect("title" in (moved.value as object)).toBe(false);
  });
  it("shows the end of a long site, where its own name is", () => {
    expect(siteShown("https://www.example.com/x")).toBe("example.com");
    const s = siteShown(`https://accounts.example.com.${"a".repeat(30)}.elsewhere.test/`);
    expect(s).toMatch(/^….*elsewhere\.test$/);
    expect(s).toHaveLength(41);
  });
});

describe("the order", () => {
  it("a key always fits between two others", () => {
    let list = ["V"];
    let r = 7;
    for (let i = 0; i < 400; i++) {
      r = (r * 1103515245 + 12345) % 2147483648;
      const at = r % (list.length + 1), k = between(list[at - 1] ?? null, list[at] ?? null);
      list = [...list.slice(0, at), k, ...list.slice(at)];
      expect(k).toMatch(/[1-9A-Za-z]$/);
    }
    expect([...list].sort((a, b) => (a < b ? -1 : 1))).toEqual(list);
    expect(new Set(list).size).toBe(list.length);
  });
  const apply = (list: { key: string; pos: string }[], w: { key: string; pos: string }[]) =>
    readLinks([...list.map((l) => link(l.key, l.pos)), ...w.map((p) => entry(`place.${p.key}`, { pos: p.pos }, "ben"))]);
  it("a move writes one place, and the link still says who added it", () => {
    const list = [{ key: "a", pos: "1" }, { key: "b", pos: "2" }, { key: "c", pos: "3" }];
    expect(moveTo(list, "c", 0)).toHaveLength(1);
    const now = apply(list, moveTo(list, "c", 0));
    expect(keys(now)).toBe("cab");
    expect(now[0]?.added.by).toBe("asha");
    expect(moveTo(list, "a", 0)).toEqual([]);
    expect(moveTo(list, "a", 3)).toEqual([]);
    expect(moveTo(list, "zz", 1)).toEqual([]);
  });
  it("links that were added at the same moment can still be told apart and moved", () => {
    const list = [{ key: "a", pos: "V" }, { key: "b", pos: "V" }, { key: "c", pos: "V" }, { key: "d", pos: "X" }];
    for (const [key, to, want] of [["d", 1, "adbc"], ["d", 0, "dabc"], ["a", 1, "bacd"], ["c", 0, "cabd"], ["a", 3, "bcda"], ["b", 2, "acbd"]] as const) expect(keys(apply(list, moveTo(list, key, to))), `${key} to ${to}`).toBe(want);
  });
  it("two people moving different links both keep their move", () => {
    const list = [{ key: "a", pos: "1" }, { key: "b", pos: "3" }, { key: "c", pos: "5" }, { key: "d", pos: "7" }];
    expect(keys(apply(list, [...moveTo(list, "d", 0), ...moveTo(list, "a", 1)]))).toBe("dbac");
  });
  it("starts afresh when the keys run out of room", () => {
    const long = "z".repeat(200), list = [{ key: "a", pos: "1" }, { key: "b", pos: long }];
    const w = moveTo(list, "a", 1);
    expect(w).toHaveLength(2);
    expect(keys(apply(list, w))).toBe("ba");
    expect(endPos(list)).toBe("V");
  });
});

describe("who and when", () => {
  it("comes from `by`, and a later title says whose it is too", () => {
    const one = (e: RoomEntry[]) => { const [x] = readLinks(e); if (!x) throw new Error("no link"); return x; };
    const l = one([link("a", "V", { by: "vic" }, "asha", NOW - 3_600_000), entry("title.a", { title: "Rota", name: "Ben\u202e" }, "ben")]);
    expect(l?.title).toBe("Rota");
    expect(whoWords(l, "asha", NOW)).toMatch(/^Added by you, today at 9:30.*\. Renamed by Ben, just now\.$/);
    expect(whoWords(l, "ben", NOW)).toMatch(/^Added by Asha, .*Renamed by you, just now\.$/);
    const b = one([link("a", "V", { back: true, name: "" }, "ben")]);
    expect(whoWords(b, "asha", NOW)).toBe("Put back by a teammate, just now.");
  });
  it("names the day once it is not today", () => {
    expect(dayWords(NOW - 86_400_000, NOW)).toBe("yesterday");
    expect(dayWords(new Date(2025, 4, 3).getTime(), NOW)).toMatch(/3.*2025|2025.*3/);
    expect(dayWords(0, NOW)).toBe("");
  });
});

it("clears only what is left of links removed over a day ago", () => {
  const old = NOW - 2 * 86_400_000;
  const all = [link("a", "V", {}, "asha", old), entry("title.a", { title: "A" }, "ben", old), entry("title.b", { title: "B" }, "ben", old), entry("url.b", { url: "https://b.example.com/" }, "ben", old), entry("place.b", { pos: "V" }, "ben", NOW), entry("other.b", {}, "ben", old)];
  expect(leftovers(all, NOW).map((e) => e.id)).toEqual(["title.b", "url.b"]);
});

describe("the rest of the Dashboard", () => {
  it("offers it only where there is a team, and puts it on nobody's dashboard", () => {
    expect(builtinsFor(true)).toEqual(BUILTINS.filter((b) => !b.pinned));
    expect(builtinsFor(false).map((b) => b.id)).not.toContain("team-links");
    expect(builtinsFor(false)).toHaveLength(builtinsFor(true).length - 1);
    expect(JSON.stringify(PRESETS)).not.toContain("team-links");
  });
  const doc: Doc = { v: 1, items: [{ id: "a", ref: { t: "builtin", id: "team-links" }, size: "l" }, { id: "b", ref: { t: "builtin", id: "clock" }, size: "s" }], customs: {}, edited: true, seeded: [] };
  it("an export keeps the widget, and none of the team's links", () => {
    const r = parseImport(exportDoc(doc));
    expect(r.ok && r.doc.items.map((i) => i.ref)).toEqual(doc.items.map((i) => i.ref));
    expect(exportDoc(doc)).not.toContain("http");
  });
  it("a shared layout leaves it out, since the Portal would refuse the whole layout; a layout that has it is read", () => {
    expect(dashboardPartOf(doc)).toEqual({ part: { items: [{ widget: "builtin:clock", size: "s" }] }, left: 1 });
    const part = { items: [{ widget: "builtin:team-links", size: "m" }] };
    expect(docFromPart(part, [], null)?.doc.items[0]?.ref).toEqual({ t: "builtin", id: "team-links" });
    expect(teamDoc(parseTeamLayout({ layout: part }) ?? { mode: "suggested", items: [] }, []).items[0]?.size).toBe("m");
    expect(builtinSpec("team-links")?.sizes).toContain("m");
  });
});
