// A new terminal of a project gets the project's variables, as one started from Mini's sidebar does (Labs: `labs.projectdesk`;
// docs/design/projects.md, "In Terminal"). Terminal hears only that there are some. It waits for the new shell's first prompt, asks the
// shell to type the line that sets them, and holds the person's keys until it is there (firstLine.ts). When the prompt does not come in
// time, or the person will not wait, the keys go and the variables are left out, which is said once for each project.
import { askDeskVars, onDeskVars, type DeskProject } from "@mini/kit/src/projectDesk";
import { mini } from "@mini/sdk";
import type { LiveSession } from "../live";
import { FirstLine } from "./firstLine";

/** How long a new shell gets to show its prompt, how long keys wait for it at most, and how often it is looked at. */
export const PROMPT_MS = 10_000, KEYS_MS = 3000, LOOK_MS = 100;
/** How long the shell gets to type the line. It says at once when it won't. */
export const ANSWER_MS = 10_000;

export interface VarsDeps {
  live(id: string): LiveSession | undefined;
  /** The project this session's tab carries now, while it is there. */
  project(id: string): DeskProject | null;
  /** Say which project each session is of, now: the shell sets variables only in one it was told is of that project. */
  say(): void;
}

const pause = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

export class ProjectVars {
  private readonly told = new Set<string>();
  /** Projects whose terminals never showed a prompt that can be told: keys wait for nothing there. */
  private readonly mute = new Set<string>();
  private readonly going = new Map<string, Promise<void>>();
  constructor(private readonly d: VarsDeps) {}

  /** Before the new pane is connected: its keys wait. False: this terminal gets no variables. */
  hold(s: LiveSession, project: DeskProject | null): boolean {
    if (!project?.vars || this.mute.has(project.id)) return false;
    s.first = new FirstLine();
    return true;
  }
  /** The pane is connected and in its tab. */
  give(id: string): void {
    const work = this.set(id).finally(() => { this.d.live(id)?.letGo(); this.going.delete(id); });
    this.going.set(id, work);
  }
  /** Once the line is there, or is left out: for what else goes to that first prompt. */
  settled(id: string): Promise<void> { return this.going.get(id) ?? Promise.resolve(); }

  private async set(id: string): Promise<void> {
    const project = this.d.project(id);
    // It lost its place while it started, or the shell takes the variables back (someone else may be looking).
    if (!project?.vars) return;
    const ready = await this.prompt(id);
    if (ready === "gone") return;
    if (ready === "never") this.mute.add(project.id);
    if (ready !== "yes" || this.d.project(id)?.id !== project.id || !(await this.ask(id, project.id))) this.leftOut(project);
  }

  private async prompt(id: string): Promise<"yes" | "no" | "never" | "gone"> {
    const until = Date.now() + PROMPT_MS;
    for (let seen = 0; Date.now() < until;) {
      await pause(LOOK_MS);
      const s = this.d.live(id), first = s?.first;
      if (!s || !first || s.ended || s.holding) return "gone";
      if (first.stop) return "no";
      // The mark comes just before the prompt is drawn, so it is looked at twice.
      seen = s.atFirstPrompt ? seen + 1 : 0;
      if (seen > 1) return "yes";
      if (first.since !== null && Date.now() - first.since > KEYS_MS) return "no";
    }
    return "never";
  }

  private ask(id: string, project: string): Promise<boolean> {
    return new Promise((resolve) => {
      const end = (set: boolean) => { clearTimeout(late); off(); resolve(set); };
      const late = setTimeout(() => end(false), ANSWER_MS);
      const off = onDeskVars((a) => { if (a.session === id) end(a.set); });
      this.d.say();
      askDeskVars(id, project);
    });
  }

  private leftOut(p: DeskProject): void {
    if (this.told.has(p.id)) return;
    this.told.add(p.id);
    mini.ui.toast(`The variables of ${p.name || "the project"} are not set in the new terminal. “New terminal” in Mini's sidebar starts one with them.`);
  }
}
