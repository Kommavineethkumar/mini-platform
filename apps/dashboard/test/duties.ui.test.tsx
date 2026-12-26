// @vitest-environment happy-dom
// Duties and who is away, on Team today on the real App, over a small stand-in room (test/two-people.integration.test.tsx runs it on a real Portal).
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { BRIEFING_SOURCES, SCHEDULE_APP } from "../src/core/briefing";
import { coverFor, daysId, dutyId, handOver, turnsId, type DaysValue, type Duty, type DutyValue, type TurnsValue } from "../src/core/duties";
import { duties } from "../src/dutiesState";
import { Store } from "../src/store";
import { modal } from "../src/ui/ctx";
import { audience } from "../src/ui/Redacted";
import { FakeRoom } from "./fakeRoom";
import { button, decl, key, labHost, mountLab, press, settle } from "./labKit";

const H = vi.hoisted(() => ({ collab: undefined as unknown, aud: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return H.aud; }, get collab() { return H.collab; }, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...H.aud, surface: "dashboard" }) } };
});

const NOW = new Date(2026, 0, 14, 10, 30), HERE = Intl.DateTimeFormat().resolvedOptions().timeZone; // a Wednesday
const scopeOf = (ws = "w1", canWrite = true, kind = "workspace") => ({ kind, key: `${kind}:${ws}`, workspaceId: ws, account: "acc", orgId: "org", label: { workspace: "Studio" }, role: canWrite ? "member" : "viewer", capabilities: { canRead: true, canWrite, canArrange: canWrite, isPersonal: kind === "personal" }, self: { id: "me", name: "Asha" } });
const team = [{ id: "me", name: "Asha" }, { id: "ben", name: "Ben" }, { id: "cleo", name: "Cleo" }, { id: "sam", name: "Sam" }];
let room: FakeRoom, opens: number, scope: ReturnType<typeof scopeOf>, answers: Record<string, unknown>;
const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;

beforeAll(async () => { await Promise.all([import("../src/ui/DutyDialog"), import("../src/ui/Notices"), import("../src/ui/TeamToday")]); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  scope = scopeOf(); opens = 0; room = new FakeRoom(scope); answers = { "teamboard.project.people.v1": { people: team } };
  H.collab = {
    scope: () => scope, onScope: () => () => {},
    room: async (name: string) => { if (name !== "duties") return new Promise(() => {}); opens++; room.readOnly = !scope.capabilities.canWrite; return room; },
  };
});
afterEach(() => { vi.restoreAllMocks(); render(null, root); store?.dispose(); store = undefined; modal.value = null; H.aud = {}; audience.value = {}; (document.activeElement as HTMLElement | null)?.blur?.(); vi.useRealTimers(); });

const mount = async (o: { team?: boolean; checkins?: boolean } = {}) => {
  vi.spyOn(Store.prototype, "orgWorkspace").mockReturnValue(o.team !== false);
  const host = labHost([decl(SCHEDULE_APP, BRIEFING_SOURCES.meetings.widget), ...(o.checkins ? [decl("dev.mini.checkin", "latest")] : [])], { answers } as never);
  const m = await mountLab(root, { host });
  store = m.store; await settle(); return { ...m, host };
};
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v === null || v === undefined) throw new Error(`no ${what}`); return v; };
const now = async (f: () => void) => { await act(async () => f()); await settle(); };
const people = (...ids: string[]) => ids.map((id) => ({ ...must(team.find((p) => p.id === id)), team: true as const }));
const put = (k: string, title: string, ids: string[], o: Partial<DutyValue> = {}, by = "ben") => room.put(dutyId(k), { title, people: people(...ids), every: "week", start: "2026-01-12", zone: HERE, name: "Ben", ...o }, by);
const turns = (k: string) => (room.get(turnsId(k))?.value as TurnsValue | undefined)?.turns ?? {};
const card = () => root.querySelector<HTMLElement>('[data-testid="team-today"]');
const lines = () => [...(card()?.querySelectorAll<HTMLElement>(".du-say") ?? [])].map((l) => l.textContent);
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((x) => x.textContent);
const item = async (name: string) => { await now(() => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === name), name).click()); };
const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]');
const type = (v: string) => act(async () => { const i = must(sheet()?.querySelector<HTMLInputElement>('[name="duty-title"]')); i.focus(); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });
const choose = async (label: string, v: string) => { await now(() => {
  const s = must([...sheet()?.querySelectorAll("select") ?? []].find((x) => x.getAttribute("aria-label") === label || (x.id && sheet()?.querySelector(`label[for="${x.id}"]`)?.textContent === label)), label);
  s.value = v; s.dispatchEvent(new Event("change", { bubbles: true }));
}); };
const inOrder = () => [...sheet()?.querySelectorAll(".du-who") ?? []].map((x) => x.textContent);
const toast = () => store?.toastText.value;
const why = () => card()?.querySelector(".du-why")?.textContent;

