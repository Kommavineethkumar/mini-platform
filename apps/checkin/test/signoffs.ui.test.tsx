// @vitest-environment happy-dom
// The release checklist a shared project keeps together, as one person's page shows it.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { linePrefix, saidKey, type SaidValue, type SignValue } from "../src/signoffs";
import { button, cap, click, fake, local, LOCAL, mount, must, request, reset, root, send, settle, SHARED, state } from "./labsHarness";
import { key } from "../src/service";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

const NOW = local(2026, 12, 10, 16), HOUR = 3_600_000;
const mini = fake as unknown as Record<string, unknown>, usual = must(request.getMockImplementation(), "portal"), usualCap = must(cap.getMockImplementation(), "storage");
let room: ReturnType<typeof makeRoom<SignValue>>, opened: string[], tasks: unknown[];
const DONE = { id: "t1", title: "Ship it", columnId: "done", milestoneId: "m1" };
const lineId = (id: string, on = "m1") => `${linePrefix(on)}${id}`;
const line = (id: string, title: string, by = "u1", more: object = {}, on = "m1", at = NOW - 24 * HOUR) => room.put(lineId(id, on), { kind: "line", on, title, name: "Kept", ...more }, by, at);
const said = (id: string, by: string, words: string, more: Partial<SaidValue> = {}, at = NOW - HOUR) => room.put(saidKey(lineId(id), by), { kind: "said", on: "m1", line: lineId(id), words, name: "Kim", say: "signed", ...more }, by, at);
const join = (o: Parameters<typeof makeRoom>[1] = {}) => { room = makeRoom<SignValue>("signoffs", o); opened = []; joinRooms([room], name => opened.push(name)); };
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  tasks = [DONE];
  Object.assign(state, { context: SHARED, people: [{ id: "u1", name: "Asha Rao", role: "member" }, { id: "u2", name: "Ben", role: "member" }, { id: "me1", name: "Me", role: "owner" }] });
  request.mockImplementation(async (account, method, path, body) => {
    if (path.endsWith("/milestones")) return { milestones: [{ id: "m1", title: "Beta" }, { id: "m2", title: "Later" }] };
    if (path.endsWith("/board")) return { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks };
    return usual(account, method, path, body);
  });
  cap.mockImplementation(async (name, op, a) => { if (op === "set") state.store.set(a.key, structuredClone(a.value)); return usualCap(name, op, a); });
  join();
});
afterEach(async () => { await reset(); request.mockImplementation(usual); cap.mockImplementation(usualCap); delete mini.collab; vi.useRealTimers(); });

const gates = async (settings: Record<string, unknown> = {}) => {
  await mount(App, settings);
  const tab = must([...root.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Milestones"), "Milestones");
  await act(async () => { tab.click(); });
  await settle();
};
const row = (id: string) => must(root.querySelector<HTMLElement>(`[data-row="${lineId(id)}"]`), `line ${id}`);
const words = (id: string) => [...row(id).querySelectorAll(".sign-words > *")].map(e => e.textContent);
const field = (inside: ParentNode = root) => must(inside.querySelector<HTMLInputElement>("input"), "field");
const write = async (el: HTMLInputElement, text: string) => { await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const press = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement, "focus").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };
const pick = async (title: string, item: string) => {
  const more = must(button(`More for “${title}”`), "more");
  more.focus();
  await click(`More for “${title}”`);
  const found = must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(m => m.textContent === item), item);
  await act(async () => { found.click(); });
  await settle();
};
const alertText = () => root.querySelector('.signs [role="alert"], main > [role="alert"], main .err')?.textContent ?? root.querySelector('[role="alert"]')?.textContent ?? "";
const pill = () => must([...root.querySelectorAll("h2")].find(h => h.textContent === "Readiness")?.nextElementSibling, "pill").textContent;
const addField = () => must(root.querySelector<HTMLInputElement>('input[placeholder="Checked on a phone"]'), "add field");
const focused = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

