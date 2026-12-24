// @vitest-environment happy-dom
// Skills as palette rows (SRC-21): the answer to the shell's `palette.skills`, the Agent's own ⌘K rows, and starting a
// skill from either palette, which puts `/name ` at the start of the message box as "/" does and sends nothing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PALETTE_SKILLS_BROWSE, skillNameOf, skillRunOf, skillsForPalette, withSkill } from "../src/core/paletteSkills";
import type { SkillInfo, Step } from "../src/core/types";
import { paletteCommands } from "../src/ui/CommandPalette";
import { Controller } from "../src/ui/controller";
import { Composer } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const SKILLS: SkillInfo[] = [
  { id: "profile:triage", name: "triage", description: "Sort the inbox\nby what needs you", source: "profile" },
  { id: "app:dev.mini.notes:summarize", name: "summarize", description: "Summarize a note", source: "app:dev.mini.notes", bundled: true },
  { id: "app:dev.mini.other:triage", name: "triage", description: "Shadowed copy", source: "app:dev.mini.other", bundled: true, shadowed: true },
  { id: "team:acme:review", name: "review", description: "Team review checklist", source: "team:acme", scope: "workspace", hash: "h1" },
];

function controller() {
  const kv = new Map<string, unknown>();
  const mini = {
    context: { workspace: "local:w" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => void kv.set(k, v), delete: async (k: string) => void kv.delete(k) },
    model: { models: async () => [] },
    cap: async (c: string, op: string) => (c === "actions.invoke" && op === "list" ? { actions: [] } : c === "actions.invoke" && op === "skills" ? { skills: SKILLS } : {}),
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {}, toast() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "local:w" }, theme: "light" } as never);
}

describe("palette.skills and palette.skill", () => {
  it("lists what / lists: shadowed skills left out, a one-line description and where each comes from in words", () => {
    expect(skillsForPalette(SKILLS).skills).toEqual([
      { name: "triage", description: "Sort the inbox by what needs you", source: "your skills folder" },
      { name: "summarize", description: "Summarize a note", source: "the app dev.mini.notes" },
      { name: "review", description: "Team review checklist", source: "your team's workspace (acme)" },
    ]);
  });

  it("reads the skill name from the command's input, with or without its slash", () => {
    expect(skillNameOf({ name: " /triage " })).toBe("triage");
    expect(skillNameOf({ name: 3 })).toBe("");
    expect(skillNameOf(null)).toBe("");
  });

  it("puts /name at the start of the draft, replacing a leading /word, as the / menu does", () => {
    expect(withSkill("", "triage")).toBe("/triage ");
    expect(withSkill("fix the build", "triage")).toBe("/triage fix the build");
    expect(withSkill("/summarize the notes", "triage")).toBe("/triage the notes");
    expect(withSkill("  /tri", "triage")).toBe("/triage ");
  });
});