it("a personal workspace shows nothing and opens no room", async () => {
  await mount({ team: false });
  expect([card(), opens]).toEqual([null, 0]);
});

it("says whose turn it is, mine first, and folds after three", async () => {
  put("a", "Bug triage", ["ben", "me"]); put("b", "Release", ["cleo", "ben"], { every: "day", start: "2026-01-14" }); put("c", "Support", ["me", "ben"]); put("d", "Welcome", ["sam"]);
  await mount();
  expect(lines()).toEqual(["Your turn: Support until Monday, then Ben", "Bug triage: Ben until Monday, then you", "Release: Cleo today, then Ben"]);
  await press("Show all 4 duties");
  expect(lines()[3]).toBe("Welcome: Sam");
  vi.setSystemTime(new Date(2026, 0, 19, 0, 1));
  await now(() => { must(store).minute.value = Date.now(); });
  expect(lines().slice(0, 2)).toEqual([expect.stringMatching(/^Your turn: Bug triage until \D*26\D*, then Ben$/), "Release: Ben today, then Cleo"]);
});

it("hands one turn over in one press, everyone reads for whom, and Undo takes it back", async () => {
  put("c", "Support", ["me", "ben", "cleo"]);
  await mount();
  await press("More for Support");
  expect(items()).toEqual(["Swap with Ben", "Hand this turn to Ben", "Hand this turn to Cleo", "Change…", "Remove for everyone"]);
  await item("Hand this turn to Cleo");
  expect(lines()).toEqual(["Support: Cleo, for you, until Monday, then Ben"]);
  expect(toast()).toBe("Cleo has Support until Monday. Everyone in Studio sees it.");
  expect(turns("c")).toEqual({ "2026-01-12": handOver({ id: "cleo", name: "Cleo", team: true }, "week") });
  await press("Undo");
  expect([lines(), toast(), turns("c")]).toEqual([["Your turn: Support until Monday, then Ben"], "Support is as it was.", {}]);
});

it("swaps with the next person in one write, and giving it back takes both halves back", async () => {
  put("c", "Support", ["me", "ben", "cleo"]);
  await mount();
  await press("More for Support"); await item("Swap with Ben");
  expect(room.writes.length).toBe(1);
  expect(lines()).toEqual(["Support: Ben, for you, until Monday, then you"]);
  expect(toast()).toMatch(/^You and Ben swapped turns: Ben until Monday, you from /);
  await press("More for Support");
  expect(items()).toContain("Take this turn");
  await item("Take this turn");
  expect(lines()[0]).toMatch(/^Your turn: Support until .+, then Cleo$/); // hers again, and still Ben's of next week
  await press("Undo");
  await now(() => room.put(dutyId("c"), { ...(room.get(dutyId("c"))?.value as object), people: people("ben", "me", "cleo") }));
  // By the order it is Ben's own by now: nothing is said of whom it is for.
  expect(lines()).toEqual(["Support: Ben until Monday, then you"]);
});

