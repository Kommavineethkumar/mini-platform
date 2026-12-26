// Why a run stopped, in one sentence, and the one step that puts it right: the pure part (../src/whyStopped.ts, ../src/whyFailed.ts).
import { describe, expect, it } from "vitest";
import { BUILTIN, type Recipe, type RunRecord, resolveInputs, runFailure, whyFailed } from "../src/core";
import { fixStep } from "../src/whyFailed";
import { type StopFacts, howItWent, pausedByFailing, whyStopped } from "../src/whyStopped";

const ready = (id: string): Recipe => { const r = BUILTIN.find((b) => b.id === id); if (!r) throw new Error(id); return r; };
const TIDY = ready("tidy-folder"), FILE = ready("copy-file-today"), NOTE = ready("checklist-again"), OLD = ready("old-notes"), BACKUP = ready("backup-notes");
const says = (r: Recipe, f: Partial<StopFacts>) => whyStopped(r, { code: "worker_error", message: "", step: 0, values: {}, routine: true, ...f });
const fixes = (r: Recipe, f: Partial<StopFacts>, now = {}) => { const w = says(r, f); return w && fixStep({ reason: "", fail: w.fail }, r, now); };
const GONE: Partial<StopFacts> = { code: "not_found", message: "The folder Invoices does not exist.", values: { folder: "Invoices", by: "Kind" } };

describe("why a run stopped", () => {
  it("a folder, a file or a note that is gone is named by what it is, with what was not done", () => {
    expect(says(TIDY, GONE)?.say).toBe("The folder Invoices is not there any more, so nothing was tidied.");
    expect(says(TIDY, { ...GONE, routine: false })?.say).toBe("The folder Invoices is not there, so nothing was tidied.");
    expect(says(FILE, { code: "not_found", message: "x", values: { file: `\${workspace}/Sub/x.md` } })?.say).toBe("The file Sub/x.md is not there any more, so nothing was copied.");
    expect(says(NOTE, { code: "not_found", message: "No note with id n_1", values: { note: "n_1" } })?.say).toBe("The note it uses is not there any more, so nothing was copied.");
    expect(says(NOTE, { code: "conflict", message: "x", detail: { name: "Error", detail: { reason: "in_trash" } }, values: { note: "n_1" } })?.say).toBe("The note it uses is in Trash, so nothing was copied.");
    expect(says(NOTE, { code: "not_found", message: "x", detail: { name: "Error", detail: { reason: "in_trash" } }, values: { note: "n_1" } })?.say).toBe("The note it uses is in Trash, so nothing was copied.");
  });

  it("with several files, only the one the app names", () => {
    const many: Recipe = { ...FILE, inputs: [{ name: "file", label: "Files", type: "path", required: true, multiline: true }] };
    const f = { code: "not_found", values: { file: "a.md\nb.md" } };
    expect(says(many, { ...f, message: "b.md no longer exists." })?.say).toContain("The file b.md is not there");
    expect(says(many, { ...f, message: "Something is gone." })).toBeNull();
  });

  it("an app that is off, and an action an app no longer has", () => {
    expect(says(OLD, { code: "not_found", missing: true, apps: new Set(["dev.mini.files"]) })?.say).toBe("Notes is turned off or not installed, so nothing was written.");
    const there = says(OLD, { code: "not_found", missing: true, apps: new Set(["dev.mini.notes"]) });
    expect(there?.fail).toEqual({ cause: "action", step: 1, app: "dev.mini.notes" });
    expect(there?.say).toMatch(/^Notes can no longer do “.+”, so nothing was written\.$/);
  });

  it("a no, nobody there, a rule, an access taken back, no internet, a full disk and too slow, by their codes", () => {
    const by = (f: Partial<StopFacts>, r = TIDY) => says(r, { values: { folder: "A", by: "Kind" }, ...f });
    expect(by({ code: "request_denied" })?.say).toBe("The answer to “See what can go where” was no, so nothing was tidied.");
    expect(by({ code: "request_expired" })?.fail.cause).toBe("unanswered");
    expect(by({ code: "timeout", detail: { request: "req_1" } })?.fail.cause).toBe("unanswered");
    expect(by({ code: "timeout", message: "files.tidy.plan.v1 took longer than 30 s." })?.say).toBe("“See what can go where” took too long, so nothing was tidied.");
    expect(by({ code: "timeout", message: "Browser did not answer within 30 s. Is its view open?" })?.fail.cause).toBe("closed");
    expect(by({ code: "denied_by_rule" })?.say).toBe("One of your rules does not allow “See what can go where”, so nothing was tidied.");
    expect(by({ code: "denied_by_rule", detail: { policy: "x" } })?.fail).toEqual({ cause: "rule", step: 1, org: true });
    expect(by({ code: "capability_not_granted", message: "Files is not allowed to use your files. You can allow it on Files' page in the Library." })?.say).toBe("Files is no longer allowed to use your files, so nothing was tidied.");
    expect(by({ code: "upstream_error", message: "could not reach `example.com`: no such address" })?.say).toBe("Mini could not reach example.com, so nothing was tidied. Check that you are online, then run it again.");
    expect(by({ code: "internal", message: "file: No space left on device (os error 28)" })?.fail.cause).toBe("full");
    expect(says(BACKUP, { step: 1, code: "invalid_input", detail: { detail: { reason: "disk_full" } } })?.say).toBe("The disk is full, so nothing was saved. Make some room, then run it again.");
  });

  it("what changed before it stopped is not called nothing", () => {
    expect(says(TIDY, { ...GONE, step: 1, changed: true })?.say).toBe("The folder Invoices is not there any more, so it stopped part way.");
    // Its mark says the same: part of the work was done, or none.
    expect(howItWent({ status: "partial", fail: { cause: "gone", part: true } })).toBe("partial");
    expect(howItWent({ status: "partial", fail: { cause: "full" } })).toBe("error");
    expect(howItWent({ status: "partial" })).toBe("partial");
  });

  it("an answer that is empty or no longer one of the choices names its input", () => {
    const why = (given: Record<string, string>) => { try { resolveInputs(TIDY, given); } catch (e) { const x = e as Error & { code: string; detail: unknown }; return whyStopped(TIDY, { code: x.code, message: x.message, detail: x.detail, values: given, routine: true }); } return null; };
    expect(why({ by: "Kind" })).toEqual({ fail: { cause: "empty", input: "folder", value: "" }, say: "“Folder” is empty, so nothing was tidied." });
    expect(why({ folder: "A", by: "Size" })).toEqual({ fail: { cause: "answer", input: "by", value: "Size" }, say: "“Sort by” can’t be “Size”, so nothing was tidied." });
  });

  it("a column the board no longer has", () => {
    const card: Recipe = { ...TIDY, inputs: [{ name: "col", label: "Column", type: "text" }], steps: [{ label: "Add it", action: "teamboard.task.create.v1", input: { title: "x", column: "{{col}}" } }] };
    const f = { code: "not_found", message: "x", detail: { name: "Error", detail: { reason: "no_column", column: "Someday" } }, values: { col: "Someday" } };
    expect(says(card, f)).toEqual({ fail: { cause: "column", step: 1, app: "dev.mini.teamboard", input: "col", value: "Someday" }, say: "The column Someday is not on the board any more, so no task was added." });
    expect(fixes(card, f)).toEqual({ kind: "edit", input: "col", label: "Choose another column" });
  });

  it("anything else keeps the app's own words", () => {
    expect(says(TIDY, { code: "conflict", message: "The folder changed." })).toBeNull();
    expect(says(OLD, { code: "not_found", message: "That is gone." })).toBeNull();
  });
});

