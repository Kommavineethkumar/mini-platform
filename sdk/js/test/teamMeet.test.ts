// @vitest-environment happy-dom
// A team going through its shared records together: the rules, and what people see.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asJoined, isRunning, leftOf, markedLater, meetingValue, movedTo, newMeeting, readMeeting, stepFrom, sumOf, sumText, teamMeets, type Meeting } from "../src/teamMeet";
import { mountMeetings, type MeetTeam, type MeetView } from "../src/teamMeetView";
import { homeIn } from "../src/joinedRecords";
import type { KeptThing, TeamKept } from "../src/teamKept";
import type { TeamComment, TeamState } from "../src/teamRecords";

const NOW = 1_900_000_000_000, ASHA = { id: "asha", name: "Asha Rao" }, BEN = { id: "ben", name: "Ben Cole" };
const start = (ids = ["a", "b", "c"]) => newMeeting({ name: "Requests", table: "requests", ids, me: ASHA, now: NOW });
const kept = (value: unknown, rev = 1): KeptThing => ({ id: "m-1", value, by: "Asha", mine: true, rev });

describe("the rules of a meeting", () => {
  it("reads back what it keeps, and holds nothing of a record", () => {
    const m = markedLater(movedTo(start(), 1, NOW + 5), 1, true, NOW + 6), back = readMeeting(kept(meetingValue(m), 4), ["requests"]);
    expect(back).toEqual({ ...m, id: "m-1", rev: 4 });
    expect(Object.keys(meetingValue(m)).sort()).toEqual(["at", "began", "ids", "later", "lead", "moved", "name", "seen", "table", "v"]);
  });
  it("takes nothing on trust that a teammate's device wrote", () => {
    for (const bad of [null, "x", {}, { ids: [], began: 1, table: "requests" }, { ids: ["a"], began: 1, table: "wages" }, { ids: ["a"], began: "x", table: "requests" }]) expect(readMeeting(kept(bad), ["requests"])).toBeNull();
    const m = readMeeting(kept({ ids: ["a", "a", 5, "b"], began: 1, table: "requests", at: 99, seen: [0, 0, 7, "x"], later: "no", lead: 4, name: " \n " }), ["requests"]);
    expect(m).toMatchObject({ ids: ["a", "b"], at: 1, seen: [0], later: [], lead: { name: "Someone" }, name: "Meeting" });
    expect(readMeeting(kept({ ids: Array.from({ length: 900 }, (_, i) => `r${i}`), began: 1, table: "requests" }), ["requests"])?.ids).toHaveLength(200);
  });
  it("is over when it was ended, or when nobody moved it on for hours", () => {
    expect(isRunning(start(), NOW + 60_000)).toBe(true);
    expect(isRunning({ ...start(), ended: NOW + 1 }, NOW + 60_000)).toBe(false);
    expect(isRunning(start(), NOW + 5 * 3_600_000)).toBe(false);
  });
  it("steps over what was removed, and stops at both ends", () => {
    const m = start(["a", "b", "c", "d"]), there = (id: string) => id !== "b" && id !== "d";
    expect([stepFrom(m, 0, 1, there), stepFrom(m, 2, -1, there), stepFrom(m, 2, 1, there), stepFrom(m, 0, -1, there)]).toEqual([2, 0, null, null]);
  });
  it("leaves for next time what was put off and what nobody got to", () => {
    expect(leftOf(markedLater(movedTo(start(["a", "b", "c", "d"]), 1, NOW), 0, true, NOW))).toEqual(["a", "c", "d"]);
  });
  it("says what came of it, record by record", () => {
    const m = { ...markedLater(movedTo(movedTo(start(["a", "b", "c", "d", "x"]), 1, NOW), 2, NOW), 1, true, NOW) }, sum = sumOf(m, [{ id: "a", text: "Buy it", by: "Asha" }, { id: "b", text: "Ask\nagain", by: "Ben" }], (id) => id !== "x");
    expect(sum).toEqual({ decided: [{ id: "a", said: [{ text: "Buy it", by: "Asha" }] }, { id: "b", said: [{ text: "Ask\nagain", by: "Ben" }] }], later: ["b"], none: ["c"], missed: ["d"] });
    expect(sumText(m, sum, (id) => id.toUpperCase(), "3 May")).toBe("Requests\n3 May, led by Asha Rao\n\nDecided\n- A: Buy it (Asha)\n- B: Ask again (Ben)\n\nFor next time\n- B\n- D\n\nTalked about, nothing decided\n- C");
  });
  it("takes two that were made one as one: gone through once, with what was put off and talked about of both", () => {
    const m = markedLater(movedTo(start(["a", "b", "c", "d"]), 2, NOW), 2, true, NOW), home = (id: string) => (id === "c" ? "a" : id), now = asJoined(m, home), there = (id: string) => id !== "c";
    expect(now.ids).toEqual(["a", "b", "a", "d"]);
    expect([stepFrom(now, 1, 1, there), stepFrom(now, 2, -1, there), stepFrom(now, 0, 1, there)]).toEqual([3, 1, 1]);
    expect(leftOf(now)).toEqual(["a", "b", "d"]);
    expect(sumOf(now, [{ id: "a", text: "Buy it", by: "Asha" }], there)).toEqual({ decided: [{ id: "a", said: [{ text: "Buy it", by: "Asha" }] }], later: ["a"], none: [], missed: ["b", "d"] });
    // Nothing was joined, or it was taken back: the meeting is what it was.
    expect(asJoined(m, (id) => id)).toBe(m);
    expect(asJoined(m, () => undefined)).toBe(m);
  });
  it("says who is there in the room that is open anyway", () => {
    const set = vi.fn(), peers = [{ id: "ben", name: "Ben Cole", live: { meet: "m-1" } }, { id: "priya", name: "Priya" }, { id: "asha", name: "Asha Rao", live: { meet: "m-1" } }];
    let room: unknown;
    const meets = teamMeets({ onChange: () => () => {} } as unknown as TeamKept & { reset(): void }, () => room as never, () => "asha"), heard = vi.fn();
    meets.onChange(heard);
    meets.be("m-1");
    expect(set).not.toHaveBeenCalled();
    room = { presence: () => peers, setPresence: set };
    meets.came(); meets.came();
    expect(set.mock.calls).toEqual([[{ live: { meet: "m-1" } }]]);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(meets.there("m-1")).toEqual([{ id: "ben", name: "Ben Cole" }]);
    meets.be(null);
    expect(set).toHaveBeenLastCalledWith({ live: null });
  });
});

