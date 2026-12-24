// A question with answers to pick, in an item's discussion (docs/design/collaboration-framework.md, "A question with answers"): the
// form that asks it, in the composer's place; the question among the comments, with its answers to press and what people picked; and
// the line at the top for one that waits for this person. Drawn by ItemDiscussion.tsx, in the same sheet.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Icon, MenuItem, Popover, Segmented, Select, useTooltip } from "@mini/kit";
import type { Person } from "@mini/sdk/conversations";
import type { Message } from "@mini/types";
import { announce } from "../state/announce";
import { ANSWERS_MAX, ANSWER_MAX, QUESTION_MAX, answerWords, askedOf, closeChoices, closesWords, endChoices, isLook, myPicks, namesOf, outcomeWords, pressed, questionLine, readyQuestion, resultWords, tallyOf, winnerOf, withMine, withoutPeople, type Question } from "../state/itemQuestionLogic";
import { ask, askDraft, closeQuestion, endedFor, findAsked, nextEnd, keepAsk, loadPicks, making, moveEnd, pick, picks, lookOn, reopenQuestion, sawEnd, toLookFor, waitingFor, type AskDraft } from "../state/itemQuestions";
import { draftOf, keepDraft, learnNames, nameFor, type Thread } from "../state/itemThread";
import { toast } from "../state/store";
import { placeOf, setDecided, type NameOf } from "./ItemOutcomes";
import { useMentions } from "./MentionList";
import { StatusHint } from "./StatusHint";

/** Draw again when a question closes by itself. */
function useEnd(until: number | undefined): void {
  const [, again] = useState(0);
  useEffect(() => {
    const left = until ? until - Date.now() : 0;
    if (left <= 0 || left >= 2 ** 31) return;
    const wait = setTimeout(() => again((n) => n + 1), left + 20);
    return () => clearTimeout(wait);
  }, [until]);
}

// ---------------------------------------------------------------- at the top, while it waits

export function WaitingQuestion({ t, nameOf, onGo }: { t: Thread; nameOf: NameOf; onGo: (m: Message) => void }) {
  const now = Date.now(), look = toLookFor(t, now), want = look.map((l) => l.id).join(" ");
  useEffect(() => { if (want) void findAsked(t, look); }, [t.ref, want]);
  useEnd(nextEnd(t, now));
  const list = waitingFor(t, now), first = list[0];
  // One's own that closed by itself: what came of it, until one has been there.
  const mine = endedFor(t, now)[0];
  if (!first && !mine) return null;
  const more = list.length - 1;
  return (
    <div class="idisc-decs">
      {mine && <button type="button" class="idisc-dec" onClick={() => { onGo(mine.m); sawEnd(t, mine.m, mine.q); }}>
        <Icon name="chat" size={13} />
        <span><span class="idisc-decl">{`Your question closed: ${questionLine(mine.m, mine.q, nameOf)}`}</span> <span class="idisc-quiet">{outcomeWords(mine.q, mine.t)}</span></span>
      </button>}
      {first && <button type="button" class="idisc-dec" onClick={() => onGo(first.m)}>
        <Icon name="chat" size={13} />
        <span><span class="idisc-decl">{`${nameOf(first.m.from)} asks: ${questionLine(first.m, isLook(first.m, first.q) ? { ...first.q, text: withoutPeople(first.q.text) } : first.q, nameOf)}`}</span>{more > 0 && <> <span class="idisc-quiet">{`${more} more ${more === 1 ? "question waits" : "questions wait"} for you.`}</span></>}</span>
      </button>}
    </div>
  );
}

// ---------------------------------------------------------------- among the comments

