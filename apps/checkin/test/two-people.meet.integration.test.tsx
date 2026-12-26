// @vitest-environment happy-dom
// A blocker is brought to a meeting, with nothing pretended: a real Portal, a real Mini for each person, Schedule beside Check-ins,
// and Schedule's own page at the end, where the words arrive. tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { dayString } from "../src/days";
import { meetId } from "../src/meet";
import { type RoomValue, ROOM, wayKey } from "../src/openBlockers";

const APP = "dev.mini.checkin", SCHEDULE = "dev.mini.schedule", HOUR = 3_600_000, DAY = 24 * HOUR;
type Opened = { app: string; view: string; params: { eventId: string; day: string } };
const pages: { leave(): Promise<void> }[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** An app's own page as one person: a fresh copy of its modules, over that person's real `mini`. `params`: what the page was opened with. */
async function pageOf(mini: Mini, app: "checkin" | "schedule", params?: Record<string, unknown>) {
  vi.resetModules();
  const opened: Opened[] = [], toasts: string[] = [];
  const ui = new Proxy(mini.ui, { get: (t, k) => k === "openView" ? (o: Opened) => { opened.push(o); } : k === "toast" ? (s: string) => { toasts.push(s); } : Reflect.get(t, k) });
  const onViewParams = (go: (p: unknown, h: unknown) => void) => { if (params) go(params, { initial: false, resume: false, redelivered: false }); return () => {}; };
  const seen = new Proxy(mini, { get: (t, k) => k === "ui" ? ui : k === "onViewParams" ? onViewParams : Reflect.get(t, k) });
  vi.doMock("@mini/sdk", async importOriginal => ({ ...await importOriginal<object>(), mini: seen }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), app === "checkin" ? import("../src/App") : import("../../schedule/src/App")]);
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(App, {}), root); });
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const button = (want: RegExp) => [...root.querySelectorAll("button")].find(b => want.test(name(b)));
  const page = {
    root, opened, toasts, button, act,
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
    press: async (want: RegExp) => { const b = await until(`button ${want}`, () => button(want)); await act(async () => { b.click(); }); },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch(e => { throw new Error(`${e.message}\n${root.textContent}`); }),
  };
  pages.push(page);
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("Ben brings Asha’s blocker to their meeting, everyone sees where, and the words arrive on Schedule’s list", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP, SCHEDULE], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v, sa, sb] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP), asha.mini(SCHEDULE), ben.mini(SCHEDULE)]);
    // Three days from now, at ten.
    const start = new Date(Date.now() + 3 * DAY).setHours(10, 0, 0, 0), who = (p: { id: string; name: string }) => ({ id: p.id, name: p.name });
    const event = (title: string, more: object = {}) => ({ title, kind: "meeting", start, end: start + HOUR, host: who(asha), attendees: [who(ben)], ...more });
    const shared = await sa.collab.room<object>("schedule");
    await shared.update("plan", event("Planning"));
    await shared.update("solo", event("Alone at work", { attendees: [] }));
    // Only Ben can see this one, though it names both of them.
    const own = await sb.collab.room<object>("schedule-private", { scope: "personal" });
    await own.update("secret", event("Interview elsewhere", { start: start - HOUR, end: start, host: who(ben), attendees: [who(asha)] }));
    const bens = await sb.collab.room<object>("schedule");
    await until("the meeting on Ben’s computer", () => bens.get("plan"));

    await a.portal.request(asha.account, "POST", `projects/${t.project}/updates`, { health: "at_risk", body: "## Completed\nNone\n\n## Up next\n- Ship\n\n## Blockers\n- Waiting on API keys", syncProjectHealth: false });
    const [pa, pb, pv] = [await pageOf(a, "checkin"), await pageOf(b, "checkin"), await pageOf(v, "checkin")];
    await pb.press(/^I can help with “Waiting on API keys”/);
    await pb.press(/^Talk about “Waiting on API keys” in a meeting/);
    await pb.says("with you and Asha");
    for (const hidden of ["Interview", "private event", "Alone at work"]) expect(pb.root.textContent).not.toContain(hidden);
    await pb.press(/^Talk about “Waiting on API keys” in Planning, /);
    await pb.says("To talk about in Planning, ");
    for (const p of [pa, pv]) await p.says("Ben brings it to Planning, ");
    expect(pv.button(/Take back/)).toBeUndefined();
    expect(pa.button(/Take back/)).toBeUndefined();

    // Ben goes to the meeting with the words. Schedule opens there, for everyone, with no Labs switch on.
    await pb.press(/^Open Planning with /);
    await until("Schedule to be opened", () => pb.opened.length);
    expect(pb.opened).toEqual([{ app: SCHEDULE, view: "main", params: { eventId: "plan", day: dayString(start), talk: "Asha: Waiting on API keys" } }]);
    const cal = await pageOf(sb, "schedule", pb.opened[0]?.params);
    const dialog = await until("the meeting, open", () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(d => d.querySelector<HTMLInputElement>("input")?.value === "Planning" || d.textContent?.includes("Planning")));
    // The words stand there and go nowhere until Ben adds them.
    const words = "Asha: Waiting on API keys", talk = await sa.collab.room<{ text?: string; event?: string }>("schedule-talk");
    const field = await until("the words in the list’s box", () => { const f = dialog.querySelector<HTMLTextAreaElement>(".talk-add textarea"); return f?.value === words ? f : undefined; });
    expect(talk.entries().filter(e => e.value.text)).toEqual([]);
    await cal.act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    const point = await until("the words on Asha’s computer", () => talk.entries().find(e => e.value.text === words));
    expect([point.value.event, point.by]).toEqual(["plan", ben.id]);

    // Nobody else puts one under Ben’s name, and Ben’s own is gone for everyone when Ben takes it back.
    const room = await a.collab.room<RoomValue>(ROOM, { scope: "team" }), key = wayKey(asha.id, "waiting on api keys");
    const kept = await until("Ben’s entry", () => room.get(meetId(key, ben.id)));
    await pb.press(/^Take back that “Waiting on API keys”/);
    for (const p of [pa, pb, pv]) await until("taken back", () => !p.root.textContent?.includes("Planning"));
    await expect(room.update(meetId(key, ben.id), kept.value)).rejects.toThrow("not_yours");
    await new Promise(r => setTimeout(r, 400));
    expect(pv.root.textContent).not.toContain("Planning");

    // The meeting has been: only Asha is asked, and what she says holds for her other computers too.
    const over = { ...kept.value, start: Date.now() - 2 * HOUR, end: Date.now() + 1500 } as RoomValue;
    await (await b.collab.room<RoomValue>(ROOM, { scope: "team" })).update(meetId(key, ben.id), over);
    await pa.says("Ben brings it to Planning, on now");
    await pa.says("Was it sorted out in Planning?");
    await until("over for the others", () => !pb.root.textContent?.includes("Planning") && !pv.root.textContent?.includes("Planning"));
    await pa.press(/^Still in the way after Planning/);
    await until("not asked again", () => !pa.root.textContent?.includes("Was it sorted out"));
    const again = await pageOf(await asha.mini(APP), "checkin");
    await again.says("Mark cleared");
    expect(again.root.textContent).not.toContain("Was it sorted out");
    await pa.press(/^Mark cleared/);
    await until("off Vic’s list", () => !pv.button(/Waiting on API keys/) && !pv.root.querySelector(".way"));
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);
