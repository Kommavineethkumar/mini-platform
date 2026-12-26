// The pure half of "Ideas from what you repeat" (Labs): which rows count, what a habit is, and the recipe it becomes.
import { describe, expect, it } from "vitest";
import { validateRecipe } from "../src/core";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";
import { type Idea, type IdeaAction, type IdeaRow, doing, findIdeas, hasRecipe, ideaForm, ideaWords, offerable, readKept, toShow, withSkip } from "../src/ideas";

const schema = (required: string[], properties: Record<string, unknown> = {}) => ({ type: "object", required, properties: { ...Object.fromEntries(required.map((k) => [k, { type: "string" }])), ...properties } });
const NOTE: IdeaAction = { id: "notes.create.v1", appId: "dev.mini.notes", title: "Create a note", sideEffect: "local", input: schema(["text"]) };
const TASK: IdeaAction = { id: "teamboard.task.create.v1", appId: "dev.mini.teamboard", title: "Create a team board task", sideEffect: "external", input: schema(["title"]) };
const FOCUS: IdeaAction = { id: "focus.session.start.v1", appId: "dev.mini.focus", title: "Session Start", sideEffect: "local", input: { type: "object", properties: {} } };
const EVENT: IdeaAction = { id: "capital.backlog.add.v1", appId: "dev.mini.capital", title: "Add an opportunity", sideEffect: "local", input: schema(["title", "category", "minutes"], { category: { type: "string", enum: ["deep", "admin"] }, minutes: { type: "integer" } }) };
const LOGIN: IdeaAction = { id: "vault.login.save.v1", appId: "dev.mini.vault", title: "Save a login", sideEffect: "local" };
const ACTIONS = [NOTE, TASK, FOCUS, EVENT, LOGIN];

const NOW = Date.UTC(2026, 11, 20, 20);
const HERE = { workspace: "w1" };
const at = (daysAgo: number, h: number, m = 0) => Date.UTC(2026, 11, 20 - daysAgo, h, m);
const row = (when: number, action: string, o: Partial<IdeaRow> = {}): IdeaRow => ({ at: when, kind: "action.invoke", action, appId: ACTIONS.find((a) => a.id === action)?.appId, result: "ok", actor: { kind: "user" }, context: HERE, ...o });
const find = (rows: IdeaRow[], o: Partial<Parameters<typeof findIdeas>[1]> = {}) => findIdeas(rows, { now: NOW, tzAt: () => 0, place: "w1|", actions: ACTIONS, ...o });
/** A note then a task, two minutes apart, on each of these days at different hours. */
const pairs = (days: number[], o: Partial<IdeaRow> = {}) => days.flatMap((d) => [row(at(d, 6 + d * 2), NOTE.id, o), row(at(d, 6 + d * 2, 2), TASK.id, o)]);

describe("runs", () => {
  it("finds the same order on three days, in any order of rows, and says it plainly", () => {
    const [idea, ...rest] = find(pairs([1, 3, 5]).reverse());
    expect(rest).toEqual([]);
    expect(idea).toMatchObject({ kind: "run", actions: [NOTE.id, TASK.id], times: 3, days: 3 });
    expect(ideaWords(idea as Idea, ACTIONS)).toEqual({ line: "You often create a note, then create a team board task", how: "3 times in the last two weeks" });
  });
  it("needs three different days, the same order and no long pause", () => {
    expect(find(pairs([1, 3]))).toEqual([]);
    expect(find([0, 1, 2, 3].flatMap((k) => [row(at(1, 8 + k), NOTE.id), row(at(1, 8 + k, 1), TASK.id)]))).toEqual([]); // four times, one day
    expect(find([...pairs([1, 3]), row(at(5, 9), TASK.id), row(at(5, 9, 1), NOTE.id)])).toEqual([]); // the other way round
    expect(find([1, 3, 5].flatMap((d) => [row(at(d, 6 + d), NOTE.id), row(at(d, 6 + d, 11), TASK.id)]))).toEqual([]);
  });
  it("takes several of one action in a row as one step, and offers the whole habit once", () => {
    const rows = [1, 3, 5].flatMap((d) => [row(at(d, 6 + d * 2), FOCUS.id), row(at(d, 6 + d * 2, 1), NOTE.id), row(at(d, 6 + d * 2, 2), NOTE.id), row(at(d, 6 + d * 2, 3), TASK.id)]);
    expect(find(rows).map((i) => i.actions)).toEqual([[FOCUS.id, NOTE.id, TASK.id]]);
    const round = [1, 3, 5].flatMap((d) => [0, 1, 2, 3, 4, 5].map((k) => row(at(d, 6 + d * 2, k), k % 2 ? TASK.id : NOTE.id)));
    expect(find(round)).toMatchObject([{ actions: [NOTE.id, TASK.id], times: 9 }]); // not "task, then note" too
  });
  it("keeps the short habit when the longer form of it is rare", () => {
    const rows = [...pairs([1, 2, 3, 4, 5]), ...[1, 2, 3].map((d) => row(at(d, 6 + d * 2, 4), FOCUS.id))];
    expect(find(rows).filter((i) => i.kind === "run").map((i) => i.actions)).toEqual([[NOTE.id, TASK.id]]);
  });
});

