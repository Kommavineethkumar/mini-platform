// Every ready-made recipe is one a person can run on day one: it passes the check a saved recipe does, asks only for actions its
// apps have, with inputs their schemas take, and is allowed no more than its steps need. Then the ones for notes and files are
// run against made-up answers.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ICONS } from "../../../ui/kit/src/icons";
import { BUILTIN, KEY, OWN_ACTIONS, type Recipe, type RunRecord, mayRun, resolveInputs, templateVars, validateRecipe, validateSchedule } from "../src/core";
import { fitInput } from "../src/fitInput";
import { type ForThing, recipesFor } from "../src/forThing";
import { recipesForAll } from "../src/forThings";
import { practise } from "../src/practice";
import { previewLine, whatFound, wouldWrite } from "../src/previewWords";
import { EVERYDAY } from "../src/ready/everyday";
import { TIDY } from "../src/ready/tidy";
import { needOf, wholePath } from "../src/stepEach";
import worker from "../src/worker";
import { fillInput } from "../src/core";
import { fakeCtx } from "./fake-ctx";

type Schema = { type?: string | string[]; enum?: unknown[]; properties?: Record<string, Schema>; items?: Schema; required?: string[]; additionalProperties?: unknown; maxLength?: number; minimum?: number; maximum?: number; pattern?: string };
interface Action { id: string; appId: string; title: string; sideEffect: "none" | "local" | "external" | "destructive"; handler?: string; input?: Schema; output?: Schema }
const APPS = join(__dirname, "../..");
const ACTIONS: Action[] = readdirSync(APPS).flatMap((dir) => {
  const at = join(APPS, dir, "manifest.json");
  if (!existsSync(at)) return [];
  const m = JSON.parse(readFileSync(at, "utf8")) as { id: string; actions?: Action[] };
  return (m.actions ?? []).map((a) => ({ ...a, appId: m.id }));
});
const actionOf = (id: string): Action | undefined => ACTIONS.find((a) => a.id === id);

/** Values a person could give each input: every option of a choice, and one for the rest. */
const valuesFor = (r: Recipe): Record<string, string>[] => {
  const one = Object.fromEntries(r.inputs.map((i) => [i.name, i.default ?? { text: "Words", url: "https://a.example", choice: i.options?.[0] ?? "", path: "docs/a.md", note: "n_1", folder: "docs", task: "tsk_1", event: "ev1@2026-12-24", day: "2026-12-24" }[i.type]]));
  return [one, ...r.inputs.flatMap((i) => (i.options ?? []).map((o) => ({ ...one, [i.name]: o })))];
};
/** Why a value does not fit a schema, as the host checks it and a little further; undefined when it does. `later`: it holds a result that is not there yet. */
function misfit(v: unknown, s: Schema | undefined, at: string): string | undefined {
  if (!s) return undefined;
  const types = s.type === undefined ? [] : Array.isArray(s.type) ? s.type : [s.type];
  const is = Array.isArray(v) ? ["array"] : v === null ? ["null"] : typeof v === "number" ? (Number.isInteger(v) ? ["integer", "number"] : ["number"]) : [typeof v];
  if (types.length && !types.some((t) => is.includes(t))) return `${at} is ${is[0]}, not ${types.join(" or ")}`;
  if (s.enum && !s.enum.includes(v)) return `${at} is “${String(v)}”, not one of ${s.enum.join(", ")}`;
  if (typeof v === "string" && s.maxLength !== undefined && v.length > s.maxLength) return `${at} is too long`;
  if (typeof v === "number" && ((s.minimum !== undefined && v < s.minimum) || (s.maximum !== undefined && v > s.maximum))) return `${at} is out of range`;
  if (Array.isArray(v)) return v.map((x, i) => misfit(x, s.items, `${at}[${i}]`)).find(Boolean);
  if (typeof v !== "object" || v === null) return undefined;
  const o = v as Record<string, unknown>;
  return s.required?.map((k) => (k in o ? undefined : `${at} needs ${k}`)).find(Boolean)
    ?? Object.entries(o).map(([k, x]) => (s.properties && !s.properties[k] && s.additionalProperties !== true ? `${at} has no ${k}` : misfit(x, s.properties?.[k], `${at}.${k}`))).find(Boolean);
}
/** A step's input without the fields that are only a result of a step before it: their type is that step's to keep. */
const known = (input: Record<string, unknown>) => Object.fromEntries(Object.entries(input).filter(([, v]) => !(typeof v === "string" && /^(?:steps|item)\b/.test(wholePath(v) ?? ""))));

