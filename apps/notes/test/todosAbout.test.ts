// The open to-dos that name someone on an event (`notes.todos.about.v1`): whose a line is, what leaves, and who may ask.
import { describe, expect, it } from "vitest";
import { MEETING_KEY } from "../src/meeting/record";
import { aboutAsk, mayAskAbout, todoFor } from "../src/todos/about";
import { dayOf, openParamOf } from "../src/todos/model";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const people = ["Asha Rao", "Ben Ode"];
const schedule = { kind: "app", appId: "dev.mini.schedule" } as const;

describe("whose a to-do is", () => {
  it("reads the name it starts with, first or full, before a colon or after an @, and leaves the rest", () => {
    for (const [line, who, text] of [
      ["Asha: send the slides", "Asha Rao", "Send the slides"],
      ["**Asha Rao:** send the slides", "Asha Rao", "Send the slides"],
      ["@asha send the slides", "Asha Rao", "Send the slides"],
      ["@Asha Rao send the slides", "Asha Rao", "Send the slides"],
      ["@ben.ode, book the room", "Ben Ode", "Book the room"],
      ["Lena and Ben: book the room", "Ben Ode", "Lena and Ben: book the room"],
    ] as const) expect(todoFor(line, people), line).toEqual({ person: who, text });
  });
  it("is nobody's when the name is part of a word, another person's, or further on in the line", () => {
    for (const line of ["Ashanti: call back", "@Ashanti call back", "Asha Patel: call back", "Benchmarks: run them", "Send the slides to Asha", "Room for Asha: book it", "Send the slides"])
      expect(todoFor(line, people), line).toBeNull();
  });
  it("finds a name with an @ anywhere in the line, and keeps the words whole then", () => {
    for (const [line, who] of [
      ["Send the slides to @Asha", "Asha Rao"], ["Send slides @Asha", "Asha Rao"], ["Ask @Asha about leave", "Asha Rao"], ["Send the slides to @asha rao, then book", "Asha Rao"],
      ["Send the slides (@ben.ode)", "Ben Ode"], ["Lena: ask @Ben.", "Ben Ode"], ["Ask **@Asha** Monday", "Asha Rao"], ["Ask @Asha Monday", "Asha Rao"], ["@Lena ask @Asha", "Asha Rao"],
      ["Mail asha@example.com, then tell @Ben", "Ben Ode"], ["Ask Asha, then tell @Ben", "Ben Ode"],
    ] as const) expect(todoFor(line, people), line).toEqual({ person: who, text: line });
    // The name it starts with still says whose it is.
    expect(todoFor("Ben: send the slides to @Asha", people)).toEqual({ person: "Ben Ode", text: "Send the slides to @Asha" });
  });
  it("finds no @name in a mail or web address, or in a longer name", () => {
    for (const line of ["Mail info@asha", "Mail ben@asha.example", "Mail asha@example.com", "Read https://example.com/@asha", "Follow @asha@example.social", "Call @Ashanti back", "Call @Asha-Marie back", "Call @asha.k back", "Call @asha_k back",
      "Call @Asha Patel back", "Call @Asha Rao-Smith back", "Send it @ Asha"])
      expect(todoFor(line, people), line).toBeNull();
  });
  it("takes no first name that two of them have, only a full one", () => {
    const two = ["Asha Rao", "Asha Patel"];
    expect(todoFor("Asha: send the slides", two)).toBeNull();
    expect(todoFor("@Asha send the slides", two)).toBeNull();
    expect(todoFor("Asha: send the slides", ["Asha", "Asha Patel"])).toBeNull();
    expect(todoFor("Asha Patel: send the slides", two)).toEqual({ person: "Asha Patel", text: "Send the slides" });
    expect(todoFor("Send the slides to @Asha", two)).toBeNull();
    expect(todoFor("Send the slides to @Asha Patel", two)?.person).toBe("Asha Patel");
    expect(todoFor("@Asha Patel send the slides", two)).toEqual({ person: "Asha Patel", text: "Send the slides" });
  });
});

describe("notes.todos.about.v1", () => {
  it("answers open ones only, newest note first, with what opens the line and the day of the meeting", async () => {
    const { ctx, store } = fakeCtx();
    const review = await worker["notes.create.v1"]({ text: "Design review, 17 December 2026\n\n- [ ] Asha: send the slides\n- [x] Asha: done already\n- [ ] Book the room\n- [ ] Ashanti: call back" }, ctx);
    const plain = await worker["notes.create.v1"]({ text: "Trip\n- [ ] @Ben share the **map** 5 Jan" }, ctx);
    const gone = await worker["notes.create.v1"]({ text: "Gone\n- [ ] Asha: not this" }, ctx);
    await worker["notes.delete.v1"]({ id: gone.id }, ctx);
    for (const [id, at] of [[review.id, 1_000], [plain.id, 2_000]] as const) store.set(`note:${id}`, { ...(store.get(`note:${id}`) as object), updatedAt: at });
    store.set(MEETING_KEY, { meetings: [{ key: "ev@2026-12-17", series: "ev", start: 5, at: 6, noteId: review.id }] });
    ctx.actor = schedule;
    const got = await worker["notes.todos.about.v1"]({ people }, ctx);
    expect(got).toEqual({ todos: [
      { noteId: plain.id, note: "Trip", text: "Share the map 5 Jan", open: "1:@Ben share the **map** 5 Jan", person: "Ben Ode", date: dayOf(new Date()) },
      { noteId: review.id, note: "Design review, 17 December 2026", text: "Send the slides", open: "2:Asha: send the slides", person: "Asha Rao", date: "2026-12-17" },
    ] });
    expect(openParamOf(got.todos[1]?.open)).toEqual({ line: 2, text: "Asha: send the slides" });
    expect((await worker["notes.todos.about.v1"]({ people, limit: 1 }, ctx)).todos).toHaveLength(1);
  });
  it("is for Schedule and the person, never another app or an assistant working for either, and reads nothing for those", async () => {
    expect(mayAskAbout({ kind: "user" })).toBe(true);
    expect(mayAskAbout(schedule)).toBe(true);
    expect(mayAskAbout({ kind: "user" }, "run_1")).toBe(false);
    expect(mayAskAbout(undefined)).toBe(false);
    for (const [actor, task] of [[{ kind: "app", appId: "dev.mini.teamboard" }], [{ kind: "agent", appId: "dev.mini.schedule" }], [schedule, "run_1"]] as const) {
      const { ctx, calls } = fakeCtx();
      Object.assign(ctx, { actor, ...(task ? { task } : {}) });
      await expect(worker["notes.todos.about.v1"]({ people }, ctx)).rejects.toMatchObject({ code: "forbidden" });
      expect(calls).toEqual([]);
    }
  });
  it("needs one to twelve names", () => {
    for (const bad of [undefined, { people: [] }, { people: ["a", ""] }, { people: "Asha" }, { people: Array(13).fill("Asha") }]) expect(() => aboutAsk(bad as never)).toThrow(/1 to 12 names/);
    expect(aboutAsk({ people, limit: 999 })).toEqual({ people, limit: 50 });
  });
});