it("says who signed and what still waits, and readiness goes by that list and says so", async () => {
  line("a", "QA pass"); line("b", "Docs");
  said("a", "u1", "QA pass"); said("a", "left", "QA pass", {}, NOW - 30 * HOUR);
  await gates({ labsWhatHolds: true });
  expect(words("a")).toEqual([`QA pass`, `Kim signed, yesterday ${time(NOW - 30 * HOUR)}`, `Asha Rao signed, ${time(NOW - HOUR)}`]);
  expect(words("b")).toEqual(["Docs", "Waiting for a sign-off"]);
  expect(pill()).toBe("Not ready");
  expect(root.querySelector(".checks")?.textContent).toContain("1 / 2 lines signed");
  expect(root.textContent).toContain("This counts the checklist everyone in Launch shares.");
  expect(root.querySelector(".lab-card")?.textContent).toContain("One thing stands in the way: 1 open sign-off.");
  await act(async () => { said("b", "u2", "Docs"); });
  await settle();
  expect(pill()).toBe("Ready for release");
  expect(root.querySelector(".signs > .sr-only")?.textContent).toBe("Ben signed “Docs”");
});

it("signs and takes back my own by keyboard, in one entry of mine, and leaves the others’ alone", async () => {
  line("a", "QA pass"); said("a", "u1", "QA pass");
  await gates();
  must(button("Sign off “QA pass”"), "sign").focus();
  await click("Sign off “QA pass”");
  expect(room.update.mock.calls).toEqual([[saidKey(lineId("a"), "me1"), { kind: "said", on: "m1", line: lineId("a"), words: "QA pass", name: "Me", say: "signed" }]]);
  expect(words("a").at(-1)).toBe(`You signed, ${time(NOW)}`);
  expect(focused()).toBe("Take back your word on “QA pass”");
  await click("Take back your word on “QA pass”");
  expect(room.remove.mock.calls).toEqual([[saidKey(lineId("a"), "me1")]]);
  expect(words("a")).toHaveLength(2);
  expect(focused()).toBe("Sign off “QA pass”");
});

it("adds a line once, and says why not when it is there already, too long or refused", async () => {
  await gates();
  expect(root.textContent).toContain("Nothing to sign yet. Add what has to be checked before this release. Everyone in Launch sees it and can sign.");
  await write(addField(), "  QA   pass ");
  await click("Add to the checklist");
  expect(room.entries().map(e => e.value)).toEqual([{ kind: "line", on: "m1", title: "QA pass", name: "Me" }]);
  expect(addField().value).toBe("");
  await write(addField(), "qa pass");
  await click("Add to the checklist");
  expect(root.textContent).toContain("“qa pass” is already on the checklist.");
  await write(addField(), "x".repeat(302));
  await click("Add to the checklist");
  expect(root.textContent).toContain("Shorten it by 2 characters");
  room.fail = Object.assign(new Error("x"), { collabCode: "collab_forbidden" });
  await write(addField(), "Legal");
  await click("Add to the checklist");
  expect(root.textContent).toContain("“Legal” was not added. Your access to this project is view only.");
  expect(addField().value).toBe("Legal");
  expect(room.entries()).toHaveLength(1);
});

it("changing a line’s words stops the sign-offs given for the old ones, and everyone reads why", async () => {
  line("a", "QA pass"); said("a", "u1", "QA pass");
  await gates();
  expect(pill()).toBe("Ready for release");
  await pick("QA pass", "Change the words");
  expect(document.activeElement).toBe(field(row("a")));
  expect(row("a").textContent).toContain("What people signed was for the old words, so it stops counting.");
  await press("Escape");
  expect(focused()).toBe("More for “QA pass”");
  await pick("QA pass", "Change the words");
  await write(field(row("a")), "QA and load test");
  await press("Enter");
  expect(words("a")).toEqual(["QA and load test", `Asha Rao signed when it read “QA pass”, ${time(NOW - HOUR)}`, "The words have changed since, so it needs a new sign-off"]);
  expect(pill()).toBe("Not ready");
  expect(focused()).toBe("More for “QA and load test”");
});

