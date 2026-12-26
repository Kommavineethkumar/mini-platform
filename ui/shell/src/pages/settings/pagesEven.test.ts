// Settings pages line up: the pickers at the end of the rows share one width, a row is explained in one line, and Appearance keeps to
// about six rows a card.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const read = (f: string) => readFileSync(join(import.meta.dirname, f), "utf8");
const PAGES = readdirSync(import.meta.dirname).filter((f) => f.endsWith(".tsx"));

describe("settings pages", () => {
  it("give every picker in a row the same width", () => {
    // Model names with their provider need more room, and that card holds nothing else; Speaking rate shares its place with Preview.
    const own: Record<string, string[]> = { "Models.tsx": ["280"], "Voice.tsx": ["100"], "RunCosts.tsx": ["280"], "BackdropEditor.tsx": ["180"] };
    for (const f of PAGES) {
      const widths = [...read(f).matchAll(/<Select\b[^>]*?\bwidth=\{(\d+)\}/g)].map((m) => m[1] ?? "");
      expect(widths.filter((w) => w !== "220" && !own[f]?.includes(w)), f).toEqual([]);
    }
  });
  it("explain a row in one line, with the rest under its question mark", () => {
    const longer: string[] = [];
    for (const f of PAGES) for (const m of read(f).matchAll(/<Setting id="([\w-]+)"[^>]*?\bsub="([^"]+)"/g)) if ((m[2]?.length ?? 0) > 125) longer.push(`${f} ${m[1]}`);
    expect(longer).toEqual(["McpServers.tsx mcp-wag", "SlowMomentRow.tsx slow-moment"].filter((x) => longer.includes(x)));
  });
  it("Appearance starts with theme, accent, text size and a live example, and no card shows more than six rows", () => {
    const cards = read("Appearance.tsx").split("<SettingGroup").slice(1).map((c) => (c.split("</SettingGroup>")[0] ?? "").split("<MoreOptions")[0] ?? "");
    const rows = cards.map((c) => c.match(/<(?:Setting|LookSetting|MaterialSetting|ThemePackSetting)\b/g)?.length ?? 0);
    expect(Math.max(...rows)).toBeLessThanOrEqual(6);
    const at = ['id="theme"', 'id="accent"', 'id="text-size"', "<LookExample"].map((x) => cards[0]?.indexOf(x) ?? -1);
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});
