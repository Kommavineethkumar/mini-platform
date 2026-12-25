// @vitest-environment happy-dom
// Ask the team on the real App, over a small stand-in room (test/two-people.integration.test.tsx runs it on a real Portal).
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { endOfDay, noticeId } from "../src/core/notices";
import { QUESTIONS_HIDDEN_KEY, QUESTIONS_LAST_KEY, answerId, askId } from "../src/core/questions";
import { Store } from "../src/store";
import { modal } from "../src/ui/ctx";
import { audience } from "../src/ui/Redacted";
import { FakeRoom, fail } from "./fakeRoom";
import { button, key, labHost, mountLab, press, settle } from "./labKit";

const H = vi.hoisted(() => ({ collab: undefined as unknown, sent: [] as unknown[], aud: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return H.aud; }, get collab() { return H.collab; }, intents: { send: async (i: unknown) => { H.sent.push(i); return { ok: true }; } }, on: () => () => {}, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...H.aud, surface: "dashboard" }) } };
});

const NOW = new Date(2026, 0, 14, 10, 30), HOUR = 3_600_000;
const scopeOf = (ws = "w1", canWrite = true, kind = "workspace") => ({ kind, key: `${kind}:${ws}`, workspaceId: ws, label: { workspace: ws === "w1" ? "Studio" : "Other" }, role: canWrite ? "member" : "viewer", capabilities: { canRead: true, canWrite, canArrange: canWrite, isPersonal: kind === "personal" }, self: { id: "me", name: "Ben" } });
let room: FakeRoom, notes: FakeRoom, rooms: Record<string, number>, options: unknown[], failOpen: boolean, scope: ReturnType<typeof scopeOf>, heard: Set<(s: unknown) => void>;
const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;

beforeAll(async () => { await Promise.all([import("../src/ui/Notices"), import("../src/ui/Questions"), import("../src/ui/QuestionDialog"), import("../src/ui/TeamToday")]); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  scope = scopeOf(); rooms = {}; options = []; failOpen = false; heard = new Set(); H.sent = [];
  room = new FakeRoom(scope); notes = new FakeRoom(scope);
  H.collab = {
    scope: () => scope, onScope: (f: (s: unknown) => void) => { heard.add(f); return () => { heard.delete(f); }; },
    room: async (name: string, o: object) => {
      rooms[name] = (rooms[name] ?? 0) + 1;
      if (name === "notices") { notes.readOnly = !scope.capabilities.canWrite; if (notes.closed) { const r = new FakeRoom(scope); r.rows = new Map(notes.rows); notes = r; } return notes; }
      if (name !== "questions") return new Promise(() => {});
      options.push(o); if (failOpen) throw fail("network_error");
      if (room.closed) { const r = new FakeRoom(scope); r.rows = new Map(room.rows); r.seq = room.seq; r.waits = new Map(room.waits); if (r.waits.size) r.status = "offline"; room = r; }
      room.readOnly = !scope.capabilities.canWrite; return room;
    },
  };
});
afterEach(() => { vi.restoreAllMocks(); render(null, root); store?.dispose(); store = undefined; modal.value = null; H.aud = {}; audience.value = {}; (document.activeElement as HTMLElement | null)?.blur?.(); vi.useRealTimers(); });

