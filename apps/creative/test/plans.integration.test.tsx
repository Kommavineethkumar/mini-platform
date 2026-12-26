// @vitest-environment happy-dom
// Two people, each with their own Mini, the real Schedule app and one Portal between them (tools/e2e/two-people.ts): Asha planned the
// session's follow-up, which only her device knows; her open session shows it, Ben's too, and once the event is moved Ben's shows
// the new time when he comes back.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import type { Opening } from "../src/model";

const APP = "dev.mini.creative", SCHEDULE = "dev.mini.schedule", ASK = "schedule.origin.events.v1";
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });

/** The session's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function sessionOf(mini: Mini, opening: Opening = { session: "offsite", title: "Offsite", kind: "brainstorm" }) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini }));
  const [{ render, h }, { act }, { Session }, { planTime }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/Session"), import("../src/plans")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Session, { opening, onBack: () => {} }), root); });
  leave.push(async () => { await act(async () => { render(null, root); }); root.remove(); });
  return {
    followUp: () => root.querySelector(".heading .follow-up")?.textContent ?? null, says: (at: number) => `Follow-up ${planTime(at)}`,
    act: async (run: () => void) => { await act(async () => run()); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("the follow-up Asha planned shows in the session for both, and at its new time for Ben once he is back", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP, SCHEDULE], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const [a, b, sa, sb] = await Promise.all([asha.mini(APP), ben.mini(APP), asha.mini(SCHEDULE), ben.mini(SCHEDULE)]);
    const by = a.collab.scope().self ?? { id: "", name: "" };
    await (await a.collab.room("sessions")).update("offsite", { title: "Offsite", kind: "brainstorm", by, at: Date.now() - 60_000 });
    const room = await a.collab.room<{ t: string; start?: number; by: { id: string } }>("s.offsite");

    // As Schedule's form saves what "Plan a follow-up" sent: the event for everyone, and where it is from on Asha's device alone.
    const start = new Date().setHours(15, 0, 0, 0) + 7 * 86_400_000, HOUR = 3_600_000;
    const event = { title: "Follow-up: Offsite", kind: "meeting", start, end: start + HOUR, host: by, attendees: [{ id: ben.id, name: "Ben" }] };
    const [events, forBen] = await Promise.all([sa.collab.room<typeof event>("schedule"), sb.collab.room<typeof event>("schedule")]);
    await events.update("follow", event);
    await sa.cap("storage.kv", "set", { key: "schedule.origins.v1", value: [["follow", { app: APP, title: "Offsite", back: { view: "main", params: { session: "offsite" } } }]] });
    await until("Ben's Schedule to have the event", () => forBen.get("follow"));

    const pa = await sessionOf(a), pb = await sessionOf(b);
    await until("the follow-up in Asha's session", () => pa.followUp() === pa.says(start));
    await until("the follow-up in Ben's session", () => pb.followUp() === pb.says(start));
    expect(room.get("planned:follow")?.value).toMatchObject({ t: "planned", start, by: { id: asha.id } });

    // Ben's own Schedule knows the event by its id alone: not that it was made from a session.
    const ask = { app: APP, params: { session: "offsite" } };
    expect((await ben.action(ASK, ask)).events).toEqual([]);
    expect(await until("Ben's Schedule to answer", async () => { const r = await ben.action(ASK, { ...ask, ids: ["follow"] }); return r.events.length ? r : null; })).toEqual({ events: [{ id: "follow", title: "Follow-up: Offsite", start, end: start + HOUR }] });

    const later = start + 24 * HOUR;
    await events.update("follow", { ...event, start: later, end: later + HOUR });
    await until("the move on Ben's Schedule", async () => (await ben.action(ASK, { ...ask, ids: ["follow"] })).events[0]?.start === later);
    expect(pb.followUp()).toBe(pb.says(start));
    await new Promise((r) => setTimeout(r, 1100));
    await pb.act(() => { window.dispatchEvent(new Event("focus")); });
    await until("the new time in Ben's session", () => pb.followUp() === pb.says(later));
    // Asha's own session heard it in the same moment and put it right for whoever has no Schedule.
    await until("the new time in the room", () => room.get("planned:follow")?.value.start === later);
    expect(room.entries().filter((e) => e.value.t === "planned")).toHaveLength(1);
  } finally { await t.end(); }
}, 60_000);
