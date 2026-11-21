// The canvas's workshop panel: one facilitated flow (workshop.ts) in the `canvas-workshop` room beside the canvas,
// laid out as a list so adding an idea and voting need no dragging. Stages: ideas (drafts stay on each device) →
// review and vote (drafts revealed) → decide (results frozen) → published (a Teamboard decision and its follow-ups).
// Whoever starts a workshop facilitates it: only their own writes move it on or publish it (workshop.ts ignores a
// stage change anyone else writes, so hiding the controls here is a courtesy, not the guard). View-only members follow
// along and are told why they cannot add or vote.
import { useEffect, useRef, useState } from "preact/hooks";
import { isCollabPermissionError, type CollabRoom, type Kv, type MiniCollab } from "@mini/sdk";
import { Button, ErrorNote, IconButton, Pill, Spinner, type CollabRoomState } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import type { CanvasRoom } from "./collab";
import {
  LIMITS, STAGES, STAGE_NAME, WORKSHOP_ROOM, advance, ballotId, ballots, decisionProblem, ideaProblem, newId, newSession, nextStage,
  published, publishing, readSession, sessionId, toggleVote, validEntry, visibleIdeas,
  type Decision, type FollowUp, type Person, type Session, type Stored, type WorkshopEntry,
} from "./workshop";
import { boardBase, loadDrafts, publishDecision, revealDrafts, saveDrafts, type Draft, type PortalRequest } from "./workshopIo";

/** Everything is an entry (see workshop.ts for why the arrangement is not used). */
export type WorkshopRoom = CollabRoom<WorkshopEntry, never>;
export type WorkshopState = CollabRoomState<WorkshopEntry, never>;

const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The workshop room of whichever team canvas room is open: opened with it, closed when it goes. None in personal scope. */
export function useWorkshopRoom(collab: MiniCollab | undefined, canvas: CanvasRoom | null): { room: WorkshopRoom | null; error: string | null } {
  const [room, setRoom] = useState<WorkshopRoom | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setRoom(null); setError(null);
    if (!collab || !canvas || canvas.scope.kind === "personal") return;
    let live = true, opened: WorkshopRoom | null = null;
    // Presence is the canvas room's: a second heartbeat would only count everyone twice.
    collab.room<WorkshopEntry, never>(WORKSHOP_ROOM, { validate: validEntry, presenceMs: 0 }).then(
      (r) => { if (live) { opened = r; setRoom(r); } else r.close(); },
      (e) => { if (live) setError(`The workshop could not be opened: ${explain(e)}`); },
    );
    return () => { live = false; opened?.close(); };
  }, [collab, canvas]);
  return { room, error };
}

export interface WorkshopProps {
  room: WorkshopRoom | null;
  state: WorkshopState;
  error: string | null;
  me: Person;
  /** Who can own a follow-up: the people on the board now, and everyone who shared an idea. */
  people: readonly Person[];
  /** This device's app storage, for drafts. */
  kv: Kv | undefined;
  /** `portal.api` as the signed-in person, for publishing. */
  request: PortalRequest | undefined;
  onClose(): void;
}

/** Anyone who may write the shared board can start a workshop when none is running. */
export const canStart = (room: WorkshopRoom | null) => !!room && room.capabilities.canWrite && !room.capabilities.isPersonal;
/** Only the person who started this workshop runs it. Others are offered nothing, and their writes would not count. */
export const canFacilitate = (room: WorkshopRoom | null, session: Session | null, me: Person) =>
  canStart(room) && !!session && session.facilitator.id === me.id;

