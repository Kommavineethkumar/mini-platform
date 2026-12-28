// Words that are not (only) a question: a note, a task or an event is one press away, for what the person types here and for what they
// just said. The rule that picks is the one behind the Dashboard's "Write it down" (@mini/sdk/write-down), and none of the three needs a
// model: the words go through Mini's own hand-off, and Mini says where they went, with Open.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, IconButton, mayWriteHere, useMakesRoom } from "@mini/kit";
import { emptyVoiceSession } from "@mini/sdk/voice-session";
import { DEST, DESTS, dataFor, firstLine, isLong, suggest, tooLong, whenIn, type Dest, type When } from "@mini/sdk/write-down";
import { askProblem, canAsk, TOO_LONG, type AskResult } from "../core/ownCalls";
import { COPIED, COPY_FAILED, COPY_LABEL, copyWords } from "../core/liveBits";
import { ChangedLine } from "../words/ChangedLine";
import { joined, shownIn, textOf, type Take } from "../words/take";
import { sendTo } from "./sendTo";
import { useDictation, type Speech } from "./useDictation";
import type { Place } from "@mini/sdk/dictation";
import "./writeDown.css";

type Kept = Exclude<Dest, "ask">;
/** The place whose writing style each of them has. */
const PLACE: Record<Dest, Place> = { ask: "agent", note: "notes", task: "board", event: "board" };
const KEPT = DESTS.filter((d): d is Kept => d !== "ask");
/** A task is the team's own, so it is no place for words of somebody who may only look here. A note and an event are their own. */
const offered = (d: Dest): boolean => d !== "task" || mayWriteHere(mini);
/** What is said when it did not go, "" when it did or the person changed their mind. `none`: no app here takes it. */
interface Went { ok: boolean; said: string; none?: boolean }

export async function keepAs(to: Kept, text: string, now = Date.now(), request?: (to: Kept) => { intent: string; data: Record<string, unknown> }): Promise<Went> {
  const long = tooLong(to, text);
  if (long) return { ok: false, said: long };
  try {
    const r = await mini.intents.send(request?.(to) ?? { intent: DEST[to].intent, data: dataFor(to, text, whenIn(firstLine(text), now)) });
    if (r.ok) return { ok: true, said: "" };
    switch (r.status) {
      case "cancelled": return { ok: false, said: "" };
      case "pending": return { ok: false, said: "Waiting for your yes in Requests." };
      case "none": return { ok: false, none: true, said: `No app here takes ${to === "event" ? "events" : to === "task" ? "tasks" : "notes"}.` };
      case "denied": return { ok: false, said: "That was not allowed, so nothing was sent." };
      default: return { ok: false, said: `That could not be sent${r.error?.message ? `: ${r.error.message.replace(/\.$/, "")}` : ""}.` };
    }
  } catch {
    return { ok: false, said: "That could not be sent from here." };
  }
}

const DONE: Record<Kept, string> = { note: "Kept as a note.", task: "Made a task from it.", event: "Sent to your calendar." };

/** Under something that was said: keep it as a note, a task or an event. What it reads like comes first, with the day it names. */
export function KeepAs({ text, words, when: given, request, onDone }: { /** The day it names, when that was read already; null when it names none. Without a day it is a note first. */ when?: When | null; /** What is shown of it, which the rule reads. */ text: string; /** All of it, when `text` is only the start. */ words?: (place: Place) => Promise<string>; /** What is sent, when it is more than the words. */ request?: (to: Kept) => { intent: string; data: Record<string, unknown> }; /** It went; what to say about it. */ onDone?: (said: string) => void }) {
  const [said, setSaid] = useState(""), [done, setDone] = useState(false), [busy, setBusy] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  useMakesRoom(place, said, ":scope > [role=status]");
  useEffect(() => { setSaid(""); setDone(false); }, [text]);
  const now = Date.now(), reads = given === undefined ? suggest(text, now, "note").to : given ? "event" : "note", first: Kept = reads === "ask" ? "note" : reads, when = given === undefined ? whenIn(firstLine(text), now) : given ?? undefined;
  const keep = async (to: Kept) => {
    if (busy) return;
    setBusy(true); setSaid("");
    const r = await keepAs(to, (await words?.(PLACE[to]).catch(() => "")) || text, Date.now(), request);
    if (r.ok && onDone) { onDone(DONE[to]); return; }
    setBusy(false); setDone(r.ok); setSaid(r.ok ? DONE[to] : r.said);
  };
  return (
    <div ref={place} class="wd-keep">
      {!done && (
        <fieldset class="wd-to" aria-label="Keep it as">
          <span class="sub" aria-hidden="true">Keep it as</span>
          {[first, ...KEPT.filter((d) => d !== first && offered(d))].map((d) => (
            <Button key={d} size="sm" icon={DEST[d].icon} kind={d === first ? "" : "ghost"} disabled={busy} label={`Keep as ${d === "event" ? "an event" : `a ${d}`}${d === "event" && when ? `, ${when.said}` : ""}`} onClick={() => void keep(d)}>{DEST[d].label}{d === "event" && first === "event" && when && <span class="faint num wd-when">{when.said}</span>}</Button>
          ))}
        </fieldset>
      )}
      <span class="sub" role="status">{said}</span>
    </div>
  );
}

