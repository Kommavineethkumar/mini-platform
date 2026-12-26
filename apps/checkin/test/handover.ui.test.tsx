// @vitest-environment happy-dom
// Handing over before somebody is away, as each side sees it. With real people: two-people.handover.integration.test.tsx.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { askId } from "../src/askHelp";
import { answerId, handoverId, type AnswerValue, type HandoverValue, type HandValue, type Line } from "../src/handover";
import { type RoomValue, wayKey } from "../src/openBlockers";
import type { TalkValue } from "../src/replies";
import type { SignValue } from "../src/signoffs";
import { body, box, button, cap, click, fake, local, LOCAL, mount, must, post, request, reset, root, send, settle, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

// Wednesday noon; Monday is five days on.
const NOW = local(2026, 12, 16, 12), HOUR = 3_600_000, DAY = 24 * HOUR, MONDAY = "2026-12-21";
const asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" }, cara = { id: "u3", name: "Cara" }, me = { id: "me1", name: "Me" };
const feed = [post("b1", NOW - 3 * HOUR, body("- Demo", "", "- API keys"), ben), post("m1", NOW - DAY, body("- Plan", "", "- Legal review"), me)];
const mini = fake as unknown as Record<string, unknown>;
const ordinary = must(cap.getMockImplementation(), "the stand-in host"), plainRequest = must(request.getMockImplementation(), "the stand-in Portal"), plainCall = mini.call;
let hand: ReturnType<typeof makeRoom<HandValue>>, way: ReturnType<typeof makeRoom<RoomValue>>, signs: ReturnType<typeof makeRoom<SignValue>>, days: unknown, asked: unknown[], schedule: boolean;
const join = (viewer = false) => {
  hand = makeRoom<HandValue>("handover", { viewer }); way = makeRoom<RoomValue>("blockers", { viewer }); signs = makeRoom<SignValue>("signoffs", { viewer });
  joinRooms([way, hand, signs, makeRoom<TalkValue>("replies", { viewer })]);
};
const people = (...who: { id: string; name: string }[]) => who.map(p => ({ ...p, role: "member" }));
const begin = () => Object.assign(state, { context: SHARED, updates: feed, people: people(me, asha, ben, cara) });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  begin();
  asked = []; days = { events: [] }; schedule = true;
  cap.mockImplementation(async (name, op, a) => op === "set" ? void state.store.set(a.key, a.value) : name === "actions.invoke" ? { actions: [{ id: "teamboard.tasks.list.v1" }, ...(schedule ? [{ id: "schedule.day.v1" }] : [])] } : ordinary(name, op, a));
  request.mockImplementation(async (account, method, path, sent) => path.endsWith("/milestones") ? { milestones: [{ id: "m1", title: "Spring", status: "open" }] } : plainRequest(account, method, path, sent));
  mini.call = async (action: string, input: unknown) => { if (action !== "schedule.day.v1") return (plainCall as () => unknown)(); asked.push(input); return days; };
  join();
});
afterEach(async () => { await reset(); cap.mockImplementation(ordinary); request.mockImplementation(plainRequest); mini.call = plainCall; delete mini.collab; vi.useRealTimers(); vi.restoreAllMocks(); });