export function WorkshopPanel(p: WorkshopProps) {
  const { room, state, me } = p;
  const session = readSession(state.entries);
  const facilitator = canFacilitate(room, session, me);
  const starter = canStart(room) && (!session || session.stage === "published");
  const readOnly = !room || state.readOnly;
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Write my own workshop entry: a refusal is said, never swallowed. */
  const save = async (next: Session, what: string): Promise<boolean> => {
    if (!room) return false;
    setProblem(null); setBusy(true);
    try { await room.update(sessionId(me.id), next); return true; }
    catch (e) { setProblem(isCollabPermissionError(e) ? `Your role on this board is view-only, so you cannot ${what}.` : `Could not ${what}: ${explain(e)}`); return false; }
    finally { setBusy(false); }
  };
  const start = (title: string) => save(newSession(newId(), title, me, Date.now()), "start a workshop");

  return (
    <aside class="chat workshop" aria-label="Workshop" data-mini-region="inspector" data-mini-region-label="Workshop">
      <header class="chat-head">
        <span class="chat-title">Workshop</span>
        <span class="group">
          {session && <Pill kind={session.stage === "published" ? "ok" : "progress"}>{STAGE_NAME[session.stage]}</Pill>}
          <IconButton icon="x" label="Close workshop" onClick={p.onClose} />
        </span>
      </header>
      <ErrorNote error={p.error ?? problem} />
      {!room && !p.error && <p class="chat-note"><Spinner /> Opening the workshop…</p>}
      {room && state.status === "loading" && <p class="chat-note"><Spinner /> Loading the workshop…</p>}
      {room && state.status !== "loading" && (
        <div class="wk-body">
          {!session && <Start allowed={starter} busy={busy} onStart={start} />}
          {session && (
            <>
              <h2 class="wk-title">{session.title}</h2>
              <p class="chat-note wk-by">Facilitated by {session.facilitator.id === me.id ? "you" : session.facilitator.name}</p>
              <Steps stage={session.stage} />
              {readOnly && session.stage !== "published" && (
                <p class="chat-note" role="note">You can follow this workshop but your role here is view-only, so you cannot add ideas or vote.</p>
              )}
              <Drafts room={room} state={state} session={session} me={me} kv={p.kv} readOnly={readOnly} />
              {session.stage === "vote" && <Vote room={room} state={state} session={session} me={me} readOnly={readOnly} onProblem={setProblem} />}
              {(session.stage === "decide" || session.stage === "published") && <Results session={session} />}
              {session.stage === "decide" && (facilitator
                ? <Decide room={room} session={session} me={me} people={p.people} request={p.request} onProblem={setProblem} />
                : <p class="chat-note" role="status">Waiting for {session.facilitator.name} to publish the decision.</p>)}
              {session.stage === "published" && <Published session={session} />}
              {facilitator && session.stage !== "published" && <Facilitate session={session} busy={busy} entries={state.entries}
                onAdvance={(next) => save(next, "move the workshop on")} />}
              {session.stage === "published" && starter && <Start allowed again busy={busy} onStart={start} />}
            </>
          )}
        </div>
      )}
    </aside>
  );
}

function Start(p: { allowed: boolean; again?: boolean; busy: boolean; onStart(title: string): Promise<boolean> }) {
  const [title, setTitle] = useState("");
  if (!p.allowed) return <p class="chat-note" role="status">No workshop is running on this board. A teammate who can edit the board can start one.</p>;
  return (
    <form class="wk-form" onSubmit={(e) => { e.preventDefault(); if (title.trim()) void p.onStart(title).then((ok) => ok && setTitle("")); }}>
      <label class="wk-field"><span>What should the team decide?</span>
        <input value={title} maxLength={LIMITS.title} placeholder="Which onboarding fix do we ship first?" onInput={(e) => setTitle(e.currentTarget.value)} />
      </label>
      <Button type="submit" kind="primary" size="sm" disabled={p.busy || !title.trim()}>{p.again ? "Start a new workshop" : "Start workshop"}</Button>
    </form>
  );
}

function Steps({ stage }: { stage: Session["stage"] }) {
  const at = STAGES.indexOf(stage);
  return (
    <ol class="wk-steps" aria-label="Workshop stages">
      {STAGES.map((s, i) => <li key={s} aria-current={i === at ? "step" : undefined} data-done={i < at ? "" : undefined}>{STAGE_NAME[s]}</li>)}
    </ol>
  );
}

