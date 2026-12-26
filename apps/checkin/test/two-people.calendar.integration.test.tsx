// @vitest-environment happy-dom
// The calendar with nothing pretended: a real Portal and a real Mini for each person (tools/e2e/two-people.ts). More check-ins than the
// Portal sends at once are read page by page, a reply shows under its day, and Vic only reads.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.checkin", pages: { leave(): Promise<void> }[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** The calendar as one person: a fresh copy of the app's modules, over that person's real `mini`. */
async function calendarOf(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async importOriginal => ({ ...await importOriginal<object>(), mini }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(App, {}), root); });
  const button = (want: RegExp) => [...root.querySelectorAll("button")].find(b => want.test(b.getAttribute("aria-label") ?? b.textContent?.trim() ?? ""));
  const page = {
    root, button,
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
    press: async (want: RegExp) => { const b = await until(`button ${want}`, () => button(want)); await act(async () => { b.click(); }); },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch(e => { throw new Error(`${e.message}\n${root.textContent}`); }),
  };
  pages.push(page);
  await page.press(/^Calendar$/);
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a team's days, with more check-ins than one answer holds, for whoever writes and whoever reads", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const [a, b, v] = await Promise.all(["Asha", "Ben", "Vic"].map(n => t.of(n).mini(APP))) as [Mini, Mini, Mini];
    const post = (mini: Mini, who: string, health: string, done: string, blocker = "None") => mini.portal.request(t.of(who).account, "POST", `projects/${t.project}/updates`,
      { health, body: `## Completed\n- ${done}\n\n## Up next\nNone\n\n## Blockers\n- ${blocker}`, syncProjectHealth: false });
    for (let i = 0; i < 230; i++) await post(a, "Asha", "on_track", `Step ${i}`);
    await post(b, "Ben", "off_track", "Called the supplier", "Waiting for the test phone");

    const mine = await calendarOf(a);
    await mine.says("231 check-ins from 2 people.");
    await mine.press(/^Ben, .*Off track, 1 thing in the way/);
    await mine.says("Waiting for the test phone");
    expect(mine.button(/^Reply to Ben/)).toBeDefined();

    const reader = await calendarOf(v);
    await reader.says("231 check-ins from 2 people.");
    await reader.press(/^Ben, .*Off track/);
    await reader.says("Called the supplier");
    expect(reader.button(/^Reply to Ben/)).toBeUndefined();
    expect(reader.button(/^Thank Ben/)).toBeUndefined();
    await reader.press(/^Ben\. Show the history/);
    await reader.says("Waiting for the test phone");
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 120_000);
