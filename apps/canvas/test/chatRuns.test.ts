// Chat reads as a conversation: one person's quick messages share one name and time, and a message from another day says
// its day. The panels that cover a narrow board sit over the board's floating notes, so their close button can be reached.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chatTime, continuesRun } from "../src/ChatPanel";

type Item = Parameters<typeof continuesRun>[1];
const noon = new Date(2026, 5, 10, 12, 0).getTime(), MIN = 60_000;
const said = (from: string, at: number, more: object = {}) => ({ clientId: `${from}${at}`, seq: 1, from, at, body: "Hello", ...more }) as unknown as Item;

describe("a run of chat messages", () => {
  it("carries on while the same person writes within five minutes", () => {
    expect(continuesRun(said("u:asha", noon), said("u:asha", noon + 2 * MIN))).toBe(true);
    expect(continuesRun(said("u:asha", noon), said("u:asha", noon + 6 * MIN))).toBe(false);
    expect(continuesRun(said("u:asha", noon), said("u:ben", noon + MIN))).toBe(false);
    expect(continuesRun(undefined, said("u:asha", noon))).toBe(false);
  });
  it("keeps the head of a message that is still waiting, or follows the portal's own line", () => {
    expect(continuesRun(said("u:asha", noon), said("u:asha", noon + MIN, { pending: true }))).toBe(false);
    expect(continuesRun(said("u:asha", noon, { notice: { kind: "undelivered" } }), said("u:asha", noon + MIN))).toBe(false);
  });
  it("says the day of a message from another day", () => {
    expect(chatTime(noon, noon + 60 * MIN)).toBe(new Date(noon).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    expect(chatTime(noon, noon + 24 * 60 * MIN)).toContain(new Date(noon).toLocaleDateString([], { month: "short", day: "numeric" }));
  });
});

describe("panels over a narrow board", () => {
  const read = (f: string) => readFileSync(join(__dirname, "..", "src", f), "utf8");
  const layer = (css: string, rule: RegExp) => Number(/z-index: (\d+)/.exec(rule.exec(css)?.[0] ?? "")?.[1]);
  it("sit above the timer, vote and focus notes, and so does board history", () => {
    const css = read("styles.css");
    const notes = Math.max(...["timer", "vote", "focus"].map((n) => layer(css, new RegExp(`\\.canvas-app \\.${n}-pill \\{ position: absolute;[^}]*\\}`))));
    expect(layer(css, /\.canvas-app \.chat \{ position: absolute; inset: 0;[^}]*\}/)).toBeGreaterThan(notes);
    expect(layer(css, /\.canvas-app \.chat\.feedback \{ position: absolute;[^}]*\}/)).toBeGreaterThan(notes);
    expect(layer(read("history.css"), /\.canvas-history \{[^}]*\}/)).toBeGreaterThan(notes);
  });
});
