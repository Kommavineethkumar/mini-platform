// Who has looked at this review (Labs: the Reader's `labsReviewMarks`; docs/design/review-looks.md): the part of the review panel
// that says who was asked, what each person said about which revision, and where a person gives their own answer. Fetched with
// the switch on, for a review of the project in front.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, LinkButton, peerHue, peerShape, useListMotion, useMakesRoom } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useSteady } from "../live/panelHooks";
import { didReview } from "../live/useSharedReview";
import type { Note, ReviewClient, ReviewView } from "../review";
import { stillOpen } from "../tasks/resolve";
import { hueOf } from "../team/model";
import { AskDialog } from "./AskDialog";
import { type LineDraft, lineUnsent } from "./line";
import { answerOp, askOp, factsOf, LIMITS, type Look, NOT_YET, overdue, readLooks, roundDay, SAYS, type Says, summaryWords, tally } from "./model";
import { useLooksRoom, useLooksScope, useManagers, useToday, why } from "./useLooks";

const ICON: Record<Says | "none", string> = { good: "check", changes: "edit", none: "clock" };

export interface LooksProps {
  client: ReviewClient;
  view: ReviewView;
  /** The revision on screen. */
  revision: number;
  /** How many comments nobody has resolved; undefined while that cannot be told. */
  open?: number;
  /** Go to a comment of the revision on screen, or show the row of another one. */
  onNote(note: Note): void;
  /** Kept by the panel, so that it is still there after the form was away: offline, or while another revision opens. */
  draft: LineDraft | null;
  onDraft(draft: LineDraft | null): void;
}