it("saves new words pressed while my last press on the line is still on its way, once", async () => {
  line("a", "QA pass"); said("a", "me1", "QA pass");
  await gates();
  let arrive = () => {};
  const usually = must(room.remove.getMockImplementation(), "remove");
  room.remove.mockImplementationOnce(async (...a: Parameters<typeof usually>) => { await new Promise<void>(ok => { arrive = ok; }); return usually(...a); });
  await click("Take back your word on “QA pass”");
  await pick("QA pass", "Change the words");
  await write(field(row("a")), "Load test");
  await click("Save"); await click("Save");
  expect(room.update).not.toHaveBeenCalled();
  await act(async () => { arrive(); });
  await settle();
  expect(room.update).toHaveBeenCalledTimes(1);
  expect(words("a")[0]).toBe("Load test");
});

it("does not write over somebody who changed the line first", async () => {
  line("a", "QA pass");
  await gates();
  await pick("QA pass", "Change the words");
  await write(field(row("a")), "My words");
  await act(async () => { line("a", "Their words"); });
  await settle();
  await press("Enter");
  expect(alertText()).toContain("The words were not changed. Someone changed this line first.");
  expect(words("a")[0]).toBe("Their words");
  expect(field(row("a")).value).toBe("My words");
  await press("Enter");
  expect(words("a")[0]).toBe("My words");
  await pick("My words", "Change the words");
  await act(async () => { line("a", "My words", "u2", { gone: true }, "m1", NOW); });
  await settle();
  expect(alertText()).toBe("Ben removed “My words” while you were writing.");
});

it("removes a line for everyone with Undo at hand, and lets others put it back, sign-offs and all", async () => {
  line("a", "QA pass"); line("b", "Docs"); said("a", "u1", "QA pass");
  await gates();
  await pick("QA pass", "Remove for everyone");
  expect(root.querySelector(`[data-row="${lineId("a")}"]:not([inert])`)).toBeNull();
  expect(root.textContent).toContain("Removed “QA pass” for everyone.");
  expect(focused()).toBe("Undo");
  await click("Undo");
  expect(words("a")[1]).toContain("Asha Rao signed");
  await act(async () => { line("b", "Docs", "u2", { gone: true }, "m1", NOW); });
  await settle();
  await click("1 removed this week");
  expect(root.querySelector(".signs-removed")?.textContent).toContain(`“Docs”, removed by Ben, ${time(NOW)}`);
  await click("Put back “Docs”");
  expect(words("b")[0]).toBe("Docs");
  room.fail = new Error("The Portal did not answer");
  await pick("Docs", "Remove for everyone");
  expect(alertText()).toContain("The line was not removed. The Portal did not answer");
  expect(root.textContent).not.toContain("Removed “Docs”");
});

it("holds the release while someone says a line is not ready, with their name and reason", async () => {
  line("a", "QA pass"); said("a", "u1", "QA pass");
  await gates({ labsWhatHolds: true });
  await pick("QA pass", "Say it is not ready");
  expect(document.activeElement).toBe(field(row("a")));
  await write(field(row("a")), "It crashes on start");
  await click("Say it is not ready");
  expect(words("a").at(-1)).toBe(`You said it is not ready: It crashes on start, ${time(NOW)}`);
  expect(pill()).toBe("Not ready");
  expect(root.querySelector(".lab-card")?.textContent).toContain("Me says it is not ready: It crashes on start");
  await click("Take back your word on “QA pass”");
  expect(pill()).toBe("Ready for release");
});

it("lets a viewer read, with no control that cannot work", async () => {
  join({ viewer: true });
  line("a", "QA pass"); line("z", "Gone", "u2", { gone: true }, "m1", NOW); said("a", "u1", "QA pass");
  state.store.set(key(SHARED, "signoffs:m1"), [{ id: "x", title: "Mine", reviewedAt: null }]);
  await gates();
  expect(words("a")).toHaveLength(2);
  expect(row("a").querySelector("button")).toBeNull();
  expect(root.textContent).toContain("Your access to this project is view only, so you can read the checklist but not sign it.");
  expect(root.querySelector('input[placeholder="Checked on a phone"]')).toBeNull();
  await click("1 removed this week");
  expect(root.textContent).not.toContain("Put back");
  expect(button("Share it with the project")).toBeUndefined();
  expect(room.batch).not.toHaveBeenCalled();
});

