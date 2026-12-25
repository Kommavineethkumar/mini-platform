// Adding a skill from a file (dropped on the message box or on the Skills sheet, or picked there): read it, show what it says
// in the sheet, and save it only on the person's press. A package with several skills lists them first, and one is picked. Nothing in the file runs, and it is not in the "/" list, before that.
// A name the person already uses is asked about, never overwritten. Every method is guarded like `controllerSkillEdit.ts`:
// a failure shows its reason in the sheet and never throws. The host does the writing (`skills.write` `save` and `update`).
import { editOrigin, usable } from "../core/skills";
import { checkSteps, saveRefusal, skillName } from "../core/skillDraft";
import { SKILL_FILE_BODY_CHARS } from "../core/skillFile";
import type { SkillEditHost } from "./controllerSkillEdit";
import { isSkillPackageName, type PackedSkill } from "../core/skillPackage";
import { readFoundSkill, type FoundSkill } from "./skillDrop";
import type { SkillAddState, SkillsSheetState } from "./uiState";

export const SKILL_ADD_WORDS = {
  here: "Skills cannot be saved here.",
  org: "Skills are saved in your personal workspace. Switch to it, then add this file again.",
  noFile: "No skill was found there. Drop a SKILL.md file, the folder it is in, or a .skill package.",
  /** Linux windows are told that a file is dragged, and not given it. */
  notHanded: "A file can't be dropped here on this computer. Press Add a skill, then pick it.",
  name: "Use lowercase letters, digits and hyphens for the name.",
} as const;

export interface SkillAddHost extends SkillEditHost {
  openSkills(): Promise<void>;
  /** The workspace on screen belongs to an organisation: the host keeps skills out of those. */
  inOrg(): boolean;
}

export class SkillAddActions {
  /** Bumped by every new file, Cancel and close: a read or a save that ends after one is dropped. */
  private seq = 0;

  constructor(private readonly host: SkillAddHost) {}

  private sheet(): SkillsSheetState {
    return this.host.getState().skillsSheet;
  }

  private patch(p: Partial<SkillsSheetState>): void {
    this.host.set({ skillsSheet: { ...this.sheet(), ...p } });
  }

  /**
   * Read a file (or what a dropped folder turned out to hold) and show it for review in the sheet. Dropped on the message box
   * the sheet is shut: it opens only once there is a skill to show, and a file that is none is said where it was dropped.
   */
  async open(finding: FoundSkill | undefined | Promise<FoundSkill | undefined>): Promise<void> {
    const was = this.sheet();
    if (was.trying || was.add?.phase === "saving" || was.edit?.phase === "saving" || was.reset?.phase === "working") return;
    const seq = ++this.seq;
    const current = () => !this.host.isDisposed() && seq === this.seq && (!was.open || this.sheet().open);
    if (was.open) this.patch({ add: { phase: "reading" }, edit: undefined, reset: undefined, error: undefined, notice: undefined });
    const fail = (error: string) => {
      if (!current()) return;
      if (was.open) this.patch({ add: undefined, error });
      else this.host.set({ error });
    };
    const found = await finding;
    if (!found) return fail(SKILL_ADD_WORDS.noFile);
    const read = await readFoundSkill(found);
    if (!read.ok) return fail(read.message);
    const can = await (this.host.platform.canSaveSkills?.() ?? Promise.resolve(false)).catch(() => false);
    if (!can) return fail(this.host.inOrg() ? SKILL_ADD_WORDS.org : SKILL_ADD_WORDS.here);
    if (!current()) return;
    // The names already taken have to be known before Save can say what it would write over.
    if (!was.open) void this.host.openSkills();
    if (!this.host.getState().skills?.length) await this.host.loadSkills().catch(() => undefined);
    if (!current() || !this.sheet().open) return;
    const from = { ...(read.others ? { others: true } : {}), ...(isSkillPackageName(found.file.name) ? { packed: true } : {}) };
    const [first, ...more] = read.skills;
    if (more.length) this.patch({ add: { phase: "choose", choices: read.skills, ...from } });
    else if (first) this.show(first, from);
  }

  private show(skill: PackedSkill, from: Pick<SkillAddState, "others" | "packed" | "choices">): void {
    if (skill.read.ok) this.patch({ add: { ...from, phase: "preview", draft: skill.read.draft, ignored: skill.read.ignored } });
  }

  /** The skill of a package to read next. It is only shown: saving is still its own press. */
  pick(index: number): void {
    const add = this.sheet().add;
    const skill = add?.phase === "choose" ? add.choices?.[index] : undefined;
    if (add && skill) this.show(skill, { others: add.others, packed: add.packed, choices: add.choices });
  }

  /** One step back: from a skill picked out of a package to the package's list, and from anything else out. */
  cancel(): void {
    const add = this.sheet().add;
    if (!add || add.phase === "saving") return;
    this.seq++;
    const { choices, others, packed } = add;
    this.patch({ add: add.phase === "preview" && choices ? { phase: "choose", choices, others, packed } : undefined });
  }

  /** The sheet closed: whatever was being read is no longer wanted. */
  closed(): void {
    this.seq++;
  }

  /**
   * Save the skill under the name in the box, with the steps as the person left them. A name that is already one of their own
   * skills comes back as `clash`; the same press with `replace` then writes over that one, and only that one.
   */
  async save(name: string, steps: string, replace = false): Promise<void> {
    const add = this.sheet().add;
    const { platform } = this.host;
    if (add?.phase !== "preview" || !add.draft || !platform.saveSkill) return;
    const wanted = name.trim();
    const draft = { ...add.draft, name: wanted, body: steps };
    const refuse = (error: string) => this.patch({ add: { ...add, draft, clash: undefined, error } });
    if (skillName(wanted, []) !== wanted) return refuse(SKILL_ADD_WORDS.name);
    const checked = checkSteps(steps, SKILL_FILE_BODY_CHARS);
    if (!checked.ok) return refuse(checked.message);
    const skills = this.host.getState().skills ?? [];
    const same = usable(skills).find((k) => k.name === wanted);
    const origin = same && editOrigin(skills, same);
    const own = origin === "own" || origin === "copy";
    if (same && !own) return refuse(`There is already a skill called /${wanted} here. Choose another name.`);
    if (own && !(replace && add.clash === wanted)) {
      this.patch({ add: { ...add, draft, clash: wanted, error: undefined } });
      return;
    }
    const seq = ++this.seq;
    this.patch({ add: { ...add, draft, clash: undefined, error: undefined, phase: "saving" } });
    const skill = { name: wanted, description: draft.description, body: checked.body };
    try {
      if (own && platform.updateSkill) await platform.updateSkill(skill);
      else await platform.saveSkill(skill);
      await this.host.loadSkills().catch(() => undefined);
      if (this.host.isDisposed() || seq !== this.seq || !this.sheet().open) return;
      this.patch({ add: undefined, added: wanted, notice: own ? `Replaced /${wanted}.` : `Added /${wanted}. Type / in a chat to use it, or try it here.` });
    } catch (e) {
      if (this.host.isDisposed() || seq !== this.seq || !this.sheet().open) return;
      this.patch({ add: { ...add, draft, clash: undefined, phase: "preview", error: saveRefusal(e)?.message ?? "The skill could not be saved." } });
    }
  }
}