const line = (id: string, text: string, to?: { id: string; name: string }, n = 1): Line => ({ id, text, ...(to ? { to } : {}), n });
const puts = (by: { id: string; name: string }, lines: Line[], more: Partial<HandoverValue> = {}) => hand.put(handoverId(by.id), { kind: "handover", name: by.name, back: MONDAY, lines, ...more }, by.id, NOW - HOUR);
const says = (who: { id: string; name: string }, of: { id: string }, id: string, more: Partial<AnswerValue> = {}, by = who.id) => hand.put(answerId(id, who.id), { kind: "answer", who: of.id, line: id, n: 1, name: who.name, say: "have", ...more }, by, NOW - HOUR);
const inRoom = async (go: () => void) => { await act(async () => { go(); }); await settle(); };
const mine = () => hand.get(handoverId("me1"))?.value as HandoverValue | undefined;
const answer = (id: string) => hand.get(answerId(id, "me1"))?.value as AnswerValue | undefined;
const card = (who: string) => must(root.querySelector<HTMLElement>(`[data-hand="${who}"]`), `the card of ${who}`);
const title = (who: string) => must(card(who).querySelector<HTMLButtonElement>(".who-line"), "its line");
const row = (id: string) => must(root.querySelector<HTMLElement>(`[data-row="${id}"]`), `row ${id}`);
const names = (el: ParentNode) => [...el.querySelectorAll("button")].map(b => b.textContent);
const errors = () => [...root.querySelectorAll('[role="alert"]')].map(e => e.textContent).join(" ");
const put = async (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => { await act(async () => { el.value = value; el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); }); await settle(); };
const key = async (el: Element, name: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); await settle(); };
const day = () => must(root.querySelector<HTMLInputElement>('.hand-edit input[type="date"]'), "the day");
const lines = () => [...root.querySelectorAll<HTMLTextAreaElement>(".hand-line textarea")];
const takers = () => [...root.querySelectorAll<HTMLSelectElement>(".hand-line select")];
const at = <T,>(list: T[], i: number): T => must(list[i], `number ${i}`);
const startMenu = async () => { await click("More"); const item = must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(b => b.textContent === "Hand over before you are away"), "the menu item"); await act(async () => { item.click(); }); await settle(); };

it("starts with what is mine and open, shares only on a press that names who sees it, and asks each teammate", async () => {
  const KEYS = wayKey("u2", "api keys");
  way.put(askId(KEYS, "me1"), { kind: "ask", who: "u2", words: "api keys", name: "Ben", to: "me1", toName: "Me", on: "b1" }, "u2", NOW - HOUR);
  signs.put("l:m1:one", { kind: "line", on: "m1", title: "Legal text", name: "Ben" }, "u2", NOW - DAY);
  signs.put("s:l:m1:one~me1", { kind: "said", on: "m1", line: "l:m1:one", words: "Legal text", name: "Me", say: "not_ready" }, "me1", NOW - DAY);
  await mount(App);
  await startMenu();
  expect(document.activeElement).toBe(day());
  expect(lines().map(l => l.value)).toEqual(["In my way: Legal review", "Answer Ben about “API keys”", "Sign off “Legal text” for Spring"]);
  expect(root.textContent).toContain("Launch can read all of it.");
  expect(mine()).toBeUndefined();

  await click("Take out “In my way: Legal review”");
  expect(lines()).toHaveLength(2);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Take out “Answer Ben about “API keys””");
  await put(at(takers(), 0), "u1");
  // Enter goes on to the next line, and a list that is pasted is as many lines.
  await key(at(lines(), 1), "Enter");
  expect(document.activeElement).toBe(at(lines(), 2));
  await put(at(lines(), 2), "- Water the plants\n- Feed the cat");
  expect(lines().slice(2).map(l => l.value)).toEqual(["Water the plants", "Feed the cat"]);
  await click("Share with Asha and everyone else in Launch");
  expect(errors()).toContain("Choose the day you are back.");
  await put(day(), MONDAY);
  await put(must(root.querySelector<HTMLSelectElement>(".hand-edit > div > select"), "give the rest"), "u3");
  expect(mine()).toBeUndefined();
  await click("Share with Asha and Cara, and everyone else in Launch");
  expect(errors()).toBe("");
  expect(mine()).toMatchObject({ kind: "handover", name: "Me", back: MONDAY });
  expect(mine()?.lines.map(l => [l.text, l.to?.name, l.n])).toEqual([["Answer Ben about “API keys”", "Asha", 1], ["Sign off “Legal text” for Spring", "Cara", 1], ["Water the plants", "Cara", 1], ["Feed the cat", "Cara", 1]]);
  expect(root.querySelector(".hand-edit")).toBeNull();
  expect(title("me1").textContent).toContain("You hand over 4 things until Monday");
  expect(document.activeElement).toBe(title("me1"));
  // There is one for each person: it is changed, not begun again.
  await click("More");
  expect(document.body.textContent).not.toContain("Hand over before you are away");
});