it("offers what was kept on this computer once, shows it to nobody before that, and shares only the lines", async () => {
  const mine = key(SHARED, "signoffs:m1"), own = [{ id: "x", title: "QA pass", reviewedAt: 5, reviewer: "Me" }, { id: "y", title: "Security review", reviewedAt: 6, reviewer: "Me" }, { id: "z", title: "Docs", reviewedAt: null }];
  state.store.set(mine, own);
  line("a", "QA pass");
  await gates();
  expect(room.batch).not.toHaveBeenCalled();
  expect(room.update).not.toHaveBeenCalled();
  expect(root.querySelector(".signs-own")?.textContent).toContain("You have a checklist kept only on this computer: “Security review” and “Docs”. Nobody else sees it, and it is not counted here.");
  expect(root.querySelector(".checks")?.textContent).toContain("0 / 1 lines signed");
  await click("Keep it to myself");
  expect(root.querySelector(".signs-own")).toBeNull();
  expect(room.entries()).toHaveLength(1);
  // It stays folded the next time, and can still be opened.
  const store = state.store, kept = room;
  await reset();
  Object.assign(state, { context: SHARED, store });
  joinRooms([kept]);
  await gates();
  expect(root.querySelector(".signs-own")).toBeNull();
  await click("Your own checklist");
  await click("Share it with the project");
  expect(room.entries().map(e => e.value).slice(1)).toEqual([{ kind: "line", on: "m1", title: "Security review", name: "Me" }, { kind: "line", on: "m1", title: "Docs", name: "Me" }]);
  expect(root.textContent).toContain("Shared. Everyone in Launch sees these lines now.");
  expect(root.querySelector(".signs-own")).toBeNull();
  expect(button("Your own checklist")).toBeUndefined();
  expect(state.store.get(mine)).toEqual(own);
});

it("keeps the offer when sharing fails", async () => {
  state.store.set(key(SHARED, "signoffs:m1"), [{ id: "x", title: "Docs", reviewedAt: null }]);
  await gates();
  room.fail = new Error("The Portal did not answer");
  await click("Share it with the project");
  expect(root.textContent).toContain("Your checklist was not shared. The Portal did not answer");
  expect(root.querySelector(".signs-own")).not.toBeNull();
});

it("does not call a release ready while offline, or on a word nobody else has yet", async () => {
  line("a", "QA pass");
  await gates();
  room.queue = true;
  await click("Sign off “QA pass”");
  expect(words("a").at(-1)).toBe(`You signed, ${time(NOW)}`);
  expect(pill()).toBe("Not ready");
  expect(must(button("Capture release snapshot"), "capture").disabled).toBe(true);
  await act(async () => { room.go("offline"); });
  await settle();
  expect(words("a").at(-1)).toContain("Not sent yet");
  expect(pill()).toBe("Readiness not confirmed");
  expect(root.textContent).toContain("You are offline. This is the checklist as it was last read here. What you change goes out when you are back online.");
});

it("says so when something written offline was refused, and gives the words of a line back", async () => {
  line("a", "QA pass");
  await gates();
  await act(async () => { room.say("conflict", { id: saidKey(lineId("a"), "me1"), mine: { kind: "said", on: "m1", line: lineId("a"), words: "QA pass", name: "Me", say: "signed" } }); });
  await settle();
  expect(alertText()).toContain("Your sign-off on “QA pass” was made offline and could not be saved.");
  await act(async () => { room.say("unsent", { writes: [{ op: "set", id: lineId("n"), value: { kind: "line", on: "m1", title: "Legal", name: "Me" } }] }); });
  await settle();
  expect(addField().value).toBe("Legal");
  expect(room.discardUnsent).toHaveBeenCalledTimes(1);
});

it("puts the shared list in the snapshot, with names", async () => {
  line("a", "QA pass"); line("b", "Docs"); said("a", "u1", "QA pass"); said("b", "u2", "Docs", { say: "not_ready", why: "Half written" });
  await gates();
  await click("Capture release snapshot");
  const sent = must(request.mock.calls.find(c => c[2].endsWith("/snapshots")), "snapshot")[3] as { content: string };
  expect(sent.content).toContain("QA pass (reviewed by Asha Rao)\nDocs (not reviewed: Ben says it is not ready: Half written)");
});