describe("the same time of day", () => {
  const daily = (days: number[], minute: (d: number) => number) => days.map((d) => row(at(d, 0) + minute(d) * 60_000, FOCUS.id));
  it("finds four days within the window and rounds the time", () => {
    const [idea] = find(daily([1, 2, 4, 6], (d) => 9 * 60 + d * 3));
    expect(idea).toMatchObject({ kind: "time", days: 4, minute: 9 * 60 + 15 });
    expect(ideaWords(idea as Idea, ACTIONS)).toEqual({ line: "You often start a focus block at about 09:15", how: "On 4 days in the last two weeks. Once saved, you can make it a routine for that time." });
    expect(find(daily([1, 2, 4], () => 540))).toEqual([]);
  });
  it("counts across midnight as one evening, and never as two days", () => {
    expect(find([row(at(2, 23, 50), FOCUS.id), row(at(4, 0, 5), FOCUS.id), row(at(6, 23, 55), FOCUS.id), row(at(8, 0, 10), FOCUS.id)])).toMatchObject([{ days: 4, minute: 0 }]);
    expect(find([row(at(2, 23, 50), FOCUS.id), row(at(1, 0, 5), FOCUS.id), row(at(6, 23, 55), FOCUS.id), row(at(8, 0, 10), FOCUS.id)])).toEqual([]);
  });
  it("leaves out what is done all day long", () => {
    expect(find([1, 2, 3, 4].flatMap((d) => [8, 9, 10, 11, 14, 15, 16].map((h) => row(at(d, h, d), FOCUS.id))))).toEqual([]);
  });
  it("uses the offset the device had on each day", () => {
    const change = at(3, 0);
    const rows = [1, 2, 4, 6].map((d) => row(at(d, at(d, 12) > change ? 9 : 8), FOCUS.id));
    expect(find(rows, { tzAt: (ms) => (ms > change ? 0 : 60) })).toMatchObject([{ minute: 540, days: 4 }]);
  });
});

describe("whose rows count", () => {
  it("never an agent's, another app's, a routine's, a task's, a failed one or another workspace's", () => {
    for (const o of [
      { actor: { kind: "agent", appId: "dev.mini.agent" } }, { actor: { kind: "external" } }, { actor: { kind: "system" } }, { actor: { kind: "app", appId: "dev.mini.recipes" } }, { actor: undefined },
      { task: "run_1" }, { result: "error" }, { result: "denied" }, { kind: "schedule.run" }, { context: { workspace: "w2" } }, { context: { workspace: "w1", project: "p" } }, { context: undefined },
    ] as Partial<IdeaRow>[]) expect(find(pairs([1, 3, 5], o)), JSON.stringify(o)).toEqual([]);
  });
  it("an app's own view only for the few presses that are always the person's", () => {
    const own = (appId: string) => ({ actor: { kind: "app", appId } });
    const notes = [1, 2, 4, 6].map((d) => row(at(d, 9), NOTE.id, own("dev.mini.notes")));
    expect(find(notes)).toHaveLength(1);
    expect(find([1, 2, 4, 6].map((d) => row(at(d, 9), EVENT.id, own("dev.mini.capital"))))).toEqual([]);
    expect(find([1, 2, 4, 6].map((d) => row(at(d, 9), NOTE.id, own("dev.mini.browser"))))).toEqual([]);
  });
  it("nothing older than two weeks, from the future, or not an action the host lists", () => {
    expect(find(pairs([15, 16, 17]))).toEqual([]);
    expect(find(pairs([-1, -2, -3]))).toEqual([]);
    expect(find(pairs([1, 3, 5]), { actions: [NOTE] })).toEqual([]);
    expect(find([{} as IdeaRow, null as never, { ...row(at(1, 9), NOTE.id), at: Number.NaN }])).toEqual([]);
  });
  it("never a password, a secret, a private tab, a terminal's text, a read or a delete", () => {
    const a = (id: string, title = "Do it", o: Partial<IdeaAction> = {}): IdeaAction => ({ id, appId: "com.acme.x", title, sideEffect: "local", ...o });
    for (const x of [LOGIN, a("acme.x.v1", "Copy from 1Password"), a("acme.password_reset.v1"), a("acme.x.v1", "Copy the secret"), a("acme.x.v1", "Open a private tab"), a("acme.api-token.make.v1"), a("acme.x.v1", "Read", { sideEffect: "none" }), a("acme.x.v1", "Remove", { sideEffect: "destructive" }),
      a("terminal.run.v1"), a("browser.bookmark.add.v1", "Add a bookmark", { appId: "dev.mini.browser" }), a("notes.new.v1"), a("notes.revisions.restore.v1"), a("agent.ask.v1", "Ask", { appId: "dev.mini.agent" }), a("not an id"), a("focus.session.complete.v1"), a("acme.x.v1", "Change a page", { input: schema(["pageId"]) }), a("acme.x.v1", "Change it", { input: schema(["id", "text"]) }), a("acme.x.v1", " ")]) expect(offerable(x), x.id + x.title).toBe(false);
    for (const x of [NOTE, TASK, FOCUS, a("acme.x.v1", "Plan it", { input: schema(["bid", "period", "idea"]) }), a("browser.open.v1", "Open in Browser", { appId: "dev.mini.browser" }), a("terminal.start.v1", "Open a terminal session")]) expect(offerable(x), x.id).toBe(true);
  });
});