describe("starting a skill from a palette", () => {
  it("starts only a skill / would list, as a prefill that leads the message box, and sends nothing", async () => {
    const c = controller();
    c.set({ skills: SKILLS });
    expect(c.startSkill("triage")).toEqual({ ok: true });
    expect(c.state.prefill).toMatchObject({ text: "/triage ", skill: "triage" });
    expect(c.startSkill("nope")).toEqual({ ok: false, reason: "There is no skill called /nope in this chat." });
    expect(c.startSkill("")).toEqual({ ok: false, reason: "No skill was named." });
    expect(c.state.session.running).toBeFalsy();
  });

  it("reads the skills again for the shell when none are known yet", async () => {
    const c = controller();
    // The person has read the team's skill (core/skillChoices.ts).
    await c.platform.store.set("skill-choices", { v: 1, off: [], read: { "team:acme:review": "h1" } });
    const listed = await c.paletteSkills();
    expect(listed.map((s) => s.name)).toEqual(["triage", "summarize", "triage", "review"]);
    expect(skillsForPalette(listed).skills.map((s) => s.name)).toEqual(["triage", "summarize", "review"]);
  });

  it("the composer puts the skill before what was already typed", async () => {
    let draft = "";
    const consumed: number[] = [];
    const c = {
      followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
      loadSkills: async () => {}, draftOf: async () => draft,
      saveDraft: (_id: string, text: string) => { draft = text; }, consumePrefill: (n: number) => consumed.push(n),
    };
    const state = { conv: { id: "a" }, session: { running: false, queue: [] }, skills: SKILLS, models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off" };
    await act(async () => { render(<Composer c={c as never} s={state as never} />, root); });
    const input = root.querySelector("textarea");
    if (!input) throw new Error("no message box");
    await act(() => { input.value = "the release notes"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { render(<Composer c={c as never} s={{ ...state, prefill: { text: "/summarize ", n: 1, skill: "summarize" } } as never} />, root); });
    await act(async () => { await Promise.resolve(); });
    expect(input.value).toBe("/summarize the release notes");
    expect(draft).toBe("/summarize the release notes");
    expect(consumed).toEqual([1]);
  });
});

describe("running a skill from the shell's bar (palette.skill with run)", () => {
  const ready = () => {
    const c = controller();
    c.set({ skills: SKILLS, models: [{ id: "m", provider: "p", name: "M" }] as never });
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    return { c, send };
  };

  it("asks to run only with an explicit run: true", () => {
    expect(skillRunOf({ name: "triage", run: true })).toBe(true);
    for (const input of [{ name: "triage" }, { name: "triage", run: "true" }, { run: 1 }, null, undefined]) expect(skillRunOf(input)).toBe(false);
    expect(PALETTE_SKILLS_BROWSE).toBe("palette.skills.browse");
  });

  it("sends /name at once when the box is empty, nothing runs and a model is ready, and leaves the box alone", async () => {
    const { c, send } = ready();
    expect(await c.runSkillFromPalette("triage", true)).toEqual({ ok: true, ran: true });
    expect(send).toHaveBeenCalledWith("/triage");
    expect(c.state.prefill).toBeUndefined();
  });

  it("only fills the box without run, as before, and sends nothing", async () => {
    const { c, send } = ready();
    expect(await c.runSkillFromPalette("triage", false)).toEqual({ ok: true, ran: false });
    expect(c.state.prefill).toMatchObject({ text: "/triage ", skill: "triage" });
    expect(send).not.toHaveBeenCalled();
  });

  it("fills the box and says why when words are in it, a task is running, or no model is ready", async () => {
    const typed = ready();
    typed.c.saveDraft(typed.c.state.conv?.id ?? "", "fix the build");
    expect(await typed.c.runSkillFromPalette("triage", true)).toEqual({ ok: true, ran: false, note: "Your message is still in the box, so /triage was added to it." });
    expect(typed.c.state.prefill).toMatchObject({ text: "/triage " });
    expect(typed.send).not.toHaveBeenCalled();

    const busy = ready();
    busy.c.set({ session: { running: true, runId: "r", queue: [] } });
    expect(await busy.c.runSkillFromPalette("triage", true)).toEqual({ ok: true, ran: false, note: "A task is running, so /triage is waiting in the message box." });
    expect(busy.send).not.toHaveBeenCalled();

    const none = ready();
    none.c.set({ models: [], modelsLoaded: true });
    expect(await none.c.runSkillFromPalette("triage", true)).toEqual({ ok: true, ran: false, note: "Choose a model first. /triage is in the message box." });
    expect(none.send).not.toHaveBeenCalled();
  });

  it("sends while the model list is still loading, since send waits for it instead of refusing", async () => {
    const { c, send } = ready();
    c.set({ models: [], modelsLoaded: false });
    expect(await c.runSkillFromPalette("triage", true)).toEqual({ ok: true, ran: true });
    expect(send).toHaveBeenCalledWith("/triage");
  });

  it("refuses an unknown or shadowed name in the words startSkill uses, and sends nothing", async () => {
    const { c, send } = ready();
    expect(await c.runSkillFromPalette("nope", true)).toEqual({ ok: false, reason: "There is no skill called /nope in this chat." });
    expect(await c.runSkillFromPalette("", true)).toEqual({ ok: false, reason: "No skill was named." });
    expect(send).not.toHaveBeenCalled();
  });

  it("reads the skills first when none are known yet", async () => {
    const c = controller();
    c.set({ models: [{ id: "m", provider: "p", name: "M" }] as never });
    const send = vi.spyOn(c, "send").mockResolvedValue(true);
    expect(await c.runSkillFromPalette("summarize", true)).toEqual({ ok: true, ran: true });
    expect(send).toHaveBeenCalledWith("/summarize");
  });
});

describe("the Agent's own ⌘K palette", () => {
  it("lists Browse skills first in Skills, and picking it opens the Skills sheet", () => {
    const c = controller();
    c.set({ skills: SKILLS });
    const open = vi.spyOn(c, "openSkills").mockResolvedValue(undefined);
    const rows = paletteCommands(c, c.state).filter((r) => r.group === "Skills");
    expect(rows[0]).toMatchObject({ id: "skills.browse", label: "Browse skills", icon: "wand" });
    rows[0]?.run();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("finds Browse skills by the words for changing a skill", () => {
    const c = controller();
    c.set({ skills: SKILLS });
    const row = paletteCommands(c, c.state).find((r) => r.id === "skills.browse");
    for (const word of ["edit", "change", "customise", "customize", "reset"]) expect(row?.words?.split(" ")).toContain(word);
  });

  it("lists each skill under Skills with its description and source, and picking one starts it", () => {
    const c = controller();
    c.set({ skills: SKILLS });
    const rows = paletteCommands(c, c.state).filter((r) => r.group === "Skills" && r.id !== "skills.browse");
    expect(rows.map((r) => [r.label, r.sub])).toEqual([
      ["Skill: /triage", "Sort the inbox by what needs you · from your skills folder"],
      ["Skill: /summarize", "Summarize a note · from the app dev.mini.notes"],
      ["Skill: /review", "Team review checklist · from your team's workspace (acme)"],
    ]);
    rows[1]?.run();
    expect(c.state.prefill).toMatchObject({ text: "/summarize ", skill: "summarize" });
  });
});

it("does not apply retained palette commands to a replacement run or approval request", () => {
  const c = controller();
  const stop = vi.spyOn(c, "stop").mockImplementation(() => {});
  const review = vi.spyOn(c, "reviewWaitingRequest").mockReturnValue(true);
  const waiting = (request: string): Step => ({ id: "fixture-step", kind: "tool", title: "Fixture", request, status: "waiting", startedAt: 1 });
  const request = vi.spyOn(c, "waitingRequest").mockReturnValue(waiting("original-approval"));
  try {
    c.set({ session: { running: true, runId: "original-run", queue: [] } });
    const original = paletteCommands(c, c.state);
    const stopOriginal = original.find(command => command.id === "run.stop");
    const reviewOriginal = original.find(command => command.id === "run.review");
    if (!stopOriginal || !reviewOriginal) throw new Error("Missing run controls");

    c.set({ session: { running: true, runId: "replacement-run", queue: [] } });
    stopOriginal.run();
    expect(stop).not.toHaveBeenCalled();

    c.set({ session: { running: true, runId: "original-run", queue: [] } });
    request.mockReturnValue(waiting("replacement-approval"));
    reviewOriginal.run();
    expect(review).not.toHaveBeenCalled();

    const current = paletteCommands(c, c.state);
    current.find(command => command.id === "run.stop")?.run();
    current.find(command => command.id === "run.review")?.run();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(review).toHaveBeenCalledTimes(1);
  } finally { c.dispose(); }
});