const mount = async (o: Partial<Parameters<typeof mountLab>[1]> & { team?: boolean } = {}) => {
  vi.spyOn(Store.prototype, "orgWorkspace").mockReturnValue(o.team !== false);
  const m = await mountLab(root, { host: labHost([]), ...o });
  store = m.store; return m;
};
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v === null || v === undefined) throw new Error(`no ${what}`); return v; };
const now = async (f: () => void) => { await act(async () => f()); await settle(); };
const ask = (k: string, o: object = {}, by = "asha", at = Date.now() - HOUR) => room.put(askId(k, by), { ask: "Where for lunch on Friday?", answers: ["Thai", "Pizza", "Soup"], many: false, name: by === "me" ? "Ben" : "Asha", until: endOfDay(Date.now(), 1), rev: 1, ...o }, by, at);
const answer = (k: string, by: string, picks: number[], o: object = {}, at = Date.now() - HOUR / 2) => room.put(answerId(k, by), { to: "asha", rev: 1, picks, name: by, ...o }, by, at);
const box = () => root.querySelector<HTMLElement>('[data-testid="questions"]');
const rows = () => [...(box()?.querySelectorAll<HTMLElement>(".nt-row") ?? [])];
const row = () => must(rows()[0], "row");
const opts = (role = "radio") => [...(box()?.querySelectorAll<HTMLButtonElement>(`[role="${role}"]`) ?? [])];
const named = (el: Element, attr: string) => (el.getAttribute(attr) ?? "").split(" ").map((x) => document.getElementById(x)?.textContent).join(" ");
/** "Thai: ben, cy 2 of 3" for each answer, with its bar. */
const shown = () => [...must(box()).querySelectorAll<HTMLElement>(".qs-a")].map((a) => `${a.querySelector(".qs-t")?.textContent}: ${a.querySelector(".qs-who")?.textContent ?? "-"} ${a.querySelector(".qs-n")?.textContent ?? "-"} ${a.querySelector<HTMLElement>(".qs-bar")?.style.inlineSize}`);
const choose = (i: number, role = "radio") => now(() => { const b = must(opts(role)[i]); b.focus(); b.click(); });
const item = async (name: string) => { await now(() => must([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === name), name).click()); };
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((x) => x.textContent);
const sheet = () => must(document.querySelector<HTMLElement>('[role="dialog"]'), "sheet");
const type = (sel: string, v: string) => act(async () => { const i = must(sheet().querySelector<HTMLInputElement>(sel), sel); i.focus(); i.value = v; i.dispatchEvent(new Event(i.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
const tick = async (d: Date) => { vi.setSystemTime(d); await now(() => { must(store).minute.value = d.getTime(); }); };
const alertText = () => sheet().querySelector('[role="alert"]')?.textContent;

it("a personal workspace, or a personal copy, shows nothing and opens no room; a day without a question takes no room", async () => {
  await mount({ team: false });
  expect(rooms).toEqual({});
  render(null, root); store?.dispose();
  scope = scopeOf("w1", true, "personal");
  await mount();
  expect(rooms).toEqual({});
  render(null, root); store?.dispose();
  scope = scopeOf();
  await mount();
  expect(box()).toBeNull();
  expect(options[0]).toMatchObject({ presenceMs: 0 });
});

it("one press answers, everyone's counts and names show at once, and it says so before", async () => {
  ask("a"); answer("a", "Cy", [0]); answer("a", "Dee", [1]);
  await mount();
  expect(row().querySelector(".nt-meta")?.textContent).toBe("Asha asks. Open until the end of tomorrow. Everyone sees who chose what.");
  const group = must(box()?.querySelector('[role="radiogroup"]'));
  expect(named(group, "aria-labelledby")).toBe("Where for lunch on Friday?");
  expect(named(group, "aria-describedby")).toContain("Everyone sees who chose what.");
  expect(opts().map((o) => [named(o, "aria-labelledby"), o.getAttribute("aria-checked")])).toEqual([["Thai", "false"], ["Pizza", "false"], ["Soup", "false"]]);
  expect(shown()).toEqual(["Thai: Cy 1 of 2 people 50%", "Pizza: Dee 1 of 2 people 50%", "Soup: - 0 of 2 people 0%"]);
  await choose(0);
  expect(room.writes).toEqual([{ id: "answer.a.me", value: { to: "asha", rev: 1, picks: [0], name: "Ben" } }]);
  expect(shown()).toEqual(["Thai: You, Cy 2 of 3 people 67%", "Pizza: Dee 1 of 3 people 33%", "Soup: - 0 of 3 people 0%"]);
  expect(named(must(opts()[0]), "aria-describedby")).toBe("2 of 3 people You, Cy");
  // The same press again changes nothing; another one changes the mind.
  await choose(0);
  expect(room.writes).toHaveLength(1);
  await choose(2);
  expect(room.get("answer.a.me")?.value).toMatchObject({ picks: [2] });
  expect(opts().map((o) => o.getAttribute("aria-checked"))).toEqual(["false", "false", "true"]);
  await press("Take back my answer");
  expect(room.get("answer.a.me")).toBeUndefined();
  expect(shown()[0]).toBe("Thai: Cy 1 of 2 people 50%");
  expect(document.activeElement?.getAttribute("role")).toBe("radio"); // the button left with the answer
  expect(button("Take back my answer")).toBeUndefined();
});

it("by keyboard: one tab stop, the arrows move without choosing, and Home and End work", async () => {
  ask("a"); answer("a", "me", [1]);
  await mount();
  const stops = () => opts().map((o) => o.tabIndex);
  expect(stops()).toEqual([-1, 0, -1]);
  const at = () => opts().indexOf(document.activeElement as HTMLButtonElement);
  await now(() => must(opts()[1]).focus());
  for (const [k, to] of [["ArrowDown", 2], ["ArrowDown", 0], ["ArrowUp", 2], ["ArrowRight", 0], ["ArrowLeft", 2], ["Home", 0], ["End", 2]] as const) { await key(must(document.activeElement), k); expect(at(), k).toBe(to); }
  expect(room.writes).toEqual([]);
  expect(stops()).toEqual([-1, -1, 0]);
  await now(() => (document.activeElement as HTMLElement).blur());
  expect(stops()).toEqual([-1, 0, -1]);
});

it("where several may be chosen they are checkboxes, and people are counted once", async () => {
  ask("a", { many: true }); answer("a", "Cy", [0, 1]);
  await mount();
  expect(row().textContent).toContain("Choose as many as you like.");
  expect(box()?.querySelector('[role="group"]')).toBeTruthy();
  await choose(1, "checkbox"); await choose(2, "checkbox");
  expect(room.get("answer.a.me")?.value).toMatchObject({ picks: [1, 2] });
  expect(shown()).toEqual(["Thai: Cy 1 of 2 people 50%", "Pizza: You, Cy 2 of 2 people 100%", "Soup: You 1 of 2 people 50%"]);
  await choose(1, "checkbox"); await choose(2, "checkbox");
  expect(room.get("answer.a.me")).toBeUndefined(); // nothing chosen is no answer
  expect(shown()[0]).toBe("Thai: Cy 1 of 1 person 100%");
});

it("presses made while one is on its way are not lost: the last one is what is kept", async () => {
  ask("a", { many: true });
  await mount();
  const real = room.update.bind(room); let go = () => {};
  vi.spyOn(room, "update").mockImplementationOnce(async (...a: Parameters<typeof real>) => { await new Promise<void>((r) => { go = r; }); return real(...a); });
  await choose(0, "checkbox"); await choose(1, "checkbox"); await choose(0, "checkbox"); await choose(2, "checkbox");
  expect(opts("checkbox").map((o) => o.getAttribute("aria-checked"))).toEqual(["false", "true", "true"]);
  expect(room.writes).toEqual([]);
  await now(() => go());
  expect(room.writes.map((w) => (w.value as { picks: number[] }).picks)).toEqual([[0], [1, 2]]);
  expect(opts("checkbox").map((o) => o.getAttribute("aria-checked"))).toEqual(["false", "true", "true"]);
});

it("a press that comes too late, is refused, or meets other words says why, and the sentence stays", async () => {
  ask("a");
  await mount();
  room.refuse = ["collab_forbidden"]; await choose(0);
  expect(row().querySelector('[role="alert"]')?.textContent).toBe("You can no longer do this here, so nothing was changed.");
  expect(opts()[0]?.getAttribute("aria-checked")).toBe("false");
  // Reworded on its way here.
  room.rows.set("ask.a.asha", { ...must(room.rows.get("ask.a.asha")), value: { ...(must(room.rows.get("ask.a.asha")).value as object), rev: 2, answers: ["Ramen", "Tacos"] } });
  await choose(0);
  expect(row().querySelector('[role="alert"]')?.textContent).toBe("The question was just changed. Read it again, then answer.");
  expect(opts().map((o) => o.querySelector(".qs-t")?.textContent)).toEqual(["Ramen", "Tacos"]);
  await choose(0);
  expect(row().querySelector('[role="alert"]')).toBeNull();
  // Closed on its way here: the outcome is there, and so is the reason.
  room.rows.set("ask.a.asha", { ...must(room.rows.get("ask.a.asha")), at: Date.now() + 1, value: { ...(must(room.rows.get("ask.a.asha")).value as object), closed: true } });
  await choose(1);
  expect(box()?.querySelector(".qs-out")?.textContent).toBe("Ramen, 1 of 1");
  expect(row().querySelector('[role="alert"]')?.textContent).toBe("This question has just closed, so your answer stays as it was.");
  // Taken down on its way here.
  render(null, root); store?.dispose(); room.rows.clear(); ask("b");
  await mount();
  room.rows.delete("ask.b.asha"); await choose(0);
  expect(box()).toBeNull();
  expect(store?.toastText.value).toBe("This question was just taken down.");
});

it("an answer that crossed with other words, or came after the end, is not counted and says so", async () => {
  ask("a", { rev: 2 }); answer("a", "me", [0]);
  await mount();
  expect(row().textContent).toContain("The question was changed as you answered, so your answer does not count. Choose again.");
  expect(shown()[0]).toBe("Thai: - - 0%");
  await now(() => { ask("a", { until: Date.now() - HOUR }, "asha", Date.now() - 3 * HOUR); });
  expect(row().textContent).toContain("Your answer came after this closed, so it does not count.");
  expect(box()?.querySelector(".qs-out")?.textContent).toBe("Nobody answered");
});

it("a viewer sees it all and is offered nothing that cannot work", async () => {
  scope = scopeOf("w1", false);
  ask("a"); answer("a", "Cy", [0]);
  await mount();
  expect(row().textContent).toContain("Only members can answer.");
  expect([...must(box()).querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Hide"]);
  expect(shown()).toEqual(["Thai: Cy 1 of 1 person 100%", "Pizza: - 0 of 1 person 0%", "Soup: - 0 of 1 person 0%"]);
  expect(box()?.querySelector("ul.qs-answers")?.getAttribute("aria-label")).toBe("Answers");
});

it("when its time is over the outcome shows, with who chose what a press away, and it goes by itself after some days", async () => {
  ask("a", { until: endOfDay(Date.now()) }); for (const [i, p] of [0, 0, 0, 0, 1, 2].entries()) answer("a", `P${i}`, [p]);
  await mount();
  expect(box()?.querySelector(".qs-out")).toBeNull();
  await tick(new Date(2026, 0, 15, 9, 0));
  expect(box()?.querySelector(".qs-out")?.textContent).toBe("Thai, 4 of 6");
  expect(store?.announce.value).toBe("“Where for lunch on Friday?” has closed: Thai, 4 of 6.");
  expect(row().textContent).toContain("This closed yesterday.");
  expect(opts()).toHaveLength(0);
  await press("Show who chose what");
  expect(shown()[0]).toBe("Thai: P0, P1, P2, P3 4 of 6 people 67%");
  expect(box()?.querySelectorAll("[data-most]")).toHaveLength(1);
  await tick(new Date(2026, 0, 17, 23, 59));
  expect(rows()).toHaveLength(1);
  await tick(new Date(2026, 0, 18, 0, 0));
  expect(box()).toBeNull();
  await tick(new Date(2026, 0, 22, 0, 0)); // nobody else came by: anyone who may write clears it
  expect([...room.rows.keys()]).toEqual([]);
});

it("Hide folds it away and tells nobody; whoever answered still reads how it ended", async () => {
  ask("a"); ask("b", { ask: "Which day for the retro?", until: endOfDay(Date.now(), 2) }, "cy"); answer("a", "me", [0]);
  const { mem } = await mount();
  await press("Hide");
  expect(document.activeElement?.querySelector(".nt-text")?.textContent).toBe("Which day for the retro?");
  await press("Hide");
  expect(rows()).toHaveLength(0);
  expect(room.writes).toEqual([]);
  expect(document.activeElement?.textContent).toBe("2 questions folded away");
  expect(Object.keys((mem.get(QUESTIONS_HIDDEN_KEY) as { keys: object }).keys)).toEqual(["a.1.asha", "b.1.cy"]);
  await press("2 questions folded away");
  expect(rows()).toHaveLength(2);
  await now(() => { (document.activeElement as HTMLElement).blur(); ask("a", { closed: true }, "asha", Date.now()); ask("b", { ask: "Which day for the retro?", closed: true }, "cy", Date.now()); });
  expect([...must(box()).querySelectorAll(".nt-card")].map((c) => [...c.querySelectorAll(".nt-text")].map((t) => t.textContent))).toEqual([["Where for lunch on Friday?"], ["Which day for the retro?"]]);
});

it("one that arrives is said once; while the person is busy below it waits, and its button stands clear of the notices' one", async () => {
  await mount();
  const line = must(root.querySelector<HTMLElement>(".tt-in"));
  await now(() => line.focus());
  await now(() => { ask("a"); });
  expect(store?.announce.value).toBe("Asha asks: Where for lunch on Friday?");
  expect(box()).toBeNull();
  await now(() => notes.put(noticeId("n", "asha"), { text: "Freeze", name: "Asha", until: endOfDay(Date.now(), 1), rev: 1 }, "asha"));
  expect([...root.querySelectorAll(".scroll > .nt-wait")].map((w) => w.textContent)).toEqual(["New notice from Asha", "New question from Asha"]);
  await press("New question from Asha");
  expect(rows()).toContain(document.activeElement);
  // It stands on the page now: an answer, a change and its end happen where it is.
  await now(() => answer("a", "Cy", [0]));
  await now(() => ask("a", { closed: true }, "asha", Date.now()));
  expect(box()?.querySelector(".qs-out")?.textContent).toBe("Thai, 1 of 1");
  expect(root.textContent).not.toContain("A question has closed");
});

it("asking: words, answers, one or several, until when, and who will see it", async () => {
  await mount();
  await press("More for Team today");
  expect(items().slice(0, 3)).toEqual(["Put up a notice…", "Ask the team…", "Add a date for the team…"]);
  await item("Ask the team…");
  expect(sheet().textContent).toContain("Everyone in Studio sees it at the top of their Dashboard, and who chose what.");
  expect(sheet().querySelector<HTMLSelectElement>("select")?.value).toBe("tomorrow");
  await press("Ask");
  expect(alertText()).toBe("Write the question first.");
  expect(document.activeElement?.getAttribute("name")).toBe("question-ask");
  await type('[name="question-ask"]', "x".repeat(141)); await press("Ask");
  expect(alertText()).toBe("Keep the question to 140 characters.");
  await type('[name="question-ask"]', " Which  day for the retro? "); await press("Ask");
  expect(alertText()).toBe("Give at least two answers to choose from.");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Answer 1");
  await type('[name="question-answer-0"]', "Tuesday"); await key(must(document.activeElement), "Enter");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Answer 2");
  await type('[name="question-answer-1"]', "tuesday"); await press("Ask");
  expect(alertText()).toBe("This answer is there already.");
  await type('[name="question-answer-1"]', "Wednesday"); await key(must(document.activeElement), "Enter");
  await vi.waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Answer 3"));
  for (let i = 0; i < 3; i++) await press("Add an answer");
  expect(sheet().querySelectorAll('[name^="question-answer-"]')).toHaveLength(6);
  expect(button("Add an answer")).toBeUndefined();
  await type('[name="question-answer-5"]', "Friday");
  await now(() => must(sheet().querySelector<HTMLInputElement>('input[type="checkbox"]')).click());
  await type("select", "day"); await type('[name="question-day"]', "2026-01-14"); await type('[name="question-time"]', "09:00"); await press("Ask");
  expect(alertText()).toMatch(/^Choose a time from now to .*13.*\.$/);
  await type('[name="question-time"]', "16:00");
  await key(must(sheet().querySelector('[name="question-answer-5"]')), "Enter", { ctrlKey: true });
  expect(room.writes).toEqual([{ id: expect.stringMatching(/^ask\.q_[0-9a-z]+\.me$/), value: { ask: "Which day for the retro?", answers: ["Tuesday", "Wednesday", "Friday"], many: true, name: "Ben", until: new Date(2026, 0, 14, 16).getTime(), rev: 1 } }]);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(store?.toastText.value).toMatch(/^Your question is up\. Everyone in Studio sees it until today at (4:00\s?PM|16:00)\.$/);
  expect(row().textContent).toContain("You asked this.");
  await choose(0, "checkbox"); // the asker has a say as well
  expect(shown()[0]).toBe("Tuesday: You 1 of 1 person 100%");
});

it("one's own can be changed while nobody has answered; after that only when it closes, also when the answer comes meanwhile", async () => {
  ask("a", {}, "me");
  await mount();
  await press("More for your question");
  expect(items()).toEqual(["Change…", "Close it now", "Hide for me", "Take down for everyone"]);
  await item("Change…");
  await type('[name="question-answer-2"]', ""); await type('[name="question-answer-1"]', "Ramen"); await press("Save");
  expect(room.get("ask.a.me")?.value).toMatchObject({ answers: ["Thai", "Ramen"], rev: 2, until: endOfDay(NOW.getTime(), 1) });
  await press("More for your question"); await item("Change…");
  await type('[name="question-answer-1"]', "Sushi");
  await now(() => answer("a", "Cy", [1], { to: "me", rev: 2 }));
  expect(sheet().querySelector('[name="question-ask"]')).toBeNull();
  expect(sheet().textContent).toContain("Somebody answered while you were changing this, so the question and its answers stay as they were.");
  await type("select", "week"); await press("Save");
  expect(room.get("ask.a.me")?.value).toMatchObject({ ask: "Where for lunch on Friday?", answers: ["Thai", "Ramen"], rev: 2, until: endOfDay(NOW.getTime(), 7) });
  expect(store?.toastText.value).toMatch(/^Your question is now open until the end of /);
  expect(shown()[1]).toBe("Ramen: Cy 1 of 1 person 100%");
  // An answer this page has not heard of yet is met at the write.
  room.rows.delete("answer.a.Cy"); await now(() => room.say("change"));
  await press("More for your question"); await item("Change…");
  await type('[name="question-ask"]', "Something else?");
  room.rows.set("answer.a.Cy", { id: "answer.a.Cy", by: "Cy", at: Date.now(), seq: 99, value: { to: "me", rev: 2, picks: [1], name: "Cy" } });
  await press("Save");
  expect(alertText()).toBe("Somebody has answered by now, so the question and its answers stay as they are. You can still change when it closes.");
  expect(room.get("ask.a.me")?.value).toMatchObject({ ask: "Where for lunch on Friday?", rev: 2 });
});

it("closing it early shows the outcome with a way back, and taking it down brings back the answers", async () => {
  ask("a", {}, "me"); answer("a", "Cy", [1], { to: "me" });
  await mount();
  await press("More for your question"); await item("Close it now");
  expect(room.get("ask.a.me")?.value).toMatchObject({ closed: true });
  expect(box()?.querySelector(".qs-out")?.textContent).toBe("Pizza, 1 of 1");
  expect(row().textContent).toContain("You closed this just now.");
  expect(rows()).toContain(document.activeElement);
  expect(store?.toastText.value).toBe("Your question is closed for everyone. Pizza, 1 of 1.");
  await press("Undo");
  expect(room.get("ask.a.me")?.value).not.toHaveProperty("closed");
  expect(opts()).toHaveLength(3);
  await press("More for your question"); await item("Take down for everyone");
  expect(box()).toBeNull();
  expect(document.activeElement?.textContent).toBe("Edit");
  await press("Undo");
  expect(shown()[1]).toBe("Pizza: Cy 1 of 1 person 100%");
  await tick(new Date(2026, 0, 16, 9, 0));
  await press("More for your question");
  expect(items()).toEqual(["Hide for me", "Take down for everyone"]);
});

it("two of one's own are enough and the sheet says why; words typed and left, or never sent, are there the next time", async () => {
  ask("a", {}, "me"); ask("b", {}, "me");
  await mount();
  await press("More for Team today"); await item("Ask the team…");
  expect(sheet().textContent).toContain("You have 2 questions open. Close one, or take it down, to ask another.");
  expect(sheet().querySelector("input")).toBeNull();
  await press("Close");
  await now(() => { room.drop("ask.a.me"); room.kept = [{ op: "set", id: "ask.q.me", value: { ask: "Lost?", answers: ["Yes", "No"], many: true, name: "Ben", until: endOfDay(Date.now()), rev: 1 } }]; room.say("unsent"); });
  expect(store?.toastText.value).toContain("Your question did not reach your team.");
  await press("More for Team today"); await item("Ask the team…");
  expect([...sheet().querySelectorAll<HTMLInputElement>('input[type="text"]')].map((i) => i.value)).toEqual(["Lost?", "Yes", "No"]);
  await type('[name="question-ask"]', "Kept?"); await press("Close");
  await press("More for Team today"); await item("Ask the team…");
  expect(sheet().querySelector<HTMLInputElement>('[name="question-ask"]')?.value).toBe("Kept?");
  // Another workspace: the sheet closes and the words do not follow.
  scope = scopeOf("w2"); room = new FakeRoom(scope); notes = new FakeRoom(scope);
  await now(() => { for (const f of [...heard]) f(scope); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(store?.toastText.value).toBe("The workspace changed, so your question was not asked.");
  await press("More for Team today"); await item("Ask the team…");
  expect(sheet().querySelector<HTMLInputElement>('[name="question-ask"]')?.value).toBe("");
});

it("another workspace while an answer is on its way: nothing of it shows or is written there", async () => {
  ask("a");
  await mount();
  let go = () => {};
  vi.spyOn(room, "update").mockImplementationOnce(async () => { await new Promise<void>((r) => { go = r; }); throw fail("collab_closed"); });
  await choose(0);
  scope = scopeOf("w2"); room = new FakeRoom(scope); ask("a");
  await now(() => { for (const f of [...heard]) f(scope); });
  await now(() => go());
  expect(room.writes).toEqual([]);
  expect(opts().map((o) => o.getAttribute("aria-checked"))).toEqual(["false", "false", "false"]);
  expect(store?.toastText.value).toBe("The workspace changed, so this may not have been saved there.");
});

it("offline: closing, changing or taking down one's own is said to wait", async () => {
  ask("a", {}, "me");
  await mount();
  await now(() => { room.status = "offline"; room.say("status"); });
  await press("More for your question"); await item("Change…");
  await type('[name="question-ask"]', "Where for lunch on Monday?"); await press("Save");
  expect(store?.toastText.value).toBe("Your question is changed. It is sent when Mini is back online.");
  await press("More for your question"); await item("Close it now");
  expect(store?.toastText.value).toBe("Your question is closed for everyone. Nobody answered. It is sent when Mini is back online.");
  await press("Undo");
  await press("More for your question"); await item("Take down for everyone");
  expect(store?.toastText.value).toBe("Your question is taken down for everyone. It is sent when Mini is back online.");
  await press("Undo");
  expect(room.get("ask.a.me")?.value).toMatchObject({ ask: "Where for lunch on Monday?" });
});

it("offline: it shows as last seen, and answering waits; the last known copy is there at once", async () => {
  ask("a"); answer("a", "Cy", [0]);
  const { mem } = await mount();
  await vi.waitFor(() => expect(mem.get(QUESTIONS_LAST_KEY)).toMatchObject({ scope: "workspace:w1", me: "me" }));
  await now(() => { room.status = "offline"; room.say("status"); });
  expect(box()?.textContent).toContain("Offline. This is as you last saw it. You can answer when Mini is back online.");
  expect(opts().every((o) => o.getAttribute("aria-disabled") === "true")).toBe(true);
  await choose(1);
  expect(room.writes).toEqual([]);
  render(null, root); store?.dispose();
  failOpen = true;
  await mount({ mem });
  expect(shown()[0]).toBe("Thai: Cy 1 of 1 person 100%");
  expect(box()?.textContent).toContain("This is as you last saw it.");
});

it("shows, and can be asked and answered, on a dashboard the organisation set; never while presenting", async () => {
  ask("a");
  await mount();
  await now(() => { must(store).fixed.value = true; });
  await choose(0);
  expect(room.writes).toHaveLength(1);
  await press("More"); await item("Ask the team…");
  expect(sheet().querySelector('[name="question-ask"]')).toBeTruthy();
  await press("Cancel");
  await now(() => { H.aud = { presenting: true }; audience.value = H.aud; });
  expect(box()).toBeNull();
});

it("bad entries, long words, many names and right-to-left text", async () => {
  ask("a", { ask: "איפה אוכלים ביום שישי?", answers: ["x".repeat(400), "תאילנדי"] });
  for (let i = 0; i < 12; i++) answer("a", `P${i}`, [1], { name: i ? `P${i}` : "" });
  answer("a", "me", [1]);
  room.put("ask.bad.asha", { ask: "Bad", answers: ["One"], many: false, name: "", until: 5, rev: 1 }, "asha");
  room.put("answer.a.vic", { to: "asha", rev: 1, picks: [0], name: "Vic" }, "mallory");
  await mount();
  expect(rows()).toHaveLength(1);
  expect(row().querySelector(".nt-text")?.getAttribute("dir")).toBe("auto");
  expect(box()?.querySelector(".qs-t")?.textContent).toBe("x".repeat(60));
  expect(shown()[1]).toBe("תאילנדי: You, A teammate, P1 and 10 more 13 of 13 people 100%");
  await press("Show all names");
  expect(box()?.textContent).toContain("P11");
});