describe("what is shown and kept", () => {
  const idea = (id: string, actions: string[]) => ({ id, kind: "run" as const, actions, times: 3, days: 3 });
  it("at most three, without the ones put away, already a recipe, or gone from Mini", () => {
    const all = [idea("a", [NOTE.id, TASK.id]), idea("b", [TASK.id, NOTE.id]), idea("c", [NOTE.id, FOCUS.id]), idea("d", [FOCUS.id, NOTE.id]), idea("e", [FOCUS.id, TASK.id])];
    expect(toShow(all, { actions: ACTIONS, skipped: [], recipes: [] }).map((i) => i.id)).toEqual(["a", "b", "c"]);
    expect(toShow(all, { actions: ACTIONS, skipped: ["b"], recipes: [{ steps: [{ action: FOCUS.id }, { action: NOTE.id }, { action: TASK.id }] }] }).map((i) => i.id)).toEqual(["c", "e"]);
    expect(toShow(all, { actions: [NOTE, TASK], skipped: [], recipes: [] }).map((i) => i.id)).toEqual(["a", "b"]);
    expect(hasRecipe({ actions: [NOTE.id, TASK.id] }, [{ steps: [{ action: NOTE.id }] }])).toBe(false);
  });
  it("reads back only what makes sense", () => {
    for (const v of [null, undefined, 3, "x", [], { ideas: 4, skipped: {}, open: "yes" }]) expect(readKept(v)).toEqual({ day: -1, place: "", ideas: [], skipped: [], open: false });
    const good = idea("a", [NOTE.id, TASK.id]);
    const time = { id: "t", kind: "time" as const, actions: [NOTE.id], times: 4, days: 4, minute: 540 };
    expect(readKept({ day: 5, place: "w1|", ideas: [good, time, { ...good, times: -1 }, { ...good, actions: ["<b>"] }, { ...good, actions: [NOTE.id] }, { ...time, minute: 9999 }, null], skipped: ["x", 3], open: true }))
      .toEqual({ day: 5, place: "w1|", ideas: [good, time], skipped: ["x"], open: true });
  });
  it("puts an idea away and brings it back, and keeps the list short", () => {
    let k = readKept(null);
    for (let i = 0; i < 130; i++) k = withSkip(k, `i${i}`, true);
    expect(k.skipped).toHaveLength(100);
    k = withSkip(withSkip(k, "i129", true), "i129", false);
    expect(k.skipped).not.toContain("i129");
  });
});

