// Changing a skill from the Skills sheet: open its description and steps in two boxes, save them (a starter skill saves the
// person's own copy that wins its name), and put a starter skill back to the original. Every method is guarded: a failure
// shows its reason in the sheet and never throws. The host does the writing (`skills.write` `update` and `reset`).
import { editOrigin, usable } from "../core/skills";
import { BODY_MAX, looksUnsafe, plainDescription, saveRefusal, checkSteps } from "../core/skillDraft";
import { SKILL_FILE_BODY_CHARS } from "../core/skillFile";
import type { AgentPlatform, RunContext } from "../core/types";
import type { SkillsSheetState, UiState } from "./uiState";

export interface SkillEditHost {
  readonly platform: AgentPlatform;
  getState(): UiState;
  set(patch: Partial<UiState>): void;
  isDisposed(): boolean;
  /** The workspace and project the sheet's list is for. */
  context(): RunContext;
  loadSkills(): Promise<void>;
}

const UNSAFE_DESCRIPTION = "This description looks like it holds a password or key, or an instruction Mini will not run. Take that part out.";

export class SkillEditActions {
  /** Bumped by every open, cancel and close: an answer that arrives after one is dropped. */
  private seq = 0;

  constructor(private readonly host: SkillEditHost) {}

  private sheet(): SkillsSheetState {
    return this.host.getState().skillsSheet;
  }

  private patch(p: Partial<SkillsSheetState>): void {
    this.host.set({ skillsSheet: { ...this.sheet(), ...p } });
  }

  /** The editor shows for a skill only when the host would take a save and the skill is the person's own or a starter skill. */
  canEdit(name: string): boolean {
    const sheet = this.sheet();
    if (!sheet.canEdit || !this.host.platform.updateSkill) return false;
    const skill = usable(this.host.getState().skills ?? []).find((k) => k.name === name);
    return !!skill && editOrigin(this.host.getState().skills ?? [], skill) !== undefined;
  }

  /** Open the editor on a skill: its description and steps are read first, so nothing is shown that is not the file's. */
  async open(name: string): Promise<void> {
    const sheet = this.sheet();
    const { platform } = this.host;
    if (!sheet.open || sheet.trying || sheet.edit?.phase === "saving" || sheet.reset?.phase === "working") return;
    const skills = this.host.getState().skills ?? [];
    const skill = usable(skills).find((k) => k.name === name);
    const origin = skill ? editOrigin(skills, skill) : undefined;
    if (!skill || !origin || !sheet.canEdit || !platform.updateSkill || !platform.readSkill) {
      this.patch({ error: "That skill cannot be changed here.", notice: undefined });
      return;
    }
    const seq = ++this.seq;
    this.patch({ add: undefined, edit: { name, origin, phase: "loading", description: skill.description, steps: "" }, reset: undefined, error: undefined, notice: undefined });
    let body: Awaited<ReturnType<NonNullable<AgentPlatform["readSkill"]>>>;
    try {
      body = await platform.readSkill(skill.id, this.host.context());
    } catch {
      body = undefined;
    }
    if (this.host.isDisposed() || seq !== this.seq || this.sheet().edit?.name !== name) return;
    if (!body) {
      this.patch({ edit: undefined, error: `Could not open /${name} to change it.` });
      return;
    }
    this.patch({ edit: { name, origin, phase: "editing", description: body.description || skill.description, steps: body.body, ...(body.hash ? { was: body.hash } : {}),
      // A skill added from a file can be longer than one written here; it must stay possible to change it.
      ...(body.body.length > BODY_MAX ? { max: SKILL_FILE_BODY_CHARS } : {}) } });
  }

  cancel(): void {
    const edit = this.sheet().edit;
    if (!edit || edit.phase === "saving") return;
    this.seq++;
    this.patch({ edit: undefined });
  }

  /** Save what is in the two boxes. A refusal keeps the editor open with the reason. */
  async save(description: string, steps: string): Promise<void> {
    const edit = this.sheet().edit;
    const { platform } = this.host;
    if (edit?.phase !== "editing" || !platform.updateSkill) return;
    const refuse = (error: string) => this.patch({ edit: { ...edit, description, steps, error } });
    const clean = plainDescription(description);
    if (!clean) return refuse("Add a short description.");
    if (looksUnsafe(clean)) return refuse(UNSAFE_DESCRIPTION);
    const checked = checkSteps(steps, edit.max);
    if (!checked.ok) return refuse(checked.message);
    const seq = ++this.seq;
    this.patch({ edit: { ...edit, description, steps, phase: "saving", error: undefined } });
    try {
      const saved = await platform.updateSkill({ name: edit.name, description: clean, body: checked.body, ...(edit.was ? { was: edit.was } : {}) });
      await this.host.loadSkills().catch(() => undefined);
      if (this.host.isDisposed() || seq !== this.seq || !this.sheet().open) return;
      this.patch({ edit: undefined, error: undefined, notice: saved.copied ? `Saved your own copy of /${edit.name}.` : `Saved /${edit.name}.` });
    } catch (e) {
      if (this.host.isDisposed() || seq !== this.seq || this.sheet().edit?.name !== edit.name) return;
      const refusal = saveRefusal(e);
      if (refusal?.kind === "not_found") {
        // The list is not read again: the box stands in the skill's row there.
        this.patch({ edit: { ...edit, description, steps, phase: "editing", error: "That skill is no longer saved. What you wrote is still here to copy." } });
        return;
      }
      if (refusal?.kind === "changed") {
        // Said once: the next Save is the person's own choice between the two.
        this.patch({ edit: { ...edit, description, steps, phase: "editing", was: undefined, error: `/${edit.name} was changed somewhere else after you opened it. Save again to keep yours, or cancel to keep the other one.` } });
        return;
      }
      this.patch({ edit: { ...edit, description, steps, phase: "editing", error: refusal?.message ?? "The skill could not be saved." } });
    }
  }

  /** The first press of "Reset to original": ask before removing the person's copy. */
  askReset(name: string): void {
    const sheet = this.sheet();
    if (!sheet.open || sheet.trying || sheet.edit?.phase === "saving" || sheet.reset?.phase === "working") return;
    const skills = this.host.getState().skills ?? [];
    const skill = usable(skills).find((k) => k.name === name);
    if (!sheet.canEdit || !this.host.platform.resetSkill || !skill || editOrigin(skills, skill) !== "copy") return;
    this.seq++;
    this.patch({ reset: { name, phase: "confirm" }, edit: undefined, error: undefined, notice: undefined });
  }

  cancelReset(): void {
    if (this.sheet().reset?.phase === "confirm") this.patch({ reset: undefined });
  }

  /** The confirm: the copy goes, and the starter skill the sheet lists next is the original. */
  async confirmReset(): Promise<void> {
    const reset = this.sheet().reset;
    const { platform } = this.host;
    if (reset?.phase !== "confirm" || !platform.resetSkill) return;
    this.patch({ reset: { ...reset, phase: "working" } });
    try {
      await platform.resetSkill(reset.name);
      await this.host.loadSkills().catch(() => undefined);
      if (this.host.isDisposed() || !this.sheet().open) return;
      this.patch({ reset: undefined, notice: `/${reset.name} is back to Mini's version.` });
    } catch (e) {
      if (this.host.isDisposed() || !this.sheet().open) return;
      await this.host.loadSkills().catch(() => undefined);
      this.patch({ reset: undefined, error: saveRefusal(e)?.message ?? `Could not put /${reset.name} back.` });
    }
  }
}