export function QuestionCard({ m, q, t, decided, nameOf, onWrite, children }: { m: Message; q: Question; t: Thread; decided: boolean; nameOf: NameOf; /** Write a comment that mentions these people. */ onWrite: (people: readonly Person[]) => void; children: ComponentChildren }) {
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId(), scope = t.item.scope, me = scope.self?.id;
  const room = picks.value?.scope.key === scope.key ? picks.value : null, known = room?.status === "ready" || !!room?.entries.size;
  const pressedNow = making.value.get(m.id);
  const told = tallyOf(m, q, room?.entries.values() ?? [], Date.now()), tally = me && pressedNow && told.open ? withMine(told, me, pressedNow) : told;
  useEnd(tally.open ? tally.until : undefined);
  const mine = myPicks(tally, me), can = known && t.canWrite && !!me && tally.open;
  const mineToClose = t.canWrite && m.from === `user:${me}`;
  // The line at the top (LookLine) tells whoever asked for a look who it waits for, so it is not said here again.
  const saidAbove = mineToClose && lookOn(t, Date.now())?.m.id === m.id;
  // Who was asked by name and has not answered. A question that names nobody waits for nobody.
  const left = tally.open ? askedOf(m).filter((who) => who !== me && !myPicks(tally, who).length) : [];
  const strangers = [...new Set([...tally.picked.flat(), ...left])].filter((who) => who !== me).map((who) => `user:${who}`).filter((a) => !nameFor(t.names, a)).join(" ");
  useEffect(() => { if (strangers) void learnNames(t.ref, strangers.split(" ")); }, [t.ref, strangers]);

  const press = async (n: number) => {
    setFailed(null);
    const why = await pick(t, m, pressed(q, mine, n));
    if (why) setFailed(`Not changed. ${why}`);
  };
  const close = async () => {
    setBusy(true); setFailed(null);
    closing.current = true;
    const why = await closeQuestion(t, m, q);
    setBusy(false);
    if (why) { closing.current = false; setFailed(`Not closed. ${why}`); return; }
    const undo = async () => { const no = await reopenQuestion(t, m, tally.until); if (no) toast(`Not opened again. ${no}`, { icon: "warn" }); else announce("The question is open again."); };
    toast("The question is closed.", { action: "Undo", undo: true, onAction: () => void undo() });
  };
  const move = async (until: number | undefined) => {
    setBusy(true); setFailed(null);
    const why = await moveEnd(t, m, q, until);
    setBusy(false);
    if (why) setFailed(`${tally.open ? "Not changed" : "Not opened again"}. ${why}`);
    else announce(`${tally.open ? "" : "The question is open again. "}${until ? closesWords(until, Date.now()) : "It closes when you close it."}`);
  };
  // The button that was pressed is gone: the keyboard goes to what can be done now, or to the comment's menu, unless it went elsewhere meanwhile.
  const closing = useRef(false);
  useEffect(() => {
    const on = document.activeElement;
    if (closing.current && !tally.open && (!on || on === document.body || box.current?.contains(on)))
      (box.current?.querySelector<HTMLElement>(".btn") ?? box.current?.closest(".idisc-msg")?.querySelector<HTMLElement>(".idisc-more"))?.focus({ preventScroll: true });
    closing.current = false;
  }, [tally.open]);

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset has a frame and a legend of its own, and this holds more than controls
    <div ref={box} class="idisc-q" role="group" aria-labelledby={`${id}-q`} aria-busy={room?.status === "loading" ? "true" : undefined}>
      <p class="idisc-text" id={`${id}-q`}>{children}</p>
      <ul>
        {q.answers.map((answer, i) => {
          const who = tally.picked[i], names = namesOf(who, me, nameOf, tally.via), share = tally.people ? who.length / tally.people : 0;
          return <li key={answer}>{can
            ? <AnswerButton answer={answer} who={who} names={names} share={share} on={mine.includes(i)} onPress={() => void press(i)} />
            : <div class="idisc-ans">
              {known && !tally.lost && <span class="idisc-ans-bar" style={{ "--share": share }} aria-hidden="true" />}
              <span class="idisc-ans-t">{answer}</span>
              {known && !tally.lost && <><span class="idisc-ans-n">{who.length}</span>{names && <span class="idisc-ans-w">{names[0].toLocaleUpperCase() + names.slice(1)}</span>}</>}
            </div>}</li>;
        })}
      </ul>
      {can && !mine.length && !saidAbove && <p class="idisc-quiet">{`${q.several ? "Pick one or several." : "Pick one."} Everyone in ${placeOf(t)} sees who picked what.`}</p>}
      {known && left.length > 0 && !saidAbove && <p class="idisc-quiet">{`Waiting for ${namesOf(left, me, nameOf)}.`}</p>}
      {can && isLook(m, q) && mine.includes(1) && !mineToClose && <Button size="sm" onClick={() => onWrite([{ address: m.from as Person["address"], name: nameOf(m.from) }])}>Say what to change</Button>}
      {room?.status === "failed" && <p class="idisc-quiet" role="status">{known ? "What people picked may not be up to date." : "Mini cannot show what people picked right now."} <Button size="sm" kind="ghost" onClick={() => void loadPicks(scope)}>Try again</Button></p>}
      {known && tally.open && tally.until && <p class="idisc-quiet">{closesWords(tally.until, Date.now())}</p>}
      {known && !tally.open && <p class="idisc-quiet">{resultWords(q, tally)}</p>}
      {failed && <ErrorNote error={failed} />}
      {known && mineToClose && <div class="idisc-qb">
        {can && <Button size="sm" kind="ghost" busy={busy} disabled={busy} onClick={() => void close()}>Close the question</Button>}
        {!tally.open && !decided && winnerOf(tally) !== null && <Button size="sm" icon="check" onClick={() => { void setDecided(t, m, undefined, nameOf); sawEnd(t, m, q); }}>Mark as decided</Button>}
        {/* Another look is asked for from the line at the top, and what is decided is over. */}
        {!isLook(m, q) && !decided && !tally.lost && <EndMenu key="end" m={m} disabled={busy} onPick={(until) => void move(until)}>{!tally.open ? "Open again…" : tally.until ? "Change the time…" : "Set a time…"}</EndMenu>}
      </div>}
    </div>
  );
}