describe("the recipe", () => {
  const save = (f: ReturnType<typeof ideaForm>["form"]) => validateRecipe({ ...f, actions: f.picked, apps: [], steps: f.steps.map((s) => ({ ...s, input: JSON.parse(s.input) })) });
  it("asks for text at each run, and asks first about a step that sends data out", () => {
    const { form, note } = ideaForm({ id: "a", kind: "run", actions: [NOTE.id, TASK.id], times: 3, days: 3 }, ACTIONS);
    expect(form).toMatchObject({ title: "Create a note, then create a team board task", mode: "full", category: "other", picked: [NOTE.id, TASK.id], prompt: "" });
    expect(form.steps.map((s) => [s.action, JSON.parse(s.input), !!s.ask])).toEqual([[NOTE.id, { text: "{{text}}" }, false], [TASK.id, { title: "{{title}}" }, true]]);
    expect(note).toEqual({ asks: ["Text for step 1, create a note", "Title for step 2, create a team board task"], fill: [], confirm: [2] });
    expect(save(form).inputs.map((i) => i.required)).toEqual([true, true]);
  });
  it("in Full, never sends data out without the person's yes for that run, whoever starts it", async () => {
    const { form } = ideaForm({ id: "a", kind: "run", actions: [NOTE.id, TASK.id], times: 3, days: 3 }, ACTIONS);
    for (const [actor, input, sent] of [
      [{ kind: "user" }, {}, false], [{ kind: "user" }, { confirmed: [1] }, true], [{ kind: "app", appId: "dev.mini.recipes" }, { confirmed: [1] }, true],
      [{ kind: "app", appId: "dev.mini.notes" }, { confirmed: [1] }, false], [{ kind: "agent", appId: "dev.mini.agent", runId: "r" }, { confirmed: [1] }, false], [{ kind: "external" }, { confirmed: [1] }, false],
    ] as const) {
      const { ctx, invoked, store } = fakeCtx({ actor: actor as never, actions: ACTIONS as never, invoke: () => ({ ok: true }) });
      store.set("recipe:mine", { ...save(form), id: "mine" });
      const out = await worker["recipes.run.v1"]({ id: "mine", inputs: { text: "a", title: "b" }, headless: true, ...input } as never, ctx);
      expect(invoked.map((i) => i.action), JSON.stringify([actor, input])).toEqual(sent ? [NOTE.id, TASK.id] : [NOTE.id]);
      expect(out.steps[1]?.status).toBe(sent ? "ok" : "skipped");
    }
    const { ctx, invoked, store } = fakeCtx({ actions: ACTIONS as never, invoke: () => ({ ok: true }) });
    store.set("recipe:mine", { ...save(form), id: "mine" });
    store.set("routine:rt_1", { id: "rt_1", recipeId: "mine", label: "M", inputs: { text: "a", title: "b" }, schedule: { kind: "minutes", every: 1 }, tzOffsetMinutes: 0, notify: "none", allow: [], enabled: true, createdAt: 1, updatedAt: 1 });
    await worker["recipes.routine.fire.v1"]({ routineId: "rt_1" }, ctx);
    expect(invoked.map((i) => i.action)).toEqual([NOTE.id]);
  });
  it("marks what is not text for the person to fill in, and offers a choice where the action has one", () => {
    const { form, note } = ideaForm({ id: "a", kind: "time", actions: [EVENT.id], times: 4, days: 4, minute: 540 }, ACTIONS);
    expect(form.mode).toBe("ask");
    expect(JSON.parse(form.steps[0]?.input ?? "")).toEqual({ title: "{{title}}", category: "{{category}}", minutes: "Fill in: minutes" });
    expect(form.inputs[1]).toMatchObject({ type: "choice", options: ["deep", "admin"], label: "Category" });
    expect(note.fill).toEqual(["Minutes in step 1"]);
    expect(() => save(form)).not.toThrow();
  });
  it("stays valid with odd names, the same name twice and more than eight inputs", () => {
    const odd: IdeaAction = { id: "acme.big.v1", appId: "com.acme.x", title: "X".repeat(200), sideEffect: "local", input: schema(["Text", "1_text", "éé", "a", "b", "c", "d", "e", "f", "homeAddress"]) };
    const { form, note } = ideaForm({ id: "a", kind: "run", actions: [NOTE.id, odd.id], times: 3, days: 3 }, [...ACTIONS, odd]);
    expect(form.inputs).toHaveLength(8);
    expect(note.fill).toHaveLength(3);
    const saved = save(form);
    expect(saved.title.length).toBeLessThanOrEqual(80);
    expect(new Set(saved.inputs.map((i) => i.name)).size).toBe(8);
    expect(ideaForm({ id: "a", kind: "time", actions: ["gone.x.v1"], times: 4, days: 4, minute: 0 }, ACTIONS).form.steps).toHaveLength(1);
  });
  it("puts a title in a sentence without breaking a name in capitals", () => {
    const say = (title: string) => doing("acme.x.v1", [{ id: "acme.x.v1", appId: "a", title, sideEffect: "local" }]);
    expect([say("Create a note."), say("PDF to text"), say("A new page"), say("  Add\n it\u202e ")]).toEqual(["create a note", "PDF to text", "a new page", "add it"]);
    expect(doing("browser.open.v1", [])).toBe("open a page in Browser");
  });
});
