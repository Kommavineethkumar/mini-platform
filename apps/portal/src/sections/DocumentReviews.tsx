// Document reviews of one project (Prompt 32): each shared document says in a sentence where its review stands and offers the one
// next step; opened, it shows whose turn it is, its notes with where they stand in the latest revision, and "Open in Reader" at
// the exact revision and passage. If no reader can open it here, draw the available page text instead.
// Who was asked and what they said is in ../docRound.ts; without a `team` there is only the document and its notes.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, LinkButton, Section, ago } from "@mini/kit";
import * as api from "../portal";
import { Async, toast, useResource } from "../kitx";
import { fallbackFor, handOffReview, type ReviewDetail, type ReviewListing, type ReviewNote, type ReviewRef } from "../docReview";
import { lateOf, mayRemind, outcomeOf } from "../docFinish";
import { answeredBy, askedWords, asksIn, managersOf, nextStep, nextWords, noteState, standingOf, standingWords, type Next, type Room, type Standing } from "../docRound";
import { keepOpened, openedHere, readMembers, readRoom, type ReviewTeam } from "../docRoundApi";
import { again, useReviewLive, usePeek, type Peeks } from "../docRoundLive";
import { readTasks, tasksOf } from "../docTasks";
import { boardContext } from "../projects";
import { plural } from "../util";
import { useReturn } from "../waiting";
import { FinishBox, LateLine, OutcomeCard } from "./DocumentFinish";
import { AskForm, Decide, WhatChanged } from "./DocumentRound";
import { NoteWithTask } from "./NoteTask";
import "./docRound.css";

export function DocumentReviews({ projectId, team, wanted }: { projectId: string; /** Who is looking, when they may be asked and answer here. */ team?: ReviewTeam; /** A review to open: a row in Needs you led here. */ wanted?: string | undefined }) {
  const workspace = mini.context?.workspace;
  return <ProjectReviews key={JSON.stringify([projectId, workspace, team?.account, team?.me.id])} projectId={projectId} workspace={workspace} team={team} wanted={wanted} />;
}

type OpenReview = { id: string; version: number; confirmedRevision: number };
/** Documents in sight before "Show all": the project page holds more than reviews. */
const LIMIT = 5;

