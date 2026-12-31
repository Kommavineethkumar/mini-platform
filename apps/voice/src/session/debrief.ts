// The debrief session: an explicit, visible recording → text → editable draft → exact preview → share to one named project, or to
// the team workspace Voice is open in, where everyone reads it under Handoffs.
//
// This is deliberately not the voice controller. It never listens on its own, never hands text to the Agent, never writes the
// history (`voice.recent`) and never sends audio anywhere: the only transcriber it accepts is one the host says runs on this device.
// Everything it holds (clip, transcript, draft) is in memory, private to this view, and gone on cancel, publish or dispose. The view keeps
// the words of an unfinished one on this device (core/unfinished.ts) and gives them back with `restore`; the clip is never kept. What was
// shared with a workspace is the team's from then on, and lives in its room (handoffTeam.ts).
import { DEBRIEF_TAKEN, HELD_LINE, MIC_CAP, nextTaken, type AccessWord, type MicTaken } from "../accessTaken";
import { explainMic } from "../core/errors";
import {
  addLine, buildDraft, buildPreview, debriefMarkdown, draftAgain, editLine, moveLine, renameTerm, setExcerptRemoved, setKeepTranscript, setProject, setTaskAssignee, setTaskFor, setTitle,
  type Draft, type LineGroup, type Member, type Preview, type PreviewItem, type Project,
} from "../core/debrief";
import { dueIn, type KeepApps } from "../core/debriefKeep";
import type { HandoffContent } from "../core/teamHandoff";
import type { Clip, Recording } from "../platform/recorder";
import type { HandoffTeam } from "./handoffTeam";

/** A debrief recording stops by itself after this long: it is meant for a short spoken handoff, not a meeting. */
export const MAX_DEBRIEF_MS = 5 * 60_000;

export type DebriefPhase =
  | "idle" | "capturing" | "transcribing" | "transcribe_failed" | "draft" | "previewing" | "publishing" | "publish_failed" | "published" | "cancelled" | "failed";

export interface DebriefError { kind: "mic" | "taken" | "unsupported" | "transcribe" | "empty" | "publish" | "stale" | "blocked"; message: string }

export interface DebriefState {
  phase: DebriefPhase;
  error: DebriefError | null;
  /** Set only while capturing, so the view can show "Recording" and a running time the whole way. */
  recordingSince: number | null;
  draft: Draft | null;
  projectPending: boolean;
  preview: Preview | null;
  /** How many of the preview's items the project already has (a retry only sends the rest). */
  sent: number;
  /** Mini asked the person before the next item goes, and waits for their answer in Requests. */
  waits?: boolean;
  /** What a finished share reached, kept after the draft is gone. */
  published: { project: string; items: number; /** It went to the workspace: its key among the handoffs there, which know whether it still waits. */ handoff?: string } | null;
  /** The draft was just thrown away and is still here for Undo, until something else is started or this page is left. */
  canUndo?: boolean;
  /** Whether this device can turn a recording into text without sending it anywhere. */
  canTranscribeHere: boolean;
  /** Set while the person has taken the microphone away on Mini's map (accessTaken.ts); cleared when it comes back. */
  taken: MicTaken | null;
}

/** Everything the session needs from outside. The browser one is in platform/host.ts; tests pass fakes. */
export interface DebriefPlatform {
  now(): number;
  newId(): string;
  after(ms: number, fn: () => void): () => void;
  canRecord(): boolean;
  /** Opens the microphone. Rejects like getUserMedia does (NotAllowedError, NotFoundError …). */
  startRecording(): Promise<Recording>;
  /** Turns a clip into text on this device. Absent when the host has no on-device transcriber: the person types or pastes instead. */
  transcribeLocally?(clip: Clip): Promise<string>;
  projects(): Promise<Project[]>;
  members(projectId: string): Promise<Member[]>;
  /** Creates one item in the project (a Teamboard task). Resolves to the new id. */
  createItem(projectId: string, item: PreviewItem, /** Mini asks the person first, and waits for their answer. */ onWait?: () => void): Promise<{ id: string }>;
  /** Notes and the person's own board, for "Keep a note and the tasks", or null when one of them is not here. */
  keepApps?(): Promise<KeepApps | null>;
}

/** The workspace a draft can be shared with: the part of HandoffTeam this session needs. */
export type ShareTeam = Pick<HandoffTeam, "key" | "name" | "share">;

export function explainTranscribeLocal(e: unknown): DebriefError {
  const m = (e as { message?: string })?.message;
  return { kind: "transcribe", message: `Could not turn the recording into text${m ? `: ${m}` : "."} Your recording is still here: try again, or type what you said instead.` };
}