export function Looks(p: LooksProps) {
  const { review } = p.view;
  const scope = useLooksScope(review.projectId);
  const room = useLooksRoom(scope);
  const today = useToday();
  const facts = useMemo(() => factsOf(p.view), [p.view]);
  const first = room ? readLooks(room.entries, facts) : undefined;
  const managers = useManagers(p.client, { project: review.projectId, workspace: review.workspaceId, org: review.orgId }, !!first?.unsure.length);
  const looks = room && managers ? readLooks(room.entries, facts, managers) : first;
  const [asking, setAsking] = useState(false);
  /** The line being written, or null. One begun for an earlier revision and never changed was only a look at the old answer. */
  const line = p.draft && (p.draft.rev === review.latestRevision || lineUnsent(p.draft)) ? p.draft.text : null;
  const lost = lineUnsent(p.draft) ? p.draft?.text.trim() : "";
  /** The form was asked for just now: only then does it take the keyboard. */
  const opened = useRef(false);
  const [error, setError] = useState("");
  const busy = useRef(false), here = useRef(true);
  useEffect(() => () => { here.current = false; }, []);

  const round = looks?.round, says = round ? summaryWords(round, room?.me.id) : "";
  const root = useRef<HTMLElement>(null), body = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => { body.current = root.current?.closest<HTMLElement>(".side-body") ?? null; });
  useSteady(body, `${room?.state}/${says}/${round?.closed}/${looks?.others.length}/${looks?.earlier.length}/${round?.people.map((x) => x.look?.line).join()}`);

  // What was pressed may be gone once its press has gone through: the keyboard stays in this section.
  const answers = useRef<HTMLDivElement>(null), draft = useRef(p.draft);
  draft.current = p.draft;
  const [done, setDone] = useState(0);
  const mine = round && [...round.people.flatMap((x) => x.look ?? []), ...looks.others].find((l) => l.id === room?.me.id);
  // Asking puts the list there, an answer makes its row longer and changes what can be pressed next, and the form for what needs
  // changing opens in their place: what is under each follows. A teammate's answer is simply there.
  const list = useRef<HTMLUListElement>(null);
  useMakesRoom(root, round ? "round" : "", ":scope > :is(.look-sum, .look-list)");
  useListMotion(list, round?.people.map((x) => x.id) ?? [], { layout: round?.people.map((x) => `${x.look?.says}${x.look?.line}`).join() ?? "", selector: ":scope > .look-row" });
  useMakesRoom(answers, line !== null ? "form" : `acts ${mine?.says}`, ":scope > :is(.look-form, .look-acts)");
  const finished = () => setDone((n) => n + 1);
  useLayoutEffect(() => {
    const doc = root.current?.ownerDocument;
    if (!done || !doc || (doc.activeElement && doc.activeElement !== doc.body)) return;
    (answers.current?.querySelector<HTMLElement>("button") ?? root.current?.querySelector<HTMLElement>(".look-acts button"))?.focus({ preventScroll: true });
  }, [done]);
  useEffect(() => { setAsking(false); setError(""); }, [review.id, scope?.key]);

  if (!room || !looks) return null;
  const { me } = room, may = review.canRevise, latest = review.latestRevision;
  if (!round && !may) return null;
  /** False when an earlier press is still on its way: this one was not sent, and nothing may act as if it was. */
  const send = async (op: Parameters<typeof room.send>[0]): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    setError("");
    try { await room.send(op); return true; }
    catch (e) { setError(why(e)); throw e; }
    finally { busy.current = false; finished(); }
  };
  const answer = (s: Says | null, words = "") => {
    const hash = facts.hashes?.get(latest), had = draft.current;
    if (s && !hash) return Promise.resolve();
    return send((entries) => answerOp(entries, me, review.id, latest, s && hash ? { hash, says: s, line: words } : null)).then((sent) => {
      if (!sent) return;
      // Typed on, or begun, while the answer was on its way: those words are not sent yet, and stay.
      if (s === "changes" ? (draft.current?.text ?? words) === words : draft.current === had) p.onDraft(null);
      else if (s === "changes" && draft.current) p.onDraft({ ...draft.current, was: words, rev: latest });
      finished();
      if (here.current) didReview(s === "good" ? "said it looks good" : s ? "said it needs changes" : "took back an answer");
    }, () => {});
  };

  const t = round && tally(round), day = round ? roundDay(round, today) : "";
  const asked = !!round?.people.some((x) => x.id === me.id);
  const mayAnswer = !!round && !round.closed && room.canWrite && (asked || !!mine || (round.by !== me.id && !facts.sharers.has(me.id)));
  const words = (l: Look | undefined, name: string, id: string) => {
    const notes = l ? p.view.comments.filter((n) => n.author.id === id && n.revision === l.rev) : [], [firstNote] = notes;
    return (
      <>
        <span class="look-says" data-says={l?.says ?? "none"}><Icon name={ICON[l?.says ?? "none"]} size={12} />{l ? SAYS[l.says] : NOT_YET}{l?.pending && room.state === "away" ? " (not sent yet)" : ""}</span>
        {l?.line && <span class="look-line">{l.line}</span>}
        {l?.says === "changes" && firstNote && <span class="look-line"><LinkButton size="inline" onClick={() => p.onNote(firstNote)}>
          Show {id === me.id ? "your" : `${name}’s`} {notes.length === 1 ? "comment" : `${notes.length} comments`}</LinkButton></span>}
      </>
    );
  };
  const row = (x: { id: string; name: string; look?: Look }) => (
    <li key={x.id} class="look-row">
      <span class="peer-chip" data-peer-hue={peerHue(hueOf(x.id))} aria-hidden="true"><span class="peer-glyph">{peerShape(hueOf(x.id))}</span></span>
      <span class="look-body"><span class="look-name">{x.id === me.id ? `${x.name} (you)` : x.name}</span>{words(x.look, x.name, x.id)}</span>
    </li>
  );

  return (
    <section class="looks" aria-labelledby="looks-h" ref={root}>
      <h3 class="notes-h" id="looks-h">Who has looked</h3>
      {round && t ? (
        <>
          <p class="look-sum" role="status"><b>{says}.</b>{day && <> <span class="look-day" data-late={overdue(round.day, today) || undefined}>{overdue(round.day, today) && <Icon name="warn" size={12} />}{day}.</span></>}</p>
          <p class="note-status">{round.closed ? `Closed by ${round.by === me.id ? "you" : round.byName}, for revision ${round.rev}.` : `Asked by ${round.by === me.id ? "you" : round.byName}, for revision ${round.rev}.`}</p>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul ref={list} role="list" class="look-list" aria-label="Asked to look">{round.people.map(row)}</ul>
          {/* biome-ignore lint/a11y/noRedundantRoles: as above */}
          {looks.others.length > 0 && <><p class="note-status">Also looked, without being asked:</p><ul role="list" class="look-list" aria-label="Also looked">{looks.others.map((l) => row({ ...l, look: l }))}</ul></>}
        </>
      ) : room.state === "live" && <p class="note-status">Nobody has been asked to look yet.</p>}
      {room.state === "away" && <p class="note-status" role="status">{round ? "You are offline. This is what your Mini saw last." : "Reader cannot tell right now who has looked. It tries again by itself."}</p>}
      {round && !round.closed && room.state === "live" && room.onlyLooks && <p class="note-status">You can see the answers here, but not give one.</p>}

      {mayAnswer && (p.revision !== latest
        ? !mine && <p class="note-status">Open revision {latest} to say how it looks.</p>
        : (
          <div class="look-mine" ref={answers}>
            <p class="note-status">{mine ? `Your answer for revision ${latest}: ${SAYS[mine.says].toLowerCase()}.` : `Have you read revision ${latest}? Everyone in ${room.where} sees your answer.`}</p>
            {/* Said before and after "Looks good", which goes through all the same. */}
            {!!p.open && mine?.says !== "changes" && <p class="note-status" role="status">{stillOpen(p.open)}</p>}
            {line !== null ? <ChangesForm opened={opened} line={line} onLine={(text) => p.onDraft({ text, was: p.draft?.was ?? "", rev: p.draft?.rev ?? latest })} onSend={() => answer("changes", line)} onCancel={() => { p.onDraft(null); finished(); }} /> : (
              <div class="look-acts">
                {mine?.says !== "good" && <Button size="sm" icon="check" onClick={() => void answer("good")}>Looks good</Button>}
                <Button size="sm" icon="edit" onClick={() => { opened.current = true; p.onDraft({ text: mine?.line ?? "", was: mine?.line ?? "", rev: latest }); }}>{mine?.says === "changes" ? "Edit your line…" : "Needs changes…"}</Button>
                {mine && <LinkButton size="inline" onClick={() => void answer(null)}>Take back</LinkButton>}
              </div>
            )}
          </div>
        ))}

      {/* The round was closed while its answer was being written: the words are shown until the person is done with them. */}
      {round?.closed && lost && (
        <div class="look-mine">
          <p class="note-status" role="status">Your answer was not sent, because this round was closed:</p>
          <p class="look-line">{lost}</p>
          <div class="look-acts">
            <Button size="sm" icon="copy" onClick={() => void navigator.clipboard.writeText(lost).then(() => mini.ui.toast("Copied"), () => mini.ui.toastError("This could not be copied. Select the words and copy them."))}>Copy</Button>
            <LinkButton size="inline" onClick={() => { p.onDraft(null); finished(); }}>Put away</LinkButton>
          </div>
        </div>
      )}

      {may && room.canWrite && (
        <div class="look-acts">
          {!round || round.closed
            ? <Button size="sm" icon="users" onClick={() => setAsking(true)}>{round ? "Ask again…" : "Ask teammates to look…"}</Button>
            : <>
              <Button size="sm" kind={t?.allGood ? "primary" : undefined} onClick={() => void send(() => askOp(me, review.id, round.people, round.day, latest)).catch(() => {})}>Close this round</Button>
              <LinkButton size="inline" onClick={() => setAsking(true)}>Change who is asked…</LinkButton>
            </>}
        </div>
      )}
      {error && <p class="err-line" role="alert">{error}</p>}
      {looks.earlier.length > 0 && (
        <details>
          <summary>Answers to earlier revisions ({looks.earlier.length})</summary>
          {/* biome-ignore lint/a11y/noRedundantRoles: as above */}
          <ul role="list" class="look-list">{looks.earlier.map((l) => (
            <li key={`${l.id}/${l.rev}`} class="look-row"><span class="look-body"><span class="look-name">{l.name}, for revision {l.rev}</span>{words(l, l.name, l.id)}</span></li>
          ))}</ul>
        </details>
      )}
      {asking && <AskDialog room={room} client={p.client} view={p.view} round={round} today={today} onClose={() => { setAsking(false); finished(); }} />}
    </section>
  );
}

function ChangesForm(p: { opened: { current: boolean }; line: string; onLine(line: string): void; onSend(): Promise<void>; onCancel(): void }) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (p.opened.current) field.current?.focus(); p.opened.current = false; }, []);
  return (
    <form class="look-form" onSubmit={(e) => { e.preventDefault(); void p.onSend(); }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        e.stopPropagation();
        p.onCancel();
      }}>
      <label for="look-line">What needs changing (optional)</label>
      <input id="look-line" ref={field} class="inp" value={p.line} maxLength={LIMITS.line} placeholder="See my comments on page 2" onInput={(e) => p.onLine(e.currentTarget.value)} />
      <div class="look-acts">
        <Button size="sm" kind="primary" type="submit">Say it needs changes</Button>
        <Button size="sm" kind="ghost" onClick={p.onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