it("asks to try again when the list does not open, and confirms nothing until then", async () => {
  const good = (mini.collab as { room: unknown }).room;
  (mini.collab as { room: unknown }).room = async () => { throw new Error("No answer"); };
  state.store.set(key(SHARED, "signoffs:m1"), []);
  await gates({ labsWhatHolds: true });
  expect(root.textContent).toContain("The shared checklist could not be opened. No answer");
  expect(pill()).toBe("Readiness not confirmed");
  expect(root.querySelector(".lab-card")).toBeNull();
  expect(root.querySelector('input[placeholder="Checked on a phone"]')).toBeNull();
  (mini.collab as { room: unknown }).room = good;
  line("a", "QA pass");
  await click("Try the checklist again");
  expect(words("a")).toHaveLength(2);
});

it("keeps each milestone to its own list, and shows long words whole and nothing written as code", async () => {
  const long = "w".repeat(300);
  line("a", long); said("a", "u1", long); line("b", "<img src=x onerror=alert(1)>"); line("c", "For later", "u1", {}, "m2");
  await gates();
  expect(words("a")[0]).toBe(long);
  expect(words("b")[0]).toBe("<img src=x onerror=alert(1)>");
  expect(root.querySelector(".signs img")).toBeNull();
  expect(root.querySelectorAll(".signs-list > li")).toHaveLength(2);
});

it("tidies my own old entries once, when the milestones are read", async () => {
  line("g", "Gone", "me1", { gone: true }, "m1", NOW - 9 * 24 * HOUR); line("h", "Gone", "u1", { gone: true }, "m1", NOW - 9 * 24 * HOUR);
  await gates();
  expect(room.batch.mock.calls).toEqual([[[{ op: "del", id: lineId("g"), ifSeq: 1 }]]]);
});

it("has a team workspace’s list without a project, and none of it in a personal workspace", async () => {
  const { project: _, ...studio } = SHARED;
  join({ kind: "workspace" });
  (mini.collab as { scope: unknown }).scope = () => room.scope;
  state.context = studio;
  line("a", "QA pass");
  await gates();
  expect(words("a")).toHaveLength(2);
  expect(root.textContent).toContain("This counts the checklist everyone in Studio shares.");
  await reset();
  join();
  state.context = LOCAL;
  state.store.set(key(LOCAL, "milestones"), [{ id: "m1", title: "Beta" }]);
  state.store.set(key(LOCAL, "signoffs:m1"), [{ id: "x", title: "QA pass", reviewedAt: null }]);
  await gates();
  expect(root.querySelector(".signs, .signs-own")).toBeNull();
  expect(root.textContent).not.toContain("This counts");
  expect(root.querySelector('.signoff input[type="checkbox"]')).not.toBeNull();
  expect(opened).toEqual([]);
});

it("opens its room only on Milestones, and closes it on leaving them or the project", async () => {
  await mount(App);
  expect(opened).toEqual(["replies", "highlights", "shown", "round", "blockers", "goals", "days", "questions", "handover"]);
  await gates();
  expect(opened).toContain("signoffs");
  await send("context", { ...LOCAL });
  expect(room.closed).toBe(1);
  expect(cap.mock.calls.some(([, op, a]) => op === "compareExchange" && a.key.includes("signoffs"))).toBe(false);
});

it.each([["guest", false, false], ["viewer", false, true], ["member", true, true]] as const)("offers a %s only the sharing the Portal takes from them", async (role, capture, organisation) => {
  mini.collab = { ...(mini.collab as object), teamScope: () => ({ role, capabilities: { canWrite: role === "member" } }) };
  await gates();
  expect(!!button("Capture release snapshot")).toBe(capture);
  const tab = must([...root.querySelectorAll<HTMLElement>(".viewbar button, .viewbar [role=radio]")].find(b => b.textContent?.trim() === "Check-ins"), "Check-ins");
  await act(async () => { tab.click(); });
  await settle();
  expect(root.querySelector(".post-checkin")?.textContent).toBeTruthy();
  expect(root.textContent?.includes("Also share with my organisation")).toBe(organisation);
});

it("says that the release became ready when a sign-off makes it so", async () => {
  line("a", "QA pass");
  await gates();
  const heard = must([...root.querySelectorAll('.sr-only[role="status"]')].find(e => e.textContent === "Not ready for release"), "line");
  await click("Sign off “QA pass”");
  expect(heard.textContent).toBe("Ready for release");
});
