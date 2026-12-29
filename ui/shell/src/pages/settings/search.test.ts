import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LAB_WORDS } from "../../state/labWords";
import { sectionEntries } from "./nav";
import { listSettings, closeness, markRange, nearSettings, noSettingFor, ROW_IDS, SECTION_KEYWORDS, searchSettings, slips, stepIndex } from "./search";

const SECTIONS = [
  { value: "appearance", label: "Appearance", icon: "eye" },
  { value: "general", label: "General", icon: "gear" },
  { value: "voice", label: "Voice", icon: "mic" },
  { value: "models", label: "Models", icon: "cpu" },
  { value: "vault", label: "Vault", icon: "key" },
  { value: "privacy", label: "Privacy and data", icon: "lock" },
  { value: "page:dev.mini.notes/prefs", label: "Notes preferences", icon: "grid", keywords: ["Sync folder"] },
];

describe("searchSettings", () => {
  it("opens the experiment whose own name has the word, before one that only leads to it", () => {
    const [hit] = searchSettings([{ value: "labs", label: "Labs", icon: "zap" }], "template");
    expect(LAB_WORDS[hit?.row?.replace("lab-", "") ?? ""]?.[0]).toMatch(/template/i);
  });
  it("opens the setting itself, not a button or an experiment that shares its word", () => {
    const all = [...SECTIONS, { value: "relay", label: "Use Mini remotely", icon: "link" }, { value: "labs", label: "Labs", icon: "zap" }];
    expect(searchSettings(all, "remote access")[0]).toMatchObject({ value: "relay", row: "relay-status" });
    expect(searchSettings(all, "remote access button")[0]).toMatchObject({ value: "appearance", row: "topbar-relay" });
    expect(searchSettings(all, "pair")[0]).toMatchObject({ value: "relay", row: "relay-pair-link" });
    expect(searchSettings(all, "pair").map((h) => h.value)).toContain("labs");
  });
  it("finds what teammates see of this window by the name of the list it is about, as that is called now and as it was", () => {
    for (const w of ["here now", "who is here"]) expect(searchSettings(SECTIONS, w)[0], w).toMatchObject({ value: "privacy", row: "show-open-to-team" });
    expect(searchSettings(SECTIONS, "here now")[0].match).toBe("Here now");
  });
  it("finds what round 1 renamed by its old words, on the row it is now", () => {
    const all = [...SECTIONS, { value: "accounts", label: "Accounts and organisations", icon: "org" }, { value: "engine", label: "Browser engine", icon: "cpu" }, { value: "diagnostics", label: "Diagnostics", icon: "cpu" }];
    for (const old of ["Thread + Lens", "Tab Zero", "Classic layout", "To do layout"]) expect(searchSettings(all, old)[0], old).toMatchObject({ value: "appearance", row: "sidebar-layout" });
    expect(searchSettings(all, "lens").map((h) => h.value)).toContain("appearance");
    expect(searchSettings(all, "relay running")[0]).toMatchObject({ value: "appearance", row: "topbar-relay" });
    expect(searchSettings(all, "remote access button")[0]).toMatchObject({ value: "appearance", row: "topbar-relay" });
    expect(searchSettings(all, "account settings")[0]).toMatchObject({ value: "accounts", row: "account" });
    for (const w of ["join an organisation", "join an organisation"]) expect(searchSettings(all, w)[0], w).toMatchObject({ value: "accounts", row: "connect-portal" });
    expect(searchSettings(all, "connect a portal")[0]).toMatchObject({ value: "accounts", row: "connect-portal", match: "Join an organisation" });
    expect(searchSettings(all, "engine options")[0]).toMatchObject({ value: "engine", row: "engines-list" });
    expect(searchSettings(all, "how mini browses")[0]).toMatchObject({ value: "engine", row: "engines-list" });
    for (const w of ["Clear caches", "Open cache folder", "Show as table", "Measure disk", "Technical details", "Event loop lag"]) expect(searchSettings(all, w)[0], w).toMatchObject({ value: "diagnostics", row: "system-monitor" });
  });
  it("finds connecting an AI service by the key and the app it needs, and checking one", () => {
    for (const w of ["get a key", "LM Studio"]) expect(searchSettings(SECTIONS, w)[0], w).toMatchObject({ value: "models", row: "add-provider" });
    expect(searchSettings(SECTIONS, "check a service")[0]).toMatchObject({ value: "models", row: "providers" });
  });
  it("settings search finds the row by \"slow\", \"lag\" and \"record\"", () => {
    const all = [...SECTIONS, { value: "diagnostics", label: "Diagnostics", icon: "cpu" }];
    for (const w of ["slow", "lag", "record", "record a slow moment", "performance recording"]) expect(searchSettings(all, w)[0], w).toMatchObject({ value: "diagnostics", row: "slow-moment" });
  });
  it("finds sections by name", () => {
    expect(searchSettings(SECTIONS, "priv")[0]).toMatchObject({ value: "privacy", match: undefined });
  });
  it("finds sections by the settings they hold and says which matched", () => {
    expect(searchSettings(SECTIONS, "theme")[0]).toMatchObject({ value: "appearance", match: "Theme" });
    expect(searchSettings(SECTIONS, "api key")[0]).toMatchObject({ value: "models", match: "API key" });
    expect(searchSettings(SECTIONS, "recovery")[0]).toMatchObject({ value: "privacy", match: "Recovery key" });
    expect(searchSettings(SECTIONS, "quicklinks")[0]).toMatchObject({ value: "general", match: "Quicklinks" });
    expect(searchSettings(SECTIONS, "noise gate")[0]).toMatchObject({ value: "voice", match: "Noise gate" });
    expect(searchSettings(SECTIONS, "layout mode")[0]).toMatchObject({ value: "general" });
  });
  it("names the row to jump to when a setting matched, and none when only the section did", () => {
    expect(searchSettings(SECTIONS, "theme")[0]).toMatchObject({ row: "theme" });
    expect(searchSettings(SECTIONS, "dark mode")[0]).toMatchObject({ value: "appearance", row: "theme" });
    expect(searchSettings(SECTIONS, "accent color")[0]).toMatchObject({ value: "appearance", row: "accent" });
    expect(searchSettings(SECTIONS, "theme pack")[0]).toMatchObject({ value: "appearance", row: "theme-pack" });
    expect(searchSettings(SECTIONS, "icon pack")[0]).toMatchObject({ value: "appearance", row: "icon-pack" });
    expect(searchSettings(SECTIONS, "app icons")[0]).toMatchObject({ value: "appearance", row: "icon-pack" });
    expect(searchSettings(SECTIONS, "colour theme")[0]).toMatchObject({ value: "appearance", row: "theme-pack" });
    expect(searchSettings(SECTIONS, "density")[0]).toMatchObject({ value: "appearance", row: "density" });
    expect(searchSettings(SECTIONS, "reduce transparency")[0]).toMatchObject({ value: "appearance", row: "transparency" });
    expect(searchSettings(SECTIONS, "increase contrast")[0]).toMatchObject({ value: "appearance", row: "contrast" });
    expect(searchSettings(SECTIONS, "high contrast")[0]).toMatchObject({ value: "appearance", row: "contrast" });
    expect(searchSettings(SECTIONS, "bigger targets")[0]).toMatchObject({ value: "appearance", row: "targets" });
    expect(searchSettings(SECTIONS, "greyscale")[0]).toMatchObject({ value: "appearance", row: "color-filter" });
    expect(searchSettings(SECTIONS, "colour blindness")[0]).toMatchObject({ value: "appearance", row: "color-vision" });
    expect(searchSettings(SECTIONS, "auto rules")[0]).toMatchObject({ value: "appearance", row: "auto-rules" });
    expect(searchSettings(SECTIONS, "dark at night")[0]).toMatchObject({ value: "appearance", row: "auto-look" });
    expect(searchSettings(SECTIONS, "sundown")[0]).toMatchObject({ value: "appearance", row: "auto-look" });
    expect(searchSettings(SECTIONS, "start page")[0]).toMatchObject({ value: "general", row: "start-page" });
    expect(searchSettings(SECTIONS, "new tab start page")[0]).toMatchObject({ value: "general", row: "start-page" });
    expect(searchSettings(SECTIONS, "replay tour")[0]).toMatchObject({ value: "general", row: "welcome-tour" });
    expect(searchSettings(SECTIONS, "start in the strip")[0]).toMatchObject({ value: "general", row: "start-in-strip" });
    expect(searchSettings(SECTIONS, "launcher strip")[0]).toMatchObject({ value: "general", row: "start-in-strip" });
    expect(searchSettings(SECTIONS, "speaking rate")[0]).toMatchObject({ value: "voice", row: "voice-rate" });
    expect(searchSettings(SECTIONS, "data")[0]).toMatchObject({ value: "privacy", match: "Data" });
    expect(searchSettings(SECTIONS, "data")[0]?.row).toBeUndefined();
    expect(searchSettings(SECTIONS, "priv")[0]?.row).toBeUndefined();
  });
  it.each(["sidebar toggle style", "sidebar animation", "overlay sidebar", "instant sidebar"])("finds the sidebar motion row for %s", (query) => {
    expect(searchSettings(SECTIONS, query)[0]).toMatchObject({ value: "appearance", row: "sidebar-motion" });
  });
  it.each(["side panel", "right sidebar", "inspector", "tools panel", "panel position"])("finds the side panel row for %s", (query) => {
    expect(searchSettings(SECTIONS, query)[0]).toMatchObject({ value: "appearance", row: "side-panel" });
  });
  it("jumps to the global Trust ledger in Agent access", () => {
    const agent = [{ value: "agent", label: "Agent › Access", icon: "agent" }];
    expect(searchSettings(agent, "trust ledger")[0]).toMatchObject({ value: "agent", row: "trust", match: "What you've allowed" });
    for (const w of ["what you've allowed", "strike a yes", "remove a permission", "add a line", "blocks"]) expect(searchSettings(agent, w)[0], w).toMatchObject({ value: "agent", row: "trust" });
  });
  it("only names rows that exist: every ROW_IDS key is one of its section's keywords", () => {
    for (const [section, rows] of Object.entries(ROW_IDS)) for (const k of Object.keys(rows)) expect(SECTION_KEYWORDS[section].map((x) => x.toLowerCase()), `${section}: ${k}`).toContain(k);
  });
  it("jumps to the row in the sections that were converted last", () => {
    expect(searchSettings(SECTIONS, "recovery")[0]).toMatchObject({ value: "privacy", match: "Recovery key", row: "recovery-key" });
    expect(searchSettings(SECTIONS, "api key")[0]).toMatchObject({ value: "models", row: "add-provider" });
    expect(searchSettings(SECTIONS, "routing")[0]).toMatchObject({ value: "models", row: "routing" });
    for (const w of ["passwords", "password generator", "strong password"]) expect(searchSettings(SECTIONS, w)[0], w).toMatchObject({ value: "vault", row: "vault-items" });
  });
  it("goes to the apps in Notifications, not only to the page", () => {
    const here = [{ value: "notifications", label: "General › Notifications", icon: "bell" }];
    expect(searchSettings(here, "notifications from each app")[0]).toMatchObject({ value: "notifications", row: "notification-apps" });
  });
  it("still finds Add an assistant by the words it had before", () => {
    for (const w of ["add an assistant", "register agent", "register agent provider"]) expect(searchSettings(SECTIONS, w)[0], w).toMatchObject({ value: "models", row: "add-acp" });
  });
  it("finds Find by key in Shortcuts", () => {
    const keys = [{ value: "shortcuts", label: "General › Shortcuts", icon: "gear" }];
    for (const w of ["find by key", "what a key does"]) expect(searchSettings(keys, w)[0], w).toMatchObject({ value: "shortcuts", row: "find-action" });
  });
  it("finds the Add server row from Slack and Figma", () => {
    const tools = [{ value: "mcp-servers", label: "Tools for the agent", icon: "server" }];
    for (const w of ["slack", "figma", "connect slack", "connect figma"]) expect(searchSettings(tools, w)[0], w).toMatchObject({ value: "mcp-servers", row: "add-server" });
  });
  it("jumps to the site engine rules and the engine rows (ENG-07, ENG-08)", () => {
    const engine = [{ value: "engine", label: "Browser engine", icon: "globe" }];
    expect(searchSettings(engine, "engine per site")[0]).toMatchObject({ value: "engine", row: "engine-sites" });
    expect(searchSettings(engine, "site engine rules")[0]).toMatchObject({ value: "engine", row: "engine-sites" });
    expect(searchSettings(engine, "engine too old")[0]).toMatchObject({ value: "engine", row: "engines-list" });
  });
  it("finds Clipboard history in Privacy and data (SRC-10)", () => {
    expect(searchSettings(SECTIONS, "keep clipboard history")[0]).toMatchObject({ value: "privacy", row: "clipboard-keep" });
    expect(searchSettings(SECTIONS, "clear clipboard history")[0]).toMatchObject({ value: "privacy", row: "clipboard-clear" });
  });
  it("searches app pages by their own keywords", () => {
    expect(searchSettings(SECTIONS, "sync")[0]).toMatchObject({ value: "page:dev.mini.notes/prefs", match: "Sync folder" });
  });
  it("returns nothing for empty or unmatched text", () => {
    expect(searchSettings(SECTIONS, " ")).toEqual([]);
    expect(searchSettings(SECTIONS, "qqqzzz")).toEqual([]);
  });
});

