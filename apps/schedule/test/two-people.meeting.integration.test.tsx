// @vitest-environment happy-dom
// From a meeting to the next one, start to end, with a real Portal and a real Mini for each person: what to talk about, what was
// decided, who does what, all of it on the Board with one press, one finished there, and a follow-up that opens with how it went.
// Skips itself without MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { afterEach, expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import { decidedInMeetings } from "../src/decidedHere";
import { dayKey, type ScheduleEvent } from "../src/model";

const APP = "dev.mini.schedule", BOARD = "dev.mini.teamboard", HOUR = 3_600_000;
const need = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`Missing ${what}`); return v; };
type Mini = Awaited<ReturnType<Awaited<ReturnType<typeof team>>["people"][number]["mini"]>>;
let leave: (() => void) | null = null;
afterEach(() => { leave?.(); leave = null; vi.doUnmock("@mini/sdk"); });

/** Schedule as one person, opened at one time of an event, the way the inbox and other apps open it. One page at a time. */
async function at(mini: Mini, eventId: string, day: string) {
  leave?.();
  vi.resetModules();
  const onViewParams = (go: (p: unknown, h: unknown) => void) => { go({ eventId, day }, { initial: false, resume: false, redelivered: false }); return () => {}; };
  const seen = new Proxy(mini, { get: (t, k) => (k === "onViewParams" ? onViewParams : Reflect.get(t, k)) });
  vi.doMock("@mini/sdk", async (load) => ({ ...await load<object>(), mini: seen }));
  const { render, h } = await import("preact"), { App } = await import("../src/App");
  const root = document.body.appendChild(document.createElement("div"));
  render(h(App, {}), root);
  leave = () => { render(null, root); root.remove(); };
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
  const buttons = () => [...(dialog()?.querySelectorAll("button") ?? [])], find = (words: string) => buttons().find((b) => text(b) === words && !b.disabled);
  await until("the event, open", dialog);
  return {
    find, words: () => text(dialog()), buttons: () => buttons().map(text),
    all: (what: string) => [...document.querySelectorAll(what)].map(text),
    press: async (words: string) => (await until(`“${words}”`, () => find(words)).catch((e) => { throw new Error(`${e.message}: ${buttons().map(text).join(" | ")}`); })).click(),
    write: async (what: string, words: string) => {
      const field = await until(what, () => document.querySelector<HTMLInputElement | HTMLTextAreaElement>(what));
      field.value = words;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("what a meeting decided and left to do goes on the Board and comes back in the follow-up, for everyone who was there", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP, BOARD], project: "Launch" });
  try {
    const [asha, ben, vic] = [t.of("Asha"), t.of("Ben"), t.of("Vic")];
    const [ma, mb, mv] = [await asha.mini(APP), await ben.mini(APP), await vic.mini(APP)];
    const now = Date.now(), start = Math.max(new Date(now).setHours(0, 0, 0, 0), now - 2 * HOUR), day = dayKey(start);
    const event: ScheduleEvent = { title: "Planning", kind: "meeting", start, end: now + 3 * HOUR, host: { id: asha.id, name: "Asha" }, attendees: [{ id: ben.id, name: "Ben" }] };
    const events = await ma.collab.room<ScheduleEvent>("schedule"), eventsBen = await mb.collab.room<ScheduleEvent>("schedule");
    await events.update("plan", event);
    const [forAsha, forBen, forVic] = [await ma.collab.room<Record<string, unknown>>("schedule-talk"), await mb.collab.room<Record<string, unknown>>("schedule-talk"), await mv.collab.room<Record<string, unknown>>("schedule-talk")];

    // During it: Asha puts a point on the list, Ben writes what it came to and who does what.
    const a = await at(ma, "plan", day);
    await a.press("Add something to talk about");
    await a.write(".talk-add textarea", "Launch day");
    await until("the point at Ben's", () => forBen.entries().find((e) => e.value.text === "Launch day"));
    const b = await at(mb, "plan", day);
    await b.press("What came of it?");
    await b.write('.talk [aria-label="What came of it"]', "Ship on Monday");
    await b.press("Add a next step");
    await b.write('.talk [aria-label="What happens next"]', "Send the notes");
    const mine = await until("Ben's own step", () => forBen.entries().find((e) => e.id.startsWith("s~")));
    await forBen.update(`s~33333333-0000-0000-0000-000000000000~${ben.id}`, { ...mine.value, text: "Book the room", at: Date.now() + 1, who: { id: asha.id, name: "Asha" } });
    await until("both steps at Asha's", () => forAsha.entries().filter((e) => e.id.startsWith("s~")).length === 2);

    // It ends. Vic reads it all and is offered nothing; Ben, who does not run it, puts both on the Board with one press.
    await events.update("plan", { ...event, end: Date.now() - 1000 });
    await until("the end at Ben's", () => (eventsBen.get("plan")?.value.end ?? Infinity) < Date.now());
    const v = await at(mv, "plan", day);
    await until("the steps at Vic's", () => v.all(".talk-step-words").length === 2);
    expect(v.buttons().filter((x) => /on the Board|Make it a task|Add a next step|Add something|What came of it?$/.test(x))).toEqual([]);
    const b2 = await at(mb, "plan", day);
    await b2.press("Put 2 next steps on the Board");
    const tasks = async () => ((await t.admin("GET", `/projects/${t.project}/board`)) as { tasks: { id: string; title: string }[] }).tasks;
    await until("a task for each", () => forAsha.entries().filter((e) => e.id.startsWith("k~") && e.value.state === "made").length === 2);
    const made = await tasks(), notes = need(made.find((x) => x.title === "Send the notes"), "Ben's task"), room = need(made.find((x) => x.title === "Book the room"), "Asha's task");
    expect(made).toHaveLength(2);
    expect([JSON.stringify(notes).includes(ben.id), JSON.stringify(room).includes(asha.id)]).toEqual([true, true]);

    // Ben finishes his on the Board. Asha plans the follow-up; both steps are tasks, so she is not asked to make them again.
    const { columns } = (await ben.action("teamboard.tasks.list.v1", {})).board as { columns: { id: string }[] };
    await ben.action("teamboard.task.update.v1", { id: notes.id, column: need(columns.at(-1), "the last column").id });
    const a2 = await at(ma, "plan", day);
    await until("both, in Asha's page", () => a2.all(".talk-step-words").length === 2);
    expect(a2.buttons().filter((x) => /next steps? on the Board/.test(x))).toEqual([]);
    await a2.press("Plan a follow-up");
    await a2.press("Create event");
    const next = await until("the follow-up at Ben's", () => eventsBen.entries().find((e) => e.value.title === "Follow-up: Planning"));
    await until("which one it follows, at Ben's and Vic's", () => forBen.get(`f~${next.id}`) && forVic.get(`f~${next.id}`));
    expect(next.value.notes ?? "").not.toContain("Send the notes");

    // Everyone in the next one sees how it went, and who still has what. Vic changes none of it.
    const nextDay = dayKey(next.value.start);
    for (const [who, mini, rows] of [["Ben", mb, ["Book the room · Asha", "Send the notes · You"]], ["Asha", ma, ["Book the room · You", "Send the notes · Ben"]], ["Vic", mv, ["Book the room · Asha", "Send the notes · Ben"]]] as const) {
      const p = await at(mini, next.id, nextDay);
      await until(`how it went, for ${who}`, () => p.words().includes("Since last time: 1 done, 1 still open")).catch((e) => { throw new Error(`${e.message}: ${p.words()}`); });
      expect(p.all(".talk-step-words")).toEqual(rows);
      if (!p.words().includes("Follow-up to Planning")) await p.press(need(p.buttons().find((x) => x.startsWith("More options")), "the rest of it"));
      await until(`which meeting it follows, for ${who}`, () => p.words().includes("Follow-up to Planning")).catch((e) => { throw new Error(`${e.message}: ${p.words()}`); });
      if (who === "Vic") expect([...document.querySelectorAll<HTMLElement>(".talk button")].map((x) => x.getAttribute("aria-haspopup")).filter(Boolean)).toEqual([]);
    }
    // And what was decided is in what everyone here can look up, with the way back to the meeting.
    const read = async (m: Mini, name: string) => (await m.collab.room<object>(name)).entries() as never[];
    expect(decidedInMeetings({ events: await read(mv, "schedule"), talk: await read(mv, "schedule-talk") }, Date.now()).map((d) => [d.text, d.about, d.who?.name, d.opens])).toEqual([
      ["Ship on Monday", "Planning", "Ben", { by: "view", app: APP, view: "main", params: { eventId: "plan", day } }],
    ]);
  } finally { leave?.(); leave = null; await t.end(); }
}, 120_000);
