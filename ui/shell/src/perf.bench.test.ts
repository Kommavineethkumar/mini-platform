import { describe, expect, it } from "vitest";
import { groupByKind, pinCommandTitleMatch, rankItems, type PaletteItem, type PaletteKind } from "./state/rank";

const KINDS: PaletteKind[] = [
  "action", "app", "view", "setting", "clipboard", "tiling", "sysapp", "system",
  "tab", "bookmark", "history", "chat", "note", "file", "task", "recipe",
];

function makeItems(n: number): PaletteItem[] {
  const out: PaletteItem[] = [];
  for (let i = 0; i < n; i++) {
    const kind = KINDS[i % KINDS.length]!;
    out.push({
      id: `${kind === "system" ? "command" : kind}:item_${i}`,
      kind,
      title: `Café Résumé Action ${i} Open Settings Window Layout ${kind}`,
      sub: `app.module_${i % 25}.command.execute_${i}`,
      keywords: [`kw${i}`, `theme`, `toggle`, `layout`, `workspace_${i % 10}`, `Über`],
    });
  }
  return out;
}

describe("shell perf regression guard", () => {
  it("benchmarks Command Palette rankItems + groupByKind + pinCommandTitleMatch", () => {
    const items = makeItems(600);
    const queries = [
      "", "s", "se", "set", "sett", "setti", "settin", "setting", "settings",
      "toggle theme", "layout 42", "cafe resume", "window", "open", "workspace",
      "action 1", "action 12", "action 123", "module_5", "uber",
    ];
    // Warmup
    for (const q of queries.slice(0, 5)) {
      const r = rankItems(items, q, "all", 6);
      pinCommandTitleMatch(groupByKind(r), q);
    }

    const rounds = 15;
    const t0 = performance.now();
    let totalMatches = 0;
    for (let r = 0; r < rounds; r++) {
      for (const q of queries) {
        const ranked = rankItems(items, q, "all", 6);
        const groups = pinCommandTitleMatch(groupByKind(ranked), q);
        totalMatches += groups.reduce((acc, g) => acc + g.items.length, 0);
      }
    }
    const elapsedMs = performance.now() - t0;
    const keystrokes = rounds * queries.length;
    console.log(JSON.stringify({
      bench: "shell.palette_rank",
      items: items.length,
      keystrokes,
      totalMs: +elapsedMs.toFixed(2),
      msPerKeystroke: +(elapsedMs / keystrokes).toFixed(3),
      totalMatches,
    }));
    expect(totalMatches).toBeGreaterThan(0);
  });
});