it("a press that comes second says who has it now, on the duty, and writes nothing over it", async () => {
  put("c", "Support", ["ben", "cleo", "me"]);
  await mount();
  await press("More for Support");
  // Ben gives his turn to Sam between the menu and the press; the room's word reaches this page only with the refusal.
  const take = room.update.bind(room);
  vi.spyOn(room, "update").mockImplementationOnce(async (id, v, o) => { room.put(turnsId("c"), { turns: { "2026-01-12": handOver({ id: "sam", name: "Sam" }, "week") }, name: "Ben" }); return take(id, v, o); });
  await item("Take this turn");
  expect(why()).toBe("Someone was first: Sam has this turn now, so nothing more was changed.");
  expect(lines()).toEqual(["Support: Sam, for Ben, until Monday, then Cleo"]);
  // Pressed again, it is taken: they saw who had it.
  await press("More for Support"); await item("Take this turn");
  expect([lines(), why()]).toEqual([["Your turn: Support for Ben until Monday, then Cleo"], undefined]);
});

it("another turn that somebody hands over at the same moment stands beside mine", async () => {
  put("c", "Support", ["ben", "cleo", "me"]);
  await mount();
  await press("More for Support");
  const take = room.update.bind(room);
  vi.spyOn(room, "update").mockImplementationOnce(async (id, v, o) => { room.put(turnsId("c"), { turns: { "2026-01-19": handOver({ id: "sam", name: "Sam" }, "week") }, name: "Cleo" }); return take(id, v, o); });
  await item("Take this turn");
  expect(Object.entries(turns("c")).map(([d, h]) => `${d} ${h.to.name}`).sort()).toEqual(["2026-01-12 Asha", "2026-01-19 Sam"]);
});

it("a refused write leaves the duty as it is and says so there; hand-overs that are over go with the next write", async () => {
  put("c", "Support", ["me", "ben"], { start: "2025-12-29" });
  room.put(turnsId("c"), { turns: { "2025-12-29": handOver({ id: "ben", name: "Ben" }, "week") }, name: "Ben" });
  await mount();
  room.refuse = ["network"];
  await press("More for Support"); await item("Swap with Ben");
  expect([lines(), why()]).toEqual([["Your turn: Support until Monday, then Ben"], "Your change was not saved. Try again."]);
  await press("More for Support"); await item("Hand this turn to Ben");
  expect(Object.keys(turns("c"))).toEqual(["2026-01-12"]);
});

it("a viewer reads it all and has nothing to press", async () => {
  scope = scopeOf("w1", false);
  put("c", "Support", ["ben", "cleo"]);
  await mount();
  expect(lines()).toEqual(["Support: Ben until Monday, then Cleo"]);
  expect([button("More for Support"), card()?.querySelector(".du-line button")]).toEqual([undefined, null]);
  const d = must(duties(must(store)).find("c")) as Duty;
  expect(await duties(must(store)).hand(d, d.turn, { id: "me", name: "Asha" })).toBe("You can no longer change these duties, so nothing was saved.");
  expect(room.writes).toEqual([]);
});

it("adds a duty with the keyboard's place kept, and says what the choice comes to", async () => {
  await mount();
  await press("More for Team today"); await item("Add a duty that goes round…");
  await press("Add");
  expect(sheet()?.textContent).toContain("Give the duty a name first.");
  await type("Support"); await press("Add");
  expect(sheet()?.textContent).toContain("Choose who takes turns first.");
  for (const id of ["ben", "cleo", "me"]) await choose("Add a person", id);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Add a person");
  expect(inOrder()).toEqual(["Ben", "Cleo", "Asha (you)"]);
  await choose("Changes", "day");
  expect(sheet()?.textContent).toContain("Ben has it today, then Cleo.");
  await choose("Changes", "2weeks"); await choose("On", "4");
  await press("Add");
  expect([sheet(), toast()]).toEqual([null, "Support is added. Everyone in Studio sees whose turn it is."]);
  expect(room.writes[0]?.value).toEqual({ title: "Support", people: people("ben", "cleo", "me"), every: "2weeks", start: "2026-01-08", zone: HERE, name: "Asha" });
});