it("shows a teammate what is handed to them on top, and takes each answer with one press", async () => {
  puts(asha, [line("a", "Book the room", me), line("b", "Send the invoice", me), line("c", "Something of Ben’s", ben)]);
  await mount(App);
  expect(title("u1").textContent).toContain("Asha hands you 2 things until Monday");
  expect(title("u1").getAttribute("aria-expanded")).toBe("true");
  expect(must(root.querySelector(".hands"), "the top").compareDocumentPosition(must(root.querySelector(".composer"), "the form")) & 4).toBeTruthy();
  expect(card("u1").textContent).not.toContain("Something of Ben’s");
  expect(card("u1").textContent).toContain("Everyone in Launch sees your answer.");
  expect(names(row("a"))).toEqual(["I have it", "I can’t"]);

  await click("I have it: “Book the room”");
  expect(answer("a")).toEqual({ kind: "answer", who: "u1", line: "a", n: 1, name: "Me", say: "have" });
  expect(row("a").textContent).toContain("You have it");
  expect(document.activeElement).toBe(button("Add a few words: “Book the room”"));
  await click("I can’t: “Send the invoice”");
  await click("Add a few words: “Send the invoice”");
  const words = must(row("b").querySelector("input"), "the box");
  expect(document.activeElement).toBe(words);
  await put(words, "I have no access to it");
  await key(words, "Enter");
  expect(answer("b")).toMatchObject({ say: "cant", words: "I have no access to it" });
  expect(row("b").textContent).toContain("You cannot take it: “I have no access to it”");
  expect(title("u1").textContent).toContain("You have 1 thing from Asha until Monday");

  // What came of it, with words typed and Done pressed in place of Send.
  await click("Add a few words: “Book the room”");
  await put(must(row("a").querySelector("input"), "the box"), "Room 4");
  await click("Done: “Book the room”");
  expect(answer("a")).toMatchObject({ say: "have", came: "done", words: "Room 4" });
  expect(row("a").textContent).toContain("You marked it done: “Room 4”");
  await click("Take back what you said: “Book the room”");
  expect(answer("a")).toEqual({ kind: "answer", who: "u1", line: "a", n: 1, name: "Me", say: "have" });
  await click("Show all 3");
  expect(row("c").textContent).toContain("Ben has not answered yet");
  expect(names(row("c"))).toEqual([]);
});

it("shows the writer each answer, and gives a refused line to somebody else", async () => {
  puts(me, [line("a", "Book the room", asha), line("b", "Send the invoice", ben)]);
  await mount(App);
  expect(title("me1").getAttribute("aria-expanded")).toBe("false");
  expect(title("me1").textContent).toContain("2 wait for an answer");
  await inRoom(() => { says(asha, me, "a"); });
  await inRoom(() => { says(ben, me, "b", { say: "cant", words: "On holiday too" }); });
  expect(root.querySelector(".hands > .sr-only[role=status]")?.textContent).toBe("Ben cannot take “Send the invoice”");
  expect(title("me1").textContent).toContain("1 taken, 1 with nobody");
  expect(row("a").textContent).toContain("Asha has it");
  expect(row("b").textContent).toContain("Ben cannot take it: “On holiday too”");
  await click("Give it to someone else: “Send the invoice”");
  expect([...row("b").querySelectorAll(".pick button")].map(b => b.textContent)).toEqual(["Asha", "Cara"]);
  await click("Cara");
  expect(mine()?.lines).toEqual([line("a", "Book the room", asha), line("b", "Send the invoice", cara, 2)]);
  expect(row("b").textContent).toContain("Cara has not answered yet");
  expect(row("a").textContent).toContain("Asha has it");
});