describe("the one step that puts it right", () => {
  it("another thing, until another one is chosen; then only running it again is left", () => {
    expect(fixes(TIDY, GONE, { inputs: { folder: "Invoices" } })).toEqual({ kind: "edit", input: "folder", label: "Choose another folder" });
    expect(fixes(TIDY, GONE, { inputs: { folder: "Archive/Invoices" } })).toBeNull();
    expect(fixes(NOTE, { code: "not_found", values: { note: "n_1" } })).toMatchObject({ kind: "edit", label: "Choose another note" });
  });

  it("no button where the thing came from what started it, where the app lost the action, or where the organisation decides", () => {
    expect(fixes(TIDY, { ...GONE, given: ["folder"] })).toEqual({ kind: "none" });
    expect(fixes(OLD, { code: "not_found", missing: true, apps: new Set(["dev.mini.notes"]) })).toEqual({ kind: "none" });
    expect(fixes(TIDY, { code: "denied_by_rule", detail: { policy: "x" } })).toEqual({ kind: "none" });
  });

  it("the app's place in Library until it is here, its access, the person's rules", () => {
    const off = { code: "not_found", missing: true, apps: new Set<string>() };
    expect(fixes(OLD, off, { installed: new Set(["dev.mini.files"]) })).toEqual({ kind: "library", app: "dev.mini.notes", label: "Find Notes in Library" });
    expect(fixes(OLD, off, { installed: new Set(["dev.mini.notes"]) })).toBeNull();
    expect(fixes(TIDY, { code: "capability_not_granted" })).toEqual({ kind: "access", app: "dev.mini.files", label: "Open Files’ access" });
    expect(fixes(TIDY, { code: "denied_by_rule" })).toEqual({ kind: "rules", label: "Open your rules" });
    expect(fixes(TIDY, { code: "request_denied" })).toBeNull();
  });
});

it("the row, the widget and the notification read the same sentence, and the app's words stay on the step", () => {
  const w = says(TIDY, GONE);
  const run = { id: "r", recipeId: "tidy-folder", at: 1, durationMs: 1, via: "schedule", status: "error", summary: w?.say, fail: w?.fail, steps: [{ action: "files.tidy.plan.v1", status: "error", error: "The folder Invoices does not exist.", ms: 1 }] } as RunRecord;
  expect(whyFailed(run)).toBe(w?.say);
  expect(runFailure(run)).toMatchObject({ say: w?.say, reason: "The folder Invoices does not exist." });
});

it("knows a pause for failing from the person's own", () => {
  expect(pausedByFailing({ enabled: false, pausedReason: "Paused after 5 failed runs in a row: x" })).toBe(true);
  expect(pausedByFailing({ enabled: false, host: { pausedReason: "Paused after 5 failed runs in a row" } })).toBe(true);
  expect(pausedByFailing({ enabled: false })).toBe(false);
  expect(pausedByFailing({ enabled: true, pausedReason: "Paused after 5 failed runs in a row" })).toBe(false);
});