it("changes the order, passes a running turn on, and Undo puts it back", async () => {
  put("c", "Support", ["ben", "cleo", "me"], { start: "2026-01-05" }); // Cleo's week now
  await mount();
  await press("More for Support"); await item("Change…");
  expect(inOrder()).toEqual(["Cleo", "Asha (you)", "Ben"]);
  expect(sheet()?.textContent).toContain("Cleo has it now until Monday, then you. It changes at midnight in");
  await press("Move Ben up");
  expect([inOrder(), document.activeElement?.getAttribute("aria-label")]).toEqual([["Cleo", "Ben", "Asha (you)"], "Move Ben up"]);
  await press("Take Cleo out");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Take Ben out");
  expect(sheet()?.textContent).toContain("Ben has it now until Monday, then you.");
  await press("Save");
  expect([sheet(), lines(), toast()]).toEqual([null, ["Support: Ben until Monday, then you"], "Support is changed for everyone."]);
  await press("Undo");
  expect(lines()).toEqual(["Support: Cleo until Monday, then you"]);
});

it("two people change one duty: what I left alone takes theirs, mine waits for a second Save", async () => {
  put("c", "Support", ["ben", "cleo"]);
  await mount();
  await press("More for Support"); await item("Change…");
  await type("Help desk");
  const cur = room.get(dutyId("c"))?.value as DutyValue;
  await now(() => room.put(dutyId("c"), { ...cur, people: people("ben", "me", "cleo"), did: "changed" }));
  await press("Save");
  expect(sheet()?.querySelector('[role="alert"]')?.textContent).toBe("Ben just changed this duty too. What you left alone shows as it is now. Save again to keep yours.");
  expect(inOrder()).toEqual(["Ben", "Asha (you)", "Cleo"]);
  await press("Save");
  expect(lines()).toEqual(["Help desk: Ben until Monday, then you"]);
});

it("other days end the turns handed over, and the sheet says so first; a removed duty comes back with its turns", async () => {
  put("c", "Support", ["ben", "cleo"]); room.put(turnsId("c"), { turns: { "2026-01-12": handOver({ id: "sam", name: "Sam" }, "week") }, name: "Ben" });
  await mount();
  await press("More for Support"); await item("Change…");
  expect(sheet()?.textContent).toContain("Sam has it now, for Ben, until Monday, then Cleo.");
  await choose("On", "3");
  expect(sheet()?.textContent).toContain("Turns that were handed over so far end with this change.");
  await press("Cancel");
  await press("More for Support"); await item("Remove for everyone");
  expect(lines()).toEqual([]);
  await now(() => room.drop(turnsId("c")));
  await press("Undo");
  expect(lines()).toEqual(["Support: Sam, for Ben, until Monday, then Cleo"]);
});

it("offline: Undo brings a removed one back, though its removal has not been sent", async () => {
  put("c", "Support", ["ben", "cleo"]);
  await mount();
  await now(() => { room.status = "offline"; room.say("status"); });
  await press("More for Support"); await item("Remove for everyone");
  await press("Undo");
  expect(room.get(dutyId("c"))?.value).toMatchObject({ title: "Support" });
});

it("who is away: one quiet line, and by the duty when the name can only be theirs", async () => {
  answers["schedule.events.list.v1"] = { events: [], away: [{ person: "Ben", from: "2026-01-13", to: "2026-01-18", cover: "Sam" }, { person: "Rico", from: "2026-01-14", to: "2026-01-14" }] };
  put("c", "Support", ["ben", "cleo", "me"]);
  await mount();
  expect(card()?.querySelector(".du-away")?.textContent).toBe("Away: Ben until Monday, Sam covers; Rico today");
  expect(card()?.querySelector(".du-note")?.textContent).toBe("Ben is away until Monday.Hand it to Sam");
  await press("Hand this turn of Support to Sam");
  expect([lines(), card()?.querySelector(".du-note")]).toEqual([["Support: Sam, for Ben, until Monday, then Cleo"], null]);
});