it("says what happened when the writer is back, and closes it for everyone with one press", async () => {
  puts(me, [line("a", "Book the room", asha), line("b", "Send the invoice", ben), line("c", "Nobody’s")], { back: "2026-12-16" });
  says(asha, me, "a", { came: "done", words: "Room 4" }); says(ben, me, "b", { came: "left" });
  await mount(App);
  expect(title("me1").textContent).toBe("You are back: 1 done, 1 left for you, 1 with no word");
  expect(row("a").textContent).toContain("Asha marked it done: “Room 4”");
  expect(row("b").textContent).toContain("Ben left it for you");
  expect(card("me1").textContent).toContain("It then goes away for everyone in Launch.");
  await click("Close it");
  expect(mine()).toMatchObject({ closed: true, lines: [] });
  expect(root.querySelector("[data-hand]")).toBeNull();
  expect(root.textContent).toContain("Your handover is closed for everyone.");
  expect(document.activeElement).toBe(button("Undo"));
  await click("Undo");
  expect(mine()?.lines).toHaveLength(3);
  expect(title("me1").textContent).toContain("You are back: 1 done");
  expect(document.activeElement).toBe(title("me1"));
});

it("asks a teammate what came of it once the writer is back, and says so if it was closed under their press", async () => {
  puts(asha, [line("a", "Book the room", me)], { back: "2026-12-16" }); says(me, asha, "a");
  await mount(App);
  expect(title("u1").textContent).toBe("Asha is back. Say what came of 1 thing");
  expect(names(row("a"))).toEqual(["Add a few words", "Done", "Leave it"]);
  await click("Leave it: “Book the room”");
  expect(row("a").textContent).toContain("You left it for Asha");
  await click("Take back what you said: “Book the room”");
  await inRoom(() => { puts(asha, [], { back: "2026-12-16", closed: true }); });
  expect(root.textContent).toContain("Asha has closed the handover, so your last answer may not have been seen.");
  await click("Dismiss this note");
  expect(root.textContent).not.toContain("may not have been seen");
});

it("tells a teammate when a line of theirs goes to somebody else, with the words they were writing", async () => {
  puts(asha, [line("a", "Book the room", me), line("b", "Send the invoice", me)]); says(me, asha, "a");
  await mount(App);
  await click("Add a few words: “Book the room”");
  await put(must(row("a").querySelector("input"), "the box"), "Room 4 or 5");
  await inRoom(() => { puts(asha, [line("a", "Book the room", cara, 2), line("b", "Send the invoice", me)]); });
  expect(root.textContent).toContain("Asha gave “Book the room” to Cara. You were writing: “Room 4 or 5”.");
  // A line that reads otherwise now is asked about again, and says so.
  says(me, asha, "b");
  await inRoom(() => { puts(asha, [line("b", "Send both invoices", me, 2)]); });
  expect(row("b").textContent).toContain("Asha changed this after you answered");
  expect(names(row("b"))).toEqual(["I have it", "I can’t"]);
  await inRoom(() => { puts(asha, [], { closed: true }); });
  expect(root.textContent).toContain("Asha took the handover back. You do not have “Send both invoices” any more.");
});