// ---- what people see

const roots: ShadowRoot[] = [], attach = Element.prototype.attachShadow;
let views: MeetView[] = [];
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(NOW);
  Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) { const r = attach.call(this, { ...init, mode: "open" }); roots.push(r); return r; };
});
afterEach(() => { for (const v of views) v.close(); views = []; roots.length = 0; Element.prototype.attachShadow = attach; document.body.replaceChildren(); vi.useRealTimers(); });
const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

/** What the Portal has, for everyone in the test. */
function portal() {
  const meets = new Map<string, { value: object; rev: number }>(), comments: (TeamComment & { who: string })[] = [], subs = new Set<() => void>(), present = new Map<string, string | null>();
  const records = ["a", "b", "c"].map((id, i) => ({ table: "requests", id, value: { title: { a: "Projector", b: "Chairs", c: "Heater" }[id] ?? id, createdAt: i } as Record<string, unknown>, at: NOW }));
  return { meets, comments, records, subs, present, tell: () => { for (const s of [...subs]) s(); } };
}
type Hub = ReturnType<typeof portal>;
function person(hub: Hub, me: { id: string; name: string }, o: { state?: Partial<TeamState>; may?: boolean } = {}) {
  let state = { using: "team", talk: true, opening: false, readOnly: false, offline: false, removed: false, ...o.state } as TeamState;
  const team = {
    state: () => state, onState: (cb: () => void) => { hub.subs.add(cb); return () => hub.subs.delete(cb); }, me: () => me, records: () => hub.records,
    comments: (_t?: string, id?: string) => hub.comments.map((c) => ({ ...c, id: homeIn(hub.records, c.id)?.id ?? c.id })).filter((c) => id === undefined || c.id === id).map((c) => ({ ...c, mine: c.who === me.id })),
    decide: vi.fn(async (table: string, id: string, text: string, meet: string) => { hub.comments.push({ key: `c${hub.comments.length}`, table, id, text, meet, by: me.name, who: me.id, mine: true, at: Date.now() }); hub.tell(); }),
    uncomment: vi.fn(async (key: string) => { hub.comments.splice(hub.comments.findIndex((c) => c.key === key), 1); hub.tell(); }),
    meets: {
      list: async () => [...hub.meets].map(([id, m]) => ({ id, value: m.value, by: "", mine: true, rev: m.rev })), may: () => o.may ?? !state.readOnly,
      save: async (id: string, value: object, rev = 0) => { if ((hub.meets.get(id)?.rev ?? 0) !== rev) throw new Error("Someone else changed this meeting first"); hub.meets.set(id, { value: JSON.parse(JSON.stringify(value)), rev: rev + 1 }); hub.tell(); },
      remove: async (id: string) => { hub.meets.delete(id); hub.tell(); }, onChange: (cb: () => void) => { hub.subs.add(cb); return () => hub.subs.delete(cb); },
      there: (id: string) => [...hub.present].filter(([who, at]) => at === id && who !== me.id).map(([who]) => ({ id: who, name: who === "asha" ? ASHA.name : BEN.name })), be: (id: string | null) => { if ((hub.present.get(me.id) ?? null) !== id) { hub.present.set(me.id, id); queueMicrotask(hub.tell); } }, came: () => {}, reset: () => {},
    },
  } as unknown as MeetTeam;
  const open = vi.fn(), view = mountMeetings(team, document, { words: { requests: { one: "request", many: "requests", title: "title" } }, tables: ["requests"], open }), root = roots[roots.length - 1] as ShadowRoot;
  views.push(view);
  const dock = () => root.querySelector(".dock") as HTMLElement, dialog = () => root.querySelector("dialog") as HTMLDialogElement;
  const names = (place: ParentNode = root) => [...place.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");
  const press = async (name: string) => {
    const b = [...root.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === name);
    if (!b) throw new Error(`No "${name}" among ${names().join(", ")}`);
    const e = new MouseEvent("click", { bubbles: true }); Object.defineProperty(e, "isTrusted", { value: true }); b.dispatchEvent(e);
    await settle();
  };
  const write = async (text: string) => { const box = root.querySelector("textarea") as HTMLTextAreaElement; box.value = text; box.dispatchEvent(new Event("input")); await settle(); };
  return { team, view, open, root, press, write, names, dock, text: () => (dock().hidden ? "" : dock().textContent ?? ""), dialog, to: (s: Partial<TeamState>) => { state = { ...state, ...s }; hub.tell(); } };
}
/** Asha started it over all three, and Ben joined. */
async function both(o: Parameters<typeof person>[2] = {}) {
  const hub = portal(), asha = person(hub, ASHA), ben = person(hub, BEN, o);
  await vi.advanceTimersByTimeAsync(1300); await settle();
  asha.view.offer()?.run(); await settle();
  await asha.press("Start");
  await ben.press("Join");
  return { hub, asha, ben };
}
const at = (hub: Hub) => [...hub.meets.values()][0]?.value as Meeting;

describe("a meeting, as people see it", () => {
  it("starts over what the list shows, and offers teammates to join", async () => {
    const hub = portal(), asha = person(hub, ASHA), ben = person(hub, BEN);
    await vi.advanceTimersByTimeAsync(1300);
    expect(asha.text()).toBe("");
    asha.view.listing({ table: "requests", ids: ["c", "a", "not here"], el: { isConnected: true, getClientRects: () => ({ length: 1 }) } });
    asha.view.listing({ table: "requests", ids: ["b"], el: { isConnected: true, getClientRects: () => ({ length: 0 }) } });
    expect(asha.view.offer()?.label).toBe("Start a meeting");
    asha.view.offer()?.run(); await settle();
    expect([...asha.root.querySelectorAll("label.pick")].map((l) => l.textContent)).toEqual(["The requests on the list now2", "All requests3"]);
    await asha.press("Start");
    expect(asha.dialog().open).toBe(false);
    expect(at(hub).ids).toEqual(["c", "a"]);
    expect(asha.open).toHaveBeenLastCalledWith("requests", "c");
    expect(asha.text()).toContain("You lead. Everyone who has this app open can join.");
    expect(ben.text()).toContain("Asha Rao is going through 2 requests");
    expect(ben.open).not.toHaveBeenCalled();
    await ben.press("Not now");
    expect(ben.text()).toBe("");
    expect(ben.view.offer()?.label).toBe("Join the meeting");
    ben.view.offer()?.run(); await settle();
    expect(ben.open).toHaveBeenLastCalledWith("requests", "c");
  });
  it("brings everyone along, and leaves alone who is writing or looking at something else", async () => {
    const { asha, ben } = await both();
    await asha.press("Next");
    expect(ben.open).toHaveBeenLastCalledWith("requests", "b");
    expect(ben.text()).toContain("2 of 3");
    await ben.write("Buy ten");
    await asha.press("Next");
    expect(ben.open).toHaveBeenLastCalledWith("requests", "b");
    expect(ben.text()).toContain("Asha moved on to Heater.");
    await ben.press("Save decision");
    expect(ben.team.decide).toHaveBeenCalledWith("requests", "b", "Buy ten", expect.stringMatching(/^m-/));
    await ben.press("Go there");
    expect(ben.open).toHaveBeenLastCalledWith("requests", "c");
    ben.view.showing({ table: "requests", id: "c" }, "page");
    ben.view.showing(null, "page");
    const calls = ben.open.mock.calls.length;
    await asha.press("Back");
    expect(ben.open.mock.calls).toHaveLength(calls);
    await ben.press("Show it");
    expect(ben.open).toHaveBeenLastCalledWith("requests", "b");
    expect(ben.text()).toContain("Decided: Buy ten");
  });
  it("saves what stands in the box with the press that goes on, and takes a decision back", async () => {
    const { hub, asha } = await both();
    await asha.write("Rent one");
    await asha.press("Save and go on");
    expect(hub.comments.map((c) => [c.id, c.text])).toEqual([["a", "Rent one"]]);
    expect(at(hub)).toMatchObject({ at: 1, seen: [0, 1] });
    await asha.press("Back");
    await asha.press("Take back: Rent one");
    expect(hub.comments).toHaveLength(0);
  });
  it("ends with what was decided and what is left, which the next one starts with", async () => {
    const { hub, asha, ben } = await both();
    await asha.write("Rent one"); await asha.press("Save decision");
    await asha.press("Next"); await asha.press("Next time"); await asha.press("End meeting");
    expect(at(hub).ended).toBeGreaterThan(0);
    const said = asha.dialog().textContent ?? "";
    for (const x of ["2 of 3 requests gone through", "Decided", "Rent one", "For next time", "Chairs", "Heater"]) expect(said).toContain(x);
    expect(ben.text()).toContain("has ended");
    await ben.press("See what was decided");
    expect(ben.dialog().textContent).toContain("Rent one");
    await ben.press("Done");
    expect(ben.text()).toBe("");
    await asha.press("Done");
    asha.view.offer()?.run(); await settle();
    expect(asha.root.querySelector("label.pick")?.textContent).toMatch(/^Left from Requests, .*2$/);
    expect(asha.dialog().textContent).toContain("Earlier meetings");
  });
  it("goes on with two of its records made one, keeps what was decided about both, and gives each its place again when that is undone", async () => {
    const { hub, asha, ben } = await both(), row = (id: string) => hub.records.find((r) => r.id === id) as (typeof hub.records)[number], ids = () => asha.names(asha.dock());
    await asha.write("Rent one"); await asha.press("Save and go on");
    await ben.write("Ask for two prices");
    // Somebody joins the chairs into the projector while Ben is writing about them.
    const chairs = row("b"), was = row("a").value;
    row("a").value = { ...was, "~:joined": ["b"] }; hub.records.splice(1, 1); hub.tell(); await settle();
    expect(ben.text()).toContain("Projector");
    expect(ben.text()).not.toContain("somebody removed");
    expect(ben.root.querySelector("textarea")?.value).toBe("Ask for two prices");
    await ben.press("Save decision");
    expect(hub.comments.map((c) => [c.id, c.text])).toEqual([["a", "Rent one"], ["a", "Ask for two prices"]]);
    expect(asha.text()).toContain("Decided: Rent one");
    await asha.press("All 3");
    expect(ids().filter((x) => /^(Projector|Chairs|Heater)/.test(x))).toEqual(["ProjectorNow · Decided", "Heater", "Projector"]);
    await asha.press("Hide list");
    await asha.press("Next time");
    expect(asha.dock().querySelector("[data-key=later]")?.getAttribute("aria-pressed")).toBe("true");
    await asha.press("Next");
    expect(asha.open).toHaveBeenLastCalledWith("requests", "c");
    // What is kept still says which it began with.
    expect(at(hub)).toMatchObject({ ids: ["a", "b", "c"], at: 2, later: [1] });
    row("a").value = was; hub.records.splice(1, 0, chairs); hub.tell(); await settle();
    await asha.press("Back");
    expect(asha.open).toHaveBeenLastCalledWith("requests", "b");
    expect(asha.text()).toContain("Chairs");
  });
  it("can be led on by someone else, and two presses at once end where the first one went", async () => {
    const { hub, asha, ben } = await both();
    await ben.press("Lead from here");
    expect(at(hub).lead).toEqual(BEN);
    expect(asha.names(asha.dock())).not.toContain("Next");
    await ben.press("Next");
    expect(asha.open).toHaveBeenLastCalledWith("requests", "b");
    const m = [...hub.meets.values()][0]; if (m) { m.value = { ...m.value, at: 2, seen: [0, 1, 2] }; m.rev++; }
    await ben.press("Next time");
    expect(ben.root.querySelector(".error")?.textContent).toBe("");
    expect(ben.text()).toContain("3 of 3");
  });
  it("brings the others back to the record where somebody stayed to write, when they lead from there", async () => {
    const { hub, asha, ben } = await both();
    await ben.write("Ask for two prices");
    await asha.press("Next");
    expect(ben.text()).toContain("Asha moved on to");
    await ben.press("Save decision"); await ben.press("Lead from here");
    expect(at(hub)).toMatchObject({ lead: BEN, at: 0 });
    expect(ben.text()).not.toContain("moved on");
    expect(ben.text()).toContain("1 of 3");
    expect(asha.text()).toContain("1 of 3");
  });
  it("keeps what somebody was still writing when the meeting ended, until they save it or leave it out", async () => {
    const { hub, asha, ben } = await both();
    await ben.write("Rent one");
    await asha.press("End meeting");
    expect(ben.text()).toContain("What you wrote about Projector is not saved yet.");
    expect(ben.root.querySelector("textarea")?.value).toBe("Rent one");
    expect(asha.dialog().textContent).toContain("nothing decided");
    await ben.press("Save decision");
    expect(hub.comments).toHaveLength(1);
    expect(asha.dialog().textContent).toContain("Rent one");
    expect(ben.text()).not.toContain("not saved yet");
    await ben.press("See what was decided");
    expect(ben.dialog().textContent).toContain("Rent one");
  });
  it("lets go of what somebody was writing only when they say so", async () => {
    const { hub, asha, ben } = await both();
    await ben.write("Rent one");
    await asha.press("End meeting"); await ben.press("Leave it out");
    expect(ben.text()).toContain("See what came of it");
    expect(ben.root.querySelector("textarea")).toBeNull();
    expect(hub.comments).toHaveLength(0);
  });
  it("lets those who may only look follow, and nothing else", async () => {
    const { asha, ben } = await both({ state: { readOnly: true } });
    expect(ben.names(ben.dock())).toEqual(["All 3", "Leave", "Projector"]);
    expect(ben.root.querySelector("textarea")).toBeNull();
    expect(ben.view.offer()).toBeNull();
    await asha.press("Next");
    expect(ben.text()).toContain("Chairs");
  });
  it("asks nobody to join a meeting that everyone left without ending it, and still offers it above the app", async () => {
    const { hub } = await both(), cy = person(hub, { id: "cy", name: "Cy Lund" });
    await vi.advanceTimersByTimeAsync(1300); await settle();
    expect(cy.text()).toContain("Asha Rao is going through 3 requests");
    hub.present.clear(); hub.tell(); await settle();
    expect(cy.text()).toBe("");
    expect(cy.view.offer()?.label).toBe("Join the meeting");
  });

  it("keeps the words and their record in front of somebody who goes offline while writing", async () => {
    const { hub, asha, ben } = await both(), box = () => ben.root.querySelector("textarea");
    await ben.write("Rent one");
    ben.to({ offline: true }); await settle();
    expect(box()?.value).toBe("Rent one");
    expect(ben.text()).toContain("What you wrote stays here");
    expect(([...ben.root.querySelectorAll("button")].find((b) => b.textContent === "Save decision") as HTMLButtonElement).disabled).toBe(true);
    await asha.press("Next");
    ben.to({ offline: false }); await settle();
    expect(ben.text()).toContain("Asha moved on to Chairs");
    expect(box()?.value).toBe("Rent one");
    await ben.press("Save decision");
    expect(hub.comments).toMatchObject([{ id: "a", text: "Rent one" }]);
    // The meeting ended before they were back.
    await ben.write("And a spare");
    ben.to({ offline: true }); await asha.press("End meeting"); await settle();
    expect(box()?.value).toBe("And a spare");
    ben.to({ offline: false }); await ben.press("Save decision");
    expect(hub.comments).toMatchObject([{ id: "a" }, { id: "a", text: "And a spare" }]);
  });
  it("waits while there is no connection, and goes away with the shared records", async () => {
    const { asha, ben } = await both();
    ben.view.close();
    asha.to({ offline: true }); await settle();
    expect(asha.text()).toContain("You are offline.");
    expect(([...asha.root.querySelectorAll("button")].find((b) => b.textContent === "Next") as HTMLButtonElement).disabled).toBe(true);
    asha.to({ offline: false, using: "mine" }); await settle();
    expect(asha.text()).toBe("");
    expect(document.documentElement.hasAttribute("data-mini-meeting")).toBe(false);
  });
});