it("who has the work of somebody who is away, in a line that leads to Check-ins, which is asked for nobody else", async () => {
  answers["schedule.events.list.v1"] = { events: [], away: [{ person: "Ben", from: "2026-01-13", to: "2026-01-18" }] };
  answers["checkin.handovers.list.v1"] = { known: true, handovers: [{ name: "Ben", back: "2026-01-19", lines: [{ text: "Book the room", state: "has", who: "Asha", yours: true }, { text: "Pay the invoice", state: "nobody" }] }, { name: "Cleo", back: "2026-01-30", lines: [{ text: "Plan", state: "nobody" }] }] };
  const { host } = await mount({ checkins: true });
  const work = () => [...(card()?.querySelectorAll<HTMLElement>(".du-handed button") ?? [])];
  expect(work().map((b) => b.textContent)).toEqual(["Ben’s work: 1 with you, 1 with nobody"]);
  await now(() => must(work()[0]).click());
  expect(host.opened.at(-1)).toMatchObject({ app: "dev.mini.checkin", view: "main" });
});

it("asks Check-ins nothing while nobody is away, or where it is not installed", async () => {
  answers["checkin.handovers.list.v1"] = { known: true, handovers: [{ name: "Ben", back: "2026-01-19", lines: [{ text: "Plan", state: "nobody" }] }] };
  const asked = (h: { reads: { action: string }[] }) => h.reads.filter((r) => r.action === "checkin.handovers.list.v1").length;
  answers["schedule.events.list.v1"] = { events: [], away: [] };
  expect(asked((await mount({ checkins: true })).host)).toBe(0);
  await act(async () => { render(null, root); }); store?.dispose();
  answers["schedule.events.list.v1"] = { events: [], away: [{ person: "Ben", from: "2026-01-13", to: "2026-01-18" }] };
  expect([asked((await mount()).host), card()?.querySelector(".du-handed")]).toEqual([0, null]);
});

const notes = () => [...(card()?.querySelectorAll<HTMLElement>(".du-note") ?? [])].map((l) => l.textContent);
const covered = () => Object.entries((room.get(daysId("c"))?.value as DaysValue | undefined)?.days ?? {}).map(([d, c]) => `${d} ${c.to.name}`);
const awaySays = (...away: object[]) => { answers["schedule.events.list.v1"] = { events: [], away }; };
const asha = (o: object = {}) => ({ person: "Asha", yours: true, from: "2026-01-15", to: "2026-01-16", ...o }), ben = (o: object = {}) => ({ person: "Ben", from: "2026-01-15", to: "2026-01-16", ...o });

it("only the days that are missing are taken: everyone reads who has which, it goes back by itself, and Undo works", async () => {
  awaySays(ben()); put("c", "Support", ["ben", "cleo", "me"]);
  await mount();
  expect(lines()).toEqual(["Support: Ben until Monday, then Cleo"]);
  expect(notes()).toEqual(["Ben is away tomorrow and Friday.Hand them to CleoTake those days"]);
  await press("Take tomorrow and Friday of Support");
  expect(covered()).toEqual(["2026-01-15 Asha", "2026-01-16 Asha"]);
  expect(turns("c")).toEqual({});
  expect([lines(), notes(), toast()]).toEqual([["Support: Ben until Monday, then Cleo"], ["You cover tomorrow and Friday."], "You have Support tomorrow and Friday, then Ben again. Everyone in Studio sees it."]);
  await press("Undo");
  expect([covered(), toast(), notes()[0]]).toEqual([[], "Support is as it was.", expect.stringMatching(/^Ben is away/)]);
  await now(() => { const b = must(button("Hand tomorrow and Friday of Support to Cleo")); b.focus(); b.click(); });
  expect(notes()).toEqual(["Cleo covers tomorrow and Friday."]);
  expect(card()?.contains(document.activeElement)).toBe(true); // the button is gone; the keyboard is not
  vi.setSystemTime(new Date(2026, 0, 15, 9)); await now(() => { must(store).minute.value = Date.now(); });
  expect([lines(), notes()]).toEqual([["Support: Cleo, for Ben, until Saturday, then Ben"], []]);
  vi.setSystemTime(new Date(2026, 0, 17, 9)); await now(() => { must(store).minute.value = Date.now(); });
  expect([lines(), notes()]).toEqual([["Support: Ben until Monday, then Cleo"], []]);
});

