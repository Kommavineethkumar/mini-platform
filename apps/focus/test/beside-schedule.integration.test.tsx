// @vitest-environment happy-dom
// Focus with Schedule beside it, a real Portal and a real Mini each: the times Asha is offered go round what she and Ben have, and what
// she keeps free is in her own Schedule alone. Schedule's own page and worker answer. Skipped without MINI_E2E_BINARY.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const FOCUS = "dev.mini.focus", SCHEDULE = "dev.mini.schedule";

type Asker = { kind: string; appId?: string };
/** Which app asked Schedule to change something. */
const asked: (string | undefined)[] = [];

/** An app's own page on this person's `mini`, with its own copy of every module. */
async function page(mini: Mini, load: () => Promise<{ App: unknown }>) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { h, render }] = await Promise.all([load(), import("preact")]);
  const root = document.body.appendChild(document.createElement("div"));
  render(h(App as never, {}), root);
  return { root, close: () => { render(null, root); root.remove(); } };
}
const openFocus = async (mini: Mini) => {
  const p = await page(mini, () => import("../src/App"));
  const button = (text: string) => [...p.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(text) && !b.disabled);
  return { ...p, button, press: async (text: string) => { (await until(`the button ${text}`, () => button(text))).click(); }, free: () => p.root.querySelector(".coming li .coming-line")?.lastElementChild?.textContent ?? "" };
};
/**
 * Schedule as `main.tsx` starts it: its page, and the two actions the page answers. The host asks a window to run those, and there is
 * none here: this hands them to the page and its answer back, with who asks as the host says it.
 */
const openSchedule = async (mini: Mini) => {
  const p = await page(mini, () => import("../../schedule/src/App"));
  const { ADD, UNDO, aboutRefused, runCreate, runUndo } = await import("../../schedule/src/askedEvent").then((m) => ({ ...m, ADD: m.CREATE_ACTION, UNDO: m.UNDO_ACTION }));
  const answer = (action: string, input: unknown, actor: Asker) => {
    if (action === UNDO) return runUndo(input, actor);
    const message = aboutRefused(input, actor);
    return message ? { created: false, message } : runCreate(input);
  };
  mini.on("action.ui_invoke", (event) => {
    const e = event as { invocation?: string; action?: string; input?: unknown; actor?: Asker };
    if (!e.invocation || !e.actor || (e.action !== ADD && e.action !== UNDO)) return;
    const { invocation, action, input, actor } = e;
    asked.push(actor.appId);
    void Promise.resolve(answer(action, input, actor)).then((output) => mini.request("POST", "/api/v1/actions/ui-result", { invocation, output }));
  });
  return p;
};

