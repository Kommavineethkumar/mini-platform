// @vitest-environment happy-dom
// Asking a teammate about a blocker, as each side sees it. With real people: two-people.integration.test.tsx.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { answerId, askId } from "../src/askHelp";
import { clearedId, helpId, type RoomValue, wayKey } from "../src/openBlockers";
import type { TalkValue } from "../src/replies";
import { body, box, button, click, fake, local, LOCAL, mount, must, post, request, reset, root, saveLocal, send, settle, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

const NOW = local(2026, 12, 10, 16), HOUR = 3_600_000, DAY = 24 * HOUR;
const rico = { id: "u1", name: "Rico" }, ben = { id: "u2", name: "Ben" }, cara = { id: "u3", name: "Cara" }, me = { id: "me1", name: "Me" };
const feed = [post("r1", NOW - 3 * HOUR, body("- Demo", "", "- API keys"), rico), post("m1", NOW - 2 * DAY, body("- Plan", "", "- Legal review"), me)];
let way: ReturnType<typeof makeRoom<RoomValue>>, opened: string[];
// A Portal without receipts, so a check-in goes out in one step.
const answered = must(request.getMockImplementation(), "the stand-in Portal");
const mini = fake as unknown as Record<string, unknown>;
const join = (viewer = false) => { way = makeRoom<RoomValue>("blockers", { viewer }); opened = []; joinRooms([way, makeRoom<TalkValue>("replies", { viewer })], name => opened.push(name)); };
beforeEach(() => {
  request.mockImplementation(async (account, method, path, sent) => { if (path.includes("/check-in-operations/")) throw { code: "not_found", message: "No such endpoint." }; return answered(account, method, path, sent); });
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  Object.assign(state, { context: SHARED, updates: feed, people: [me, rico, ben, cara].map(p => ({ ...p, role: "member" })) });
  mini.kv = {
    get: async (k: string) => structuredClone(state.store.get(k)), set: async (k: string, v: unknown) => { state.store.set(k, structuredClone(v)); }, delete: async (k: string) => { state.store.delete(k); },
    compareExchange: async (k: string, _: unknown, next: unknown) => { state.store.set(k, structuredClone(next)); return { swapped: true }; },
  };
  join();
});
afterEach(async () => { await reset(); delete mini.collab; delete mini.kv; vi.useRealTimers(); vi.restoreAllMocks(); });

const KEYS = wayKey("u1", "api keys"), LEGAL = wayKey("me1", "legal review");
const inRoom = async (go: () => void) => { await act(async () => { go(); }); await settle(); };
const ask = (who: string, name: string, words: string, to: string, on: string, toName = to) => way.put(askId(wayKey(who, words), to), { kind: "ask", who, words, name, to, toName, on }, who, Date.now());
const asksMe = () => ask("u1", "Rico", "api keys", "me1", "r1", "Me");
const asksBen = () => ask("me1", "Me", "legal review", "u2", "m1", "Ben");
const answers = (by: string, v: { say: "no"; instead?: { id: string; name: string } } | { say: "words"; text: string }, who = "me1", words = "legal review") => way.put(answerId(wayKey(who, words), by), { kind: "answer", who, words, name: by, ...v }, by, Date.now());
const card = () => root.querySelector<HTMLElement>(".needs.lab-card"), list = () => root.querySelector<HTMLElement>(".way");
const row = (words: string) => must([...root.querySelectorAll<HTMLElement>(".way .way-row:not(.need-row)")].find(r => r.textContent?.includes(words)), `the row of ${words}`);
const field = (el: ParentNode | null | undefined) => must(el?.querySelector<HTMLInputElement>("input"), "the box");
const fill = async (el: HTMLInputElement, text: string) => { await act(() => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const chip = async (name: string, at: ParentNode = root) => { await act(async () => { must([...at.querySelectorAll<HTMLButtonElement>(".mini-chips button, .pick button")].find(b => b.textContent === name), `chip ${name}`).click(); }); await settle(); };
/** Presses Post and waits until the check-in went. */
const postIt = async () => {
  await click("Post check-in");
  await vi.waitFor(() => { expect(root.textContent).toContain("Check-in posted."); expect(button("Post check-in")?.disabled).toBe(false); });
  await settle();
};
const errors = () => [...root.querySelectorAll('[role="alert"]')].map(e => e.textContent).join(" ");
const own = () => way.entries().filter(e => e.by === "me1").map(e => e.id).sort();

it("comes first when Check-ins is opened, once, and is not in the list below as well", async () => {
  asksMe();
  await mount(App);
  expect(card()?.textContent).toContain("Rico needs you: API keys");
  expect(card()?.compareDocumentPosition(must(root.querySelector(".composer"), "form"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(list()?.textContent).not.toContain("API keys");
  expect(card()?.textContent).toContain("Everyone in Launch sees your answer.");
  // Nobody asked me about the other's blocker: an ask in somebody else's name is none.
  await inRoom(() => { way.entries().map(e => e.id).forEach(id => { void way.remove(id); }); way.put(askId(KEYS, "me1"), { kind: "ask", who: "u1", words: "api keys", name: "Rico", to: "me1", toName: "Me", on: "r1" }, "u2", NOW); });
  expect(card()).toBeNull();
  expect(row("API keys").textContent).toContain("I can help");
});

it("says On it with one press, keeps the focus, shows it in the list, and takes it back", async () => {
  asksMe();
  await mount(App);
  const b = must(button("On it: “API keys”"), "On it");
  b.focus();
  await click("On it: “API keys”");
  expect(own()).toEqual([helpId(KEYS, "me1")]);
  expect(card()?.textContent).toContain("Rico sees that you are on it.");
  expect(document.activeElement?.textContent).toBe("Undo");
  expect(row("API keys").textContent).toContain("You are helping");
  await click("Undo");
  expect(own()).toEqual([]);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("On it: “API keys”");
});

it("says Not me with one press, and who instead when they like", async () => {
  asksMe();
  await mount(App);
  await click("Not me: “API keys”");
  expect(way.get(answerId(KEYS, "me1"))?.value).toMatchObject({ kind: "answer", say: "no", who: "u1", words: "api keys" });
  expect(card()?.textContent).toContain("Rico sees that it is not you.");
  await click("Say who can help");
  // Neither whoever asks nor I can be suggested.
  expect([...must(card(), "card").querySelectorAll(".pick button")].map(b => b.textContent)).toEqual(["Ben", "Cara"]);
  await chip("Cara");
  expect(way.get(answerId(KEYS, "me1"))?.value).toMatchObject({ say: "no", instead: { id: "u3", name: "Cara" } });
  expect(card()?.textContent).toContain("Rico sees that you suggest Cara.");
  // Helping after all takes the "not me" back.
  await click("I can help with “API keys”");
  expect(own()).toEqual([helpId(KEYS, "me1")]);
});

it("answers in a few words from the keyboard, and Escape closes the box without sending", async () => {
  asksMe();
  await mount(App);
  await click("Answer in a few words: “API keys”");
  const input = field(card());
  expect(document.activeElement).toBe(input);
  await fill(input, "  ");
  await key(input, "Enter");
  expect(own()).toEqual([]);
  await fill(input, "x".repeat(301));
  await key(input, "Enter");
  expect(errors()).toContain("Keep it to 300 characters. This has 301.");
  await key(input, "Escape");
  expect(card()?.querySelector("input")).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Answer in a few words: “API keys”");
  await click("Answer in a few words: “API keys”");
  await fill(field(card()), " Dana has   them ");
  await key(field(card()), "Enter");
  expect(way.get(answerId(KEYS, "me1"))?.value).toMatchObject({ say: "words", text: "Dana has them" });
  expect(card()?.textContent).toContain("Rico sees your answer.");
});

it("a refused answer is said, the row is back, and the words are in their box again", async () => {
  asksMe();
  await mount(App);
  way.fail = new Error("The portal answered 500.");
  await click("On it: “API keys”");
  expect(errors()).toContain("Rico was not told.");
  expect(button("On it: “API keys”")).toBeDefined();
  await click("Answer in a few words: “API keys”");
  await fill(field(card()), "Dana has them");
  await click("Send");
  expect(errors()).toContain("Rico did not get your answer.");
  expect(field(card()).value).toBe("Dana has them");
  way.fail = null;
  await click("Send");
  expect(own()).toEqual([answerId(KEYS, "me1")]);
});

it("an ask that comes while I write in the form does not push the form away, and is first the next time", async () => {
  await mount(App);
  const form = box("Completed");
  form.focus();
  await type("Completed", "Half a sen");
  await inRoom(() => { asksMe(); });
  expect(card()).toBeNull();
  expect(document.activeElement).toBe(form);
  expect(list()?.querySelector(".needs")?.textContent).toContain("Rico needs you: API keys");
  expect([...root.querySelectorAll('[role="status"]')].some(s => s.textContent === "Rico needs you: “API keys”")).toBe(true);
  // Answered there, it still says so there, with the ways to go on.
  must(button("Not me: “API keys”"), "Not me").focus();
  await click("Not me: “API keys”");
  expect(list()?.querySelector(".needs")?.textContent).toContain("Rico sees that it is not you.");
  expect(button("Say who can help")).toBeDefined();
  expect(document.activeElement?.textContent).toBe("Undo");
  await click("Undo");
  expect(list()?.querySelector(".needs")?.textContent).toContain("Rico needs you: API keys");
  await send("visibility", false);
  form.blur();
  await send("visibility", true);
  expect(card()?.textContent).toContain("Rico needs you: API keys");
});

it("keeps the words being written when the blocker is over, and sends nothing by itself", async () => {
  asksMe();
  await mount(App);
  await click("Answer in a few words: “API keys”");
  await fill(field(card()), "Ask Da");
  await inRoom(() => { way.put(clearedId(KEYS), { kind: "cleared", who: "u1", words: "api keys", name: "Rico" }, "u1", Date.now()); });
  expect(card()?.textContent).toContain("Rico does not need an answer any more. What you wrote was not sent.");
  expect(card()?.textContent).toContain("“Ask Da”");
  expect(own()).toEqual([]);
  await click("Close: “API keys”");
  expect(card()).toBeNull();
});

it("answered in my other window, the row goes here too; the same answer twice is one", async () => {
  asksMe();
  await mount(App);
  await inRoom(() => { way.put(helpId(KEYS, "me1"), { kind: "help", who: "u1", words: "api keys", name: "Me" }, "me1", Date.now()); });
  expect(card()).toBeNull();
  await reset(); Object.assign(state, { context: SHARED, updates: feed, people: [me, rico, ben].map(p => ({ ...p, role: "member" })) }); join(); asksMe();
  await mount(App);
  way.update.mockImplementationOnce(async (id, value) => { way.put(id, value, "me1", Date.now()); throw Object.assign(new Error("Changed"), { collabCode: "collab_conflict" }); });
  await click("On it: “API keys”");
  expect(errors()).toBe("");
  expect(card()?.textContent).toContain("Rico sees that you are on it.");
});

it("asks teammates about an open blocker of mine, shows what they say as it comes, and stops asking", async () => {
  await mount(App);
  await click("Ask a teammate about “Legal review”");
  expect(document.activeElement?.textContent).toBe("Rico");
  expect(row("Legal review").textContent).toContain("They see it first when they open Check-ins. Everyone in Launch sees whom you ask and what they say.");
  await chip("Ben"); await chip("Cara"); await chip("Cara"); await chip("Cara");
  await click("Ask Ben and Cara");
  expect(own()).toEqual([askId(LEGAL, "u2"), askId(LEGAL, "u3")].sort());
  expect(way.get(askId(LEGAL, "u2"))?.value).toEqual({ kind: "ask", who: "me1", words: "legal review", name: "Me", to: "u2", toName: "Ben", on: "m1" });
  expect(row("Legal review").textContent).toContain("Asked Ben and Cara, no answer yet");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Ask someone else about “Legal review”");
  await inRoom(() => { answers("u2", { say: "no", instead: rico }); });
  expect(row("Legal review").textContent).toContain("Ben is not the right person and suggests Rico");
  expect(list()?.querySelector('.sr-only[role="status"]')?.textContent).toBe("Ben is not the right person and suggests Rico: “Legal review”");
  await click("Ask Rico about “Legal review”");
  expect(row("Legal review").textContent).toContain("Asked Cara and Rico, no answer yet");
  await inRoom(() => { answers("u3", { say: "words", text: "Try the wiki" }); });
  expect(row("Legal review").textContent).toContain("Cara: “Try the wiki”");
  // Those asked already are not offered again.
  await click("Ask someone else about “Legal review”");
  expect(row("Legal review").textContent).toContain("There is nobody else in Launch to ask.");
  await click("Cancel");
  await click("Stop asking about “Legal review”");
  expect(row("Legal review").textContent).not.toContain("no answer yet");
  expect(row("Legal review").textContent).toContain("Cara: “Try the wiki”");
  expect(own()).toEqual([askId(LEGAL, "u2"), askId(LEGAL, "u3")].sort());
});

it("an ask that is refused says who was not asked, and Escape leaves the choice", async () => {
  await mount(App);
  await click("Ask a teammate about “Legal review”");
  await key(must(root.querySelector(".way-choose button"), "a name"), "Escape");
  expect(root.querySelector(".way-choose")).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Ask a teammate about “Legal review”");
  await click("Ask a teammate about “Legal review”");
  await chip("Ben");
  way.fail = new Error("The portal answered 500.");
  await click("Ask Ben");
  expect(errors()).toContain("Ben was not asked.");
});

it("says so when somebody who was asked is not in the project any more", async () => {
  asksBen(); ask("me1", "Me", "legal review", "gone", "m1", "Old Friend");
  await mount(App);
  expect(row("Legal review").textContent).toContain("Asked Ben, no answer yet");
  expect(row("Legal review").textContent).toContain("Old Friend can no longer answer here");
});

it("chooses whom to ask while the blocker is written, and asks them once it is posted", async () => {
  await mount(App);
  await type("Blockers", "- Staging is down");
  await click("Ask a teammate about this");
  await chip("Ben", must(root.querySelector(".ask-for"), "the choice"));
  await click("Done");
  expect(root.querySelector(".ask-for")?.textContent).toContain("Ben is asked about “Staging is down” when you post.");
  expect(own()).toEqual([]);
  // Reworded, it is still the same line. The same people are asked about it.
  await type("Blockers", "- Staging is down again");
  expect(root.querySelector(".ask-for")?.textContent).toContain("Ben is asked about “Staging is down again” when you post.");
  await postIt();
  const key2 = wayKey("me1", "staging is down again");
  expect(own()).toEqual([askId(key2, "u2")]);
  expect(way.get(askId(key2, "u2"))?.value).toMatchObject({ on: "posted", words: "staging is down again" });
  expect(row("Staging is down again").textContent).toContain("Asked Ben, no answer yet");
  expect(box("Blockers").value).toBe("");
  expect(root.querySelector(".ask-for .ask-line")).toBeNull();
});

it("a check-in is posted even when the ask is refused, and it says so", async () => {
  await mount(App);
  await type("Blockers", "- Staging is down");
  await click("Ask a teammate about this");
  await chip("Ben", must(root.querySelector(".ask-for"), "the choice"));
  way.fail = new Error("The portal answered 500.");
  await postIt();
  expect(errors()).toContain("Check-in posted. Ben was not asked.");
  expect(errors()).toContain("You can ask again under What is in the way.");
  expect(box("Blockers").value).toBe("");
  expect(request.mock.calls.filter(c => c[1] === "POST" && c[2].endsWith("/updates"))).toHaveLength(1);
});

it("keeps the choice with an unposted check-in", async () => {
  await mount(App);
  await type("Blockers", "- Staging is down");
  await click("Ask a teammate about this");
  await chip("Ben", must(root.querySelector(".ask-for"), "the choice"));
  await send("visibility", false);
  const { store } = state;
  await reset(); Object.assign(state, { context: SHARED, updates: feed, people: [me, rico, ben].map(p => ({ ...p, role: "member" })), store }); join();
  await mount(App);
  expect(box("Blockers").value).toBe("- Staging is down");
  expect(root.querySelector(".ask-for")?.textContent).toContain("Ben is asked about “Staging is down” when you post.");
});

it("shows what came of the last asks while the next check-in is written, and carries a blocker on", async () => {
  asksBen(); answers("u2", { say: "words", text: "After lunch" });
  await mount(App);
  expect(root.querySelector(".ask-for")).toBeNull();
  await type("Completed", "Plan");
  expect(root.querySelector(".ask-for")?.textContent).toContain("“Legal review”: Ben: “After lunch”.");
  await click("Still in your way: “Legal review”");
  expect(box("Blockers").value).toBe("- Legal review");
  expect(button("Still in your way: “Legal review”")).toBeUndefined();
  // Ben, who said something already, is not offered again.
  await click("Ask a teammate about this");
  expect([...root.querySelectorAll(".ask-for .pick button")].map(b => b.textContent)).toEqual(["Rico", "Cara"]);
  await postIt();
  expect(root.textContent).toContain("Check-in posted.");
  expect(row("Legal review").textContent).toContain("Ben: “After lunch”");
  expect(own()).toEqual([askId(LEGAL, "u2")]);
});

it("a check-in that does not list the blocker any more ends its asks", async () => {
  asksBen();
  await mount(App);
  await type("Completed", "Plan");
  await postIt();
  expect(own()).toEqual([]);
});

it("offline it is said that the answer goes out later, and one refused then comes back into its box", async () => {
  asksMe();
  await mount(App);
  await inRoom(() => { way.go("offline"); });
  expect(card()?.textContent).toContain("You are offline. What you press goes out when you are back online.");
  way.queue = true;
  await click("Answer in a few words: “API keys”");
  await fill(field(card()), "Dana has them");
  await click("Send");
  expect(card()?.textContent).toContain("Rico sees your answer once you are back online.");
  const id = answerId(KEYS, "me1"), value = must(way.get(id), "the answer").value;
  await inRoom(() => { void way.remove(id); way.go("live"); way.say("unsent", { writes: [{ op: "set", id, value }] }); });
  expect(field(card()).value).toBe("Dana has them");
  expect(card()?.textContent).toContain("What you wrote could not be sent. It is back in the box.");
});

it("a viewer who was asked sees it and why there is nothing to press", async () => {
  join(true); asksMe(); asksBen();
  await mount(App);
  expect(card()?.textContent).toContain("Rico needs you: API keys");
  expect(card()?.textContent).toContain("Your access to this project is view only, so you cannot answer here.");
  expect(card()?.querySelectorAll("button")).toHaveLength(0);
  expect(root.querySelector(".way-ask")).toBeNull();
  await type("Blockers", "- Staging");
  expect(root.querySelector(".ask-for")).toBeNull();
});

it("has nothing of it in a personal workspace", async () => {
  state.context = LOCAL; saveLocal(feed);
  await mount(App);
  await type("Blockers", "- Staging");
  expect(opened).toEqual([]);
  expect(root.querySelector(".needs, .ask-for, .way")).toBeNull();
});

it("folds many asks and long words, and finds one of many names", async () => {
  const long = `Migration ${"very ".repeat(60)}long`, name = `Rico ${"de la ".repeat(9)}Vega`;
  state.updates = [post("r1", NOW - HOUR, body("", "", `- One\n- Two\n- Three\n- Four\n- ${long}`), { id: "u1", name }), feed[1]];
  state.people = [me, ...Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, name: `Person ${i}` }))].map(p => ({ ...p, role: "member" }));
  for (const w of ["one", "two", "three", "four"]) ask("u1", "Rico", w, "me1", "r1");
  ask("u1", "Rico", long.toLowerCase(), "me1", "r1");
  await mount(App);
  expect(card()?.querySelectorAll(".need-row")).toHaveLength(3);
  await click("Show all 5");
  expect(card()?.querySelectorAll(".need-row")).toHaveLength(5);
  expect(card()?.textContent).toContain(long);
  await click("Ask a teammate about “Legal review”");
  expect(root.querySelectorAll(".way-choose .mini-chips button")).toHaveLength(8);
  await fill(field(root.querySelector(".way-choose")), "person 27");
  await chip("Person 27");
  await click("Ask Person 27");
  expect(own()).toEqual([askId(LEGAL, "p27")]);
});

it("reads the check-ins again, once, for an ask about one it does not have yet", async () => {
  await mount(App);
  const reads = () => request.mock.calls.filter(c => c[1] === "GET" && c[2].endsWith("/updates")).length, before = reads();
  state.updates = [post("r2", NOW, body("", "", "- New key"), rico), ...feed];
  await inRoom(() => { ask("u1", "Rico", "new key", "me1", "r2"); });
  expect(reads()).toBe(before + 1);
  expect(root.textContent).toContain("Rico needs you: New key");
  await inRoom(() => { ask("u1", "Rico", "other", "me1", "deleted"); });
  await inRoom(() => { asksBen(); });
  expect(reads()).toBe(before + 2);
});