describe("every ready-made recipe", () => {
  it("has an id and a title of its own", () => {
    for (const key of ["id", "title"] as const) expect(new Set(BUILTIN.map((r) => r[key].toLowerCase())).size).toBe(BUILTIN.length);
  });
  it.each(BUILTIN.map((r) => [r.id, r] as const))("%s passes the check of a saved one, and says what it does", (_id, r) => {
    expect(validateRecipe(r, (a) => actionOf(a)?.sideEffect)).toMatchObject({ id: r.id, steps: r.steps, inputs: r.inputs.map((i) => ({ name: i.name, type: i.type })) });
    expect(r.description).toMatch(/^[A-Z][^!—]{20,}\.$/);
    expect(r.title).not.toMatch(/[.!]$/);
    for (const i of r.inputs) if (i.type === "choice") expect(i.options, i.name).toContain(i.default);
    if (r.suggested) expect(validateSchedule(r.suggested)).toBeNull();
    for (const s of r.steps) expect(s.label, s.action).toMatch(/^[A-Z]/);
  });
  it.each(BUILTIN.map((r) => [r.id, r] as const))("%s asks only for what its apps have, as they take it", (_id, r) => {
    for (const a of r.actions) expect(actionOf(a) ?? OWN_ACTIONS.find((o) => o.id === a), a).toBeDefined();
    for (const app of r.apps) expect(ACTIONS.some((a) => a.appId === app), app).toBe(true);
    r.steps.forEach((s, n) => {
      const own = OWN_ACTIONS.find((o) => o.id === s.action), a = actionOf(s.action);
      const app = own?.appId ?? a?.appId ?? "";
      expect(app === "dev.mini.recipes" || app === "dev.mini.platform" || r.apps.includes(app), `${s.action} is of an app the recipe does not name`).toBe(true);
      expect(mayRun(r.mode, own?.sideEffect ?? a?.sideEffect), `${s.action} would be skipped in ${r.mode} mode`).toBe(true);
      expect(needOf(s.input, new Set(r.steps.map((_, i) => i).filter((i) => i >= n))), `${s.action} needs a step after it`).toBeUndefined();
      if (!a?.input) return;
      for (const given of valuesFor(r)) {
        const vars = { ...templateVars(resolveInputs(r, given), Date.now(), 0), steps: r.steps.map(() => ({ output: {} })) };
        const input = known(s.input ?? {});
        const filled = fitInput(fillInput(s.action, input, vars) as Record<string, unknown>, a.input, { raw: input, vars });
        expect(misfit(filled, { ...a.input, required: a.input.required?.filter((k) => !(k in (s.input ?? {})) || k in input) }, s.action), JSON.stringify(given)).toBeUndefined();
      }
    });
  });
  it.each(BUILTIN.map((r) => [r.id, r] as const))("%s uses only results that the step before says it gives", (_id, r) => {
    for (const m of JSON.stringify(r.steps).matchAll(/\{\{steps\.(\d+)\.output\.([a-zA-Z]+)/g)) {
      const from = r.steps[Number(m[1])];
      const out = (OWN_ACTIONS.find((o) => o.id === from?.action)?.output ?? actionOf(from?.action ?? "")?.output) as Schema | undefined;
      if (out?.properties) expect(Object.keys(out.properties), `${from?.action} gives no ${m[2]}`).toContain(m[2]);
    }
  });
});

describe("the ones for notes and files", () => {
  const LIST = ACTIONS.map(({ id, appId, sideEffect, title, input }) => ({ id, appId, sideEffect, title, input }));
  const recipe = (id: string): Recipe => { const r = TIDY.find((x) => x.id === id); if (!r) throw new Error(id); return r; };
  const run = async (id: string, inputs: Record<string, string>, answers: Record<string, unknown>) => {
    const f = fakeCtx({ actions: LIST, invoke: (a) => { if (!(a in answers)) throw new Error(`not expected: ${a}`); return answers[a]; } });
    const out = await worker["recipes.run.v1"]({ id, inputs } as never, f.ctx) as RunRecord;
    return { out, invoked: f.invoked, kept: f.store.get(KEY.recent) as RunRecord[] };
  };
  const preview = async (id: string, inputs: Record<string, string>, answers: Record<string, unknown>) => {
    const asked: { action: string; input: unknown }[] = [];
    const got = await practise(recipe(id), resolveInputs(recipe(id), inputs), { now: Date.UTC(2026, 11, 24, 9), tz: 0, signal: new AbortController().signal, explain: String, list: async () => [...LIST, ...OWN_ACTIONS], call: async (action, input) => { asked.push({ action, input }); return answers[action]; } });
    return { line: previewLine(got.steps, got.agent, got.stopped, [...LIST, ...OWN_ACTIONS] as never), steps: got.steps, asked };
  };
  const PLAN = { path: "D", by: "kindAndMonth", count: 12, groups: [{}, {}, {}, {}], digest: "abc", text: "12 files" };

  it("need no AI and wait for nobody", () => {
    for (const r of TIDY) { expect(r.prompt, r.id).toBe(""); expect(r.steps.some((s) => s.ask), r.id).toBe(false); expect(r.mode).toBe("ask"); }
  });
  it("tidy a folder: moves what was planned, the way it was chosen, and says how much in the preview", async () => {
    const apply = { path: "D", moved: 12, text: "Moved 12 files in “D” into 4 folders (2 MB).\n- Music: 12 files", undo: { action: "files.tidy.undo.v1", input: { id: "tidy_1" }, title: "Put 12 files back in “D”" } };
    const { out, invoked } = await run("tidy-folder", { folder: "D", by: "Kind and month" }, { "files.tidy.plan.v1": PLAN, "files.tidy.apply.v1": apply });
    expect(out).toMatchObject({ status: "ok", summary: "Moved 12 files in “D” into 4 folders (2 MB)." });
    expect(invoked.map((i) => i.input)).toEqual([{ path: "D", by: "kindAndMonth" }, { path: "D", by: "kindAndMonth", expectedDigest: "abc" }]);
    const p = await preview("tidy-folder", { folder: "D", by: "Kind and month" }, { "files.tidy.plan.v1": PLAN });
    expect(p.line).toBe("Would move 12 files into 4 folders. Nothing has changed yet.");
    expect(p.asked[0]?.input).toEqual({ path: "D", by: "kindAndMonth" });
    expect(wouldWrite(p.steps[1]?.input).facts).toEqual({ path: "D", by: "Kind and month" });
    expect(whatFound(p.steps[0]?.output, p.steps[0]?.input)).toMatchObject({ text: "12 files", facts: {} });
    const none = await run("tidy-folder", { folder: "D" }, { "files.tidy.plan.v1": { ...PLAN, count: 0, groups: [] } });
    expect(none.out).toMatchObject({ status: "ok", summary: "Nothing to do: “See what can go where” found nothing" });
  });
  it("Mini takes too much: asks with the limits as numbers, and says it only when it is over one", async () => {
    const over = { ok: false, over: [{ what: "disk", text: "x" }], count: 1, notChecked: [], text: "Mini uses 21 GB of disk space, over your limit of 20 GB." };
    const { out, invoked } = await run("mini-size", { disk: "20 GB", memory: "25 percent" }, { "sysmon.check.v1": over, "platform.notify.v1": { shown: true } });
    expect(out.status).toBe("ok");
    expect(invoked).toMatchObject([{ action: "sysmon.check.v1", input: { diskGb: 20, memoryPercent: 25 } }, { action: "platform.notify.v1", input: { text: over.text } }]);
    const fine = await run("mini-size", {}, { "sysmon.check.v1": { ...over, ok: true, over: [], count: 0, text: "Mini uses 2 GB." } });
    expect(fine.out).toMatchObject({ status: "ok", summary: "Nothing to do: “See what Mini takes” found nothing" });
  });
  it("back up notes: hands the whole list on in one call, whatever its size", async () => {
    const files = Array.from({ length: 300 }, (_, i) => ({ name: `Note ${i}.md`, content: "x".repeat(200) }));
    const { out, invoked } = await run("backup-notes", { changed: "Last 7 days" }, { "notes.backup.v1": { files, count: 300, text: "" }, "files.write.many.v1": { path: "Backups/Notes/x", written: 300 } });
    expect(out.status).toBe("ok");
    expect(invoked[0]?.input).toEqual({ changed: "last7Days", limit: 2000, sayWhatIsLeft: true });
    expect(invoked[1]?.input).toMatchObject({ folder: expect.stringMatching(/^Backups\/Notes\/\d{4}-\d\d-\d\d$/), files });
    const p = await preview("backup-notes", {}, { "notes.backup.v1": { files, count: 300, text: "" } });
    expect(p.line).toBe("Would write 300 files. Nothing has changed yet.");
    expect(wouldWrite(p.steps[1]?.input).facts).toEqual({ folder: "Backups/Notes/2026-12-24", Files: "Note 0.md, Note 1.md, Note 2.md and 297 more" });
  });
  it("lists go in one note each, in the part of it that is theirs; numbers are told as numbers", async () => {
    const saved = { id: "n_1", created: false, note: { id: "n_1", title: "T", text: "T" } };
    const big = await run("big-old-files", { folder: "D" }, { "files.large.v1": { count: 1, text: "1 file" }, "notes.append.v1": saved });
    expect(big.invoked[0]?.input).toEqual({ path: "D", minMb: 50, olderThanDays: 180, limit: 50 });
    expect(big.invoked[1]?.input).toMatchObject({ title: "Big files I no longer use", replace: true, text: expect.stringMatching(/^Looked on \d{1,2} [A-Z][a-z]+ \d{4}\.\n\n1 file$/) });
    const long = "x".repeat(60_000);
    const todos = await run("open-todos", {}, { "notes.todos.open.v1": { todos: [], count: 0, notes: 0, text: long }, "notes.append.v1": saved });
    expect(todos.invoked[1]?.input).toMatchObject({ title: "Open to-dos", text: long });
    expect((await run("forgotten-todos", { age: "14 days" }, { "notes.todos.open.v1": { count: 0, text: "No open to-dos." } })).out.summary).toBe("Nothing to do: “Find old open to-dos” found nothing");
    expect((await preview("open-todos", {}, { "notes.todos.open.v1": { count: 2, text: "- a" } })).line).toBe("Would update 1 note. Nothing has changed yet.");
  });
  it("write a log line with the time, and a note as one file with its text in the preview", async () => {
    const { invoked } = await run("daily-log", { text: "Called Ann" }, { "notes.append.v1": { id: "n_1", created: true } });
    expect(invoked[0]?.input).toEqual({ title: "Daily log", heading: expect.stringMatching(/^\d{1,2} [A-Z][a-z]+ \d{4}$/), text: expect.stringMatching(/^- \d\d:\d\d Called Ann$/) });
    const out = { fileName: "Plan.md", text: "y".repeat(50_000), title: "Plan" };
    const file = await run("save-note-as-file", { note: "n_1" }, { "notes.export.v1": out, "files.write.many.v1": { path: "Saved notes/Plan.md" } });
    expect(file.invoked[1]?.input).toEqual({ folder: "Saved notes", files: [{ name: "Plan.md", content: out.text }] });
    const p = await preview("save-note-as-file", { note: "n_1" }, { "notes.export.v1": out });
    expect(p.line).toBe("Would write 1 file. Nothing has changed yet.");
    expect(wouldWrite(p.steps[1]?.input)).toMatchObject({ text: out.text, facts: { folder: "Saved notes", File: "Plan.md" } });
  });
  it("list a folder without a model", async () => {
    const entries = [{ name: "In", kind: "dir", mtime: 1 }, { name: "a.md", kind: "file", mtime: Date.UTC(2025, 0, 2, 3, 4) }];
    const { out, invoked } = await run("folder-list", { folder: "." }, { "files.list.v1": { path: "", name: "Workspace", entries }, "notes.append.v1": { id: "n_1", created: true } });
    expect(out.status).toBe("ok");
    expect(invoked[1]?.input).toMatchObject({ title: "What is in Workspace", text: "Folders (1)\n\n- In\n\nFiles (1)\n\n- a.md, changed 2 Jan 2025 03:04" });
  });
  it("give at least three choices for a note and for a folder, and one for a file", () => {
    const ids = (kind: "note" | "folder" | "file") => recipesFor(TIDY, { kind, title: "T", value: "x" }, new Set()).map((r) => r.id).sort();
    expect(ids("note")).toEqual(["carry-open-todos", "checklist-again", "save-note-as-file"]);
    expect(ids("folder")).toEqual(["backup-notes", "big-old-files", "copy-folder-today", "folder-list", "save-note-as-file", "tidy-folder"]);
    expect(ids("file")).toEqual(["copy-file-today"]);
  });
  it("take several at once in one run: a new folder of copies, a list in a note, a reading list", async () => {
    const things = (kind: ForThing["kind"], values: string[]) => values.map((value) => ({ kind, title: "T", value }));
    const ids = (l: ForThing[]) => recipesForAll(BUILTIN, l, new Set()).fits.map((f) => `${f.recipe.id} ${f.way.how}`);
    expect(ids(things("file", ["a.md", "b.md"])).slice(0, 2)).toEqual(["files-to-folder together", "files-list-note together"]);
    expect(ids(things("page", ["https://a.example"]))).toContain("bookmarks-to-note together");
    expect(ids(things("note", ["n_1", "n_2"]))).toEqual(expect.arrayContaining(["save-note-as-file each", "checklist-again each"]));
    expect(ids(things("task", ["t_1"]))).toContain("task-note each");

    const trash = (path: string) => ({ action: "files.trash.v1", input: { path }, title: `Move “${path}” to Trash` });
    const copies = await run("files-to-folder", { files: "docs/a.md\ndocs/b.md" }, { "files.folder.create.v1": { path: "Copies 2", undo: trash("Copies 2") }, "files.copy.v1": { path: "Copies 2/a.md", undo: trash("Copies 2/a.md") } });
    expect(copies.out.status).toBe("ok");
    expect(copies.invoked.map((i) => i.input)).toEqual([{ path: expect.stringMatching(/^Copies \d{4}-\d\d-\d\d$/), ifTaken: "number" }, { path: "docs/a.md", to: "Copies 2" }, { path: "docs/b.md", to: "Copies 2" }]);
    expect(copies.kept[0]?.steps.map((s) => [s.undo?.action, s.undos?.length])).toEqual([[undefined, undefined], ["files.trash.v1", undefined], [undefined, 2]]);
    const list = await run("files-list-note", { files: "docs/a.md\nb.md" }, { "notes.create.v1": { id: "n_1", undo: { action: "notes.delete.v1", input: { id: "n_1" } } } });
    expect(list.invoked[0]?.input.text).toMatch(/^Files, [^\n]+\n\n- \[ \] docs\/a\.md\n- \[ \] b\.md$/);
    const reading = await run("bookmarks-to-note", { pages: "https://a.example/x\nhttps://b.example" }, { "browser.bookmarks.list.v1": { count: 2, text: "- [A](https://a.example/x)" }, "notes.create.v1": { id: "n_1" } });
    expect(reading.invoked[0]?.input).toEqual({ urls: ["https://a.example/x", "https://b.example"] });
    expect(reading.invoked[1]?.input.text).toMatch(/^Reading list, \d{1,2} [A-Z][a-z]+ \d{4}\n\n- \[A\]/);
  });
  it("wear icons the kit has", () => { for (const r of TIDY) expect(Object.keys(ICONS), r.id).toContain(r.icon); });
});

describe("fitInput", () => {
  const S = { required: ["must"], properties: { must: { type: "number" }, olderThanDays: { type: "integer" }, minMb: { type: "number" }, by: { type: "string", enum: ["kind", "kindAndMonth"] }, pinned: { type: "boolean" }, files: { type: "array" }, text: { type: "string" }, many: { type: ["string", "number"] } } };
  const fitted = (raw: Record<string, unknown>, vars: Record<string, unknown> = {}) => fitInput(fillInput("x.y.v1", raw, vars) as Record<string, unknown>, S, { raw, vars });
  it("reads a number with the unit its field names, and no other", () => {
    expect(fitted({ olderThanDays: "30 days", minMb: "1.5 MB" })).toEqual({ olderThanDays: 30, minMb: 1.5 });
    expect(fitted({ olderThanDays: "1 day" })).toEqual({ olderThanDays: 1 });
    for (const v of ["1 year", "2.5", "soon", "30 MB", "1e3"]) expect(fitted({ olderThanDays: v })).toEqual({ olderThanDays: v });
  });
  it("finds a word whatever its case and spaces, a yes or no, and leaves an empty choice out", () => {
    expect(fitted({ by: "Kind and month", pinned: "Yes" })).toEqual({ by: "kindAndMonth", pinned: true });
    expect(fitted({ by: "", pinned: "", minMb: "", must: "" })).toEqual({ must: "" });
    expect(fitted({ by: "size", text: "30", many: "30", other: "30" })).toEqual({ by: "size", text: "30", many: "30", other: "30" });
  });
  it("gives a list as it is only where a list is asked for and the template is all there is", () => {
    const vars = { steps: [{ output: { files: [{ a: 1 }] } }] };
    expect(fitted({ files: "{{steps.0.output.files}}", text: "{{steps.0.output.files}}" }, vars)).toEqual({ files: [{ a: 1 }], text: '[{"a":1}]' });
    expect(fitted({ files: "x {{steps.0.output.files}}" }, vars)).toEqual({ files: 'x [{"a":1}]' });
    expect(fitInput({ a: "1" }, undefined)).toEqual({ a: "1" });
  });
});

describe("the ones for the everyday apps that had none", () => {
  const LIST = ACTIONS.map(({ id, appId, sideEffect, title, input }) => ({ id, appId, sideEffect, title, input }));
  const get = (id: string): Recipe => { const r = EVERYDAY.find((x) => x.id === id); if (!r) throw new Error(id); return r; };
  const run = async (id: string, inputs: Record<string, string>, answers: Record<string, unknown>) => {
    const f = fakeCtx({ actions: LIST, invoke: (a) => { if (!(a in answers)) throw new Error(`not expected: ${a}`); return answers[a]; } });
    return { out: await worker["recipes.run.v1"]({ id, inputs } as never, f.ctx) as RunRecord, invoked: f.invoked };
  };
  const line = async (id: string, answers: Record<string, unknown>) => {
    const got = await practise(get(id), resolveInputs(get(id), { note: "n_1" }), { now: Date.UTC(2026, 11, 24, 9), tz: 0, signal: new AbortController().signal, explain: String, list: async () => [...LIST, ...OWN_ACTIONS], call: async (action) => answers[action] });
    return previewLine(got.steps, got.agent, got.stopped, [...LIST, ...OWN_ACTIONS] as never);
  };
  it("need no AI, wait for nobody, and each says in its preview what it would do", async () => {
    for (const r of EVERYDAY) { expect(r.prompt, r.id).toBe(""); expect(r.mode).toBe("ask"); expect(r.steps.some((s) => s.ask), r.id).toBe(false); expect(Object.keys(ICONS), r.id).toContain(r.icon); }
    expect(await line("note-to-flashcards", { "notes.get.v1": { note: { text: "T\na - b", title: "T" } }, "flashcards.cards.read.v1": { deck: "T", cards: [{ front: "a", back: "b" }, { front: "c", back: "d" }], count: 2, left: 0 } })).toBe("Would add 2 flashcards. Nothing has changed yet.");
    expect(await line("flashcards-ready", { "flashcards.due.v1": { ready: 3 } })).toBe("Would show 1 message. Nothing has changed yet.");
    expect(await line("spending-to-file", { "spending.export.v1": { name: "spending.csv", csv: "a", rows: 1 } })).toBe("Would write 1 file. Nothing has changed yet.");
    expect(await line("who-owes-whom", { "sharedcosts.owed.v1": { groups: [], count: 0, text: "" } })).toBe("There is nothing to do now. Nothing has changed yet.");
  });
  it("hand on whole lists and texts, and leave nothing behind where there is nothing", async () => {
    const cards = Array.from({ length: 150 }, (_, i) => ({ front: `f ${i}`, back: "x".repeat(300) })), text = "y".repeat(60_000);
    const made = await run("note-to-flashcards", { note: "n_1" }, { "notes.get.v1": { note: { text, title: "Words" } }, "flashcards.cards.read.v1": { deck: "Words", cards, count: 150, left: 0 }, "flashcards.cards.add.v1": { deck: {}, added: 150, skipped: [] } });
    expect(made.out.status).toBe("ok");
    expect(made.invoked[1]?.input).toEqual({ text, title: "Words" });
    expect(made.invoked[2]?.input).toEqual({ deck: "Words", cards });
    const none = await run("note-to-flashcards", { note: "n_1" }, { "notes.get.v1": { note: { text: "Hello", title: "Hello" } }, "flashcards.cards.read.v1": { deck: "Hello", cards: [], count: 0, left: 0 } });
    expect(none.out.summary).toMatch(/^Nothing to do/);
    const file = await run("belongings-to-file", {}, { "belongings.insurance.v1": { count: 2, csv: text }, "files.write.many.v1": { path: "x" } });
    expect(file.invoked[1]?.input).toEqual({ folder: "Backups/Belongings", files: [{ name: expect.stringMatching(/^Belongings \d{4}-\d\d-\d\d\.csv$/), content: text }] });
    const habits = await run("habits-in-log", {}, { "habits.today.v1": { text: "1 of 2 done", habits: [{ name: "Read", today: { state: "done" } }, { name: "Walk", today: { state: "open" } }] }, "notes.append.v1": { id: "n", created: true } });
    expect(habits.invoked[1]?.input.text).toMatch(/^- \d\d:\d\d Habits, 1 of 2 done\n {2}- Read$/);
  });
});
