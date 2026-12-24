// Every "Settings › …" a person reads leads somewhere. The words are read from the shell, the kit, the apps and the host and
// held against the Settings nav itself (nav.ts), so a tab that moves or is renamed cannot leave a message pointing at its old
// place. Comments, tests and the computer's own settings ("System Settings › Sound") are left out.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SETTINGS_NAV } from "./nav";

const REPO = resolve(__dirname, "../../../../..");
const SKIP = new Set(["node_modules", "dist", "target", "test", "tests"]);

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) filesUnder(path, out);
    else if ((/\.(tsx?|rs)$/.test(name) && !/\.test\./.test(name)) || name === "manifest.json") out.push(path);
  }
  return out;
}

/** Side-list names, and each tab by its name with the item it is under. */
const ITEMS = SETTINGS_NAV.map((i) => i.label);
const TABS = SETTINGS_NAV.flatMap((i) => i.tabs.filter((t) => t.label !== i.label && !ITEMS.includes(t.label)).map((t) => ({ tab: t.label, path: `Settings › ${i.label} › ${t.label}` })));

const starts = (text: string, name: string) => text.startsWith(name) && !/^[A-Za-z]/.test(text.slice(name.length));

/** What is wrong with a line that names a place in Settings, or undefined. The line is code: a comment line says nothing to a person. */
export function strayPath(line: string): string | undefined {
  if (/^\s*(\/\/|\*|\/\*|\{\/\*|import )/.test(line)) return undefined;
  const said = line.replace(/(^|\s)\/\/ .*$/, "");
  for (const m of said.matchAll(/(?<!System |Windows |[A-Za-z])Settings(?:\u00a0| )?(?:›|>|→|, (?:then |under |in )?)(?:\u00a0| )?(?=[A-Z])/g)) {
    const rest = said.slice(m.index + m[0].length);
    const arrow = /[›>→]/.test(m[0]);
    if (/^(System|Privacy & [Ss]ecurity|Notifications)\b/.test(rest) && arrow) continue; // the computer's own settings
    const tab = TABS.find((t) => starts(rest, t.tab));
    if (tab) return `"Settings › ${tab.tab}" is ${tab.path}`;
    if (arrow && !ITEMS.some((i) => starts(rest, i))) return `there is no "${rest.slice(0, 24)}" in Settings`;
  }
  return undefined;
}

describe("places in Settings, as messages name them", () => {
  it("knows a stale place from a right one", () => {
    expect(strayPath('say("Turn it on in Settings › Labs.")')).toBe('"Settings › Labs" is Settings › Advanced › Labs');
    expect(strayPath('say("Add one in Settings, under Models.")')).toContain("Settings › Agent › Models");
    expect(strayPath('say("Allow it in Settings › Apps.")')).toContain("there is no");
    expect(strayPath('say("Turn it on in Settings › Advanced › Labs.")')).toBeUndefined();
    expect(strayPath('say("Allow it in System Settings › Sound.")')).toBeUndefined();
    expect(strayPath("// Settings › Labs")).toBeUndefined();
  });

  it("names every place as the Settings page does", () => {
    const wrong = ["ui/shell/src", "ui/kit/src", "apps", "crates", "sdk"].flatMap((dir) => filesUnder(join(REPO, dir))).flatMap((file) => {
      const text = readFileSync(file, "utf8");
      if (!text.includes("Settings")) return [];
      return text.split("\n").flatMap((line, i) => { const why = strayPath(line); return why ? [`${relative(REPO, file)}:${i + 1} ${why}`] : []; });
    });
    expect(wrong).toEqual([]);
  });
});
