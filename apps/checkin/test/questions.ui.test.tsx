// @vitest-environment happy-dom
// The project's own questions as one person sees them. With real people: two-people.integration.test.tsx.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { markdown } from "../src/core";
import { KEY, type Question, type QuestionsValue } from "../src/questions";
import type { RoundValue } from "../src/round";
import { box, button, click, fake, LOCAL, mount, must, post, request, reset, root, saveLocal, send, settle, SHARED, state, type } from "./labsHarness";
vi.mock("@mini/sdk", async () => {
  const { fake } = await import("./labsHarness"), all = new Map<string, unknown>();
  Object.assign(fake, { kv: { get: async (k: string) => all.get(k), set: async (k: string, v: unknown) => { all.set(k, v); }, delete: async (k: string) => { all.delete(k); }, all,
    compareExchange: async (k: string, before: unknown, after: unknown) => {
      if (JSON.stringify(all.get(k)) !== JSON.stringify(before)) return false;
      if (after === undefined) all.delete(k); else all.set(k, after);
      return true;
    } } });
  return { mini: fake };
});
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

const NOW = new Date(2026, 11, 17, 12).getTime(), DAY = 86_400_000;
const learn: Question = { id: "q1", words: "What did you learn?" }, help: Question = { id: "q2", words: "Who helped you?" };
const asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" };
const said = (answers: { asked: string; text: string }[]) => markdown({ done: "- Demo", next: "", blockers: "", answers });
const mini = fake as unknown as Record<string, unknown> & { kv: { all: Map<string, unknown> } };
let posts = 0;
// This Portal has no receipts for check-ins, so a check-in is posted the plain way.
const plain = must(request.getMockImplementation(), "the Portal");
request.mockImplementation(async (...a) => {
  if (a[2].includes("/check-in-operations/")) throw { code: "not_found", message: "No such endpoint." };
  const r = await plain(...a);
  return a[1] === "POST" && a[2].endsWith("/updates") ? { update: { ...(r as { update: object }).update, id: `posted${++posts}` } } : r;
});
let room: ReturnType<typeof makeRoom<QuestionsValue>>, opened: string[];
const join = (o: { viewer?: boolean; label?: string } = {}) => { room = makeRoom<QuestionsValue>("questions", o); opened = []; joinRooms([room], n => opened.push(n)); };
const ask = (list: Question[], by = asha, at = NOW - DAY) => room.put(KEY, { kind: "questions", list, name: by.name }, by.id, at);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  Object.assign(state, { context: SHARED, updates: [post("a1", NOW - DAY, said([{ asked: help.words, text: "Ben, with the keys" }]), asha)] });
  join();
});
afterEach(async () => { await reset(); mini.kv.all.clear(); delete mini.collab; vi.useRealTimers(); });

const asks = () => root.querySelector<HTMLElement>(".asks");
const alert = () => asks()?.querySelector('[role="alert"]')?.textContent ?? "";
const inputs = () => [...root.querySelectorAll<HTMLInputElement>(".asks-edit input")];
const fields = () => [...root.querySelectorAll<HTMLElement>(".asked-field")];
const labels = () => fields().map(f => f.querySelector("label")?.textContent);
const answer = (i: number) => must(fields()[i]?.querySelector("textarea"), `answer ${i}`);
const put = async (el: HTMLInputElement | HTMLTextAreaElement, text: string) => { await act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const inRoom = async (go: () => void) => { await act(async () => { go(); }); await settle(); };
const unfold = () => act(async () => { must(asks()?.querySelector<HTMLElement>(".who-line"), "line").click(); });
const saved = () => room.get(KEY)?.value.list.map(q => q.words);
const posted = () => (request.mock.calls.find(c => c[1] === "POST" && String(c[2]).endsWith("/updates"))?.[3] as { body: string } | undefined)?.body;
/** Presses Post and waits until the check-in went. */
const postIt = async () => {
  await click("Post check-in");
  await vi.waitFor(() => { expect(root.textContent).toContain("Check-in posted."); expect(button("Post check-in")).toBeDefined(); });
  await settle();
};
const key = async (el: Element, name: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); await settle(); };

