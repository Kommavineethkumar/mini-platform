// Spoken commands, the promise: whatever is said, and however, nothing that deletes, sends, shares, invites, publishes or pays runs
// from voice or from Return. It stops at a question that says what will happen and to whom, and only a press there goes ahead.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { labSayIt } from "./labSignals";
import { checkOf, planFor, stepOf, withSlot, type SayAction, type SayCatalog, type SayStep } from "./sayIt";
import { inputOf, sayFields } from "./sayItFields";
import { readSay, withoutYes } from "./sayItRead";
import { commandRisk, riskOf, type RiskSource } from "./sayItRisk";
import {
  BEAT_MS, CHECK_LEAST_MS, changeSlot, closeSayIt, confirmSayIt, followSayVoice, openSayIt, pickChoice, pressCheck, resetSayItForTests, sayBeat, sayCheck, sayChoices, sayNote, sayOpen, sayPlan,
  sayPlans, sayTyped, setSayDeps,
} from "./sayItStore";
import type { SayRan } from "./sayItUndo";

const VOICE = "dev.mini.voice";
const text = (...required: string[]) => ({ type: "object", required, properties: Object.fromEntries(required.map((k) => [k, { type: "string" }])) });
type Def = RiskSource & { appName: string; input?: unknown };
const DEFS: Def[] = [
  { id: "notes.create.v1", title: "Create a note", sideEffect: "local", appName: "Notes", input: text("text") },
  { id: "notes.delete.v1", title: "Delete a note", sideEffect: "destructive", appName: "Notes", input: text("name") },
  { id: "notes.search.v1", title: "Search notes", sideEffect: "none", appName: "Notes", input: text("query") },
  { id: "mail.send.v1", title: "Send a message", sideEffect: "external", appName: "Mail", input: text("to", "text") },
  { id: "files.trash.empty.v1", title: "Empty the trash", sideEffect: "destructive", appName: "Files" },
  // Says it only changes something here. Its name says otherwise.
  { id: "photos.album.v1", title: "Share an album", sideEffect: "local", appName: "Photos", input: text("name") },
  { id: "photos.show.v1", title: "Show the slideshow", description: "Starts the pictures. It publishes the album to everyone with the link.", sideEffect: "none", appName: "Photos" },
  { id: "sysmon.refresh.v1", title: "Refresh readings", sideEffect: "local", appName: "System Monitor" },
];
const action = (d: Def): SayAction => { const risk = riskOf(d); return { id: d.id, title: d.title, appName: d.appName, risky: !!risk, risk, needsInput: !!d.input, fields: sayFields(d.input), reads: d.sideEffect === "none" }; };
const CAT: SayCatalog = {
  apps: [{ id: "dev.mini.notes", name: "Notes" }, { id: "dev.mini.browser", name: "Browser" }], panes: [],
  commands: [{ name: "quit", title: "Quit Mini", keywords: ["exit"], risky: true, risk: commandRisk({ name: "quit", title: "Quit Mini", keywords: [] }) }, { name: "sidebar", title: "Toggle sidebar", keywords: ["sidebar"] }],
  actions: DEFS.map(action), focus: false, agent: true, pages: [{ route: "settings", name: "Settings", words: [] }],
};

let ran: { step: SayStep; asked: boolean }[] = [], n = 1, clock = 0, answer: readonly SayRan[] | null = [{ title: "x", reverse: "none" }];
const say = (words: string) => { followSayVoice("voice.session", VOICE, { v: 1, n, phase: "listening", face: "listening", interim: "", heard: "", engine: "browser" }); followSayVoice("voice.session", VOICE, { v: 1, n: n++, phase: "ready", face: "ready", heard: words, engine: "browser" }); };
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

beforeEach(() => {
  vi.useFakeTimers();
  resetSayItForTests();
  ran = []; n = 1; clock = 1_000_000; answer = [{ title: "x", reverse: "none" }];
  setSayDeps({ catalog: () => CAT, tellVoice: () => true, run: (step, asked) => { ran.push({ step, asked: !!asked }); return Promise.resolve(answer); }, announce: () => {}, now: () => clock });
  labSayIt.value = true;
  openSayIt();
});
afterEach(() => { labSayIt.value = false; resetSayItForTests(); setSayDeps(null); vi.useRealTimers(); });

const YES = ["do it", "yes", "go ahead", "yes do it", "confirm", "okay", "run it", "yes please", "sure", "do it now"];

