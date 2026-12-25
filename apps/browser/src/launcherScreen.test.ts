// The Browser's commands in Mini's launcher: what the manifest declares, what a row can do, and what stays private.
import { describe, expect, it } from "vitest";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherItem, type LauncherSection } from "@mini/types/launcher";
import manifest from "../manifest.json";
import worker from "./worker";
import { LAUNCHER_LATER, LAUNCHER_PAGES, LAUNCHER_TABS, LAUNCHER_TEAM, pagesScreen, tabsScreen, teamScreen } from "./launcherScreen";
import { KV, type Bookmark, type HistoryEntry, type Tab } from "./core/types";

const checked = (answer: unknown): LauncherItem[] => {
  expect(checkLauncherScreen(answer)).toBeNull();
  const s = answer as { items?: LauncherItem[]; sections?: LauncherSection[] };
  const items = s.items ?? (s.sections ?? []).flatMap((x) => x.items);
  for (const a of items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
  return items;
};
const tab = (id: string, o: Partial<Tab> = {}): Tab => ({ id, url: `https://${id}.example/`, title: id.toUpperCase(), group: null, pinned: false, private: false, agent: false, lastActive: 1, ...o });
const mark = (id: string, o: Partial<Bookmark> = {}): Bookmark => ({ id, url: `https://${id}.example/`, title: id.toUpperCase(), folder: null, addedAt: 1, ...o });
const visit = (id: string, o: Partial<HistoryEntry> = {}): HistoryEntry => ({ url: `https://${id}.example/`, title: id.toUpperCase(), visitedAt: 1, by: "you", ...o });
const ctx = (stored: Record<string, unknown>, actor = "user", task?: string) => ({ actor: { kind: actor }, ...(task ? { task } : {}), cap: async (_c: string, _o: string, a: Record<string, unknown> = {}) => ({ value: stored[String(a.key)] ?? null }) });
const titles = (items: LauncherItem[]) => items.map((i) => i.title);

describe("the Browser in the launcher", () => {
  it("declares tabs, pages and a bookmark, and guards the pages like history", () => {
    expect(launcherCommandsOf(manifest).map((c) => [c.id, c.mode, c.action])).toEqual([
      ["tabs", "screen", "browser.launcher.tabs.v1"], ["pages", "screen", "browser.launcher.pages.v1"], ["team-pages", "screen", "browser.team.pages.v1"], ["bookmark", "run", "browser.bookmark.add.v1"]]);
    expect(manifest.actions.find((a) => a.id === "browser.launcher.pages.v1")).toMatchObject({ reads: "sealed", sideEffect: "none", handler: "worker" });
  });

  it("lists open tabs, the one in front first, without private or snoozed ones", async () => {
    const tabs = [tab("old"), tab("front", { group: "g" }), tab("recent", { lastActive: 9, name: "My name" }), tab("secret", { private: true }), tab("later", { snoozedUntil: Date.now() + 60_000 }), tab("start", { url: "mini://newtab", title: "", lastActive: 0 })];
    const items = checked(await worker["browser.launcher.tabs.v1"](undefined, ctx({ [KV.tabs]: { rev: 1, activeId: "front", groups: [{ id: "g", name: "Research", color: "#000", collapsed: false }], tabs } })));
    expect(titles(items).slice(0, 3)).toEqual(["FRONT", "My name", "OLD"]);
    expect(items).toHaveLength(4);
    expect(items[0]?.tags).toEqual([{ text: "In front", tone: "ok" }, { text: "Research" }]);
    expect(items[0]?.actions?.map((a) => a.title)).toEqual(["Go to tab", "Copy link", "Type the link where I was"]);
    expect(items[3]?.actions?.map((a) => a.title)).toEqual(["Go to tab"]);
    expect(checked(await worker["browser.launcher.tabs.v1"](undefined, ctx({})))).toEqual([]);
  });

  it("finds bookmarks, then visits, each address once", async () => {
    const stored = { [KV.bookmarks]: { folders: [], items: [mark("docs"), mark("news", { addedAt: 5 })] }, [KV.history]: [visit("docs"), visit("shop"), visit("shop", { visitedAt: 2 }), visit("odd", { url: "javascript:alert(1)" })] };
    const items = checked(await worker["browser.launcher.pages.v1"]({}, ctx(stored)));
    expect(titles(items)).toEqual(["NEWS", "DOCS", "SHOP"]);
    expect(items[2]?.actions?.map((a) => a.title)).toEqual(["Open page", "Copy link", "Type the link where I was", "Bookmark page"]);
    expect(items[2]?.actions?.[0]).toMatchObject({ params: { url: "https://shop.example/", historyProfile: null } });
    expect(titles(checked(await worker["browser.launcher.pages.v1"]({ query: "doc" }, ctx(stored))))).toEqual(["DOCS"]);
  });

  it("shows a bookmark made in a private tab only to the person", async () => {
    const stored = { [KV.bookmarks]: { folders: [], items: [mark("quiet", { private: true })] } };
    expect(checked(await worker["browser.launcher.pages.v1"]({}, ctx(stored)))).toHaveLength(1);
    expect(checked(await worker["browser.launcher.pages.v1"]({}, ctx(stored, "agent")))).toEqual([]);
    expect(checked(await worker["browser.launcher.pages.v1"]({}, ctx(stored, "user", "run_1")))).toEqual([]);
  });

  it("puts pages waiting on Read later first, for the person only", async () => {
    const later = { v: 1, items: [{ id: "l1", url: "https://tides.example/", title: "Tides", addedAt: 3 }, { id: "l2", url: "https://done.example/", title: "Done", addedAt: 2, readAt: 4 }] };
    const stored = { [KV.readLater]: later, [KV.bookmarks]: { folders: [], items: [mark("docs")] } };
    expect(titles(checked(await worker["browser.launcher.pages.v1"]({}, ctx(stored))))).toEqual(["Tides", "DOCS"]);
    expect(titles(checked(await worker["browser.launcher.pages.v1"]({}, ctx(stored, "agent"))))).toEqual(["DOCS"]);
    expect(titles(checked(await worker["browser.launcher.pages.v1"]({}, ctx(stored, "user", "run_1"))))).toEqual(["DOCS"]);
  });

  it("stays a screen Mini can draw whole with long titles and addresses", () => {
    const long = (id: number) => ({ url: `https://a.example/${id}/${"x".repeat(1_400)}`, title: `題\t${"漢".repeat(400)}` });
    const many = Array.from({ length: 150 }, (_, i) => i);
    expect(checked(tabsScreen({ activeId: null, groups: [], tabs: many.map((i) => tab(`t${i}`, long(i))) }))).toHaveLength(LAUNCHER_TABS);
    expect(checked(pagesScreen(many.map((i) => mark(`b${i}`, long(i))), many.map((i) => visit(`h${i}`, long(i + 1000))), "", many.map((i) => ({ id: `l${i}`, addedAt: 1, ...long(i + 5000) }))))).toHaveLength(2 * LAUNCHER_PAGES + LAUNCHER_LATER);
  });

  it("lists the team's pages, what is still to read first, with what a teammate said of each", () => {
    const now = Date.parse("2026-12-24T12:00:00Z"), said = { sharedBy: "Ben", sharedAt: 5 };
    const pages = [
      { url: "https://old.example/", title: "Old rota", ...said, readingList: true as const, outOfDate: { by: "Ben", useInstead: { url: "https://new.example/", title: "New rota" } } },
      { url: "https://boats.example/", title: "Boats", ...said, readingList: true as const, unread: true as const, why: "The green one" },
      { url: "https://tides.example/", title: "Tide tables", ...said, sharedAt: 1, readingList: true as const, unread: true as const, neededBy: "2026-12-23", shortLinks: ["go/tides"] },
      { url: "https://lunch.example/", title: "", sharedBy: "you", sharedAt: 1, groups: ["Whale trip"] },
      { url: "javascript:alert(1)", title: "Odd", ...said },
    ];
    const screen = teamScreen({ summary: "Harbour shares pages.", place: "Harbour", pages, count: pages.length, siteNotes: [] }, now) as { sections: LauncherSection[] };
    const items = checked(screen);
    expect(screen.sections.map((s) => [s.title, titles(s.items)])).toEqual([["To read", ["Tide tables", "Boats"]], ["Harbour", ["Old rota", "lunch.example"]]]);
    expect(items.map((i) => i.subtitle)).toEqual(["tides.example · Shared by Ben", "boats.example · Ben: The green one", "old.example · Shared by Ben", "lunch.example · Shared by you"]);
    expect(items.map((i) => i.tags?.map((t) => [t.text, t.tone]))).toEqual([[["Was needed yesterday", "warn"]], [["New to you", "ok"]], [["Out of date", "warn"]], []]);
    expect(items[0]?.keywords).toEqual(["go/tides"]);
    expect(items[2]?.actions?.map((a) => a.title)).toEqual(["Open page", "Open the page to use instead", "Copy link", "Type the link where I was", "Open the team’s list"]);
    const many = Array.from({ length: 300 }, (_, i) => ({ url: `https://p${i}.example/${"x".repeat(1400)}`, title: "t".repeat(400), why: "w".repeat(400), ...said, shortLinks: Array.from({ length: 30 }, (_, n) => `go/${n}${"y".repeat(60)}`) }));
    expect(checked(teamScreen({ summary: "Harbour shares pages.", place: "Harbour", pages: many, count: 300, siteNotes: [] }, now))).toHaveLength(LAUNCHER_TEAM);
  });

  it("says why there are no team pages, and offers the list only where there is a team", () => {
    const none = (place?: string) => { const s = teamScreen({ summary: "Nobody shared a page.", ...(place ? { place } : {}), pages: [], count: 0, siteNotes: [] }, 1); expect(checked(s)).toEqual([]); return (s as { empty: { text: string; action?: { title: string } } }).empty; };
    expect(none("Harbour")).toMatchObject({ text: "Nobody shared a page.", action: { title: "Open the team’s list" } });
    expect(none().action).toBeUndefined();
  });

  it("gives an agent the team's pages as an answer, never as a screen", async () => {
    const ask = (actor: string) => worker["browser.team.pages.v1"]({ screen: true }, { ...ctx({}, actor), context: { workspace: "local" } } as never);
    expect(checkLauncherScreen(await ask("user"))).toBeNull();
    expect(await ask("agent")).toMatchObject({ pages: [], summary: expect.stringContaining("personal workspace") });
  });
});