it("keeps what was written when it cannot be shared, offline or refused, and when another window was first", async () => {
  await mount(App);
  await startMenu();
  await put(day(), MONDAY);
  await put(at(takers(), 0), "u1");
  await inRoom(() => hand.go("offline"));
  expect(root.textContent).toContain("You are offline. You can go on writing");
  await click("Share with Asha and everyone else in Launch");
  expect(errors()).toContain("Nothing was shared. You are offline.");
  expect(mine()).toBeUndefined();
  await inRoom(() => { hand.go("live"); hand.fail = new Error("The Portal is busy."); });
  await click("Share with Asha and everyone else in Launch");
  expect(errors()).toContain("Nothing was shared. The Portal is busy.");
  expect(lines().map(l => l.value)).toEqual(["In my way: Legal review"]);
  hand.fail = null;
  await inRoom(() => { puts(me, [line("z", "From the other window", ben)]); });
  await click("Share with Asha and everyone else in Launch");
  expect(errors()).toContain("You changed your handover in another window.");
  expect(mine()?.lines[0]?.text).toBe("From the other window");
  await click("Save for Asha and everyone else in Launch");
  expect(mine()?.lines.map(l => l.text)).toEqual(["In my way: Legal review"]);
});

it("changes one that is out: only what changed is asked about again", async () => {
  puts(me, [line("a", "Book the room", asha), line("b", "Send the invoice", ben)]); says(asha, me, "a"); says(ben, me, "b");
  await mount(App);
  await act(async () => { title("me1").click(); });
  await click("Change");
  expect(day().value).toBe(MONDAY);
  await put(at(lines(), 1), "Send both invoices");
  // With something written, Escape does not throw it away.
  await key(at(lines(), 1), "Escape");
  expect(lines()).toHaveLength(2);
  await click("Save for Asha and Ben, and everyone else in Launch");
  expect(row("a").textContent).toContain("Asha has it");
  expect(row("b").textContent).toContain("Ben has not answered yet");
  await click("Take it back");
  expect(root.textContent).toContain("You took your handover back. Nobody in Launch sees it any more.");
});

it("says that a teammate has left the project, and lets the line go to somebody else", async () => {
  state.people = people(me, asha, cara);
  puts(me, [line("a", "Book the room", ben)]); says(ben, me, "a");
  await mount(App);
  expect(row("a").textContent).toContain("Ben had this, and can no longer answer here");
  await click("Give it to someone else: “Book the room”");
  await click("Asha");
  expect(mine()?.lines[0]?.to).toEqual(asha);
});

it("is a quiet line for everybody else, and a viewer can read and not press", async () => {
  join(true);
  puts(asha, [line("a", "Book the room", ben)]); puts(cara, [line("b", "Call the printer", me)], { back: "2026-12-18" });
  await mount(App);
  expect(title("u3").textContent).toContain("Cara hands you 1 thing until Friday");
  expect(names(row("b"))).toEqual([]);
  expect(card("u3").textContent).toContain("Your access to this project is view only, so you cannot answer here.");
  expect(title("u1").textContent).toBe("Asha hands over 1 thing until Monday");
  expect(title("u1").getAttribute("aria-expanded")).toBe("false");
  expect(card("u1").classList.contains("lab-card")).toBe(false);
  await click("More");
  expect(document.body.textContent).not.toContain("Hand over before you are away");
  expect(asked).toEqual([]);
});

it("takes an answer while offline, and brings the words back if it is refused later", async () => {
  puts(asha, [line("a", "Book the room", me)]);
  await mount(App);
  await inRoom(() => { hand.go("offline"); hand.queue = true; });
  expect(card("u1").textContent).toContain("What you press goes out when you are back online.");
  await click("I can’t: “Book the room”");
  expect(row("a").textContent).toContain("You cannot take it");
  const wrote = { kind: "answer", who: "u1", line: "a", n: 1, name: "Me", say: "cant", words: "Not here" };
  await inRoom(() => { void hand.remove(answerId("a", "me1")); hand.say("unsent", { writes: [{ op: "set", id: answerId("a", "me1"), value: wrote }] }); });
  expect(root.textContent).toContain("Something you pressed while offline could not be saved. This is what the project has. You wrote: “Not here”.");
  expect(names(row("a"))).toEqual(["I have it", "I can’t"]);
  // Refused at once, the row asks again and says why.
  hand.fail = Object.assign(new Error("No"), { collabCode: "collab_forbidden" });
  await click("I have it: “Book the room”");
  expect(errors()).toContain("Asha was not told. Your access to this project is view only.");
  expect(document.activeElement).toBe(button("I have it: “Book the room”"));
});

