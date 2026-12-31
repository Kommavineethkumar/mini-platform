import { describe, expect, it } from "vitest";
import { groupByKind, namedInFull, pinCommandTitleMatch, rankItems, scoreItem, tokenScore, type PaletteItem } from "./rank";

const it_ = (id: string, kind: PaletteItem["kind"], title: string, sub?: string, keywords?: string[]): PaletteItem => ({ id, kind, title, sub, keywords });
const items = [
  it_("a1", "action", "Start a terminal session", "terminal.start.v2"),
  it_("a2", "action", "List terminal panes", "terminal.panes.v2"),
  it_("a3", "action", "Create a note", "notes.create.v1"),
  it_("p1", "app", "Terminal", "dev.mini.terminal"),
  it_("p2", "app", "Notes"),
  it_("v1", "view", "Notes · Main"),
  it_("s1", "setting", "Terminal: default shell", "settings › terminal"),
  it_("s2", "setting", "Appearance", "settings", ["theme", "dark", "light"]),
];

describe("palette ranking", () => {
  it("keeps segment prefixes above substrings and qualified IDs above fuzzy matches", () => {
    expect(tokenScore("note", "Footnote / Notes")).toBe(62);
    expect(tokenScore("note", "Footnote")).toBe(45);
    expect(tokenScore("notes.open", "dev.notes.open")).toBe(45);
    expect(tokenScore("notes.open", "dev.notes:open")).toBe(0);
    const mixed = it_("n", "app", "Café notes", "Draft", ["notes", "final"]);
    expect(scoreItem(mixed, "NOTES final")).toBe(66 + 60 + 2);
  });
  it("puts a whole word before the beginning of a longer one", () => {
    expect(tokenScore("tab", "New tab")).toBeGreaterThan(tokenScore("tab", "New table"));
    expect(tokenScore("tab", "New table, new tab")).toBe(tokenScore("tab", "New tab"));
    expect(tokenScore("term", "Terminal")).toBeGreaterThan(tokenScore("term", "Short term"));
    expect(rankItems([it_("1", "action", "New table"), it_("2", "action", "New tab")], "new tab")[0].title).toBe("New tab");
  });

  it("prefix beats substring, exact beats prefix", () => {
    const r = rankItems(items, "terminal");
    expect(r[0].id).toBe("p1"); // exact title
    expect(r.slice(0, 4).map((x) => x.id)).toEqual(expect.arrayContaining(["a1", "a2", "s1"]));
  });
  it("requires every token to match", () => {
    expect(rankItems(items, "start term").map((x) => x.id)).toEqual(["a1"]);
    expect(rankItems(items, "start zzz")).toEqual([]);
  });
  it("reads a question for the words that count, and never lists by the small ones alone", () => {
    const rows: PaletteItem[] = [
      { id: "here", kind: "view", title: "Here now", sub: "Teammates online now", keywords: ["who", "online"] },
      { id: "files", kind: "app", title: "Files" },
      { id: "todo", kind: "app", title: "Board", keywords: ["to do"] },
    ];
    const ids = (q: string) => rankItems(rows, q).map((x) => x.id);
    for (const q of ["who is online", "who's online", "who\u2019s online", "who are online"]) expect([q, ids(q)]).toEqual([q, ["here"]]);
    expect(ids("the files")).toEqual(["files"]);
    expect(ids("to do")).toEqual(["todo"]);
    expect([ids("is the"), ids("the zebra")]).toEqual([[], []]);
  });
  it("matches ids, keywords and fuzzy subsequences", () => {
    expect(rankItems(items, "notes.create")[0].id).toBe("a3");
    expect(rankItems(items, "theme")[0].id).toBe("s2");
    expect(rankItems(items, "tmsn").map((x) => x.id)).toContain("a1");
  });
  it("does not find a word's letters scattered over a sentence, but forgives a slip in a title", () => {
    const moldable = it_("m", "app", "Moldable", "Make a system explainable: inspect live objects through their own small views");
    expect(scoreItem(moldable, "terminal")).toBe(0);
    expect(scoreItem(moldable, "inspect")).toBeGreaterThan(0);
    expect(rankItems(items, "trminal").map((x) => x.id)).toContain("p1");
    expect(scoreItem(it_("l", "action", "Let agents only read this page"), "terminal")).toBe(0);
  });
  it("the beginning of an app's name opens it from the second letter, ahead of actions and commands that mention it", () => {
    const withCmd = [...items, it_("app:dev.mini.terminal", "app", "Terminal"), it_("command:x", "view", "Terminal mode")];
    const first = (q: string) => pinCommandTitleMatch(groupByKind(rankItems(withCmd, q)), q).flatMap((g) => g.items)[0]?.id;
    expect(first("te")).toBe("app:dev.mini.terminal");
    expect(first("ter")).toBe("app:dev.mini.terminal");
  });
  it("is case and accent insensitive", () => {
    expect(rankItems(items, "TERMINAL")[0].id).toBe("p1");
    expect(scoreItem(it_("x", "app", "Café"), "cafe")).toBeGreaterThan(0);
  });
  it("scopes restrict the kinds", () => {
    expect(rankItems(items, "terminal", "apps").map((x) => x.id)).toEqual(["p1"]);
    expect(rankItems(items, "", "settings").map((x) => x.id)).toEqual(["s1", "s2"]);
    expect(rankItems(items, "note", "actions").map((x) => x.id)).toEqual(["a3"]);
  });
  it("empty query keeps order, grouped by kind and capped", () => {
    const many = Array.from({ length: 10 }, (_, i) => it_(`a${i}`, "action", `Action ${i}`));
    expect(rankItems([...many, it_("p", "app", "App")], "").map((x) => x.id)).toEqual(["a0", "a1", "a2", "a3", "a4", "a5", "p"]);
    expect(rankItems(many, "", "actions")).toHaveLength(10);
  });
  it("ties break by kind order then original order", () => {
    const r = rankItems([it_("s", "setting", "Notes"), it_("a", "app", "Notes")], "notes");
    expect(r.map((x) => x.id)).toEqual(["a", "s"]);
  });
  it("of actions that fit equally, puts the one that opens something first", () => {
    const act = (id: string, title: string, handler: string, required: string[] = []): PaletteItem => ({ id, kind: "action", title, data: { id, handler, input: { type: "object", required } } });
    const all = [act("a", "Move a file or folder to Trash", "worker", ["path"]), act("b", "List Trash", "worker"), act("c", "Open Trash", "ui"), act("d", "Keep in Trash", "ui", ["id"])];
    expect(rankItems(all, "trash").map((i) => i.id)).toEqual(["c", "a", "b", "d"]);
  });
  it("groups for display", () => {
    expect(groupByKind(rankItems(items, "")).map((g) => g.title)).toEqual(["Actions", "Apps", "Views", "Settings"]);
  });

  it("puts a command whose title the query spells out ahead of fuzzy action matches", () => {
    const items: PaletteItem[] = [
      // An action whose words happen to match every token (its description, as real ones carry).
      { id: "action:agent.delegate.v1", kind: "action", title: "Hand a sub-task to a fresh agent", sub: "agent.delegate.v1", keywords: ["revert", "layout", "to", "original"] },
      { id: "action:agent.bot.state.v1", kind: "action", title: "Read or update bot state", sub: "agent.bot.state.v1" },
      { id: "page:layouts", kind: "view", title: "Layouts" },
      { id: "command:layoutEdit.revert", kind: "view", title: "Revert layout to original", sub: "Turn My layout off; your edits are kept" },
    ];
    const first = (q: string) => pinCommandTitleMatch(groupByKind(rankItems(items, q)), q).flatMap((g) => g.items)[0]?.id;
    // (without the pin the Actions section leads: Enter would run an agent action)
    expect(groupByKind(rankItems(items, "Revert layout to original")).flatMap((g) => g.items)[0]?.kind).toBe("action");
    expect(first("Revert layout to original")).toBe("command:layoutEdit.revert");
    expect(first("revert layout")).toBe("command:layoutEdit.revert");
    // Short or non-title queries keep the usual order.
    const plain = groupByKind(rankItems(items, "rev"));
    expect(pinCommandTitleMatch(plain, "rev")).toBe(plain);
    const other = groupByKind(rankItems(items, "agent"));
    expect(pinCommandTitleMatch(other, "agent")).toBe(other);
  });

  it("leads with a command named by its object (\"inbox\" opens the inbox)", () => {
    const items: PaletteItem[] = [
      { id: "action:agent.bot.test.v1", kind: "action", title: "Test a bot in a sandbox", sub: "agent.bot.test.v1" },
      { id: "command:openInbox", kind: "view", title: "Open inbox", sub: "Mentions, assignments and requests", keywords: ["inbox"] },
    ];
    const first = (q: string) => pinCommandTitleMatch(groupByKind(rankItems(items, q)), q).flatMap((g) => g.items)[0]?.id;
    expect(first("inbox")).toBe("command:openInbox");
    expect(first("Inbox")).toBe("command:openInbox");
    // a fragment of the word is not the object
    const part = groupByKind(rankItems(items, "box"));
    expect(pinCommandTitleMatch(part, "box")).toBe(part);
  });

  it("leads with the one command a single word names in its title or keywords (\"slow\", \"lag\")", () => {
    const items: PaletteItem[] = [
      // Actions whose long descriptions match any short word by letters, as in the running app.
      { id: "action:dashboard.widgets.read", kind: "action", title: "Read Dashboard widgets", sub: "The first few widgets your Dashboard last showed", keywords: ["stale", "showed", "widgets", "slow down"] },
      { id: "action:browser.open", kind: "action", title: "Open in Browser", sub: "Opens a link, then waits for the page to load", keywords: ["slowly", "plain", "web"] },
      { id: "command:diagnostics.slowMoment", kind: "view", title: "Record a slow moment", sub: "Save 30 seconds of Mini's processor and memory use as a file for support", keywords: ["slow", "lag", "performance", "support"] },
      { id: "command:theme.a", kind: "view", title: "Soften colours", keywords: ["theme"] },
      { id: "command:theme.b", kind: "view", title: "Strengthen colours", keywords: ["theme"] },
    ];
    const first = (q: string) => pinCommandTitleMatch(groupByKind(rankItems(items, q)), q).flatMap((g) => g.items)[0]?.id;
    // (without the pin the Actions section leads)
    expect(groupByKind(rankItems(items, "slow")).flatMap((g) => g.items)[0]?.kind).toBe("action");
    for (const q of ["slow", "Slow", "lag", "support", "performance"]) expect(first(q)).toBe("command:diagnostics.slowMoment");
    // Two commands share the word, so neither is the one it names.
    const shared = groupByKind(rankItems(items, "theme"));
    expect(pinCommandTitleMatch(shared, "theme")).toBe(shared);
    // Too short, or a fragment of a word, keeps the usual order.
    const frag = groupByKind(rankItems(items, "perf"));
    expect(pinCommandTitleMatch(frag, "perf")).toBe(frag);
    expect(first("la")).not.toBe("command:diagnostics.slowMoment");
  });

  describe("opens the app or command the query names (C-17)", () => {
    // Shaped like the audit's running app: actions whose titles start with or contain the app's name.
    const items: PaletteItem[] = [
      { id: "action:vault.status.widget", kind: "action", title: "Vault status widget", sub: "vault.status.widget" },
      { id: "action:notes.list.v1", kind: "action", title: "List notes", sub: "notes.list.v1", keywords: ["notes"] },
      { id: "action:agent.memory.files.v1", kind: "action", title: "Read memory as files", sub: "agent.memory.files.v1" },
      { id: "action:terminal.session.open.v1", kind: "action", title: "Open a terminal session", sub: "terminal.session.open.v1" },
      { id: "action:recipes.list.v1", kind: "action", title: "List recipes", sub: "recipes.list.v1" },
      { id: "action:teamboard.theme.toggle.v1", kind: "action", title: "Toggle board theme colours", sub: "teamboard.theme.v1" },
      { id: "action:browser.theme.v1", kind: "action", title: "Toggle page dark theme", sub: "browser.theme.v1" },
      { id: "app:dev.mini.vault", kind: "app", title: "Vault", keywords: ["dev.mini.vault"] },
      { id: "app:dev.mini.notes", kind: "app", title: "Notes", keywords: ["dev.mini.notes"] },
      { id: "app:dev.mini.files", kind: "app", title: "Files", keywords: ["dev.mini.files"] },
      { id: "app:dev.mini.terminal", kind: "app", title: "Terminal", keywords: ["dev.mini.terminal"] },
      { id: "app:dev.mini.recipes", kind: "app", title: "Recipes", keywords: ["dev.mini.recipes"] },
      { id: "system:toggleTheme", kind: "system", title: "Toggle Light / Dark Appearance", keywords: ["system", "theme", "dark", "light", "appearance"] },
    ];
    const first = (q: string) => pinCommandTitleMatch(groupByKind(rankItems(items, q)), q).flatMap((g) => g.items)[0]?.id;
    it.each([
      ["Vault", "app:dev.mini.vault"], ["Notes", "app:dev.mini.notes"], ["Files", "app:dev.mini.files"],
      ["Terminal", "app:dev.mini.terminal"], ["Recipes", "app:dev.mini.recipes"], ["vault", "app:dev.mini.vault"], ["Term", "app:dev.mini.terminal"],
    ])("%s opens %s", (q, id) => { expect(first(q)).toBe(id); });
    it.each([["toggle theme"], ["theme toggle"], ["Toggle Light"], ["toggle dark"]])("%s leads with the Toggle theme command", (q) => {
      expect(first(q)).toBe("system:toggleTheme");
    });
    it("leaves a query that names no app or command alone", () => {
      const plain = groupByKind(rankItems(items, "status widget"));
      expect(pinCommandTitleMatch(plain, "status widget")).toBe(plain);
    });
  });

  describe("puts a Mini page whose name the query spells out first", () => {
    // Shaped like the running app: agent actions whose descriptions mention the page, app views, and the pages themselves.
    const items: PaletteItem[] = [
      { id: "action:agent.bot.export.v1", kind: "action", title: "Export bots as a pack", sub: "agent.bot.export.v1", keywords: ["settings", "library"] },
      { id: "action:browser.network.v1", kind: "action", title: "Read the page network log", sub: "browser.network.v1", keywords: ["requests"] },
      { id: "action:browser.read.v1", kind: "action", title: "Read the page", sub: "browser.read.v1", keywords: ["library", "activity"] },
      { id: "action:system.settings.v1", kind: "action", title: "Settings of the system monitor", sub: "system.settings.v1" },
      { id: "app:dev.mini.dashboard", kind: "app", title: "Dashboard", keywords: ["activity"] },
      { id: "view:dev.mini.dashboard/activity", kind: "view", title: "Recent activity widget", sub: "dashboard.widget.activity" },
      { id: "page:settings/appearance", kind: "setting", title: "Settings · Appearance", sub: "settings › appearance" },
      { id: "page:settings/privacy", kind: "setting", title: "Settings · Privacy and data", sub: "settings › privacy" },
      { id: "page:requests", kind: "view", title: "Requests" },
      { id: "page:library", kind: "view", title: "Library", keywords: ["apps", "install", "catalog"] },
      { id: "page:activity", kind: "view", title: "Activity" },
      { id: "page:settings", kind: "setting", title: "Settings", keywords: ["preferences"] },
    ];
    const flat = (q: string) => pinCommandTitleMatch(groupByKind(rankItems(items, q)), q).flatMap((g) => g.items).map((i) => i.id);
    it.each([
      ["Settings", "page:settings"], ["settings", "page:settings"], ["Requests", "page:requests"], ["Library", "page:library"],
      ["Activity", "page:activity"], ["  library ", "page:library"],
    ])("exact: %s leads with %s", (q, id) => {
      // (without the pin an action leads)
      expect(groupByKind(rankItems(items, q)).flatMap((g) => g.items)[0]?.kind).toBe("action");
      expect(flat(q)[0]).toBe(id);
    });
    it.each([["Sett", "page:settings"], ["Requ", "page:requests"], ["Libr", "page:library"], ["Activ", "page:activity"]])("prefix: %s leads with %s", (q, id) => {
      expect(flat(q)[0]).toBe(id);
    });
    it("prefers the page whose whole name matches over a longer title with the same start", () => {
      expect(flat("Settings · Privacy")[0]).toBe("page:settings/privacy");
      expect(flat("Settings").slice(0, 1)).toEqual(["page:settings"]);
    });
    it("keeps every match and only moves the page up", () => {
      expect([...flat("Settings")].sort()).toEqual(groupByKind(rankItems(items, "Settings")).flatMap((g) => g.items).map((i) => i.id).sort());
    });
    it("a page of Settings leads by its own name, whatever else lists the word, but not before the command that ends with it", () => {
      const labs: PaletteItem[] = [
        { id: "command:lens", kind: "view", title: "Change it by pointing", keywords: ["labs"] }, { id: "command:keeps", kind: "view", title: "See what Mini keeps", keywords: ["labs"] },
        { id: "page:settings/labs", kind: "setting", title: "Settings · Advanced › Labs", keywords: ["experiments"] },
      ];
      const first = (rows: PaletteItem[], q: string) => pinCommandTitleMatch(groupByKind(rankItems(rows, q)), q).flatMap((g) => g.items)[0]?.id;
      expect(first(labs, "labs")).toBe("page:settings/labs");
      expect(first(labs, "Labs")).toBe("page:settings/labs");
      expect(first(labs, "keeps")).toBe("command:keeps");
      expect(first([...labs, { id: "command:openLabs", kind: "view", title: "Open labs" }], "labs")).toBe("command:openLabs");
    });
    it("does not pin on a short beginning", () => {
      const plain = groupByKind(rankItems(items, "set"));
      expect(pinCommandTitleMatch(plain, "set")).toBe(plain);
    });
    it("a command spelled out exactly still beats a page", () => {
      const withCmd = [...items, { id: "command:settings.open", kind: "view" as const, title: "Settings" }];
      expect(pinCommandTitleMatch(groupByKind(rankItems(withCmd, "Settings")), "Settings").flatMap((g) => g.items)[0]?.id).toBe("command:settings.open");
    });
  });

  it("an app's action leads when its whole title is typed, and only then", () => {
    const items: PaletteItem[] = [
      { id: "quicklink:trash", kind: "quicklink", title: "Open a file in the editor: “trash”", keywords: ["open", "trash"] },
      { id: "action:files.trash.open.v1", kind: "action", title: "Open Trash" },
      { id: "app:trash", kind: "app", title: "Trash" },
      { id: "action:notes.search.v1", kind: "action", title: "Search notes" },
      { id: "launch:dev.mini.notes/search", kind: "launch", title: "Search notes" },
    ];
    const first = (q: string) => pinCommandTitleMatch(groupByKind(rankItems(items, q)), q).flatMap((g) => g.items)[0]?.id;
    expect(first("open trash")).toBe("action:files.trash.open.v1");
    expect(first("open tras")).toBe("quicklink:trash");
    expect(first("trash")).toBe("app:trash");
    expect(first("search notes")).toBe("launch:dev.mini.notes/search");
  });
  it("an app is named in full by its title, or by its title after the word that opens it", () => {
    const app = it_("app:chores", "app", "Chores");
    for (const q of ["chores", "Open  Chores", "launch chores", "go to chores"]) expect(namedInFull(app, q), q).toBe(true);
    for (const q of ["", "open", "open chore", "open chores today", "find chores"]) expect(namedInFull(app, q), q).toBe(false);
    expect(namedInFull(it_("n", "note", "Chores"), "open chores")).toBe(false);
    expect(namedInFull(undefined, "chores")).toBe(false);
  });
});
