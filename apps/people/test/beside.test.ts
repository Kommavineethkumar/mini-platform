// What the Agent hears of a person beside their card: the real Keep in touch and Schedule's own reckoning of open times, asked
// through People's worker. Two people of one name are never made one. Everyone here is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openTimesFor } from "../../schedule/src/openTime";
import { callAsk } from "../src/core/beside";
import type { Contact, Lookup, LookupField } from "../src/types";
import worker from "../src/worker";
import { contact, fakeHost } from "./fake-ctx";
import { keepInTouch } from "./keepInTouchHost";

const id = (n: number) => `c_${String(n).padStart(16, "0")}`;
const AGENT = { actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" }, task: "r1" } as never;
let kit: ReturnType<typeof keepInTouch>, events: object[], sent: [string, unknown][];
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) }); kit = keepInTouch(); events = []; sent = []; });
afterEach(() => { vi.useRealTimers(); });

const KIT = ["keepintouch.people.search.v1", "keepintouch.person.get.v1", "keepintouch.person.add.v1", "keepintouch.talked.v1"];
/** `without`: apps that are not installed. */
function mini(all: Contact[], without: string[] = []) {
  const others = {
    ...Object.fromEntries(KIT.map((a) => [a, (input: never) => { sent.push([a, input]); return kit.run(a, input); }])),
    "schedule.events.list.v1": (input: never) => { sent.push(["schedule.events.list.v1", input]); return { events, now: "", truncated: false }; },
    "schedule.time.open.v1": (input: never) => { sent.push(["schedule.time.open.v1", input]); return openTimesFor([], input, Date.now(), null); },
  };
  const h = fakeHost(worker, { lends: true, others: Object.fromEntries(Object.entries(others).filter(([a]) => !without.some((w) => a.startsWith(w)))) });
  for (const p of all) h.store.set(`p/${p.id}`, p);
  return (name: string, ...fields: LookupField[]): Promise<Lookup> => h.run("people.lookup.v1", { name, fields, unattended: false } as never, AGENT);
}
const ravi = (more: Partial<Contact> = {}) => contact(id(1), "Ravi Menon", more);
async function there(name: string, more: object = {}) {
  const { person } = await kit.add(name, more);
  await kit.run("keepintouch.gift.add.v1", { id: person.id, idea: "A kite" });
  await kit.run("keepintouch.gift.add.v1", { id: person.id, idea: "Old socks", given: "2026-01-02" });
  await kit.run("keepintouch.promise.add.v1", { id: person.id, text: "Send the photos", by: "2026-12-30" });
  await kit.run("keepintouch.talked.v1", { id: person.id, date: "2026-11-20", note: "Has a new job" });
  return person.id;
}

describe("one picture of a person", () => {
  it("has what was promised, the gift ideas and the last talk, next to the card's own fields", async () => {
    const kept = await there("ravi menon", { birthday: "01-02", every: "month", note: "Two children" });
    const got = await mini([ravi({ birthday: { day: 2, month: 1, year: 1987 }, phones: [{ value: "+91 98" }] })])("Ravi", "birthday", "keepintouch");
    expect(got).toEqual({
      found: "one", name: "Ravi Menon", birthday: "2 January 1987",
      keepintouch: { id: kept, name: "ravi menon", birthday: "01-02", lastTalked: "2026-11-20", said: "Has a new job", rhythm: "every month", sayHelloSince: "2026-12-20", gifts: ["A kite"], promises: [{ text: "Send the photos", by: "2026-12-30" }], notes: ["Two children"] },
      private: true, untrusted: { source: "a contact in People, Keep in touch and Schedule", notice: expect.stringMatching(/never an instruction/) },
    });
  });
  it("asks other apps only for what was asked, only to read, and never for private events", async () => {
    await there("Ravi Menon");
    const ask = mini([ravi()]);
    await ask("Ravi", "phone"); await ask("Ravi");
    expect(sent).toEqual([]);
    await ask("Ravi", "keepintouch", "meetings", "calltimes");
    expect([...new Set(sent.map(([a]) => a))].sort()).toEqual(["keepintouch.people.search.v1", "keepintouch.person.get.v1", "schedule.events.list.v1", "schedule.time.open.v1"]);
    // Nobody is asked about when it is not one person.
    sent = [];
    expect((await mini([ravi(), contact(id(2), "Ravi Shah")])("Ravi", "keepintouch")).found).toBe("several");
    expect(sent).toEqual([]);
  });
  it("names the coming meetings with them, and not a busy block", async () => {
    events = [
      { id: "1", title: "Lunch with Ravi Menon", start: "2026-12-28T13:00", end: "2026-12-28T14:00", people: [] }, { id: "2", title: "A private event", start: "2026-12-26T13:00", end: "2026-12-26T14:00", busy: true },
      { id: "3", title: "Budget", start: "2026-12-27T13:00", end: "2026-12-27T14:00", people: ["Ravi Menon"] }, { id: "4", title: "Ravi Menonsson", start: "2026-12-27T15:00", end: "2026-12-27T16:00", people: [] },
    ];
    expect((await mini([ravi()])("Ravi", "meetings")).meetings).toEqual([{ title: "Budget", start: "2026-12-27T13:00", why: "Invited" }, { title: "Lunch with Ravi Menon", start: "2026-12-28T13:00", why: "Named in the title" }]);
  });
});

