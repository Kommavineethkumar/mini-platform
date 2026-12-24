// "What it may do" (src/mayDo.ts): plain lines from a recipe's own steps and what the apps' manifests declare, by a run's own rules.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUILTIN, type Recipe } from "../src/core";
import { type MayDo, doesOf, mayDo } from "../src/mayDo";
import type { Listed } from "../src/needs";

const APPS = join(__dirname, "../..");
const ALL: Listed[] = readdirSync(APPS).flatMap((dir) => {
  const at = join(APPS, dir, "manifest.json");
  if (!existsSync(at)) return [];
  const m = JSON.parse(readFileSync(at, "utf8")) as { id: string; name: string; actions?: Listed[] };
  return (m.actions ?? []).map((a) => ({ ...a, appId: m.id, appName: m.name }));
});
const rec = (steps: object[], o: object = {}): Recipe => ({ id: "x", title: "x", description: "Only reads, promise", mode: "full", apps: [], prompt: "", inputs: [], actions: (steps as { action: string }[]).map((s) => s.action), steps, ...o }) as unknown as Recipe;
const of = (r: Recipe, o?: object) => mayDo(r, ALL, o) as MayDo;
const by = (id: string) => BUILTIN.find((r) => r.id === id) as Recipe;

describe("a title as something it does", () => {
  it("only when it begins with a verb", () => {
    expect(["Add to a note", "Tidy a folder", "Search notes", "Read my schedule", "Fetch a web address"].map(doesOf)).toEqual(["Adds to a note", "Tidies a folder", "Searches notes", "Reads your schedule", "Fetches a web address"]);
    expect([doesOf("Up next widget"), doesOf("Read"), doesOf("")]).toEqual([null, null, null]);
  });
});

describe("what a recipe may do", () => {
  it("what it reads, what it changes with the note's name, and that nothing goes out", () => {
    expect(of(by("open-todos"))).toMatchObject({ reads: ["Lists open to-dos in Notes"], changes: ["Adds to a note: “Open to-dos”"], sends: [], asks: [], leftOut: [], unknown: [], risk: "" });
    expect(of(by("tidy-folder")).changes).toEqual(["Tidies a folder in Files"]);
  });
  it("says a folder the person gave, and never a value only a run knows", () => {
    const r = rec([{ action: "files.trash.v1", input: { path: "{{folder}}/old" } }, { action: "files.trash.v1", input: { path: "{{steps.0.output.path}}" } }], { inputs: [{ name: "folder", label: "Folder", type: "folder", required: true }] });
    expect(of(r, { values: { folder: "Downloads" } }).changes).toEqual(["Moves a file or folder to Trash: “Downloads/old”", "Moves a file or folder to Trash"]);
    expect(of(r).changes).toEqual(["Moves a file or folder to Trash"]);
  });
  it("which web address is asked, and what else goes out", () => {
    const url = { name: "url", label: "Address", type: "url", required: true };
    const r = rec([{ action: "platform.web.fetch.v1", input: { url: "{{url}}" } }, { action: "teamboard.task.create.v1", input: {} }], { inputs: [url] });
    expect(of(r).sends).toEqual(["Asks the web address you give", "Creates a team board task"]);
    expect(of(r, { values: { url: "https://www.example.com/a?token=1" } }).sends[0]).toBe("Asks example.com for a page");
    expect(of(r).risk).toBe("uses the internet");
  });
  it("what deletes or runs a program is said in sight", () => {
    expect(of(rec([{ action: "notes.delete.v1", input: {} }]))).toMatchObject({ changes: ["Deletes a note"], risk: "can delete" });
    expect(of(rec([{ action: "platform.command.online.v1", input: {} }])).risk).toBe("runs programs and uses the internet");
  });
  it("goes by the rules of a run: the mode, the routine's own list, and what asks first", () => {
    const steps = [{ action: "notes.append.v1", label: "Write it down", input: {}, ask: true }, { action: "teamboard.task.create.v1", label: "Tell the team", input: {} }];
    const r = rec(steps, { mode: "ask" });
    expect(of(r)).toMatchObject({ changes: ["Adds to a note"], sends: [], asks: ["Write it down"], leftOut: ["Tell the team: this recipe may not send out or delete"] });
    expect(of(r, { routine: { allow: [] } })).toMatchObject({ changes: [], asks: [], leftOut: ["Write it down: it asks you first", "Tell the team: this recipe may not send out or delete"] });
    expect(of(rec(steps), { routine: { allow: ["notes.append.v1"] } }).leftOut).toEqual(["Write it down: it asks you first", "Tell the team: not allowed in this routine"]);
    // Something starts it: the run waits there for the yes, so nothing is left out but what the routine's list does.
    expect(of(r, { routine: { allow: [], waits: true } })).toMatchObject({ asks: ["Write it down", "Tell the team"], leftOut: [] });
    expect(of(r, { routine: { allow: ["notes.append.v1"], waits: true } })).toMatchObject({ asks: ["Write it down"], leftOut: ["Tell the team: not allowed in this routine"] });
    expect(of(rec(steps, { mode: "read" }), { routine: { allow: [], waits: true } }).asks).toEqual([]);
    expect(of(rec([{ action: "recipes.question.v1", label: "Which notebook?", input: {} }])).asks).toEqual(["Waits for your answer: Which notebook?"]);
  });
  it("an app that is not here is named as not known, and no list claims nothing", () => {
    expect(of(rec([{ action: "mail.send.v1", label: "Send a mail", input: {} }])).unknown).toEqual(["Send a mail"]);
    expect(mayDo(by("open-todos"), [])).toBeNull();
  });
  it("the agent's part: where it may look and change, that sending out asks, and the model", () => {
    expect(of(by("summarise-page"))).toMatchObject({ reads: ["Mini’s agent may look in the Browser"], changes: ["Mini’s agent may change things in Notes"], asks: ["What Mini’s agent sends out or deletes"] });
    expect(of(by("summarise-page")).sends).toContain("Gives its text to the AI model you chose");
    expect(of(by("review-file"))).toMatchObject({ changes: [], risk: "" });
  });
  it("no line of a ready-made recipe holds an id or a template", () => {
    for (const r of BUILTIN) for (const l of Object.values(of(r)).flat()) expect(l, r.id).not.toMatch(/\.v\d|\{\{|dev\.mini|undefined/);
  });
});