/** The pages live on a Monday at eight, whatever day it is: Focus looks for times on working days. `day`: as Schedule writes a day. */
function onMonday() {
  const Real = globalThis.Date, now = new Real();
  const monday = new Real(now.getFullYear(), now.getMonth(), now.getDate() + 8 - (now.getDay() || 7), 8, 0, 5).getTime(), ahead = monday - Real.now();
  class Moved extends Real { constructor(...a: unknown[]) { super(...((a.length ? a : [Real.now() + ahead]) as [number])); } static now() { return Real.now() + ahead; } }
  const at = (h: number, m = 0, days = 0) => { const d = new Real(monday); return new Real(d.getFullYear(), d.getMonth(), d.getDate() + days, h, m).getTime(); };
  const day = (ms: number) => { const d = new Real(ms), two = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
  return { at, day, begin: () => { globalThis.Date = Moved as DateConstructor; }, end: () => { globalThis.Date = Real; } };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a time that suits both, kept free by one and taken out again", async () => {
  const { at, day, begin, end } = onMonday();
  const t = await team({ people: ["Asha", "Ben"], apps: [FOCUS, SCHEDULE] });
  const pages: { close: () => void }[] = [];
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const [calA, calB] = [await asha.mini(SCHEDULE), await ben.mini(SCHEDULE)];
    begin();
    // Both are in a meeting from nine to ten. Ben shares that he is busy from ten to eleven, and never why.
    const shared = await calA.collab.room("schedule");
    await shared.update("m", { title: "Planning", kind: "meeting", start: at(9), end: at(10), host: { id: asha.id, name: "Asha" }, attendees: [{ id: ben.id, name: "Ben" }] });
    const busy = await calB.collab.room("schedule-busy");
    await busy.update(`benscomputer~${ben.id}`, { to: at(0, 0, 20), spans: [[at(10), at(11)]] });
    pages.push(await openSchedule(calA));
    const list = () => asha.action("schedule.events.list.v1", { from: day(at(9)), to: day(at(9)) }) as Promise<{ events: { title: string; private?: boolean }[]; othersBusy?: { person: string }[] }>;
    await until("Ben's time in Asha's Schedule", async () => { const l = await list(); return l.events.length === 1 && l.othersBusy?.[0]?.person === "Ben"; });

    // Asha plans one: the first time offered is after both. A press fills the form, and Propose is still hers to press.
    const a = await openFocus(await asha.mini(FOCUS)), b = await openFocus(await ben.mini(FOCUS));
    pages.push(a, b);
    await a.press("Propose a time");
    const times = await until("times that suit", () => { const found = [...a.root.querySelectorAll<HTMLButtonElement>(".propose-fit button")]; return found.length === 3 ? found : undefined; });
    expect(a.root.querySelector(".propose-fit p")?.textContent).toBe("Free in your Schedule, and it shows nobody else busy then:");
    expect(a.root.querySelector("fieldset")?.textContent).not.toMatch(/Ben|Planning/);
    times[0]?.click();
    await until("the time in the form", () => a.root.querySelector<HTMLInputElement>("input[type=time]")?.value === "11:00");
    expect(b.root.querySelector(".coming li")).toBeNull();
    await a.press("Propose");
    await until("the plan at Ben's", () => /Asha is in/.test(b.root.querySelector(".coming li")?.textContent ?? ""));

    // One press keeps it free in Asha's own Schedule, by Schedule's own hand. Ben's has nothing of it.
    await a.press("Keep it free in Schedule");
    await until("kept", () => { const no = a.root.querySelector(".coming [role=alert]")?.textContent; if (no) throw new Error(no); return a.free() === "Kept free in your Schedule. Take it out"; });
    expect(asked).toEqual([FOCUS]);
    expect((await list()).events).toHaveLength(2);
    expect(shared.entries()).toHaveLength(1);
    expect((await ben.action("schedule.events.list.v1", { from: day(at(9)), to: day(at(9)) }) as { events: unknown[] }).events.length).toBeLessThan(2);

    // She moves it to one o'clock: her Schedule still has it for eleven until she says so.
    await a.press("Change");
    const time = await until("the form", () => a.root.querySelector<HTMLInputElement>("fieldset input[type=time]"));
    time.value = "13:00"; time.dispatchEvent(new Event("input", { bubbles: true }));
    (await until("Save", () => [...a.root.querySelectorAll<HTMLButtonElement>("fieldset button")].find((x) => x.textContent === "Save"))).click();
    await until("what is there", () => /^Your Schedule has it for .*Change it there too$/.test(a.free()));
    await a.press("Change it there too");
    await until("moved there too", () => a.free() === "Kept free in your Schedule. Take it out");
    const planned = await (await asha.mini(FOCUS)).call<{ events: { start: string }[] }>("schedule.about.list.v1", { app: FOCUS, tasks: [tagOf(await calPlans(asha))] });
    expect(planned.events.map((e) => e.start.slice(11))).toEqual(["13:00"]);

    // Out of the plan: it stays there until she takes it out.
    await a.press("Take it back");
    await until("said", () => /You are not in for .* your Schedule still keeps it free/.test(a.root.querySelector(".coming")?.textContent ?? ""));
    expect((await list()).events).toHaveLength(2);
    await a.press("Take it out");
    await until("only the meeting is left", async () => (await list()).events.length === 1);
    await until("nothing more said of it", () => !/still keeps it free/.test(a.root.querySelector(".coming")?.textContent ?? ""));
    shared.close(); busy.close();
  } finally { for (const p of pages) p.close(); end(); vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);

type Who = { mini: (app: string) => Promise<Mini> };
/** The plans as the room has them. */
const calPlans = async (who: Who) => { const room = await (await who.mini(FOCUS)).collab.room("focus-plans", { presenceMs: 0 }), entries = await until("the plan", () => (room.entries().length ? room.entries() : undefined)); room.close(); return entries; };
const tagOf = (entries: { id: string }[]) => entries[0]?.id.split(":")[0] ?? "";

/** The Schedule beside this Focus knows time that a team keeps free of meetings. */
const offerIn = (root: HTMLElement) => root.querySelector("[data-kept-free] .in-focus-line")?.textContent ?? "";
const KEEPS_FREE = readFileSync(join(import.meta.dirname, "../../schedule/manifest.json"), "utf8").includes('"keptFree"');
it.skipIf(!process.env.MINI_E2E_BINARY || !KEEPS_FREE)("time the team keeps free of meetings comes first in a plan, and who is away is said before it is sent", async () => {
  const { at, day, begin, end } = onMonday();
  const t = await team({ people: ["Asha", "Ben"], apps: [FOCUS, SCHEDULE] });
  const pages: { close: () => void }[] = [];
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const [calA, calB] = [await asha.mini(SCHEDULE), await ben.mini(SCHEDULE)];
    begin();
    // The team keeps Monday from eight to eleven free. Ben is away on Tuesday. A meeting in the afternoon is how Schedule knows his name.
    const shared = await calA.collab.room("schedule"), kept = await calA.collab.room("schedule-kept"), away = await calB.collab.room("schedule-away");
    await shared.update("m", { title: "Planning", kind: "meeting", start: at(15), end: at(16), host: { id: asha.id, name: "Asha" }, attendees: [{ id: ben.id, name: "Ben" }] });
    await kept.update("team", { name: "Asha", times: [{ id: "one", days: [1], from: 480, to: 660, zone: Intl.DateTimeFormat().resolvedOptions().timeZone }] });
    await away.update(`trip~${ben.id}`, { from: day(at(9, 0, 1)), to: day(at(9, 0, 1)), name: "Ben" });
    pages.push(await openSchedule(calA), await openSchedule(calB));
    type List = { keptFree?: unknown[]; away?: { person: string }[] };
    for (const who of [asha, ben]) await until("the day in Schedule", async () => { const l = await who.action("schedule.events.list.v1", { from: day(at(9)), to: day(at(9, 0, 1)) }) as List; return l.keptFree?.length === 1 && l.away?.[0]?.person === "Ben"; });

    const a = await openFocus(await asha.mini(FOCUS)), b = await openFocus(await ben.mini(FOCUS));
    pages.push(a, b);
    for (const p of [a, b]) await until("the offer", () => /^Your team keeps this time free of meetings, until 11:00/.test(offerIn(p.root)));

    // Planning one: that time first, with why, and tomorrow Ben is away.
    await a.press("Propose a time");
    const first = await until("times that suit", () => a.root.querySelector<HTMLButtonElement>(".propose-fit button"));
    expect(first.closest(".propose-kept")?.textContent).toMatch(/^9:00.*Your team keeps this free of meetings$/);
    const on = [...a.root.querySelectorAll("fieldset label")].find((l) => l.firstChild?.textContent === "Day")?.querySelector("select");
    if (!on) throw new Error("No day");
    on.value = "1"; on.dispatchEvent(new Event("change", { bubbles: true }));
    await until("who is away", () => a.root.querySelector(".propose-clash")?.textContent === "Ben is away tomorrow.");
    for (const room of [shared, kept, away]) room.close();
  } finally { for (const p of pages) p.close(); end(); vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);

it.skipIf(!process.env.MINI_E2E_BINARY || !KEEPS_FREE)("in time the team keeps free of meetings one starts, and the other joins", async () => {
  // Blocks run by the computer's own clock. The time is agreed on in a zone where it is about noon now, so that it is never cut by midnight.
  const now = new Date(), off = 12 - now.getUTCHours(), zone = off ? `Etc/GMT${off > 0 ? "-" : "+"}${Math.abs(off)}` : "UTC", noon = 720 + now.getUTCMinutes();
  const t = await team({ people: ["Asha", "Ben"], apps: [FOCUS, SCHEDULE] });
  const pages: { close: () => void }[] = [];
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const [calA, calB] = [await asha.mini(SCHEDULE), await ben.mini(SCHEDULE)];
    const kept = await calA.collab.room("schedule-kept");
    await kept.update("team", { name: "Asha", times: [{ id: "one", days: [1, 2, 3, 4, 5, 6, 7], from: noon - 30, to: noon + 60, zone }] });
    pages.push(await openSchedule(calA), await openSchedule(calB));
    for (const who of [asha, ben]) await until("the time in Schedule", async () => ((await who.action("schedule.events.list.v1", {})) as { keptFree?: unknown[] }).keptFree?.length);
    const a = await openFocus(await asha.mini(FOCUS)), b = await openFocus(await ben.mini(FOCUS));
    pages.push(a, b);
    for (const p of [a, b]) await until("the offer", () => /^Your team keeps this time free of meetings, until /.test(offerIn(p.root)));

    // Ben lets others see it and starts; Asha's one line is about him then, and her block ends when his does.
    (await until("the switch", () => b.root.querySelector<HTMLButtonElement>(".in-focus [role=switch]:not(:disabled)"))).click();
    await b.press("Focus until ");
    await until("Ben in it", () => offerIn(a.root) === "Ben is focusing in the time your team keeps free of meetings");
    await a.press("Join");
    await until("Asha's block", () => a.root.querySelector(".timer"));
    const ends = async (who: typeof asha) => Date.parse(((await who.action("focus.session.status.v1", {})) as { session: { endsAt: string } }).session.endsAt);
    // Whole minutes from the press: within one of each other, and of the end of the time that is kept.
    const [hers, his] = [await ends(asha), await ends(ben)], over = Math.floor(now.getTime() / 60_000) * 60_000 + 60 * 60_000;
    for (const at of [hers, his]) expect(Math.abs(at - over)).toBeLessThanOrEqual(60_000);
    for (const p of [a, b]) expect(offerIn(p.root)).toBe("");
    kept.close();
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);
