// @vitest-environment happy-dom
// The work panel (src/ui/work/): what it draws of a chat's record, what each press changes, and that a chat without a setup that
// says how to work has none of it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OWN_SETUPS, checkRequest } from "../src/core/harness";
import { addNote, addReading, fillIn, newWork } from "../src/core/harness/work";
import { addLesson, readKept } from "../src/core/harness/kept";
import type { WorkSpec, WorkState } from "../src/core/harness/types";
import { SETUPS_KEY, readSetups, type Setup } from "../src/core/setups";
import { K } from "../src/core/store";
import { FakePlatform } from "./fake";
import { Composer } from "../src/ui/parts";
import { SetupsSheet } from "../src/ui/Setups";
import { SetupActions } from "../src/ui/controllerSetups";
import type { UiState } from "../src/ui/uiState";
import { PanelActions, workSpec } from "../src/ui/work/panelActions";
import { panelLine, signsNow, WorkPanel } from "../src/ui/work/WorkPanel";
import { WorkDone } from "../src/ui/work/WorkDone";
import { WorkEditor } from "../src/ui/work/WorkEditor";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const PERF = OWN_SETUPS[0]!, SPEC = workSpec(PERF)!;
const button = (words: string) => {
  const b = [...document.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === words);
  if (!b) throw new Error(`Not on screen: ${words}. There is: ${[...document.querySelectorAll("button")].map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`);
  return b;
};
const field = (label: string) => {
  const l = [...document.querySelectorAll("label")].find((x) => x.textContent === label);
  return document.getElementById(l?.getAttribute("for") ?? "") as HTMLTextAreaElement;
};
const type = async (el: HTMLInputElement | HTMLTextAreaElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 2)); }); };

/** The real actions over a store in memory, and a view that draws again on each change. */
function world(chat?: string, stored: Setup[] = []) {
  const kv = new FakePlatform({ actions: [], script: [] }).store;
  let n = 0, state = { ...(chat ? { conv: { id: chat } } : {}), setup: PERF, setups: stored, setupsSheet: { open: false }, session: { running: false, queue: [] }, model: "", effort: "medium", mode: "ask", interactionMode: "act", models: [], actions: [] } as unknown as UiState;
  const onSay = vi.fn();
  let view: "panel" | "done" | "none" = "none", run = "";
  const set = (p: Partial<UiState>) => { state = { ...state, ...p }; draw(); };
  const setups = new SetupActions({ kv, getState: () => state, set, isDisposed: () => false, setModel() {}, defaults: () => ({ mode: "ask", interactionMode: "act" }), newId: () => `su_${++n}`, editConv: async () => undefined });
  const workPanel = new PanelActions({ kv: kv as never, getState: () => state, set, isDisposed: () => false, improve: (id, f) => setups.improve(id, f), now: () => 1000 + n, newId: (p) => `${p}_${++n}` });
  const c = { workPanel, setups, get state() { return state; }, maxSteps: () => 25, mini: {} };
  function draw() {
    if (view === "panel") render(<WorkPanel c={c as never} s={state} setup={PERF} onSay={onSay} />, root);
    if (view === "done") render(<WorkDone c={c as never} s={state} runId={run} />, root);
  }
  return {
    kv, c, onSay, set, get s() { return state; },
    async put(f: (w: WorkState) => WorkState) { await kv.set(K.harness(chat!), f(newWork(PERF.id, 1))); },
    stored: async () => (await kv.get<WorkState>(K.harness(chat!)))!,
    kept: async () => readKept(await kv.get(K.harnessKept(PERF.id))),
    async show(v: "panel" | "done", r = "") { view = v; run = r; if (v === "done") await workPanel.show(chat, PERF); await act(() => { draw(); }); await settle(); },
  };
}

