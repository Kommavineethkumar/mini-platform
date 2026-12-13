// What it can touch (Labs, core setting `labs.touch`), round one hundred and forty-eight: the Agent's own views. The shell
// tells an app's open views when the person's own press on the map takes an area away or puts it back (`command
// access.changed`, fired by the SDK as `mini.on("access")`; the shell sends it only with that switch on, to every window).
// The Reader, Moldable and the other apps stop asking and show; the Agent heard the word and went on.
//
// The Agent's views read the workspace folder through the host (`host.fs`, read only) in one place: the repository's
// `.mini/worktree.json`, for the "New worktree thread" dialog (Labs: Worktree setup file), for moving a chat to a worktree,
// and to check the approved setup script once the new folder is made. Taken back, each of these asked again and the dialog
// said the file "could not be read". The views' other file reads go through other apps' actions (Files, the Editor), which
// are not this area. A run's own tool calls are not followed here: what they meet is the run's business.
//
// This module is what the Agent's views make of the word, pure so it is tested without a host. It only follows what the
// person did on the map (or what the host's refusal says): it never asks for access, never grants it, never changes a grant
// and stores nothing. The one thing it offers is a way to the Agent's page in the Library.

/** The Agent's reach into the workspace folder (manifest: read only, rooted at the workspace). */
export const FOLDER_CAP = "host.fs";

export interface AccessWord { lost: readonly string[]; back: readonly string[] }

/** True when `change` takes the folder away (and does not give it back in the same word). */
export const folderLost = (change: AccessWord): boolean =>
  change.lost.includes(FOLDER_CAP) && !change.back.includes(FOLDER_CAP);

/** True when `change` gives the folder back (and does not take it away in the same word). */
export const folderBack = (change: AccessWord): boolean =>
  change.back.includes(FOLDER_CAP) && !change.lost.includes(FOLDER_CAP);

/**
 * True when the host refused a call because the grant is gone. `capability_not_declared` is left out: that is an older copy of
 * the app, which only an update fixes.
 */
export const refusedAccess = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "capability_not_granted";

/** The one line a view shows in place of the folder's content while it is taken. */
export const TAKEN_LINE = "Mini no longer has access to Files for the Agent. Put it back in Library.";

/** Where "Open in Library" goes: the Agent's own page in the Library, at what it can reach. It only opens the page. */
export function libraryTarget(now = Date.now()) {
  // `n` makes each press a new opening, so pressing again after closing the page opens it again.
  return { app: "core", view: "library", params: { appId: "dev.mini.agent", section: "granted", n: now } };
}

/**
 * What a listener is told. `moved` (round one hundred and fifty-one): the workspace in view changed, so whatever a view read of
 * the folder belongs to another repository and is dropped, and the folder is looked at once for the new one.
 */
export interface FolderWord { moved: boolean }

/**
 * Whether the Agent's views may ask the host for the folder. Held only in memory, for the workspace the word was heard in: a
 * word heard in one workspace does not carry over to another, and holds again on coming back. A word about another area is
 * ignored. Listeners hear a change in what `taken()` would say, and (`moved`) a change of the workspace in view.
 */
export class FolderWatch {
  private heldIn: string | null | undefined;
  /** The workspace listeners last knew of; a change of it is told once (`moved`). */
  private at: string | null;
  /** How many times another workspace came into view: one for each `moved` told, so a change and change back counts twice. */
  private turned = 0;
  private readonly listeners = new Set<(word: FolderWord) => void>();

  constructor(private readonly workspace: () => string | undefined) {
    this.at = workspace() ?? null;
  }

  /** The shell's word (`mini.on("access")`). */
  access(change: AccessWord): void {
    const was = this.taken();
    if (folderLost(change)) this.heldIn = this.workspace() ?? null;
    else if (folderBack(change)) this.heldIn = undefined;
    else return;
    if (this.taken() !== was) this.tell({ moved: false });
  }

  /**
   * The shell's word that the context changed (`mini.on("context")`). Told once for each new workspace in view, whether or not
   * the folder is taken there; another context word that leaves the workspace as it was says nothing.
   */
  moved(): void {
    const now = this.workspace() ?? null;
    if (now === this.at) return;
    this.at = now;
    this.turned++;
    this.tell({ moved: true });
  }

  /**
   * How many workspaces came into view since this watch began, each one told as `moved` (round one hundred and sixty). A
   * read noted at one count and finished at another belongs to a workspace that was left, even when the one in view now is
   * the same again, and every listener heard each step of it.
   */
  turns(): number {
    return this.turned;
  }

  /** True while the folder is taken in the workspace in view: ask the host nothing for it. */
  taken(): boolean {
    return this.heldIn !== undefined && this.heldIn === (this.workspace() ?? null);
  }

  /** Hear when `taken()` changes or the workspace in view changes. Returns a way to stop listening. */
  watch(fn: (word: FolderWord) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private tell(word: FolderWord): void {
    for (const fn of [...this.listeners]) {
      try { fn(word); } catch { /* one listener's failure does not stop the others */ }
    }
  }
}