function Facilitate(p: { session: Session; busy: boolean; entries: readonly Stored<unknown>[]; onAdvance(next: Session): Promise<boolean> }) {
  const to = nextStage(p.session);
  const ideas = visibleIdeas(p.entries, p.session);
  return (
    <div class="wk-facilitate">
      {to === "vote" && <Button kind="primary" size="sm" disabled={p.busy} onClick={() => void p.onAdvance(advance(p.session, p.entries, Date.now()))}>Open review and vote</Button>}
      {to === "decide" && <Button kind="primary" size="sm" disabled={p.busy || ideas.length === 0} title={ideas.length ? undefined : "No ideas were shared"}
        onClick={() => void p.onAdvance(advance(p.session, p.entries, Date.now()))}>Close voting</Button>}
    </div>
  );
}

/** My private drafts: written here while ideas are open, revealed into the room once the vote opens. */
function Drafts(p: { room: WorkshopRoom; state: WorkshopState; session: Session; me: Person; kv: Kv | undefined; readOnly: boolean }) {
  const { session: s, kv } = p;
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);
  /** A refused reveal waits for a reconnect or a Retry press instead of trying again at once, forever. */
  const [stalled, setStalled] = useState(false);
  const running = useRef(false);

  useEffect(() => {
    setDrafts(null);
    if (!kv) { setDrafts([]); return; }
    let live = true;
    loadDrafts(kv, s.id).then((d) => { if (live) setDrafts(d); }, (e) => { if (live) { setDrafts([]); setProblem(`Your drafts could not be read: ${explain(e)}`); } });
    return () => { live = false; };
  }, [kv, s.id]);

  useEffect(() => { if (p.state.status !== "live") setStalled(false); }, [p.state.status]);
  // Reveal once the vote is open and the room is reachable: on the stage change, on reconnecting, and on a late join.
  useEffect(() => {
    if (!kv || !drafts?.length || s.stage !== "vote" || p.readOnly || p.state.status !== "live" || stalled || running.current) return;
    running.current = true; setRevealing(true); setProblem(null);
    revealDrafts(p.room, kv, s, p.me, drafts)
      .then((left) => setDrafts(left), (e) => {
        setStalled(true);
        setProblem(`Some drafts could not be shared yet: ${explain(e)}`);
        return loadDrafts(kv, s.id).then(setDrafts);
      })
      .finally(() => { running.current = false; setRevealing(false); });
  }, [kv, drafts, s.id, s.stage, p.readOnly, p.state.status, stalled]);

  const save = async (next: Draft[]) => {
    if (!kv) return;
    setProblem(null);
    try { await saveDrafts(kv, s.id, next); setDrafts(next); } catch (e) { setProblem(`Your drafts could not be saved: ${explain(e)}`); }
  };
  if (!drafts) return null;
  const mine = drafts;
  if (s.stage === "collect") {
    if (p.readOnly) return null;
    const full = mine.length >= LIMITS.ideasEach;
    const textProblem = text ? ideaProblem(text) : null;
    return (
      <section class="wk-section" aria-labelledby="wk-drafts">
        <h3 id="wk-drafts">Your ideas</h3>
        <p class="chat-note">Only you can see these until the facilitator opens the vote. Up to {LIMITS.ideasEach}.</p>
        <ErrorNote error={problem} />
        {!kv && <p class="chat-note" role="note">This Mini cannot keep drafts on the device, so ideas cannot be added here.</p>}
        <ul class="wk-list" aria-label="Your draft ideas">
          {mine.map((d) => (
            <li key={d.id} class="wk-item" data-draft="">
              <span class="chat-body">{d.text}</span>
              <IconButton icon="trash" label={`Remove draft: ${d.text}`} onClick={() => void save(mine.filter((x) => x.id !== d.id))} />
            </li>
          ))}
        </ul>
        {kv && (
          <form class="wk-form" onSubmit={(e) => { e.preventDefault(); if (!full && !ideaProblem(text)) void save([...mine, { id: newId(), text: text.trim(), at: Date.now() }]).then(() => setText("")); }}>
            <label class="wk-field"><span>Add an idea</span>
              <textarea rows={2} value={text} maxLength={LIMITS.idea} disabled={full} placeholder={full ? `You have ${LIMITS.ideasEach} ideas` : "One idea, in a sentence"}
                aria-invalid={textProblem ? "true" : undefined} onInput={(e) => setText(e.currentTarget.value)} />
            </label>
            <Button type="submit" size="sm" disabled={full || !!ideaProblem(text)}>Add idea</Button>
          </form>
        )}
      </section>
    );
  }
  if (!mine.length) return null;
  if (s.stage === "vote") {
    return (
      <div class="chat-note" role="status">
        <span>{revealing ? <><Spinner /> Sharing {plural(mine.length, "draft")}…</> : <>{plural(mine.length, "draft")} waiting to be shared.</>}{problem && <> {problem}</>}</span>
        {stalled && !revealing && <Button size="sm" kind="ghost" onClick={() => setStalled(false)}>Retry</Button>}
      </div>
    );
  }
  // Voting has closed: whatever is left was never shared, and now never will be.
  return (
    <div class="chat-note" role="note">
      <span>{plural(mine.length, "draft")} of yours {mine.length === 1 ? "was" : "were"} not shared before voting closed.</span>
      <Button size="sm" kind="ghost" onClick={() => void save([])}>Discard</Button>
    </div>
  );
}