const NO_SPEECH: Speech = { state: emptyVoiceSession(), call: async () => undefined };
/** What is typed and where the last one went, held above this page so looking at another one loses nothing. */
export interface TypedDraft { text: string; last: Dest; /** Some of it was spoken into the box, so it may be a message for somewhere else: Copy and "Send to…" are offered. */ spoken?: boolean; /** These very words went somewhere with "Send to…": they are not kept for the next time Voice opens. */ gone?: boolean }

/** Type it instead: a question to the Agent, or a note, a task or an event. Works with no microphone, no speech model and no Agent.
 *  With them it can be spoken into as well: a long message is read and fixed here before it goes anywhere. */
export function WriteDown({ draft, setDraft, agent, who, ask, first, speech, canSpeak = !!speech, onSpeaking }: { draft: TypedDraft; setDraft: (d: TypedDraft | ((was: TypedDraft) => TypedDraft)) => void; /** Something can listen, so the box can be spoken into. */ speech?: Speech; /** Now is a moment to start speaking: Voice does nothing else. */ canSpeak?: boolean; /** It listens for this box, writes down what was said, or failed at it and can try again. */ onSpeaking?: (on: boolean) => void; /** There is an Agent to ask. */ agent: boolean; who: string; ask: (text: string) => Promise<AskResult | undefined>; /** Nothing here can listen, so this is the way in. */ first?: boolean }) {
  const { text, last } = draft;
  const [picked, setPicked] = useState<Dest | null>(null), [pasted, setPasted] = useState(false);
  const [out, setOut] = useState<ReadonlySet<Dest>>(new Set());
  const [said, setSaid] = useState(""), [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null), form = useRef<HTMLFormElement>(null);
  const grow = () => { const el = box.current; if (!el) return; el.style.height = "auto"; if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`; };
  useLayoutEffect(grow, [text]);
  // A pane made narrower wraps the same words onto more lines.
  useEffect(() => {
    const el = form.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let was = el.clientWidth;
    const seen = new ResizeObserver(() => { if (el.clientWidth === was) return; was = el.clientWidth; grow(); });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const heard = (words: string) => setDraft((was) => ({ last: was.last, text: joined(was.text, words), spoken: true }));
  /** What was said last and is in the box as it came: it follows the place that is picked, until the person changes it by hand. */
  const [take, setTake] = useState<Take | null>(null);
  // Without anything to listen this is never started. A session that goes on after this page is left writes into the kept words.
  const d = useDictation(speech ?? NO_SPEECH, (words, made) => { if (made) { const next = { base: box.current?.value ?? text, made }; setTake(next); setDraft((was) => ({ last: was.last, text: textOf(next, PLACE[suggest(joined(next.base, made.plain.text), Date.now(), was.last, nobody).to]), spoken: true })); } else heard(words); requestAnimationFrame(() => { const el = box.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }); }, () => heard);
  const speaking = d.phase !== "off";
  const mine = speaking || !!d.again;
  useEffect(() => { onSpeaking?.(mine); }, [mine]);
  // Once the words went, the places to send them close and what is under the box comes up. While typing nothing moves.
  useMakesRoom(form, text.trim() ? "words" : said, ":scope > .wd-said");
  const blank = !text.trim(), now = Date.now(), nobody = new Set<Dest>([...out, ...DESTS.filter((d) => (d === "ask" ? !agent : !offered(d)))]);
  // While the words stand as they came the rule reads them without a style, or a full stop more or less would send them elsewhere.
  const asCame = take && Object.values(PLACE).some((p) => text === textOf(take, p)) ? take : null, reads = asCame ? joined(asCame.base, asCame.made.plain.text) : text;
  const to = picked && !nobody.has(picked) ? picked : suggest(reads, now, last, nobody, pasted || (!!draft.spoken && isLong(reads))).to, when = whenIn(firstLine(reads), now);
  useLayoutEffect(() => {
    if (!asCame) return;
    const next = textOf(asCame, PLACE[to]);
    if (next !== text) setDraft((was) => ({ ...was, text: next }));
  }, [to, asCame]);
  const places = DESTS.filter((d) => (d !== "ask" || agent) && offered(d));
  const change = (value: string) => { setDraft({ text: value, last, ...(draft.spoken && value.trim() ? { spoken: true } : {}) }); setSaid(""); if (!value.trim()) { setPicked(null); setPasted(false); } };
  const send = async (dest: Dest) => {
    // Another place than the one it was written for: its own style, as pressing Down to it would have shown.
    const words = asCame && box.current?.value === text ? textOf(asCame, PLACE[dest]) : box.current?.value ?? text;
    if (!words.trim() || busy || speaking) return;
    if (dest === "ask" && !canAsk(words)) { setSaid(TOO_LONG); return; }
    setBusy(true); setSaid("");
    let r: Went;
    if (dest === "ask") { const wrong = askProblem(await ask(words.trim()).catch(() => undefined)); r = { ok: !wrong, said: wrong }; } else r = await keepAs(dest, words);
    setBusy(false);
    if (r.none) { setOut(new Set([...out, dest])); setPicked(null); }
    if (!r.ok) { setSaid(r.said && dest !== "ask" ? `${r.said} Your words are still here.` : r.said); return; }
    setPicked(null); setPasted(false); setDraft({ text: "", last: dest });
    if (form.current?.contains(document.activeElement)) box.current?.focus();
    // What becomes of a question shows in the card above and in Recent, also when the Agent could not take it.
    setSaid(dest === "ask" ? "" : DONE[dest]);
  };
  const key = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229 || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) form.current?.requestSubmit?.(); return; }
    // At the end of the text the Down key has nowhere to go: it moves on to the next place.
    const el = e.currentTarget as HTMLTextAreaElement;
    if (e.key === "ArrowDown" && !blank && el.selectionStart === el.value.length) { e.preventDefault(); setPicked(places[(places.indexOf(to) + 1) % places.length] ?? to); }
  };
  const copy = async () => setSaid((await copyWords(text)) ? COPIED : COPY_FAILED);
  const pass = async () => { if (!await sendTo(firstLine(text), text)) return; setDraft((was) => (was.text === text ? { ...was, gone: true } : was)); setSaid("Sent. Your words stay here until you clear them or close Voice."); };
  const enter = to === "ask" ? `Enter asks ${who}` : `Enter ${DEST[to].enter}${to === "event" ? (when ? ` on ${when.said}` : ", and you pick the day there") : to === "task" && when ? `, due ${when.said.split(",").slice(0, 2).join(",")}` : ""}`;
  return (
    <form ref={form} class={canSpeak && !speaking ? "wd speaks" : "wd"} data-mini-region="talk/type" data-mini-region-label="Type it" onSubmit={(e) => { e.preventDefault(); void send(to); }}>
      <textarea ref={box} rows={1} class="wd-in" value={text} aria-label="Type it" aria-describedby={blank ? undefined : "wd-hint"} placeholder={!agent ? (offered("task") ? "Type a note, a task or an event" : "Type a note or an event") : first ? (offered("task") ? "Type a note, a task, an event or a question" : "Type a note, an event or a question") : offered("task") ? "Or type it: a question, a note, a task, an event" : "Or type it: a question, a note, an event"}
        onInput={(e) => change(e.currentTarget.value)} onKeyDown={key} onPaste={(e) => { if (blank && isLong(e.clipboardData?.getData("text/plain") ?? "")) setPasted(true); }} />
      {canSpeak && !speaking && <span class="wd-mic"><IconButton icon="mic" label={blank ? "Speak into this box" : "Speak more into this box"} title="Write down what you say, to read and fix before it goes anywhere" onClick={() => { setSaid(""); d.start(); }} /></span>}
      {speaking && d.interim && <p class="sub wd-interim" dir="auto">{d.interim}</p>}
      {!blank && !speaking && (
        <div class="wd-bar">
          <fieldset class="wd-to" aria-label="Where it goes">
            {places.map((d) => <Button key={d} size="sm" icon={DEST[d].icon} kind={d === to ? "primary" : ""} disabled={busy} label={d === to ? `${DEST[d].label}, what Enter does` : DEST[d].label} onClick={() => void send(d)}>{DEST[d].label}</Button>)}
          </fieldset>
          {draft.spoken && <span class="wd-more"><IconButton icon="copy" label={COPY_LABEL} onClick={() => void copy()} /><IconButton icon="send" label="Send to…" onClick={() => void pass()} /></span>}
          <span id="wd-hint" class="sub wd-hint" title="With the cursor at the end, the Down key goes to the next place">{enter} · ↓ for another</span>
        </div>
      )}
      {asCame && !speaking && <ChangedLine made={shownIn(asCame, PLACE[to])} undone={!!asCame.exact} onUndo={() => { const next = { ...asCame, exact: !asCame.exact }; setTake(next); setDraft((was) => ({ ...was, text: textOf(next, PLACE[to]) })); }} />}
      <span class={`sub wd-said${said ? "" : " sr-only"}`} role="status">{said}</span>
      {speech?.state.phase !== "error" && d.problem && <p class="sub wd-said" role="alert">{d.problem}</p>}
    </form>
  );
}