export function explainPublish(e: unknown): DebriefError {
  const code = (e as { code?: string })?.code;
  const m = (e as { message?: string })?.message ?? "";
  const why =
    code === "request_denied" ? "That was not allowed." :
    code === "request_expired" ? "The request was not answered in time." :
    // Mini's own words for it name the action by its id.
    code === "denied_by_rule" ? "A rule in Mini does not let Voice add tasks." :
    code === "forbidden" ? "You can't add to that project." :
    code === "network_error" ? "Can't reach the portal right now." :
    code === "timeout" ? "The portal took too long." :
    m || "Something went wrong. Try again.";
  return { kind: "publish", message: `${why} Nothing is lost: your draft is still here. Try sharing again.` };
}

const initial = (canTranscribeHere: boolean, taken: MicTaken | null = null): DebriefState => ({ phase: "idle", error: null, recordingSince: null, draft: null, projectPending: false, preview: null, sent: 0, published: null, canTranscribeHere, taken });

/** The day on the person's own calendar, as they write it ("24 December 2026"): the UTC one is still yesterday for hours after midnight in India. */
export const localDay = (at: number, locale?: string): string => new Date(at).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });

export const teamProject = (t: Pick<ShareTeam, "key" | "name">): Project => ({ id: t.key, name: t.name, team: true });

export class DebriefSession {
  private s: DebriefState;
  private listeners = new Set<() => void>();
  private rec: Recording | null = null;
  private clip: Clip | null = null;
  private stopTimer: (() => void) | null = null;
  private ledger = new Map<string, string>();
  private ids = 0;
  private token = 0;
  private projectChoice = 0;
  private opening = false;
  /** When the recording that is held began. */
  private heardAt = 0;
  private team: ShareTeam | null = null;
  private thrown: Draft | null = null;

  constructor(private p: DebriefPlatform) { this.s = initial(!!p.transcribeLocally); }

  get state(): DebriefState { return this.s; }
  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private set(patch: Partial<DebriefState>) { this.s = { ...this.s, ...patch }; for (const l of [...this.listeners]) l(); }
  private nextId = () => `u${++this.ids}`;

  /** Whether a recording or a transcription is in flight (the view keeps its "recording" banner on for exactly this). */
  get busy() { return this.s.phase === "capturing" || this.s.phase === "transcribing"; }

  private drop() {
    this.thrown = null;
    this.stopTimer?.(); this.stopTimer = null;
    try { this.rec?.cancel(); } catch { /* already stopped */ }
    this.rec = null;
    this.clip = null;
  }

  // ---------------------------------------------------------------- capture

  /** The only way a recording starts: the person pressed Record. */
  async start(): Promise<void> {
    if (this.opening || !["idle", "cancelled", "failed", "published"].includes(this.s.phase)) return;
    this.ledger.clear();
    this.thrown = null;
    const mine = ++this.token;
    const taken = this.s.taken;
    this.set({ ...initial(this.s.canTranscribeHere, taken), phase: "idle" });
    if (!this.p.canRecord()) { this.set({ phase: "failed", error: { kind: "unsupported", message: "This view can't record audio here. Type or paste what you want to hand off instead." } }); return; }
    let rec: Recording;
    this.opening = true;
    try { rec = await this.p.startRecording(); } catch (e) {
      this.opening = false;
      if (mine !== this.token) return;
      // Still taken: the banner already says why, so the press only adds that nothing was recorded.
      if (this.s.taken) this.set({ phase: "failed", taken: { ...this.s.taken, held: true }, error: { kind: "taken", message: HELD_LINE } });
      else this.set({ phase: "failed", error: { kind: "mic", message: explainMic(e).message } });
      return;
    }
    this.opening = false;
    if (mine !== this.token) { rec.cancel(); return; } // cancelled while the microphone was opening
    this.rec = rec;
    // The microphone opened, so it was allowed again some way the map did not announce: the banner goes.
    this.heardAt = this.p.now();
    this.set({ phase: "capturing", recordingSince: this.heardAt, taken: null });
    this.stopTimer = this.p.after(MAX_DEBRIEF_MS, () => { void this.stop(); });
  }

  /** Stop recording and turn it into a draft. */
  async stop(): Promise<void> {
    if (this.s.phase !== "capturing" || !this.rec) return;
    const rec = this.rec;
    this.stopTimer?.(); this.stopTimer = null;
    this.rec = null;
    const mine = this.token;
    this.set({ phase: "transcribing", recordingSince: null });
    try { this.clip = await rec.stop(); } catch (e) {
      if (mine === this.token) this.set({ phase: "failed", error: { kind: "mic", message: explainMic(e).message } });
      return;
    }
    await this.transcribe(mine);
  }