/** When it closes, for whoever asked: set, changed, or open again until then. */
function EndMenu({ m, disabled, onPick, children }: { m: Message; disabled: boolean; onPick: (until: number | undefined) => void; children: string }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const now = Date.now();
  if (!endChoices(m, now).length) return null;
  return (
    <>
      <Button size="sm" kind="ghost" disabled={disabled} haspopup="menu" expanded={!!at}
        onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: b.left, y: b.bottom + 4 }); }}>{children}</Button>
      {at && (
        <Popover x={at.x} y={at.y} width={220} onClose={() => setAt(null)} label="When the question closes">
          {endChoices(m, now).map((c) => <MenuItem key={c.id} onClick={() => { setAt(null); onPick(c.until); }}>{c.label}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

/** One answer. A press picks it, and a press on one's own takes it back. Who picked it is in its name, and beside it on hover and focus. */
function AnswerButton({ answer, who, names, share, on, onPress }: { answer: string; who: readonly string[]; names: string; share: number; on: boolean; onPress: () => void }) {
  const { anchor, tip } = useTooltip({ label: names ? names[0].toLocaleUpperCase() + names.slice(1) : "No one yet" });
  return (
    <>
      <button type="button" class="idisc-ans" aria-pressed={on} aria-label={answerWords(answer, who, names)} onClick={onPress} {...anchor}>
        <span class="idisc-ans-bar" style={{ "--share": share }} aria-hidden="true" />
        <span class="idisc-ans-t">{answer}</span>
        <span class="idisc-ans-n">{on && <Icon name="check" size={13} />}{who.length}</span>
      </button>
      {tip}
    </>
  );
}

// ---------------------------------------------------------------- asking one

const BLANK: AskDraft = { text: "", people: [], answers: ["", ""], several: false };
/** The answers with one empty field after them, up to the most there can be. */
const fields = (answers: readonly string[]): string[] => (answers.length < ANSWERS_MAX && answers.every((a) => a.trim()) ? [...answers, ""] : [...answers]);

export function AskForm({ t, title, onDone }: { t: Thread; title: string; onDone: () => void }) {
  const [draft, setDraft] = useState<AskDraft>(() => askDraft(t.ref) ?? BLANK);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  // After the menu that opened this has given the keyboard back.
  useEffect(() => { const wait = setTimeout(() => { const el = field.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }, 0); return () => clearTimeout(wait); }, []);
  const change = (d: Partial<AskDraft>) => { const next = { ...draft, ...d }; setDraft(next); keepAsk(t.ref, next); };
  const at = useMentions({ t, item: t.item, field, words: { text: draft.text, picked: draft.people, items: draft.items }, change: (d) => change({ text: d.text, people: d.picked, items: d.items }) });
  const ready = readyQuestion(draft.text, draft.answers, draft.several), times = closeChoices(Date.now());
  const cancel = () => {
    // Only a question so far is a comment again, unless another one was begun.
    if (!draft.answers.some((a) => a.trim()) && !draftOf(t.ref).text) { keepAsk(t.ref, null); keepDraft(t.ref, { text: draft.text, picked: draft.people, items: draft.items }); }
    onDone();
  };
  const go = async () => {
    if (busy || !("question" in ready)) return;
    setBusy(true); setFailed(null);
    const r = await ask({ ...t, item: { ...t.item, title } }, draft, ready.question, closeChoices(Date.now()).find((c) => c.id === draft.closes)?.until);
    setBusy(false);
    if (!r.ok) { setDraft(askDraft(t.ref) ?? draft); setFailed(r.message); return; }
    if (r.warning) toast(r.warning, { icon: "warn" }); else announce("Asked.");
    onDone();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.target === field.current && at.key(e)) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
    // A question is one line, so Enter goes on to the first answer.
    if (e.key === "Enter" && e.target === field.current) { e.preventDefault(); field.current?.form?.querySelector<HTMLInputElement>(".idisc-answers input")?.focus(); }
  };
  return (
    <form class="idisc-foot idisc-hand idisc-task" aria-labelledby={`${id}-t`} onSubmit={(e) => { e.preventDefault(); void go(); }} onKeyDown={onKey}>
      <h3 id={`${id}-t`}>Ask with answers</h3>
      <div class="idisc-write">
        {at.list}
        <textarea ref={field} class="inp" rows={2} aria-label="Question" placeholder="Your question. Type @ to ask a teammate." maxLength={QUESTION_MAX} value={draft.text} readOnly={busy} onInput={(e) => { change({ text: e.currentTarget.value }); at.look(e.currentTarget); }} {...at.field} />
      </div>
      <div class="idisc-answers">
        {fields(draft.answers).map((a, i, all) => <input key={i} class="inp" aria-label={`Answer ${i + 1}`} placeholder={i < 2 ? `Answer ${i + 1}` : "Another answer (optional)"} maxLength={ANSWER_MAX} value={a} readOnly={busy}
          onInput={(e) => change({ answers: all.map((x, n) => (n === i ? e.currentTarget.value : x)) })} />)}
      </div>
      <Segmented kind="choice" label="How many answers a person can pick" value={draft.several ? "several" : "one"} onChange={(v) => change({ several: v === "several" })} items={[{ value: "one", label: "One answer" }, { value: "several", label: "Several" }]} />
      <Select label="Closes" value={times.some((c) => c.id === draft.closes) ? (draft.closes ?? "") : ""} disabled={busy} onChange={(v) => change({ closes: v || undefined })} options={[{ value: "", label: "When I close it" }, ...times.map((c) => ({ value: c.id, label: c.label }))]} />
      <p class="idisc-quiet" role="status">{"why" in ready && ready.why ? ready.why : `Everyone in ${placeOf(t)} sees who picked what.`}</p>
      <StatusHint scope={t.item.scope} item={t.item} people={draft.people.filter((p) => draft.text.includes(`@${p.name}`)).map((p) => ({ id: p.address.slice(5), name: p.name }))} />
      {failed && <ErrorNote error={`Not asked. ${failed}`} />}
      <div class="idisc-send">
        <Button size="sm" onClick={cancel}>Cancel</Button>
        <Button type="submit" kind="primary" size="sm" busy={busy} disabled={busy || !("question" in ready)}>Ask</Button>
      </div>
    </form>
  );
}
