// One go at rewording: choosing how, waiting, and the new words shown over the old ones where they stand. Nothing is sent before
// a choice is pressed, and nothing in the note changes before its main button is. The note can be written in elsewhere meanwhile:
// the words are followed, and when they themselves change the go ends and says so.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Portal, Spinner, formatShortcut } from "@mini/kit";
import { mini } from "@mini/sdk";
import { complete } from "../ask/complete";
import { modelTrouble } from "../ask/trouble";
import { applyEdit } from "../insert/textEdit";
import { keepInView } from "../placeView";
import { dayOf } from "../todos/model";
import type { Announce, Ref } from "../ui/types";
import { CHOICES, OWN, TOKENS, makesWhole, promptFor, readReply, wireFor, type Choice, type Read } from "./ask";
import { factsOf } from "./checks";
import { MOST, planOf } from "./plan";
import { ReviewCard } from "./ReviewCard";
import { belowEdit, follow, replaceEdit } from "./spot";
import { useBeside, usePlaces, type Box } from "./usePlaces";
import { WayPicker } from "./WayPicker";
import "./reword.css";

export interface ReworderProps {
  taRef: Ref<HTMLTextAreaElement | null>;
  /** The note as last drawn; what is in the box now can be a letter ahead. */
  text: string;
  from: number; to: number;
  announce: Announce;
  onEnd: () => void;
}
type Ready = Extract<Read, { ok: true }>;
type Phase =
  | { at: "choose" }
  | { at: "asking"; choice: Choice }
  /** `text`: the note as it was sent, which the changes are places in. */
  | { at: "review"; choice: Choice; text: string; ready: Ready }
  | { at: "said"; words: string; again?: Choice };

const chars = (n: number) => n.toLocaleString();

