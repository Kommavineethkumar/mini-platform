// Past commands across the projects of a workspace (Labs; ran.ts holds the rules): where each ran is noted and kept, and one can be opened
// where it ran. App.tsx tells it what the history kept. While the shell has not said that projects keep their terminals, nothing is noted,
// read or written here, and what was stored stays as it is.
import type { DeskProject } from "@mini/kit";
import { tidyPath } from "@mini/kit/src/nativePath";
import { mini } from "@mini/sdk";
import { putBack } from "../endedRun";
import type { CommandHistory } from "../history";
import type { Tab } from "../layout";
import type { LiveSession } from "../live";
import { sayNoFolder } from "../openTerminal";
import type { Desk } from "./model";
import { type PastGroup, RAN_KEY, RanLog, type Ran, groupPast } from "./ran";

export interface PastDeps {
  desk: Desk;
  history: CommandHistory;
  /** The person lets Terminal keep past commands (`persistHistory`). */
  persist(): boolean;
  tab(id: string): Tab | undefined;
  /** The folder a session's shell is in now. */
  folder(id: string): string;
}

/** What the history picker shows beside the lines. */
export interface PastView {
  /** The project the person is in, "" outside projects. */
  here: string;
  groups(lines: readonly string[]): PastGroup[];
  /** The project to name on a row: none for one of the project the person is in, or one that is gone. */
  project(ran: Ran | undefined): DeskProject | null;
  /** It ran in another folder than the one the terminal in front is in, or in another project than the person is in. */
  away(ran: Ran | undefined): boolean;
}

export class Past {
  readonly log: RanLog;
  private lines = false;
  private read: "no" | "asked" | "yes" = "no";
  private waits = false;
  constructor(private readonly d: PastDeps) { this.log = new RanLog(d.history); }

  /** A line the history kept from the keys. Its folder is known at the shell's own prompt only: inside ssh it ran on another computer. */
  typed(line: string, id: string, atPrompt: boolean): void { this.note(line, id, { folder: atPrompt ? this.d.folder(id) : "" }); }
  /** One the shell says it finished (`pty.command`), with the folder it began in and its exit code. */
  finished(id: string, e: Readonly<Record<string, unknown>>): void {
    if (typeof e.command === "string") this.note(e.command, id, { folder: typeof e.cwd === "string" ? tidyPath(e.cwd) : "", exit: typeof e.exitCode === "number" ? e.exitCode : null });
  }
  private note(line: string, id: string, at: { folder: string; exit?: number | null }): void {
    const { desk } = this.d, tab = desk.word && this.d.tab(id), project = tab && desk.home(tab)?.id;
    if (desk.word) this.log.note(line, { ...at, ...(project ? { project } : {}), at: Date.now() });
  }

  /** The history has read its stored lines, or keeps none. */
  linesRead(): void { this.lines = true; this.heard(); }
  /** The shell said something about projects. The first time, once the lines are there, what was stored beside them is read. */
  heard(): void {
    if (!this.lines || !this.d.desk.word || this.read !== "no") return;
    // An older version that was told to keep no commands does not know of this key.
    if (!this.d.persist()) { this.read = "yes"; this.drop(); return; }
    this.read = "asked";
    void mini.kv.get<unknown>(RAN_KEY).catch(() => undefined).then((stored) => {
      if (this.d.persist()) this.log.restore(stored);
      this.read = "yes";
      if (this.waits) this.save();
    });
  }
  /** With the lines, whenever those are stored. */
  save(): void {
    if (!this.d.desk.word || !this.d.persist()) return;
    this.waits = this.read !== "yes";
    if (!this.waits) void mini.kv.set(RAN_KEY, this.log.toJSON()).catch(() => {});
  }
  /** The person turned keeping past commands off: what stands beside them goes too, with the Labs switch off as well. */
  drop(): void { void mini.kv.delete(RAN_KEY).catch(() => {}); }

  /** Null while there are no projects to tell apart: the picker is then the plain list. `id` is the terminal in front. */
  view(id: string | null): PastView | null {
    const { desk } = this.d, { here } = desk;
    if (!desk.word) return null;
    return {
      here: here?.id ?? "",
      groups: (lines) => groupPast(lines, (l) => this.log.of(l), here),
      project: (ran) => { const p = desk.known(ran?.project); return p?.id === here?.id ? null : p; },
      away: (ran) => !!ran?.folder && !!id && (ran.folder !== tidyPath(this.d.folder(id)) || (!!here && (desk.known(ran.project)?.id ?? here.id) !== here.id)),
    };
  }
}

/**
 * A new tab where the command ran, with it at the prompt and never run. It is of the project it ran in, and Mini goes there with it; one that
 * ran in no project, or in one that is gone, opens where the person is. False when no tab opened; a folder that is gone is said.
 */
export async function openWhereItRan(command: string, ran: Ran, d: {
  desk: Desk;
  start(o: { cwd?: string; project?: DeskProject; failed(e: unknown): boolean }): Promise<string | null>;
  live(id: string): LiveSession | undefined;
  /** Bring that session's tab in front, wherever it shows. */
  show(id: string): void;
}): Promise<boolean> {
  const id = await d.start({ cwd: ran.folder, project: d.desk.known(ran.project) ?? undefined, failed: (e) => sayNoFolder(ran.folder, e) });
  if (!id) return false;
  d.show(id);
  void putBack(() => d.live(id), command);
  return true;
}
