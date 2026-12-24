// @vitest-environment happy-dom
// Adding a skill from a file (`controllerSkillAdd.ts`, the Skills sheet): it is shown before it is saved, a name already in use
// is asked about, and a refusal says why. The host's own rules are in `skills_write_tests.rs`.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import type { SkillInfo } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { SKILL_ADD_WORDS } from "../src/ui/controllerSkillAdd";
import { SkillsSheet } from "../src/ui/SkillsSheet";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

const MINE: SkillInfo = { id: "profile:triage", name: "triage", description: "Sorts the inbox", source: "profile" };
const STARTER: SkillInfo = { id: "app:dev.mini.agent:weekly", name: "weekly", description: "Weekly digest", source: "app:dev.mini.agent" };

function setup(o: { can?: boolean; org?: string; refuse?: unknown } = {}) {
  let skills = [MINE, STARTER];
  const writes: { op: string; name: string; description: string; body: string }[] = [];
  const mini = {
    context: { workspace: "local:w", ...(o.org ? { org: o.org } : {}) }, settings: {}, on: () => () => {},
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    model: { models: async () => [] },
    cap: async (c: string, op: string, arg: { name: string; description: string; body: string }) => {
      if (c === "skills.write" && op === "check") return { ok: o.can !== false };
      if (c === "skills.write") {
        if (o.refuse) throw o.refuse;
        writes.push({ op, ...arg });
        skills = [...skills.filter((k) => k.name !== arg.name), { id: `profile:${arg.name}`, name: arg.name, description: arg.description, source: "profile" }];
        return { id: `profile:${arg.name}`, name: arg.name };
      }
      return op === "skills" ? { skills } : { actions: [] };
    },
    actions: { list: async () => [] },
    ui: { setTitle() {}, island() {}, openView() {}, toast() {} },
    invoke: async () => ({ status: "ok", output: { tabs: [] } }),
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "http://h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: mini.context } as never);
  return { c, writes };
}

const skill = (name: string, body = "1. Read.\n2. Show.") => {
  const file = new File([`---\nname: ${name}\ndescription: Does a thing\nmodel: x\n---\n${body}`], "SKILL.md");
  return { file, path: "SKILL.md" };
};
const sheet = (c: Controller) => c.state.skillsSheet;

describe("adding a skill from a file", () => {
  it("dropped on the message box, it opens the sheet for review and saves nothing", async () => {
    const { c, writes } = setup();
    await c.addSkillFile(skill("before-after"));
    expect(sheet(c)).toMatchObject({ open: true, add: { phase: "preview", draft: { name: "before-after", body: "1. Read.\n2. Show." }, ignored: ["model"] } });
    expect(writes).toEqual([]);
  });

  it("says why at the message box when the file is no skill, without opening the sheet", async () => {
    const { c } = setup();
    await c.addSkillFile({ file: new File(["# Notes"], "notes.md"), path: "notes.md" });
    expect(sheet(c).open).toBe(false);
    expect(c.state.error).toContain("This file isn't a skill.");
    await c.addSkillFile(Promise.resolve(undefined));
    expect(c.state.error).toBe(SKILL_ADD_WORDS.noFile);
  });

  it("says where skills are kept in an organisation's workspace", async () => {
    const { c } = setup({ can: false, org: "acme" });
    await c.addSkillFile(skill("a"));
    expect(c.state.error).toBe(SKILL_ADD_WORDS.org);
  });

  it("saves what the person left in the boxes, then lists it first with Try", async () => {
    const { c, writes } = setup();
    await c.addSkillFile(skill("before-after"));
    await c.saveSkillAdd("design-diff", "1. Only this.");
    expect(writes).toEqual([{ op: "save", name: "design-diff", description: "Does a thing", body: "1. Only this." }]);
    expect(sheet(c)).toMatchObject({ add: undefined, added: "design-diff", notice: "Added /design-diff. Type / in a chat to use it, or try it here." });
    await act(async () => { render(<SkillsSheet c={c} s={c.state} />, root); });
    expect(root.querySelector("li")?.textContent).toContain("/design-diff");
  });

  it("asks before writing over one of the person's own skills, and only writes over that one", async () => {
    const { c, writes } = setup();
    await c.addSkillFile(skill("triage"));
    await c.saveSkillAdd("triage", "1. New.");
    expect(writes).toEqual([]);
    expect(sheet(c).add).toMatchObject({ phase: "preview", clash: "triage", draft: { body: "1. New." } });
    await c.saveSkillAdd("triage", "1. New.", true);
    expect(writes).toMatchObject([{ op: "update", name: "triage", body: "1. New." }]);
    expect(sheet(c).notice).toBe("Replaced /triage.");
  });

  it("does not replace on a first press, whatever it is told", async () => {
    const { c, writes } = setup();
    await c.addSkillFile(skill("triage"));
    await c.saveSkillAdd("triage", "1. New.", true);
    expect(writes).toEqual([]);
  });

  it("will not take the name of a skill that is not the person's", async () => {
    const { c, writes } = setup();
    await c.addSkillFile(skill("weekly"));
    await c.saveSkillAdd("weekly", "1. New.");
    expect(sheet(c).add?.error).toBe("There is already a skill called /weekly here. Choose another name.");
    expect(writes).toEqual([]);
  });

  it("keeps the card open with the host's reason when the save is refused", async () => {
    const { c } = setup({ refuse: Object.assign(new Error("You already have 100 skills. Remove one to save another."), { code: "conflict", detail: { reason: "limit_reached" } }) });
    await c.addSkillFile(skill("a"));
    await c.saveSkillAdd("a", "1. Go.");
    expect(sheet(c).add).toMatchObject({ phase: "preview", error: "You already have 100 skills. Remove one to save another." });
    await c.saveSkillAdd("Not Valid", "1. Go.");
    expect(sheet(c).add?.error).toBe(SKILL_ADD_WORDS.name);
  });

  it("shows the whole text to read, what is left out, and Cancel saves nothing", async () => {
    const { c, writes } = setup();
    await c.addSkillFile({ ...skill("before-after"), others: true });
    await act(async () => { render(<SkillsSheet c={c} s={c.state} />, root); });
    expect(root.querySelector("textarea")?.value).toBe("1. Read.\n2. Show.");
    expect(root.textContent).toContain("A skill guides the Agent; it never gives it more access.");
    expect(root.textContent).toContain("Other files in its folder are not added.");
    expect(root.textContent).toContain("Mini does not use these lines from the file: model.");
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Cancel")?.click(); });
    expect(sheet(c).add).toBeUndefined();
    expect(writes).toEqual([]);
  });
});
