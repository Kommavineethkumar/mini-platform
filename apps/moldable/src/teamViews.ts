// The views the team of this Moldable shares, over one room of the app's own, apart from its shared pages. A view goes there only when
// its owner presses Share, and comes out as text: adding one to the person's own views is what makes it something that can run.
import type { CollabRoom, CollabStatus, MiniCollab } from "@mini/sdk";
import { entryOf, MINE_MOST, viewKey, viewProblem, viewsOf, type TeamView, type ViewEntry } from "./core/teamViews";
import { ENTRY_MOST, entryBytes, looksAfter } from "./core/teamPages";

export const VIEWS_ROOM = "shared-views";

/** Why the team did not take a change, for the screen. */
function said(e: unknown): Error {
  const code = String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
  if (code === "collab_forbidden") return new Error("Your access is view only: you can add shared views, but not share or change them.");
  if (code === "collab_too_large") return new Error("There is no more room for shared views here. Stop sharing one that nobody needs.");
  return new Error("Nothing was changed for the team. Check your connection, then try again.");
}

/** The shared views of the team this app is open in. Rejects when the room cannot be opened. */
export async function openTeamViews(collab: Pick<MiniCollab, "room">): Promise<TeamViews> {
  return new TeamViews(await collab.room<ViewEntry, never>(VIEWS_ROOM, { scope: "team", presenceMs: 0, validate: viewProblem, maxEntryBytes: ENTRY_MOST, notifySetConfirmation: true }));
}

export class TeamViews {
  views: TeamView[] = [];
  /** A share or an update made while away that the team refused later. */
  problem = "";
  private listeners = new Set<() => void>();
  private offs: (() => void)[];

  constructor(private room: CollabRoom<ViewEntry, never>) {
    this.offs = (["change", "status", "access", "replaced", "unsent"] as const).map((t) => room.subscribe(t, () => this.read()));
    this.read();
  }

  get status(): CollabStatus { return this.room.status; }
  get canWrite(): boolean { return !this.room.readOnly && this.room.status !== "closed" && this.room.status !== "access-removed"; }
  /** May take what anyone shared off the list: who looks after the team, for when its owner has left. */
  get manages(): boolean { return this.canWrite && looksAfter(this.room.scope.role); }
  private get me(): string | undefined { return this.room.scope.self?.id; }
  find(key: string | undefined): TeamView | undefined { return key === undefined ? undefined : this.views.find((v) => v.key === key); }
  /** The team's version of a view of this person's. */
  ofMine(shareId: string | undefined): TeamView | undefined { return shareId && this.me ? this.find(viewKey(this.me, shareId)) : undefined; }

  onChange(f: () => void): () => void { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  dismiss(): void { this.problem = ""; this.tell(); }

  /** Shares a view, or puts this version in the place of the one shared before. Rejects with words for the screen. Answers its key. */
  async share(shareId: string, view: Pick<ViewEntry, "title" | "about" | "source">): Promise<string> {
    if (!this.me || !this.canWrite) throw said({ collabCode: "collab_forbidden" });
    const key = viewKey(this.me, shareId), value = entryOf(view, this.room.scope.self?.name ?? "");
    if (!this.find(key) && this.views.filter((v) => v.mine).length >= MINE_MOST) throw new Error(`You share ${MINE_MOST} views, the most one person can. Stop sharing one first.`);
    if (entryBytes(value) > ENTRY_MOST) throw new Error("This view is too long to share. Make its script shorter.");
    try { await this.room.update(key, value); } catch (e) { throw said(e); }
    return key;
  }

  /** Takes a view off the list: one's own, or anyone's for who looks after the team. Copies people added are theirs. */
  async stop(key: string): Promise<void> {
    try { await this.room.remove(key); } catch (e) { throw said(e); }
  }

  close(): void { for (const off of this.offs) off(); this.listeners.clear(); this.room.close(); }

  private read(): void {
    const refused = this.room.unsent();
    if (refused.length) {
      const last = refused.at(-1), title = last?.op === "set" && !viewProblem(last.id, last.value) ? `“${entryOf(last.value as ViewEntry, "").title}”` : "A change";
      this.problem = `${title} did not reach the team: it was refused once you were back online. Your own view is as you left it.`;
      void this.room.discardUnsent(refused);
    }
    this.views = this.room.status === "access-removed" ? [] : viewsOf(this.room.entries(), this.me);
    this.tell();
  }
  private tell(): void { for (const f of [...this.listeners]) f(); }
}
