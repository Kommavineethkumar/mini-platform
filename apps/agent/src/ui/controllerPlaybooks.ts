// Project playbooks in the Agent view (Prompt 42): who the person is in the project, capturing a finished run's method,
// publishing it, listing and loading revisions, preparing a run under the runner's own access, and reviewing a run
// against its pinned and latest revisions. The storage and rules live in `core/playbooks.ts`; starting the run itself
// is the controller's (`Controller.startPlaybook`), since it opens a new chat with its own session.
import type { Mini } from "@mini/sdk";
import type { CollabRole, CollabScope } from "@mini/types";
import {
  capturePlaybook,
  listPlaybooks,
  loadPlaybook,
  preparePlaybookRun,
  publishPlaybook,
  PUBLISH_ROLES,
  reviewPlaybookRun,
  type CaptureOptions,
  type PlaybookDraft,
  type PlaybookIndex,
  type PlaybookInputValue,
  type PlaybookReview,
  type PlaybookRevision,
  type PreparePlaybookResult,
} from "../core/playbooks";
import type { AgentStore } from "../core/store";
import type { ActionInfo, KvStore, Mode, Run } from "../core/types";

export interface PlaybookHost {
  readonly mini: Mini;
  readonly store: AgentStore;
  /** The project's shared store (playbooks are kept there, one copy for the whole project). */
  readonly kv: KvStore;
  /** The runner's tool catalog as it is now. */
  catalog(): readonly ActionInfo[];
  /** The mode the person has chosen for new runs. */
  mode(): Mode;
}

/** Who the person is for playbooks: the project they are in, their role there, and the id their work is kept under. */
export interface PlaybookWho {
  /** Absent outside a project: playbooks belong to a project. */
  projectId?: string;
  projectName?: string;
  role: CollabRole;
  id: string;
}

export class PlaybookActions {
  constructor(private readonly h: PlaybookHost) {}

  /**
   * The person's project, role and id. The host's collaboration scope when it has one (a team project); the Agent's own
   * context otherwise, where the person is alone and so the owner. A scope that cannot be read fails closed to `viewer`.
   */
  who(): PlaybookWho {
    const ctx = this.h.mini.context;
    const collab = (this.h.mini as Partial<Mini>).collab;
    let scope: CollabScope | undefined;
    let unreadable = false;
    if (collab) {
      try { scope = collab.scope(); } catch { unreadable = true; }
    }
    const projectId = scope?.projectId ?? ctx?.project;
    return {
      ...(projectId ? { projectId } : {}),
      ...(scope?.label.project ? { projectName: scope.label.project } : {}),
      role: unreadable ? "viewer" : scope?.role ?? "owner",
      id: scope?.self?.id ?? "me",
    };
  }

  canPublish(who = this.who()): boolean {
    return !!who.projectId && PUBLISH_ROLES.has(who.role);
  }

  async list(): Promise<PlaybookIndex[]> {
    const { projectId } = this.who();
    return projectId ? listPlaybooks(this.h.kv, projectId) : [];
  }

  async load(id: string, revision?: number): Promise<PlaybookRevision> {
    return loadPlaybook(this.h.kv, this.need(), id, revision);
  }

  /** A finished run, for the capture form (its plan steps are what review points attach to). */
  async run(runId: string): Promise<Run> {
    const run = await this.h.store.getRun(runId);
    if (!run) throw new Error("That run is no longer stored.");
    return run;
  }

  /**
   * A finished run's method as a draft, with the inputs and review points the author chose; throws `PlaybookError`
   * with a plain reason when it cannot be one (unfinished run, unapproved plan, a credential in the text, ...).
   */
  async capture(runId: string, o: Omit<CaptureOptions, "author" | "catalog">): Promise<PlaybookDraft> {
    return capturePlaybook(await this.run(runId), { ...o, author: this.who().id, catalog: this.h.catalog() });
  }

  async publish(draft: PlaybookDraft, o: { id?: string; note?: string } = {}): Promise<PlaybookRevision> {
    const who = this.who();
    return publishPlaybook(this.h.kv, draft, {
      projectId: this.need(who), role: who.role,
      ...(o.id ? { id: o.id } : {}), ...(o.note?.trim() ? { note: o.note.trim() } : {}),
    });
  }

  /** Check a revision against the runner's own access and inputs. Nothing is started. */
  prepare(rev: PlaybookRevision, inputs: Record<string, PlaybookInputValue | undefined>): PreparePlaybookResult {
    const who = this.who();
    return preparePlaybookRun(rev, { id: who.id, role: who.role, mode: this.h.mode(), catalog: this.h.catalog() }, inputs);
  }

  /** How a playbook run went against its pinned revision, and what changed if a newer one is out. */
  async review(run: Run): Promise<PlaybookReview | undefined> {
    const ref = run.playbook;
    if (!ref) return undefined;
    const pinned = await loadPlaybook(this.h.kv, ref.projectId, ref.id, ref.revision);
    const latest = await loadPlaybook(this.h.kv, ref.projectId, ref.id).catch(() => undefined);
    return reviewPlaybookRun(run, pinned, latest);
  }

  private need(who = this.who()): string {
    if (!who.projectId) throw new Error("Playbooks belong to a project. Open the Agent in a project to use them.");
    return who.projectId;
  }
}