export function Reworder({ taRef, text, from, to, announce, onEnd }: ReworderProps) {
  const box = () => taRef.current;
  const start = useMemo(() => {
    const now = box()?.value ?? text, plan = planOf(now, from, to);
    const no = !plan ? "There are no words to change here. Links, tags, pictures and code are left as they are."
      : plan.to - plan.from > MOST ? `You chose ${chars(plan.to - plan.from)} characters. Up to ${chars(MOST)} can be reworded at once, which is about two pages.` : "";
    return { now, from: plan?.from ?? from, to: plan?.to ?? to, plan, no };
  }, []);
  const [phase, setPhase] = useState<Phase>(start.no ? { at: "said", words: start.no } : { at: "choose" });
  /** Where the words are now, in the text they were last looked for in. */
  const spot = useRef({ text: start.now, from: start.from, to: start.to });
  const [place, setPlace] = useState({ from: start.from, to: start.to });
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
  const wish = useRef("");
  const request = useRef<AbortController | null>(null);
  const float = useRef<HTMLDivElement | null>(null);
  const review = phase.at === "review" ? phase : null;
  useEffect(() => () => request.current?.abort(), []);

  const end = (back = true) => {
    request.current?.abort();
    if (back) { const ta = box(), { from: a, to: b } = spot.current; if (ta && !ta.disabled) { ta.focus({ preventScroll: true }); if (ta.value === spot.current.text) ta.setSelectionRange(a, b); } }
    onEnd();
  };
  /** Follow the words into the text as it is now; false when they changed, which ends this go. */
  const found = (): boolean => {
    const now = box()?.value ?? text, was = spot.current, next = follow(was.text, now, was.from, was.to);
    if (!next) {
      const waiting = phase.at === "asking" || phase.at === "review";
      end(false);
      if (waiting) { const words = "The words you chose have changed, so the new ones were dropped."; announce(words); void mini.ui.toast(words); }
      return false;
    }
    spot.current = { text: now, ...next };
    if (next.from !== place.from || next.to !== place.to) setPlace(next);
    return true;
  };
  useLayoutEffect(() => { found(); }, [text]);

  /** The keyboard is in what floats here, or was in the last step, which has gone. */
  const inside = () => { const at = document.activeElement; return !at || at === document.body || !!float.current?.contains(at); };
  /** Move the keyboard to the next step only when it was in the last one: someone writing elsewhere is left alone. */
  const [landing, setLanding] = useState(true);
  const run = async (choice: Choice, again = false) => {
    if (!found()) return;
    const note = spot.current.text, plan = planOf(note, spot.current.from, spot.current.to);
    if (!plan) return;
    request.current?.abort();
    const abort = new AbortController(), whole = makesWhole(choice.id, plan), wire = wireFor(note, plan, choice.id);
    request.current = abort;
    const live = () => request.current === abort && !abort.signal.aborted;
    setLanding(true); setLeft(new Set()); setPhase({ at: "asking", choice });
    announce(`${choice.doing}.`);
    const say = (words: string) => { setLanding(inside()); setPhase({ at: "said", words, again: choice }); announce(words); };
    try {
      const { text: reply, cut } = await complete(promptFor(wire, plan, choice, wish.current, again), TOKENS, abort.signal);
      if (!live()) return;
      const read = readReply(reply, cut, note, plan, wire, choice.id);
      if (!read.ok) { say(read.why === "cut" ? "Your model's answer was cut off before it was finished. Choose fewer words, or ask again." : "Your model's answer could not be read. Ask again, or choose fewer words."); return; }
      if (!read.changes.length) { say(choice.id === "fix" ? "No mistakes were found." : "Your model left these words as they are."); return; }
      if (!found()) return;
      // A list out of the middle of a line takes the space around the words with it: that is followed from here on.
      if (whole && (read.from !== plan.from || read.to !== plan.to)) {
        const next = follow(note, spot.current.text, read.from, read.to);
        if (!next) { say("The words around these have changed meanwhile. Ask again."); return; }
        spot.current = { ...spot.current, ...next }; setPlace(next);
      }
      setLanding(inside());
      setPhase({ at: "review", choice, text: note, ready: read });
    } catch (e) {
      if (live()) say(modelTrouble(e).why);
    } finally { if (request.current === abort) request.current = null; }
  };
  const stop = () => { end(); announce("Stopped. Nothing was changed."); };

  const today = dayOf(new Date());
  const kept = useMemo(() => (review ? review.ready.changes.filter((_c, i) => !left.has(i)) : []), [review, left]);
  const facts = useMemo(() => (review ? factsOf(review.text, review.ready.from, review.ready.to, kept, wish.current, today).map((f) => ({ ...f, at: f.at < 0 ? -1 : review.ready.changes.indexOf(kept[f.at] as Ready["changes"][number]) })) : []), [review, kept, today]);
  const take = (below: boolean) => {
    if (!review || !found()) return;
    const ta = box();
    if (!ta || ta.readOnly || ta.disabled) return;
    const by = spot.current.from - review.ready.from, now = spot.current.text;
    const edit = below ? belowEdit(now, review.ready.from, review.ready.to, kept, by) : replaceEdit(now, review.ready.to, kept, by);
    const top = ta.scrollTop;
    onEnd();
    if (!edit) return;
    applyEdit(ta, edit);
    ta.scrollTop = top;
    keepInView(ta, edit.selTo);
    announce(`${below ? "Added below" : review.choice.id === "fix" ? "Corrected" : "Replaced"}. ${formatShortcut("Mod+Z")} takes it back.`);
  };

  // Alt+F10 comes here from the text, as it goes to the bars; Escape with the keyboard in the text is the text's own.
  useEffect(() => {
    const ta = box();
    if (!ta) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F10" || !e.altKey || e.defaultPrevented) return;
      const first = float.current?.querySelector<HTMLElement>("[data-first]") ?? float.current?.querySelector<HTMLElement>("button:not(:disabled)");
      if (!first) return;
      e.preventDefault(); e.stopPropagation();
      first.focus({ preventScroll: true });
    };
    ta.addEventListener("keydown", onKey, true);
    return () => ta.removeEventListener("keydown", onKey, true);
  }, []);

  const now = spot.current.text;
  if (review) {
    return (
      <ReviewCard cardRef={float} taRef={taRef} text={now} by={place.from - review.ready.from} was={review.text} from={review.ready.from} to={review.ready.to} changes={review.ready.changes} left={left}
        fix={review.choice.id === "fix"} title={review.choice.id === "own" ? wish.current : review.choice.label} facts={facts} landing={landing} announce={announce}
        onTurn={(i) => setLeft((s) => { const n = new Set(s); if (!n.delete(i)) n.add(i); return n; })}
        onTake={() => take(false)} onBelow={start.plan?.table ? undefined : () => take(true)} onAgain={() => void run(review.choice, true)} onLeave={() => { end(); announce("Left as it was."); }} />
    );
  }
  return (
    <Beside key={phase.at} floatRef={float} taRef={taRef} text={now} from={place.from} to={place.to} name={phase.at === "choose" ? "Reword" : "Rewording"} landing={landing}
      onEscape={phase.at === "asking" ? stop : () => end()} onOut={phase.at === "asking" ? undefined : () => end(false)}>
      {phase.at === "choose" && <WayPicker choices={CHOICES.filter((c) => c.id !== "list" || !start.plan?.table)} onPick={(c) => void run(c)} onWish={(w) => { wish.current = w; void run(OWN); }} />}
      {phase.at === "asking" && <div class="reword-wait"><Spinner label="" /><span>{phase.choice.doing}…</span><Button size="sm" kind="ghost" onClick={stop}>Stop</Button></div>}
      {phase.at === "said" && (
        <div class="reword-said">
          <p>{phase.words}</p>
          <div class="reword-acts">
            {phase.again && <Button size="sm" onClick={() => void run(phase.again as Choice)}>Ask again</Button>}
            <Button size="sm" kind="ghost" onClick={() => end()}>Close</Button>
          </div>
        </div>
      )}
    </Beside>
  );
}

/** Something small beside the words, which stay marked while the keyboard is in it. */
function Beside({ floatRef, taRef, text, from, to, name, landing, onEscape, onOut, children }: {
  floatRef: Ref<HTMLDivElement | null>; taRef: Ref<HTMLTextAreaElement | null>; text: string; from: number; to: number; name: string; landing: boolean;
  onEscape: () => void; /** The keyboard or a press went somewhere else. */ onOut?: () => void; children: preact.ComponentChildren;
}) {
  const places = usePlaces(taRef, true, text, from, to);
  const { ref, style } = useBeside(places, name);
  const ready = style.visibility !== "hidden";
  useLayoutEffect(() => { if (ready && landing) (ref.current?.querySelector<HTMLElement>("button:not(:disabled)"))?.focus({ preventScroll: true }); }, [ready]);
  const out = useRef(onOut);
  out.current = onOut;
  useEffect(() => {
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) out.current?.(); };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, []);
  return (
    <Portal>
      {places && <Held frame={places.frame} words={places.words} />}
      <div ref={(el) => { ref.current = el; floatRef.current = el; }} class="reword-beside" role="dialog" aria-label={name} style={style}
        onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onEscape(); } }}>
        {children}
      </div>
    </Portal>
  );
}

/** The chosen words, marked: the box does not show what is chosen while the keyboard is elsewhere. */
function Held({ frame, words }: { frame: Box; words: readonly Box[] }) {
  return <div class="reword-stage held" style={frame} aria-hidden="true">{words.slice(0, 200).map((b, i) => <span key={i} class="reword-held" style={b} />)}</div>;
}