describe("every setting of a page that the words name", () => {
  const all = sectionEntries({ cairn: false }).map((e) => ({ value: e.section, label: e.path, icon: e.icon }));
  const rows = (q: string, value: string) => listSettings(all, q).filter((h) => h.value === value).map((h) => h.row);
  it("stands under the page's best one, three at most", () => {
    expect(rows("backup", "privacy")).toEqual(["backup-make", "backup-restore", "backup-auto"]);
    expect(rows("lock", "privacy")).toEqual(["lock", "lock-now", "lock-idle"]);
    for (const q of ["sidebar", "delete", "lock", "a", "tab"]) for (const s of all) expect(rows(q, s.value).length, `${q} in ${s.value}`).toBeLessThanOrEqual(3);
  });
  it("keeps the order of the pages, and starts each with what searchSettings finds", () => {
    for (const q of ["backup", "sidebar", "sound", "delete", "zoom"]) {
      const firsts = listSettings(all, q).filter((h, i, list) => list.findIndex((x) => x.value === h.value) === i);
      expect(firsts, q).toEqual(searchSettings(all, q));
    }
  });
  it("lists no row twice, no second experiment, and nothing that is only on its page at times", () => {
    for (const q of ["lock", "sign out", "sidebar", "history", "clipboard", "relay", "color"]) {
      const hits = listSettings(all, q), ids = hits.map((h) => `${h.value}/${h.row}`);
      expect(new Set(ids).size, q).toBe(ids.length);
      expect(hits.filter((h) => h.value === "labs").length, q).toBeLessThanOrEqual(1);
    }
    expect(rows("sign out", "accounts")).toEqual(["account-leave"]); // Sign out everywhere else is there only while signed in
  });
  it("needs every word typed", () => {
    expect(rows("restore backup", "privacy")).toEqual(["backup-restore"]);
  });
});