function Vote(p: { room: WorkshopRoom; state: WorkshopState; session: Session; me: Person; readOnly: boolean; onProblem(s: string | null): void }) {
  const { session: s, me } = p;
  const ideas = visibleIdeas(p.state.entries, s);
  const all = ballots(p.state.entries, s, ideas);
  const mine = all.get(me.id) ?? [];
  const counts = new Map<string, number>();
  for (const picks of all.values()) for (const i of picks) counts.set(i, (counts.get(i) ?? 0) + 1);
  const left = LIMITS.votes - mine.length;
  const vote = async (idea: string) => {
    const next = toggleVote(mine, idea);
    if (!next) { p.onProblem(`You have used your ${LIMITS.votes} votes. Take one back to vote for this.`); return; }
    p.onProblem(null);
    try { await p.room.update(ballotId(s.id, me.id), { kind: "ballot", session: s.id, ideas: next }); }
    catch (e) { p.onProblem(isCollabPermissionError(e) ? "Your role here is view-only, so you cannot vote." : `Your vote was not saved: ${explain(e)}`); }
  };
  return (
    <section class="wk-section" aria-labelledby="wk-ideas">
      <h3 id="wk-ideas">Ideas</h3>
      <p class="chat-note" role="status">{p.readOnly ? "" : `${left > 0 ? `${plural(left, "vote")} left` : "All your votes are used"}; `}{plural(all.size, "teammate")} voted so far.</p>
      {ideas.length === 0 && <p class="chat-note">No ideas have been shared yet.</p>}
      <ul class="wk-list" aria-label="Ideas to vote on">
        {ideas.map((i) => {
          const on = mine.includes(i.id), n = counts.get(i.id) ?? 0;
          return (
            <li key={i.id} class="wk-item">
              <div class="wk-idea">
                <span class="chat-body">{i.text}</span>
                <span class="chat-meta">{i.author.id === me.id ? "You" : i.author.name} · {plural(n, "vote")}</span>
              </div>
              {!p.readOnly && <Button size="sm" kind={on ? "primary" : "ghost"} pressed={on} label={`${on ? "Remove your vote for" : "Vote for"}: ${i.text}`}
                onClick={() => void vote(i.id)}>{on ? "Voted" : "Vote"}</Button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Results({ session: s }: { session: Session }) {
  const r = s.results ?? [];
  return (
    <section class="wk-section" aria-labelledby="wk-results">
      <h3 id="wk-results">Results</h3>
      <p class="chat-note">{plural(r.length, "idea")}; {plural(s.voters ?? 0, "teammate")} voted. Frozen when voting closed.</p>
      <ol class="wk-list" aria-label="Results">
        {r.map((x) => (
          <li key={x.idea} class="wk-item" data-chosen={s.decision?.idea === x.idea ? "" : undefined}>
            <div class="wk-idea"><span class="chat-body">{x.text}</span><span class="chat-meta">{x.author.name} · {plural(x.votes, "vote")}</span></div>
          </li>
        ))}
      </ol>
    </section>
  );
}

interface FollowUpRow { title: string; assignee: string; due: string }
const blankRow = (): FollowUpRow => ({ title: "", assignee: "", due: "" });

/** The facilitator's last step: pick the decision, name its owners, publish. A started publication can be retried. */
function Decide(p: { room: WorkshopRoom; session: Session; me: Person; people: readonly Person[]; request: PortalRequest | undefined; onProblem(s: string | null): void }) {
  const { session: s, me } = p;
  const results = s.results ?? [];
  const saved = s.decision;
  const [idea, setIdea] = useState(saved?.idea ?? results[0]?.idea ?? "");
  const [title, setTitle] = useState(saved?.title ?? (results[0]?.text.slice(0, LIMITS.task) ?? ""));
  const [rationale, setRationale] = useState(saved?.rationale ?? "");
  const [review, setReview] = useState(saved?.review ?? "");
  const [rows, setRows] = useState<FollowUpRow[]>(saved ? saved.followUps.map((f) => ({ title: f.title, assignee: f.assignee.id, due: f.due ?? "" })) : [blankRow()]);
  const [busy, setBusy] = useState(false);
  const people = p.people;
  const base = boardBase(p.room.scope);

  const decision = (): Decision => ({
    idea, title: title.trim(), rationale: rationale.trim(), review: review || null,
    followUps: rows.map((r): FollowUp => ({ title: r.title.trim(), assignee: people.find((x) => x.id === r.assignee) ?? { id: "", name: "" }, due: r.due || null })),
  });
  const pending = s.publication?.state === "publishing" ? s.publication : null;
  const d = pending && saved ? saved : decision();
  const problem = decisionProblem(d, results);

  const publish = async () => {
    if (!base || !p.request) { p.onProblem("Publishing needs this board's Team board, on an organisation workspace."); return; }
    if (problem) { p.onProblem(problem); return; }
    p.onProblem(null); setBusy(true);
    try {
      // Record what is being published before anything reaches Teamboard: a retry, from any of my devices, picks it up.
      const now = readSession(p.room.entries());
      if (!now || now.id !== s.id || now.stage !== "decide") throw new Error("the workshop moved on while you were deciding");
      if (now.facilitator.id !== me.id) throw new Error(`only ${now.facilitator.name}, who runs this workshop, can publish it`);
      const mine = sessionId(me.id);
      const started = now.publication?.state === "publishing" && now.decision ? now : publishing(now, d, me, Date.now());
      if (started !== now) await p.room.update(mine, started);
      const where = p.room.scope.label.project ?? p.room.scope.label.workspace;
      const out = await publishDecision(p.request, base, started, started.decision!, where);
      const latest = readSession(p.room.entries());
      await p.room.update(mine, published({ ...(latest?.id === started.id ? latest : started), decision: started.decision }, me, Date.now(), out.decisionTask, out.tasks));
    } catch (e) {
      p.onProblem(isCollabPermissionError(e) ? "Your role on this board is view-only, so you cannot publish." : `Publishing stopped part-way: ${explain(e)}. Retry to finish; nothing is created twice.`);
    } finally { setBusy(false); }
  };

  const setRow = (i: number, patch: Partial<FollowUpRow>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  if (pending && saved) {
    return (
      <section class="wk-section" aria-labelledby="wk-decide">
        <h3 id="wk-decide">Publishing</h3>
        <p class="chat-note" role="status">{pending.by.id === me.id ? "You" : pending.by.name} started publishing "{saved.title}" with {plural(saved.followUps.length, "follow-up task")}. If it did not finish, retry: tasks already on the board are reused.</p>
        <Button kind="primary" size="sm" disabled={busy} onClick={() => void publish()}>{busy ? "Publishing…" : "Retry publication"}</Button>
      </section>
    );
  }
  return (
    <section class="wk-section" aria-labelledby="wk-decide">
      <h3 id="wk-decide">Decision</h3>
      <form class="wk-form" onSubmit={(e) => { e.preventDefault(); void publish(); }}>
        <fieldset class="wk-field">
          <legend>Chosen idea</legend>
          {results.map((r) => (
            <label key={r.idea} class="wk-choice">
              <input type="radio" name="wk-idea" checked={idea === r.idea} onChange={() => { setIdea(r.idea); if (!title || results.some((x) => x.text.slice(0, LIMITS.task) === title)) setTitle(r.text.slice(0, LIMITS.task)); }} />
              <span>{r.text} ({plural(r.votes, "vote")})</span>
            </label>
          ))}
        </fieldset>
        <label class="wk-field"><span>Decision title</span><input value={title} maxLength={LIMITS.task} onInput={(e) => setTitle(e.currentTarget.value)} /></label>
        <label class="wk-field"><span>Why (optional)</span><textarea rows={2} value={rationale} maxLength={LIMITS.rationale} onInput={(e) => setRationale(e.currentTarget.value)} /></label>
        <label class="wk-field"><span>Review date (optional)</span><input type="date" value={review} onInput={(e) => setReview(e.currentTarget.value)} /></label>
        <fieldset class="wk-field">
          <legend>Follow-up tasks</legend>
          {rows.map((r, i) => (
            <div key={i} class="wk-row" role="group" aria-label={`Follow-up ${i + 1}`}>
              <input aria-label={`Follow-up ${i + 1} title`} value={r.title} maxLength={LIMITS.task} placeholder="What needs doing" onInput={(e) => setRow(i, { title: e.currentTarget.value })} />
              <select aria-label={`Follow-up ${i + 1} owner`} value={r.assignee} onChange={(e) => setRow(i, { assignee: e.currentTarget.value })}>
                <option value="">Owner…</option>
                {people.map((x) => <option key={x.id} value={x.id}>{x.id === me.id ? `${x.name} (you)` : x.name}</option>)}
              </select>
              <input type="date" aria-label={`Follow-up ${i + 1} due date`} value={r.due} onInput={(e) => setRow(i, { due: e.currentTarget.value })} />
              {rows.length > 1 && <IconButton icon="trash" label={`Remove follow-up ${i + 1}`} onClick={() => setRows(rows.filter((_, k) => k !== i))} />}
            </div>
          ))}
          {rows.length < LIMITS.followUps && <Button size="sm" kind="ghost" onClick={() => setRows([...rows, blankRow()])}>Add follow-up</Button>}
        </fieldset>
        {problem && <p class="chat-note" role="note">{problem}</p>}
        <Button type="submit" kind="primary" size="sm" disabled={busy || !!problem}>{busy ? "Publishing…" : "Publish decision and tasks"}</Button>
      </form>
    </section>
  );
}

function Published({ session: s }: { session: Session }) {
  const pub = s.publication!, d = s.decision!;
  return (
    <section class="wk-section" aria-labelledby="wk-published">
      <h3 id="wk-published">Published to Teamboard</h3>
      <p class="chat-note" role="status">Decision "{d.title}" is task {pub.decisionTask!.id}, published by {pub.by.name}.</p>
      <ul class="wk-list" aria-label="Follow-up tasks">
        {(pub.tasks ?? []).map((t) => (
          <li key={t.id} class="wk-item"><div class="wk-idea"><span class="chat-body">{t.title}</span><span class="chat-meta">{t.assignee?.name ?? "Unassigned"} · task {t.id}</span></div></li>
        ))}
      </ul>
    </section>
  );
}