it("whom they named covers is suggested first and alone; anybody who is there can be chosen from the menu, and the days go back", async () => {
  awaySays(ben({ cover: "Sam" }), { person: "Cleo", from: "2026-01-16", to: "2026-01-16" }); put("c", "Support", ["ben", "cleo", "me"]);
  await mount();
  expect(notes()).toEqual(["Ben is away tomorrow and Friday.Hand them to Sam"]);
  await press("More for Support");
  // Cleo is away then too, so nobody hands her those days.
  expect(items().filter((x) => /tomorrow/.test(x ?? ""))).toEqual(["Take tomorrow and Friday"]);
  await item("Take tomorrow and Friday");
  await press("More for Support");
  await item("Give tomorrow and Friday back to Ben");
  expect([covered(), toast()]).toEqual([[], "Ben has Support tomorrow and Friday again."]);
});

it("my own days: I hand them over, and read who covers for me; the next turn too", async () => {
  awaySays(asha(), ben({ from: "2026-01-20", to: "2026-01-20" })); put("c", "Support", ["me", "ben", "cleo"]);
  await mount();
  expect(notes()).toEqual(["You are away tomorrow and Friday.Hand them to Ben", "Ben is away Tuesday, in the next turn.Hand it to CleoTake that day"]);
  await press("Hand tomorrow and Friday of Support to Ben");
  await press("Hand Tuesday of Support to Cleo");
  expect(notes()).toEqual(["Ben covers for you tomorrow and Friday.", "Cleo covers Tuesday, in the next turn."]);
  expect(covered()).toEqual(["2026-01-15 Ben", "2026-01-16 Ben", "2026-01-20 Cleo"]);
});

it("somebody was first: the second is told who has which days, and nothing is written over", async () => {
  awaySays(ben()); put("c", "Support", ["ben", "cleo", "me"]);
  await mount();
  const take = room.update.bind(room), first = (id: string, v: unknown) => vi.spyOn(room, "update").mockImplementationOnce(async (i, x, o) => { room.put(id, v); return take(i, x, o); });
  first(daysId("c"), { days: { "2026-01-16": coverFor({ id: "cleo", name: "Cleo" }, "ben") }, name: "Cleo" });
  await press("Take tomorrow and Friday of Support");
  expect(why()).toBe("Someone was first: Cleo has Friday now, so nothing more was changed.");
  expect([covered(), notes()[0]]).toEqual([["2026-01-16 Cleo"], "Ben is away tomorrow.Hand it to CleoTake that day"]);
  // The whole turn went to Sam while the days were taken: the days do not come back with it.
  first(turnsId("c"), { turns: { "2026-01-12": handOver({ id: "sam", name: "Sam" }, "week") }, name: "Ben" });
  await press("Take tomorrow of Support");
  expect(why()).toBe("Someone was first: Sam has this turn now, so nothing more was changed.");
  expect([covered(), lines()]).toEqual([["2026-01-16 Cleo"], ["Support: Sam, for Ben, until Monday, then Cleo"]]);
});