it("folds a long list, with what needs somebody in view", async () => {
  puts(me, Array.from({ length: 30 }, (_, i) => line(`l${i}`, `Thing ${i}`, ben))); says(ben, me, "l20", { say: "cant" });
  await mount(App);
  const shown = () => [...card("me1").querySelectorAll("[data-row]")].map(r => r.getAttribute("data-row"));
  expect(shown()).toEqual(["l0", "l1", "l2", "l3", "l4", "l20"]);
  await click("Show all 30");
  expect(shown()).toHaveLength(30);
  await click("Show fewer");
  expect(shown()).toHaveLength(6);
});

it("leaves the form where it is when something is handed over while the person writes", async () => {
  await mount(App);
  box("Completed").focus();
  await inRoom(() => { puts(asha, [line("a", "Book the room", me)]); });
  const form = must(root.querySelector(".composer"), "the form");
  expect(form.compareDocumentPosition(card("u1")) & 4).toBeTruthy();
  expect(root.querySelector(".hands > .sr-only[role=status]")?.textContent).toBe("Asha hands you something: “Book the room”");
  // The next time Check-ins is opened it comes first.
  (document.activeElement as HTMLElement).blur();
  await send("visibility", true);
  expect(form.compareDocumentPosition(card("u1")) & 2).toBeTruthy();
});

it("offers it when Schedule has whole days ahead, once, to this person alone", async () => {
  days = { events: [{ title: "Lisbon", start: "2026-12-17T00:00", end: "2026-12-19T00:00", mine: true }] };
  await mount(App);
  expect(asked).toEqual([{ from: "2026-12-16", to: "2027-01-15", limit: 100 }]);
  expect(root.textContent).toContain("Away from tomorrow?");
  expect(root.textContent).toContain("Your schedule has whole days taken, and you would be back Monday.");
  // Only the dates count: what the days are called is not shown in a project.
  expect(root.textContent).not.toContain("Lisbon");
  await click("Hand over");
  expect(day().value).toBe(MONDAY);
  expect(document.activeElement).toBe(at(lines(), 0));
  await click("Cancel");
  await click("Not this time");
  expect(root.textContent).not.toContain("Away from tomorrow?");
  const kept = state.store;
  await reset(); begin(); state.store = kept;
  await mount(App);
  expect(root.textContent).not.toContain("Away from tomorrow?");
  // The next time away is asked about anew.
  days = { events: [{ title: "Porto", start: "2026-12-17T00:00", end: "2026-12-22T00:00", mine: true }] };
  await send("visibility", true);
  expect(root.textContent).toContain("Away from tomorrow?");
  expect(hand.entries()).toEqual([]);
});

it("asks Schedule nothing where it is not here, and shows none of this in the person’s own workspace", async () => {
  schedule = false;
  days = { events: [{ title: "Lisbon", start: "2026-12-17T00:00", end: "2026-12-19T00:00", mine: true }] };
  await mount(App);
  expect(asked).toEqual([]);
  expect(root.textContent).not.toContain("Away from");
  await reset();
  schedule = true;
  state.context = LOCAL;
  await mount(App);
  expect(asked).toEqual([]);
  await click("More");
  expect(document.body.textContent).toContain("Pick what to include");
  expect(document.body.textContent).not.toContain("Hand over");
});

it("keeps the handover being written while another view is open", async () => {
  await mount(App);
  await startMenu();
  await type("Completed", "- Something else");
  await put(at(lines(), 0), "My own words");
  await click("Weekly check");
  await click("Check-ins");
  expect(lines().map(l => l.value)).toEqual(["My own words"]);
});