describe("words people try first", () => {
  const all = sectionEntries({ cairn: false }).map((e) => ({ value: e.section, label: e.path, icon: e.icon }));
  it("open the setting they mean", () => {
    const want: [string, string, string][] = [["zoom", "appearance", "text-size"], ["cookies", "privacy", "delete-history-kinds"], ["export", "privacy", "export-data"], ["import", "general", "bring-in"], ["reset", "general", "changed-settings"], ["factory reset", "general", "changed-settings"], ["sign out", "accounts", "account-leave"],
      ["start", "general", "start-page"], ["color", "appearance", "accent"], ["colour", "appearance", "accent"], ["animation", "appearance", "motion"], ["blur", "appearance", "transparency"], ["autostart", "general", "login-start"],
      ["quit", "general", "background"], ["close window", "general", "background"], ["badge", "notifications", "inbox-waiting"], ["feedback", "about", "about-version"], ["help", "general", "welcome-tour"]];
    for (const [q, value, row] of want) expect(searchSettings(all, q)[0], q).toMatchObject({ value, row });
    expect(searchSettings(all, "import").slice(0, 2).map((h) => h.row)).toContain("backup-restore");
  });
  it("say kindly where to look when Mini has no such setting", () => {
    expect(noSettingFor(all, "Proxy")).toEqual({ say: "Mini has no setting for this. Your computer's own settings have it.", hits: [] });
    expect(noSettingFor(all, "download")?.say).toContain("Downloads folder");
    expect(noSettingFor(all, "time zone")).toMatchObject({ say: expect.stringContaining("your computer's time zone"), hits: [{ value: "labs", row: "lab-secondclock" }] });
  });
});

