// @vitest-environment happy-dom
// How long one key takes to rank over the rows of the running app, and one that finds nothing and looks for a slip.
import { expect, it, vi } from "vitest";
import { rankItems } from "../state/rank";
import { realRows } from "./realRows.fixture";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], iconUrl: () => "" } };
});

it("ranks the real rows well inside a frame", () => {
  const rows = realRows();
  const run = (words: readonly string[], rounds: number): number => {
    const keys = words.flatMap((w) => [...w].map((_, i) => w.slice(0, i + 1)));
    for (const k of keys) rankItems(rows, k);
    const t = performance.now();
    for (let r = 0; r < rounds; r++) for (const k of keys) rankItems(rows, k);
    return (performance.now() - t) / (rounds * keys.length);
  };
  const typed = run(["terminal", "settings", "new note", "delete note", "organisation", "calendar", "command line", "budget"], 15);
  const slip = run(["calender", "setings", "broswer", "terminl", "xqzt vvv"], 10);
  console.log(JSON.stringify({ bench: "shell.launcher_real_rows", items: rows.length, msPerKey: +typed.toFixed(3), msPerSlipKey: +slip.toFixed(3) }));
  expect(typed).toBeLessThan(16);
  expect(slip).toBeLessThan(16);
});