function ProjectReviews({ projectId, workspace, team, wanted }: { projectId: string; workspace?: string | undefined; team?: ReviewTeam | undefined; wanted?: string | undefined }) {
  // For a team everything is read again quietly (docRoundLive.ts), so no part reloads by itself.
  const live = team ? [] : undefined;
  const readList = () => api.orMissing(api.documentReviews(projectId)), list = useResource(readList, [projectId], !projectId, live);
  const some = !!list.data?.length;
  const room = useResource(() => readRoom(team as ReviewTeam), [projectId], !team || !some, live);
  const [open, setOpen] = useState<OpenReview>();
  const active = useRef<typeof open>();
  const sequence = useRef(0);
  useLayoutEffect(() => () => { active.current = undefined; }, []);
  const toggle = (id: string) => {
    const next = active.current?.id === id ? undefined : { id, version: ++sequence.current, confirmedRevision: 0 };
    active.current = next;
    setOpen(next);
  };
  const [all, setAll] = useState(false);
  const refresh = () => Promise.all([list.reload(), room.reload()]);
  const box = useRef<HTMLUListElement>(null), { peeks, look } = useReviewLive(team, !!open, box);
  usePeek(peeks, async (what) => (what === "all" ? again(list, readList) : undefined), !!team);
  usePeek(peeks, async (what) => (what === "all" ? again(room, () => readRoom(team as ReviewTeam)) : undefined), !!team && some);
  const at = useRef(Date.now());
  useReturn(() => { if (team && Date.now() - at.current > 5000) { at.current = Date.now(); void look(); } });
  const gone = !!wanted && !!list.data && !list.loading && !list.data.some((r) => r.id === wanted);
  useEffect(() => { if (wanted && list.data?.some((r) => r.id === wanted) && active.current?.id !== wanted) toggle(wanted); }, [wanted, !!list.data]);
  const cachedEmpty = list.data !== undefined && !list.data?.length;
  // A previous empty result does not mean there are still no reviews after a failed refresh.
  if (cachedEmpty && !list.error && !gone) return null;
  const visible = cachedEmpty ? { ...list, data: undefined } : list;
  const mineFirst = (rows: readonly ReviewListing[]) => {
    const me = team?.me.id, r = room.data;
    if (!me || !r) return rows;
    const waits = (x: ReviewListing) => { const ask = asksIn(r).find((a) => a.review === x.id)?.ask; return !!ask && ask.closed === undefined && ask.people.some((p) => p.id === me) && !answeredBy(r, me, x.id).includes(x.latestRevision); };
    return [...rows.filter(waits), ...rows.filter((x) => !waits(x))];
  };
  return (
    <Section title="Document reviews">
      {gone && <p class="muted" role="status">That document is no longer shared here.</p>}
      {cachedEmpty && !list.error ? null : <Async res={visible} rows={2}>
        {(rows) => {
          const sorted = mineFirst(rows ?? []), shown = all || sorted.findIndex((r) => r.id === open?.id) >= LIMIT ? sorted : sorted.slice(0, LIMIT);
          return <>
            {room.error && <p class="muted" role="status">Mini could not check who was asked to look. <LinkButton size="inline" onClick={() => void room.reload()}>Try again</LinkButton></p>}
            <ul ref={box} class="portal-list" aria-label="Document reviews">
              {shown.map((r) => <DocumentRow key={r.id} r={r} projectId={projectId} team={team} room={room.data} open={open?.id === r.id ? open : undefined}
                isOpen={() => active.current === open && mini.context?.workspace === workspace} onToggle={() => toggle(r.id)} refresh={refresh} arrived={wanted === r.id} peeks={peeks} />)}
            </ul>
            {sorted.length > LIMIT && (all || shown.length === LIMIT) && <div><Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${sorted.length})`}</Button></div>}
          </>;
        }}
      </Async>}
    </Section>
  );
}

/** What a press on the row's one button asks of the opened document. `n` makes the same press count again. */
type Step = { kind: Next["kind"]; n: number };

function DocumentRow({ r, projectId, team, room, open, isOpen, onToggle, refresh, arrived, peeks }: {
  r: ReviewListing; projectId: string; team?: ReviewTeam | undefined; room?: Room | undefined; open?: OpenReview | undefined; isOpen(): boolean;
  onToggle: () => void; refresh: () => Promise<unknown>; arrived: boolean; peeks: Peeks;
}) {
  const known = useResource(() => api.documentReview(r.id), [r.id, r.latestRevision, r.comments], !team, team ? [] : undefined);
  usePeek(peeks, async (what) => (what === "all" && !open ? again(known, () => api.documentReview(r.id)) : undefined), !!team);
  const [read, setRead] = useState<ReviewDetail>();
  const [step, setStep] = useState<Step>();
  // The opened document is read fresh, so it is never the older of the two.
  const best = open && read && read.review.latestRevision >= (known.data?.review.latestRevision ?? 0) ? read : known.data;
  // What is open stays while a newer revision is read: a box somebody types in must not go and come back.
  const current = !!best && best.review.latestRevision >= r.latestRevision;
  const detail = team && best?.review.id === r.id && (current || open) ? best : undefined;
  const first = useMemo(() => (detail && room ? standingOf(detail, room) : undefined), [detail, room]);
  const managers = useResource(async () => managersOf(await readMembers(team as ReviewTeam)), [projectId], !team || !first?.unsure.length, ["members"]).data;
  const st = useMemo(() => (detail && first && managers ? standingOf(detail, room, managers) : first), [detail, first, managers]);
  const now = Date.now(), late = st ? lateOf(st, team?.me.id ?? "", now).filter((p) => mayRemind(p, now)) : [];
  const me = team?.me.id ?? "", next = st && current && room?.canWrite ? nextStep(st, me, !!detail?.review.canRevise, late) : null;
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => { if (arrived && open) { row.current?.scrollIntoView?.({ block: "nearest" }); row.current?.querySelector<HTMLElement>(".portal-rowbtn")?.focus({ preventScroll: true }); } }, [arrived, !!open]);
  const go = (kind: Next["kind"]) => { if (!open) onToggle(); setStep((was) => ({ kind, n: (was?.n ?? 0) + 1 })); };
  // Reading the document or writing what was asked for: the button above would only repeat it.
  const busyWith = !!open && (next?.kind === "review" || next?.kind === "remind" || (!!step && step.kind === next?.kind && step.kind !== "answer"));
  return (
    <li ref={row} class="portal-row pt-doc" data-review={r.id}>
      <div class="pt-doc-row">
        <button type="button" class="portal-rowbtn" aria-expanded={!!open} onClick={() => { setStep(undefined); onToggle(); }}>
          <span class="pt-doc-title"><b>{r.title}</b> <span class="muted" style={{ display: "inline" }}>· Revision {r.latestRevision}</span>
            <span class="muted">{st ? standingWords(st, me) : plural(r.comments, "note")}{!team && r.onOlderRevisions > 0 && `, ${r.onOlderRevisions} on an older revision`}</span></span>
        </button>
        {next && !busyWith && <Button size="sm" kind={next.kind === "ask" || next.kind === "remind" ? undefined : "primary"} onClick={() => go(next.kind)}
          label={`${nextWords(next, r.latestRevision)}: ${r.title}`}>{nextWords(next, r.latestRevision)}</Button>}
      </div>
      {open && <ReviewNotes key={team ? open.version : `${open.version}:${r.latestRevision}`} open={open} projectId={projectId} listedRevision={r.latestRevision} isOpen={isOpen}
        team={team} st={st} room={room} step={step} onStep={setStep} onRead={setRead} refresh={refresh} peeks={peeks} />}
    </li>
  );
}

function ReviewNotes({ open, projectId, listedRevision, isOpen, team, st, room, step, onStep, onRead, refresh: refreshRow, peeks }: {
  open: OpenReview; projectId: string; listedRevision: number; isOpen(): boolean;
  team?: ReviewTeam | undefined; st?: Standing | undefined; room?: Room | undefined; step?: Step | undefined; onStep: (step?: Step) => void;
  onRead: (d: ReviewDetail) => void; refresh: () => Promise<unknown>; peeks: Peeks;
}) {
  const { id } = open;
  const readDetail = async () => {
    const result = await api.withFreshPortalReads(() => api.documentReview(id));
    if (result.review?.id !== id || result.review.projectId !== projectId) throw new Error("Portal returned a different document review.");
    if (!Number.isSafeInteger(result.review.latestRevision) || result.review.latestRevision < Math.max(listedRevision, open.confirmedRevision)) {
      throw new Error("Portal returned older document review details.");
    }
    return result;
  };
  const detail = useResource(readDetail, [id, projectId, team ? 0 : listedRevision], false, team ? [] : undefined);
  usePeek(peeks, async (what) => (what === "tasks" ? undefined : again(detail, readDetail)), !!team);
  // Only who may read the board sees the tasks; without them the review is as it was.
  const board = useResource(() => readTasks(team as ReviewTeam), [projectId], !team, []);
  usePeek(peeks, async (what) => (what === "notes" ? undefined : again(board, () => readTasks(team as ReviewTeam))), !!team);
  const tasks = useMemo(() => (board.data ? tasksOf(board.data, projectId, id) : undefined), [board.data, projectId, id]);
  const openTask = (task: string) => {
    if (!team) return;
    const at = { workspace: team.workspace, project: team.project };
    try { mini.ui.openView({ app: "dev.mini.teamboard", view: "main", context: boardContext(team.account, team.org, at.workspace, at.project), params: { account: team.account, org: team.org, ...at, task } }); }
    catch { toast("Board could not be opened. Check that it is installed for this workspace.", "error"); }
  };
  // The notes that were there when the review was opened, and those that were open since: one that a teammate deals with stays where
  // it is until the review is opened again.
  const first = useRef<ReadonlySet<string>>(), stay = useRef(new Set<string>());
  if (detail.data && !first.current) first.current = new Set(detail.data.comments.map((n) => n.id));
  useLayoutEffect(() => {
    // Keep this open review's confirmed floor even when a changed summary remounts the notes.
    if (!detail.data || !isOpen()) return;
    open.confirmedRevision = Math.max(open.confirmedRevision, detail.data.review.latestRevision);
    onRead(detail.data);
  }, [detail.data]);
  const refresh = () => Promise.all([detail.reload(), refreshRow(), ...(team ? [board.reload()] : [])]);
  // The last revision this person opened from here, as it was when they came: opening it now does not take away what is new.
  const [opened, setOpened] = useState<number>();
  useEffect(() => { if (!team) return; let live = true; void openedHere(team, id).then((n) => { if (live) setOpened(n); }); return () => { live = false; }; }, [id]);
  const looked = (revision: number) => { if (team) keepOpened(team, id, revision); };
  const box = useRef<HTMLDivElement>(null);
  const loaded = !!detail.data;
  useEffect(() => {
    if (step?.kind === "answer") box.current?.querySelector<HTMLElement>("[data-open-note] .btn")?.focus();
    if (step?.kind === "review") box.current?.focus();
  }, [step?.n, loaded]);
  const [fallback, setFallback] = useState<{ revision: number; view: ReturnType<typeof fallbackFor> } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [opening, setOpening] = useState<"reader" | "page">();
  const flight = useRef<object>();
  const [failedPage, showFailedPage] = useState<{ ref: ReviewRef; revision: number }>();
  const currentFailedPage = useRef<typeof failedPage>();
  const retryFrom = useRef<HTMLButtonElement>();
  const pageText = useRef<HTMLElement>(null);
  const setFailedPage = (page?: typeof failedPage) => { currentFailedPage.current = page; showFailedPage(page); };
  useLayoutEffect(() => {
    if (!fallback || !failedPage) return;
    const source = retryFrom.current;
    retryFrom.current = undefined;
    if (isOpen() && source?.isConnected && source.ownerDocument.hasFocus()
      && source.ownerDocument.activeElement === source) pageText.current?.focus();
    setFailedPage();
  }, [fallback, failedPage]);
  useLayoutEffect(() => () => { flight.current = undefined; }, []);
  const openRef = async (ref: ReviewRef, revision: number, retry?: NonNullable<typeof failedPage>) => {
    if (!isOpen() || flight.current || ref.reviewId !== id || ref.revision !== revision ||
        (retry && currentFailedPage.current !== retry)) return;
    const request = {};
    flight.current = request;
    const current = () => isOpen() && flight.current === request;
    setOpening(retry ? "page" : "reader");
    setError("");
    setNotice("");
    setFallback(null);
    if (!retry) setFailedPage();
    let readingPage = !!retry;
    try {
      if (!retry) {
        const r = await handOffReview((req) => mini.intents.send(req), ref);
        if (!current()) return;
        if (r === "opened") looked(revision);
        if (r === "pending") { setNotice("Reader is waiting for approval in Requests."); return; }
        if (r === "failed") { setError("Mini could not confirm that Reader opened this review."); return; }
        if (r !== "unavailable") return;
        readingPage = true;
        setOpening("page");
      }
      const page = await api.withFreshPortalReads(() => api.documentRevisionText(id, revision));
      if (!current()) return;
      if (page.review?.id !== id || page.review.projectId !== projectId) throw new Error("Portal returned a different document review.");
      if (page.revision.revision !== revision) throw new Error("Portal returned a different review revision.");
      if (!page.pages.some(p => p.page === ref.page)) throw new Error(`Portal did not include page ${ref.page} of this revision.`);
      if (retry) currentFailedPage.current = undefined;
      looked(revision);
      setFallback({ revision, view: fallbackFor(page, ref) });
    } catch (e) {
      if (current()) {
        retryFrom.current = undefined;
        setError(e instanceof Error ? e.message : String(e));
        if (readingPage) setFailedPage(retry ?? { ref, revision });
      }
    } finally {
      if (flight.current === request) { flight.current = undefined; setOpening(undefined); }
    }
  };
  const openNote = (n: ReviewNote) => {
    if (!isOpen() || flight.current) return;
    const ref = n.reference;
    if (ref.reviewId !== id || ref.revision !== n.revision || ref.commentId !== n.id ||
      ref.page !== n.anchor.page || (ref.quote ?? null) !== n.anchor.quote) {
      setFailedPage(); setFallback(null); setNotice(""); setError("This note does not match its Reader link. Reopen the review to check it again.");
      return;
    }
    return openRef(ref, n.revision);
  };
  const canWrite = !!team && !!room?.canWrite;
  return (
    <Async res={detail} rows={2}>
      {(d) => {
        const me = team?.me.id, author = !!d.review.canRevise, mine = st?.reviewers.find((r) => r.id === me);
        const form = canWrite && st && author && (step?.kind === "ask" || step?.kind === "tell" || step?.kind === "finish") ? step.kind : undefined;
        const next = st && me ? nextStep(st, me, author) : null;
        const decides = canWrite && !!st && (!!mine?.asked || (!author && !!(st.ask || mine)));
        const looks = !!mine?.asked || !author;
        const at = (n: ReviewNote) => d.comments.indexOf(n);
        const now = Date.now(), late = st && author && canWrite && !form ? lateOf(st, me ?? "", now) : [];
        const outcome = st ? outcomeOf(d, room, st) : null, made = d.comments.flatMap((n) => tasks?.get(n.id) ?? []);
        const note = (n: ReviewNote) => <NoteWithTask key={n.id} n={n} state={noteState(n)} fresh={!!team && !!first.current && !first.current.has(n.id) && n.author.id !== me} tasks={tasks && (tasks.get(n.id) ?? [])} openTask={openTask} detail={d} st={st} team={canWrite ? team : undefined} author={author} refresh={refresh}
          reader={<Button size="sm" kind="ghost" disabled={!!opening} label={`Open in Reader: note ${at(n) + 1}, revision ${n.revision}, page ${n.anchor.page}`} onClick={() => void openNote(n)}>Open in Reader</Button>} />;
        const own = team && !author ? d.comments.filter((n) => n.author.id === me) : [], rest = d.comments.filter((n) => !own.includes(n));
        const stays = (n: ReviewNote) => { const s = noteState(n); if (s.open) stay.current.add(n.id); else if (s.byId === me) stay.current.delete(n.id); return stay.current.has(n.id); };
        const openOnes = team ? rest.filter(stays) : rest, dealt = rest.filter((n) => !openOnes.includes(n));
        return (
        <div class="pt-doc-body" ref={box} tabIndex={-1}>
          {form === "finish" && team && st?.ask && <FinishBox team={team} detail={d} st={st} refresh={refresh} onClose={() => { onStep(undefined); box.current?.focus(); }} />}
          {form && form !== "finish" && team && st && <AskForm key={form} team={team} detail={d} st={st} refresh={refresh} tell={form === "tell" ? (next?.kind === "tell" ? next.people : st.reviewers.filter((r) => r.id !== me)) : undefined} onClose={() => onStep(undefined)} />}
          {late.length > 0 && team && st && <LateLine team={team} detail={d} st={st} refresh={refresh} late={late} now={now} />}
          {author && canWrite && !form && st?.ask && !st.closed && <p class="muted">{!late.length && <>{askedWords(st, me ?? "")} · {ago(Math.min(st.ask.at, ...st.reviewers.flatMap((r) => r.since ?? [])))} · </>}<LinkButton size="inline" onClick={() => onStep({ kind: "ask", n: (step?.n ?? 0) + 1 })}>Change who is asked…</LinkButton>
            {next?.kind !== "finish" && <>{"\u00a0· "}<LinkButton size="inline" onClick={() => onStep({ kind: "finish", n: (step?.n ?? 0) + 1 })}>Finish this review…</LinkButton></>}</p>}
          {author && canWrite && !form && st && !st.ask && next && next.kind !== "ask" && <p class="muted">Nobody has been asked to look yet. <LinkButton size="inline" onClick={() => onStep({ kind: "ask", n: (step?.n ?? 0) + 1 })}>Ask for a review…</LinkButton></p>}
          {outcome && <OutcomeCard title={d.review.title} o={outcome} tasks={tasks ? made : undefined} tasksFailed={!tasks && !!board.error} openTask={openTask}
            onAgain={author && canWrite && !form && !next ? () => onStep({ kind: "ask", n: (step?.n ?? 0) + 1 }) : undefined} />}
          {team && st && looks && opened !== undefined && <WhatChanged detail={d} st={st} from={Math.max(opened, mine?.seen ?? 0)} />}
          {/* A review with no notes yet is still openable: the latest revision, page 1 (ruling 30). */}
          <div class="pt-doc-acts"><Button size="sm" disabled={!!opening} onClick={() => void openRef({ reviewId: d.review.id, revision: d.review.latestRevision, page: 1 }, d.review.latestRevision)}>Open in Reader</Button></div>
          {decides && team && st && <Decide team={team} detail={d} st={st} refresh={refresh} />}
          {team && room && !room.canWrite && <p class="muted">You can read this review, but not answer it.</p>}
          {author && st && !st.closed && !next && st.reviewers.some((r) => r.look?.says === "changes") && <p class="muted">Change the document, then share the new revision from Reader. You can tell {st.reviewers.filter((r) => r.look?.says === "changes").map((r) => r.name).join(" and ")} here when it is ready.</p>}
          {d.comments.length === 0 && <div class="muted">No notes yet.</div>}
          {own.length > 0 && <div class="pt-doc-notes"><h4>Your notes</h4>{own.map(note)}</div>}
          {openOnes.length > 0 && <div class="pt-doc-notes">{own.length > 0 && <h4>Other notes</h4>}{openOnes.map(note)}</div>}
          {dealt.length > 0 && <details><summary>{plural(dealt.length, "note")} dealt with</summary><div class="pt-doc-notes">{dealt.map(note)}</div></details>}
          {canWrite && d.comments.length > 0 && <p class="muted">Everyone in the project can read notes and replies.</p>}
          {(opening || notice) && <p role="status" class="muted">
            {opening === "reader" ? "Checking Reader…" : opening === "page" ? "Reading page text…" : notice}
          </p>}
          {error && <div role="alert" class="muted">{error}</div>}
          {failedPage && <button key="retry-page" type="button" class="btn sm" aria-disabled={opening ? "true" : undefined}
            aria-busy={opening ? "true" : undefined} onClick={event => {
              // Keep the retry focusable while reading, but never allow a second exact request.
              if (!isOpen() || flight.current || currentFailedPage.current !== failedPage) return;
              const source = event.currentTarget;
              retryFrom.current = event.detail === 0 && source.ownerDocument.hasFocus()
                && source.ownerDocument.activeElement === source ? source : undefined;
              void openRef(failedPage.ref, failedPage.revision, failedPage);
            }}>Retry page text</button>}
          {fallback && (
            <section key="fallback-text" ref={pageText} tabIndex={-1} aria-label={`${fallback.view.hasText ? "Text of revision" : "Revision"} ${fallback.revision}, page ${fallback.view.page}`} class="pt-doc-page">
              <div class="muted">Reader isn’t available here. Revision {fallback.revision}, page {fallback.view.page}.</div>
              {fallback.view.hasText
                ? <p style={{ whiteSpace: "pre-wrap" }}>{fallback.view.before}{fallback.view.quote && <mark>{fallback.view.quote}</mark>}{fallback.view.after}</p>
                : <p>This page has no text layer. A PDF reader is needed to see the original page.</p>}
            </section>
          )}
        </div>
        );
      }}
    </Async>
  );
}
