// What the person decides about a skill from the Skills sheet: read one, allow one somebody else wrote, turn one off or on
// again, and remove one of their own (with Undo). The decision is kept in the Agent's own store (core/skillChoices.ts); only
// Remove and Undo touch the skills folder, through the host. Every method is guarded: a failure shows in the sheet.
import { scanText } from "../core/guard";
import { allowSkill, setSkillOff, takeFolderAsRead } from "../core/skillChoices";
import { saveRefusal } from "../core/skillDraft";
import { sourceLabel } from "../core/skills";
import type { SkillBody, SkillInfo } from "../core/types";
import type { SkillEditHost } from "./controllerSkillEdit";
import type { SkillsSheetState } from "./uiState";

export class SkillKeepActions {
  /** Bumped by every open and close: a text that arrives after one is dropped. */
  private seq = 0;
  private tookFolder = false;

  constructor(private readonly host: SkillEditHost) {}

  private sheet(): SkillsSheetState {
    return this.host.getState().skillsSheet;
  }

  private patch(p: Partial<SkillsSheetState>): void {
    this.host.set({ skillsSheet: { ...this.sheet(), ...p } });
  }

  private find(id: string): SkillInfo | undefined {
    return this.host.getState().skills.find((k) => k.id === id);
  }

  private busy(): boolean {
    const s = this.sheet();
    return !!s.trying || s.edit?.phase === "saving" || s.add?.phase === "saving" || s.reset?.phase === "working" || s.remove?.phase === "working" || !!s.read?.working;
  }

  /** The first list of this window: the skills already in the person's folder are theirs. True when the list has to be read again. */
  async takeFolder(list: readonly SkillInfo[]): Promise<boolean> {
    // A list that could not be read says nothing about the folder.
    if (this.tookFolder || !list.some((k) => k.hash)) return false;
    this.tookFolder = true;
    return takeFolderAsRead(this.host.platform, list).catch(() => false);
  }

  /** Show what a skill says. It is only shown: nothing is allowed or run by reading it. */
  async open(id: string): Promise<void> {
    const skill = this.find(id);
    if (!this.sheet().open || this.busy() || !skill || !this.host.platform.peekSkill) return;
    const seq = ++this.seq;
    this.patch({ read: { id, name: skill.name }, edit: undefined, reset: undefined, remove: undefined, add: undefined, error: undefined, notice: undefined });
    const body = await this.host.platform.peekSkill(id, this.host.context()).catch(() => undefined);
    if (this.host.isDisposed() || seq !== this.seq || this.sheet().read?.id !== id) return;
    if (!body) return this.patch({ read: undefined, error: `Could not open /${skill.name} to read it.` });
    this.patch({ read: { id, name: body.name, skill: body, orders: scanText(`${body.description}\n${body.body}`).flagged } });
  }

  close(): void {
    if (this.sheet().read?.working) return;
    this.seq++;
    this.patch({ read: undefined });
  }

  /** "Use this skill": the words on screen, and only those. If the skill changed while they were being read, it waits again. */
  async allow(): Promise<void> {
    const read = this.sheet().read;
    if (!read?.skill || read.working) return;
    this.patch({ read: { ...read, working: true }, error: undefined });
    await this.decide(() => allowSkill(this.host.platform, read.skill as SkillInfo), `/${read.name} is ready. Type / in a chat to use it, or try it here.`);
  }

  async setOff(id: string, off: boolean): Promise<void> {
    const skill = this.find(id);
    if (!skill || this.busy()) return;
    await this.decide(() => setSkillOff(this.host.platform, id, off), off ? `/${skill.name} is off. The Agent won't use it.` : `/${skill.name} is on.`);
  }

  private async decide(write: () => Promise<void>, notice: string): Promise<void> {
    this.seq++;
    try {
      await write();
      await this.host.loadSkills().catch(() => undefined);
      if (this.host.isDisposed() || !this.sheet().open) return;
      this.patch({ read: undefined, edit: undefined, error: undefined, notice, removed: undefined });
    } catch {
      if (this.host.isDisposed() || !this.sheet().open) return;
      const { working: _w, ...read } = this.sheet().read ?? { id: "", name: "" };
      this.patch({ read: read.id ? read : undefined, error: "That could not be kept. Try again." });
    }
  }

  /** The first press of Remove: ask. */
  askRemove(name: string): void {
    if (!this.sheet().open || this.busy() || !this.sheet().canEdit || !this.host.platform.removeSkill || !this.find(`profile:${name}`)) return;
    this.seq++;
    this.patch({ remove: { name, phase: "confirm" }, edit: undefined, reset: undefined, read: undefined, error: undefined, notice: undefined });
  }

  cancelRemove(): void {
    if (this.sheet().remove?.phase === "confirm") this.patch({ remove: undefined });
  }

  async confirmRemove(): Promise<void> {
    const remove = this.sheet().remove;
    if (remove?.phase !== "confirm" || !this.host.platform.removeSkill) return;
    this.patch({ remove: { ...remove, phase: "working" } });
    try {
      const was = await this.host.platform.removeSkill(remove.name);
      await this.host.loadSkills().catch(() => undefined);
      if (this.host.isDisposed() || !this.sheet().open) return;
      this.patch({ remove: undefined, notice: `Removed /${remove.name}.`, removed: was });
    } catch (e) {
      if (this.host.isDisposed() || !this.sheet().open) return;
      await this.host.loadSkills().catch(() => undefined);
      this.patch({ remove: undefined, error: saveRefusal(e)?.message ?? `Could not remove /${remove.name}.` });
    }
  }

  /** Undo of a Remove: the same words, saved again. */
  async undoRemove(): Promise<void> {
    const was = this.sheet().removed;
    if (!was || this.busy() || !this.host.platform.saveSkill) return;
    this.patch({ removed: undefined });
    try {
      await this.host.platform.saveSkill(was);
      await this.host.loadSkills().catch(() => undefined);
      if (!this.host.isDisposed() && this.sheet().open) this.patch({ notice: `/${was.name} is back.` });
    } catch (e) {
      if (!this.host.isDisposed() && this.sheet().open) this.patch({ removed: was, error: saveRefusal(e)?.message ?? `Could not bring /${was.name} back.` });
    }
  }

  /** Whether the host platform supports the shell-mediated Team Skill -> Personal copy dialog. */
  canCopyToPersonal(): boolean {
    return typeof this.host.platform.copySkillToPersonal === "function";
  }

  /** Ask the Mini shell to open its explicit review dialog to save a personal copy of a team skill. */
  async copyToPersonal(skill: SkillInfo, loaded?: SkillBody): Promise<void> {
    if (!skill.source.startsWith("team:") || !this.host.platform.copySkillToPersonal) return;
    if (this.busy()) return;
    let body = loaded;
    if (!body) {
      if (!this.host.platform.peekSkill) {
        this.patch({ error: `Could not open /${skill.name} to copy it.` });
        return;
      }
      body = await this.host.platform.peekSkill(skill.id, this.host.context()).catch(() => undefined);
    }
    if (this.host.isDisposed()) return;
    if (!body) {
      this.patch({ error: `Could not open /${skill.name} to copy it.` });
      return;
    }
    this.host.platform.copySkillToPersonal({
      name: body.name,
      description: body.description || skill.description,
      body: body.body,
      from: sourceLabel(skill.source, skill.scope),
    });
  }
}
