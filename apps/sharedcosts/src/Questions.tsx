// The questions for the person, above the group until they are answered: did a payment reach you, is a cost right that a teammate asks to
// check, and did a monthly cost come again. The balances count the first two from the start, so nothing waits for the answer.
import { BusyButton, Button, Chip, ChipGroup, Dialog, ErrorNote, Field, useKeepFocus, useListMotion } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { dayInWords } from "./days";
import { andWords, QUESTION_MAX } from "./group";
import { type Desk, type EntryOut, type GroupFull, messageOf, minorOf, personCalled } from "./shared";
import { leftFrom } from "./monthly";
import { useSaving } from "./useSaving";
import { countWord, paymentWords, questionWords } from "./words";

/** Asked at once. The others come up as these are answered. */
const AT_ONCE = 3;

interface Row { entry: EntryOut; words: string; more: string }
function Asked({ id, title, one, rows, answer, open, onAnswer, onOpen, children }: {
  id: string; title: string; /** "more payment": what the ones not drawn are counted in. */ one: string; rows: Row[]; answer: { label: string; title: string }; open: string; onAnswer: (e: EntryOut) => void; onOpen: (e: EntryOut) => void; children: (r: Row) => ComponentChildren;
}) {
  const box = useRef<HTMLElement>(null), answered = useRef(false), shown = rows.slice(0, AT_ONCE), more = rows.length - shown.length;
  useKeepFocus(box);
  useListMotion(box, shown.map((r) => r.entry.id));
  // With the last answer the question goes, and the keyboard goes on from the top of the group.
  useEffect(() => {
    if (rows.length || !answered.current) return;
    answered.current = false;
    if (document.activeElement === document.body) document.querySelector<HTMLElement>("h1[tabindex]")?.focus({ preventScroll: true });
  }, [rows.length]);
  if (!rows.length) return null;
  return (
    <section ref={box} class="who" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul class="pays mini-home-list" role="list">
        {shown.map((r) => (
          <li key={r.entry.id} class="pay" data-flip-key={r.entry.id}>
            <span class="pay-who">{children(r)}</span>
            <Button size="sm" kind="ghost" haspopup="dialog" label={`Open: ${r.more}`} title={open} onClick={() => onOpen(r.entry)}>Open</Button>
            <Button size="sm" label={`${answer.label}: ${r.more}`} title={answer.title} onClick={() => { answered.current = true; onAnswer(r.entry); }}>{answer.label}</Button>
          </li>
        ))}
      </ul>
      {more > 0 && <p class="muted">{`${countWord(more, one)}.`}</p>}
    </section>
  );
}

interface Props { desk: Desk; group: GroupFull; onAnswer: (e: EntryOut) => void; onOpen: (e: EntryOut) => void }
const amountIn = ({ desk, group: g }: Props, e: EntryOut): string => desk.say(minorOf(e.value, g.currency), g.currency);

/** To whoever a teammate says they paid. */
export function DidItCome(p: Props) {
  const { desk, group: g } = p, me = g.people.find((x) => x.me)?.name;
  const rows = g.entries.filter((e) => e.confirmed === false && e.to === me).map((e): Row => { const words = paymentWords(personCalled(g, e.from), personCalled(g, e.to)); return { entry: e, words, more: `${words} ${amountIn(p, e)}` }; });
  return (
    <Asked id="come" title={rows.length === 1 ? "Did this payment reach you?" : "Did these payments reach you?"} one="more payment" rows={rows} open="Look at it, change it or delete it" answer={{ label: "Confirm", title: "Say that it came" }} onAnswer={p.onAnswer} onOpen={p.onOpen}>
      {({ entry, words }) => <>{words} <b class="num">{amountIn(p, entry)}</b> <span class="muted">{dayInWords(entry.date, desk.today)}</span></>}
    </Asked>
  );
}