  /**
   * What it can touch (Labs): the person took Voice's microphone away on Mini's map. A recording that was running (or the
   * microphone still opening) is thrown away, never transcribed: its tracks stop and the shell has already dropped the audio.
   * What the person typed and a draft already made are left alone, and nothing else stops. The view shows one banner.
   */
  micTaken(): void {
    if (this.s.phase !== "capturing" && !this.opening) {
      if (!this.s.taken) this.set({ taken: { stopped: false } });
      return;
    }
    ++this.token; // a microphone still opening is let go as soon as it answers
    this.opening = false;
    this.drop();
    this.set({ phase: "failed", recordingSince: null, taken: { stopped: true }, error: { kind: "taken", message: DEBRIEF_TAKEN } });
  }

  /** The microphone was put back: the banner goes and Record works again. Nothing starts until the person presses it. */
  micBack(): void {
    if (!this.s.taken) return;
    const said = this.s.error?.kind === "taken";
    this.set({ taken: null, ...(said ? { error: null, ...(this.s.phase === "failed" ? { phase: "idle" as const } : {}) } : {}) });
  }

  /** The shell's access word (`mini.on("access")`): only the microphone is followed. */
  access(change: AccessWord): void {
    const was = this.s.taken ? [MIC_CAP] : [];
    const now = nextTaken(was, change);
    if (now.includes(MIC_CAP)) { if (change.lost.includes(MIC_CAP)) this.micTaken(); }
    else if (was.length) this.micBack();
  }

  /** Try the transcription again with the recording we still hold. */
  async retryTranscription(): Promise<void> {
    if (this.s.phase !== "transcribe_failed" || !this.clip) return;
    this.set({ phase: "transcribing", error: null });
    await this.transcribe(this.token);
  }

  private async transcribe(mine: number): Promise<void> {
    const clip = this.clip;
    const local = this.p.transcribeLocally;
    if (!clip) return;
    if (!local) {
      this.set({ phase: "transcribe_failed", error: { kind: "unsupported", message: "This device has no on-device speech-to-text, and your recording is not sent anywhere else. Type or paste what you said instead." } });
      return;
    }
    let text: string;
    try { text = await local(clip); } catch (e) {
      if (mine === this.token) this.set({ phase: "transcribe_failed", error: explainTranscribeLocal(e) });
      return;
    }
    if (mine !== this.token) return; // cancelled meanwhile: the draft must not appear
    this.clip = null; // the recording is not needed once we have the words
    this.fromText(text, this.heardAt);
  }

  /**
   * Build the draft from text the person typed or pasted (or a fixture). The held recording, if any, is discarded. `at`: when the words
   * were written. Words of last night are made into a draft in the morning, and their "tomorrow" is that morning's day.
   */
  submitTranscript(text: string, at = this.p.now()): void {
    if (!["idle", "transcribe_failed", "failed", "cancelled", "published"].includes(this.s.phase)) return;
    this.ledger.clear();
    this.drop();
    ++this.token;
    this.fromText(text, at);
  }

  private fromText(text: string, at: number) {
    const draft = buildDraft({ id: this.p.newId(), transcript: text, today: localDay(at), said: at });
    if (!draft.excerpts.length) { this.drop(); this.set({ phase: "failed", draft: null, error: { kind: "empty", message: "Nothing was heard. Try again a little closer to the microphone, or type it." } }); return; }
    this.set({ phase: "draft", error: null, draft: this.toTeam(draft), preview: null, sent: 0 });
  }
  /** A new draft goes to the workspace when Voice is open in one. */
  private toTeam(draft: Draft): Draft { return this.team ? setProject(draft, teamProject(this.team), []) : draft; }

  /**
   * A handoff that waited for a connection and could not be shared after all is a draft again, so its words are not lost. False while
   * the person is in the middle of something; it is asked again when they are not.
   */
  takeBack(handoff: HandoffContent): boolean {
    if (!["idle", "cancelled", "failed", "published"].includes(this.s.phase) || this.opening) return false;
    this.ledger.clear();
    this.drop();
    ++this.token;
    this.set({
      ...initial(this.s.canTranscribeHere, this.s.taken), phase: "draft", draft: this.toTeam(draftAgain(this.p.newId(), handoff)),
      error: { kind: "publish", message: `“${handoff.title}” could not be shared, so it is a draft again. Nothing is lost.` },
    });
    return true;
  }

