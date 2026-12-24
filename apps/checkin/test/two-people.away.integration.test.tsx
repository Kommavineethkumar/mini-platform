// @vitest-environment happy-dom
// Nobody waits for Cara while she is away, with nothing pretended: a real Portal, a real Mini for each person, and Schedule beside
// Check-ins, where Cara says it. With a Schedule that does not know of days away yet, everything is as it was. tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { KEY, ROOM as DAYS, type DaysValue } from "../src/checkinDays";
import { dayString, dayStart, plusDays } from "../src/days";
import { KEY as TURN, ROOM as ROUND, type RoundValue } from "../src/round";
import { key } from "../src/service";
import { LOOKED } from "../src/waits";
import type { Context } from "../src/core";
import schedule from "../../schedule/manifest.json";

const APP = "dev.mini.checkin", SCHEDULE = "dev.mini.schedule", HOUR = 3_600_000;
/** Whether the Schedule of this tree says who is away. */
const knows = "away" in ((schedule.actions as { id: string; output?: { properties?: object } }[]).find(a => a.id === "schedule.events.list.v1")?.output?.properties ?? {});
const pages: { leave(): Promise<void> }[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** Check-ins as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini) {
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
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a check-in day, a round and a question do not wait for Cara while she is away", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cara"], apps: [APP, SCHEDULE], project: "Launch" });
  try {
    const [asha, ben, cara] = [t.of("Asha"), t.of("Ben"), t.of("Cara")], who = (p: { id: string; name: string }) => ({ id: p.id, name: p.name });
    const [a, b, c, sa, sb, sc] = await Promise.all([asha.mini(APP), ben.mini(APP), cara.mini(APP), asha.mini(SCHEDULE), ben.mini(SCHEDULE), cara.mini(SCHEDULE)]);
    const today = dayString(Date.now()), start = dayStart(plusDays(today, 3)) + 10 * HOUR;
    // Schedule calls people what an event they share calls them.
    const open = (m: Mini) => Promise.all([m.collab.room<object>("schedule"), m.collab.room<object>("schedule-away")]);
    const [ra, rb, rc] = await Promise.all([open(sa), open(sb), open(sc)]);
    await ra[0].update("plan", { title: "Planning", kind: "meeting", start, end: start + HOUR, host: who(asha), attendees: [who(ben), who(cara)] });
    await rc[1].update(`x1~${cara.id}`, { from: today, to: plusDays(today, 9), name: "Cara", words: "Family things", cover: who(ben) });
    for (const r of [ra, rb, rc]) await until("both on every computer", () => r[0].get("plan") && r[1].get(`x1~${cara.id}`));

    const days = await a.collab.room<DaysValue>(DAYS, { scope: "team" });
    await days.update(KEY, { kind: "days", days: [0, 1, 2, 3, 4, 5, 6], time: "23:59", zone: Intl.DateTimeFormat().resolvedOptions().timeZone, name: "Asha" });
    const checkIn = (m: Mini, p: typeof asha, blockers: string) => m.portal.request(p.account, "POST", `projects/${t.project}/updates`, { health: "on_track", body: `## Completed\n- Demo\n\n## Up next\nNone\n\n## Blockers\n${blockers}`, syncProjectHealth: false });
    await checkIn(a, asha, "- Waiting on API keys");
    await checkIn(b, ben, "None");

    const pa = await pageOf(a);
    await pa.says(knows ? "Everyone else has checked in. Cara is away until " : "You and Ben have checked in, 1 to go.");
    if (!knows) { expect(pa.root.textContent).not.toMatch(/ is away|· away/); return; }
    expect(pa.root.textContent).not.toMatch(/to go|Family things/);

    // The question goes to whoever covers. Nobody was asked before that was said.
    await pa.press(/^Ask a teammate about “Waiting on API keys”/);
    await pa.press(/^Cara · away$/);
    await pa.says("Cara is away until ");
    await pa.says("Ben covers.");
    await pa.press(/^Ask Ben instead of Cara/);
    await pa.press(/^Ask Ben$/);
    const pb = await pageOf(b);
    await pb.says("Asha needs you");

    // The round goes from Asha to Ben, and Ben sees why Cara's turn did not come.
    const round = await a.collab.room<RoundValue>(ROUND, { scope: "team" });
    await round.update(TURN, { kind: "round", id: "r1", since: dayStart(today), stops: [who(asha), who(cara), who(ben)], at: 0, far: 0, name: "Asha" });
    await pb.press(/^Join the round$/);
    await pa.press(/^Join$|^Join the round$/);
    await pa.says("Next: Ben");
    await pa.press(/^Next$/);
    await until("Ben’s turn", () => round.get(TURN)?.value.at === 2);
    expect(round.get(TURN)?.value.passed).toEqual([cara.id]);
    await pb.says("The round passes over their turn.");
    expect(pb.button(/^Take Cara/)).toBeUndefined();
    // Cara turns up after all.
    const pc = await pageOf(c);
    await pc.says("You are away until ");
    await pc.press(/^Join the round$/);
    await pa.says("Cara is here after all.");
    await pa.press(/^Take Cara’s turn now$/);
    await until("Cara’s turn", () => { const v = round.get(TURN)?.value; return v?.stops[v.at]?.id === cara.id; });
    await until("on Cara’s page", () => /Cara \(you\)/.test(pc.root.querySelector(".round-name")?.textContent ?? ""));

    // The widget asks her for nothing while she is away, and does once she takes the days back.
    const asks = async () => ((await c.call("checkin.widget.latest.v1", {}) as { items?: { id: string }[] }).items ?? []).some(i => i.id === "day");
    await until("the page has left what the widget goes by", async () => (await c.kv.get<{ canWrite?: boolean }>(key(c.context as Context, LOOKED)))?.canWrite);
    expect(await asks()).toBe(false);
    await rc[1].remove(`x1~${cara.id}`);
    await until("asked again", asks);
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);
