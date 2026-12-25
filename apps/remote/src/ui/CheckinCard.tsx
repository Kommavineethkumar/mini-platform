// "Check-in" on the paired phone: a check-in for the project that is in front on the computer, started from the person's own tasks. One
// row until it is pressed. Only on a paired phone. The computer drafts and posts. The pure part is ../checkinpad.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Segmented, TextArea } from "@mini/kit";
import { CHECKIN_TEXT_MAX, HEALTHS, PARTS, saysNothing, type CheckinDigest, type CheckinWire, type Health, type Words } from "../checkinpad";
import type { RemoteCommandResult } from "../protocol";
import { newCmdId } from "../runcard";
import { usePress } from "./usePress";
import { useKept } from "./kept";

export interface CheckinCardProps {
  /** What the computer publishes; null when no project of a team is in front. */
  digest: CheckinDigest | null;
  /** The link to the computer is up now. */
  online: boolean;
  send(params: CheckinWire): Promise<RemoteCommandResult>;
  haptic?(): void;
  /** Test hook: a press's id. */
  newId?: () => string;
}

/** It was paired with less than full access. */
const MAY_NOT = "This phone may not do that. Connect it again with full access to check in from it.";
const LABEL: Words = { done: "Completed", next: "Up next", blockers: "Blockers" };

/** What the person changed. The rest is the draft's. */
type Mine = Partial<Words & { health: Health }>;

export function CheckinCard({ digest, online, send, haptic, newId = newCmdId }: CheckinCardProps) {
  const [open, setOpen] = useKept("checkin:open", "");
  /** By project: what was written for one is never shown, or posted, for another. */
  const [written, setWritten] = useKept<Record<string, Mine>>("checkin", {});
  const [asked, setAsked] = useKept("checkin:draft", "");
  const box = useRef<HTMLElement>(null);
  const { busy, done, said, press } = usePress({ card: "checkin", last: digest?.last, online, newId, mayNot: MAY_NOT });
  const place = digest?.place ?? "", writing = !!place && open === place;
  useEffect(() => {
    if (!done || done === asked) return;
    setOpen("");
    setWritten(({ [place]: _, ...rest }) => rest);
  }, [done]);
  // What was pressed is gone: focus goes to what took its place.
  const was = useRef(writing);
  useEffect(() => {
    if (was.current === writing) return;
    was.current = writing;
    box.current?.querySelector<HTMLElement>(writing ? "textarea" : "button:not(:disabled)")?.focus({ preventScroll: true });
  }, [writing]);
  if (!digest) return null;

  const mine = written[place] ?? {}, draft = digest.draft;
  const form = { done: "", next: "", blockers: "", health: "on_track" as Health, ...draft, ...mine };
  const change = (over: Mine) => setWritten((all) => ({ ...all, [place]: { ...all[place], ...over } }));
  const drafting = busy && !draft;
  const show = () => {
    haptic?.();
    setOpen(place);
    if (online && !draft) press((cmd) => { setAsked(cmd); return send({ checkin: 1, place, cmd, press: "draft" }); });
  };
  const post = () => {
    if (!online || busy || saysNothing(form)) return;
    haptic?.();
    press((cmd) => send({ checkin: 1, place, cmd, press: "post", done: form.done.trim(), next: form.next.trim(), blockers: form.blockers.trim(), health: form.health }));
  };
  return (
    <section class="deck-sec ms ci" aria-labelledby="ci-h" ref={box} onKeyDown={(e) => { if (writing && e.key === "Escape" && !e.isComposing) { e.stopPropagation(); setOpen(""); } }}>
      <div class="ms-top">
        <div>
          <h2 id="ci-h" class="m-h">Check-in</h2>
          {!writing && digest.where && <p class="mt-here">{digest.where}</p>}
        </div>
        <button type="button" class="tb-btn" aria-expanded={writing} disabled={!writing && !online} onClick={writing ? () => setOpen("") : show}>{writing ? "Close" : Object.keys(mine).length ? "Go on writing" : "Write one"}</button>
      </div>
      {writing && (
        <form class="ms-form" onSubmit={(e) => { e.preventDefault(); post(); }}>
          <p>{drafting ? "Reading your tasks for a first draft" : draft?.from || "In your own words"}</p>
          {PARTS.map((p) => <TextArea key={p} label={LABEL[p]} rows={p === "next" ? 3 : 2} value={form[p]} maxLength={CHECKIN_TEXT_MAX} disabled={busy && !drafting} onInput={(v) => change({ [p]: v })} />)}
          <Segmented kind="choice" label="How the project is doing" items={[...HEALTHS]} value={form.health} onChange={(health) => { if (!busy || drafting) change({ health }); }} />
          <p>Everyone in {digest.where || "this project"} can read it.</p>
          <div class="ms-do"><Button type="submit" kind="primary" busy={busy && !drafting} disabled={!online || busy || saysNothing(form)}>Post</Button></div>
        </form>
      )}
      <p class="pp-said" role="status">{said}</p>
    </section>
  );
}