  // ---------------------------------------------------------------- draft

  private edit(fn: (d: Draft) => Draft) {
    const d = this.s.draft;
    // Not once a share has started: items already in the project must match what the person last previewed.
    if (!d || (this.s.phase !== "draft" && this.s.phase !== "previewing")) return;
    // Any change after the preview means the person has to look at the new preview before sharing.
    this.set({ draft: fn(d), preview: null, phase: "draft", error: null });
  }

  setTitle(title: string) { this.edit((d) => setTitle(d, title)); }
  renameTerm(from: string, to: string) { this.edit((d) => renameTerm(d, from, to)); }
  setExcerptRemoved(id: string, removed: boolean) { this.edit((d) => setExcerptRemoved(d, id, removed)); }
  editLine(group: "summary" | "questions" | "tasks", id: string, patch: { text?: string; included?: boolean }) { this.edit((d) => editLine(d, group, id, patch)); }
  addLine(group: "summary" | "questions" | "tasks", text: string) { this.edit((d) => addLine(d, group, text, this.nextId)); }
  moveLine(from: LineGroup, id: string, to: LineGroup) { this.edit((d) => moveLine(d, from, id, to, this.nextId)); }
  setAssignee(taskId: string, memberId: string | null) { if (this.s.projectPending) return; this.edit((d) => setTaskAssignee(d, taskId, memberId)); }
  setTaskFor(taskId: string, name: string, id?: string) { this.edit((d) => setTaskFor(d, taskId, name, id)); }
  setKeepTranscript(keep: boolean) { this.edit((d) => setKeepTranscript(d, keep)); }

  keepApps(): Promise<KeepApps | null> { return this.p.keepApps?.() ?? Promise.resolve(null); }
  listProjects(): Promise<Project[]> { return this.p.projects(); }

  /**
   * The workspace Voice is open in, once its handoffs are open and this person may add to them; null when there is none. A draft
   * with nowhere to go yet goes there, and one made for a workspace that is no longer this one has nowhere to go again.
   */
  setTeam(team: ShareTeam | null): void {
    const moved = this.team?.key !== team?.key;
    this.team = team;
    if (moved) this.place();
  }
  private place(): void {
    const { team } = this, to = this.s.draft?.project;
    if (!this.s.draft || (to && !(to.team && to.id !== team?.key))) return;
    if (to || team) this.edit((d) => setProject(d, team && teamProject(team), []));
  }

  /** Name the project it goes to; its members are read so a spoken name can be matched to exactly one of them. */
  async chooseProject(project: Project | null): Promise<void> {
    const { draft, phase } = this.s;
    if (!draft || (phase !== "draft" && phase !== "previewing")) return;
    const mine = this.token;
    const choice = ++this.projectChoice;
    this.set({ draft: project && draft.project?.id === project.id ? draft : setProject(draft, project, []), phase: "draft", preview: null, error: null, projectPending: !!project && !project.team });
    if (!project || project.team) return;

    let members: Member[] = [];
    try { members = await this.p.members(project.id); } catch { members = []; }
    const latest = this.s.draft;
    if (!latest || mine !== this.token || choice !== this.projectChoice) return;
    this.set({ draft: setProject(latest, project, members), projectPending: false });
  }

  // ---------------------------------------------------------------- preview and share

  /** The draft as text for "Send to…", or null when it may not leave yet: the same reasons as the preview, said in the same place. */
  forSending(): { title: string; text: string } | null {
    const d = this.s.draft;
    if (!d || this.s.phase !== "draft") return null;
    const { blocked: [why], ...out } = debriefMarkdown(d);
    this.set({ error: why ? { kind: "blocked", message: why } : null });
    return why ? null : out;
  }

  private previewOf(d: Draft): Preview | null { return buildPreview(d, (t) => dueIn(d, t, this.p.now())); }

  /** Show exactly what would reach the project. Nothing is sent. */
  showPreview(): boolean {
    const d = this.s.draft;
    if (!d || this.s.phase !== "draft" || this.s.projectPending) return false;
    const preview = this.previewOf(d);
    if (!preview) { this.set({ error: { kind: "blocked", message: "Name the project this goes to first." } }); return false; }
    this.set({ phase: "previewing", preview, error: preview.blocked.length ? { kind: "blocked", message: preview.blocked[0] } : null });
    return !preview.blocked.length;
  }

  /** Also after a share that sent nothing. Once part of it is in the project, what is there must match what was previewed. */
  backToDraft() { if (this.s.phase === "previewing" || (this.s.phase === "publish_failed" && !this.ledger.size)) { this.set({ phase: "draft", preview: null, error: null }); this.place(); } }