// Every section's rows are indexed: each literal row id in a section's files is reachable from search, and every id search names
// exists in those files. Rows whose ids are built from data (`release-${key}`) are listed by hand.
const FILES: Record<string, string[]> = {
  appearance: ["Appearance", "AccessibilityPreview", "../../frame/AutoLookSettings", "AppLooks", "LiquidGlass", "ThemePacks"], general: ["General", "WhereYouAre", "ChangedSettings", "ProfileRows", "SettingsFileRows", "Background", "PalettePins", "YourLauncher", "LinkApps", "TipsSoFar"], shortcuts: ["Shortcuts", "Gestures"], notifications: ["Notifications", "DoNotDisturb", "NotificationApps", "InboxBell", "InboxApps", "AgentSound"], voice: ["Voice"], tabs: ["Tabs"], menubar: ["MenuBar", "../../frame/MenubarCustomize"], lasso: ["Lasso"], handoff: ["Handoff"], relay: ["../relay/index", "../relay/Pairing", "../relay/PersistentLink", "../relay/FollowHostApps", "../relay/Devices"],
  workspaces: ["Workspaces"], engine: ["engine"], diagnostics: ["Diagnostics", "DiagnosticsSummary", "SlowMomentRow", "LogActions"], running: ["Running"], about: ["About", "AboutData"], agent: ["AgentAccess", "AgentApps", "TrustLedger"],
  models: ["Models", "RunCosts", "AgentHarness"], agents: ["Agents", "PlatformTools"], "mcp-servers": ["McpServers", "AgentIds"], vault: ["Vault"], accounts: ["Accounts"], developer: ["Developer"],
  privacy: ["Privacy", "PrivacyLock", "PrivacyWidgets", "PrivacyBackup", "KeptCopies", "PrivacyJournal", "PrivacyReceipt", "PrivacyTape", "PrivacyGlance", "PrivacyClipboard", "PrivacyRecall", "PrivacyTeam", "PrivacyTouch"],
};
const BUILT: Record<string, string[]> = {
  agent: ["trust"], // Only the global TrustLedger sets this id; trustLedgerForApp.ui.test.ts checks both variants.
  models: ["routing-chat", "routing-agent", "routing-code", "routing-private"],
  privacy: ["release-cli", "release-mcp", "release-integration", "retention-transcripts", "retention-audit", "retention-history"],
  accounts: ["account", "account-status", "account-password", "account-sessions", "account-leave", "org-sharing", "org-decides"],
};
describe("the row index matches the section files", () => {
  const read = (names: string[]) => names.map((n) => readFileSync(join(import.meta.dirname, `${n}.tsx`), "utf8")).join("\n");
  for (const [section, names] of Object.entries(FILES)) {
    const src = read(names);
    const ids = new Set([...src.matchAll(/(?:<Setting|<SettingGroup|data-setting=)[^>]*?\bid="([^"]+)"/g)].map((m) => m[1]).concat([...src.matchAll(/data-setting="([^"]+)"/g)].map((m) => m[1]), BUILT[section] ?? []));
    it(`${section}: every row search names exists`, () => {
      for (const [k, id] of Object.entries(ROW_IDS[section] ?? {})) expect(ids.has(id), `${section} › "${k}" → ${id}`).toBe(true);
    });
    it(`${section}: every Setting row can be found by search`, () => {
      const named = new Set(Object.values(ROW_IDS[section] ?? {}));
      const rows = [...src.matchAll(/<Setting\b[^>]*?\bid="([^"]+)"/g)].map((m) => m[1]);
      const missing = rows.filter((id) => !named.has(id) && !(ROW_ALIASES[section] ?? []).includes(id));
      expect(missing, `${section}: rows with no search keyword`).toEqual([]);
    });
  }
});
// Rows a person reaches through their section's other rows (a toggle's pair, a repeated row), not by a keyword of their own.
const ROW_ALIASES: Record<string, string[]> = {
  privacy: ["backup-undo"], // shown under Restore only while a restore can be undone; "undo a restore" finds Restore
  general: ["settings-undo", "profile-undo"], // shown under Bring settings back only while that can be undone; "undo settings file" finds the row above it
  voice: ["voice-install", "voice-wake", "voice-after"],
  // The Liquid Glass rows exist only once Liquid Glass is picked, so their words lead to the Look row that picks it.
  appearance: ["glass-wallpaper", "glass-style", "glass-clarity", "glass-fog", "glass-contrast", "glass-tint", "glass-tint-strength", "glass-motion", "glass-reflection", "glass-rim", "glass-sheen", "glass-bloom", "glass-angle", "glass-follow"],
  engine: [],
  // Stands in for the whole group where Agent is not installed.
  models: ["agent-harness-missing"],
  relay: ["relay-pair-joined"], // there for a minute after a device pairs; "pair" finds the card it is in
  diagnostics: [],
  agents: [],
  about: [],
  // The Hyper rows exist only with the Hyper key lab on; the lab's own row (hyper-lab) stands in for them while it is off.
  shortcuts: ["hyper-lab"],
};