it("claims nothing of who is away offline, without an answer, or where the answer holds private time; a viewer reads only", async () => {
  awaySays(ben()); put("c", "Support", ["ben", "cleo", "me"]); scope = scopeOf("w1", false);
  await mount();
  expect([notes(), card()?.querySelector(".du-line button")]).toEqual([["Ben is away tomorrow and Friday."], null]);
  await now(() => { room.status = "offline"; room.say("status"); });
  expect(notes()).toEqual([]);
  await now(() => { room.status = "live"; room.say("status"); });
  expect(notes().length).toBe(1);
  for (const said of [{ events: [], away: [ben()], private: true }, null, { events: [], away: [ben({ from: "x" })] }]) {
    answers["schedule.events.list.v1"] = said;
    vi.setSystemTime(Date.now() + 6 * 60_000); await now(() => { must(store).minute.value = Date.now(); }); await settle();
    expect([notes(), lines()]).toEqual([[], ["Support: Ben until Monday, then Cleo"]]);
  }
});

it("somebody else's arrangement is said once to the one who is away", async () => {
  put("c", "Support", ["me", "ben"]);
  await mount();
  await now(() => room.put(daysId("c"), { days: { "2026-01-15": coverFor({ id: "ben", name: "Ben" }, "me") }, name: "Ben" }));
  expect(must(store).announce.value).toBe("Support: Ben covers for you tomorrow.");
  await now(() => room.put(daysId("c"), { days: { "2026-01-14": coverFor({ id: "ben", name: "Ben" }, "me") }, name: "Ben" }));
  expect([must(store).announce.value, lines()]).toEqual(["Support: Ben covers for you today.", ["Support: Ben, for you, until tomorrow, then you"]]);
});

it("two people of one name: the away line stays, the duty says nothing of it", async () => {
  answers["schedule.events.list.v1"] = { events: [], away: [{ person: "Ben", from: "2026-01-13", to: "2026-01-18" }] };
  answers["teamboard.project.people.v1"] = { people: [...team, { id: "ben2", name: "Ben" }] };
  put("c", "Support", ["ben", "cleo"]);
  await mount();
  expect([card()?.querySelector(".du-away")?.textContent, card()?.querySelector(".du-note")]).toEqual(["Away: Ben until Monday", null]);
});

it("somebody who left the team is named, their turn can be handed over, and they come out of the order in one press", async () => {
  answers["teamboard.project.people.v1"] = { people: team.filter((p) => p.id !== "ben") };
  put("c", "Support", ["ben", "cleo", "me"]);
  await mount();
  expect(card()?.querySelector(".du-note")?.textContent).toBe("Ben is no longer in Studio.Hand it to Cleo");
  await press("More for Support"); await item("Take Ben out of the order");
  expect([lines(), card()?.querySelector(".du-note")]).toEqual([["Support: Cleo until Monday, then you"], null]);
});

it("an unknown team, a failing room write for a new duty and Escape keep what was typed", async () => {
  delete answers["teamboard.project.people.v1"];
  await mount();
  await press("More for Team today"); await item("Add a duty that goes round…");
  expect(sheet()?.textContent).toContain("Mini could not read who is in the team from Board");
  await type("Support"); await choose("Add a person", "me");
  room.refuse = ["network"];
  await press("Add");
  expect(sheet()?.querySelector('[role="alert"]')?.textContent).toBe("Your change was not saved. Try again.");
  await key(must(sheet()), "Escape");
  await press("More for Team today"); await item("Add a duty that goes round…");
  expect([sheet()?.querySelector<HTMLInputElement>('[name="duty-title"]')?.value, inOrder()]).toEqual(["Support", ["Asha (you)"]]);
  await press("Add");
  expect(lines()).toEqual(["Your turn: Support"]);
});

it("asks Schedule for the days a turn can reach only once the team has a duty", async () => {
  const ask = vi.spyOn(Store.prototype, "readOther"), asked = () => ask.mock.calls.filter((c) => c[0] === "schedule.events.list.v1").map((c) => c[1]);
  await mount();
  expect(asked()).toEqual([{ from: "2026-01-14", to: "2026-01-14", limit: 100 }]);
  await now(() => put("c", "Support", ["ben", "cleo"]));
  expect(asked().slice(1)).toEqual([{ from: "2026-01-14", to: "2026-01-14", limit: 100 }, { from: "2026-01-14", to: "2026-02-13", limit: 1 }]);
});