  /** Send the previewed items to the project. Items already created (an earlier try that stopped half way) are not sent twice. */
  async publish(): Promise<boolean> {
    const { draft, preview, phase } = this.s;
    if (!draft || !preview || (phase !== "previewing" && phase !== "publish_failed")) return false;
    const fresh = this.previewOf(draft);
    if (!fresh || fresh.digest !== preview.digest) { this.set({ phase: "draft", preview: null, error: { kind: "stale", message: "The draft changed after the preview. Look at the preview again." } }); return false; }
    if (preview.blocked.length) { this.set({ error: { kind: "blocked", message: preview.blocked[0] } }); return false; }
    const mine = this.token;
    this.set({ phase: "publishing", error: null, sent: this.ledger.size });
    if (preview.handoff) return this.shareWithTeam(mine, draft.id, preview.project, preview.handoff);
    for (const item of preview.items) {
      if (this.ledger.has(item.key)) continue;
      try {
        const r = await this.p.createItem(preview.project.id, item, () => { if (mine === this.token) this.set({ waits: true }); });
        if (mine !== this.token) return false;
        this.ledger.set(item.key, r.id);
        this.set({ sent: this.ledger.size, waits: false });
      } catch (e) {
        if (mine === this.token) this.set({ phase: "publish_failed", waits: false, error: explainPublish(e) });
        return false;
      }
    }
    this.drop();
    this.ledger.clear();
    this.set({ phase: "published", draft: null, preview: null, error: null, sent: 0, published: { project: preview.project.name, items: preview.items.length } });
    return true;
  }

  /** One entry, all or nothing: the text of the preview the person pressed Share on. */
  private async shareWithTeam(mine: number, id: string, to: Project, handoff: HandoffContent): Promise<boolean> {
    try {
      if (this.team?.key !== to.id) throw new Error(`Voice is not open in ${to.name} any more.`);
      const key = await this.team.share(id, handoff);
      if (mine !== this.token) return false;
      this.drop();
      this.set({ phase: "published", draft: null, preview: null, error: null, sent: 0, published: { project: to.name, items: 1, handoff: key } });
      return true;
    } catch (e) {
      if (mine === this.token) this.set({ phase: "publish_failed", error: explainPublish(e) });
      return false;
    }
  }

  // ---------------------------------------------------------------- leaving

  /** Throw everything away: the recording, the transcript, the draft. Allowed at any point except mid-share. A draft can still be had back with `undoCancel`. */
  cancel(): void {
    if (this.s.phase === "publishing") return;
    ++this.token; // late results from an in-flight start / transcription are ignored
    // Once part of it is in a project, a draft that came back could send those lines again.
    const { draft } = this.s, back = draft && !this.ledger.size ? draft : null;
    this.drop();
    this.ledger.clear();
    this.thrown = back;
    this.set({ ...initial(this.s.canTranscribeHere, this.s.taken), phase: "cancelled", ...(back ? { canUndo: true } : {}) });
  }

  /** Take back "Discard draft". */
  undoCancel(): void {
    const { thrown } = this;
    if (this.s.phase !== "cancelled" || !thrown || this.opening) return;
    ++this.token;
    this.drop();
    this.set({ ...initial(this.s.canTranscribeHere, this.s.taken), phase: "draft", draft: thrown });
    this.place();
  }

  /** A draft that was kept when Voice was closed, as it was left. False while something else is here. */
  restore(draft: Draft): boolean {
    if (this.s.phase !== "idle" || this.opening) return false;
    ++this.token;
    // Lines the person added have numbers of their own: the next one goes on from the last.
    this.ids = Math.max(this.ids, ...[...draft.summary, ...draft.questions, ...draft.tasks].map((l) => Number(/^u(\d+)$/.exec(l.id)?.[1] ?? 0)));
    this.set({ ...initial(this.s.canTranscribeHere, this.s.taken), phase: "draft", draft });
    // A workspace that is not open yet is heard of in `setTeam`: until then its names stay on the tasks.
    if (this.team) this.place();
    // Its people were still being read when it was closed.
    const { project } = draft;
    if (project && !project.team && !draft.members.length) void this.chooseProject(project);
    return true;
  }

  /** Somebody else is signed in now: nothing of the last person stays, and there is nothing to undo. */
  leave(): void {
    ++this.token;
    this.opening = false;
    this.drop();
    this.ledger.clear();
    this.set(initial(this.s.canTranscribeHere, this.s.taken));
  }

  dispose(): void { this.cancel(); this.drop(); this.listeners.clear(); }
}