describe("stepIndex", () => {
  it("wraps and starts at the ends", () => {
    expect(stepIndex(-1, 3, 1)).toBe(0);
    expect(stepIndex(-1, 3, -1)).toBe(2);
    expect(stepIndex(2, 3, 1)).toBe(0);
    expect(stepIndex(0, 3, -1)).toBe(2);
    expect(stepIndex(0, 0, 1)).toBe(-1);
  });
});

describe("the Tidy line setting", () => {
  const all = [...SECTIONS, { value: "tabs", label: "Tabs", icon: "tabs" }];
  it("is found by the words a person would try, on its own row in Tabs", () => {
    for (const q of ["offer to tidy untouched tabs", "tidy offer", "untouched tabs", "untouched"]) {
      expect(searchSettings(all, q)[0], q).toMatchObject({ value: "tabs", row: "tab-tidy-offer" });
    }
  });
  it("leaves 'tidy inactive tabs' on the automatic tidy row", () => {
    expect(searchSettings(all, "tidy inactive tabs automatically")[0]).toMatchObject({ value: "tabs", row: "tab-tidy-auto" });
  });
});

describe("the tips switch covers the first-week steps", () => {
  it("finds the list of tips that have shown", () => {
    for (const q of ["tips so far", "past tips"]) expect(searchSettings([...SECTIONS], q)[0], q).toMatchObject({ value: "general", row: "tips-so-far" });
    expect(searchSettings([...SECTIONS], "show tips")[0]).toMatchObject({ value: "general", row: "tips" });
  });
  it("is found by the words for the command bar's suggestions", () => {
    const all = [...SECTIONS];
    for (const q of ["first week", "suggested steps", "command bar suggestions"]) {
      expect(searchSettings(all, q)[0], q).toMatchObject({ value: "general", row: "tips" });
    }
  });
});