/** To whoever wrote a cost down or paid it, when a teammate asks to check it. */
export function IsItRight(p: Props) {
  const rows = p.group.entries.filter((e) => e.question?.toMe).map((e): Row => ({ entry: e, words: e.what, more: `${e.what} ${amountIn(p, e)}` }));
  return (
    <Asked id="right" title={rows.length === 1 ? "Can you check this cost?" : "Can you check these costs?"} one="more cost" rows={rows} open="Look at it and change it" answer={{ label: "It is right", title: "Say that it is right as it is" }} onAnswer={p.onAnswer} onOpen={p.onOpen}>
      {({ entry, words }) => <>{words} <b class="num">{amountIn(p, entry)}</b> <span class="muted">{entry.question && questionWords(entry.question)}</span></>}
    </Asked>
  );
}

function leftToo(g: GroupFull, e: EntryOut): string {
  const { out, still } = leftFrom(g, e), who = out.length ? out : still;
  return who.length ? `, ${out.length ? "without" : "still with"} ${andWords(who)}, who ${who.length === 1 ? "has" : "have"} left` : "";
}

/** To everyone who can add costs, once the day of a monthly one has come again. */
export function CameAgain(p: Props) {
  const { desk, group: g } = p;
  const rows = g.archived ? [] : g.entries.filter((e) => e.next && e.next <= desk.today).map((e): Row => ({ entry: e, words: e.what, more: `${e.what} ${amountIn(p, e)}` }));
  return (
    <Asked id="again" title={rows.length === 1 ? "Did this cost come again?" : "Did these costs come again?"} one="more cost" rows={rows} open="Look at the last one, or say that it no longer comes every month" answer={{ label: "Add it", title: "Add the next one, paid and split like the last. Somebody who has left is not in one that is split equally" }} onAnswer={p.onAnswer} onOpen={p.onOpen}>
      {({ entry, words }) => <>{words} <b class="num">{amountIn(p, entry)}</b> <span class="muted">{entry.next && `for ${dayInWords(entry.next, desk.today)}${leftToo(g, entry)}`}</span></>}
    </Asked>
  );
}

const USUAL = ["I was not part of this", "The amount is wrong", "This is here twice"];
/** A cost someone else wrote down does not look right: who wrote it down or paid it is asked, with a few words if the person has any. */
export function AskDialog({ desk, group: g, entry: e, onAsk, onClose }: { desk: Desk; group: GroupFull; entry: EntryOut; onAsk: (text: string) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState(""), [error, setError] = useState<string | null>(null), { busy, begin, end } = useSaving();
  const me = g.people.find((p) => p.me)?.name, usual = USUAL.slice(e.shares?.some((s) => s.person === me) ? 0 : 1);
  async function ask(): Promise<void> {
    if (!begin()) return;
    try { await onAsk(text); } catch (err) { setError(messageOf(err)); end(); }
  }
  return (
    <Dialog title="Ask about this cost" sub={`${e.what}, ${desk.say(minorOf(e.value, g.currency), g.currency)}`} width={420} typed={[text]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Asking…" onClick={() => void ask()}>Ask</BusyButton></>}>
      <form class="fields" onSubmit={(ev) => { ev.preventDefault(); void ask(); }}>
        <ErrorNote error={error} />
        <Field label="What does not look right" value={text} placeholder="You can leave this empty" onInput={(v) => { setError(null); setText(v.slice(0, QUESTION_MAX)); }} />
        <ChipGroup label="Often said">{usual.map((u) => <Chip key={u} pressed={text === u} onClick={() => { setError(null); setText(text === u ? "" : u); }}>{u}</Chip>)}</ChipGroup>
        <p class="muted" data-tells>{`Everyone in the group sees this beside the cost. ${askedOf(e, me)} can change the cost or say that it is right. Until then it counts as it is.`}</p>
        <button type="submit" hidden>Ask</button>
      </form>
    </Dialog>
  );
}
/** "Ben", or "Ben or Cara" when another person paid. */
function askedOf(e: EntryOut, me: string | undefined): string {
  return [...new Set([e.addedBy, ...(e.paid ?? []).map((p) => p.person)])].filter((n) => n && n !== me).join(" or ");
}