it("is one quiet offer until there are questions; adding, moving and taking out work from the keyboard", async () => {
  await mount(App);
  expect(asks()?.textContent).toBe("Add your team’s own questions");
  expect(fields()).toHaveLength(0);
  await click("Add your team’s own questions");
  expect(document.activeElement).toBe(inputs()[0]);
  expect(asks()?.textContent).toContain("Everyone in Launch is asked in the check-in form, can leave any of them empty, and sees that you changed them.");
  await click("Ask everyone");
  expect(alert()).toContain("Write a question first.");
  await put(must(inputs()[0], "first"), "What did you learn?");
  expect(alert()).toBe("");
  await click("Add a question");
  expect(document.activeElement).toBe(inputs()[1]);
  await put(must(inputs()[1], "second"), "Blockers");
  await click("Add a question");
  expect(button("Add a question")).toBeUndefined();
  await key(must(inputs()[1], "second"), "Enter");
  expect(alert()).toContain("Every check-in has Blockers already.");
  await put(must(inputs()[1], "second"), "Who helped you?");
  await click("Move “Who helped you?” up");
  expect(inputs().map(i => i.value)).toEqual(["Who helped you?", "What did you learn?", ""]);
  expect(document.activeElement).toBe(button("Move “Who helped you?” down"));
  expect(asks()?.querySelector('.sr-only[role="status"]')?.textContent).toBe("“Who helped you?” is 1 of 3 now.");
  await key(must(inputs()[0], "first"), "Enter");
  expect(saved()).toEqual(["Who helped you?", "What did you learn?"]);
  expect(asks()?.querySelector(".who-line")?.textContent).toBe("Launch also asks 2 questions");
  expect(asks()?.textContent).toContain("You changed these last, today.");
  expect(document.activeElement).toBe(button("Change questions"));
  expect(labels()).toEqual(["Who helped you?", "What did you learn?"]);
  // Taking one out goes to the next one's words. Escape lets go only of an unchanged list.
  await click("Change questions");
  await key(must(inputs()[0], "first"), "Escape");
  expect(inputs()).toHaveLength(0);
  await click("Change questions");
  await click("Take out “Who helped you?”");
  expect(document.activeElement).toBe(inputs()[0]);
  await key(must(inputs()[0], "first"), "Escape");
  expect(inputs()).toHaveLength(1);
  await click("Take out “What did you learn?”");
  expect(document.activeElement).toBe(button("Add a question"));
  expect(asks()?.textContent).toContain("Launch asks nothing of its own any more once you save.");
  await click("Save for everyone");
  expect(room.get(KEY)).toBeUndefined();
  expect(asks()?.querySelector("button")?.textContent).toBe("Add your team’s own questions");
  expect(document.activeElement).toBe(button("Add your team’s own questions"));
  expect(fields()).toHaveLength(0);
});

it("asks under the usual three; an empty question leaves no trace and an answer carries its words", async () => {
  ask([learn, help]);
  await mount(App);
  expect(labels()).toEqual([learn.words, help.words]);
  expect([...root.querySelectorAll(".composer label.lbl")].map(l => l.textContent)).toEqual(["Completed", "Up next", "Blockers", learn.words, help.words, "How is it going?"]);
  await type("Completed", "Demo");
  await postIt();
  expect(posted()).toBe("## Completed\nDemo\n\n## Up next\nNone\n\n## Blockers\nNone");
  request.mockClear();
  await put(answer(1), "Ben\n## and Cara");
  await postIt();
  expect(posted()).toBe("# Check-in\n\n## Completed\nNone\n\n## Up next\nNone\n\n## Blockers\nNone\n\n## Who helped you?\nBen\n\\## and Cara");
  expect(answer(1).value).toBe("");
  // It reads as headings and words in the list, with nothing of how it is kept.
  const card = must([...root.querySelectorAll(".entry .body")].find(b => b.textContent?.includes("Cara")), "the check-in");
  expect([...card.querySelectorAll("h3")].map(h => h.textContent)).toEqual(["Completed", "Up next", "Blockers", "Who helped you?"]);
  expect(card.lastElementChild?.textContent).toBe("Ben\n## and Cara");
  expect(card.textContent).not.toContain("# Check-in");
});

