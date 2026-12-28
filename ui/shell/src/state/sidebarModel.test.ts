import { describe, expect, it } from "vitest";
import {
  SECTION_FRESH_MAX, buildArc, buildDay, buildInbox, buildStacks, dateLabel, domainOf, flatten, foldCutoff, holdsOpen, hourLabel, isLayout, nowLabel, pileSubtitle, present, prettySite,
  snoozeChoices, snoozeLabel, spineLabel, splitEarlierEntries, splitEarlierNodes, tidyPrompt, tree,
  type SbEntry,
} from "./sidebarModel";

// Saturday, October 24 2026, 3:42 PM local time (the design's clock).
const NOW = new Date(2026, 9, 24, 15, 42).getTime();
const t = (h: number, m = 0, day = 24) => new Date(2026, 9, day, h, m).getTime();
let n = 0;
const tab = (title: string, o: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.browser", id: `t${++n}`, kind: "tab", title, ...o });

describe("time helpers", () => {
  it("names the day of a stack on the spine that is not of today", () => {
    expect([t(9), t(23), t(22, 0, 23)].map((x) => spineLabel(x, x === t(22, 0, 23) ? t(0, 5) : NOW))).toEqual(["9 AM", "11 PM", "10 PM"]);
    expect([t(12, 0, 22), t(12, 0, 25), t(12, 0, 2)].map((x) => spineLabel(x, NOW))).toEqual(["Thu", "Sun", "Oct 2"]);
  });
  it("labels hours, the Now line and the date like Calendar", () => {
    expect(hourLabel(t(9))).toBe("9 AM");
    expect(hourLabel(t(13))).toBe("1 PM");
    expect(hourLabel(t(12))).toBe("12 PM");
    expect(hourLabel(t(0))).toBe("12 AM");
    expect(nowLabel(NOW)).toBe("3:42");
    expect(nowLabel(t(9, 5))).toBe("9:05");
    expect(dateLabel(NOW)).toBe("Saturday, October 24");
  });
  it("folds at the start of this part of the day", () => {
    expect(foldCutoff(NOW)).toBe(t(12));
    expect(foldCutoff(t(9, 30))).toBe(t(5));
    expect(foldCutoff(t(20))).toBe(t(17));
    expect(foldCutoff(t(2))).toBe(t(0));
  });
  it.each([
    ["https://account:secret@WWW.Example.com:443/private?query=hidden", "example.com"],
    ["https://account@example.com/path", "example.com"],
    ["https://[::1]:8443/docs", "[::1]"],
    ["https://bad host/path", ""],
    ["https://127.1/", "127.0.0.1"],
  ])("displays only a normalized hostname for %s", (url, domain) => {
    expect(domainOf(url)).toBe(domain);
  });
  it("reads domains and site names", () => {
    expect(domainOf("https://www.github.com/mini/pull/482")).toBe("github.com");
    expect(domainOf("about:blank")).toBe("");
    expect(prettySite("docs.google.com")).toBe("Google");
    expect(prettySite("bbc.co.uk")).toBe("Bbc");
    expect(isLayout("day") && !isLayout("rail")).toBe(true);
  });
});

describe("snooze", () => {
  it("offers Tonight, Tomorrow Morning, This Weekend and Next Week", () => {
    const c = snoozeChoices(NOW);
    expect(c.map((x) => x.id)).toEqual(["tonight", "tomorrow", "weekend", "nextweek"]);
    expect(c[0].until).toBe(t(20));
    expect(c[0].hint).toBe("8:00 PM");
    expect(c[1].until).toBe(t(9, 0, 25));
    expect(c[2].until).toBe(t(9, 0, 25)); // Saturday afternoon: the weekend's next morning is Sunday
    expect(c[3].until).toBe(t(9, 0, 26)); // Monday
    expect(c[3].hint).toBe("Mon");
    // On a Wednesday the weekend is Saturday.
    const wed = new Date(2026, 9, 21, 10).getTime();
    expect(new Date(snoozeChoices(wed)[2].until).getDay()).toBe(6);
    // Late in the evening "Tonight" is still in the future.
    const late = t(21, 30);
    expect(snoozeChoices(late)[0].until).toBeGreaterThan(late);
  });
  it("labels when an entry comes back", () => {
    expect(snoozeLabel(t(20), NOW)).toBe("Tonight");
    expect(snoozeLabel(t(16, 30), NOW)).toBe("Today 16:30");
    expect(snoozeLabel(t(9, 0, 25), NOW)).toBe("Tomorrow");
    expect(snoozeLabel(t(9, 0, 26), NOW)).toBe("Mon 9:00");
    expect(snoozeLabel(new Date(2026, 10, 7, 9, 0).getTime(), NOW)).toBe("Nov 7"); // a morning at 9:00, in any zone (a clock change falls between)
  });
  it("says the clock of a time picked with Pick a time… (flow TAB-08)", () => {
    expect(snoozeLabel(t(22), NOW)).toBe("Tonight"); // the menu's late Tonight
    expect(snoozeLabel(t(18, 30), NOW)).toBe("Tonight 18:30");
    expect(snoozeLabel(t(14, 15, 25), NOW)).toBe("Tomorrow 14:15");
    expect(snoozeLabel(new Date(2026, 10, 7, 16, 0).getTime(), NOW)).toBe("Nov 7 16:00");
  });
  it("hides snoozed entries everywhere but Day's Later, soonest first", () => {
    const a = tab("Materials — HIG", { snoozedUntil: t(20) });
    const b = tab("Q4 planning", { snoozedUntil: t(9, 0, 26) });
    const c = tab("Pricing — Stripe", { snoozedUntil: t(9, 0, 25) });
    const d = tab("Back already", { snoozedUntil: t(15), lastActiveAt: t(15, 30) });
    const day = buildDay([b, a, c, d], NOW);
    expect(day.later.map((l) => [l.entry.title, l.label])).toEqual([["Materials — HIG", "Tonight"], ["Pricing — Stripe", "Tomorrow"], ["Q4 planning", "Mon 9:00"]]);
    expect(flatten(buildArc([a, b, c, d], NOW).tabs.map((r) => (r.type === "tab" ? r.node : r.folder.nodes[0])))).toHaveLength(1);
    expect(buildStacks([a, b, c, d], NOW).loose.map((e) => e.title)).toEqual(["Back already"]);
  });
});

describe("put away by its app", () => {
  const item = (id: string, o: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.creative", id, kind: "item", title: id, lastActiveAt: NOW, ...o });
  it("is on no list and not among what comes back later, unless it is the open one", () => {
    const rows = [item("a"), item("old", { archived: true }), item("open", { archived: true, state: { active: true } })];
    expect(present(rows, NOW).map((e) => e.id)).toEqual(["a", "open"]);
    expect(buildInbox(rows, NOW).later).toEqual([]);
  });
});

describe("Day", () => {
  const entries = [
    tab("Inbox (3)", { lastActiveAt: t(9, 10) }),
    tab("Hacker News", { lastActiveAt: t(9, 40) }),
    tab("Sidebar v3 — Figma", { lastActiveAt: t(13, 5) }),
    tab("Sidebar v3 · Pull Request #482", { lastActiveAt: t(13, 50) }),
    tab("Lunch spots", { lastActiveAt: t(12, 20) }),
    tab("The quiet interface", { lastActiveAt: t(15, 10), state: { active: true } }),
    tab("Lo-fi beats to code to", { lastActiveAt: t(15, 30), state: { audible: true } }),
    tab("NSGlassEffectView", { openedAt: t(15, 40) }),
    tab("Gmail", { pinned: true, lastActiveAt: t(8) }),
    { appId: "dev.mini.agent", id: "c1", kind: "chat", title: "Plan the launch", lastActiveAt: t(14, 5) } as SbEntry,
    { appId: "dev.mini.notes", id: "n1", kind: "item", title: "Launch checklist" } as SbEntry,
    tab("Yesterday's tab", { lastActiveAt: t(18, 0, 23) }),
  ];
  const day = buildDay(entries, NOW);
  it("has a title and today's date", () => {
    expect(day.title).toBe("Today");
    expect(day.date).toBe("Saturday, October 24");
  });
  it("folds the hours before this part of the day (and older) into one row", () => {
    expect(day.folded?.entries.map((e) => e.title)).toEqual(["Yesterday's tab", "Inbox (3)", "Hacker News"]);
    expect(day.folded?.label).toBe("Earlier");
    const todayOnly = buildDay(entries.filter((e) => e.title !== "Yesterday's tab"), NOW);
    expect(todayOnly.folded?.label).toBe("Morning");
    expect(todayOnly.folded?.time).toBe("9 AM");
  });
  it("buckets the hours since then by hour, oldest first", () => {
    expect(day.slots.map((s) => [s.label, s.entries.map((e) => e.title)])).toEqual([
      ["12 PM", ["Lunch spots"]],
      ["1 PM", ["Sidebar v3 — Figma", "Sidebar v3 · Pull Request #482"]],
      ["2 PM", ["Plan the launch"]],
    ]);
  });
  it("puts the Now line before the current hour, the active entry and entries without a time", () => {
    expect(day.now.label).toBe("3:42");
    expect(day.current.map((e) => e.title)).toEqual(["The quiet interface", "Lo-fi beats to code to", "NSGlassEffectView", "Launch checklist"]);
  });
  it("keeps pinned tabs out of the spine", () => {
    expect([...(day.folded?.entries ?? []), ...day.slots.flatMap((s) => s.entries), ...day.current].some((e) => e.title === "Gmail")).toBe(false);
  });
  it("works on an empty day", () => {
    const d = buildDay([], NOW);
    expect(d.folded).toBeNull();
    expect(d.slots).toEqual([]);
    expect(d.current).toEqual([]);
  });
});

describe("Arc-style", () => {
  const research = { id: "g1", title: "Liquid Glass research", color: "purple" };
  const entries: SbEntry[] = [
    tab("Gmail", { pinned: true, state: { badge: 3 } }),
    tab("Calendar", { pinned: true }),
    tab("The quiet interface", { id: "q", lastActiveAt: t(15), state: { active: true } }),
    tab("Sidebar v3 · Pull Request #482", { lastActiveAt: t(14) }),
    tab("Figma (opened from the PR)", { parentId: "q", lastActiveAt: t(14, 30) }),
    tab("WebKit Features in Safari 27", { group: research, lastActiveAt: t(8) }),
    tab("Materials — HIG", { group: research, lastActiveAt: t(13) }),
    tab("Hacker News", { lastActiveAt: t(9) }),
    tab("Wikipedia", { lastActiveAt: t(10) }),
    tab("Old but active", { lastActiveAt: t(7), state: { active: false, audible: true } }),
    { appId: "dev.mini.agent", id: "chat1", kind: "chat", title: "Find flights", lastActiveAt: t(11) },
    { appId: "dev.mini.agent", id: "chat2", kind: "chat", title: "Summarise PRs", lastActiveAt: t(15), state: { agent: true, loading: true } },
    { appId: "dev.mini.agent", id: "run1", kind: "run", title: "Searching fares", parentId: "chat1", state: { agent: true, loading: true } },
    tab("Flights to SFO", { parentId: "chat1", state: { agent: true }, lastActiveAt: t(11, 5) }),
    { appId: "dev.mini.terminal", id: "s1", kind: "session", title: "zsh · mini" },
    { appId: "dev.mini.teamboard", id: "k1", kind: "task", title: "Ship the sidebar" },
    { appId: "dev.mini.notes", id: "n1", kind: "item", title: "Launch checklist", pinned: false },
    { appId: "dev.mini.notes", id: "n2", kind: "item", title: "Ideas" },
  ];
  const m = buildArc(entries, NOW, (a) => (a === "dev.mini.notes" ? "Notes" : a));
  it("puts pinned tabs in the favourites", () => {
    expect(m.pins.map((e) => e.title)).toEqual(["Gmail", "Calendar"]);
  });
  it("keeps folders and lineage in the tab list", () => {
    const rows = m.tabs.map((r) => (r.type === "tab" ? r.node.entry.title : `[${r.folder.title} ${r.folder.count}]`));
    expect(rows).toEqual(["The quiet interface", "Sidebar v3 · Pull Request #482", "[Liquid Glass research 2]"]);
    const q = m.tabs[0];
    expect(q.type === "tab" && q.node.children.map((c) => c.entry.title)).toEqual(["Figma (opened from the PR)"]);
  });
  it("folds tabs untouched since this part of the day into Earlier today", () => {
    expect(m.earlier.map((x) => x.entry.title)).toEqual(["Hacker News", "Wikipedia", "Old but active"]);
    expect(m.earlierLabel).toBe("Earlier today");
    expect(buildArc([tab("old", { lastActiveAt: t(9, 0, 22) })], NOW).earlierLabel).toBe("Earlier");
  });
  it("never folds the active tab or a tab whose child is fresh", () => {
    const parent = tab("Parent", { id: "p", lastActiveAt: t(8) });
    const child = tab("Child", { parentId: "p", lastActiveAt: t(15) });
    const mm = buildArc([parent, child, tab("Active", { lastActiveAt: t(6), state: { active: true } })], NOW);
    expect(mm.earlier).toEqual([]);
    expect(mm.tabs).toHaveLength(2);
  });
  it("adds Tasks, Sessions, Chats and runs and each app's items, only when they have entries", () => {
    expect(m.sections.map((s) => [s.title, s.count])).toEqual([["Tasks", 1], ["Sessions", 1], ["Chats and runs", 4], ["Notes", 2]]);
    const chats = m.sections.find((s) => s.id === "chat")!;
    expect(chats.nodes.map((x) => x.entry.title)).toEqual(["Summarise PRs", "Find flights"]);
    expect(chats.nodes[1].children.map((c) => c.entry.title)).toEqual(["Searching fares", "Flights to SFO"]);
    expect(buildArc([tab("x", { lastActiveAt: t(15) })], NOW).sections).toEqual([]);
  });
});

describe("Earlier fold for chats, tasks and sessions", () => {
  const chat = (id: string, o: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.agent", id, kind: "chat", title: id, ...o });
  const ids = (list: readonly SbEntry[]) => list.map((e) => e.id);
  it("folds rows untouched since this part of the day began", () => {
    const s = splitEarlierEntries([chat("new", { lastActiveAt: t(15) }), chat("old", { lastActiveAt: t(9) })], NOW);
    expect(ids(s.fresh)).toEqual(["new"]);
    expect(ids(s.earlier)).toEqual(["old"]);
    expect(s.label).toBe("Earlier today");
  });
  it.each<[string, Partial<SbEntry>]>([
    ["selected", { selected: true }],
    ["active", { state: { active: true } }],
    ["the agent's", { state: { agent: true } }],
    ["loading", { state: { loading: true } }],
    ["unread", { state: { unread: true } }],
    ["badged", { state: { badge: 2 } }],
    ["a run", { kind: "run" }],
  ])("never folds a row that is %s, however old", (_, o) => {
    const held = chat("held", { lastActiveAt: t(9, 0, 20), ...o });
    expect(holdsOpen(held)).toBe(true);
    expect(ids(splitEarlierEntries([held], NOW).fresh)).toEqual(["held"]);
  });
  it("does not hold a row for a zero badge", () => {
    expect(holdsOpen(chat("c", { state: { badge: 0 } }))).toBe(false);
  });
  it("never folds a row with no time, nor a tree with an untimed node", () => {
    expect(ids(splitEarlierEntries([chat("untimed")], NOW).earlier)).toEqual([]);
    const roots = tree([chat("c", { lastActiveAt: t(8) }), chat("k", { parentId: "c" })]);
    expect(splitEarlierNodes(roots, NOW).earlier).toEqual([]);
  });
  it(`keeps the ${SECTION_FRESH_MAX} newest recent rows and folds the rest, keeping the list order on both sides`, () => {
    const list = [13, 15, 12, 14, 13.5, 12.5, 15.5].map((h, i) => chat(`c${i}`, { lastActiveAt: t(Math.floor(h), (h % 1) * 60) }));
    const s = splitEarlierEntries(list, NOW);
    expect(ids(s.fresh)).toEqual(["c0", "c1", "c3", "c4", "c6"]);
    expect(ids(s.earlier)).toEqual(["c2", "c5"]);
    expect(s.label).toBe("Earlier today");
  });
  it("gives the slots to held rows first, then the newest; ties keep list order", () => {
    const held = [1, 2, 3, 4].map((i) => chat(`h${i}`, { lastActiveAt: t(8), state: { unread: true } }));
    const s = splitEarlierEntries([...held, chat("a", { lastActiveAt: t(14) }), chat("b", { lastActiveAt: t(15) }), chat("c", { lastActiveAt: t(15) })], NOW);
    expect(ids(s.fresh)).toEqual(["h1", "h2", "h3", "h4", "b"]);
    expect(ids(s.earlier)).toEqual(["a", "c"]);
    expect(ids(splitEarlierEntries(held, NOW, 2).fresh)).toEqual(["h1", "h2", "h3", "h4"]);
  });
  it("folds every recent row once held rows take more than the slots", () => {
    const held = [1, 2, 3, 4, 5, 6].map((i) => chat(`h${i}`, { lastActiveAt: t(8), state: { unread: true } }));
    const s = splitEarlierEntries([...held, chat("a", { lastActiveAt: t(14) }), chat("b", { lastActiveAt: t(13) })], NOW);
    expect(ids(s.earlier)).toEqual(["a", "b"]);
  });
  it("keeps the chat a held run names in a flat list in sight, and gives the two one slot", () => {
    const run = (id: string, parentId: string, state: SbEntry["state"]): SbEntry => ({ ...chat(id, { parentId, state }), kind: "run" });
    const recent = [1, 2, 3, 4].map((i) => chat(`c${i}`, { lastActiveAt: t(15, i) }));
    const s = splitEarlierEntries([run("r", "c0", { agent: true, loading: true }), ...recent, chat("c0", { lastActiveAt: t(15) })], NOW);
    expect(ids(s.fresh)).toEqual(["r", "c1", "c2", "c3", "c4", "c0"]);
    expect(s.earlier).toEqual([]);
    const waiting = splitEarlierEntries([run("w", "old", { agent: true }), chat("old", { lastActiveAt: t(9, 0, 20) })], NOW);
    expect(ids(waiting.fresh)).toEqual(["w", "old"]);
    const elsewhere = splitEarlierEntries([run("x", "c0", { agent: true }), { ...chat("c0", { lastActiveAt: t(9) }), appId: "dev.mini.other" }], NOW);
    expect(ids(elsewhere.earlier)).toEqual(["c0"]);
  });
  it("labels the fold Earlier when its oldest row is from before today", () => {
    expect(splitEarlierEntries([chat("y", { lastActiveAt: t(9, 0, 23) }), chat("o", { lastActiveAt: t(9) })], NOW).label).toBe("Earlier");
    const roots = tree([chat("c", { lastActiveAt: t(10) }), chat("k", { parentId: "c", lastActiveAt: t(9, 0, 23) })]);
    expect(splitEarlierNodes(roots, NOW).label).toBe("Earlier");
  });
  it("keeps a chat whose nested run or tab is live or fresh", () => {
    const roots = tree([
      chat("run-parent", { lastActiveAt: t(8) }), { ...chat("r", { parentId: "run-parent" }), kind: "run", lastActiveAt: t(8) },
      chat("tab-parent", { lastActiveAt: t(8) }), tab("fresh", { appId: "dev.mini.agent", parentId: "tab-parent", lastActiveAt: t(15) }),
      chat("old", { lastActiveAt: t(8) }), tab("stale", { appId: "dev.mini.agent", parentId: "old", lastActiveAt: t(9) }),
    ]);
    const s = splitEarlierNodes(roots, NOW);
    expect(s.fresh.map((x) => x.entry.id)).toEqual(["run-parent", "tab-parent"]);
    expect(s.earlier.map((x) => x.entry.id)).toEqual(["old"]);
  });
  it("splits Tasks, Sessions and Chats and runs into rows and an Earlier fold, counting both", () => {
    const old = (kind: "task" | "session" | "chat", id: string): SbEntry => ({ appId: "dev.mini.agent", id, kind, title: id, lastActiveAt: t(9) });
    const m = buildArc([
      old("task", "k1"), old("session", "s1"), old("chat", "c1"), chat("c2", { lastActiveAt: t(15) }),
      { appId: "dev.mini.notes", id: "n1", kind: "item", title: "Old note", lastActiveAt: t(9) },
      tab("Old tab", { lastActiveAt: t(9) }), tab("New tab", { lastActiveAt: t(15) }),
    ], NOW);
    expect(m.sections.map((s) => [s.id, s.nodes.map((x) => x.entry.id), s.earlier.map((x) => x.entry.id), s.count])).toEqual([
      ["task", [], ["k1"], 1],
      ["session", [], ["s1"], 1],
      ["chat", ["c2"], ["c1"], 2],
      ["item:dev.mini.notes", ["n1"], [], 1],
    ]);
    expect(m.sections.find((s) => s.id === "chat")?.earlierLabel).toBe("Earlier today");
    expect(m.earlier.map((x) => x.entry.title)).toEqual(["Old tab"]);
    expect(m.tabs.map((r) => r.type === "tab" && r.node.entry.title)).toEqual(["New tab"]);
  });
  it("leaves tabs to their own fold however many there are", () => {
    const many = Array.from({ length: 8 }, (_, i) => tab(`T${i}`, { lastActiveAt: t(13, i) }));
    expect(buildArc(many, NOW).tabs).toHaveLength(8);
    expect(buildArc(many, NOW).earlier).toEqual([]);
  });
});

describe("lineage", () => {
  it("nests by parentId within an app first and survives cycles", () => {
    const a: SbEntry = { appId: "x", id: "a", kind: "tab", title: "A", parentId: "b" };
    const b: SbEntry = { appId: "x", id: "b", kind: "tab", title: "B", parentId: "a" };
    const c: SbEntry = { appId: "x", id: "c", kind: "tab", title: "C", parentId: "a" };
    const roots = tree([a, b, c]);
    expect(flatten(roots).map((e) => e.id).sort()).toEqual(["a", "b", "c"]);
    expect(roots.length).toBeGreaterThanOrEqual(1);
  });
});

describe("Stacks", () => {
  const essay = { id: "essay", title: "Quiet interface essay" };
  const release = { id: "rel", title: "Mini 0.9 release" };
  const trip = { id: "trip", title: "Trip to San Francisco" };
  const entries: SbEntry[] = [
    tab("The quiet interface", { group: essay, url: "https://fieldnotes.co/q", state: { active: true }, lastActiveAt: t(15) }),
    tab("Materials — HIG", { group: essay, url: "https://developer.apple.com/hig" }),
    tab("Sidebar v3 · PR #482", { group: release, url: "https://github.com/mini/pull/482", thumbnail: "data:image/png;base64,AAAA", lastActiveAt: t(14) }),
    tab("MINI-221", { group: release, url: "https://linear.app/mini/221", lastActiveAt: t(13) }),
    tab("Flights to SFO", { group: trip, url: "https://www.google.com/flights" }),
    tab("Hacker News", { url: "https://news.ycombinator.com" }),
    tab("Lo-fi beats", { url: "https://youtube.com/watch" }),
    tab("Pinned", { pinned: true }),
    { appId: "dev.mini.agent", id: "c1", kind: "chat", title: "Plan the launch" },
  ];
  it("puts the pile holding the active tab on top, the others as piles, and ungrouped tabs as loose", () => {
    const s = buildStacks(entries, NOW, null, (a) => (a === "dev.mini.agent" ? "Agent" : a));
    expect(s.active?.title).toBe("Quiet interface essay");
    expect(s.active?.entries.map((e) => e.title)).toEqual(["The quiet interface", "Materials — HIG"]);
    expect(s.piles.map((p) => [p.title, pileSubtitle(p)])).toEqual([
      ["Mini 0.9 release", "2 tabs · Github, Linear"],
      ["Trip to San Francisco", "1 tab · Google"],
      ["Chats and runs", "1 item · Agent"],
    ]);
    expect(s.loose.map((e) => e.title)).toEqual(["Hacker News", "Lo-fi beats"]);
  });
  it("does not expose redacted domains or preview images in a stack", () => {
    const hidden = tab("Private", { group: essay, redacted: true, url: "https://sensitive.example/", thumbnail: "private-preview", iconUrl: "private-icon" });
    const stack = buildStacks([hidden], NOW).active;
    expect(stack?.sites).toEqual([]);
    expect(stack?.thumbs).toEqual([]);
  });
  it("shows thumbnails front first, falling back to a coloured page", () => {
    const s = buildStacks(entries, NOW);
    const rel = s.piles.find((p) => p.title === "Mini 0.9 release")!;
    expect(rel.thumbs[0].thumbnail).toBe("data:image/png;base64,AAAA");
    expect(rel.thumbs[1].thumbnail).toBeUndefined();
    expect(rel.thumbs[1].color).toMatch(/^#/);
  });
  it("swaps in the pile the person picked", () => {
    const s = buildStacks(entries, NOW, "g:dev.mini.browser:trip");
    expect(s.active?.title).toBe("Trip to San Francisco");
    expect(s.piles.some((p) => p.title === "Quiet interface essay")).toBe(true);
  });
  it("uses the first pile when nothing is active, and none when a loose tab is active", () => {
    expect(buildStacks([tab("a", { group: trip }), tab("b")], NOW).active?.title).toBe("Trip to San Francisco");
    expect(buildStacks([tab("a", { group: trip }), tab("b", { state: { active: true } })], NOW).active).toBeNull();
  });
  it("writes a Tidy prompt that names the loose tabs and the existing piles", () => {
    const s = buildStacks(entries, NOW);
    const p = tidyPrompt(s.loose, [s.active!, ...s.piles]);
    expect(p).toContain("2 ungrouped tabs");
    expect(p).toContain("Hacker News (https://news.ycombinator.com)");
    expect(p).toContain('"Quiet interface essay"');
    expect(p).toContain("Do not close any tab.");
  });
});
