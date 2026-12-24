// Stand-up to check-in (Labs): the part of a walk's summary that opens a small form in place, says where the check-in goes,
// and posts it on a press. What was typed and what became of it live in useWalkPost.ts, so leaving this loses neither.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, ErrorNote, Segmented, useFocusScope } from "@mini/kit";
import { explain } from "./core";
import type { Ctx, Person } from "./core";
import { checkinsHere, useWalkPost } from "./useWalkPost";
import type { WalkPostUse } from "./useWalkPost";
import type { Stop } from "./walk";
import { CHECKIN_APP, HEALTHS, PARTS, placeWords, postedWords, prefill, tooLong } from "./walkPost";
import type { Health, Place } from "./walkPost";

export interface WalkCheckinProps {
  ctx: Ctx;
  /** What the project is called, when the board is a project's. */
  project?: string;
  /** When this walk began. */
  walk: number;
  stops: Stop[]; people: Person[]; meId: string; personal: boolean; today: string;
  /** What "lately" goes back to, in words. */
  since: string;
}

const openCheckins = () => {
  try { mini.ui.openView({ app: CHECKIN_APP, view: "main" }); }
  catch (e) { mini.ui.toastError(`Could not open Check-ins. ${explain(e)}`); }
};

export function WalkCheckin(p: WalkCheckinProps) {
  const place: Place = p.personal ? { kind: "personal" } : p.ctx.project ? { kind: "project", name: p.project } : { kind: "workspace" };
  const me = p.people.find((x) => x.id === p.meId)?.name;
  const post = useWalkPost({ ctx: p.ctx, place, me }, p.walk, () => prefill(p));
  const opener = useRef<HTMLDivElement>(null), said = useRef<HTMLDivElement>(null);
  // The form, and the button in it that was pressed, go once it is posted: the keyboard goes to what says so.
  const was = useRef(post.phase);
  useEffect(() => {
    if (post.phase === "posted" && was.current !== "posted" && document.activeElement === document.body) said.current?.focus({ preventScroll: true });
    was.current = post.phase;
  }, [post.phase]);
  const close = () => { post.show(false); opener.current?.querySelector("button")?.focus(); };

  if (post.phase === "posted") {
    return (
      <div ref={said} class="wb-ci-said" role="status" tabIndex={-1}>
        <span>{postedWords(place)}</span>
        <Button size="sm" onClick={openCheckins}>Open Check-ins</Button>
      </div>
    );
  }
  return (
    <>
      <div ref={opener}><Button expanded={post.open} onClick={() => (post.open ? close() : post.show(true))}>Post as a check-in…</Button></div>
      {post.open && <Form post={post} place={place} since={p.since} onClose={close} />}
    </>
  );
}

function Form({ post, place, since, onClose }: { post: WalkPostUse; place: Place; since: string; onClose: () => void }) {
  const box = useRef<HTMLElement>(null), id = useId();
  useFocusScope(box, { onEscape: onClose, first: "textarea,button", restore: false });
  const [here, setHere] = useState<boolean | null>(null);
  useEffect(() => { let live = true; void checkinsHere().then((v) => { if (live) setHere(v); }); return () => { live = false; }; }, []);
  const nowhere = here === false && post.phase === "idle";
  useEffect(() => { if (nowhere) box.current?.querySelector("button")?.focus(); }, [nowhere]); // the box that had the keyboard is gone
  const sending = post.phase === "sending", asking = post.phase === "asking", unsure = post.phase === "unsure";
  const held = sending || asking || (unsure && !post.over);
  const long = tooLong(post.words, place.kind === "project");

  if (nowhere) {
    return (
      <section ref={box} class="wb-ci" aria-label="Check-in from this walk">
        <p role="status">Check-ins is not installed here, or it is turned off, so there is nowhere to post this.</p>
        <div class="wb-ci-go"><Button onClick={onClose}>Close</Button></div>
      </section>
    );
  }
  return (
    <section ref={box} class="wb-ci" aria-label="Check-in from this walk">
      <p id={`${id}-w`} class="wb-ci-where">{placeWords(place)}</p>
      {post.carried && <p class="wb-ci-row muted"><span>Holds what you wrote in an earlier walk.</span><Button size="sm" kind="ghost" onClick={post.restart}>Fill in from this walk</Button></p>}
      <div class="wb-ci-parts">
        {PARTS.map((part) => (
          <div key={part.id}>
            <label class="lbl" for={`${id}-${part.id}`}>{part.title}</label>
            <textarea id={`${id}-${part.id}`} class="inp notes" rows={6} placeholder="None" readOnly={held} value={post.words[part.id]} aria-describedby={part.id === "done" ? `${id}-d` : undefined}
              onInput={(e) => post.type(part.id, e.currentTarget.value)} />
            {part.id === "done" && <p id={`${id}-d`} class="hint">Finished tasks that changed since {since}. An edit counts too, so look them over.</p>}
          </div>
        ))}
      </div>
      <fieldset class="wb-ci-how" disabled={held}>
        <legend class="lbl">How is it going?</legend>
        <Segmented<Health | ""> kind="choice" label="How is it going?" items={[...HEALTHS]} value={post.health} onChange={(v) => { if (v) post.choose(v); }} />
      </fieldset>
      {unsure && <p class="wb-ci-note" role="status">{post.over
        ? "Mini could not confirm this check-in, so it may already be posted. Look in Check-ins first: posting again could make a second one."
        : "Mini did not hear back, so this check-in may already be posted. Check again finds out. It posts it if it never went out, and never twice."}</p>}
      {asking && <p class="wb-ci-note" role="status">Waiting for your OK in Requests. It is posted once you allow it there.</p>}
      {post.problem ? <ErrorNote error={post.problem} /> : <ErrorNote quiet error={long} />}
      <div class="wb-ci-go">
        {unsure
          ? <>
            <Button kind="primary" onClick={post.check}>Check again</Button>
            <Button onClick={openCheckins}>Open Check-ins</Button>
            {post.over && <Button kind="ghost" onClick={post.send}>Post again</Button>}
          </>
          : <Button kind="primary" busy={sending || asking} describedBy={`${id}-w`} onClick={post.send}>{sending ? "Posting…" : asking ? "Waiting…" : "Post check-in"}</Button>}
        <Button kind="ghost" onClick={onClose}>Close</Button>
      </div>
    </section>
  );
}