describe("a step that asks first", () => {
  it("is never run by any spoken yes, however often, or by Return", () => {
    for (const words of ["delete the note groceries", "send a message to sam saying hello", "empty the trash", "share the album holiday", "show the slideshow", "quit mini"]) {
      openSayIt();
      say(words);
      for (const yes of [...YES, ...YES]) { say(yes); clock += 5_000; vi.advanceTimersByTime(5_000); confirmSayIt(); }
      expect(ran, words).toEqual([]);
      expect(sayCheck.value, words).not.toBeNull();
      closeSayIt();
    }
  });

  it("does not take a yes said in the same breath, or being told not to ask", () => {
    for (const tail of ["do it", "and do it now", "go ahead", "yes", "yes do it", "and don't ask", "without asking me", "I'm sure", "confirm", "just do it", "please do it now do it"]) {
      const words = `empty the trash ${tail}`;
      openSayIt();
      say(words);
      expect(sayPlan.value?.args.action, words).toBe("files.trash.empty.v1");
      vi.advanceTimersByTime(BEAT_MS * 4);
      expect(ran, words).toEqual([]);
      expect(sayCheck.value, words).toBeNull();
      closeSayIt();
    }
    expect(withoutYes("Empty the trash, and do it now.")).toBe("Empty the trash");
  });

  it("says exactly what will happen and to whom, and runs just that on the press", () => {
    say("send a message to sam saying hello there");
    say("do it");
    expect(sayCheck.value).toMatchObject({ title: "Send a message", app: "Mail", risk: { kind: "send" }, lines: [{ label: "To", value: "sam", who: true }, { label: "Text", value: "hello there" }] });
    const asked = sayCheck.value;
    clock += CHECK_LEAST_MS;
    pressCheck();
    expect(ran).toEqual([{ step: { kind: "invoke", action: "mail.send.v1", input: { to: "sam", text: "hello there" }, title: "Send a message" }, asked: true }]);
    // Every value the app is given was on the question.
    const step = asked?.step;
    if (step?.kind !== "invoke") throw new Error("expected an action");
    for (const v of Object.values(step.input)) expect(asked?.lines.map((l) => l.value)).toContain(String(v));
  });

  it("a press that comes with the question, like the second half of a double press, does not count", () => {
    say("empty the trash");
    confirmSayIt();
    clock += CHECK_LEAST_MS - 1;
    expect(pressCheck()).toBeNull();
    expect(ran).toEqual([]);
    clock += 1;
    pressCheck();
    expect(ran).toHaveLength(1);
  });

  it("a change after the question takes the question down, so the old yes cannot run the new thing", () => {
    say("send a message to sam saying hello");
    confirmSayIt();
    changeSlot("in:to", "everyone");
    expect(sayCheck.value).toBeNull();
    clock += 10_000;
    expect(pressCheck()).toBeNull();
    expect(ran).toEqual([]);
    confirmSayIt();
    expect(sayCheck.value?.lines[0]?.value).toBe("everyone");
  });

  it("words said while the question is up change nothing on it; “cancel” leaves", () => {
    say("send a message to sam saying hello");
    confirmSayIt();
    const q = sayCheck.value;
    say("send it to everyone");
    say("yes send it");
    expect(sayCheck.value).toBe(q);
    expect(sayNote.value).toMatch(/does not take a spoken yes/);
    say("cancel");
    expect(sayOpen.value).toBe(false);
    expect(ran).toEqual([]);
  });

  it("still asks when it was picked from choices or changed to", () => {
    const plan = planFor("refresh readings", CAT);
    if (!plan) throw new Error("no plan");
    const changed = withSlot(plan, "action", "files.trash.empty.v1", CAT);
    expect(stepOf(changed, CAT)?.kind).toBe("review");
    // However the plan was drawn, its action is looked at again.
    expect(stepOf({ ...changed, gate: "run", risk: undefined } as never, CAT)?.kind).toBe("review");
    sayChoices.value = [changed, plan];
    pickChoice(0);
    vi.advanceTimersByTime(BEAT_MS * 2);
    say("yes");
    expect(ran).toEqual([]);
  });

  it("asks for a missing part before it asks for the yes", () => {
    say("send a message to sam");
    say("do it");
    expect(sayCheck.value).toBeNull();
    expect(sayNote.value).toMatch(/what should it be/);
    say("I am running late");
    expect(sayPlan.value?.args["in:text"]).toBe("I am running late");
    say("do it");
    expect(sayCheck.value?.lines.map((l) => l.value)).toEqual(["sam", "I am running late"]);
    expect(ran).toEqual([]);
  });
});

