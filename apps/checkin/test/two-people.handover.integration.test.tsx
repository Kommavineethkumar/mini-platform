// @vitest-environment happy-dom
// Asha hands over before she is away, with nothing pretended: a real Portal and a real Mini for each person. tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { dayString, plusDays } from "../src/days";
import type { HandList } from "../src/handList";
import { answerId, handoverId, ROOM, type HandoverValue, type HandValue } from "../src/handover";

const APP = "dev.mini.checkin", SCHEDULE = "dev.mini.schedule";
const pages: { leave(): Promise<void> }[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** Check-ins as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async importOriginal => ({ ...await importOriginal<object>(), mini }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(App, {}), root); });
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const button = (want: RegExp) => [...root.querySelectorAll<HTMLElement>("button"), ...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(b => want.test(name(b)));
  const page = {
    root, button,
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
    press: async (want: RegExp) => { const b = await until(`button ${want}`, () => button(want)).catch(e => { throw new Error(`${e.message}\n${root.textContent}`); }); await act(async () => { b.click(); }); },
    put: async (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => { await act(async () => { el.value = value; el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); }); },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch(e => { throw new Error(`${e.message}\n${root.textContent}`); }),
    hands: () => root.querySelector("[data-hand]")?.textContent ?? "",
  };
  pages.push(page);
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("Asha hands over to Ben and Cara, each answers, a refused line goes on, and one press closes it for everyone", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cara", { name: "Vic", role: "viewer" }], apps: [APP, SCHEDULE], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), cara = t.of("Cara"), vic = t.of("Vic"), today = dayString(Date.now());
    const [a, b, c, v, sa] = await Promise.all([asha.mini(APP), ben.mini(APP), cara.mini(APP), vic.mini(APP), asha.mini(SCHEDULE)]);
    // Days off that only Asha can see, on her own Schedule.
    const own = await sa.collab.room<object>("schedule-private", { scope: "personal" });
    await own.update("trip", { title: "Lisbon", kind: "meeting", start: new Date(`${plusDays(today, 1)}T00:00`).getTime(), end: new Date(`${plusDays(today, 5)}T00:00`).getTime(), host: { id: asha.id, name: asha.name }, attendees: [] });
    await a.portal.request(asha.account, "POST", `projects/${t.project}/updates`, { health: "at_risk", body: "## Completed\nNone\n\n## Up next\n- Ship\n\n## Blockers\n- Waiting on API keys", syncProjectHealth: false });
    const [pa, pb, pc, pv] = [await pageOf(a), await pageOf(b), await pageOf(c), await pageOf(v)];

    await pa.says("Away from tomorrow?");
    await pa.says("Your schedule has whole days taken");
    for (const p of [pa, pb, pc, pv]) expect(p.root.textContent).not.toContain("Lisbon");
    await pa.press(/^Hand over$/);
    const box = (i: number) => until(`line ${i + 1}`, () => pa.root.querySelectorAll<HTMLTextAreaElement>(".hand-line textarea")[i]);
    const taker = (i: number) => until(`who takes ${i + 1}`, () => { const s = pa.root.querySelectorAll<HTMLSelectElement>(".hand-line select")[i]; return s && s.options.length > 3 ? s : null; });
    expect((await box(0)).value).toBe("In my way: Waiting on API keys");
    await until("the checklists to be looked at", () => !pa.root.textContent?.includes("Looking for what you have open"));
    await pa.press(/^Add a line$/);
    await pa.put(await box(1), "Book the room");
    await pa.put(await taker(0), ben.id);
    await pa.put(await taker(1), ben.id);
    expect(pb.hands()).toBe("");
    await pa.press(/^Share with Ben and everyone else in Launch$/);

    await pb.says("Asha hands you 2 things until ");
    await pv.says("Asha hands over 2 things until ");
    await pc.says("Asha hands over 2 things until ");
    expect(pv.button(/^I have it/)).toBeUndefined();
    expect(pc.button(/^I have it/)).toBeUndefined();
    await pb.press(/^I have it: “In my way/);
    await pb.press(/^I can’t: “Book the room”/);
    await pa.says("Ben has it");
    await pa.says("Ben cannot take it");
    // The same for the Dashboard and Mini's agent, from the copy on Cara's own computer.
    const listed = await until("what Cara can ask for", async () => { const o = await c.call("checkin.handovers.list.v1", {}) as HandList; return o.handovers[0]?.lines[1]?.state === "nobody" ? o : null; });
    expect(listed.handovers).toEqual([{ name: "Asha", back: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), lines: [{ text: "In my way: Waiting on API keys", state: "has", who: "Ben" }, { text: "Book the room", state: "nobody" }] }]);

    // An answer that somebody else writes over Ben’s is nobody’s word: Ben is asked again, and Asha is not told that it is done.
    const room = await c.collab.room<HandValue>(ROOM, { scope: "team" }), kept = await until("the handover", () => room.get(handoverId(asha.id))), was = kept.value as HandoverValue;
    const first = was.lines[0], second = was.lines[1];
    if (!first || !second) throw new Error("two lines were shared");
    await room.update(answerId(second.id, ben.id), { kind: "answer", who: asha.id, line: second.id, n: second.n, name: "Ben", say: "have", came: "done" });
    await until("Cara’s entry on Asha’s computer", async () => (await a.collab.room<HandValue>(ROOM, { scope: "team" })).get(answerId(second.id, ben.id))?.by === cara.id);
    await pa.says("Ben has not answered yet");
    expect(pa.root.textContent).not.toContain("Ben marked it done");
    await pb.press(/^I can’t: “Book the room”/);

    await pa.press(/^Give it to someone else: “Book the room”/);
    await pa.press(/^Cara$/);
    await pc.says("Asha hands you 1 thing until ");
    // Both at once: Cara answers while Ben says what came of his.
    await Promise.all([pc.press(/^I have it: “Book the room”/), pb.press(/^Done: “In my way/)]);
    await pa.says("Cara has it");
    await pa.says("Ben marked it done");
    await pb.press(/^Add a few words: “In my way/);
    await pb.put(await until("the box", () => pb.root.querySelector<HTMLInputElement>(".need-box input")), "The keys came on Friday");
    await pb.press(/^Send your words/);
    await pa.says("“The keys came on Friday”");

    // The day has come. Nobody can move the clock here, so Asha’s own entry says today.
    const mine = await a.collab.room<HandValue>(ROOM, { scope: "team" }), now = await until("the newest", () => { const e = mine.get(handoverId(asha.id)); return e?.value.kind === "handover" && e.value.lines[1]?.to?.id === cara.id ? e : null; });
    await mine.update(handoverId(asha.id), { ...now.value as HandoverValue, back: today });
    await pa.says("You are back: 1 done, 1 with no word");
    await pc.says("Asha is back. Say what came of 1 thing");
    await pc.press(/^Leave it: “Book the room”/);
    await pa.says("You are back: 1 done, 1 left for you");
    await pa.press(/^Close it$/);
    for (const p of [pa, pb, pc, pv]) await until("gone for everyone", () => p.hands() === "");
    await pa.press(/^Undo$/);
    await pa.says("You are back: 1 done, 1 left for you");
    await pb.says("Asha is back, and sees what you did");
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);