describe("before the first message", () => {
  it("is open, asks for what matters and for their time, and goes with the message", async () => {
    const t = world();
    await t.show("panel");
    expect(button("Performance").getAttribute("aria-expanded")).toBe("true");
    for (const l of ["Targets", "Where to look", "What must stay as it is"]) expect(field(l), l).toBeTruthy();
    expect(document.body.textContent).toContain("More to fill in");
    // Nothing that has nothing to say yet.
    for (const no of ["Choices it made", "Taken as true", "Found"]) expect(document.body.textContent).not.toContain(no);
    await act(async () => { button("5 min").click(); });
    await type(field("Targets"), "Opens in under 200 ms");
    await act(async () => { field("Targets").dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
    expect(t.c.workPanel.start()).toEqual({ minutes: 5, fill: { targets: "Opens in under 200 ms" } });
  });

  it("waits folded, with the reason, when Mini chose it for a task", async () => {
    const t = world();
    await t.show("panel");
    await act(async () => { await t.c.workPanel.picked(PERF, "a label says “performance”"); });
    expect(document.querySelector(".wp .todo-head")?.getAttribute("aria-expanded")).toBe("false");
    expect(document.body.textContent).toContain("Chosen because a label says “performance”");
  });

  it("keeps what was typed when the chat comes to be, and then holds the stored record", async () => {
    const t = world();
    await t.show("panel");
    await act(async () => { await t.c.workPanel.fill(SPEC, "where", "The start page"); });
    await act(async () => { t.set({ conv: { id: "c1" } as never }); });
    await settle();
    expect(t.s.workPanel).toMatchObject({ chat: "c1", w: { fill: { where: "The start page" } } });
    expect(t.c.workPanel.start()).toBeUndefined();
  });
});

describe("while it works", () => {
  it("shows what comes out first, and what was filled in behind a press", async () => {
    const t = world("c");
    await t.put((w) => ({ ...w, fill: { targets: "Under 200 ms" } }));
    await t.show("panel");
    await act(async () => { button("Performance").click(); }).catch(() => (document.querySelector(".wp .todo-head") as HTMLElement).click());
    await settle();
    const filled = [...document.querySelectorAll("summary")].find((x) => x.textContent === "What you filled in");
    expect(filled?.closest("details")?.open).toBe(false);
    expect(filled?.closest("details")?.querySelector("textarea")?.value).toBe("Under 200 ms");
  });

  it("is one line, with what needs a look first", async () => {
    const t = world("c1");
    await t.put((w) => ({ ...fillIn(w, SPEC, "targets", "Opens in under 200 ms"), signs: { proof: { value: "not", basis: "rule", at: 1, why: "0 of 2 claims name a step that shows it" }, security: { value: "nothing", basis: "rule", at: 1 } } }));
    await t.show("panel");
    const head = button(`Performance${document.querySelector(".todo-now")!.textContent}`);
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(head.textContent).toContain("Proof: Not backed");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("shows a target's numbers and whether they were measured", async () => {
    const t = world("c1");
    await t.put((w) => {
      let x = fillIn(w, SPEC, "targets", "Opens in under 200 ms");
      const id = x.targets[0]!.id, r = { at: 1, run: "r", step: "s1" };
      x = addReading(x, id, { ...r, when: "before", values: [400, 402, 398] })!.work;
      return addReading(x, id, { ...r, when: "after", values: [300, 301, 299], change: "x" })!.work;
    });
    await t.show("panel");
    await act(async () => { document.querySelector<HTMLButtonElement>(".todo-head")!.click(); });
    const row = document.querySelector(".wp-target")!;
    expect(row.textContent).toContain("Closer");
    expect(row.textContent).toContain("before 400 ms · now 300 ms · 3 runs · Measured");
    expect(row.querySelector<HTMLElement>(".wp-way i")!.style.width).toBe("50%");
  });

  it("lets the person turn a choice round, and tells the Agent once nothing runs by filling the message box", async () => {
    const t = world("c1");
    await t.put((w) => addNote(w, { id: "n1", kind: "choice", at: 1, run: "r", text: "Cache in memory", about: "Icon list", why: "Fast", options: [{ label: "Cache in memory" }, { label: "Load later", gives: "less memory", costs: "a flash" }] }));
    await t.show("panel");
    await act(async () => { document.querySelector<HTMLButtonElement>(".todo-head")!.click(); });
    await act(async () => { button("Use Load later instead").click(); });
    await settle();
    expect((await t.stored()).notes[0]!.changed).toMatchObject({ to: "Load later" });
    expect(t.onSay).toHaveBeenCalledWith("Icon list: use “Load later” instead of “Cache in memory”.");
    expect(document.body.textContent).toContain("You chose this");
    // While it runs, its next step reads the change: nothing is put in the box.
    t.onSay.mockClear();
    await act(async () => { t.set({ session: { running: true, queue: [] } as never }); });
    await act(async () => { button("Use Cache in memory instead").click(); });
    expect(t.onSay).not.toHaveBeenCalled();
  });

  it("corrects a guess, and says where a value comes from", async () => {
    const t = world("c1");
    await t.put((w) => ({ ...addNote(w, { id: "g1", kind: "guess", at: 1, run: "r", text: "Only new phones matter", other: "the list has to be shorter" }), signs: { own_upkeep: { value: "much", why: "Two caches", basis: "agent", at: 1 } } }));
    await t.show("panel");
    await act(async () => { document.querySelector<HTMLButtonElement>(".todo-head")!.click(); });
    await act(async () => { button("Not so: Only new phones matter").click(); });
    await type(field("What is right?") as never, "Old phones too");
    await act(async () => { button("Say so").click(); });
    await settle();
    expect((await t.stored()).notes[0]!.changed).toMatchObject({ to: "Old phones too" });
    await act(async () => { button("Harder to maintainMuchits view").click(); });
    expect(document.querySelector(".wp-why")!.textContent).toContain("Two caches. The Agent's view.");
  });

  it("adds something of the person's own to watch, and refuses one without values", async () => {
    const t = world("c1");
    await t.put((w) => ({ ...w, signs: { security: { value: "nothing", basis: "rule", at: 1 } } }));
    await t.show("panel");
    expect(await t.c.workPanel.watch(SPEC, "Tone", ["Right"])).toBe(false);
    await act(async () => { expect(await t.c.workPanel.watch(SPEC, "Tone", ["Too stiff", "Right"])).toBe(true); });
    expect((await t.stored()).added[0]).toMatchObject({ label: "Tone" });
  });
});

describe("what it learns", () => {
  it("shows, forgets and undoes a line, and takes a suggestion only after a yes", async () => {
    const t = world("c1");
    let n = 0;
    const clock = { now: 1, newId: (p: string) => `${p}${++n}` };
    const kept = addLesson(readKept(undefined), { text: "Warm the cache before you measure", from: "agent", why: "The first run was twice as slow" }, clock);
    await t.kv.set(K.harnessKept(PERF.id), { ...kept, suggestions: [{ id: "s1", part: "method", text: "Always measure on battery too.", why: "Numbers differed", at: 1 }] });
    await t.put((w) => w);
    await t.show("panel");
    expect(document.querySelector(".todo-head")!.textContent).toContain("1 idea");
    await act(async () => { document.querySelector<HTMLButtonElement>(".todo-head")!.click(); });
    expect(document.body.textContent).toContain("Warm the cache before you measure");
    await act(async () => { button("Forget: Warm the cache before you measure").click(); });
    await settle();
    expect((await t.kept()).lessons[0]!.off).toBeTruthy();
    // Nothing of the setup changed so far.
    expect(readSetups(await t.kv.get(SETUPS_KEY))).toEqual([]);
    await act(async () => { button("Add: Always measure on battery too.").click(); });
    await settle();
    await act(() => vi.waitFor(async () => { expect((await t.kept()).suggestions).toEqual([]); }));
    const saved = readSetups(await t.kv.get(SETUPS_KEY))[0]!;
    expect(saved).toMatchObject({ id: PERF.id, name: "Performance" });
    expect(saved.work!.own).toBeUndefined();
    expect(saved.work!.spec.method).toMatch(/Always measure on battery too\.$/);
    const change = (await t.kept()).changes.find((x) => x.took)!;
    await act(async () => { await t.c.workPanel.undo(change.id); });
    expect(readSetups(await t.kv.get(SETUPS_KEY))[0]!.work!.spec.method).not.toContain("battery");
  });

  it("takes the person's word at the end, and their line for the next time", async () => {
    const t = world("c1");
    await t.put((w) => ({
      ...addNote(addNote(w, { id: "a1", kind: "answer", at: 1, run: "r1", text: "Which phones?", said: "Old ones" }), { id: "n1", kind: "choice", at: 2, run: "r1", text: "Shorter list", about: "What to load", options: [], because: ["a1"] }),
      outcome: { text: "Faster", met: [{ what: "Under 200 ms", state: "yes", step: "s1" }, { what: "No feature gone", state: "yes" }], left: ["Try it on a tablet"], tell: "The list loads in parts now", at: 3, run: "r1" },
    }));
    await t.show("done", "r1");
    const text = document.body.textContent!;
    for (const x of ["Under 200 ms", "The Agent says so. No step shows it", "Try it on a tablet", "“Old ones” decided: What to load", "The list loads in parts now"]) expect(text).toContain(x);
    await act(async () => { button("No").click(); });
    await settle();
    expect((await t.stored()).feedback).toMatchObject({ value: "no", run: "r1" });
    await type(document.querySelector<HTMLInputElement>('input[aria-label="For next time"]')!, "Test on the old phone first");
    await act(async () => { button("Remember it").click(); });
    await settle();
    expect((await t.kept()).lessons).toMatchObject([{ text: "Test on the old phone first", from: "you" }]);
    expect(document.body.textContent).toContain("It will go by that next time");
  });

  it("draws no card for another run", async () => {
    const t = world("c1");
    await t.put((w) => ({ ...w, outcome: { text: "x", met: [], left: [], at: 1, run: "r1" } }));
    await t.show("done", "r2");
    expect(root.textContent).toBe("");
  });
});

describe("the word check at the message box", () => {
  const composer = async (setup: Setup | undefined, text: string) => {
    const c = { followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null, loadSkills: async () => {}, draftOf: async () => text, saveDraft() {}, send: async () => true, setMode() {}, setModel() {}, setEffort() {}, setResearch() {}, setups: { choose: async () => true }, workPanel: { show: async () => {} }, state: {} };
    const s = { session: { running: false, queue: [] }, skills: [], models: [{ id: "a", provider: "p" }], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", research: false, model: "", slots: { running: 0, limit: 2 }, setup };
    await act(async () => { render(<Composer c={c as never} s={s as never} />, root); });
    await settle();
    await type(document.querySelector<HTMLTextAreaElement>("#ag-input")!, text);
    await settle();
  };
  it("marks the words that leave room to guess, and leaves the text alone", async () => {
    await composer(PERF, "Please make the start page of the app faster");
    expect([...document.querySelectorAll(".wp-marks mark")].map((m) => m.textContent)).toEqual(["faster"]);
    expect(document.querySelector(".wp-words")!.textContent).toContain("By how much, or how will you tell?");
    expect(document.querySelector<HTMLTextAreaElement>("#ag-input")!.value).toBe("Please make the start page of the app faster");
  });
  it("is not there without such a setup", async () => {
    for (const setup of [undefined, { id: "x", name: "Only choices", effort: "high" } as Setup]) {
      await composer(setup, "Please make the start page of the app faster");
      expect(document.querySelector(".wp-marks, .wp-words, .wp")).toBeNull();
    }
  });
});

describe("signs and the line", () => {
  it("goes by the words in the box while they are written", () => {
    const w = newWork(PERF.id, 1), seen = signsNow(SPEC, w, checkRequest("Please make the start page of the app faster"));
    expect(seen.map((x) => x.i.label)).toEqual(["Your request", "What it knows"]);
    expect(panelLine(seen, w)).toBe("Your request: Some vague words · What it knows: Very little");
  });
});

describe("Setups", () => {
  it("offers Mini's own, and one that was changed is the person's until they go back", async () => {
    const t = world(undefined);
    const mine: Setup = { ...PERF, work: { spec: { ...SPEC, about: "My way of making things fast." } } };
    await t.kv.set(SETUPS_KEY, [mine]);
    await t.c.setups.load();
    await act(async () => { render(<SetupsSheet c={t.c as never} s={{ ...t.s, setup: undefined, setupsSheet: { open: true } }} />, root); });
    const text = document.body.textContent!;
    for (const x of ["My way of making things fast", "Fix a problem", "Research", "Writing", "From Mini"]) expect(text).toContain(x);
    expect(text.match(/Performance/g)).toHaveLength(1);
    await t.c.setups.remove(PERF.id);
    expect(t.s.setupsSheet.notice).toBe("Performance is as it came with Mini again.");
    expect(t.c.setups.all().find((x) => x.id === PERF.id)?.work?.own).toBe("performance");
  });

  it("makes a way of working from nothing, and from one of Mini's", async () => {
    let work: Setup["work"] | undefined;
    const draw = () => render(<WorkEditor work={work} onChange={(w) => { work = w; draw(); }} />, root);
    await act(() => { draw(); });
    await act(async () => { button("Say how to work").click(); });
    await type(field("What it is for") as never, "Answer support mail");
    await type(field("How the Agent should work"), "Look the order up first.");
    await act(async () => { button("Add a box").click(); });
    await type(field("Name") as never, "Which shop");
    expect(work!.spec).toMatchObject({ about: "Answer support mail", method: "Look the order up first.", fill: [{ label: "Which shop", role: "remember" }] } satisfies Partial<Record<keyof WorkSpec, unknown>>);
    // One of Mini's own stays Mini's until something in it is changed.
    work = PERF.work;
    await act(() => { draw(); });
    expect(work!.own).toBe("performance");
    await type(field("What it is for") as never, "Mine");
    expect(work).toMatchObject({ spec: { about: "Mine" } });
    expect(work!.own).toBeUndefined();
  });
});