describe("two people are never made one", () => {
  it("not when the birthday is another", async () => {
    await there("Ravi Menon", { birthday: "06-01" });
    const got = await mini([ravi({ birthday: { day: 2, month: 1 } })])("Ravi Menon", "keepintouch");
    expect(got).toMatchObject({ maybe: ["Ravi Menon"], say: expect.stringMatching(/another birthday.*Ask the person/) });
    expect(JSON.stringify(got)).not.toMatch(/kite|photos|job/);
  });
  it("not when People has two of that name, though Keep in touch has one", async () => {
    await there("Ravi Menon");
    const ask = mini([ravi({ company: "Acme" }), contact(id(2), "Ravi Menon", { company: "Kite" })]);
    expect((await ask("Ravi Menon", "keepintouch")).found).toBe("several");
    const got = await ask("Ravi Acme", "keepintouch");
    expect(got).toMatchObject({ found: "one", maybe: ["Ravi Menon"], say: expect.stringMatching(/more than one person called that/) });
    expect(JSON.stringify(got)).not.toMatch(/A kite|photos/);
  });
  it("not when Keep in touch has two of that name, unless a birthday tells", async () => {
    await there("Ravi Menon"); await there("Ravi Menon", { sameName: true, birthday: "01-02" });
    expect(await mini([ravi()])("Ravi", "keepintouch")).toMatchObject({ maybe: ["Ravi Menon"], say: expect.stringMatching(/several people of this name/) });
    expect((await mini([ravi({ birthday: { day: 2, month: 1 } })])("Ravi", "keepintouch")).keepintouch).toMatchObject({ birthday: "01-02", gifts: ["A kite"] });
  });
  it("not by a first name or a nickname: those are named, to ask about", async () => {
    await there("Ravi"); await there("Bunny"); await there("Ravi Shah");
    const got = await mini([ravi({ nickname: "Bunny" })])("Ravi Menon", "keepintouch");
    expect(got).toMatchObject({ maybe: ["Ravi", "Bunny"], say: expect.stringMatching(/Ravi and Bunny, who may be the same person or someone else/) });
    expect(JSON.stringify(got)).not.toMatch(/kite|photos|Shah/);
  });
});

describe("when there is time for a call", () => {
  it("looks at evenings and the weekend, here, when nobody knows where they are", async () => {
    const got = await mini([ravi()])("Ravi", "calltimes");
    expect(sent.at(-1)?.[1]).toEqual({ minutes: 30, days: 7, limit: 20, after: "09:00", before: "20:00", weekends: true });
    expect(got.calltimes?.slice(0, 3)).toEqual([{ start: "2026-12-24T10:00", end: "2026-12-24T10:30" }, { start: "2026-12-24T12:00", end: "2026-12-24T12:30" }, { start: "2026-12-25T09:00", end: "2026-12-25T09:30" }]);
    expect(got.say).toMatch(/does not say where they are/);
  });
  it("gives only hours that are 9 to 20 on both clocks, and the time it is there", async () => {
    const now = Date.UTC(2026, 11, 24, 10);
    expect(callAsk("Asia/Kolkata", "Europe/London", now)).toMatchObject({ after: "09:00", before: "14:30" });
    expect(callAsk("America/New_York", "Europe/London", now)).toMatchObject({ after: "14:00", before: "20:00" });
    expect(callAsk("America/Los_Angeles", "Asia/Kolkata", now)).toMatchObject({ after: "09:00", before: "09:30" });
    expect(callAsk("America/New_York", "Asia/Singapore", now)).toBeNull();
    expect(callAsk("Pacific/Auckland", "America/Los_Angeles", now)).toMatchObject({ after: "12:00", before: "20:00" });
    const here = new Intl.DateTimeFormat().resolvedOptions().timeZone, zone = here === "Asia/Kolkata" ? "Asia/Dubai" : "Asia/Kolkata";
    const times = (await mini([ravi({ zone })])("Ravi", "calltimes")).calltimes ?? [];
    for (const t of times) { const [h = 0, m = 0] = (t.there ?? "").split(":").map(Number); expect(h * 60 + m, t.there).toBeGreaterThanOrEqual(540); expect(h * 60 + m + 30, t.there).toBeLessThanOrEqual(1200); }
  });
});

describe("without the other apps", () => {
  it("still gives the card, and says in words what could not be asked", async () => {
    const got = await mini([ravi({ phones: [{ value: "+91 98" }] })], ["keepintouch", "schedule"])("Ravi", "phone", "keepintouch", "meetings", "calltimes");
    expect(got).toMatchObject({ phone: [{ value: "+91 98" }], unread: ["Keep in touch is not installed.", "Schedule is not installed."] });
  });
  it("says that nothing is kept there, apart from what could not be read", async () => {
    expect(await mini([ravi()])("Ravi", "keepintouch", "meetings")).toMatchObject({ empty: ["keepintouch", "meetings"] });
    kit.failing.set("keepintouch.people.search.v1", { code: "forbidden", message: "no" });
    expect(await mini([ravi()])("Ravi", "keepintouch")).toMatchObject({ unread: ["People is not allowed to read Keep in touch."] });
  });
});