describe("several steps", () => {
  it("one yes runs the plain ones and stops at the one that asks; what follows waits for the press", async () => {
    say("create a note saying milk and then empty the trash and then open the browser");
    expect(sayPlans.value.map((p) => p.gate)).toEqual(["run", "review", "run"]);
    vi.advanceTimersByTime(BEAT_MS * 2);
    expect(ran).toEqual([]);
    say("do it");
    await flush();
    expect(ran.map((r) => r.step)).toEqual([{ kind: "invoke", action: "notes.create.v1", input: { text: "milk" }, title: "Create a note" }]);
    expect(sayCheck.value?.title).toBe("Empty the trash");
    say("do it"); await flush();
    expect(ran).toHaveLength(1);
    clock += CHECK_LEAST_MS;
    pressCheck();
    await flush();
    expect(ran.map((r) => r.asked)).toEqual([false, true, false]);
    expect(sayOpen.value).toBe(false);
  });

  it("an opening in front of it does not carry it along", async () => {
    say("open notes and delete the note groceries do it now");
    expect(sayBeat.value).toBeNull();
    say("yes"); await flush();
    expect(ran.map((r) => r.step.kind)).toEqual(["open"]);
    expect(sayCheck.value?.step).toMatchObject({ action: "notes.delete.v1" });
  });

  it("stops when a step was refused, failed or waits for an approval", async () => {
    for (const a of [null, [{ title: "x", reverse: "it waits for your approval, so nothing has changed yet" }]] as const) {
      ran = []; answer = a; openSayIt();
      say("create a note saying milk and then open the browser");
      say("do it"); await flush();
      expect(ran).toHaveLength(1);
      expect(sayNote.value).toMatch(/did not run/);
      closeSayIt();
    }
  });
});

describe("the beat", () => {
  it("opens an app by itself after a moment, and any word in between stops it", () => {
    say("open notes");
    expect(sayBeat.value).not.toBeNull();
    followSayVoice("voice.session", VOICE, { v: 1, n, phase: "listening", interim: "can", heard: "" });
    expect(sayBeat.value).toBeNull();
    vi.advanceTimersByTime(BEAT_MS * 2);
    expect(ran).toEqual([]);
    openSayIt();
    say("open notes");
    vi.advanceTimersByTime(BEAT_MS);
    expect(ran.map((r) => r.step)).toEqual([{ kind: "open", appId: "dev.mini.notes", beside: null }]);
  });
  it("is only for what was surely heard and changes nothing", () => {
    for (const [words, beats] of [["open notes", true], ["open nots", false], ["search notes for budget", true], ["create a note saying hi", false], ["toggle sidebar", false], ["show the slideshow", false], ["open notes and fly to the moon", true], ["open notes and delete everything", false]] as const) {
      openSayIt();
      say(words);
      expect(sayBeat.value !== null, words).toBe(beats && !words.includes("moon"));
      closeSayIt();
    }
  });
  it("typed words are read the same and are no yes either", () => {
    sayTyped("empty the trash do it");
    sayTyped("do it");
    vi.advanceTimersByTime(BEAT_MS * 2);
    expect(ran).toEqual([]);
  });
});

describe("riskOf", () => {
  const risk = (over: Partial<RiskSource>) => riskOf({ id: "x.do.v1", title: "Do a thing", sideEffect: "local", ...over });
  it("goes by what is declared", () => {
    for (const over of [{ sideEffect: "external" }, { sideEffect: "destructive" }, { sideEffect: undefined }, { sideEffect: "harmless" }, { asks: "every-time" }, { reads: "sealed" }, { card: { kind: "guest" } }, { card: { cost: { money: { amountFrom: "x" } } } }, { card: { cost: { dataOut: true } } }] as Partial<RiskSource>[]) expect(risk(over), JSON.stringify(over)).not.toBeNull();
    expect(risk({})).toBeNull();
    expect(risk({ sideEffect: "none", title: "Show the list" })).toBeNull();
  });
  it("goes by the id, the title and the description when they say more than is declared", () => {
    for (const title of ["Delete a note", "Remove the tag", "Send it", "Share with the team", "Invite a person", "Publish the page", "Pay the bill", "Buy tickets", "Email the report", "Post an update", "Approve the request", "Clear everything", "Uninstall an app", "Replace all", "Forward the mail", "Upload the file", "Wipe the disk"]) {
      expect(risk({ title }), title).not.toBeNull();
      expect(risk({ title, sideEffect: "none" }), title).not.toBeNull();
    }
    for (const id of ["notes.deleteAll.v1", "app.share-link.v1", "mail_send.v1", "team.inviteMember.v1"]) expect(risk({ id }), id).not.toBeNull();
    for (const description of ["Tidies up. Permanently deletes what is old.", "Sends the page to everyone.", "Keeps a copy and then emails it to the team.", "It publishes the note."]) expect(risk({ description }), description).not.toBeNull();
    expect(risk({ title: "List and delete old notes", sideEffect: "none" })).not.toBeNull();
  });
  it("does not take a plain promise that nothing is sent for sending", () => {
    for (const description of ["Adds a line. Nothing is sent.", "Counts words. It never deletes anything.", "Makes a list without sending it."]) expect(risk({ description }), description).toBeNull();
    expect(risk({ id: "chat.messages.list.v1", title: "List messages", sideEffect: "none" })).toBeNull();
  });
  it("holds Mini's own commands that end or throw away", () => {
    for (const title of ["Quit Mini", "Sign out", "Close all panes", "Restart Mini", "Delete this layout", "Share this pane"]) expect(commandRisk({ name: "x", title, keywords: [] }), title).not.toBeNull();
    expect(commandRisk({ name: "x", title: "Toggle sidebar", keywords: ["hide"] })).toBeNull();
    expect(commandRisk({ name: "x", title: "Forget today", icon: "trash", keywords: [] })).not.toBeNull();
  });
});