it("what was typed stays, and is posted under the words it answers, when the questions change meanwhile", async () => {
  ask([learn, help]);
  await mount(App);
  const typed = answer(0);
  await act(async () => { typed.focus(); });
  await put(typed, "Ask early");
  await put(answer(1), "Cara");
  // Ben rewords the first, moves it and takes out the second. The box the person is in is the same one, in the same place.
  await inRoom(() => { ask([{ id: "q3", words: "What went well?" }, { id: "q1", words: "What surprised you?", was: [learn.words] }], ben, NOW); });
  expect(document.activeElement).toBe(typed);
  expect(labels()).toEqual([learn.words, help.words, "What went well?"]);
  expect(fields()[0]?.textContent).toContain("Your team now asks “What surprised you?”. What you wrote is posted under the question you answered.");
  expect(fields()[1]?.textContent).toContain("Your team does not ask this any more. What you wrote is still posted with your check-in, unless you clear it.");
  expect(root.querySelector('.asked > [role="status"]')?.textContent).toBe("Your team now asks “What surprised you?” in place of “What did you learn?”. What you wrote is kept. Your team does not ask “Who helped you?” any more. What you wrote is kept.");
  await act(async () => { typed.blur(); });
  await settle();
  expect(labels()).toEqual(["What went well?", learn.words, help.words]);
  expect(answer(1)).toBe(typed);
  await postIt();
  expect(posted()).toMatch(/## Blockers\nNone\n\n## What did you learn\?\nAsk early\n\n## Who helped you\?\nCara$/);
  expect(labels()).toEqual(["What went well?", "What surprised you?"]);
});

it("an answer can be given to the new words, and one emptied box goes only once the person has left it", async () => {
  ask([learn, help]);
  await mount(App);
  await put(answer(0), "Ask early");
  await put(answer(1), "Cara");
  await inRoom(() => { ask([{ id: "q1", words: "What surprised you?" }], ben, NOW); });
  await click("Answer the new question");
  expect(document.activeElement).toBe(answer(0));
  expect(labels()[0]).toBe("What surprised you?");
  expect(fields()[0]?.textContent).not.toContain("Your team now asks");
  await act(async () => { answer(1).focus(); });
  await put(answer(1), "");
  expect(labels()).toEqual(["What surprised you?", help.words]);
  expect(document.activeElement).toBe(answer(1));
  await act(async () => { answer(1).blur(); });
  await settle();
  expect(labels()).toEqual(["What surprised you?"]);
  await postIt();
  expect(posted()).toMatch(/## Blockers\nNone\n\n## What surprised you\?\nAsk early$/);
});

it("two people changing them at once: neither writes over the other, and both lists are there to look over", async () => {
  ask([learn]);
  await mount(App);
  await unfold();
  await click("Change questions");
  await click("Add a question");
  await put(must(inputs()[1], "second"), "Mine?");
  await inRoom(() => { ask([{ ...learn }, help], ben, NOW); });
  expect(asks()?.querySelector(".asks-edit > [role=status]")?.textContent).toBe("Ben changed the questions just now. When you save, you see both together first.");
  await click("Save for everyone");
  expect(saved()).toEqual([learn.words, help.words]);
  expect(inputs().map(i => i.value)).toEqual([learn.words, help.words, "Mine?"]);
  const words = must(asks()?.querySelector<HTMLElement>(".asks-together"), "what happened");
  expect(words.textContent).toBe("Ben changed the questions first. They are “What did you learn?”, “Who helped you?” now. Yours are put together with that below. Nothing is saved yet: look it over, then save.");
  expect(document.activeElement).toBe(words);
  await click("Save for everyone");
  expect(saved()).toEqual([learn.words, help.words, "Mine?"]);
  // Taken away while somebody adds to them: what they wrote is still theirs to save.
  await click("Change questions");
  await put(must(inputs()[2], "third"), "Mine now?");
  await inRoom(() => { void room.remove(KEY); });
  await click("Save for everyone");
  expect(asks()?.textContent).toContain("Someone took the questions away first.");
  expect(inputs().map(i => i.value)).toEqual(["Mine now?"]);
  await click("Ask everyone");
  expect(saved()).toEqual(["Mine now?"]);
});

it("the Portal’s refusal of a second change ends in the same place, and any other refusal says why with the words kept", async () => {
  ask([learn]);
  await mount(App);
  await unfold();
  await click("Change questions");
  await put(must(inputs()[0], "first"), "What did we learn?");
  // The Portal knows of Ben's change before this page does.
  room.update.mockImplementationOnce(async () => { throw Object.assign(new Error("Changed"), { collabCode: "collab_conflict" }); });
  await click("Save for everyone");
  expect(inputs().map(i => i.value)).toEqual(["What did we learn?"]);
  await inRoom(() => { ask([learn, help], ben, NOW); });
  expect(asks()?.querySelector(".asks-together")?.textContent).toContain("Ben changed the questions first.");
  expect(inputs().map(i => i.value)).toEqual(["What did we learn?", help.words]);
  room.fail = Object.assign(new Error("No"), { collabCode: "collab_forbidden" });
  await click("Save for everyone");
  expect(alert()).toContain("The questions were not saved. Your access to this project is view only.");
  room.fail = null; room.status = "offline";
  await click("Save for everyone");
  expect(alert()).toContain("The questions were not saved. You are offline.");
  room.status = "live";
  expect(inputs()[0]?.value).toBe("What did we learn?");
  await click("Save for everyone");
  expect(room.get(KEY)?.value.list).toEqual([{ id: "q1", words: "What did we learn?", was: [learn.words] }, help]);
});

it("everyone’s answers to one question are a press away, with who, when and the words it had then", async () => {
  state.updates = [
    post("a1", NOW - 1000, said([{ asked: "Who helped?", text: "Ben, with the keys" }]), asha),
    post("m1", NOW - DAY, said([{ asked: help.words, text: "בן\nוגם קארה" }]), { id: "me1", name: "Me" }),
    post("b1", NOW - 8 * DAY, said([{ asked: help.words, text: "x".repeat(400) }]), ben),
  ];
  ask([learn, { id: "q2", words: "Who helped?", was: [help.words] }]);
  await mount(App);
  await unfold();
  expect([...must(asks(), "asks").querySelectorAll(".asks-list li")].map(l => l.textContent)).toEqual(["What did you learn? No answers yet", "Who helped? 3 answers"]);
  await click("Read 3 answers to “Who helped?”");
  const page = must(document.querySelector<HTMLElement>('[role="dialog"]'), "the answers");
  expect(page.getAttribute("aria-label")).toBe("Who helped?");
  expect([...page.querySelectorAll("h3")].map(h => h.textContent)).toEqual(["This week", "Last week"]);
  expect([...page.querySelectorAll(".given li")].map(l => l.lastElementChild?.textContent)).toEqual(["Asha, today", "You, yesterday, when it read “Who helped you?”", expect.stringMatching(/^Ben, .*, when it read “Who helped you\?”$/)]);
  expect(page.querySelectorAll(".given-words")[1]?.getAttribute("dir")).toBe("auto");
  await act(async () => { must([...page.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === "Close"), "Close").click(); });
  await settle();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("a viewer reads the questions and the answers and has nothing to change or fill in", async () => {
  join({ viewer: true });
  await mount(App);
  expect(asks()).toBeNull();
  await inRoom(() => { ask([help]); });
  await unfold();
  expect(asks()?.textContent).toContain("Asha changed this last, yesterday.");
  expect([...must(asks(), "asks").querySelectorAll("button, input")].map(b => b.getAttribute("aria-label") ?? b.className)).toEqual(["who-line", "Read 1 answer to “Who helped you?”"]);
  expect(fields()).toHaveLength(0);
});

it("tells a viewer they cannot post before they write a check-in, and lets them ask for access", async () => {
  join({ viewer: true });
  const who = vi.fn();
  Object.assign(mini.collab as object, { who });
  await mount(App);
  expect(root.querySelector(".composer")).toBeNull();
  expect(root.textContent).toContain("You can read the check-ins here, but not post one.");
  await click("Ask for access…");
  expect(who).toHaveBeenCalledWith({ ask: true });
});

it("a personal workspace has nothing of this and does not open the room", async () => {
  state.context = LOCAL; saveLocal([post("1", NOW, said([]))]); join();
  await mount(App);
  expect(asks()).toBeNull();
  expect(fields()).toHaveLength(0);
  expect(opened).toEqual([]);
});

it("an unposted answer comes back with its question’s words, alone too, and starting over can be taken back", async () => {
  ask([learn, help]);
  await mount(App);
  await put(answer(0), "Ask early");
  await reset();
  Object.assign(state, { context: SHARED });
  join(); ask([help]);
  await mount(App);
  expect(root.textContent).toContain("Your unposted check-in");
  expect(labels()).toEqual([help.words, learn.words]);
  expect(answer(1).value).toBe("Ask early");
  expect(root.querySelector(".composer-foot")?.textContent).toContain("2 words");
  await click("Start over");
  expect(labels()).toEqual([help.words]);
  await click("Undo");
  expect(answer(1).value).toBe("Ask early");
  // Drafting from tasks is about the usual three; what was answered stays.
  await click("Draft from my tasks");
  expect(answer(1).value).toBe("Ask early");
  // Another project has questions, and answers, of its own.
  await send("context", { ...SHARED, project: "p2" });
  expect(root.querySelector(".asked")).toBeNull();
  expect(box("Completed").value).toBe("");
});

it("a word an input method has not finished is never posted or lost", async () => {
  ask([learn]);
  await mount(App);
  const el = answer(0);
  await act(async () => { el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
  await put(el, "に");
  await click("Post check-in");
  expect(posted()).toBeUndefined();
  await act(async () => { el.value = "日本"; el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })); });
  await settle();
  await postIt();
  expect(posted()).toMatch(/## What did you learn\?\n日本$/);
});

it("too much for one check-in is said before anything is sent, with every word still there", async () => {
  ask([learn]);
  await mount(App);
  await put(answer(0), "x".repeat(10_000));
  await click("Post check-in");
  await vi.waitFor(() => expect(root.textContent).toContain("Shorten it, then post again. Nothing was posted."));
  await settle();
  expect(posted()).toBeUndefined();
  expect(answer(0).value).toHaveLength(10_000);
});

it("an answer reads under its question at a glance, in the Round-up and in the go-round", async () => {
  state.updates = [post("a1", NOW - 1000, said([{ asked: "מי עזר לך?", text: "Ben, with the keys" }]), asha), post("b1", NOW - 2000, said([{ asked: help.words, text: "Cara" }]), ben)];
  const under = (within: ParentNode) => [...within.querySelectorAll("h3, h4")].filter(h => /עזר|helped/.test(h.textContent ?? "")).map(h => [h.textContent, h.nextElementSibling?.textContent]);
  const all = [["מי עזר לך?", "Ben, with the keys"], [help.words, "Cara"]];
  await mount(App, { labsAtAGlance: true, labsRoundUp: true });
  expect(under(root)).toEqual(all);
  await click("Round-up");
  expect(under(document).filter(x => !x[1]?.includes("Show"))).toEqual(expect.arrayContaining(all));
  expect(document.body.textContent).toContain("answers to 2 questions.");
  await reset();
  Object.assign(state, { context: SHARED, updates: [post("a1", NOW - 1000, said([{ asked: "מי עזר לך?", text: "Ben, with the keys" }]), asha)] });
  const going = makeRoom<RoundValue>("round");
  joinRooms([room, going]);
  await mount(App);
  await click("Go round together");
  const round = must(root.querySelector(".round"), "the round");
  expect(under(round)).toEqual(all.slice(0, 1));
  expect(round.querySelector("h3:last-of-type")?.getAttribute("dir")).toBe("auto");
  expect(document.body.textContent).not.toContain("# Check-in");
});

it("closes the change of them once its writer may only look, unless something new is written in it", async () => {
  const lose = () => inRoom(() => { room.readOnly = true; room.say("access", {}); });
  await ask([help]);
  await mount(App);
  await unfold();
  await click("Change questions");
  expect(inputs()).toHaveLength(1);
  await lose();
  expect(inputs()).toHaveLength(0);
  await inRoom(() => { room.readOnly = false; room.say("access", {}); });
  await click("Change questions");
  await put(must(inputs()[0], "first"), "What did you learn?");
  await lose();
  expect(inputs()[0]?.value).toBe("What did you learn?");
});
