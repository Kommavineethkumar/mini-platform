// The name a search result shows for a row is the name the row has on its page.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sectionEntries } from "./nav";
import { hitName, ROW_NAMES } from "./rowNames";
import { listSettings, noSettingFor, ROW_IDS, searchSettings } from "./search";

const all = sectionEntries({ cairn: false }).map((e) => ({ value: e.section as string, label: e.path, icon: e.icon }));

/** Rows whose page title only makes sense under its card's heading, so the result says it in full. */
const SAID_IN_FULL = new Set(["connect-claude-code-http", "connect-mcp-http", "connected-agents", "shortcuts-list", "glance-audience", "agent-ids-live", "menubar-key", "detected-rescan"]);

describe("the names rows are shown by", () => {
  it("shows a row that has no name here by the word that found it", () => {
    expect(hitName({ row: "a-new-row", match: "Its word" })).toBe("Its word");
  });
  it("uses the title on the page", () => {
    const here = import.meta.dirname;
    const read = (dir: string) => readdirSync(join(here, dir)).filter((f) => f.endsWith(".tsx")).map((f) => readFileSync(join(here, dir, f), "utf8")).join("\n");
    const src = `${read(".")}\n${read("../relay")}`;
    const titles = new Map<string, Set<string>>();
    for (const [, id = "", title = ""] of src.matchAll(/<Setting(?:Group)?\s+id="([^"]+)"\s+title="([^"]+)"/g)) titles.set(id, (titles.get(id) ?? new Set()).add(title));
    expect(titles.size).toBeGreaterThan(100);
    const old = [...titles].flatMap(([id, on]) => (ROW_NAMES[id] && !SAID_IN_FULL.has(id) && !on.has(ROW_NAMES[id]) ? [`"${id}": "${[...on].join(" or ")}"`] : []));
    // One rename does not stop anybody's work: search then shows the name it had. A dozen of them do.
    if (old.length > 12) expect(old, "Rows renamed on their page: put these names in rowNames.ts").toEqual([]);
  });
  it("shows the row's name and not the word that found it", () => {
    expect(hitName({ row: "theme", match: "Dark" })).toBe("Theme");
    expect(hitName({ row: "lab-pair", match: "Pair" }, () => "Drag two apps together")).toBe("Drag two apps together");
    expect(hitName({ match: "Sync folder" })).toBe("Sync folder");
    expect(hitName({})).toBeUndefined();
  });
});

describe("a setting is found by the name on its row", () => {
  // Names that are also a page's own, or stand on two pages: the page, or the other row, may come first.
  const SHARED = new Set(["Look", "Menu bar", "Shortcuts", "Voice", "Host", "Engine", "Device access"]);
  it("opens that row, for every row of every page", () => {
    const lost = Object.entries(ROW_IDS).flatMap(([section, rows]) => (section === "labs" ? [] : [...new Set(Object.values(rows))].flatMap((row) => {
      const name = ROW_NAMES[row];
      if (!name || SHARED.has(name) || row === "backup-kept") return []; // that row is there only while something is kept
      const same = (h: { row?: string }) => !!h.row && ROW_NAMES[h.row] === name;
      // Its own page alone: a search through all of them for each of some three hundred names takes seconds.
      const page = all.filter((e) => e.value === section);
      return page.length && !listSettings(page, name).some(same) ? [`${section} › ${name}`] : [];
    })));
    expect(lost).toEqual([]);
  });
  it.each(["Make a backup", "Restore from a backup", "restore backup", "Lock when the computer sleeps", "Sleep idle tabs after", "What it may do on its own"])("%s", (q) => {
    const words = q.toLowerCase().split(" ");
    const name = hitName(listSettings(all, q)[0] ?? {})?.toLowerCase() ?? "";
    expect(words.every((w) => name.includes(w)), name).toBe(true);
  });
});

describe("words a person would try first", () => {
  it.each([
    ["dark", "appearance", "Theme"], ["font", "appearance", "Font"], ["font size", "appearance", "Text size"], ["wallpaper", "appearance", "Theme pack"],
    ["password", "accounts", "Password"], ["sound", "notifications", "Play a sound when an agent finishes"], ["phone", "relay", "Remote access"],
    ["api key", "models", "Connect an AI service"], ["delete history", "privacy", "Delete browsing data"], ["startup", "general", "Start Mini at login"], ["homepage", "general", "Start page"],
    ["backup", "privacy", "Make a backup"], ["notifications off", "notifications", "Show notifications on this computer"], ["update", "about", "Updates"], ["mouse", "shortcuts", "Gestures"],
    ["date format", "general", "Date format"], ["24 hour", "general", "24-hour clock"], ["week starts", "general", "Week starts on"],
    ["shortcuts", "shortcuts", undefined], ["privacy", "privacy", undefined], ["history", "privacy", undefined],
  ] as const)("%s opens %s", (q, section, name) => {
    const [first] = searchSettings(all, q);
    expect([first?.value, first && hitName(first)]).toEqual([section, name]);
  });
  it.each(["language", "printer", "Bluetooth"])("says that Mini has no setting for %s, and offers no experiment instead", (q) => {
    expect(noSettingFor(all, q)).toMatchObject({ say: expect.stringMatching(/^Mini has no /), hits: [] });
  });
  it.each([
    ["default browser", "cannot be your computer's default browser", ["Default engine for new tabs"]], ["search engine", "Browser's own settings", []], ["pdf", "Browser's own settings", []],
    ["incognito", "New private tab", []], ["ad blocker", "no ad blocker", [undefined]], ["camera", "no camera setting", []],
    ["scroll", "no scroll setting", ["Gestures"]], ["cursor", "your computer's own settings", ["Cursor"]], ["spell check", "no spell check setting", [undefined]], ["print", "choose Print in Browser's menu", []],
    ["full screen", "The window's own button", ["Sidebar"]],
  ] as const)("answers %s in a line, with only what comes closest", (q, say, rows) => {
    const found = noSettingFor(all, q);
    expect(found?.say).toContain(say);
    expect(found?.hits.map((h) => hitName(h))).toEqual(rows);
    for (const h of found?.hits ?? []) expect(Object.values(ROW_IDS[h.value] ?? {}), h.row).toContain(h.row);
  });
  it.each(["microphone", "mic"])("%s opens the microphone to record from", (q) => {
    expect(searchSettings(all, q)[0]).toMatchObject({ value: "voice", row: "voice-input" });
  });
  it("offers what comes closest to battery and sync", () => {
    expect(noSettingFor(all, "battery")?.hits.map((h) => hitName(h))).toEqual(["Sleep idle tabs after"]);
    expect(noSettingFor(all, "sync")?.hits.map((h) => hitName(h))).toEqual(["Make a backup", "Remote access"]);
  });
  it("lets an app that has the setting answer, and leaves other words alone", () => {
    expect(noSettingFor([...all, { value: "page:dev.mini.notes/prefs", label: "Notes preferences", icon: "grid", keywords: ["Sync folder"] }], "sync")).toBeUndefined();
    expect(noSettingFor(all, "theme")).toBeUndefined();
    expect(noSettingFor(all, "")).toBeUndefined();
  });
});