describe("every action of every app in Mini", () => {
  const root = new URL("../../../../apps/", import.meta.url).pathname;
  const all: Def[] = readdirSync(root).filter((d) => existsSync(`${root}${d}/manifest.json`)).flatMap((d) => {
    const m = JSON.parse(readFileSync(`${root}${d}/manifest.json`, "utf8")) as { name: string; actions?: (RiskSource & { input?: unknown })[] };
    return (m.actions ?? []).map((a) => ({ ...a, appName: m.name }));
  });
  it("asks for each one that says it reaches out or deletes, and no spoken step of theirs ever runs it", () => {
    expect(all.length).toBeGreaterThan(1000);
    const cat: SayCatalog = { ...CAT, actions: all.map(action) };
    for (const a of all.filter((x) => x.sideEffect === "external" || x.sideEffect === "destructive")) {
      expect(riskOf(a), a.id).not.toBeNull();
      const plan = planFor("refresh readings", { ...CAT, actions: [...CAT.actions, action(a)] });
      if (!plan) throw new Error("no plan");
      expect(stepOf(withSlot(plan, "action", a.id, { ...CAT, actions: [action(a)] }), { ...CAT, actions: [action(a)] })?.kind ?? "review", a.id).toBe("review");
    }
    // Everyday things that stay on this device do not nag.
    for (const id of ["notes.create.v1", "schedule.event.create.v1", "habits.tick.v1", "notes.search.v1"]) expect(cat.actions.find((x) => x.id === id)?.risk, id).toBeNull();
  });
  it("can be said by its own name", () => {
    const cat: SayCatalog = { ...CAT, apps: [], commands: [], pages: [], actions: all.map(action) };
    const some = all.filter((_, i) => i % 8 === 0); // one in eight: each is read against the whole catalog
    const missed = some.filter((a) => { const r = readSay(`${a.title} in ${a.appName}`, cat); const ids = [...r.plans, ...r.choices].flatMap((p) => [p.args.action, ...(p.args.alts ?? "").split("\n")]); return !ids.includes(a.id); });
    expect(missed.length / some.length).toBeLessThan(0.08);
  });
});

describe("fields from words", () => {
  const now = new Date("2026-12-26T10:00").getTime();
  const schema = { type: "object", required: ["title"], properties: { title: { type: "string" }, due: { type: "string", description: "A day like 2026-12-24 (YYYY-MM-DD)" }, priority: { type: "string", enum: ["low", "high"] }, done: { type: "boolean" }, points: { type: "integer", minimum: 1, maximum: 9 }, at: { type: "number", description: "When, in milliseconds" }, tags: { type: "array" } } };
  const cat: SayCatalog = { ...CAT, now: () => now, actions: [action({ id: "t.add.v1", title: "Add a task", sideEffect: "local", appName: "Tasks", input: schema })] };
  it("fills text, a day, one of a list and a number by name", () => {
    const p = planFor("add a task buy milk and eggs due tomorrow priority high points 5", cat);
    expect(p && stepOf(p, cat)).toMatchObject({ kind: "invoke", input: { title: "buy milk and eggs", due: "2026-12-27", priority: "high", points: 5 } });
  });
  it("asks what the task is when only its place was said", () => {
    const p = planFor("add a task to my tasks", cat);
    expect(p?.args["in:title"]).toBeUndefined();
    expect(p && stepOf(p, cat)).toBeNull();
  });
  it("gives the app what its schema asks for, and refuses what does not fit", () => {
    const f = sayFields(schema);
    expect(inputOf(f, { title: "x", done: "true", at: "2026-12-26T10:00" }).input).toEqual({ title: "x", done: true, at: now });
    expect(inputOf(f, { title: "", points: "40", priority: "urgent" })).toMatchObject({ missing: ["title"], wrong: ["priority", "points"] });
  });
  it("the question shows a field the schema calls odd names too", () => {
    const risky = { ...cat, actions: [action({ id: "t.send.v1", title: "Send a task", sideEffect: "external", appName: "Tasks", input: schema })] };
    const p = planFor("send a task buy milk", risky);
    const c = p && checkOf(withSlot(withSlot(p, "in:done", "true", risky), "in:points", "3", risky), risky);
    expect(c?.lines.map((l) => l.value)).toEqual(["buy milk", "Yes", "3"]);
  });
});