describe("close matches", () => {
  const all = sectionEntries({ cairn: false }).map((e) => ({ value: e.section as string, label: e.path, icon: e.icon }));
  it("counts typing slips: a letter missing, added, changed or swapped with the next", () => {
    expect(["passwrd", "passsword", "paszword", "passwrod"].map((w) => slips(w, "password"))).toEqual([1, 1, 1, 1]);
    expect(slips("", "abc")).toBe(3);
    expect(closeness("voice", "voice")).toBe(1);
    expect(closeness("notif", "notifications")).toBeGreaterThan(closeness("micorphone", "microphone"));
    expect(closeness("cat", "car")).toBe(0); // a short word has to be typed right
    expect(closeness("bluetooth", "slate")).toBe(0);
  });
  it("offers the setting that was meant", () => {
    for (const [q, value, row] of [["passwrod", "accounts", "account-password"], ["micorphone", "voice", "voice-input"], ["wallpapper", "appearance", "theme-pack"], ["speek replies", "voice", "voice-speak"]] as const) {
      expect(searchSettings(all, q), q).toEqual([]);
      const first = nearSettings(all, q)[0];
      expect([first?.value, first?.row], q).toEqual([value, row]);
    }
  });
  it("offers a few at most, each row once, and nothing for words close to no setting", () => {
    const near = nearSettings(all, "change the wallpaper color");
    expect(near.length).toBeLessThanOrEqual(4);
    expect(new Set(near.map((h) => `${h.value} ${h.row}`)).size).toBe(near.length);
    for (const q of ["qqqzzz", "bluetooth", "the", "", "?!"]) expect(nearSettings(all, q), q).toEqual([]);
  });
  it("puts everyday settings before labs that are as close", () => {
    const near = nearSettings(all, "passwrod").map((h) => h.value);
    expect(near.slice(0, 3)).not.toContain("labs");
  });
  it("finds everyday words for settings that go by another name", () => {
    for (const [q, value, row] of [["dark theme", "appearance", "theme"], ["night mode", "appearance", "theme"], ["bigger text", "appearance", "text-size"], ["startup", "general", "login-start"], ["voice speed", "voice", "voice-rate"], ["log out", "accounts", "account-leave"], ["cookies", "privacy", "delete-history-kinds"], ["mute notifications", "notifications", "dnd"], ["turn off notifications", "notifications", "show-notifications"]] as const) {
      expect(searchSettings(all, q)[0], q).toMatchObject({ value, row });
    }
  });
});

describe("what a result shows", () => {
  it("marks the letters typed, at the start of a word when there is one", () => {
    expect(markRange("Reopen windows and tabs", "tab")).toEqual([19, 22]);
    expect(markRange("Tab layout", "TAB ")).toEqual([0, 3]);
    expect(markRange("Tablet stab", "tab")).toEqual([0, 3]);
    expect(markRange("Theme", "tmh")).toBeNull();
    expect(markRange("Theme", " ")).toBeNull();
  });
  it("names a layout by the name it has now when an old name found it", () => {
    expect(searchSettings([{ value: "appearance", label: "Look", icon: "eye" }], "Tab Zero")[0]).toMatchObject({ match: "To do layout", row: "sidebar-layout" });
  });
});
