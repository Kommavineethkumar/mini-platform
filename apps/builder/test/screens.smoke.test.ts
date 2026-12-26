// @vitest-environment happy-dom
// Every ready-made app with a screen of each kind its data can make, added by hand (core/screensEdit.ts), run as the smoke run runs
// it: with its examples, then with nothing kept. And with its own screens in another order, without the first.
import { describe, expect, it } from "vitest";
import { FRESH_SEED } from "../src/core/app/smoke";
import { deriveCaps } from "../src/core/app/permissions";
import { composeApp } from "../src/core/ready/compose";
import { ownApp } from "../src/core/ready/own";
import { SPECS } from "../src/core/ready/specs";
import { applyScreens, canShow, datesOf, firstShows, KINDS, numbersOf, picksOf, wordsOfField } from "../src/core/screensEdit";
import { readScreens, type Screen, type Shows } from "../src/core/screensRead";
import { runApp } from "./smokeRun";

const own = ownApp({ name: "Members", one: "member", fields: [{ label: "Name", type: "text" }, { label: "Level", type: "choice", options: ["Gold", "It's `new`"] }, { label: "Seen", type: "datetime" }, { label: "Fee", type: "number" }, { label: "Paid", type: "yesno" }] });

function withAll(html: string, only?: number): { html: string; shows: Shows[] } {
  const now = readScreens(html);
  if (!now) throw new Error("not read");
  const t = now.tables[0] as (typeof now.tables)[number];
  const any = now.tables.flatMap((x) => KINDS.filter((k) => canShow(k.kind, x)).map((k) => firstShows(k.kind, x)));
  const pick = now.tables.flatMap((x) => picksOf(x).slice(0, 1).map((f): Shows => ({ kind: "list", table: x.name, by: f.id, only: wordsOfField(f).slice(0, 2) })));
  const near = now.tables.flatMap((x) => datesOf(x).slice(0, 1).map((f): Shows => ({ kind: "list", table: x.name, date: f.id, days: 14 })));
  const sums = now.tables.flatMap((x) => (canShow("summary", x) ? numbersOf(x).slice(0, 1).map((f): Shows => ({ ...firstShows("summary", x), sum: f.id })) : []));
  const all = [...any.filter((s) => s.table === t.name), ...pick, ...sums, ...near, ...any.filter((s) => s.table !== t.name)].slice(0, Math.min(8, 12 - (only ?? now.screens.length)));
  const got = applyScreens(html, [...all.map((shows, i): Screen => ({ id: `new-${i}`, name: `${KINDS.find((k) => k.kind === shows.kind)?.name} ${i}`, shows })), ...now.screens.slice(only === undefined ? 0 : now.screens.length - only)]);
  if ("problem" in got) throw new Error(got.problem);
  return { html: got.html, shows: all };
}

describe.each([...SPECS, own].map((s) => [s.id, s] as const))("%s with a screen of every kind", (_id, spec) => {
  const plain = composeApp(spec).html;
  it("starts with its examples, and nothing breaks when everything is pressed", { timeout: 180_000 }, async () => {
    const { html, shows } = withAll(plain);
    expect(shows.length).toBeGreaterThan(0);
    const pass = await runApp(html, {});
    expect(pass.syntax).toBeUndefined();
    expect(pass.errors).toEqual([]);
    expect(pass.launch).toEqual({ reminders: 0, widget: false });
    // A screen never lets an app do more than it could.
    expect(deriveCaps(html, [], []).caps).toEqual(deriveCaps(plain, [], []).caps);
  });
  // The slow part is pressing everything again, so a few apps stand for all.
  it.runIf(["tracker", "shopping", "budget", "leave", "stock", "own"].includes(spec.id))("opens with nothing kept, and with only new screens and its last", { timeout: 180_000 }, async () => {
    const pass = await runApp(withAll(plain, 1).html, { ...FRESH_SEED });
    expect(pass.syntax).toBeUndefined();
    expect(pass.errors).toEqual([]);
  });
});
